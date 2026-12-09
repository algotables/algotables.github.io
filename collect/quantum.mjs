// Post-quantum use on Algorand. Native Falcon-1024 accounts went live on mainnet on August 20, 2026: their transactions
// carry a `pqsig` signature (public key, salt, scheme, signature) in place of an ordinary one, and the indexer can list
// every one with sig-type=pqsig. This counts them a day at a time, and the accounts behind them.
import { IDX, getJSON, spent, budget, addDays } from './lib.mjs';

export const PQ_START_ROUND = 64_300_000; // a little before the first pqsig transaction (round 64,318,882)
export const KEEP_DAYS = 400;
export const CHUNK_ROUNDS = 20_000; // about 15 hours, a few thousand transactions of about 5 KB each
const MAX_ACCTS_PER_DAY = 300;
const MAX_ACCOUNTS = 20_000;
const BACKFILL_MB = 300; // the most one run downloads going backwards: a page of 1,000 is about 5 MB

export const emptyQuantum = () => ({ v: 2, fwd: null, back: null, days: {}, accounts: {} }); // v1 counted logic signatures by size, and was dropped

// A transaction signed with a native post-quantum signature.
export const isFalcon = (txn) => Boolean(txn?.signature?.pqsig);

// Counts a page of transactions into the state. Returns how many were Falcon.
export function addTxns(Q, txns) {
  let found = 0;
  for (const t of txns) {
    if (!isFalcon(t)) continue;
    found++;
    const time = t['round-time'];
    const day = new Date(time * 1000).toISOString().slice(0, 10);
    const D = (Q.days[day] ??= { tx: 0, accts: {}, extra: 0 });
    D.tx++;
    if (D.accts[t.sender] || Object.keys(D.accts).length < MAX_ACCTS_PER_DAY) D.accts[t.sender] = (D.accts[t.sender] ?? 0) + 1;
    else D.extra++;
    const a = Q.accounts[t.sender];
    if (a) {
      a[0] = Math.min(a[0], time);
      a[1] = Math.max(a[1], time);
      a[2]++;
    } else if (Object.keys(Q.accounts).length < MAX_ACCOUNTS) Q.accounts[t.sender] = [time, time, 1];
  }
  return found;
}

// Every pqsig transaction in rounds first..last (just who and when), or null if the run ran out of time part way.
async function scan(first, last, reserveMs) {
  const rows = [];
  let next = null;
  for (;;) {
    if (spent(reserveMs)) return null;
    const j = await getJSON(`${IDX}/v2/transactions?sig-type=pqsig&min-round=${first}&max-round=${last}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const page = j?.transactions ?? [];
    for (const t of page) rows.push({ sender: t.sender, 'round-time': t['round-time'], signature: { pqsig: 1 } });
    if (page.length < 1000 || !j['next-token']) return rows;
    next = j['next-token'];
  }
}

// Forward from the last round counted to the tip, then backwards from where the first run began down to `startRound`.
export async function refreshQuantum(Q, tip, startRound, today, reserveMs, until) {
  if (!tip) return 'no tip';
  if (Q.v !== 2) Object.assign(Q, emptyQuantum());
  if (Q.fwd == null) {
    Q.fwd = tip;
    Q.back = tip + 1;
  }
  let chunks = 0;
  while (Q.fwd < tip && Date.now() < until && !spent(reserveMs)) {
    const last = Math.min(tip, Q.fwd + CHUNK_ROUNDS);
    const rows = await scan(Q.fwd + 1, last, reserveMs);
    if (!rows) break;
    addTxns(Q, rows);
    Q.fwd = last;
    chunks++;
  }
  const mb0 = budget.bytes;
  while (startRound && Q.back > startRound && Date.now() < until && !spent(reserveMs) && (budget.bytes - mb0) / 1e6 < BACKFILL_MB) {
    const first = Math.max(startRound, Q.back - CHUNK_ROUNDS);
    const rows = await scan(first, Q.back - 1, reserveMs);
    if (!rows) break;
    addTxns(Q, rows);
    Q.back = first;
    chunks++;
  }
  const keep = addDays(today, -KEEP_DAYS);
  for (const d of Object.keys(Q.days)) if (d < keep) delete Q.days[d];
  return `${chunks} chunks, ${Object.keys(Q.accounts).length} accounts, ${startRound && Q.back > startRound ? `${Q.back - startRound} rounds still to go back` : 'history complete'}`;
}

// Totals for whole UTC days ending today, the daily series, and the busiest accounts.
export function buildQuantum(Q, today, nowSec, startRound = null) {
  if (Q?.fwd == null) return null;
  const dayList = (n) => Array.from({ length: n }, (_, i) => addDays(today, -(n - 1 - i)));
  const total = (n) => dayList(n).reduce((t, d) => t + (Q.days[d]?.tx ?? 0), 0);
  const active = (n) => {
    const set = new Set();
    let extra = 0;
    for (const d of dayList(n)) {
      for (const a of Object.keys(Q.days[d]?.accts ?? {})) set.add(a);
      extra += Q.days[d]?.extra ?? 0;
    }
    return set.size;
  };
  const windows = Object.fromEntries([7, 30, 60].map((n) => [`${n}d`, { transactions: total(n), accounts: active(n) }]));
  const series = dayList(60).map((day) => ({ day, transactions: Q.days[day]?.tx ?? 0, accounts: Object.keys(Q.days[day]?.accts ?? {}).length, partial: day === today }));
  const accounts = Object.entries(Q.accounts)
    .map(([address, [first, last, tx]]) => ({ address, first, last, transactions: tx }))
    .sort((a, b) => b.transactions - a.transactions || (a.address < b.address ? -1 : 1));
  return { asOf: nowSec, complete: !startRound || Q.back <= startRound, windows, series, accountsSeen: accounts.length, transactionsTotal: Object.values(Q.days).reduce((t, d) => t + d.tx, 0), accounts: accounts.slice(0, 20), top: accounts.slice(0, 20).reduce((t, a) => t + a.transactions, 0), total60: total(60) };
}
