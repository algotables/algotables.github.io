// Asset transfers -> per-token activity. Transfers and active wallets are kept in 5-minute buckets
// for the last day (the 1h and 24h windows) and per UTC day for 90 days. The busiest tokens also get
// a page: their settings and largest holders, refreshed weekly.
import { IDX, ALGOD, getJSON, budget, spent, utcDay, addDays } from './lib.mjs';
import { nfdNames } from './sources.mjs';

export const TOKEN_DAYS = 90; // full days kept one by one
export const WINDOWS = ['1h', '24h', '7d', '30d', '60d', '90d'];
const BUCKET = 300; // seconds per bucket
const KEEP = 300; // buckets kept: a little over 24 hours
const CHUNK = 1000; // rounds per query; every page of a query is fetched before any of it is applied
// The first 10 characters of an address carry 50 bits of its public key: plenty to tell wallets apart.
const walletKey = (address) => address.slice(0, 10);
const WEEK = 7 * 86_400;
export const PAGE_TOP = 100; // a token in the top 100 of any window gets a page
const ZERO = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ';
// The ARC-54 burn app (1257620981): whatever it holds is burned for good.
export const BURN = 'BNFIREKGRXEHCFOEQLTX3PU5SUCMRKDU7WHNBGZA4SXPW42OAHZBP7BPHY';
const address = (a) => (a && a !== ZERO ? a : null);

export function emptyTokens() {
  return { version: 1, start: null, fwd: null, last: null, cur: null, curCount: {}, buckets: {}, seen: {}, days: {}, part: null, meta: {}, pages: {} };
}

// Calls fn(assetId, addresses) for each asset transfer in a transaction and its inner transactions
// that moves a non-zero amount. Opt-ins (zero to yourself) and other zero-amount transfers don't count.
export function eachTransfer(txn, fn) {
  if (txn['tx-type'] === 'axfer') {
    const a = txn['asset-transfer-transaction'] ?? {};
    const closed = (a['close-amount'] ?? 0) > 0;
    if ((a.amount ?? 0) > 0 || closed) {
      const from = a.sender || txn.sender; // a.sender is set when an asset's clawback moves it
      const addresses = [from, a.receiver];
      if (closed && a['close-to']) addresses.push(a['close-to']);
      fn(a['asset-id'], addresses.filter(Boolean));
    }
  }
  for (const inner of txn['inner-txns'] ?? []) eachTransfer(inner, fn);
}

