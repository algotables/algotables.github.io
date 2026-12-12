// Ways to stake besides running a node, measured where the chain shows who stakes for whom: liquid staking
// tokens (Folks Finance's xALGO, Tinyman's tALGO, Myth Finance's dualSTAKE), Valar's peer-to-peer staking and
// Pact's liquidity pools. Réti has its own module. Each is read from its own contracts; blocks and pay come
// from the Stake table, as for Réti's pools.
import { ALGOD, IDX, ALGO, getJSON, spent } from './lib.mjs';
import { appAddress, encodeAddress } from './apps.mjs';

export const XALGO_APP = 1134695678; // Folks Finance xALGO (algo-liquid-staking-contracts, contracts/xalgo/consensus_v3.py)
export const TALGO_APP = 2537013674; // Tinyman tALGO (docs.tinyman.org/liquid-staking; tinyman-consensus-staking)
export const MYTH_DEPLOYER = 'MYTHMYTHKXT2K5ZVHNTFMNXVKN6QFM4RBUFLHAKNTHQLW3R66CMBALOO7M'; // Myth Finance, mythfinance.algo
export const VALAR_NOTICEBOARD = 2713948864; // Valar's platform contract (ValarStaking/valar, smart_contracts/noticeboard)
export const USDC = 31566704;
// Tardly (Algotardio's no-loss lottery, app 2875198019) puts its depositors' ALGO into one Réti pool, so the pool is
// already in Réti's total. Its contract keeps 30% of the rewards (5% commission, 15% buyback, 10% node) and a
// depositor's chance at the rest follows their share; the app's own account holds none of the stake.
export const TARDLY_POOL = 'KYSQE5UTE7BO3BN4DBI7PFEFGILQFLYNTQ7BN5GU5CUZ57PJQJ6VSWRKV4';
export const TARDLY_APP = 2875198019;
export const TARDLY_FEE = 0.3;
const DAY = 86_400;
const WEEK = 7 * DAY;

export const emptyStaking = () => ({ xalgo: null, talgo: null, tardly: null, dual: { checked: 0, apps: {} }, valar: { checked: 0, ads: {}, dels: {} } });

const globalState = (j) =>
  Object.fromEntries((j?.params?.['global-state'] ?? []).map(({ key, value }) => [Buffer.from(key, 'base64').toString('latin1'), value.type === 2 ? value.uint : Buffer.from(value.bytes, 'base64')]));
