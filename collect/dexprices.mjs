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

export const emptyDexPrices = () => ({ at: 0, pact: { at: 0, prices: {} }, tinyman: { at: 0, prices: {} } });

const keepDeepest = (best, id, price, tvl) => {
  if (!(price > 0) || !(tvl >= MIN_TVL_USD)) return;
  const have = best.get(id);
  if (!have || tvl > have[1]) best.set(id, [price, tvl]);
};

// Pact pools in, prices out: { assetId: [usdPrice, poolTvlUsd] } (asset 0 is ALGO).
export function pactPrices(pools) {
  const best = new Map();
  for (const p of pools) {
    for (const a of [p.primary_asset, p.secondary_asset]) if (a && !a.is_liquidity_token) keepDeepest(best, String(a.id), Number(a.price), Number(p.tvl_usd));
  }
  return Object.fromEntries(best);
}

// Tinyman's price list in ({ assetId: { price } }), prices out in the same shape as Pact's: { assetId: [usdPrice, null] }.
export function tinymanPrices(list) {
  const out = {};
  for (const [id, v] of Object.entries(list ?? {})) if (Number(v?.price) > 0) out[id] = [Number(v.price), null];
  return out;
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
export async function refreshDexPrices(D, nowSec, reserveMs) {
  if (D.v !== 2) {
    D.v = 2; // Tinyman's list changed shape: read it again straight away
    D.tinyman = { at: 0, prices: {} };
  }
  const out = {};
  const sources = [
    ['pact', async () => pactPrices(await readAll(PACT, '', (j) => j.results ?? [], (j) => j.count ?? 0, reserveMs))],
    ['tinyman', async () => tinymanPrices(await getJSON(TINYMAN))],
  ];
  for (const [name, read] of sources) {
    if (nowSec - D[name].at < FRESH_SEC) { out[name] = 'fresh'; continue; }
    try {
      const prices = await read();
      if (Object.keys(prices).length < 20) throw new Error(`${Object.keys(prices).length} prices`);
      D[name] = { at: nowSec, prices };
      out[name] = Object.keys(prices).length;
    } catch (error) {
      out[name] = `failed: ${error.message}`; // keep the older prices
    }
  }
  D.at = Math.max(D.pact.at, D.tinyman.at);
  return out;
}

// One price per asset: Tinyman's when it has one, else Pact's: { algoUsd, prices: { id: [usd, poolTvlUsd or null] } }.
export function mergedPrices(D) {
  const prices = { ...(D.pact?.prices ?? {}), ...(D.tinyman?.prices ?? {}) };
  const algoUsd = prices['0']?.[0] ?? null;
  delete prices['0'];
  return { algoUsd, prices, at: D.at };
}
