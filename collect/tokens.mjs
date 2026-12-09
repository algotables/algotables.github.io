// Asset transfers -> per-token activity (see activity.mjs): transfers and active wallets per token,
// for about a day in 5-minute buckets and per UTC day for a year. The busiest tokens also get a page:
// their settings and largest holders, refreshed weekly.
import { IDX, ALGOD, getJSON, spent, addDays } from './lib.mjs';
import { nfdNames } from './sources.mjs';
import { WINDOWS, NEAR_WINDOWS, GENESIS, foldDay, isFolded, monthlySeries, DAYS, CHUNK, walletKey, dayStartBucket, daysBack, emptyActivity, rootsIn, applyRoot as applyActivity, collectForward, pruneDays, checkDays, windowTotals, recentSeries } from './activity.mjs';

export { WINDOWS, NEAR_WINDOWS };
export const TOKEN_DAYS = DAYS;
const WEEK = 7 * 86_400;
export const PAGE_TOP = 500; // every token on the leaderboards (the top 500 of any window) gets a page
export const HOLDER_PAGES_TOP = 100; // and one in the top 100 of any window gives its largest holders a page too
const ZERO = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ';
// The ARC-54 burn app (1257620981): whatever it holds is burned for good.
export const BURN = 'BNFIREKGRXEHCFOEQLTX3PU5SUCMRKDU7WHNBGZA4SXPW42OAHZBP7BPHY';
const address = (a) => (a && a !== ZERO ? a : null);

