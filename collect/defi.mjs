// DeFi on Algorand, counted from the protocols themselves rather than an aggregator: each row is read from the chain
// (Nodely) or the protocol's own API, and the headline is the sum of the rows. Réti, xALGO and Folks Finance come from
// this site's own chain tables (passed to buildDefi); Haystack, Myth Finance and Pact are read here, at most every six hours.
// Each part is read on its own, so one that fails doesn't hide the others.
import { readFileSync } from 'node:fs';
import { ALGOD, IDX, getJSON, sleep, spent } from './lib.mjs';
import { TARDLY_POOL } from './staking.mjs';

const EVERY = 6 * 3600;
const MYTH = JSON.parse(readFileSync(new URL('../registry/dualstake.json', import.meta.url), 'utf8')).escrows;

// Haystack's staking escrow: the HAY it holds, at Tinyman's HAY price.
export const HAY_ID = 3160000000;
export const HAY_ESCROW = 'OLSICPA5V6IPWORUVWQKCJTSFKLP7P5JORZBICKU6CH7W7EVMDALLWD7SQ';
const PACT = 'https://api.pact.fi/api/pools';
const TINYMAN_PRICES = 'https://mainnet.analytics.tinyman.org/api/v1/current-asset-prices/';
const TINYMAN_APP = 1002541853; // Tinyman v2's validator app: every pool account is opted in to it
export const emptyDefi = () => ({ at: null, hay: undefined, myth: undefined, pact: undefined, tardly: undefined, tiny: undefined, dec: {}, history: [] });

// Tinyman: every v2 pool is an account opted in to the validator app, holding its two assets and (nearly all of) its
// pool token, so a holding above 9e18 marks a pool. A pool is worth its two sides at Tinyman's own prices; when only
// one side has a price it is counted twice (a pool holds both sides in equal value). Read once a day: it is about
// 15 MB of accounts. Returns null when it can't be read in full.
export async function tinymanTotal(D, prices, reserveMs) {
  const P = (id) => Number(prices?.[String(id)]?.price) || 0;
  const BIG = 9_000_000_000_000_000_000n;
  const pools = [];
  let next = '';
  for (let page = 0; page < 60; page++) {
    if (spent(reserveMs)) throw new Error("this run's Nodely allowance was used");
    const j = await getJSON(`${IDX}/v2/accounts?application-id=${TINYMAN_APP}&exclude=apps-local-state,created-assets,created-apps&limit=1000${next}`);
    for (const a of j.accounts ?? []) {
      const held = a.assets ?? [];
      if (held.some((x) => BigInt(x.amount) > BIG)) pools.push({ algo: Number(a.amount), held: held.filter((x) => BigInt(x.amount) <= BIG) });
    }
    if (!j['next-token']) { next = null; break; }
    next = `&next=${j['next-token']}`;
  }
  if (next !== null || pools.length < 1000) throw new Error('incomplete');
  D.dec ??= {};
  for (const p of pools) for (const x of p.held) {
    const id = x['asset-id'];
    if (P(id) && D.dec[id] === undefined) D.dec[id] = Number((await getJSON(`${ALGOD}/v2/assets/${id}`)).params.decimals);
  }
  let usd = 0;
  for (const p of pools) {
    const sides = p.held.map((x) => (P(x['asset-id']) && D.dec[x['asset-id']] !== undefined ? (Number(x.amount) / 10 ** D.dec[x['asset-id']]) * P(x['asset-id']) : null));
    const priced = sides.filter((v) => v != null);
    if (p.held.length === 1) usd += priced.length ? priced[0] * 2 : Math.max(p.algo / 1e6 - 1, 0) * P(0) * 2; // an ALGO pair
    else if (priced.length) usd += priced.length === 2 ? priced[0] + priced[1] : priced[0] * 2;
  }
  return { usd, pools: pools.length };
}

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

export async function refreshDefi(D, nowSec, reserveMs = 60_000) {
  const smallDue = !(D.at && D.hay && D.myth && D.pact && D.tardly && nowSec - D.at < EVERY);
  const tinyDue = !(D.tiny?.at && nowSec - D.tiny.at < 24 * 3600);
  if (!smallDue && !tinyDue) return 'fresh';
  const got = [];
  if (tinyDue) {
    try {
      const prices = await getJSON(TINYMAN_PRICES);
      D.tiny = { ...(await tinymanTotal(D, prices, reserveMs)), at: nowSec };
      got.push('Tinyman');
    } catch (e) { got.push(`Tinyman failed: ${e.message}`); }
  }
  if (!smallDue) return got.join('; ');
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
  try {
    const algo = Number((await getJSON(`${ALGOD}/v2/accounts/${TARDLY_POOL}?exclude=all`)).amount) / 1e6;
    if (algo > 0) { D.tardly = { algo }; got.push('Tardly'); } else D.tardly = null;
  } catch (e) { D.tardly = null; got.push(`Tardly failed: ${e.message}`); }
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
    { name: 'Tinyman', url: 'https://tinyman.org', category: 'Dexs', tvl: D.tiny?.usd },
    { name: 'Pact', url: 'https://pact.fi', category: 'Dexs', tvl: D.pact?.usd },
    { name: 'Haystack', url: 'https://hay.app', category: 'Staking', tvl: D.hay ? D.hay.staked * D.hay.price : null },
    { name: 'Myth Finance dualSTAKE', url: 'https://myth.finance', category: 'Liquid Staking', tvl: D.myth && algoUsd ? D.myth.algo * algoUsd : null },
    // Tardly's deposits sit in one Réti pool, so they are already inside Réti's figure: shown, not added again.
    { name: 'Tardly', url: 'https://algotard.io', category: 'No-loss lottery (inside Réti)', tvl: D.tardly && algoUsd ? D.tardly.algo * algoUsd : null, inside: 'Réti Pooling' },
  ].filter((x) => x.tvl > 0).map((x) => ({ ...x, tvl: Math.round(x.tvl) })).sort((a, b) => b.tvl - a.tvl);
  if (!rows.length) return null;
  const tvl = rows.filter((x) => !x.inside).reduce((s, x) => s + x.tvl, 0);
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
    protocolCount: rows.filter((x) => !x.inside).length,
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