// Every root transaction in [from, to] that is, or contains, an asset transfer.
async function rootsIn(from, to) {
  const roots = [];
  let next = null;
  do {
    const page = await getJSON(`${IDX}/v2/transactions?tx-type=axfer&min-round=${from}&max-round=${to}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const txns = page?.transactions ?? [];
    roots.push(...txns);
    next = txns.length ? page['next-token'] : null;
  } while (next);
  return roots;
}

const dayStartBucket = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000 / BUCKET);

// Closes the day being collected: its transfers, and the wallets last seen inside it.
function closeDay(T) {
  const from = dayStartBucket(T.cur);
  const out = {};
  for (const [id, transfers] of Object.entries(T.curCount)) {
    let wallets = 0;
    for (const b of Object.values(T.seen[id] ?? {})) if (b >= from) wallets++;
    out[id] = [transfers, wallets];
  }
  T.days[T.cur] = out;
}

export function applyRoot(T, root) {
  const time = root['round-time'];
  const day = utcDay(time);
  if (T.cur != null && day < T.cur) throw new Error(`transaction from ${day} after ${T.cur} had started`);
  if (day !== T.cur) {
    if (T.cur != null) closeDay(T);
    T.cur = day;
    T.curCount = {};
  }
  const bucket = Math.floor(time / BUCKET);
  if (time > (T.last ?? 0)) T.last = time;
  eachTransfer(root, (id, addresses) => {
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
// indexer has it). The first run starts at the beginning of yesterday, so that day is whole.
export async function tokensForward(T, chainDays, to, today, capBytes, reserveMs) {
  if (T.fwd == null) {
    const yesterday = addDays(today, -1);
    const first = chainDays[yesterday]?.first;
    if (first == null) throw new Error(`no header data for ${yesterday} yet`);
    T.start = yesterday;
    T.fwd = first - 1;
  }
  const startBytes = budget.bytes;
  let roots = 0;
  while (T.fwd < to && budget.bytes - startBytes < capBytes && !spent(reserveMs)) {
    const from = T.fwd + 1;
    const end = Math.min(to, from + CHUNK - 1);
    const batch = await rootsIn(from, end);
    for (const root of batch) applyRoot(T, root);
    T.fwd = end;
    roots += batch.length;
    pruneRecent(T);
  }
  return `${roots} transactions, now at round ${T.fwd}`;
}

// A day collected out of order (backfill): transfers and the set of wallets per token.
export function addToPart(P, root) {
  eachTransfer(root, (id, addresses) => {
    P.count[id] = (P.count[id] ?? 0) + 1;
    const set = (P.wallets[id] ??= {});
    for (const address of addresses) set[walletKey(address)] = 1;
  });
}
export const partTotals = (P) => Object.fromEntries(Object.entries(P.count).map(([id, t]) => [id, [t, Object.keys(P.wallets[id]).length]]));

// Whole days before forward collection began, newest first, back to TOKEN_DAYS days ago.
// A day can take several runs; its progress is kept in T.part.
export async function tokensBackfill(T, chainDays, today, reserveMs) {
  if (T.start == null) return 'waiting for forward collection to start';
  const oldest = addDays(today, -TOKEN_DAYS);
  let finished = 0;
  while (!spent(reserveMs)) {
    if (!T.part) {
      let day = addDays(T.start, -1);
      while (day >= oldest && T.days[day]) day = addDays(day, -1);
      if (day < oldest) break;
      const D = chainDays[day];
      if (!D || D.last - D.first + 1 !== D.blocks) throw new Error(`no complete header data for ${day}`);
      T.part = { day, next: D.first, last: D.last, count: {}, wallets: {} };
    }
    const P = T.part;
    const end = Math.min(P.last, P.next + CHUNK - 1);
    const batch = await rootsIn(P.next, end);
    for (const root of batch) addToPart(P, root);
    P.next = end + 1;
    if (P.next > P.last) {
      T.days[P.day] = partTotals(P);
      T.part = null;
      finished++;
    }
  }
  const pending = T.part ? `, ${T.part.day} in progress` : '';
  return `${finished} days finished${pending}, ${Object.keys(T.days).length} of ${TOKEN_DAYS} kept`;
}

// Whole days still to backfill (forward collection covers its start day onward).
export function tokenDaysMissing(T, today) {
  if (T.start == null) return TOKEN_DAYS;
  let missing = 0;
  for (let day = addDays(T.start, -1); day >= addDays(today, -TOKEN_DAYS); day = addDays(day, -1)) if (!T.days[day]) missing++;
  return missing;
}

// Days older than TOKEN_DAYS leave the daily map.
export function pruneTokenDays(T, today) {
  const oldest = addDays(today, -TOKEN_DAYS);
  for (const day of Object.keys(T.days)) if (day < oldest) delete T.days[day];
  if (T.part && T.part.day < oldest) T.part = null;
  delete T.ytd; // year-to-date totals were dropped on Nov 28, 2026
}

// Names, unit names and supply for the tokens on the leaderboards, refreshed weekly.
export async function refreshTokenMeta(T, ids, nowSec, maxRequests, reserveMs) {
  let fetched = 0;
  for (const id of ids) {
    const known = T.meta[id];
    if (known && nowSec - known.at < 7 * 86_400) continue;
    if (fetched >= maxRequests || spent(reserveMs)) break;
    const json = await getJSON(`${IDX}/v2/assets/${id}?include-all=true`, { allow: [404] });
    const p = json?.asset?.params ?? {};
    T.meta[id] = { n: p.name ?? null, u: p['unit-name'] ?? null, t: p.total ?? null, gone: Boolean(json?.asset?.deleted), at: nowSec };
    fetched++;
  }
  // Forget tokens that have dropped out of the last 90 days.
  const active = new Set(Object.values(T.days).flatMap((d) => Object.keys(d)));
  for (const id of Object.keys(T.meta)) if (!active.has(id) && !T.curCount[id]) delete T.meta[id];
  return `${fetched} fetched, ${Object.keys(T.meta).length} known`;
}

// The accounts holding more than a thousandth of the circulating supply, largest first. Circulating
// follows ARC-54: the total minus what the reserve holds and what has been burned. Neither the reserve
// nor the burn address is listed, since neither balance is in circulation.
export function summarizeHolders(balances, { total, reserve, reserveAmount, burnAmount = 0 }) {
  const circ = Math.max(0, total - reserveAmount - burnAmount);
  const threshold = Math.floor(circ / 1000);
  const list = balances
    .filter((b) => b.address !== reserve && b.address !== BURN && b.amount > threshold)
    .sort((a, b) => b.amount - a.amount || (a.address < b.address ? -1 : 1));
  return { circ, above: list.length, aboveSum: list.reduce((sum, b) => sum + b.amount, 0), top: list.slice(0, 10).map((b) => [b.address, b.amount]) };
}

// Weekly, for each token with a page: its settings, and its largest holders with their names. Tokens
// never refreshed go first, then the oldest. Fewer than 1,000 accounts can each hold over a thousandth
// of the circulating supply, so one indexer page has them all.
export async function refreshTokenPages(T, ids, nowSec, maxTokens, reserveMs) {
  T.pages ??= {};
  const want = new Set(ids);
  for (const id of Object.keys(T.pages)) if (!want.has(id) && nowSec - T.pages[id].at > WEEK) delete T.pages[id];
  const due = ids.filter((id) => !T.pages[id] || nowSec - T.pages[id].at > WEEK).sort((a, b) => (T.pages[a]?.at ?? 0) - (T.pages[b]?.at ?? 0)).slice(0, maxTokens);
  const done = [];
  for (const id of due) {
    if (spent(reserveMs)) break;
    const old = T.pages[id];
    const json = await getJSON(`${IDX}/v2/assets/${id}?include-all=true`, { allow: [404] });
    const p = json?.asset?.params ?? {};
    const entry = {
      at: nowSec,
      d: p.decimals ?? 0,
      t: p.total ?? null,
      c: address(p.creator),
      m: address(p.manager),
      r: address(p.reserve),
      f: address(p.freeze),
      k: address(p.clawback),
      df: Boolean(p['default-frozen']),
      cr: json?.asset?.['created-at-round'] ?? null,
      gone: !json?.asset || Boolean(json.asset.deleted),
      names: old?.names ?? {},
    };
    if (!entry.gone && entry.t != null) {
      const held = async (a) => (await getJSON(`${ALGOD}/v2/accounts/${a}/assets/${id}`, { allow: [404] }))?.['asset-holding']?.amount ?? 0;
      const reserveAmount = entry.r ? await held(entry.r) : 0;
      const burnAmount = entry.r === BURN ? 0 : await held(BURN);
      const threshold = BigInt(Math.floor(Math.max(0, entry.t - reserveAmount - burnAmount) / 1000));
      const balances = [];
      let next = null;
      do {
        const page = await getJSON(`${IDX}/v2/assets/${id}/balances?currency-greater-than=${threshold}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
        const got = page?.balances ?? [];
        balances.push(...got);
        next = got.length === 1000 ? page['next-token'] : null;
      } while (next && balances.length < 5000);
      Object.assign(entry, { res: reserveAmount, burn: burnAmount }, summarizeHolders(balances, { total: entry.t, reserve: entry.r, reserveAmount, burnAmount }));
    }
    T.pages[id] = entry;
    done.push(id);
  }

  // Names for the accounts a page shows. A failure here keeps the names already known.
  const problems = [];
  const shown = (e) => [...(e.top ?? []).map(([a]) => a), e.c, e.m, e.r].filter(Boolean);
  try {
    const found = await nfdNames([...new Set(done.flatMap((id) => shown(T.pages[id])))], reserveMs);
    for (const id of done) {
      const e = T.pages[id];
      const names = {};
      for (const a of shown(e)) {
        const name = a in found ? found[a] : e.names[a];
        if (name) names[a] = name;
      }
      e.names = names;
    }
  } catch (error) {
    problems.push(`names: ${error.message}`);
  }
  const summary = `${done.length} refreshed, ${Object.keys(T.pages).length} kept`;
  if (problems.length) throw new Error(`${summary}; ${problems.join('; ')}`);
  return summary;
}

