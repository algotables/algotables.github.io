// DeFi on Algorand, counted from the protocols themselves rather than an aggregator: each row is read from the chain
// (Nodely) or the protocol's own API, and the headline is the sum of the rows. Réti, xALGO and Folks Finance come from
// this site's own chain tables (passed to buildDefi); Haystack, Myth Finance and Pact are read here, at most every six hours.
// Each part is read on its own, so one that fails doesn't hide the others.
import { readFileSync } from 'node:fs';
import { ALGOD, getJSON, sleep } from './lib.mjs';

const EVERY = 6 * 3600;
const MYTH = JSON.parse(readFileSync(new URL('../registry/dualstake.json', import.meta.url), 'utf8')).escrows;

// Haystack's staking escrow: the HAY it holds, at Tinyman's HAY price.
export const HAY_ID = 3160000000;
export const HAY_ESCROW = 'OLSICPA5V6IPWORUVWQKCJTSFKLP7P5JORZBICKU6CH7W7EVMDALLWD7SQ';
const PACT = 'https://api.pact.fi/api/pools';
export const emptyDefi = () => ({ at: null, hay: undefined, myth: undefined, pact: undefined, history: [] });

// Pact's pools, a page at a time (each pool carries its own dollar value).
async function pactTotal() {
  let total = 0, seen = 0, count = Infinity;
  for (let offset = 0; offset < 30_000 && seen < count; offset += 500) {
    const j = await getJSON(`${PACT}?limit=500&offset=${offset}`);
    const page = j.results ?? [];
    if (!page.length) break;
    for (const p of page) if (!p.is_deprecated && Number(p.tvl_usd) > 0) total += Number(p.tvl_usd);
    seen += page.length;
    count = Number(j.count) || seen;
    if (seen < count) await sleep(1000);
  }
  if (!(total > 0) || seen < count) throw new Error('incomplete');
  return total;
}

export async function refreshDefi(D, nowSec) {
  if (D.at && D.hay !== undefined && D.myth !== undefined && D.pact !== undefined && nowSec - D.at < EVERY) return 'fresh';
  const got = [];
  try {
    const held = await getJSON(`${ALGOD}/v2/accounts/${HAY_ESCROW}/assets/${HAY_ID}`);
    const prices = await getJSON('https://mainnet.analytics.tinyman.org/api/v1/current-asset-prices/');
    const staked = Number(held?.['asset-holding']?.amount) / 1e6;
    const price = Number(prices?.[HAY_ID]?.price);
    if (staked > 0 && price > 0) { D.hay = { staked, price }; got.push('Haystack'); } else D.hay = null;
  } catch (e) { D.hay = null; got.push(`Haystack failed: ${e.message}`); }
  try {
    let algo = 0;
    for (const x of MYTH) algo += Number((await getJSON(`${ALGOD}/v2/accounts/${x.address}?exclude=all`)).amount) / 1e6;
    if (algo > 0) { D.myth = { algo }; got.push('Myth Finance'); } else D.myth = null;
  } catch (e) { D.myth = null; got.push(`Myth failed: ${e.message}`); }
  try { D.pact = { usd: await pactTotal() }; got.push('Pact'); } catch (e) { D.pact = null; got.push(`Pact failed: ${e.message}`); }
  if (!got.some((g) => !g.includes('failed'))) throw new Error(got.join('; ') || 'nothing read');
  D.at = nowSec;
  return got.join('; ');
}

// The rows and the headline. `own` is dollars from this site's tables: { reti, xalgo, folks, usdc, algoUsd }.
export function buildDefi(D, markets, own = {}) {
  if (!D?.at) return null;
  const algo = markets?.coins?.find((c) => c.id === 'algorand') ?? null;
  const algoUsd = own.algoUsd ?? algo?.price ?? null;
  const rows = [
    { name: 'Réti Pooling', url: 'https://reti.nodely.io', category: 'Staking Pools', tvl: own.reti },
    { name: 'xALGO Liquid Staking', url: 'https://folks.finance/xalgo', category: 'Liquid Staking', tvl: own.xalgo },
    { name: 'Folks Finance Lending', url: 'https://folks.finance', category: 'Lending', tvl: own.folks },
    { name: 'Pact', url: 'https://pact.fi', category: 'Dexs', tvl: D.pact?.usd },
    { name: 'Haystack', url: 'https://hay.app', category: 'Staking', tvl: D.hay ? D.hay.staked * D.hay.price : null },
    { name: 'Myth Finance dualSTAKE', url: 'https://myth.finance', category: 'Liquid Staking', tvl: D.myth && algoUsd ? D.myth.algo * algoUsd : null },
  ].filter((x) => x.tvl > 0).map((x) => ({ ...x, tvl: Math.round(x.tvl) })).sort((a, b) => b.tvl - a.tvl);
  if (!rows.length) return null;
  const tvl = rows.reduce((s, x) => s + x.tvl, 0);
  const history = [...(D.history ?? [])];
  const growth = (days) => {
    const last = history.at(-1);
    if (!last) return null;
    const target = new Date(Date.parse(last.day) - days * 86400000).toISOString().slice(0, 10);
    const was = [...history].reverse().find((p) => p.day <= target)?.value;
    return was > 0 && last.value > was ? last.value / was - 1 : null;
  };
  return {
    asOf: D.at,
    tvl, tvlGrowth: { d30: growth(30), d365: growth(365) },
    stable: own.usdc ?? null,
    protocolCount: rows.length,
    protocols: rows,
    tvlSeries: history,
    algo: algo ? { cap: algo.cap ?? null, rank: algo.rank ?? null, price: algo.price ?? null } : null,
  };
}

// One reading of the headline a day, kept so the chart can grow.
export function recordDefiDay(D, defi, today) {
  if (!defi?.tvl) return;
  D.history ??= [];
  const last = D.history.at(-1);
  if (last?.day === today) last.value = defi.tvl; else D.history.push({ day: today, value: defi.tvl });
  D.history = D.history.slice(-800);
}
