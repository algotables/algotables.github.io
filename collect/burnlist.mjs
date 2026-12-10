// Every token the Bonfire burn address holds. Tokens sent there never leave, so the list only grows: names and
// decimals are read once per token and kept, and the amounts are re-read from the indexer every day.
import { spent, getJSON, IDX } from './lib.mjs';
import { BURN } from './tokens.mjs';

export const emptyBurnList = () => ({ at: 0, assets: {}, amounts: {} });
const REFRESH_SEC = 20 * 3600;
const NAMES_PER_RUN = 400;

export async function refreshBurnList(L, nowSec, reserveMs) {
  if (nowSec - L.at < REFRESH_SEC && Object.keys(L.assets).length >= Object.keys(L.amounts).length) return { skipped: true };
  if (nowSec - L.at >= REFRESH_SEC) {
    const amounts = {};
    let next = '';
    for (let page = 0; page < 60; page++) {
      if (spent(15_000)) return { partial: true };
      const j = await getJSON(`${IDX}/v2/accounts/${BURN}/assets?limit=1000${next ? `&next=${next}` : ''}`);
      for (const h of j.assets ?? []) if (h.amount > 0) amounts[h['asset-id']] = h.amount;
      next = j['next-token'] ?? '';
      if (!next) {
        L.amounts = amounts;
        L.at = nowSec;
        break;
      }
    }
  }
  // Names for tokens not read yet, a few hundred a run until the backlog is gone.
  let read = 0;
  for (const id of Object.keys(L.amounts)) {
    if (L.assets[id] || read >= NAMES_PER_RUN || spent(reserveMs)) continue;
    const j = await getJSON(`${IDX}/v2/assets/${id}?include-all=true`, { allow: [404] });
    const p = j?.asset?.params;
    L.assets[id] = p ? [p.name ?? '', p['unit-name'] ?? '', p.decimals ?? 0] : ['', '', 0];
    read++;
  }
  return { tokens: Object.keys(L.amounts).length, named: Object.keys(L.assets).length, read };
}

// P: merged DEX prices (dexprices.mjs). A token's price in ALGO is its USD price over ALGO's; no pool, no price.
export function buildBurnList(L, P = null, BP = null) {
  const ids = Object.keys(L.amounts);
  if (!L.at || !ids.length) return null;
  const rows = ids.map((id) => {
    const [name, unit, decimals] = L.assets[id] ?? ['', '', 0];
    const amount = L.amounts[id] / 10 ** decimals;
    const [usd, depthUsd] = P?.algoUsd ? P.prices?.[id] ?? [] : [];
    const price = usd ? usd / P.algoUsd : null;
    // Spot price times amount would be absurd for a token with a little liquidity and a lot burned. What the amount
    // could fetch is what the pool can pay: selling A tokens into a pool with R tokens and Q of ALGO yields Q*A/(R+A).
    const depth = price != null && depthUsd > 0 ? depthUsd / P.algoUsd : null; // ALGO on one side of the pool
    const reserve = depth != null ? depth / price : null; // the token on the other
    const value = depth != null ? (depth * amount) / (reserve + amount) : null;
    return [Number(id), name, unit, decimals, amount, L.assets[id] ? 1 : 0, price, value, depth];
  });
  // ALGO itself: the address's balance plus the ALGO inside the ALGO-paired Tinyman liquidity tokens burned there. The
  // liquidity tokens' own rows show the ALGO inside them but aren't added to the total again.
  let poolRows = 0;
  if (BP) {
    const lpById = new Map(BP.lps.map((x) => [x.id, x]));
    for (const r of rows) {
      const lp = lpById.get(r[0]);
      if (lp) { r[6] = null; r[7] = lp.algo; r[8] = null; r[9] = 'pool'; poolRows++; }
    }
    const total = BP.balanceAlgo + BP.inPools;
    rows.push([0, 'Algorand', 'ALGO', 6, total, 1, 1, total, null, { held: BP.balanceAlgo, pools: BP.inPools, count: BP.lps.length }]);
  }
  // Most valuable first, the ones with no price after them by amount.
  rows.sort((a, b) => (b[7] ?? -1) - (a[7] ?? -1) || b[4] - a[4] || a[0] - b[0]);
  return { asOf: L.at, count: rows.length, named: rows.filter((r) => r[5]).length, priced: rows.filter((r) => r[7] != null && r[9] !== 'pool').length, valueAlgo: rows.reduce((t, r) => t + (r[9] === 'pool' ? 0 : r[7] ?? 0), 0), pricesAt: P?.at || null, columns: ['id', 'name', 'unit', 'decimals', 'amount', 'named', 'priceAlgo', 'valueAlgo', 'poolAlgo', 'note'], rows };
}