// Consistency checks; a failure means this run's token changes are thrown away.
export function verifyTokens(T, before, chainDays) {
  const fail = (message) => {
    throw new Error(`tokens: ${message}`);
  };
  if (before.fwd != null && T.fwd < before.fwd) fail('the forward cursor went backwards');
  for (const [day, counts] of Object.entries(T.days)) {
    let sum = 0;
    for (const [id, [t, w]] of Object.entries(counts)) {
      if (!Number.isInteger(t) || t < 1 || !Number.isInteger(w) || w < 1 || w > 3 * t) fail(`${day} token ${id} has ${t} transfers and ${w} wallets`);
      sum += t;
    }
    const D = chainDays[day];
    if (D?.tc0 != null && sum > D.tc1 - D.tc0 + 100_000) fail(`${day} has ${sum} transfers but only about ${D.tc1 - D.tc0} transactions`);
  }
  if (T.part && T.part.next > T.part.last + 1) fail('the backfill cursor ran past its day');
  for (const [id, e] of Object.entries(T.pages ?? {})) {
    if (e.top && e.aboveSum > e.circ * 1.01 + 1) fail(`token ${id}'s holders have more than its circulating supply`);
  }
}

const daysBack = (yesterday, n) => Array.from({ length: n }, (_, i) => addDays(yesterday, -i));

