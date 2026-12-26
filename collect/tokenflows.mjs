// Flows of other tokens: transfers of any other token worth 50,000 ALGO or more over the last 90 days.
// Only tokens whose pools hold real money count, or a made-up price would fill the table with made-up billions.
import { IDX, getJSON, spent } from './lib.mjs';
import { USDC } from './staking.mjs';
import { groupsOf, accountTotals } from './flows.mjs';

const DAY = 86_400;
export const TF_DAYS = 90;
export const MIN_WORTH = 50_000; // ALGO
export const MIN_DEPTH = 100_000; // ALGO on one side of the token's pools
const DEPTH_MULTIPLE = 100; // a transfer "worth" more than this many times what the pools hold isn't worth that
const EVERY = 3600;
const STEP = 500_000; // rounds a request, halved when the indexer gives up
const KEEP = 4000; // newest moves a token
const ACCOUNTS = 500; // accounts listed in each window
const POOL_UNIT = /^TMPOOL|PACT LP|-LH-LP-|^BLP$/i;
const SPANS = { '1h': 3600, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '60d': 60 * DAY, '90d': 90 * DAY };

const VERSION = 2; // the bar came down to 50,000: history is read again at the lower one
export const emptyTokenFlows = () => ({ v: VERSION, at: 0, tokens: {}, names: {} });
// Folks Finance's deposit receipts move in and out of its loans and would crowd out everything else.
const RECEIPT = /^Folks V2 /i;

// The tokens that count, from the DEX prices: { id: [priceAlgo, depthAlgo, decimals, unit] }.
export const flowTokens = (port, meta = {}) => Object.entries(port ?? {}).filter(([id, [price, depth, decimals, unit]]) => !RECEIPT.test(meta[id]?.n ?? '') && id !== '0' && Number(id) !== USDC && price > 0 && depth >= MIN_DEPTH && decimals != null && !POOL_UNIT.test(unit ?? ''));

export function transfersOf(t, id, min, out, round = t['confirmed-round'], time = t['round-time']) {
  const a = t['asset-transfer-transaction'];
  if (a && a['asset-id'] === id) {
    if (a.amount >= min) out.push([round, time, a.sender || t.sender, a.receiver, a.amount]);
    if ((a['close-amount'] ?? 0) >= min && a['close-to']) out.push([round, time, t.sender, a['close-to'], a['close-amount']]);
  }
  for (const c of t['inner-txns'] ?? []) transfersOf(c, id, min, out, round, time);
  return out;
}

async function read(id, min, from, to) {
  const out = [];
  let next = null;
  do {
    const j = await getJSON(`${IDX}/v2/transactions?tx-type=axfer&asset-id=${id}&currency-greater-than=${BigInt(min) - 1n}&min-round=${from}&max-round=${to}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`, { tries: 2 });
    for (const t of j.transactions ?? []) transfersOf(t, id, min, out);
    next = (j.transactions ?? []).length === 1000 ? j['next-token'] : null;
  } while (next);
  return out;
}

// New rounds about hourly, then back to floorRound (90 days ago), for each token.
export async function refreshTokenFlows(Tf, port, tip, floorRound, nowSec, reserveMs, meta = {}) {
  if (tip == null) return 'no chain tip';
  if (Tf.v !== VERSION) Object.assign(Tf, emptyTokenFlows());
  const list = flowTokens(port, meta);
  const due = list.map(([id, v]) => [id, v, Tf.tokens[id]]).filter(([, , s]) => !s || !(nowSec - s.failedAt < EVERY)).filter(([, , s]) => !s || nowSec - s.at >= EVERY || (floorRound != null && s.back > floorRound))
    .sort((a, b) => (a[2]?.at ?? 0) - (b[2]?.at ?? 0));
  let done = 0;
  let failed = 0;
  for (const [id, [price, , decimals]] of due) {
    if (spent(reserveMs) || failed >= 3) break; // a few failures in a row of tokens: leave the indexer alone this run
    const s = (Tf.tokens[id] ??= { fwd: tip, back: tip + 1, step: STEP, at: 0, moves: [] });
    // Half the bar, so a move still shows if the price rises.
    const min = Math.max(1, Math.floor((MIN_WORTH / 2 / price) * 10 ** decimals));
    try {
      while (s.fwd < tip && !spent(reserveMs)) {
        const to = Math.min(tip, s.fwd + STEP);
        s.moves.push(...(await read(Number(id), min, s.fwd + 1, to)));
        s.fwd = to;
      }
      while (floorRound != null && s.back > floorRound && !spent(reserveMs)) {
        const from = Math.max(floorRound, s.back - s.step);
        let got;
        try {
          got = await read(Number(id), min, from, s.back - 1);
        } catch (error) {
          // Only a query that ran too long is worth asking again over fewer rounds; a refusal is not.
          if (s.step <= 10_000 || !/HTTP 50|timeout|timed out|abort/i.test(error.message)) throw error;
          s.step = Math.floor(s.step / 4);
          continue;
        }
        s.moves.push(...got);
        s.back = from;
        s.step = Math.min(STEP, s.step * 2);
      }
      s.at = nowSec;
      delete s.failedAt;
      done++;
    } catch (error) {
      s.at = s.failedAt = nowSec; // tried again in an hour
      failed++;
      console.log(`  token ${id} flows: ${error.message}`);
    }
    s.moves = s.moves.filter((m) => m[1] > nowSec - TF_DAYS * DAY).sort((a, b) => a[0] - b[0]).slice(-KEEP);
  }
  Tf.floor = floorRound ?? Tf.floor;
  const inMoves = new Set(tokenFlowAccounts(Tf));
  for (const a of Object.keys(Tf.names)) if (!inMoves.has(a)) delete Tf.names[a];
  return `${list.length} tokens count, ${done} read, ${due.length - done} waiting, ${Object.values(Tf.tokens).reduce((n, s) => n + s.moves.length, 0)} moves kept`;
}

