// Réti staking pools (reti.nodely.io): each validator's pools, stakers and commission, read from Réti's
// registry contract, and what the pools earned for their stakers, measured from the blocks they proposed.
import { ALGOD, ALGO, getJSON, spent } from './lib.mjs';
import { appAddress, encodeAddress } from './apps.mjs';
import { stakingRates } from './staking.mjs';

// The registry's app ID, as Réti's node manager has it (nodemgr/internal/lib/algo/networks.go).
export const RETI_REGISTRY = 2714516089;
export const RETI_SITE = 'https://reti.nodely.io';
const DAY = 86_400;
const WEEK = 7 * DAY;

export const emptyReti = () => ({ numV: 0, checked: 0, validators: {}, nfd: {} });

const globalState = (j) =>
  Object.fromEntries((j?.params?.['global-state'] ?? []).map(({ key, value }) => [Buffer.from(key, 'base64').toString('latin1'), value.type === 2 ? value.uint : Buffer.from(value.bytes, 'base64')]));

// A validator's ValidatorInfo, ABI-encoded in the registry's box 'v' + its ID (contracts/validatorConfigs.algo.ts):
// its config (242 bytes), its state (26), then 24 pool slots of 18 bytes, filled in order. Token payout
// ratios and node assignments follow and aren't needed here.
export function decodeValidator(buf) {
  let o = 0;
  const u64 = () => {
    const v = Number(buf.readBigUInt64BE(o));
    o += 8;
    return v;
  };
  const u32 = () => {
    const v = buf.readUInt32BE(o);
    o += 4;
    return v;
  };
  const u16 = () => {
    const v = buf.readUInt16BE(o);
    o += 2;
    return v;
  };
  const address = () => {
    const a = encodeAddress(buf.subarray(o, o + 32));
    o += 32;
    return a;
  };
  const v = { id: u64(), owner: address(), manager: address(), nfd: u64(), gate: buf[o++] };
  o += 32 + 32 + 8; // the gating address, gating assets and gating minimum balance
  v.rewardToken = u64();
  o += 8; // reward tokens per payout
  v.epoch = u32(); // rounds between payouts
  v.commission = u32() / 1e6; // four decimals: 50000 is 5%
  v.commissionTo = address();
  v.minEntry = u64();
  v.maxPerPool = u64();
  o += 1; // pools per node
  v.sunsetOn = u64();
  v.sunsetTo = u64();
  v.numPools = u16();
  v.stakers = u64();
  v.staked = u64();
  o += 8; // reward tokens held back
  v.pools = [];
  for (let i = 0; i < 24; i++) {
    const pool = [u64(), u16(), u64()]; // app ID, stakers, ALGO staked (microalgos)
    if (pool[0]) v.pools.push(pool);
  }
  return v;
}

// Validators holding stake are read daily, empty ones weekly, new ones at once: one request each.
// Names come from the NFD a validator picked to describe itself, read from that NFD's own app weekly.
export async function refreshReti(R, nowSec, reserveMs) {
  if (!R.numV || nowSec - R.checked >= DAY) {
    const g = globalState(await getJSON(`${ALGOD}/v2/applications/${RETI_REGISTRY}`));
    R.numV = Number(g.numV ?? 0);
    R.checked = nowSec;
  }
  let read = 0;
  for (let id = 1; id <= R.numV; id++) {
    const v = R.validators[id];
    if (v && nowSec - v.at < (v.staked > 0 ? DAY : WEEK)) continue;
    if (spent(reserveMs)) break;
    const key = Buffer.alloc(9);
    key.write('v', 0, 'ascii');
    key.writeBigUInt64BE(BigInt(id), 1);
    const j = await getJSON(`${ALGOD}/v2/applications/${RETI_REGISTRY}/box?name=${encodeURIComponent(`b64:${key.toString('base64')}`)}`, { allow: [404] });
    R.validators[id] = j ? { ...decodeValidator(Buffer.from(j.value, 'base64')), at: nowSec } : { id, at: nowSec, staked: 0, pools: [] };
    read++;
  }
  const live = Object.values(R.validators).filter((v) => v.staked > 0);
  for (const id of new Set(live.map((v) => v.nfd).filter(Boolean))) {
    if (R.nfd[id] && nowSec - R.nfd[id].at < WEEK) continue;
    if (spent(reserveMs)) break;
    const name = globalState(await getJSON(`${ALGOD}/v2/applications/${id}`, { allow: [404] }))['i.name'];
    R.nfd[id] = { at: nowSec, name: Buffer.isBuffer(name) && name.length ? name.toString('utf8') : null };
  }
  return { validators: R.numV, read };
}

