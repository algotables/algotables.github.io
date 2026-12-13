// DeFi on Algorand, from DefiLlama's public API: total value locked, the protocols behind it and dollar stablecoins,
// with a year of daily history. Read at most every six hours. Each part is read on its own, so one that fails doesn't
// hide the others.
import { readFileSync } from 'node:fs';
import { ALGOD, getJSON } from './lib.mjs';

const EVERY = 6 * 3600;
const DAY = 86400;

// Protocols DefiLlama has wrong numbers for, left out of the table (registry/defi-hidden.json).
const HIDDEN = new Set(JSON.parse(readFileSync(new URL('../registry/defi-hidden.json', import.meta.url), 'utf8')).hidden.map((x) => x.name.toLowerCase()));
// Haystack's staking escrow, read from the chain: DefiLlama files HAY staking away from the chain's TVL. The escrow holds what
// DefiLlama reports for it (21,407,441 HAY against 21,406,126 on 13 Dec 2026), and Tinyman prices HAY.
export const HAY_ID = 3160000000;
export const HAY_ESCROW = 'OLSICPA5V6IPWORUVWQKCJTSFKLP7P5JORZBICKU6CH7W7EVMDALLWD7SQ';
export const emptyDefi = () => ({ at: null, tvl: null, stable: null, protocols: null });

// [{ date, value }] in time order, one per day, at most the last `keep` days.
function daily(points, keep = 400) {
  const byDay = new Map();
  for (const p of points) if (Number.isFinite(p.date) && Number.isFinite(p.value) && p.value > 0) byDay.set(Math.floor(p.date / DAY), p.value);
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).slice(-keep).map(([d, value]) => ({ day: new Date(d * DAY * 1000).toISOString().slice(0, 10), value: Math.round(value) }));
}

export async function refreshDefi(D, nowSec) {
  if (D.at && D.hay !== undefined && nowSec - D.at < EVERY) return 'fresh';
  const got = [];
  try {
    const j = await getJSON('https://api.llama.fi/v2/historicalChainTvl/Algorand');
    const s = daily((Array.isArray(j) ? j : []).map((x) => ({ date: Number(x.date), value: Number(x.tvl) })));
    if (s.length >= 30) { D.tvl = s; got.push('TVL'); }
  } catch (e) { got.push(`TVL failed: ${e.message}`); }
  try {
    const j = await getJSON('https://stablecoins.llama.fi/stablecoincharts/Algorand');
    const s = daily((Array.isArray(j) ? j : []).map((x) => ({ date: Number(x.date), value: Number(x.totalCirculatingUSD?.peggedUSD) })));
    if (s.length >= 30) { D.stable = s; got.push('stablecoins'); }
  } catch (e) { got.push(`stablecoins failed: ${e.message}`); }
  try {
    const j = await getJSON('https://api.llama.fi/protocols');
    const rows = (Array.isArray(j) ? j : [])
      .filter((p) => Array.isArray(p.chains) && p.chains.includes('Algorand') && Number(p.chainTvls?.Algorand) > 0 && p.category !== 'CEX')
      .map((p) => ({ name: String(p.name), slug: String(p.slug), url: /^https:\/\//.test(p.url ?? '') ? String(p.url) : null, category: p.category ? String(p.category) : null, tvl: Math.round(Number(p.chainTvls.Algorand)) }))
      .sort((a, b) => b.tvl - a.tvl);
    if (rows.length) { D.protocols = rows.slice(0, 25); D.protocolCount = rows.length; got.push(`${rows.length} protocols`); }
  } catch (e) { got.push(`protocols failed: ${e.message}`); }
  try {
    const held = await getJSON(`${ALGOD}/v2/accounts/${HAY_ESCROW}/assets/${HAY_ID}`);
    const prices = await getJSON('https://mainnet.analytics.tinyman.org/api/v1/current-asset-prices/');
    const staked = Number(held?.['asset-holding']?.amount) / 1e6;
    const price = Number(prices?.[HAY_ID]?.price);
    if (staked > 0 && price > 0) { D.hay = { staked, price }; got.push('Haystack staking'); } else D.hay = null;
  } catch (e) { D.hay = null; got.push(`Haystack failed: ${e.message}`); }
  if (!got.some((g) => !g.includes('failed'))) throw new Error(got.join('; ') || 'nothing read');
  D.at = nowSec;
  return got.join('; ');
}

// The value `days` before the last reading (null when the history doesn't reach back that far).
function back(series, days) {
  if (!series?.length) return null;
  const last = series[series.length - 1];
  const target = new Date(Date.parse(last.day) - days * DAY * 1000).toISOString().slice(0, 10);
  const hit = [...series].reverse().find((p) => p.day <= target);
  return hit && hit.day >= new Date(Date.parse(target) - 5 * DAY * 1000).toISOString().slice(0, 10) ? hit.value : null;
}

// Growth is only ever reported when it is growth: a fall is left out, and the chart shows the whole history.
const grew = (series, days) => {
  const was = back(series, days);
  const now = series?.[series.length - 1]?.value;
  return was > 0 && now > was ? now / was - 1 : null;
};

export function buildDefi(D, markets) {
  if (!D?.at || (!D.tvl && !D.stable && !D.protocols)) return null;
  const tvlNow = D.tvl?.[D.tvl.length - 1]?.value ?? null;
  const stableNow = D.stable?.[D.stable.length - 1]?.value ?? null;
  const algo = markets?.coins?.find((c) => c.id === 'algorand') ?? null;
  return {
    asOf: D.at,
    source: 'https://defillama.com/chain/algorand',
    tvl: tvlNow, tvlGrowth: { d30: grew(D.tvl, 30), d365: grew(D.tvl, 365) },
    stable: stableNow, stableGrowth: { d30: grew(D.stable, 30), d365: grew(D.stable, 365) },
    protocolCount: (D.protocolCount ? D.protocolCount - (D.protocols ?? []).filter((x) => x.category === 'CEX' || HIDDEN.has(x.name.toLowerCase())).length : 0) + (D.hay ? 1 : 0),
    protocols: [...(D.protocols ?? []).filter((x) => x.category !== 'CEX' && !HIDDEN.has(x.name.toLowerCase())), ...(D.hay ? [{ name: 'Haystack', slug: 'haystack-app', url: 'https://hay.app', category: 'Trading App', tvl: Math.round(D.hay.staked * D.hay.price) }] : [])].sort((a, b) => b.tvl - a.tvl),
    tvlSeries: D.tvl ?? [], stableSeries: D.stable ?? [],
    algo: algo ? { cap: algo.cap ?? null, rank: algo.rank ?? null, price: algo.price ?? null } : null,
  };
}
