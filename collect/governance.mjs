// Tinyman governance, read from the chain only: no forum and no Tinyman server.
// Two apps hold the votes. The farm reward vote (which pools get TINY farming rewards, one cycle after another)
// and the yes/no proposals. Each vote has a box in its app (times, and for proposals the tally); each account's
// ballot is in the logs of its cast_vote call, which also gives the farm tallies pool by pool.
// A finished vote is read once and kept. An open one reads only what is new since the last run.
import { createHash } from 'node:crypto';
import { getJSON, outOfTime, ALGOD, IDX } from './lib.mjs';
import { encodeAddress } from './apps.mjs';

export const FARM_APP = 2200609638;
export const PROPOSAL_APP = 2200608887;
const selector = (sig) => createHash('sha512-256').update(sig).digest().subarray(0, 4).toString('hex');
export const EVENT = {
  farmCast: selector('cast_vote(address,byte[59],uint64)'),
  farmPool: selector('vote(uint64,uint64,uint64)'),
  propCast: selector('cast_vote(address,byte[59],uint64,uint64)'),
};
const CHOICES = ['Against', 'For', 'Abstain'];
export const emptyGovernance = () => ({ at: 0, farm: {}, proposals: {}, lps: {}, names: {} });
const u64 = (b, at) => Number(b.readBigUInt64BE(at));

// A proposal's box: its name is "p" and the 59-character id.
export function decodeBox(app, value) {
  const b = Buffer.from(value, 'base64');
  const v = { idx: u64(b, 0), start: u64(b, 16), end: u64(b, 24), snapshot: u64(b, 32), count: u64(b, 40) };
  if (app === FARM_APP) return { ...v, cancelled: b[48] !== 0 };
  return { ...v, quorum: u64(b, 48), against: u64(b, 56), for: u64(b, 64), abstain: u64(b, 72), approved: b[80] !== 0, cancelled: b[81] !== 0, executed: b[82] !== 0, quorumMet: b[83] !== 0 };
}

// The state as the proposal contract derives it.
export function proposalState(p, now) {
  if (p.cancelled) return 'Cancelled';
  if (p.executed) return 'Executed';
  if (!p.start) return 'Awaiting approval';
  if (now < p.start) return 'Upcoming';
  if (now < p.end) return 'Open';
  return p.quorumMet && p.for > p.against ? 'Passed' : 'Not passed';
}

// Ballots in one transaction from the indexer, inner calls included: [voter, proposal id, time, power, choice].
// The choice is 0 against, 1 for, 2 abstain for a proposal, and [[pool token, power], …] for the farm vote.
export function ballots(app, tx, time = tx['round-time'], out = []) {
  if (tx['application-transaction']?.['application-id'] === app && tx.logs?.length) {
    const logs = tx.logs.map((l) => Buffer.from(l, 'base64'));
    const cast = logs.find((l) => l.subarray(0, 4).toString('hex') === (app === FARM_APP ? EVENT.farmCast : EVENT.propCast));
    if (cast) {
      const voter = encodeAddress(cast.subarray(4, 36));
      const id = cast.subarray(36, 95).toString();
      if (app === FARM_APP) {
        const pools = logs.filter((l) => l.length === 28 && l.subarray(0, 4).toString('hex') === EVENT.farmPool).map((l) => [u64(l, 4), u64(l, 12)]);
        out.push([voter, id, time, u64(cast, 95), pools]);
      } else out.push([voter, id, time, u64(cast, 103), u64(cast, 95)]);
    }
  }
  for (const inner of tx['inner-txns'] ?? []) ballots(app, inner, time, out);
  return out;
}

async function readVotes(app, id, v, nowSec) {
  const from = Math.max(v.start, (v.since ?? v.start) - 300);
  const query = `${IDX}/v2/transactions?application-id=${app}&after-time=${new Date((from - 1) * 1000).toISOString()}&before-time=${new Date((v.end + 1) * 1000).toISOString()}&limit=1000`;
  let next = '';
  for (let page = 0; page < 20; page++) {
    const j = await getJSON(`${query}${next}`);
    for (const tx of j.transactions ?? []) for (const [voter, pid, time, power, choice] of ballots(app, tx)) if (pid === id) v.votes[voter] = [time, power, choice];
    if (!j['next-token'] || !j.transactions?.length) {
      v.since = nowSec;
      return true;
    }
    next = `&next=${encodeURIComponent(j['next-token'])}`;
  }
  return false;
}