export function emptyTokens() {
  return { ...emptyActivity(), meta: {}, pages: {} };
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

const TOKENS = { type: 'axfer', each: eachTransfer };

export const applyRoot = (T, root) => applyActivity(T, root, TOKENS);

// Rounds since the last run. The first run starts at the beginning of yesterday, so that day is whole.
export const tokensForward = (T, chainDays, to, today, capBytes, reserveMs) =>
  collectForward(T, TOKENS, { chainDays, to, startDay: addDays(today, -1), capBytes, reserveMs });

// A day collected out of order (backfill): transfers and the set of wallets per token.
export function addToPart(P, root) {
  eachTransfer(root, (id, addresses) => {
    P.count[id] = (P.count[id] ?? 0) + 1;
    const set = (P.wallets[id] ??= {});
    for (const address of addresses) set[walletKey(address)] = 1;
  });
}
export const partTotals = (P) => Object.fromEntries(Object.entries(P.count).map(([id, t]) => [id, [t, Object.keys(P.wallets[id]).length]]));

// The first round of a UTC day, found from block times: `timeOf(round)` is the block's timestamp, `before` the first
// round of the day after it. Interpolates (block times are steady within a day), then bisects, so about eight lookups.
export async function firstRoundOn(day, before, timeOf) {
  const target = Date.parse(`${day}T00:00:00Z`) / 1000;
  let hi = before; // its time is on a later day, so at or after the target
  let lo = Math.max(1, before - 45_000); // a day is under 45,000 rounds, so this is before the target...
  let tlo = await timeOf(lo);
  if (tlo >= target) return lo === 1 ? 1 : firstRoundOn(day, lo, timeOf); // ...unless block times were slower
  let thi = await timeOf(hi);
  for (let i = 0; hi - lo > 1; i++) {
    let mid = Math.floor(lo + ((target - tlo) / Math.max(1, thi - tlo)) * (hi - lo));
    if (i % 3 === 2) mid = Math.floor((lo + hi) / 2); // every third step bisects, so interpolation can't stall
    mid = Math.min(hi - 1, Math.max(lo + 1, mid));
    const t = await timeOf(mid);
    if (t < target) {
      lo = mid;
      tlo = t;
    } else {
      hi = mid;
      thi = t;
    }
  }
  return hi;
}

// The first and last round of a day older than the header data goes: kept in T.arch.b as the first round of each day.
async function olderBounds(T, chainDays, day) {
  const next = addDays(day, 1);
  const A = (T.arch ??= { months: {} });
  A.b ??= {};
  const nextFirst = chainDays[next]?.first ?? A.b[next];
  if (nextFirst == null) throw new Error(`no round for the start of ${next}`);
  if (chainDays[day]?.first != null && chainDays[day].last - chainDays[day].first + 1 === chainDays[day].blocks) return [chainDays[day].first, chainDays[day].last];
  if (A.b[day] == null) {
    const timeOf = async (round) => (await getJSON(`${IDX}/v2/blocks/${round}?header-only=true`)).timestamp;
    A.b[day] = await firstRoundOn(day, nextFirst, timeOf);
  }
  return [A.b[day], nextFirst - 1];
}

// Whole days before forward collection began, newest first, back to a year ago. Then the years before that, back
// to the first block: those days are folded into months as they finish. A day can take several runs; its progress
// is kept in T.part.
export async function tokensBackfill(T, chainDays, today, reserveMs, until = Infinity) {
  if (T.start == null) return 'waiting for forward collection to start';
  const oldest = addDays(today, -TOKEN_DAYS);
  let finished = 0;
  while (!spent(reserveMs) && Date.now() < until) {
    if (!T.part) {
      let day = addDays(T.start, -1);
      while (day >= oldest && T.days[day]) day = addDays(day, -1);
      if (day < oldest) {
        // The year is whole: carry on below it.
        day = addDays(oldest, -1);
        while (day >= GENESIS && isFolded(T, day)) day = addDays(day, -1);
        if (day < GENESIS) break;
        const [first, last] = await olderBounds(T, chainDays, day);
        T.part = { day, next: first, last, count: {}, wallets: {} };
      } else {
        const D = chainDays[day];
        if (!D || D.last - D.first + 1 !== D.blocks) throw new Error(`no complete header data for ${day}`);
        T.part = { day, next: D.first, last: D.last, count: {}, wallets: {} };
      }
    }
    const P = T.part;
    const end = Math.min(P.last, P.next + CHUNK - 1);
    const batch = await rootsIn('axfer', P.next, end);
    for (const root of batch) addToPart(P, root);
    P.next = end + 1;
    if (P.next > P.last) {
      if (P.day < oldest) foldDay(T, P.day, partTotals(P));
      else T.days[P.day] = partTotals(P);
      T.part = null;
      finished++;
    }
  }
  const pending = T.part ? `, ${T.part.day} in progress` : '';
  return `${finished} days finished${pending}, ${Object.keys(T.days).length} of ${TOKEN_DAYS} kept, ${tokenDaysMissing(T, today)} to go in the year`;
}

// Whole days still to backfill in the year (forward collection covers its start day onward).
export function tokenDaysMissing(T, today) {
  if (T.start == null) return TOKEN_DAYS;
  let missing = 0;
  for (let day = addDays(T.start, -1); day >= addDays(today, -TOKEN_DAYS); day = addDays(day, -1)) if (!T.days[day]) missing++;
  return missing;
}

// True once every day from the first block to a year ago is folded into its month.
export function tokenArchiveDone(T, today) {
  for (let day = addDays(today, -TOKEN_DAYS - 1); day >= GENESIS; day = addDays(day, -1)) if (!isFolded(T, day)) return false;
  return true;
}

// Days older than TOKEN_DAYS leave the daily map.
export function pruneTokenDays(T, today) {
  pruneDays(T, today);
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
  // Forget tokens that have dropped out of the last year.
  const active = new Set([...Object.values(T.days), ...Object.values(T.arch?.months ?? {}).map((m) => m.c)].flatMap((d) => Object.keys(d)));
  for (const id of Object.keys(T.meta)) if (!active.has(id) && !T.curCount[id]) delete T.meta[id];
  return `${fetched} fetched, ${Object.keys(T.meta).length} known`;
}

// The accounts holding more than a thousandth of the circulating supply, largest first. Circulating
// follows ARC-54: the total minus what the reserve holds and what has been burned. Neither the reserve
// nor the burn address is listed, since neither balance is in circulation.
export function summarizeHolders(balances, { total, reserve, reserveAmount, burnAmount = 0 }) {
  // A supply past 2^53 (a Tinyman pool token has 2^64) can't be subtracted exactly in a number: take what
  // everyone else holds instead.
  const others = balances.filter((b) => b.address !== reserve && b.address !== BURN).reduce((sum, b) => sum + b.amount, 0);
  const circ = Number.isSafeInteger(total) ? Math.max(0, total - reserveAmount - burnAmount) : others;
  const threshold = Math.floor(circ / 1000);
  const list = balances
    .filter((b) => b.address !== reserve && b.address !== BURN && b.amount > threshold)
    .sort((a, b) => b.amount - a.amount || (a.address < b.address ? -1 : 1));
  return { circ, above: list.length, aboveSum: list.reduce((sum, b) => sum + b.amount, 0), top: list.slice(0, 10).map((b) => [b.address, b.amount]) };
}

export const DEEP_HOLDERS = 500;
// Holders above a threshold, up to `maxPages` pages of 1,000; `complete` is false if there were more.
async function balancesAbove(id, threshold, maxPages) {
  const rows = [];
  let next = null;
  for (let pages = 0; pages < maxPages; pages++) {
    const page = await getJSON(`${IDX}/v2/assets/${id}/balances?currency-greater-than=${threshold}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const got = page?.balances ?? [];
    rows.push(...got);
    if (got.length < 1000) return { rows, complete: true };
    next = page['next-token'];
  }
  return { rows, complete: false };
}

// Weekly, for each token with a page: its settings, and its largest holders with their names. Tokens
// never refreshed go first, then the oldest. Fewer than 1,000 accounts can each hold over a thousandth
// of the circulating supply, so one indexer page has them all.
export async function refreshTokenPages(T, ids, nowSec, maxTokens, reserveMs, deep = new Set()) {
  T.pages ??= {};
  const want = new Set(ids);
  for (const id of Object.keys(T.pages)) if (!want.has(id) && nowSec - T.pages[id].at > WEEK) delete T.pages[id];
  const needsDeep = (id) => Number(deep.has(id) && T.pages[id] && T.pages[id].deep === undefined && !T.pages[id].gone && T.pages[id].circ > 0); // the busiest tokens get their 500 holders first
  const due = ids.filter((id) => !T.pages[id] || nowSec - T.pages[id].at > WEEK || (deep.has(id) && T.pages[id].deep === undefined && !T.pages[id].gone && T.pages[id].circ > 0)).sort((a, b) => needsDeep(b) - needsDeep(a) || (T.pages[a]?.at ?? 0) - (T.pages[b]?.at ?? 0)).slice(0, maxTokens);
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
      const { rows: balances } = await balancesAbove(id, threshold, 5);
      const summary = summarizeHolders(balances, { total: entry.t, reserve: entry.r, reserveAmount, burnAmount });
      Object.assign(entry, { res: reserveAmount, burn: burnAmount }, summary);
      delete entry.deep;
      if (deep.has(id) && summary.circ > 0) {
        // The 500 largest: the indexer lists holders in address order, so lower the threshold until a whole
        // list above it has 500, and take the largest of that. A list too long to read whole (over 10 pages) stops the descent.
        let list = balances;
        const others = (rows) => rows.filter((b) => b.address !== entry.r && b.address !== BURN);
        for (const factor of [3, 10, 30, 100, 1_000, 10_000, Infinity]) {
          if (others(list).length >= DEEP_HOLDERS) break;
          const got = await balancesAbove(id, factor === Infinity ? 0n : BigInt(Math.floor(summary.circ / (1000 * factor))), 10);
          if (!got.complete) break;
          list = got.rows;
        }
        entry.deep = others(list).sort((a, b) => b.amount - a.amount || (a.address < b.address ? -1 : 1)).slice(0, DEEP_HOLDERS).map((b) => [b.address, b.amount]);
      }
    }
    T.pages[id] = entry;
    done.push(id);
  }

  // Names for the accounts a page shows. A failure here keeps the names already known.
  const problems = [];
  const shown = (e) => [...(e.top ?? []).map(([a]) => a), ...(e.deep ?? []).slice(0, 50).map(([a]) => a), e.c, e.m, e.r].filter(Boolean);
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
  checkDays(T, before, chainDays, fail);
  if (T.part && T.part.next > T.part.last + 1) fail('the backfill cursor ran past its day');
  for (const [id, e] of Object.entries(T.pages ?? {})) {
    if (e.top && e.aboveSum > e.circ * 1.01 + 1) fail(`token ${id}'s holders have more than its circulating supply`);
  }
}

// The leaderboards: for each window, every token's transfers and active wallets, busiest first.
// 1h and 24h run up to the newest block collected; the others are whole UTC days up to yesterday.
// Plus a page for each token in the top `pageTop` of any window: every window, and day by day.
export function buildTokens(T, today, { top = 500, pageTop = PAGE_TOP, holderTop = HOLDER_PAGES_TOP } = {}) {
  if (T.last == null) return null;
  const yesterday = addDays(today, -1);
  const out = { asOf: T.last, windows: {} };
  const raw = Object.fromEntries(Object.entries(windowTotals(T, today)).map(([w, W]) => [w, { transfers: W.counts, wallets: W.wallets, coverage: W.coverage, extra: W.extra ?? 0 }]));
  const ranked = {};
  for (const w of WINDOWS) {
    const { transfers, wallets, coverage } = raw[w];
    const total = Object.values(transfers).reduce((a, b) => a + b, 0) + raw[w].extra;
    const rows = Object.entries(transfers)
      .filter(([id]) => T.meta[id]?.t !== 1) // one-of-one NFTs aren't tokens
      .map(([id, t]) => ({ id: Number(id), name: T.meta[id]?.n ?? null, unit: T.meta[id]?.u ?? null, transfers: t, wallets: wallets[id] ?? 0, share: total ? t / total : 0 }))
      .sort((a, b) => b.transfers - a.transfers || b.wallets - a.wallets || a.id - b.id);
    rows.forEach((r, i) => (r.rank = i + 1));
    ranked[w] = new Map(rows.map((r) => [String(r.id), r]));
    out.windows[w] = { coverage, total, tokens: rows.length, rows: rows.slice(0, top) };
  }
  // Transfers in each 5-minute bucket of the last day and each whole day of the last 90, for the window charts.
  out.recent = recentSeries(T);
  out.monthly = monthlySeries(T);
  out.daily = daysBack(yesterday, DAYS).reverse().filter((d) => T.days[d]).map((d) => ({ day: d, transfers: Object.values(T.days[d]).reduce((sum, [n]) => sum + n, 0) }));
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

  const pageIds = [...new Set(NEAR_WINDOWS.flatMap((w) => out.windows[w].rows.slice(0, pageTop).map((r) => String(r.id))))];
  const holderIds = new Set(NEAR_WINDOWS.flatMap((w) => out.windows[w].rows.slice(0, holderTop).map((r) => String(r.id))));
  const series = daysBack(yesterday, 90).reverse(); // a token's own page charts its last 90 days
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
      holderPages: holderIds.has(id),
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
            holders: (e.deep ?? e.top ?? []).map(([a, amount]) => ({ address: a, amount, name: e.names?.[a] ?? null })),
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
