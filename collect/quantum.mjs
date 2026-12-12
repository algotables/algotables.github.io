// Post-quantum use on Algorand. Native Falcon-1024 accounts went live on mainnet on August 20, 2026: their transactions
// carry a `pqsig` signature (public key, salt, scheme, signature) in place of an ordinary one, and the indexer can list
// every one with sig-type=pqsig. This counts them a day at a time, and the accounts behind them.
import { IDX, ALGOD, getJSON, spent, budget, addDays } from './lib.mjs';

export const PQ_START_ROUND = 64_300_000; // a little before the first pqsig transaction (round 64,318,882)
export const LAUNCH_DAY = '2026-08-20'; // native Falcon-1024 accounts went live on mainnet
export const KEEP_DAYS = 3650;
const BUCKET = 300; // seconds: the last two days are kept in 5-minute buckets for the 1-hour and 24-hour windows
const RECENT_BUCKETS = 576;
// Day windows; a window only appears once the chain is old enough to fill it (the last one is everything).
export const DAY_WINDOWS = [[7, '7d'], [30, '30d'], [60, '60d'], [90, '90d'], [180, '180d'], [365, '1y'], [730, '2y'], [1095, '3y'], [1825, '5y']];
export const CHUNK_ROUNDS = 20_000; // about 15 hours, a few thousand transactions of about 5 KB each
const MAX_ACCTS_PER_DAY = 300;
const MAX_ACCOUNTS = 20_000;
// Going backwards a chunk is smaller: the first weeks after launch were far denser (a 20,000-round chunk was about 178
// pages, 860 MB), and a chunk the run can't finish is thrown away, so the backfill never moved.
const BACK_CHUNK_ROUNDS = 2_000;
const BACKFILL_MB = 300; // the most one run downloads going backwards: a page of 1,000 is about 5 MB