export async function refreshGovernance(G, nowSec, reserveMs, { maxPast = 6, maxPools = 150 } = {}) {
  let past = 0, waiting = 0, read = 0;
  const listDue = nowSec - G.at >= 3600;
  for (const [app, store] of [[PROPOSAL_APP, G.proposals], [FARM_APP, G.farm]]) {
    if (listDue) {
      const list = await getJSON(`${ALGOD}/v2/applications/${app}/boxes?max=100000`);
      for (const b of list.boxes ?? []) {
        const name = Buffer.from(b.name, 'base64');
        if (name.length === 60 && name[0] === 112) store[name.subarray(1).toString()] ??= { votes: {} };
      }
    }
    // Open and new ones first, then the newest finished ones not read yet.
    const order = Object.entries(store).filter(([, v]) => !v.done).sort((a, b) => (b[1].end ?? Infinity) - (a[1].end ?? Infinity));
    for (const [id, v] of order) {
      if (outOfTime(reserveMs)) { waiting++; continue; }
      const finished = v.end && v.end < nowSec;
      if (finished && past >= maxPast) { waiting++; continue; }
      const box = await getJSON(`${ALGOD}/v2/applications/${app}/box?name=${encodeURIComponent(`b64:${Buffer.from(`p${id}`).toString('base64')}`)}`, { allow: [404] });
      if (!box) { delete store[id]; continue; }
      Object.assign(v, decodeBox(app, box.value));
      if (!v.start || nowSec < v.start || v.cancelled) { if (v.cancelled) v.done = true; continue; }
      if (v.end < nowSec) past++;
      if (!(await readVotes(app, id, v, nowSec))) continue;
      read++;
      if (v.end + 900 < nowSec) {
        // Done once every ballot the app counted has been read; otherwise start over, a few times at most.
        if (Object.keys(v.votes).length >= v.count || (v.tries = (v.tries ?? 0) + 1) >= 3) v.done = true;
        else delete v.since;
      }
    }
  }
  if (listDue) G.at = nowSec;
  // A pool token's name says which pair it is ("TinymanPool2.0 A-B") and its reserve address is the pool
  // (every one is created by Tinyman's own app, so the creator says nothing).
  if (G.lpv !== 2) Object.assign(G, { lps: {}, lpv: 2 }); // names read before this was right are read again
  // Newest cycles first. A ballot can name any number as a pool, so one that can't be looked up must not stop the rest.
  const newest = Object.values(G.farm).sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
  const unknown = [...new Set(newest.flatMap((v) => Object.values(v.votes).flatMap((x) => x[2].map((p) => p[0]))))].filter((id) => !G.lps[id]);
  let failed = 0, looked = 0;
  for (const id of unknown) {
    if (!Number.isSafeInteger(id)) {
      G.lps[id] = { name: `Asset ${id}`, pool: null };
      continue;
    }
    if (looked >= maxPools || failed >= 5 || outOfTime(reserveMs)) break;
    looked++;
    let j;
    try {
      j = await getJSON(`${ALGOD}/v2/assets/${id}`, { allow: [404] });
    } catch {
      failed++;
      continue;
    }
    const p = j?.params;
    const pair = /^TinymanPool\S* (.+)$/.exec(p?.name ?? '')?.[1];
    G.lps[id] = { name: pair ? pair.replace('-', ' / ') : (p?.name ?? `Asset ${id}`), pool: p?.reserve ?? null };
  }
  return `${Object.keys(G.farm).length} farm cycles and ${Object.keys(G.proposals).length} proposals, ${read} read, ${waiting} waiting, ${unknown.filter((id) => !G.lps[id]).length} pools to name`;
}

// The accounts worth a name lookup: whoever voted in the latest three farm cycles or on a proposal.
export const recentVoters = (G) => [...new Set([
  ...Object.values(G.farm).filter((v) => v.start).sort((a, b) => b.start - a.start).slice(0, 3),
  ...Object.values(G.proposals),
].flatMap((v) => Object.keys(v.votes)))];

// What is open or coming in the farm vote. A cycle already created on chain has exact times. Otherwise, with enough
// history, the next is expected on the 20th of the month after the last one, the day Tinyman's docs give
// (docs.tinyman.org, TINY farming). Real openings have varied by a few days, so the page shows that range too.
export function farmSchedule(votes, now) {
  const byStart = [...votes].sort((a, b) => a.start - b.start);
  const rows = byStart.filter((v) => v.end > now).map((v) => ({ cycle: v.idx + 1, start: v.start, end: v.end, state: v.start <= now ? 'Open' : 'Scheduled' }));
  const recent = byStart.slice(-12);
  const last = recent.at(-1);
  if (last && recent.length >= 6 && !rows.some((r) => r.state === 'Scheduled')) {
    const days = recent.map((v) => new Date(v.start * 1000).getUTCDate()).sort((a, b) => a - b);
    const from = new Date(last.start * 1000);
    const usual = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 20) / 1000;
    // Late with no new cycle on chain: say nothing rather than a date that has passed.
    if (usual > now) rows.push({ cycle: last.idx + 2, start: usual, end: usual + (last.end - last.start), state: 'Expected', earliest: days[0], latest: days.at(-1) });
  }
  // A vote sets the farm rewards for the month after the one it opens in (Tinyman's docs, TINY farming).
  for (const r of rows) {
    const d = new Date(r.start * 1000);
    r.rewardsFrom = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
    r.rewardsTo = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1) / 1000;
  }
  return rows;
}

