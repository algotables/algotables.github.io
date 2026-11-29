// Flows: every payment of 100,000 ALGO or more over the last 90 days, with each side named where the chain
// or a cited label says whose account it is. This is the old ALGO Whales tab, measured from the chain.
import { IDX, ALGO, getJSON, spent } from './lib.mjs';
import { nfdNames } from './sources.mjs';
import { labelOf, REWARDS_POOL } from './accounts.mjs';

export const FLOW_MIN = 100_000 * ALGO; // the smallest payment counted, in microalgos
export const FLOW_PAGE = 1_000_000; // ALGO: accounts in a move this size get a page
const DAY = 86_400;
export const FLOW_DAYS = 90;
const STEP = 31_000; // rounds a request: about a day

export const emptyFlows = () => ({ fwd: null, back: null, moves: [], names: {} });

// Every payment of FLOW_MIN or more in a span of rounds, including payments apps make (inner transactions)
// and accounts closed out to another. A move is [round, time, from, to, microalgos].
async function paymentsIn(minRound, maxRound) {
  const out = [];
  const walk = (t, round, time) => {
    if (t['tx-type'] === 'pay') {
      const p = t['payment-transaction'];
      if (p.amount >= FLOW_MIN) out.push([round, time, t.sender, p.receiver, p.amount]);
      if ((p['close-amount'] ?? 0) >= FLOW_MIN && p['close-remainder-to']) out.push([round, time, t.sender, p['close-remainder-to'], p['close-amount']]);
    }
    for (const c of t['inner-txns'] ?? []) walk(c, round, time);
  };
  let next = null;
  do {
    const j = await getJSON(`${IDX}/v2/transactions?tx-type=pay&currency-greater-than=${FLOW_MIN - 1}&min-round=${minRound}&max-round=${maxRound}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    for (const t of j.transactions ?? []) walk(t, t['confirmed-round'], t['round-time']);
    next = (j.transactions ?? []).length === 1000 ? j['next-token'] : null;
  } while (next);
  return out;
}

// New rounds each run, then history back to floorRound (90 days), a day of rounds a request. NFD names for
// the accounts in moves of the last 7 days and in every move of FLOW_PAGE or more, kept for a week.
export async function refreshFlows(F, tip, floorRound, nowSec, reserveMs) {
  if (tip == null) return 'no chain tip';
  if (F.fwd == null) {
    F.fwd = tip;
    F.back = tip + 1;
  }
  if (floorRound != null) F.floor = floorRound;
  let added = 0;
  while (F.fwd < tip && !spent(reserveMs)) {
    const to = Math.min(tip, F.fwd + STEP);
    const got = await paymentsIn(F.fwd + 1, to);
    F.moves.push(...got);
    added += got.length;
    F.fwd = to;
  }
  while (floorRound != null && F.back > floorRound && !spent(reserveMs)) {
    const from = Math.max(floorRound, F.back - STEP);
    const got = await paymentsIn(from, F.back - 1);
    F.moves.push(...got);
    added += got.length;
    F.back = from;
  }
  const cutoff = nowSec - FLOW_DAYS * DAY;
  F.moves = F.moves.filter((m) => m[1] >= cutoff).sort((a, b) => a[0] - b[0] || b[4] - a[4]);
  const recent = nowSec - 7 * DAY;
  const wanted = new Set(F.moves.filter((m) => m[1] >= recent || m[4] >= FLOW_PAGE * ALGO).flatMap((m) => [m[2], m[3]]));
  for (const a of Object.keys(F.names)) if (!wanted.has(a)) delete F.names[a];
  const due = [...wanted].filter((a) => !F.names[a] || nowSec - F.names[a].at >= 7 * DAY);
  if (due.length && !spent(reserveMs)) for (const [address, name] of Object.entries(await nfdNames(due.slice(0, 400), reserveMs))) F.names[address] = { at: nowSec, name };
  return { moves: F.moves.length, added, back: F.back, fwd: F.fwd };
}

// Who an account is, as far as the chain or a cited label says: a group for the totals, and a name.
// Groups: exchange and foundation (labels), protocol, staking (Réti pools and the other ways to stake),
// app (any other app's account), other.
export function flowWho({ feeSink, appIds, apps, retiPools, named }) {
  return (address) => {
    if (address === feeSink) return { group: 'protocol', name: 'FeeSink' };
    if (address === REWARDS_POOL) return { group: 'protocol', name: 'Rewards pool' };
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

export const GROUPS = { exchange: 'Exchanges', foundation: 'Algorand Foundation', staking: 'Staking contracts', app: 'Apps', protocol: 'Protocol', other: 'Unlabelled' };

// The tables: windows of 24 hours to 90 days, the last day's moves, the largest of the week, each labelled
// account's sent and received over 30 days (moves between accounts with the same label left out), the
// totals between groups, and each day's totals.
export function buildFlows({ F, nowSec, who }) {
  if (!F?.moves?.length && F?.fwd == null) return null;
  const moves = F.moves.map(([round, time, from, to, micro]) => ({ round, time, from, to, algo: micro / ALGO }));
  const since = (days) => moves.filter((m) => m.time > nowSec - days * DAY);
  const tag = (m) => ({ ...m, fromWho: who(m.from), toWho: who(m.to), fromName: F.names[m.from]?.name ?? null, toName: F.names[m.to]?.name ?? null });
  const window = (days) => {
    const list = since(days);
    const largest = list.reduce((top, m) => (!top || m.algo > top.algo ? m : top), null);
    return { moves: list.length, algo: list.reduce((t, m) => t + m.algo, 0), big: list.filter((m) => m.algo >= FLOW_PAGE).length, largest: largest ? tag(largest) : null };
  };
  const last30 = since(30).map(tag);
  const labels = new Map();
  for (const m of last30) {
    const same = m.fromWho.label && m.toWho.label && m.fromWho.name === m.toWho.name;
    for (const [side, w] of [['sent', m.fromWho], ['received', m.toWho]]) {
      if (!w.label || same) continue;
      const e = labels.get(w.name) ?? { name: w.name, group: w.group, sent: 0, received: 0, moves: 0 };
      e[side] += m.algo;
      e.moves++;
      labels.set(w.name, e);
    }
  }
  const pairs = new Map();
  for (const m of last30) {
    const key = `${m.fromWho.group}>${m.toWho.group}`;
    const e = pairs.get(key) ?? { from: m.fromWho.group, to: m.toWho.group, algo: 0, moves: 0 };
    e.algo += m.algo;
    e.moves++;
    pairs.set(key, e);
  }
  const days = new Map();
  for (const m of moves) {
    const day = new Date(m.time * 1000).toISOString().slice(0, 10);
    const e = days.get(day) ?? { day, moves: 0, algo: 0 };
    e.moves++;
    e.algo += m.algo;
    days.set(day, e);
  }
  const today = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const byAccount = new Map();
  for (const m of moves) for (const a of [m.from, m.to]) byAccount.set(a, (byAccount.get(a) ?? 0) + 1);
  return {
    asOf: moves.at(-1)?.time ?? null,
    round: F.fwd,
    min: FLOW_MIN / ALGO,
    days: FLOW_DAYS,
    complete: F.back != null && F.floor != null && F.back <= F.floor,
    from: F.moves[0] ? F.moves[0][1] : null,
    windows: { '24h': window(1), '7d': window(7), '30d': window(30), '90d': window(90) },
    recent: since(1).sort((a, b) => b.round - a.round).slice(0, 200).map(tag),
    largest: since(7).sort((a, b) => b.algo - a.algo).slice(0, 50).map(tag),
    labelled: [...labels.values()].sort((a, b) => b.sent + b.received - (a.sent + a.received)),
    pairs: [...pairs.values()].sort((a, b) => b.algo - a.algo),
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => (d.day === today ? { ...d, partial: true } : d)),
    // Accounts in a move of FLOW_PAGE or more get a page; every page lists the account's moves.
    pageAccounts: [...new Set(moves.filter((m) => m.algo >= FLOW_PAGE).flatMap((m) => [m.from, m.to]))],
    movesOf: (address) => moves.filter((m) => m.from === address || m.to === address).sort((a, b) => b.round - a.round).slice(0, 25).map(tag),
    totalsOf: (address) => moves.reduce((t, m) => (m.from === address ? { ...t, sent: t.sent + m.algo, moves: t.moves + 1 } : m.to === address ? { ...t, received: t.received + m.algo, moves: t.moves + 1 } : t), { sent: 0, received: 0, moves: 0 }),
    csvRows: moves.map(tag).map((m) => ({ time: new Date(m.time * 1000).toISOString(), round: m.round, algo: m.algo, from: m.from, from_group: m.fromWho.group, from_name: m.fromName ?? m.fromWho.name ?? '', to: m.to, to_group: m.toWho.group, to_name: m.toName ?? m.toWho.name ?? '' })),
    names: F.names,
  };
}
