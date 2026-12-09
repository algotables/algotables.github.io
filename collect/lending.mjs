// Folks Finance's lending pools: what each asset has deposited and borrowed, and its rates. Each pool is an app
// whose global state keeps its totals: key 'i' holds uint64s with the total deposits (3) and deposit rate (4),
// 'v' the total variable borrows (3) and rate (4), 's' the total stable borrows (8) and rate (9); rates have 16
// decimals a year. The assets and prices come from the loan apps and the oracle, as in positions.mjs.
import { LOAN_APPS } from './liquidations.mjs';
import { globalState, loanPools, oraclePrices, ORACLE } from './positions.mjs';
import { spent } from './lib.mjs';

const u64 = (hex, i) => (typeof hex === 'string' && hex.length >= (i + 1) * 16 ? Number(BigInt(`0x${hex.slice(i * 16, i * 16 + 16)}`)) : 0);
const KEY = { i: '69', v: '76', s: '73', co: '636f' };

export const emptyLending = () => ({ at: null, pools: {}, history: {} });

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
  const top = (P?.top ?? []).map((l) => ({ ...l, share: P.debt ? l.borrowed / P.debt : 0 }));
  return {
    asOf: G.at,
    rows,
    totals: { deposits: sum('depositsUsd'), borrowed: sum('borrowedUsd'), utilisation: sum('depositsUsd') ? sum('borrowedUsd') / sum('depositsUsd') : null, unpriced: rows.filter((r) => r.depositsUsd == null).length },
    history: Object.entries(G.history).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, h]) => ({ day, ...h })),
    topLoans: top,
    topShare: top.reduce((t, l) => t + l.share, 0),
    loans: Object.values(P?.apps ?? {}).reduce((t, a) => t + a.loans, 0),
  };
}
