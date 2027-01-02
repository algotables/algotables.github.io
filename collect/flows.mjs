// Flows: every payment of 100,000 ALGO or more, and every transfer of 100,000 USDC or more, over the last
// 90 days, with each side named where the chain or a cited label says whose account it is. This is the old
// ALGO Whales tab, measured from the chain.
import { IDX, getJSON, spent } from './lib.mjs';
import { nfdNames } from './sources.mjs';
import { labelOf, REWARDS_POOL } from './accounts.mjs';
import { USDC } from './staking.mjs';

const DAY = 86_400;
export const FLOW_DAYS = 90; // what account pages and the CSV cover
export const FLOW_KEEP_DAYS = 365; // what's collected, for the 1y window
const STEP = 31_000; // rounds a request: about a day
const ARCHIVE_STEP = 62_000; // the archive reads two days a request,
const ARCHIVE_MIN_STEP = 1; // the least a step shrinks to when the indexer times out (in late 2023 even 10 rounds can, while 1 answers)
const ARCHIVE_MS = 150_000; // and this long a run for each asset, so a slow indexer can't take the run
const ARCHIVE_STEPS = 200; // and this many a run for each asset, so ALGO doesn't use the whole run before USDC starts
const UNIT = 1e6; // base units in one ALGO, and in one USDC

// Each kind of move calls fn(from, to, base units) for each one of at least `min` in a transaction, counting
// what's left in an account closed out to another.
function eachPayment(t, min, fn) {
  if (t['tx-type'] !== 'pay') return;
  const p = t['payment-transaction'];
  if (p.amount >= min) fn(t.sender, p.receiver, p.amount);
  if ((p['close-amount'] ?? 0) >= min && p['close-remainder-to']) fn(t.sender, p['close-remainder-to'], p['close-amount']);
}
function eachUsdc(t, min, fn) {
  if (t['tx-type'] !== 'axfer') return;
  const a = t['asset-transfer-transaction'];
  if (a['asset-id'] !== USDC) return;
  if (a.amount >= min) fn(a.sender || t.sender, a.receiver, a.amount); // a.sender is set when a clawback moves it
  if ((a['close-amount'] ?? 0) >= min && a['close-to']) fn(t.sender, a['close-to'], a['close-amount']);
}

// What Flows counts: the smallest move, the size that gets its accounts a page, and what a move is called.
export const FLOW_ASSETS = {
  algo: { key: 'algo', unit: 'ALGO', min: 100_000, page: 1_000_000, noun: 'payment', query: 'tx-type=pay', each: eachPayment },
  usdc: { key: 'usdc', unit: 'USDC', min: 100_000, page: 1_000_000, noun: 'transfer', query: `tx-type=axfer&asset-id=${USDC}`, each: eachUsdc },
};

// ALGO's moves sit at the top level, where they began; USDC's have their own cursors.
export const emptyFlows = () => ({ fwd: null, back: null, moves: [], names: {}, usdc: { fwd: null, back: null, moves: [] } });

// Every move of the asset's minimum or more in a span of rounds, including the ones apps make (inner
// transactions). A move is [round, time, from, to, base units].
async function movesIn(asset, minRound, maxRound, request = {}) {
  const min = asset.min * UNIT;
  const out = [];
  const walk = (t, round, time) => {
    asset.each(t, min, (from, to, amount) => out.push([round, time, from, to, amount]));
    for (const c of t['inner-txns'] ?? []) walk(c, round, time);
  };
  let next = null;
  do {
    const j = await getJSON(`${IDX}/v2/transactions?${asset.query}&currency-greater-than=${min - 1}&min-round=${minRound}&max-round=${maxRound}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`, request);
    for (const t of j.transactions ?? []) walk(t, t['confirmed-round'], t['round-time']);
    next = (j.transactions ?? []).length === 1000 ? j['next-token'] : null;
  } while (next);
  return out;
}

