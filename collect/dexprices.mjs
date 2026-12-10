// Token prices from two public DEX APIs, so neither is leaned on hard and either can cover for the other:
// Pact (api.pact.fi) gives each pool's assets a USD price; Tinyman's analytics API gives each pool's reserves and
// their USD value. A token's price is the one from its deepest pool across both. Each list is read at most every
// 12 hours, 500 pools a request and a second apart (about 9 requests for Pact and 15 for Tinyman).
import { spent, getJSON, sleep } from './lib.mjs';

const PACT = 'https://api.pact.fi/api/pools';
const TINYMAN = 'https://mainnet.analytics.tinyman.org/api/v1/pools/';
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

// Tinyman pools in, prices out: an asset's USD price is its side's reserves in USD over its reserves in whole units.
export function tinymanPrices(pools) {
  const best = new Map();
  for (const p of pools) {
    for (const n of [1, 2]) {
      const a = p[`asset_${n}`];
      const reserves = Number(p[`current_asset_${n}_reserves`]);
      const usd = Number(p[`current_asset_${n}_reserves_in_usd`]);
      if (!a || a.is_liquidity_token || !(reserves > 0) || !(usd > 0)) continue;
      keepDeepest(best, String(a.id), usd / (reserves / 10 ** (a.decimals ?? 0)), Number(p.liquidity_in_usd));
    }
  }
  return Object.fromEntries(best);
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
  const out = {};
  const sources = [
    ['pact', async () => pactPrices(await readAll(PACT, '', (j) => j.results ?? [], (j) => j.count ?? 0, reserveMs))],
    ['tinyman', async () => tinymanPrices(await readAll(TINYMAN, '', (j) => j.results ?? [], (j) => j.count ?? 0, reserveMs))],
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

// One price per asset from the deeper pool of the two sources: { algoUsd, prices: { id: [usd, tvl] } }.
export function mergedPrices(D) {
  const best = new Map();
  for (const src of [D.pact?.prices ?? {}, D.tinyman?.prices ?? {}]) {
    for (const [id, [price, tvl]] of Object.entries(src)) {
      const have = best.get(id);
      if (!have || tvl > have[1]) best.set(id, [price, tvl]);
    }
  }
  const algoUsd = best.get('0')?.[0] ?? null;
  best.delete('0');
  return { algoUsd, prices: Object.fromEntries(best), at: D.at };
}