export function retiName(R, v) {
  const name = R.nfd[v.nfd]?.name;
  return name ? { name, nameFrom: 'nfd' } : { name: `Validator ${v.id}`, nameFrom: null };
}

// Every pool account, named for its validator: { address: { validator, name, pool, app, commission } }.
export function retiPools(R) {
  const out = {};
  for (const v of Object.values(R?.validators ?? {})) {
    const { name } = retiName(R, v);
    v.pools?.forEach(([app], i) => (out[appAddress(app)] = { validator: v.id, name, pool: i + 1, app, commission: v.commission ?? null }));
  }
  return out;
}

// Each validator holding stake, with its pools' blocks and pay over Stake's 30-day window. Pay as a yearly
// rate: what its pools were paid over the window, divided by what's staked now and scaled from the window's
// rounds to a year's; stakers get that less the commission. The base rate is what an account taking rewards
// earned on average over the same window: pay per paid block times a year's blocks, over online stake.
export function buildReti({ R, stake, blockTime }) {
  if (!R?.numV) return null;
  const s = stake.summary;
  const byAddress = new Map(stake.rows.map((r) => [r.address, r]));
  const { scale, base } = stakingRates(stake, blockTime);
  const sum = (list, key) => list.reduce((total, x) => total + (x[key] ?? 0), 0);
  const rows = Object.values(R.validators)
    .filter((v) => v.staked > 0)
    .map((v) => {
      const pools = v.pools.map(([app, stakers, staked], i) => {
        const address = appAddress(app);
        const r = byAddress.get(address);
        return { pool: i + 1, app, address, stakers, staked: staked / ALGO, status: r?.status ?? null, eligible: r?.eligible ?? null, blocks30: r?.blocks30 ?? 0, expected30: r?.expected30 ?? null, payout30: r?.payout30 ?? 0 };
      });
      const staked = v.staked / ALGO;
      const payout30 = sum(pools, 'payout30');
      const known = pools.filter((p) => p.expected30 != null);
      const expected30 = known.length ? sum(known, 'expected30') : null;
      const blocks30 = sum(pools, 'blocks30');
      // Blocks far beyond what today's stake could propose mean stake has since left: dividing the window's pay
      // by what's left would overstate the rate many times over, so none is given.
      const implied = s.onlineStake && s.paidBlocks30 ? (staked / s.onlineStake) * s.paidBlocks30 : null;
      const stakeLeft = implied != null && blocks30 > implied * 1.25 && blocks30 - implied > 3 * Math.sqrt(implied);
      const gross = scale && !stakeLeft ? (payout30 / staked) * scale : null;
      return {
        id: v.id,
        ...retiName(R, v),
        staked,
        share: s.onlineStake ? staked / s.onlineStake : null,
        stakers: v.stakers,
        poolsHolding: pools.filter((p) => p.staked > 0).length,
        pools,
        commission: v.commission,
        blocks30,
        expected30,
        ratio30: expected30 != null && expected30 >= 5 ? blocks30 / expected30 : null,
        payout30,
        stakeLeft,
        gross,
        net: gross != null ? gross * (1 - v.commission) : null,
        minEntry: v.minEntry / ALGO,
        maxPerPool: v.maxPerPool ? v.maxPerPool / ALGO : null,
        epochRounds: v.epoch,
        epochHours: blockTime ? (v.epoch * blockTime) / 3600 : null,
        gate: v.gate,
        rewardToken: v.rewardToken || null,
        sunsetOn: v.sunsetOn || null,
        sunsetTo: v.sunsetTo || null,
        owner: v.owner,
        manager: v.manager,
        commissionTo: v.commissionTo,
        checkedAt: v.at,
      };
    })
    .sort((a, b) => b.staked - a.staked || a.id - b.id)
    .map((row, i) => ({ rank: i + 1, ...row }));
  const counts = new Map();
  for (const r of rows) counts.set(r.commission, (counts.get(r.commission) ?? 0) + 1);
  const common = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  const staked = sum(rows, 'staked');
  return {
    registry: RETI_REGISTRY,
    asOf: rows.reduce((t, r) => Math.max(t, r.checkedAt), 0) || null,
    base: { yearly: base, days: s.windowDays.d30, perPaidBlock: s.paidBlocks30 ? s.payout30 / s.paidBlocks30 : null },
    summary: {
      registered: R.numV,
      validators: rows.length,
      pools: sum(rows, 'poolsHolding'),
      stakers: sum(rows, 'stakers'),
      staked,
      share: s.onlineStake ? staked / s.onlineStake : null,
      commonCommission: common,
      commonCount: common != null ? counts.get(common) : 0,
    },
    rows,
  };
}