// The leaderboards: for each window, every token's transfers and active wallets, busiest first.
// 1h and 24h run up to the newest block collected; the others are whole UTC days up to yesterday.
// Plus a page for each token in the top `pageTop` of any window: every window, and day by day.
export function buildTokens(T, today, { top = 500, pageTop = PAGE_TOP } = {}) {
  if (T.last == null) return null;
  const yesterday = addDays(today, -1);
  const lastBucket = Math.floor(T.last / BUCKET);
  const out = { asOf: T.last, windows: {} };

  const rolling = (buckets) => {
    const from = lastBucket - buckets + 1;
    const transfers = {};
    for (const [b, counts] of Object.entries(T.buckets)) {
      if (Number(b) < from) continue;
      for (const [id, c] of Object.entries(counts)) transfers[id] = (transfers[id] ?? 0) + c;
    }
    const wallets = {};
    for (const [id, seen] of Object.entries(T.seen)) {
      let k = 0;
      for (const b of Object.values(seen)) if (b >= from) k++;
      if (k) wallets[id] = k;
    }
    const covered = T.start != null && Date.parse(`${T.start}T00:00:00Z`) / 1000 <= (from * BUCKET);
    return { transfers, wallets, coverage: { complete: covered } };
  };

  // Sums whole days. Wallets become a daily average: each day's distinct wallets, averaged over the
  // days covered (a token idle on a day counts that day as zero).
  const daily = (days) => {
    const have = days.filter((d) => T.days[d]).sort();
    const transfers = {};
    const walletDays = {};
    for (const d of have) {
      for (const [id, [t, w]] of Object.entries(T.days[d])) {
        transfers[id] = (transfers[id] ?? 0) + t;
        walletDays[id] = (walletDays[id] ?? 0) + w;
      }
    }
    const wallets = Object.fromEntries(Object.entries(walletDays).map(([id, w]) => [id, w / Math.max(1, have.length)]));
    return { transfers, wallets, coverage: { complete: have.length === days.length, days: have.length, of: days.length, from: have[0] ?? null, to: have.at(-1) ?? null } };
  };

  const raw = {
    '1h': rolling(12),
    '24h': rolling(288),
    '7d': daily(daysBack(yesterday, 7)),
    '30d': daily(daysBack(yesterday, 30)),
    '60d': daily(daysBack(yesterday, 60)),
    '90d': daily(daysBack(yesterday, 90)),
  };
  const ranked = {};
  for (const w of WINDOWS) {
    const { transfers, wallets, coverage } = raw[w];
    const total = Object.values(transfers).reduce((a, b) => a + b, 0);
    const rows = Object.entries(transfers)
      .filter(([id]) => T.meta[id]?.t !== 1) // one-of-one NFTs aren't tokens
      .map(([id, t]) => ({ id: Number(id), name: T.meta[id]?.n ?? null, unit: T.meta[id]?.u ?? null, transfers: t, wallets: wallets[id] ?? 0, share: total ? t / total : 0 }))
      .sort((a, b) => b.transfers - a.transfers || b.wallets - a.wallets || a.id - b.id);
    rows.forEach((r, i) => (r.rank = i + 1));
    ranked[w] = new Map(rows.map((r) => [String(r.id), r]));
    out.windows[w] = { coverage, total, tokens: rows.length, rows: rows.slice(0, top) };
  }
  // Every window side by side for each token on any leaderboard (zero where it didn't move).
  const ids = [...new Set(WINDOWS.flatMap((w) => out.windows[w].rows.map((r) => String(r.id))))];
  out.table = ids
    .map((id) => {
      const entry = { id: Number(id), name: T.meta[id]?.n ?? null, unit: T.meta[id]?.u ?? null };
      for (const w of WINDOWS) {
        entry[`transfers_${w}`] = raw[w].transfers[id] ?? 0;
        entry[`wallets_${w}`] = Number((raw[w].wallets[id] ?? 0).toFixed(2));
      }
      return entry;
    })
    .sort((a, b) => b['transfers_24h'] - a['transfers_24h'] || b['transfers_30d'] - a['transfers_30d'] || a.id - b.id);

  const pageIds = [...new Set(WINDOWS.flatMap((w) => out.windows[w].rows.slice(0, pageTop).map((r) => String(r.id))))];
  const series = daysBack(yesterday, TOKEN_DAYS).reverse();
  const walletsSince = (id, day) => {
    const from = dayStartBucket(day);
    let k = 0;
    for (const b of Object.values(T.seen[id] ?? {})) if (b >= from) k++;
    return k;
  };
  out.pages = pageIds.map((id) => {
    // Whole days from the daily map; the day still being collected is marked partial.
    const daily = series.map((day) => {
      if (T.days[day]) {
        const v = T.days[day][id];
        return { day, transfers: v?.[0] ?? 0, wallets: v?.[1] ?? 0 };
      }
      if (day === T.cur) return { day, transfers: T.curCount[id] ?? 0, wallets: walletsSince(id, day), partial: true };
      return { day, transfers: null, wallets: null };
    });
    if (T.cur === today) daily.push({ day: today, transfers: T.curCount[id] ?? 0, wallets: walletsSince(id, today), partial: true });
    const e = T.pages?.[id];
    return {
      id: Number(id),
      name: T.meta[id]?.n ?? null,
      unit: T.meta[id]?.u ?? null,
      windows: Object.fromEntries(
        WINDOWS.map((w) => {
          const r = ranked[w].get(id);
          return [w, { transfers: r?.transfers ?? 0, wallets: r?.wallets ?? 0, rank: r?.rank ?? null, share: r?.share ?? 0 }];
        }),
      ),
      daily,
      info: e
        ? {
            asOf: e.at,
            deleted: e.gone,
            decimals: e.d,
            total: e.t,
            creator: e.c,
            manager: e.m,
            reserve: e.r,
            freeze: e.f,
            clawback: e.k,
            defaultFrozen: e.df,
            createdRound: e.cr,
            reserveHolds: e.res ?? null,
            burned: e.burn ?? null,
            circulating: e.circ ?? null,
            accountsOverTenthPercent: e.above ?? null,
            amountOverTenthPercent: e.aboveSum ?? null,
            holders: (e.top ?? []).map(([a, amount]) => ({ address: a, amount, name: e.names?.[a] ?? null })),
            names: e.names ?? {},
          }
        : null,
    };
  });
  return out;
}

// Token IDs worth naming: everything on any leaderboard, best-ranked first, so the top of every
// list gets its name before the long tail does.
export function leaderboardIds(built) {
  const lists = Object.values(built?.windows ?? {}).map((w) => w.rows);
  const ids = new Set();
  const longest = Math.max(0, ...lists.map((rows) => rows.length));
  for (let i = 0; i < longest; i++) for (const rows of lists) if (rows[i]) ids.add(String(rows[i].id));
  return [...ids];
}