// The accounts in the moves, for their names.
export const tokenFlowAccounts = (Tf) => [...new Set(Object.values(Tf.tokens).flatMap((s) => s.moves.flatMap((m) => [m[2], m[3]])))];

export function buildTokenFlows(Tf, { port, meta = {}, who, nowSec }) {
  const moves = [];
  let tokens = 0, whole = 0;
  for (const [id, [price, depth, decimals, unit]] of flowTokens(port, meta)) {
    const s = Tf.tokens[id];
    if (!s) continue;
    tokens++;
    if (Tf.floor != null && s.back <= Tf.floor) whole++;
    for (const [round, time, from, to, base] of s.moves) {
      const amount = base / 10 ** decimals;
      const worth = amount * price;
      if (worth >= MIN_WORTH && worth <= depth * DEPTH_MULTIPLE) moves.push({ round, time, from, to, id: Number(id), unit: meta[id]?.u || unit || String(id), name: meta[id]?.n ?? '', amount, worth });
    }
  }
  if (!tokens) return null;
  const tag = (m) => ({ ...m, fromWho: who(m.from), toWho: who(m.to), fromName: Tf.names[m.from]?.name ?? null, toName: Tf.names[m.to]?.name ?? null });
  const windows = Object.fromEntries(Object.entries(SPANS).map(([w, span]) => {
    const list = moves.filter((m) => m.time > nowSec - span);
    const by = new Map();
    for (const m of list) {
      const e = by.get(m.id) ?? { id: m.id, unit: m.unit, name: m.name, moves: 0, amount: 0, worth: 0 };
      e.moves++;
      e.amount += m.amount;
      e.worth += m.worth;
      by.set(m.id, e);
    }
    const tagged = list.map(tag);
    // The account and group totals add up what each transfer is worth, since the tokens differ.
    const inAlgo = tagged.map((m) => ({ ...m, amount: m.worth }));
    return [w, {
      largest: tagged.reduce((top, m) => (!top || m.worth > top.worth ? m : top), null),
      accounts: accountTotals(inAlgo, who, Tf.names).slice(0, ACCOUNTS),
      ...groupsOf(inAlgo),
      moves: list.length,
      worth: list.reduce((t, m) => t + m.worth, 0),
      accountCount: new Set(list.flatMap((m) => [m.from, m.to])).size,
      tokens: [...by.values()].sort((a, b) => b.worth - a.worth),
      top: [...tagged].sort((a, b) => b.worth - a.worth).slice(0, 100),
      latest: [...tagged].sort((a, b) => b.round - a.round).slice(0, 100),
    }];
  }));
  // For the charts and the day-by-day table: each day, and each 5 minutes of the last day, in ALGO worth.
  const bucket = (size, list) => {
    const by = new Map();
    for (const m of list) {
      const k = Math.floor(m.time / size);
      const e = by.get(k) ?? { amount: 0, moves: 0 };
      e.amount += m.worth;
      e.moves++;
      by.set(k, e);
    }
    return by;
  };
  const today = Math.floor(nowSec / DAY);
  const daily = [...bucket(DAY, moves)].sort((a, b) => a[0] - b[0]).map(([k, e]) => ({ day: new Date(k * DAY * 1000).toISOString().slice(0, 10), ...e, ...(k === today ? { partial: true } : {}) }));
  const last = Math.floor(nowSec / 300);
  const fine = bucket(300, moves);
  const recent = Array.from({ length: 288 }, (_, i) => ({ t: (last - 287 + i) * 300, n: fine.get(last - 287 + i)?.amount ?? 0, moves: fine.get(last - 287 + i)?.moves ?? 0 }));
  return { asOf: Math.max(0, ...Object.values(Tf.tokens).map((s) => s.at)), windows, daily, recent, tokens, complete: whole === tokens };
}