export const emptyQuantum = () => ({ v: 2, fwd: null, back: null, days: {}, accounts: {}, recent: {} }); // v1 counted logic signatures by size, and was dropped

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
    Q.recent ??= {};
    const bucket = Math.floor(time / BUCKET);
    if (bucket >= Math.floor(Date.now() / 1000 / BUCKET) - RECENT_BUCKETS) {
      const R = (Q.recent[bucket] ??= { tx: 0, accts: {} });
      R.tx++;
      if (R.accts[t.sender] || Object.keys(R.accts).length < 200) R.accts[t.sender] = 1;
    }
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
let pages = 0; // pages read this run, for the log
async function scan(first, last, reserveMs) {
  const rows = [];
  let next = null;
  for (;;) {
    if (spent(reserveMs)) return null;
    const j = await getJSON(`${IDX}/v2/transactions?sig-type=pqsig&min-round=${first}&max-round=${last}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const page = j?.transactions ?? [];
    pages++;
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
  let forward = 0;
  const mbStart = budget.bytes;
  while (Q.fwd < tip && Date.now() < until && !spent(reserveMs)) {
    const last = Math.min(tip, Q.fwd + CHUNK_ROUNDS);
    const rows = await scan(Q.fwd + 1, last, reserveMs);
    if (!rows) break;
    addTxns(Q, rows);
    Q.fwd = last;
    chunks++;
    forward++;
  }
  const mb0 = budget.bytes;
  while (startRound && Q.back > startRound && Date.now() < until && !spent(reserveMs) && (budget.bytes - mb0) / 1e6 < BACKFILL_MB) {
    const first = Math.max(startRound, Q.back - BACK_CHUNK_ROUNDS);
    const rows = await scan(first, Q.back - 1, reserveMs);
    if (!rows) break;
    addTxns(Q, rows);
    Q.back = first;
    chunks++;
  }
  const oldest = Math.floor(Date.now() / 1000 / BUCKET) - RECENT_BUCKETS;
  for (const b of Object.keys(Q.recent ?? {})) if (Number(b) < oldest) delete Q.recent[b];
  const keep = addDays(today, -KEEP_DAYS);
  for (const d of Object.keys(Q.days)) if (d < keep) delete Q.days[d];
  return `${chunks} chunks (${forward} forward), ${pages} pages, ${Math.round((budget.bytes - mbStart) / 1e6)} MB, ${Object.keys(Q.accounts).length} accounts, ${startRound && Q.back > startRound ? `${Q.back - startRound} rounds still to go back` : 'history complete'}`;
}

// Totals for whole UTC days ending today, the daily series, and the busiest accounts.
export function buildQuantum(Q, today, nowSec, startRound = null, network = {}, supply = null) {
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
  const span = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${LAUNCH_DAY}T00:00:00Z`)) / 86_400_000) + 1;
  const complete = !startRound || Q.back <= startRound;
  const oldestRead = Object.keys(Q.days).sort()[0] ?? today;
  const readDays = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${oldestRead}T00:00:00Z`)) / 86_400_000) + 1;
  const bucketWindow = (n) => {
    const from = Math.floor(nowSec / BUCKET) - n + 1;
    const set = new Set();
    let tx = 0;
    for (const [b, R] of Object.entries(Q.recent ?? {})) if (Number(b) >= from) {
      tx += R.tx;
      for (const a of Object.keys(R.accts)) set.add(a);
    }
    return { transactions: tx, accounts: set.size, partial: false };
  };
  const dayWindow = (n) => ({ transactions: total(n), accounts: active(n), partial: !complete && n > readDays });
  const windows = { '1h': bucketWindow(12), '24h': bucketWindow(288) };
  for (const [n, label] of DAY_WINDOWS) if (n <= span) windows[label] = dayWindow(n);
  const allAccts = Object.keys(Q.accounts).length;
  windows.all = { transactions: Object.values(Q.days).reduce((t, d) => t + d.tx, 0), accounts: allAccts, partial: !complete };
  const windowList = Object.entries(windows).map(([w, v]) => ({ w, ...v }));
  const series = dayList(60).map((day) => ({ day, transactions: Q.days[day]?.tx ?? 0, accounts: Object.keys(Q.days[day]?.accts ?? {}).length, partial: day === today }));
  const accounts = Object.entries(Q.accounts)
    .map(([address, [first, last, tx]]) => ({ address, first, last, transactions: tx }))
    .sort((a, b) => b.transactions - a.transactions || (a.address < b.address ? -1 : 1));
  // For the window charts: the last day in 5-minute buckets, every day since launch (days not read yet are null, so they
  // leave a gap instead of a false zero), and each month.
  const recent = Object.entries(Q.recent ?? {}).map(([b, R]) => ({ t: Number(b) * BUCKET, n: R.tx })).sort((a, b) => a.t - b.t).slice(-288);
  const daily = [];
  for (let d = LAUNCH_DAY; d <= today; d = addDays(d, 1)) daily.push({ day: d, n: d < oldestRead ? null : Q.days[d]?.tx ?? 0, accounts: Object.keys(Q.days[d]?.accts ?? {}).length });
  const months = new Map();
  for (const d of daily) if (d.n != null) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) ?? 0) + d.n);
  const monthly = [...months].map(([month, n]) => ({ month, n }));
  // Adoption: accounts by the day they were first seen (cumulative), and Falcon's share of every transaction on the chain
  // that day, where the chain's own daily count is known.
  const firstDay = {};
  for (const [, [first]] of Object.entries(Q.accounts)) {
    const d = new Date(first * 1000).toISOString().slice(0, 10);
    firstDay[d] = (firstDay[d] ?? 0) + 1;
  }
  let running = 0;
  const adoption = [];
  for (let d = LAUNCH_DAY; d <= today; d = addDays(d, 1)) {
    running += firstDay[d] ?? 0;
    if (d < oldestRead) continue;
    const net = network[d];
    adoption.push({ day: d, newAccounts: firstDay[d] ?? 0, accounts: running, share: net > 0 ? (Q.days[d]?.tx ?? 0) / net : null, partial: d === today });
  }
  const share = (n) => {
    const days = dayList(n).filter((d) => network[d] > 0 && d >= oldestRead && d < today);
    const net = days.reduce((t, d) => t + network[d], 0);
    return net > 0 ? days.reduce((t, d) => t + (Q.days[d]?.tx ?? 0), 0) / net : null;
  };
  const all = Object.values(Q.accounts);
  const nowDay = nowSec;
  const stats = {
    share7: share(7),
    share30: share(30),
    stillActive: all.length ? all.filter((a) => nowDay - a[1] <= 30 * 86400).length / all.length : null,
    oneTime: all.length ? all.filter((a) => a[2] === 1).length / all.length : null,
    newLast7: adoption.slice(-8, -1).reduce((t, d) => t + d.newAccounts, 0),
  };
  // ALGO held by accounts that have signed with Falcon, from the balances read so far. The accounts read are a share of
  // those seen, so the total is a floor until every one has been read.
  const bals = Object.entries(Q.bal ?? {}).filter(([a]) => Q.accounts[a]);
  const heldAlgo = bals.reduce((t, [, [v]]) => t + v, 0);
  const held = bals.length ? { algo: heldAlgo, read: bals.length, of: Object.keys(Q.accounts).length, share: supply > 0 ? heldAlgo / supply : null, top: bals.map(([a, [v]]) => ({ address: a, algo: v })).sort((x, y) => y.algo - x.algo).slice(0, 5), at: Math.min(...bals.map(([, [, t]]) => t)) } : null;
  return { asOf: nowSec, adoption, held, adoptionStats: stats, complete, recent, daily, monthly, from: oldestRead, windows, windowList, series, accountsSeen: accounts.length, transactionsTotal: Object.values(Q.days).reduce((t, d) => t + d.tx, 0), accounts: accounts.slice(0, 20), top: accounts.slice(0, 20).reduce((t, a) => t + a.transactions, 0), total60: total(60) };
}

// What the accounts that have signed with Falcon hold: each one's balance, a few per run, oldest reading first, so the
// whole set is read again every few hours. An account that has since closed counts as nothing.
const BAL_PER_RUN = 150;
export async function refreshQuantumBalances(Q, nowSec, reserveMs, limit = BAL_PER_RUN) {
  if (Q?.fwd == null) return 'no numbers yet';
  Q.bal ??= {};
  const due = Object.keys(Q.accounts)
    .sort((a, b) => (Q.bal[a]?.[1] ?? 0) - (Q.bal[b]?.[1] ?? 0))
    .slice(0, limit);
  let read = 0;
  for (const address of due) {
    if (spent(reserveMs)) break;
    if (Q.bal[address] && nowSec - Q.bal[address][1] < 3 * 3600) break; // the oldest reading is recent, so all are
    const j = await getJSON(`${ALGOD}/v2/accounts/${address}?exclude=all`, { allow: [404] });
    Q.bal[address] = [j?.amount != null ? j.amount / 1e6 : 0, nowSec];
    read++;
  }
  for (const a of Object.keys(Q.bal)) if (!Q.accounts[a]) delete Q.bal[a];
  return `${read} balances read, ${Object.keys(Q.bal).length} of ${Object.keys(Q.accounts).length} held`;
}
