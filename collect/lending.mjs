// Folks Finance's lending pools: what each asset has deposited and borrowed, and its rates. Each pool is an app
// whose global state keeps its totals: key 'i' holds uint64s with the total deposits (3) and deposit rate (4),
// 'v' the total variable borrows (3) and rate (4), 's' the total stable borrows (8) and rate (9); rates have 16
// decimals a year. The assets and prices come from the loan apps and the oracle, as in positions.mjs.
import { LOAN_APPS, globalState, loanPools, oraclePrices, ORACLE } from './positions.mjs';
import { spent, getJSON, IDX, ALGOD } from './lib.mjs';
import { BURN } from './tokens.mjs';
import { readFileSync } from 'node:fs';

// Pools the Folks Finance app doesn't offer, or is delisting (registry/folks-hidden.json): left off the page and out of its totals.
const HIDDEN_POOLS = new Set(JSON.parse(readFileSync(new URL('../registry/folks-hidden.json', import.meta.url), 'utf8')).hidden.map((x) => String(x.pool)));

const u64 = (hex, i) => (typeof hex === 'string' && hex.length >= (i + 1) * 16 ? Number(BigInt(`0x${hex.slice(i * 16, i * 16 + 16)}`)) : 0);
const KEY = { i: '69', v: '76', s: '73', co: '636f' };

export const emptyLending = () => ({ at: null, pools: {}, history: {}, stables: { at: null, now: {}, days: {} } });

// The dollar stablecoin Folks Finance lends (USDt is left out: the app doesn't offer it and it trades far below a dollar). Circulating supply is what the issuer's reserve account
// doesn't hold (the total, minus the reserve's balance and the burn address's), the way ARC-54 reads it, and Circle's pre-mint reserve for USDC.
export const STABLES = [{ id: 31566704, unit: 'USDC', name: 'USDC' }];
export const STABLE_DAYS = 400;
// Circle's pre-mint reserve accounts for USDC: coins minted and parked ahead of demand, not yet in anyone's hands
// (labelled "Pre-mint reserve" on explorers; Binance and other exchange accounts are in circulation).
export const PREMINT = { 31566704: ['OSS3CEB3KK2QGVW4DZYMHLDJMJIY7WKFQCPXV7KOZCGF6GPILAARBOGZHM', 'SO6ZNE255CHM56JNA6SYDAKIMHC266DGM4G47O6N66UT57HZZ7VV6Y2N7Y'] };

export async function refreshStables(G, nowSec, reserveMs) {
  G.stables ??= { at: null, now: {}, days: {} };
  const S = G.stables;
  if (S.v === 3 && S.at && nowSec - S.at < 50 * 60) return 'fresh';
  if (S.v !== 3) S.days = {}; // the first readings (Dec 9, 2026) left the reserve out and counted the whole 2^64
  let read = 0;
  for (const c of STABLES) {
    if (spent(reserveMs)) return 'stopped early';
    const json = await getJSON(`${IDX}/v2/assets/${c.id}`, { allow: [404] });
    const p = json?.asset?.params;
    if (!p) continue;
    const held = async (a) => (await getJSON(`${ALGOD}/v2/accounts/${a}/assets/${c.id}`, { allow: [404] }))?.['asset-holding']?.amount ?? 0;
    const reserve = p.reserve ? await held(p.reserve) : 0;
    const burned = p.reserve === BURN ? 0 : await held(BURN);
    let premint = 0n;
    for (const a of PREMINT[c.id] ?? []) premint += BigInt(await held(a));
    const circ = Math.max(0, Number(BigInt(p.total) - BigInt(reserve) - BigInt(burned) - premint)) / 10 ** (p.decimals ?? 6);
    S.now[c.id] = circ;
    const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
    (S.days[day] ??= {})[c.id] = circ;
    read++;
  }
  const keep = Object.keys(S.days).sort().slice(-STABLE_DAYS);
  for (const d of Object.keys(S.days)) if (!keep.includes(d)) delete S.days[d];
  if (read) {
    S.at = nowSec;
    S.v = 3;
  }
  return `${read} read`;
}

// Supply now, its change over 7 and 30 days (from the daily snapshots) and how much sits in Folks Finance.
export function buildStables(G, rows = []) {
  const S = G?.stables;
  if (!S?.at) return null;
  const days = Object.keys(S.days).sort();
  const ago = (n, id) => {
    const want = new Date((S.at - n * 86_400) * 1000).toISOString().slice(0, 10);
    const d = days.filter((x) => x <= want && S.days[x][id] != null).pop();
    return d ? S.days[d][id] : null;
  };
  const coins = STABLES.filter((c) => S.now[c.id] != null).map((c) => {
    const circ = S.now[c.id];
    const d7 = ago(7, c.id);
    const d30 = ago(30, c.id);
    const folks = rows.find((r) => r.id === c.id)?.deposits ?? null;
    return { id: c.id, unit: c.unit, name: c.name, supply: circ, change7d: d7 ? circ / d7 - 1 : null, change30d: d30 ? circ / d30 - 1 : null, inFolks: folks, share: folks != null && circ > 0 ? folks / circ : null };
  });
  const history = days.map((day) => ({ day, total: STABLES.reduce((t, c) => t + (S.days[day][c.id] ?? 0), 0), ...Object.fromEntries(STABLES.map((c) => [c.unit, S.days[day][c.id] ?? null])) })).filter((d) => d.total > 0);
  return { asOf: S.at, coins, total: coins.reduce((t, c) => t + c.supply, 0), history };
}