// Moves older than the year kept one by one are folded into a monthly archive: each month's moves and amount, what each
// account sent and received in it, and its largest moves. That gives the 2y, 3y, 5y and All windows without keeping
// every move. A month keeps its 1,500 busiest accounts when it grows past 3,000 (the rest are added to `o`, so
// month totals stay whole).
const monthOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 7);
const MONTH_KEEP = 1_500;
const MONTH_MAX = 3_000;
export function foldMove(A, [round, time, from, to, base], asset) {
  const amount = base / UNIT;
  const M = (A.months[monthOf(time)] ??= { n: 0, amount: 0, big: 0, k: 0, acc: {}, o: [0, 0, 0, 0], top: [] });
  M.n++;
  M.amount += amount;
  if (amount >= asset.page) M.big++;
  for (const [address, i, j] of [[from, 0, 2], [to, 1, 3]]) {
    const e = M.acc[address] ?? (M.k++, (M.acc[address] = [0, 0, 0, 0]));
    e[i] += amount;
    e[j]++;
  }
  M.top.push([round, time, from, to, base]);
  if (M.top.length > 40) M.top = M.top.sort((a, b) => b[4] - a[4]).slice(0, 20);
  if (M.k > MONTH_MAX) {
    const ranked = Object.entries(M.acc).sort((a, b) => b[1][0] + b[1][1] - (a[1][0] + a[1][1]));
    M.acc = Object.fromEntries(ranked.slice(0, MONTH_KEEP));
    for (const [, e] of ranked.slice(MONTH_KEEP)) e.forEach((v, i) => (M.o[i] += v));
    M.k = MONTH_KEEP;
  }
  A.from = Math.min(A.from ?? time, time);
}

// Moves past the year leave the list and go into the archive, once each.
export function pruneMoves(store, asset, cutoff) {
  const kept = [];
  for (const m of store.moves) {
    if (m[1] >= cutoff) kept.push(m);
    else if (store.archive) foldMove(store.archive, m, asset);
  }
  store.moves = kept.sort((a, b) => a[0] - b[0] || b[4] - a[4]);
}

// A stretch of days with no move at all is a hole, not a quiet spell (both assets move this much many times a day).
// Returns the rounds between the moves on each side of the widest one, or null.
export function findHole(moves) {
  const sorted = [...moves].sort((a, b) => a[0] - b[0]);
  let hole = null;
  let widest = 2 * DAY;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i][1] - sorted[i - 1][1];
    if (gap <= widest) continue;
    widest = gap;
    hole = { next: sorted[i - 1][0] + 1, end: sorted[i][0] };
  }
  return hole;
}

// New rounds each run, then history back to floorRound (90 days), a day of rounds a request.
async function refreshMoves(store, asset, tip, floorRound, nowSec, reserveMs) {
  if (store.fwd == null) {
    store.fwd = tip;
    store.back = tip + 1;
  }
  let added = 0;
  while (store.fwd < tip && !spent(reserveMs)) {
    const to = Math.min(tip, store.fwd + STEP);
    const got = await movesIn(asset, store.fwd + 1, to);
    store.moves.push(...got);
    added += got.length;
    store.fwd = to;
  }
  while (floorRound != null && store.back > floorRound && !spent(reserveMs)) {
    const from = Math.max(floorRound, store.back - STEP);
    const got = await movesIn(asset, from, store.back - 1);
    store.moves.push(...got);
    added += got.length;
    store.back = from;
  }
  // Read once, what the old 90-day limit dropped before the year was kept (early September 2026).
  if (!store.holeChecked) {
    store.hole = findHole(store.moves);
    store.holeChecked = true;
  }
  while (store.hole && !spent(reserveMs)) {
    const to = Math.min(store.hole.end - 1, store.hole.next + STEP - 1);
    const got = await movesIn(asset, store.hole.next, to);
    store.moves.push(...got);
    added += got.length;
    store.hole = to + 1 >= store.hole.end ? null : { next: to + 1, end: store.hole.end };
  }
  // Once the year is whole, the archive starts below it and walks back to the first block.
  if (!store.archive && store.back != null && floorRound != null && store.back <= floorRound) store.archive = { back: store.back, from: null, months: {} };
  const A = store.archive;
  // The indexer gives up on a query that covers too many rounds ("statement timeout"), and older rounds
  // are slower to search: on an error the step halves and is tried again, and the step that worked
  // grows back a little. An archive that can't make progress this run waits for the next; it never
  // fails the run.
  const until = Date.now() + ARCHIVE_MS;
  for (let steps = 0; A && A.back > 1 && steps < ARCHIVE_STEPS && !spent(reserveMs) && Date.now() < until; steps++) {
    A.step = Math.min(A.step ?? ARCHIVE_STEP, ARCHIVE_STEP);
    const from = Math.max(1, A.back - A.step);
    let got;
    try {
      got = await movesIn(asset, from, A.back - 1, { tries: 1, timeout: 25_000 });
    } catch (e) {
      if (A.step <= ARCHIVE_MIN_STEP) break;
      A.step = Math.max(ARCHIVE_MIN_STEP, Math.floor(A.step / 2));
      continue;
    }
    for (const m of got) foldMove(A, m, asset);
    A.back = from;
    A.step = Math.min(ARCHIVE_STEP, Math.ceil(A.step * 1.25));
  }
  pruneMoves(store, asset, nowSec - FLOW_KEEP_DAYS * DAY);
  return added;
}

