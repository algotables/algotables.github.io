// Token prices from two public DEX APIs, so neither is leaned on hard and either can cover for the other:
// Tinyman's analytics API gives a USD price for each asset it prices, in one request; Pact (api.pact.fi) gives each
// pool's assets a USD price, read 500 pools a request (about 9 requests) a second apart. Each is read at most every
// 12 hours. A token takes Tinyman's price when it has one, and otherwise the price from its deepest Pact pool.
import { spent, getJSON, sleep } from './lib.mjs';

const PACT = 'https://api.pact.fi/api/pools';
const TINYMAN = 'https://mainnet.analytics.tinyman.org/api/v1/current-asset-prices/';
const PAGE = 500;
const FRESH_SEC = 12 * 3600;
export const MIN_TVL_USD = 10; // a pool with less than this in it doesn't set a price

export const emptyDexPrices = () => ({ at: 0, pact: { at: 0, prices: {} }, tinyman: { at: 0, prices: {}, liq: {} } });
const LIQ_PER_RUN = 25; // Tinyman asset depths read per run, a second apart
const LIQ_FRESH_SEC = 24 * 3600;
const TINYMAN_ASSET = 'https://mainnet.analytics.tinyman.org/api/v1/assets/';

// The price comes from the deepest pool; the depth is every qualifying pool's added up, since a seller could draw on
// all of them: best.get(id) = [price, depth, deepestPool].
const keepDeepest = (best, id, price, depth, tvl) => {
  if (!(price > 0) || !(tvl >= MIN_TVL_USD)) return;
  const have = best.get(id);
  if (!have) best.set(id, [price, depth, depth]);
  else {
    have[1] += depth;
    if (depth > have[2]) { have[0] = price; have[2] = depth; }
  }
};

// Pact pools in, prices out: { assetId: [usdPrice, depthUsd] } (asset 0 is ALGO). Depth is what one side of the
// deepest pool holds in USD, half its TVL, and is what a seller could draw on.
export function pactPrices(pools) {
  const best = new Map();
  for (const p of pools) {
    for (const a of [p.primary_asset, p.secondary_asset]) if (a && !a.is_liquidity_token) keepDeepest(best, String(a.id), Number(a.price), Number(p.tvl_usd) / 2, Number(p.tvl_usd));
  }
  return Object.fromEntries([...best].map(([id, [price, depth]]) => [id, [price, depth]]));
}

// The burned Pact liquidity tokens' pools: { lpId: [issued, tvlUsd, idA, priceA, decA, idB, priceB, decB] }, for the
// liquidity tokens in `want` (ids as strings). Pact's `balance` is the liquidity tokens issued, in whole units.
export function pactLpShares(pools, want) {
  const out = {};
  for (const p of pools) {
    const lp = p.pool_asset;
    if (!lp || !want?.has(String(lp.id)) || !(Number(p.tvl_usd) > 0) || !(Number(p.balance) > 0)) continue;
    const [a, b] = [p.primary_asset, p.secondary_asset];
    out[String(lp.id)] = [Math.round(Number(p.balance) * 10 ** (lp.decimals ?? 6)), Number(p.tvl_usd), a.id, Number(a.price), a.decimals ?? 0, b.id, Number(b.price), b.decimals ?? 0];
  }
  return out;
}

// Tinyman's price list in ({ assetId: { price } }), prices out as { assetId: [usdPrice, null] }: its list has no
// depth, which is read per asset by readDepths and joined in by mergedPrices.
export function tinymanPrices(list) {
  const out = {};
  for (const [id, v] of Object.entries(list ?? {})) if (Number(v?.price) > 0) out[id] = [Number(v.price), null];
  return out;
}

// What Tinyman holds of each priced asset, in USD: the stalest few each run, so no run asks for many.
async function readDepths(T, nowSec, reserveMs) {
  T.liq ??= {};
  const ids = Object.keys(T.prices).filter((id) => id !== '0').sort((a, b) => (T.liq[a]?.[1] ?? 0) - (T.liq[b]?.[1] ?? 0));
  let read = 0;
  for (const id of ids) {
    if (read >= LIQ_PER_RUN || spent(reserveMs) || nowSec - (T.liq[id]?.[1] ?? 0) < LIQ_FRESH_SEC) break;
    if (read++) await sleep(1000);
    try {
      const j = await getJSON(`${TINYMAN_ASSET}${id}/`, { allow: [404] });
      T.liq[id] = [Number(j?.liquidity_in_usd) || 0, nowSec];
    } catch { /* try again next run */ }
  }
  return read;
}

async function readAll(url, firstQuery, results, count, reserveMs) {
  const rows = [];
  for (let offset = 0; offset < 30_000; offset += PAGE) {
    if (spent(reserveMs)) throw new Error('out of time');
    const j = await getJSON(`${url}?${firstQuery}limit=${PAGE}&offset=${offset}`);
    const page = results(j);
    rows.push(...page);
    if (!page.length || rows.length >= count(j)) break;
    await sleep(1000);
  }
  return rows;
}

// Each source is read on its own: if one is down or slow, its older prices stay and the other still updates.
export async function refreshDexPrices(D, nowSec, reserveMs, want = null) {
  if (D.v !== 4) {
    if ((D.v ?? 0) < 2) D.tinyman = { at: 0, prices: {} }; // Tinyman's list changed shape: read it again straight away
    D.pact.at = 0; // and Pact's list now also yields the burned liquidity tokens' pools
    D.v = 4;
  }
  const out = {};
  const sources = [
    ['pact', async () => {
      const pools = await readAll(PACT, '', (j) => j.results ?? [], (j) => j.count ?? 0, reserveMs);
      return { prices: pactPrices(pools), lps: pactLpShares(pools, want) };
    }],
    ['tinyman', async () => tinymanPrices(await getJSON(TINYMAN))],
  ];
  for (const [name, read] of sources) {
    if (nowSec - D[name].at < FRESH_SEC) { out[name] = 'fresh'; continue; }
    try {
      const got = await read();
      const prices = got.prices ?? got;
      if (Object.keys(prices).length < 20) throw new Error(`${Object.keys(prices).length} prices`);
      D[name] = { at: nowSec, prices, ...(got.lps ? { lps: got.lps } : {}) };
      out[name] = Object.keys(prices).length;
    } catch (error) {
      out[name] = `failed: ${error.message}`; // keep the older prices
    }
  }
  D.at = Math.max(D.pact.at, D.tinyman.at);
  try { out.depths = await readDepths(D.tinyman, nowSec, reserveMs); } catch { out.depths = 'failed'; }
  return out;
}

// One price per asset: Tinyman's when it has one (with the depth read for it), else Pact's:
// { algoUsd, prices: { id: [usd, depthUsd] } }. A Tinyman price whose depth isn't read yet is left out.
export function mergedPrices(D) {
  const prices = { ...(D.pact?.prices ?? {}) };
  for (const [id, [price]] of Object.entries(D.tinyman?.prices ?? {})) {
    const depth = D.tinyman.liq?.[id]?.[0];
    if (id === '0') prices[id] = [price, null];
    else if (depth != null) prices[id] = [price, depth + (D.pact?.prices?.[id]?.[1] ?? 0)]; // both exchanges' pools
  }
  const algoUsd = prices['0']?.[0] ?? null;
  delete prices['0'];
  return { algoUsd, prices, at: D.at };
}
