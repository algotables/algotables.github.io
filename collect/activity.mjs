// Activity per item (a token, an app) from one kind of transaction: how often each was used, and by
// how many wallets, in 5-minute buckets for about a day and per UTC day for a year. Tokens and Apps
// both run on this; each supplies how to find its items in a transaction.
import { IDX, getJSON, budget, spent, utcDay, addDays } from './lib.mjs';

export const WINDOWS = ['1h', '24h', '7d', '30d', '60d', '90d', '1y'];
export const DAYS = 365; // whole days kept one by one
export const BUCKET = 300; // seconds per bucket
const KEEP = 300; // buckets kept: a little over 24 hours
export const CHUNK = 1000; // rounds per query; every page of a query is fetched before any of it is applied
// The first 10 characters of an address carry 50 bits of its public key: plenty to tell wallets apart.
export const walletKey = (address) => address.slice(0, 10);
export const dayStartBucket = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000 / BUCKET);
export const daysBack = (yesterday, n) => Array.from({ length: n }, (_, i) => addDays(yesterday, -i));

export function emptyActivity() {
  return { version: 1, start: null, fwd: null, last: null, cur: null, curCount: {}, buckets: {}, seen: {}, days: {}, part: null };
}

// Every root transaction in [from, to] that is, or contains, a transaction of this type.
export async function rootsIn(type, from, to) {
  const roots = [];
  let next = null;
  do {
    const page = await getJSON(`${IDX}/v2/transactions?tx-type=${type}&min-round=${from}&max-round=${to}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const txns = page?.transactions ?? [];
    roots.push(...txns);
    next = txns.length ? page['next-token'] : null;
  } while (next);
  return roots;
}

// Wallets per item seen since a bucket.
export function walletsSince(T, from) {
  const out = {};
  for (const [id, seen] of Object.entries(T.seen)) {
    let k = 0;
    for (const b of Object.values(seen)) if (b >= from) k++;
    if (k) out[id] = k;
  }
  return out;
}

// Closes the day being collected: its counts, and the wallets last seen inside it. `kind.onClose`
// sees the finished day while the recent buckets still hold it.
function closeDay(T, kind) {
  const wallets = walletsSince(T, dayStartBucket(T.cur));
  const out = {};
  for (const [id, n] of Object.entries(T.curCount)) out[id] = [n, wallets[id] ?? 0];
  T.days[T.cur] = out;
  kind.onClose?.(T, T.cur);
}

// kind.each(root, fn) calls fn(itemId, addresses) once per use of an item in the transaction.
export function applyRoot(T, root, kind) {
  const time = root['round-time'];
  const day = utcDay(time);
  if (T.cur != null && day < T.cur) throw new Error(`transaction from ${day} after ${T.cur} had started`);
  if (day !== T.cur) {
    if (T.cur != null) closeDay(T, kind);
    T.cur = day;
    T.curCount = {};
  }
  const bucket = Math.floor(time / BUCKET);
  if (time > (T.last ?? 0)) T.last = time;
  kind.each(root, (id, addresses) => {
    T.curCount[id] = (T.curCount[id] ?? 0) + 1;
    const B = (T.buckets[bucket] ??= {});
    B[id] = (B[id] ?? 0) + 1;
    const seen = (T.seen[id] ??= {});
    for (const address of addresses) seen[walletKey(address)] = bucket;
  });
}

function pruneRecent(T) {
  const keepFrom = Math.floor((T.last ?? 0) / BUCKET) - KEEP;
  for (const b of Object.keys(T.buckets)) if (Number(b) < keepFrom) delete T.buckets[b];
  for (const [id, seen] of Object.entries(T.seen)) {
    for (const [w, b] of Object.entries(seen)) if (b < keepFrom) delete seen[w];
    if (!Object.keys(seen).length) delete T.seen[id];
  }
}

// Rounds since the last run, up to `to` (a round the header collector has already seen, so the
// indexer has it). The first run starts at the beginning of `startDay`. `kind.prepare(roots)` runs
// on each chunk before it's applied; if it returns false, the run stops there and the chunk waits.
export async function collectForward(T, kind, { chainDays, to, startDay, capBytes, reserveMs }) {
  if (T.fwd == null) {
    const first = chainDays[startDay]?.first;
    if (first == null) throw new Error(`no header data for ${startDay} yet`);
    T.start = startDay;
    T.fwd = first - 1;
  }
  const startBytes = budget.bytes;
  let roots = 0;
  while (T.fwd < to && budget.bytes - startBytes < capBytes && !spent(reserveMs)) {
    const from = T.fwd + 1;
    const end = Math.min(to, from + CHUNK - 1);
    const batch = await rootsIn(kind.type, from, end);
    if (kind.prepare && (await kind.prepare(batch)) === false) break;
    for (const root of batch) applyRoot(T, root, kind);
    T.fwd = end;
    roots += batch.length;
    pruneRecent(T);
  }
  return `${roots} transactions, now at round ${T.fwd}`;
}

// Days older than DAYS leave the daily map.
export function pruneDays(T, today) {
  const oldest = addDays(today, -DAYS);
  for (const day of Object.keys(T.days)) if (day < oldest) delete T.days[day];
  if (T.part && T.part.day < oldest) T.part = null;
}

// Consistency checks shared by every kind; `fail` throws.
export function checkDays(T, before, chainDays, fail) {
  if (before.fwd != null && T.fwd < before.fwd) fail('the forward cursor went backwards');
  for (const [day, counts] of Object.entries(T.days)) {
    let sum = 0;
    for (const [id, [n, w]] of Object.entries(counts)) {
      if (!Number.isInteger(n) || n < 1 || !Number.isInteger(w) || w < 1 || w > 3 * n) fail(`${day} item ${id} has ${n} uses and ${w} wallets`);
      sum += n;
    }
    const D = chainDays[day];
    if (D?.tc0 != null && sum > D.tc1 - D.tc0 + 100_000) fail(`${day} has ${sum} uses but only about ${D.tc1 - D.tc0} transactions`);
  }
}

// Uses in each 5-minute bucket of the last day, oldest first, ending with the newest block collected: the window
// charts draw the last hour from these, and the last 24 hours by the hour.
export function recentSeries(T) {
  if (T.last == null) return [];
  const last = Math.floor(T.last / BUCKET);
  return Array.from({ length: 288 }, (_, i) => {
    const items = T.buckets[last - 287 + i];
    return { t: (last - 287 + i) * BUCKET, n: items ? Object.values(items).reduce((sum, n) => sum + n, 0) : 0 };
  });
}

// For each window, every item's uses and wallets. 1h and 24h run up to the newest block collected;
// the others are whole UTC days up to yesterday, with wallets as a daily average (a day an item
// wasn't used counts as zero).
export function windowTotals(T, today) {
  const yesterday = addDays(today, -1);
  const lastBucket = Math.floor(T.last / BUCKET);
  const rolling = (buckets) => {
    const from = lastBucket - buckets + 1;
    const counts = {};
    for (const [b, items] of Object.entries(T.buckets)) {
      if (Number(b) < from) continue;
      for (const [id, n] of Object.entries(items)) counts[id] = (counts[id] ?? 0) + n;
    }
    const covered = T.start != null && Date.parse(`${T.start}T00:00:00Z`) / 1000 <= from * BUCKET;
    return { counts, wallets: walletsSince(T, from), coverage: { complete: covered }, from };
  };
  const daily = (days) => {
    const have = days.filter((d) => T.days[d]).sort();
    const counts = {};
    const walletDays = {};
    for (const d of have) {
      for (const [id, [n, w]] of Object.entries(T.days[d])) {
        counts[id] = (counts[id] ?? 0) + n;
        walletDays[id] = (walletDays[id] ?? 0) + w;
      }
    }
    const wallets = Object.fromEntries(Object.entries(walletDays).map(([id, w]) => [id, w / Math.max(1, have.length)]));
    // The days collected, as runs of consecutive days: a backfill still under way leaves a gap.
    const ranges = [];
    for (const d of have) {
      const run = ranges.at(-1);
      if (run && addDays(run[1], 1) === d) run[1] = d;
      else ranges.push([d, d]);
    }
    return { counts, wallets, coverage: { complete: have.length === days.length, days: have.length, of: days.length, from: have[0] ?? null, to: have.at(-1) ?? null, ranges }, days: have };
  };
  return {
    '1h': rolling(12),
    '24h': rolling(288),
    '7d': daily(daysBack(yesterday, 7)),
    '30d': daily(daysBack(yesterday, 30)),
    '60d': daily(daysBack(yesterday, 60)),
    '90d': daily(daysBack(yesterday, 90)),
    '1y': daily(daysBack(yesterday, 365)),
  };
}