// The round a year back, found by looking at block times: the chain's own days table only goes back 90 days.
// Block times drift over the years, so it's searched, then kept for a week (a week's error is a few rounds).
async function yearFloor(F, tip, nowSec) {
  if (F.floorKeep && nowSec - F.floorKeepAt < 7 * DAY) return F.floorKeep;
  const target = nowSec - FLOW_KEEP_DAYS * DAY;
  const timeOf = async (round) => (await getJSON(`${IDX}/v2/blocks/${round}?header-only=true`)).timestamp;
  let lo = Math.max(1, tip - 16_000_000);
  let hi = tip - 5_000_000;
  while (hi - lo > 50) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await timeOf(mid)) < target) lo = mid;
    else hi = mid;
  }
  F.floorKeep = lo;
  F.floorKeepAt = nowSec;
  return lo;
}

// Both kinds of move, then NFD names for the accounts in moves of the last 7 days and in every move big
// enough for a page, kept for a week.
export async function refreshFlows(F, tip, floorRound, nowSec, reserveMs) {
  if (tip == null) return 'no chain tip';
  F.usdc ??= { fwd: null, back: null, moves: [] };
  if (floorRound != null) F.floor = floorRound;
  // History goes back a year; F.floor, 90 days back, says when the shorter windows are whole.
  const keep = floorRound != null ? await yearFloor(F, tip, nowSec) : null;
  const added = await refreshMoves(F, FLOW_ASSETS.algo, tip, keep, nowSec, reserveMs);
  const addedUsdc = await refreshMoves(F.usdc, FLOW_ASSETS.usdc, tip, keep, nowSec, reserveMs);
  const recent = nowSec - 7 * DAY;
  const wanted = new Set();
  for (const [store, asset] of [[F, FLOW_ASSETS.algo], [F.usdc, FLOW_ASSETS.usdc]]) {
    for (const m of store.moves) if (m[1] >= recent || m[4] >= asset.page * UNIT) wanted.add(m[2]).add(m[3]);
  }
  for (const a of Object.keys(F.names)) if (!wanted.has(a)) delete F.names[a];
  const due = [...wanted].filter((a) => !F.names[a] || nowSec - F.names[a].at >= 7 * DAY);
  if (due.length && !spent(reserveMs)) for (const [address, name] of Object.entries(await nfdNames(due.slice(0, 400), reserveMs))) F.names[address] = { at: nowSec, name };
  return { moves: F.moves.length, added, back: F.back, fwd: F.fwd, usdc: { moves: F.usdc.moves.length, added: addedUsdc, back: F.usdc.back } };
}