const addressOf = (b) => (Buffer.isBuffer(b) && b.length === 32 && b.some((x) => x) ? encodeAddress(b) : null);
const uints = (b) => (Buffer.isBuffer(b) ? Array.from({ length: Math.floor(b.length / 8) }, (_, i) => Number(b.readBigUInt64BE(i * 8))) : []);
const readApp = async (id) => globalState(await getJSON(`${ALGOD}/v2/applications/${id}`, { allow: [404] }));
async function createdApps(creator) {
  const ids = [];
  let next = null;
  do {
    const j = await getJSON(`${IDX}/v2/applications?creator=${creator}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    for (const a of j.applications ?? []) if (!a.deleted) ids.push(a.id);
    next = (j.applications ?? []).length && j['next-token'] ? j['next-token'] : null;
  } while (next);
  return ids;
}

// The contracts change slowly: fees and account lists are read daily, Valar's node runner ads and delegator
// contracts and Myth's contracts weekly, new ones at once.
export async function refreshStaking(St, nowSec, reserveMs) {
  if (!St.xalgo || nowSec - St.xalgo.at >= DAY) {
    const g = await readApp(XALGO_APP);
    const box = await getJSON(`${ALGOD}/v2/applications/${XALGO_APP}/box?name=${encodeURIComponent(`b64:${Buffer.from('pr').toString('base64')}`)}`);
    const b = Buffer.from(box.value, 'base64');
    // The fee has four decimals and is taken from the proposers' rewards; proposers sit in box "pr", 32 bytes each.
    St.xalgo = { at: nowSec, fee: Number(g.fee ?? 0) / 1e4, accounts: Array.from({ length: Number(g.num_proposers ?? 0) }, (_, i) => encodeAddress(b.subarray(i * 32, i * 32 + 32))) };
  }
  if (!St.talgo || nowSec - St.talgo.at >= DAY) {
    const g = await readApp(TALGO_APP);
    // A percentage of rewards, and up to five accounts the app brings online.
    St.talgo = { at: nowSec, fee: Number(g.protocol_fee ?? 0) / 100, accounts: [0, 1, 2, 3, 4].map((i) => addressOf(g[`account_${i}`])).filter(Boolean) };
  }
  // What Tardly's depositors have in: the pool has other stakers too (people staking in it directly), so the
  // pool's total isn't Tardly's. The contract keeps its own count.
  if (!St.tardly || nowSec - St.tardly.at >= 3600) {
    const g = await readApp(TARDLY_APP);
    St.tardly = { at: nowSec, algo: Number(g.algoInRaffle ?? 0) / 1e6, depositors: Number(g.numInRaffle ?? 0) };
  }
  if (nowSec - St.dual.checked >= DAY && !spent(reserveMs)) {
    const ids = await createdApps(MYTH_DEPLOYER);
    for (const id of ids) St.dual.apps[id] ??= { at: 0 };
    for (const id of Object.keys(St.dual.apps)) if (!ids.includes(Number(id))) delete St.dual.apps[id];
    St.dual.checked = nowSec;
  }
  for (const [id, x] of Object.entries(St.dual.apps)) {
    if (nowSec - x.at < WEEK) continue;
    if (spent(reserveMs)) break;
    const g = await readApp(id);
    // A dualSTAKE contract takes a platform fee and a node runner fee in basis points; Myth's other apps aren't staking.
    St.dual.apps[id] = 'platform_fee_bps' in g ? { at: nowSec, dual: true, fee: (Number(g.platform_fee_bps) + Number(g.noderunner_fee_bps ?? 0)) / 1e4, asa: Number(g.asa_id ?? 0) } : { at: nowSec, dual: false };
  }
  if (nowSec - St.valar.checked >= DAY && !spent(reserveMs)) {
    const ids = await createdApps(appAddress(VALAR_NOTICEBOARD));
    for (const id of ids) St.valar.ads[id] ??= { at: 0 };
    for (const id of Object.keys(St.valar.ads)) if (!ids.includes(Number(id))) delete St.valar.ads[id];
    St.valar.checked = nowSec;
  }
  for (const [id, ad] of Object.entries(St.valar.ads)) {
    if (nowSec - ad.at < WEEK) continue;
    if (spent(reserveMs)) break;
    const g = await readApp(id);
    St.valar.ads[id] = { at: nowSec, owner: addressOf(g.val_owner), dels: uints(g.del_app_list).filter(Boolean) };
  }
  const listed = new Set(Object.values(St.valar.ads).flatMap((ad) => ad.dels ?? []));
  for (const id of Object.keys(St.valar.dels)) if (!listed.has(Number(id))) delete St.valar.dels[id];
  for (const id of listed) {
    const d = St.valar.dels[id];
    if (d && nowSec - d.at < WEEK) continue;
    if (spent(reserveMs)) break;
    const g = await readApp(id);
    // Terms (G): commission, fee per round, setup fee, fee asset, partner address, partner fee per round...
    // Fees per round are in the asset's thousandths of a base unit (smart_contracts/helpers/common.py).
    const terms = Buffer.isBuffer(g.G) && g.G.length >= 80 ? uints(g.G) : null;
    St.valar.dels[id] = {
      at: nowSec,
      account: addressOf(g.del_beneficiary),
      live: Buffer.isBuffer(g.state) && g.state[0] === 5,
      perRound: terms ? (terms[1] + terms[8]) / 1000 : 0,
      asset: terms ? terms[3] : 0,
    };
  }
  return { xalgo: St.xalgo.accounts.length, talgo: St.talgo.accounts.length, dualstake: Object.values(St.dual.apps).filter((x) => x.dual).length, valar: Object.values(St.valar.dels).filter((d) => d.live).length };
}

// What staking paid over Stake's 30-day window, as a yearly rate. Any account taking rewards earned, on
// average, the pay of a paid block times a year's blocks, over online stake.
export function stakingRates(stake, blockTime) {
  const s = stake.summary;
  const yearRounds = blockTime ? (365 * DAY) / blockTime : null;
  return {
    yearRounds,
    scale: yearRounds && s.rounds30 ? yearRounds / s.rounds30 : null,
    base: yearRounds && s.paidBlocks30 && s.onlineStake ? ((s.payout30 / s.paidBlocks30) * yearRounds) / s.onlineStake : null,
    days: s.windowDays.d30,
  };
}

// Each way to stake as one row: who holds your ALGO, the minimum, how you get out, the fee, what's staked
// through it now and what it paid over 30 days. Valar's delegators are people's own accounts: they're counted,
// never named.
export function buildStaking({ St, stake, reti, appIds, price, blockTime }) {
  const { scale, base, days, yearRounds } = stakingRates(stake, blockTime);
  const rows = new Map(stake.rows.map((r) => [r.address, r]));
  const measure = (addresses) => {
    const list = [...new Set(addresses)].map((a) => rows.get(a)).filter((r) => r?.stake > 0);
    const staked = list.reduce((t, r) => t + r.stake, 0);
    const payout30 = list.reduce((t, r) => t + r.payout30, 0);
    return { staked, accounts: list.length, blocks30: list.reduce((t, r) => t + r.blocks30, 0), expected30: list.reduce((t, r) => t + (r.expected30 ?? 0), 0), payout30, gross: scale && staked ? (payout30 / staked) * scale : null };
  };
  const named = {};
  const name = (addresses, kind, label, note, about) => addresses.forEach((a, i) => (named[a] = { kind, name: label, note: typeof note === 'function' ? note(i) : note, about }));
  const feeText = (fee) => `${+(fee * 100).toFixed(2)}%`;
  const out = [];
  out.push({ key: 'node', name: 'Your own node', kind: 'Solo staking', custody: 'You', minimum: '30,000 ALGO', exit: 'Any time', fee: 'None', feeNote: 'you run the node', gross: base, net: base });
  if (reti?.rows.length) {
    let half = reti.summary.staked / 2;
    const median = [...reti.rows].sort((a, b) => (b.net ?? 0) - (a.net ?? 0)).find((v) => (half -= v.staked) <= 0)?.net ?? null;
    out.push({ key: 'reti', name: 'Réti pools', provider: 'Réti', url: 'https://reti.nodely.io', page: 'reti/index.html', kind: 'Staking pool', custody: 'Pool contracts', custodyNote: `${reti.summary.validators} validators' pools`, minimum: 'From 1 ALGO', minimumNote: 'set by each validator', exit: 'Withdraw any time', fee: `Commission, most often ${feeText(reti.summary.commonCommission)}`, feeNote: 'set by each validator', staked: reti.summary.staked, accounts: reti.summary.pools, net: median, netNote: 'median by stake' });
  }
  if (St?.xalgo) {
    const m = measure(St.xalgo.accounts);
    name(St.xalgo.accounts, 'xalgo', 'xALGO', (i) => `Folks Finance proposer ${i + 1}`, `one of the ${St.xalgo.accounts.length} accounts that stake xALGO holders' ALGO for Folks Finance, which keeps ${feeText(St.xalgo.fee)} of their rewards`);
    out.push({ key: 'xalgo', name: 'xALGO', provider: 'Folks Finance', url: 'https://app.folks.finance/liquid-staking', kind: 'Liquid staking', custody: "Folks Finance's contract", custodyNote: `split across ${St.xalgo.accounts.length} proposers`, minimum: 'Any', exit: 'Burn or sell xALGO', fee: `${feeText(St.xalgo.fee)} of rewards`, feeRate: St.xalgo.fee, ...m, net: m.gross != null ? m.gross * (1 - St.xalgo.fee) : null });
  }
  if (St?.talgo) {
    const m = measure(St.talgo.accounts);
    name(St.talgo.accounts, 'talgo', 'tALGO', (i) => `Tinyman account ${i + 1}`, `one of the accounts that stake tALGO holders' ALGO for Tinyman, which keeps ${feeText(St.talgo.fee)} of their rewards`);
    out.push({ key: 'talgo', name: 'tALGO', provider: 'Tinyman', url: 'https://app.tinyman.org/liquid-stake', kind: 'Liquid staking', custody: "Tinyman's contract", minimum: 'Any', exit: 'Redeem any time', fee: `${feeText(St.talgo.fee)} of rewards`, feeRate: St.talgo.fee, ...m, net: m.gross != null ? m.gross * (1 - St.talgo.fee) : null });
  }
  const duals = Object.entries(St?.dual?.apps ?? {}).filter(([, x]) => x.dual);
  if (duals.length) {
    const addresses = duals.map(([id]) => appAddress(id));
    const m = measure(addresses);
    // Each contract keeps its own fee, so each one's pay is reduced by its own.
    const kept = duals.reduce((t, [id, x]) => t + (rows.get(appAddress(id))?.stake > 0 ? rows.get(appAddress(id)).payout30 * (1 - x.fee) : 0), 0);
    const fees = duals.map(([, x]) => x.fee);
    const [low, high] = [Math.min(...fees), Math.max(...fees)];
    const fee = low === high ? feeText(low) : `${feeText(low)} to ${feeText(high)}`;
    duals.forEach(([id, x]) => name([appAddress(id)], 'dualstake', 'dualSTAKE', 'Myth Finance contract', `a dualSTAKE contract: Myth Finance's liquid staking, which swaps its stakers' ALGO rewards into a paired token after a ${feeText(x.fee)} fee`));
    out.push({ key: 'dualstake', name: 'dualSTAKE', provider: 'Myth Finance', url: 'https://myth.finance', kind: 'Liquid staking', custody: "Myth Finance's contracts", custodyNote: `one per paired token, ${duals.length} in all`, minimum: 'Any', minimumNote: 'with some of the paired token', exit: 'Redeem any time', fee: `${fee} of rewards`, feeNote: low === high ? null : 'by contract', ...m, net: scale && m.staked ? (kept / m.staked) * scale : null, netNote: 'paid in the paired token' });
  }
  const pact = [...(appIds ?? new Map())].filter(([address, x]) => x.project === 'name:Pact' && rows.get(address)?.stake > 0).map(([address]) => address);
  if (pact.length) {
    const m = measure(pact);
    name(pact, 'pact', 'Pact', 'liquidity pool', "one of Pact's liquidity pools holding 30,000 ALGO or more, which take part in consensus; Pact pays their rewards out through its own rewards program");
    out.push({ key: 'pact', name: 'Pact liquidity pools', provider: 'Pact', url: 'https://www.pact.fi', kind: 'Liquidity pool', custody: "Pact's pool contracts", minimum: 'Any', minimumNote: 'with the paired token', exit: 'Withdraw any time', fee: '—', feeNote: "rewards go to Pact's own program", ...m, net: null, netNote: "goes to Pact's rewards program" });
  }
  const dels = Object.values(St?.valar?.dels ?? {}).filter((d) => d.live && d.account);
  if (dels.length) {
    const m = measure(dels.map((d) => d.account));
    const usd = price?.usd ?? null;
    // A year of the fee per round of each contract whose account is staking, in ALGO; USDC at today's ALGO price.
    const counted = dels.filter((d) => rows.get(d.account)?.stake > 0);
    const feesYear = yearRounds
      ? counted.reduce((t, d) => {
          const amount = (d.perRound * yearRounds) / 1e6;
          return t + (d.asset === 0 ? amount : d.asset === USDC && usd ? amount / usd : 0);
        }, 0)
      : null;
    const owners = new Set(Object.values(St.valar.ads).filter((ad) => ad.dels?.some((id) => St.valar.dels[id]?.live)).map((ad) => ad.owner));
    const feeRate = m.staked && feesYear != null ? feesYear / m.staked : null;
    out.push({ key: 'valar', name: 'Valar', provider: 'Valar', url: 'https://stake.valar.solutions', kind: 'Peer-to-peer staking', custody: 'You', custodyNote: 'a node runner registers your keys', minimum: '30,000 ALGO', exit: 'End the contract any time', fee: feeRate != null ? `${(feeRate * 100).toFixed(2)}% of stake a year` : 'Set by each node runner', feeNote: 'the average node runner fee, in ALGO or USDC', feeYear: feesYear, feeRate, ...m, net: m.gross != null && feeRate != null ? m.gross - feeRate : null, delegators: dels.length, delegatorsStaking: counted.length, nodeRunners: owners.size });
  }
  const pool = rows.get(TARDLY_POOL);
  if (pool?.stake > 0 && St?.tardly?.algo > 0) {
    // The pool is shared: Tardly's part of it is what its contract says is in the raffle, and earns that part of the pool's blocks and pay.
    const part = Math.min(1, St.tardly.algo / pool.stake);
    const whole = measure([TARDLY_POOL]);
    const m = { ...whole, staked: whole.staked * part, blocks30: whole.blocks30 * part, expected30: whole.expected30 * part, payout30: whole.payout30 * part };
    out.push({ key: 'tardly', name: 'Tardly', provider: 'Algotardio', url: 'https://algotard.io/tardly', kind: 'No-loss lottery', custody: "Tardly's contract", custodyNote: `${St.tardly.depositors} depositors, staked in a Réti pool`, delegators: St.tardly.depositors, minimum: '100 ALGO', exit: 'Withdraw any time', fee: `${feeText(TARDLY_FEE)} of rewards`, feeRate: TARDLY_FEE, feeNote: 'commission, buyback and node', ...m, net: m.gross != null ? m.gross * (1 - TARDLY_FEE) : null, netNote: 'on average: one depositor wins each epoch', within: 'reti' });
  }
  const [node, ...rest] = out;
  out.splice(0, out.length, node, ...rest.sort((a, b) => (b.staked ?? 0) - (a.staked ?? 0)));
  // Tardly's pool is one of Réti's, so it's left out of the total.
  const measured = out.filter((r) => r.staked > 0 && !r.within);
  return {
    asOf: Math.max(St?.xalgo?.at ?? 0, St?.talgo?.at ?? 0, ...Object.values(St?.valar?.dels ?? {}).map((d) => d.at)) || null,
    base: { yearly: base, days },
    summary: { staked: measured.reduce((t, r) => t + r.staked, 0), share: stake.summary.onlineStake ? measured.reduce((t, r) => t + r.staked, 0) / stake.summary.onlineStake : null },
    rows: out.map((r) => ({ ...r, share: r.staked && stake.summary.onlineStake ? r.staked / stake.summary.onlineStake : null })),
    named,
    sources: { xalgo: XALGO_APP, talgo: TALGO_APP, myth: MYTH_DEPLOYER, valar: VALAR_NOTICEBOARD, tardly: TARDLY_APP },
  };
}

// How few operators hold a third of online stake, with each liquid-staking provider's accounts, each Réti validator's
// pools and Pact's pools counted as one operator and every other account on its own. Only what the chain shows is
// grouped, so an operator running several unlabelled accounts still counts as several: this is the most it can be.
export function operatorThird({ rows, online, named = {}, pools = {} }) {
  if (!online) return null;
  const label = { xalgo: 'Folks Finance (xALGO)', talgo: 'Tinyman (tALGO)', dualstake: 'Myth Finance (dualSTAKE)', pact: 'Pact pools' };
  const by = new Map();
  for (const r of rows) {
    if (!(r.stake > 0)) continue;
    const n = named[r.address];
    const key = n && label[n.kind] ? n.kind : pools[r.address] ? `reti:${pools[r.address].validator}` : r.address;
    const name = n && label[n.kind] ? label[n.kind] : pools[r.address] ? `${pools[r.address].name} (Réti)` : r.name || r.address;
    const g = by.get(key) ?? { name, stake: 0, accounts: 0 };
    g.stake += r.stake;
    g.accounts += 1;
    by.set(key, g);
  }
  const sorted = [...by.values()].sort((a, b) => b.stake - a.stake);
  let running = 0;
  const top = [];
  for (const g of sorted) {
    running += g.stake;
    top.push({ name: g.name, accounts: g.accounts, stake: g.stake });
    if (running >= online / 3) return { count: top.length, top, operators: sorted.length };
  }
  return null;
}
