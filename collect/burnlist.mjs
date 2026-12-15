// Every token the Bonfire burn address holds. Tokens sent there never leave, so the list only grows: names and
// decimals are read once per token and kept, and the amounts are re-read from the indexer every day.
import { spent, getJSON, IDX } from './lib.mjs';
import { BURN } from './tokens.mjs';

export const emptyBurnList = () => ({ at: 0, assets: {}, amounts: {} });
const REFRESH_SEC = 20 * 3600;
const NAMES_PER_RUN = 400;

export async function refreshBurnList(L, nowSec, reserveMs) {
  // Nothing to do while the amounts are fresh and every token has its name, decimals and total supply (older entries lacked the supply).
  const complete = Object.keys(L.amounts).every((id) => L.assets[id]?.length >= 4);
  if (nowSec - L.at < REFRESH_SEC && complete) return { skipped: true };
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
    if ((L.assets[id]?.length >= 4) || read >= NAMES_PER_RUN || spent(reserveMs)) continue; // an older entry without the supply is read once more
    const j = await getJSON(`${IDX}/v2/assets/${id}?include-all=true`, { allow: [404] });
    const p = j?.asset?.params;
    L.assets[id] = p ? [p.name ?? '', p['unit-name'] ?? '', p.decimals ?? 0, Number(p.total) || 0] : ['', '', 0, 0];
    read++;
  }
  return { tokens: Object.keys(L.amounts).length, named: Object.keys(L.assets).length, read };
}

// One reading a day for the chart on the Bonfire page: the ALGO in and under the address, and what everything
// burned there is worth in ALGO. Recorded only once every Tinyman pool has been read at least once, or the first
// days would show a climb that is really the pools being found. Today's entry is replaced by each run.
export const poolsComplete = (P, L) => Object.keys(L.amounts).filter((id) => L.assets[id]?.[1] === 'TMPOOL2').every((id) => P.pools[id]);
export function recordBurnDay(L, list, today, complete) {
  if (!list || !complete) return;
  const entry = { day: today, algo: Math.round(list.rows.find((r) => r[0] === 0)?.[4] ?? 0), value: Math.round(list.valueAlgo), tokens: list.count, priced: list.priced };
  const h = (L.history ??= []);
  if (h.at(-1)?.day === today) h[h.length - 1] = entry;
  else h.push(entry);
}

// P: merged DEX prices (dexprices.mjs). A token's price in ALGO is its USD price over ALGO's; no pool, no price.
export function buildBurnList(L, P = null, BP = null, algoTotal = null) {
  const ids = Object.keys(L.amounts);
  if (!L.at || !ids.length) return null;
  // What the burned liquidity tokens hold of each token, counted with the token (as AsaStats does): { id: raw }.
  const inPools = {};
  const poolCount = {};
  const lpById = new Map((BP?.lps ?? []).map((x) => [x.id, x]));
  for (const x of lpById.values()) {
    for (const [a, raw] of x.sides) if (a !== 0 && raw > 0) { inPools[a] = (inPools[a] ?? 0) + raw; poolCount[a] = (poolCount[a] ?? 0) + 1; }
  }
  const row = (id, rawHeld) => {
    const [name, unit, decimals, total = 0] = L.assets[id] ?? ['', '', 0, 0];
    const held = rawHeld / 10 ** decimals;
    const pools = (inPools[id] ?? 0) / 10 ** decimals;
    const amount = held + pools;
    const [usd, depthUsd] = P?.algoUsd ? P.prices?.[id] ?? [] : [];
    const price = usd ? usd / P.algoUsd : null;
    // Spot price times amount would be absurd for a token with a little liquidity and a lot burned. What the amount
    // could fetch is what the pool can pay: selling A tokens into a pool with R tokens and Q of ALGO yields Q*A/(R+A).
    const depth = price != null && depthUsd > 0 ? depthUsd / P.algoUsd : null; // ALGO on one side of the pool
    const reserve = depth != null ? depth / price : null; // the token on the other
    const value = depth != null ? (depth * amount) / (reserve + amount) : null;
    return [Number(id), name, unit, decimals, amount, L.assets[id] ? 1 : 0, price, value, depth, pools > 0 ? { held, pools, count: poolCount[id] } : undefined, total > 0 ? total / 10 ** decimals : null];
  };
  const rows = ids.map((id) => row(id, L.amounts[id]));
  // Tokens that are only held inside burned liquidity tokens still get a row.
  for (const id of Object.keys(inPools)) if (!(id in L.amounts) && L.assets[id]) rows.push(row(id, 0));
  // ALGO itself: the address's balance plus the ALGO inside the burned liquidity tokens (Tinyman and Pact). The
  // liquidity tokens' own rows show the ALGO inside them but aren't added to the total again.
  if (BP) {
    for (const r of rows) {
      const lp = lpById.get(r[0]);
      if (lp) { r[6] = null; r[7] = lp.algo > 0 ? lp.algo : null; r[8] = null; r[9] = 'pool'; }
    }
    const total = BP.balanceAlgo + BP.inPools;
    rows.push([0, 'Algorand', 'ALGO', 6, total, 1, 1, total, null, { held: BP.balanceAlgo, pools: BP.inPools, count: BP.lps.filter((x) => x.algo > 0).length }, algoTotal > 0 ? algoTotal : null]);
  }
  // A liquidity token has no row of its own: what is inside it is already counted with each token it holds (the "inside N burned liquidity tokens" line).
  const liquidityTokens = rows.filter((r) => r[9] === 'pool').length;
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i][9] === 'pool') rows.splice(i, 1);
  // Most valuable first, the ones with no price after them by amount.
  rows.sort((a, b) => (b[7] ?? -1) - (a[7] ?? -1) || b[4] - a[4] || a[0] - b[0]);
  return { asOf: L.at, liquidityTokens, count: rows.length, named: rows.filter((r) => r[5]).length, priced: rows.filter((r) => r[7] != null && r[9] !== 'pool').length, valueAlgo: rows.reduce((t, r) => t + (r[9] === 'pool' ? 0 : r[7] ?? 0), 0), pricesAt: P?.at || null, columns: ['id', 'name', 'unit', 'decimals', 'amount', 'named', 'priceAlgo', 'valueAlgo', 'poolAlgo', 'note'], rows };
}