// Who an account is, as far as the chain or a cited label says: a group for the totals, and a name.
// Groups: exchange and foundation (labels), protocol, issuer (a token's reserve, from its settings), staking
// (Réti pools and the other ways to stake), app (any other app's account), other.
export function flowWho({ feeSink, appIds, apps, retiPools, named, reserves = {} }) {
  return (address) => {
    if (address === feeSink) return { group: 'protocol', name: 'FeeSink' };
    if (address === REWARDS_POOL) return { group: 'protocol', name: 'Rewards pool' };
    if (reserves[address]) return { group: 'issuer', name: reserves[address] };
    const label = labelOf(address);
    if (label) return { group: label.kind === 'exchange' ? 'exchange' : 'foundation', name: label.label, label: true };
    const pool = retiPools?.[address];
    if (pool) return { group: 'staking', name: pool.name, note: `Réti pool ${pool.pool}` };
    const staker = named?.[address];
    if (staker) return { group: 'staking', name: staker.name, note: staker.note };
    const app = appIds?.get(address);
    if (app) return { group: 'app', name: apps?.names?.[app.project] ?? `App ${app.id}`, note: `app ${app.id}` };
    return { group: 'other', name: null };
  };
}

export const GROUPS = { exchange: 'Exchanges', foundation: 'Algorand', issuer: 'Issuer', staking: 'Staking contracts', app: 'Apps', protocol: 'Protocol', other: 'Unlabelled' };

// Windows of an hour to 90 days, as on Tokens and Apps, and a year.
const SPANS = { '1h': 3600, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '60d': 60 * DAY, '90d': 90 * DAY, '180d': 180 * DAY, '1y': 365 * DAY };

// Each labelled account's sent and received (moves between accounts with the same label left out) and the totals
// between groups, from moves already tagged with who is on each side.
export function groupsOf(list) {
  const labels = new Map();
  const pairs = new Map();
  for (const m of list) {
    const same = m.fromWho.label && m.toWho.label && m.fromWho.name === m.toWho.name;
    for (const [side, w] of [['sent', m.fromWho], ['received', m.toWho]]) {
      if (!w.label || same) continue;
      const e = labels.get(w.name) ?? { name: w.name, group: w.group, sent: 0, received: 0, moves: 0 };
      e[side] += m.amount;
      e.moves++;
      labels.set(w.name, e);
    }
    const key = `${m.fromWho.group}>${m.toWho.group}`;
    const e = pairs.get(key) ?? { from: m.fromWho.group, to: m.toWho.group, amount: 0, moves: 0 };
    e.amount += m.amount;
    e.moves++;
    pairs.set(key, e);
  }
  return {
    labelled: [...labels.values()].sort((a, b) => b.sent + b.received - (a.sent + a.received)),
    pairs: [...pairs.values()].sort((a, b) => b.amount - a.amount),
  };
}

// What each account sent and received in a list of moves, biggest senders first.
export function accountTotals(list, who, names) {
  const byAddress = new Map();
  for (const m of list) {
    for (const [address, side, count] of [[m.from, 'sent', 'out'], [m.to, 'received', 'in']]) {
      const e = byAddress.get(address) ?? { address, sent: 0, received: 0, out: 0, in: 0 };
      e[side] += m.amount;
      e[count]++;
      byAddress.set(address, e);
    }
  }
  return [...byAddress.values()]
    .sort((a, b) => b.sent - a.sent || b.received - a.received)
    .map((e, i) => ({ ...e, rank: i + 1, net: e.received - e.sent, who: who(e.address), name: names[e.address]?.name ?? null }));
}