// For the pages: farm cycles and proposals, newest first, amounts in TINY Power. `titles` is registry/governance-titles.json.
export function buildGovernance(G, nowSec, { titles = {}, pools = {}, names = {} } = {}) {
  const tp = (x) => x / 1e6;
  const ready = (v) => v.start && (v.done || v.end >= nowSec) && v.since;
  const farm = Object.values(G.farm).filter((v) => ready(v) && !v.cancelled).sort((a, b) => b.idx - a.idx).map((v) => {
    const sum = new Map(), who = new Map();
    for (const [address, [, , list]] of Object.entries(v.votes)) for (const [lp, power] of list) {
      sum.set(lp, (sum.get(lp) ?? 0) + power);
      if (power > 0) who.set(lp, [...(who.get(lp) ?? []), [address, power]]);
    }
    for (const list of who.values()) list.sort((a, b) => b[1] - a[1]);
    const total = [...sum.values()].reduce((a, b) => a + b, 0);
    return {
      cycle: v.idx + 1, start: v.start, end: v.end, open: v.start <= nowSec && nowSec < v.end,
      voters: v.count, snapshot: tp(v.snapshot), total: tp(total),
      rows: [...sum.entries()].sort((a, b) => b[1] - a[1]).map(([lp, power]) => ({ lp, name: G.lps[lp]?.name ?? `Asset ${lp}`, pool: G.lps[lp]?.pool ?? null, usd: pools[G.lps[lp]?.pool]?.[3] ?? null, power: tp(power), share: total ? power / total : 0, voters: who.get(lp)?.length ?? 0, top: power ? (who.get(lp)?.[0]?.[1] ?? 0) / power : 0, who: (who.get(lp) ?? []).map(([address, x]) => [address, tp(x)]) })),
    };
  });
  const proposals = Object.entries(G.proposals).filter(([, v]) => v.idx != null).sort((a, b) => b[1].idx - a[1].idx).map(([id, v]) => ({
    n: v.idx + 1, id, title: titles[id] ?? null, state: proposalState(v, nowSec), start: v.start || null, end: v.end || null,
    for: tp(v.for), against: tp(v.against), abstain: tp(v.abstain), quorum: tp(v.quorum), quorumMet: v.quorumMet, voters: v.count, snapshot: tp(v.snapshot),
    ballots: Object.entries(v.votes).map(([address, [time, power, choice]]) => [address, time, tp(power), CHOICES[choice] ?? '—']).sort((a, b) => b[2] - a[2]),
  }));
  // One that was never approved while later ones went to a vote is not waiting for anything.
  const voted = Math.max(0, ...proposals.filter((x) => x.start).map((x) => x.n));
  for (const x of proposals) if (x.state === 'Awaiting approval' && x.n < voted) x.state = 'Never voted';
  // Who voted for each pool is listed for the latest cycle only; earlier ones keep the counts.
  for (const v of farm.slice(1)) for (const row of v.rows) delete row.who;
  if (!farm.length && !proposals.length) return null;
  const schedule = farmSchedule(Object.values(G.farm).filter((v) => v.start && !v.cancelled), nowSec);
  const voters = {};
  const of = (address) => (voters[address] ??= { name: names[address]?.name ?? null, farm: [], proposals: [] });
  for (const v of Object.values(G.farm).filter(ready).sort((a, b) => b.idx - a.idx)) {
    for (const [address, [time, power, list]] of Object.entries(v.votes)) of(address).farm.push([v.idx + 1, time, Math.round(tp(power)), list.map(([lp, x]) => [G.lps[lp]?.name ?? `Asset ${lp}`, power ? Math.round((x / power) * 100) : 0])]);
  }
  for (const v of Object.values(G.proposals).filter((x) => x.idx != null).sort((a, b) => b.idx - a.idx)) {
    for (const [address, [time, power, choice]] of Object.entries(v.votes)) of(address).proposals.push([v.idx + 1, time, Math.round(tp(power)), CHOICES[choice] ?? '—']);
  }
  return { asOf: G.at, schedule, farm, proposals, voters };
}