// What the lending pools hold that isn't already counted elsewhere: deposits less borrowing, without the liquid staking
// tokens whose ALGO is counted as staked (their asset IDs are given).
export const lockedInLending = (lending, counted = []) => (lending?.totals
  ? lending.rows.filter((r) => !counted.includes(r.id)).reduce((sum, r) => sum + (r.depositsUsd ?? 0) - (r.borrowedUsd ?? 0), 0)
  : null);

// A pool app's totals from its global state ({ key hex: value hex }).
export function readPool(state) {
  const co = typeof state[KEY.co] === 'string' ? parseInt(state[KEY.co].slice(0, 2), 16) : 0;
  return {
    deposits: u64(state[KEY.i], 3),
    depositRate: u64(state[KEY.i], 4) / 1e16,
    variableBorrows: u64(state[KEY.v], 3),
    variableRate: u64(state[KEY.v], 4) / 1e16,
    stableBorrows: u64(state[KEY.s], 8),
    stableRate: u64(state[KEY.s], 9) / 1e16,
    depreciated: (co & 0x80) !== 0,
  };
}

export async function refreshLending(G, nowSec, reserveMs) {
  const prices = oraclePrices(await globalState(ORACLE));
  const assetOf = {};
  for (const app of Object.keys(LOAN_APPS)) {
    if (spent(reserveMs)) return 'stopped early';
    for (const [pool, p] of Object.entries(loanPools(await globalState(app)))) assetOf[pool] = p.asset;
  }
  const pools = {};
  for (const [pool, asset] of Object.entries(assetOf)) {
    if (spent(reserveMs)) return 'stopped early';
    pools[pool] = { asset, price: prices[asset] ?? null, ...readPool(await globalState(pool)) };
  }
  G.at = nowSec;
  G.pools = pools;
  return `${Object.keys(pools).length} pools read`;
}

// Rows by what's borrowed, with names and decimals from `names` (asset ID -> { u, n, d }).
export function buildLending(G, P, names = {}) {
  if (!G?.at) return null;
  const meta = (asset) => ({ unit: asset === 0 ? 'ALGO' : names[asset]?.u ?? null, name: asset === 0 ? 'Algorand' : names[asset]?.n ?? null, decimals: asset === 0 ? 6 : names[asset]?.d ?? 6 });
  const rows = Object.entries(G.pools)
    .filter(([pool]) => !HIDDEN_POOLS.has(String(pool)))
    .map(([pool, p]) => {
      const m = meta(p.asset);
      const scale = 10 ** m.decimals;
      const usd = (base) => (p.price != null ? ((base * p.price) / 1e10 / 1e4) : null);
      const borrowed = p.variableBorrows + p.stableBorrows;
      return {
        pool: Number(pool),
        id: p.asset,
        unit: m.unit,
        name: m.name,
        deposits: p.deposits / scale,
        depositsUsd: usd(p.deposits),
        borrowed: borrowed / scale,
        borrowedUsd: usd(borrowed),
        utilisation: p.deposits > 0 ? borrowed / p.deposits : null,
        borrowRate: p.variableRate,
        depositRate: p.depositRate,
        stableRate: p.stableBorrows > 0 ? p.stableRate : null,
        depreciated: p.depreciated,
      };
    })
    .filter((r) => r.deposits > 0 || r.borrowed > 0)
    .sort((a, b) => (b.borrowedUsd ?? 0) - (a.borrowedUsd ?? 0) || b.deposits - a.deposits);
  const sum = (key) => rows.reduce((t, r) => t + (r[key] ?? 0), 0);
  // One snapshot a day (the last of the day, in dollars): what the pools hold and how much debt a fall in ALGO would put at risk.
  G.history ??= {};
  if (P?.at && sum('depositsUsd') > 0) {
    const fall = (d) => P.ladder?.find((l) => Math.abs(l.drop - d) < 1e-9)?.debt ?? null;
    G.history[new Date(G.at * 1000).toISOString().slice(0, 10)] = {
      deposits: Math.round(sum('depositsUsd')),
      borrowed: Math.round(sum('borrowedUsd')),
      loans: Object.values(P.apps ?? {}).reduce((t, a) => t + a.loans, 0),
      debt: Math.round(P.debt ?? 0),
      under105: Object.values(P.apps ?? {}).reduce((t, a) => t + (a.below105 ?? 0), 0),
      fall10: fall(0.1) == null ? null : Math.round(fall(0.1)),
      fall20: fall(0.2) == null ? null : Math.round(fall(0.2)),
    };
  }
  return {
    asOf: G.at,
    rows,
    totals: { deposits: sum('depositsUsd'), borrowed: sum('borrowedUsd'), utilisation: sum('depositsUsd') ? sum('borrowedUsd') / sum('depositsUsd') : null, unpriced: rows.filter((r) => r.depositsUsd == null).length },
    history: Object.entries(G.history).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, h]) => ({ day, ...h })),
    loans: Object.values(P?.apps ?? {}).reduce((t, a) => t + a.loans, 0),
    stables: buildStables(G, rows),
  };
}

// Names and decimals for the assets the lending pools and loans use (asset ID -> { u, n, d }), read from the indexer once each.
export async function refreshAssetNames(N, ids, max, reserveMs) {
  N.names ??= {};
  let looked = 0;
  for (const id of ids) {
    if (id === 0 || N.names[id] || spent(reserveMs) || looked >= max) continue;
    const j = await getJSON(`${IDX}/v2/assets/${id}`, { allow: [404] });
    looked++;
    const p = j?.asset?.params;
    N.names[id] = { u: p?.['unit-name'] ?? null, n: p?.name ?? null, d: p?.decimals ?? null };
  }
  return `${looked} assets named`;
}