// One kind of move's tables, for each window: the accounts that sent and received the most in large moves, the
// largest and latest moves, each labelled account's sent and received (moves between accounts with the same
// label left out) and the totals between groups. Then each day's totals. Amounts are in whole ALGO or USDC.
function buildMoves(store, asset, { nowSec, who, names, floor, floorKeep }) {
  const moves = store.moves.map(([round, time, from, to, base]) => ({ round, time, from, to, amount: base / UNIT }));
  // Account pages, the CSV and the account totals cover 90 days; only the 1y window reaches back a year.
  const recentMoves = moves.filter((m) => m.time > nowSec - FLOW_DAYS * DAY);
  const tag = (m) => ({ ...m, fromWho: who(m.from), toWho: who(m.to), fromName: names[m.from]?.name ?? null, toName: names[m.to]?.name ?? null });
  const accountsOf = (list) => accountTotals(list, who, names);
  const windows = Object.fromEntries(Object.entries(SPANS).map(([w, span]) => {
    const list = moves.filter((m) => m.time > nowSec - span).map(tag);
    const largest = list.reduce((top, m) => (!top || m.amount > top.amount ? m : top), null);
    return [w, {
      moves: list.length,
      amount: list.reduce((t, m) => t + m.amount, 0),
      big: list.filter((m) => m.amount >= asset.page).length,
      largest,
      accountCount: new Set(list.flatMap((m) => [m.from, m.to])).size,
      accounts: accountsOf(list).slice(0, 3000),
      top: [...list].sort((a, b) => b.amount - a.amount).slice(0, 50),
      latest: [...list].sort((a, b) => b.round - a.round).slice(0, 100),
      ...groupsOf(list),
    }];
  }));
  // 2y, 3y, 5y and All: the archive's months plus the year of moves kept. A window starts at the first of its month,
  // so it can reach a few weeks past its name. Per-move tables (labelled accounts, between groups) need every
  // move, so they're left out.
  const A = store.archive;
  const stamp = new Date(nowSec * 1000);
  const startOf = (years) => (years ? `${stamp.getUTCFullYear() - years}-${String(stamp.getUTCMonth() + 1).padStart(2, '0')}` : '0000-00');
  const rawAll = moves;
  for (const [w, years] of Object.entries({ '2y': 2, '3y': 3, '5y': 5, all: 0 })) {
    const first = startOf(years);
    const months = Object.entries(A?.months ?? {}).filter(([m]) => m >= first).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const merged = new Map(accountsOf(rawAll).map((e) => [e.address, { address: e.address, sent: e.sent, received: e.received, out: e.out, in: e.in }]));
    for (const [, M] of months) {
      for (const [address, [sent, received, out, inn]] of Object.entries(M.acc)) {
        const e = merged.get(address) ?? { address, sent: 0, received: 0, out: 0, in: 0 };
        e.sent += sent;
        e.received += received;
        e.out += out;
        e.in += inn;
        merged.set(address, e);
      }
    }
    const topMoves = [...rawAll.map((m) => ({ ...m })), ...months.flatMap(([, M]) => M.top.map(([round, time, from, to, base]) => ({ round, time, from, to, amount: base / UNIT })))].sort((a, b) => b.amount - a.amount).slice(0, 50).map(tag);
    const byMonth = new Map(months.map(([m, M]) => [m, { month: m, n: M.amount, moves: M.n }]));
    for (const m of rawAll) {
      const key = monthOf(m.time);
      if (key < first) continue;
      const e = byMonth.get(key) ?? { month: key, n: 0, moves: 0 };
      e.n += m.amount;
      e.moves++;
      byMonth.set(key, e);
    }
    const everyone = [...merged.values()].sort((a, b) => b.sent - a.sent || b.received - a.received);
    windows[w] = {
      moves: months.reduce((t, [, M]) => t + M.n, 0) + rawAll.length,
      amount: months.reduce((t, [, M]) => t + M.amount, 0) + rawAll.reduce((t, m) => t + m.amount, 0),
      big: months.reduce((t, [, M]) => t + M.big, 0) + rawAll.filter((m) => m.amount >= asset.page).length,
      largest: topMoves[0] ?? null,
      accountCount: merged.size,
      accounts: everyone.slice(0, 3000).map((e, i) => ({ ...e, rank: i + 1, net: e.received - e.sent, who: who(e.address), name: names[e.address]?.name ?? null })),
      top: topMoves,
      latest: [...rawAll].sort((a, b) => b.round - a.round).slice(0, 100).map(tag),
      labelled: [],
      pairs: [],
      partial: true,
      monthly: [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1)),
      first: months[0]?.[0] ?? null,
      // Whole when the archive has read back past the window's first month (or to the first block).
      covered: Boolean(A && (A.back <= 1 || (A.from != null && monthOf(A.from) < first))),
    };
  }
  const days = new Map();
  for (const m of moves) {
    const day = new Date(m.time * 1000).toISOString().slice(0, 10);
    const e = days.get(day) ?? { day, moves: 0, amount: 0 };
    e.moves++;
    e.amount += m.amount;
    days.set(day, e);
  }
  const today = new Date(nowSec * 1000).toISOString().slice(0, 10);
  // Each 5-minute bucket of the last day, for the window charts of the last hour and the last 24 hours.
  const lastBucket = Math.floor(nowSec / 300);
  const buckets = new Map();
  for (const m of moves) {
    const b = Math.floor(m.time / 300);
    if (b <= lastBucket - 288) continue;
    const e = buckets.get(b) ?? { amount: 0, moves: 0 };
    e.amount += m.amount;
    e.moves++;
    buckets.set(b, e);
  }
  const recent = Array.from({ length: 288 }, (_, i) => {
    const b = lastBucket - 287 + i;
    return { t: b * 300, n: buckets.get(b)?.amount ?? 0, moves: buckets.get(b)?.moves ?? 0 };
  });
  return {
    unit: asset.unit,
    noun: asset.noun,
    min: asset.min,
    page: asset.page,
    asOf: moves.at(-1)?.time ?? null,
    round: store.fwd,
    days: FLOW_DAYS,
    complete: !store.hole && store.back != null && floor != null && store.back <= floor,
    completeYear: !store.hole && store.back != null && floorKeep != null && store.back <= floorKeep,
    archiveDone: Boolean(A && A.back <= 1),
    archiveFrom: A?.from ?? null,
    keepDays: FLOW_KEEP_DAYS,
    from: store.moves[0] ? store.moves[0][1] : null,
    windows,
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => (d.day === today ? { ...d, partial: true } : d)),
    recent,
    // Accounts in a move of `page` or more get a page; every page lists the account's moves.
    pageAccounts: [...new Set(recentMoves.filter((m) => m.amount >= asset.page).flatMap((m) => [m.from, m.to]))],
    movesOf: (address) => recentMoves.filter((m) => m.from === address || m.to === address).sort((a, b) => b.round - a.round).slice(0, 25).map(tag),
    totalsOf: (address) => recentMoves.reduce((t, m) => (m.from === address ? { ...t, sent: t.sent + m.amount, moves: t.moves + 1 } : m.to === address ? { ...t, received: t.received + m.amount, moves: t.moves + 1 } : t), { sent: 0, received: 0, moves: 0 }),
    csvRows: recentMoves.map(tag).map((m) => ({ time: new Date(m.time * 1000).toISOString(), round: m.round, [asset.key]: m.amount, from: m.from, from_group: m.fromWho.group, from_name: m.fromName ?? m.fromWho.name ?? '', to: m.to, to_group: m.toWho.group, to_name: m.toName ?? m.toWho.name ?? '' })),
  };
}

// Both kinds, with the accounts that get a page from either.
export function buildFlows({ F, nowSec, who }) {
  if (!F?.moves?.length && F?.fwd == null) return null;
  const ctx = { nowSec, who, names: F.names, floor: F.floor, floorKeep: F.floorKeep };
  const algo = buildMoves(F, FLOW_ASSETS.algo, ctx);
  const usdc = F.usdc?.fwd != null ? buildMoves(F.usdc, FLOW_ASSETS.usdc, ctx) : null;
  return { algo, usdc, names: F.names, pageAccounts: [...new Set([...algo.pageAccounts, ...(usdc?.pageAccounts ?? [])])] };
}
