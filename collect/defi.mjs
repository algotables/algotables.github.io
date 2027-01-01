// DeFi on Algorand, counted from the protocols themselves rather than an aggregator: each row is read from the chain
// (Nodely) or the protocol's own API, and the headline is the sum of the rows. Réti, xALGO and Folks Finance come from
// this site's own chain tables (passed to buildDefi); Haystack, Myth Finance and Pact are read here, at most every six hours.
// Each part is read on its own, so one that fails doesn't hide the others.
import { ALGOD, IDX, SITE, budget, getJSON, sleep, spent } from './lib.mjs';
import { alphaKey } from './alpha.mjs';
import { TARDLY_POOL } from './staking.mjs';
import { appAddress } from './apps.mjs';

const EVERY = 6 * 3600;
// Myth Finance dualSTAKE: every token is its own contract, made by Myth's deployer account (recognised by its fee settings),
// and the ALGO it holds sits in the contract's own account.
const MYTH_DEPLOYER = 'MYTHMYTHKXT2K5ZVHNTFMNXVKN6QFM4RBUFLHAKNTHQLW3R66CMBALOO7M';

// Haystack's staking escrow: the HAY it holds, at Tinyman's HAY price.
export const HAY_ID = 3160000000;
export const HAY_ESCROW = 'OLSICPA5V6IPWORUVWQKCJTSFKLP7P5JORZBICKU6CH7W7EVMDALLWD7SQ';
const PACT = 'https://api.pact.fi/api/pools';
const TINYMAN_PRICES = 'https://mainnet.analytics.tinyman.org/api/v1/current-asset-prices/';
const TINYMAN_APP = 1002541853; // Tinyman v2's validator app: every pool account is opted in to it
// Alpha Arcade: each prediction market is an app made by one creator account, and the USDC backing its YES/NO tokens is
// held in the app's own account. The list of markets is read once from the indexer (about 300 MB, so a few runs; after that
// only apps newer than the cursor), keeping the markets that are open or ended in the last 30 days; their USDC balances
// are then read once a day.
export const ALPHA_CREATOR = '5P5Y6HTWUNG2E3VXBQDZN3ENZD3JPAIR5PKT3LOYJAPAUKOLFD6KANYTRY';
const USDC_ID = 31566704;
// Alpha Arcade staking: found from the staking page's own reads. One account holds the staked ALPHA and receives the USDC trading fees;
// the page states that 70% of fees go to ALPHA stakers. Value = ALPHA held x Tinyman's ALPHA price; yearly rate = 70% of 7 days of USDC in, scaled.
export const ALPHA_STAKE = 'X7YSJCJBNHXR3WHOCZ7JLAOIUICU343QR23FC5BSGNXTB5ESXYQBRHN5SA';
export const ALPHA_ID = 2726252423;
export const STAKER_SHARE = 0.7;
// HAY and ALPHA are priced by Tinyman; when its price feed can't be read, the site's last Pact price stands in, as long
// as it is recent and the pool behind it has some depth.
const BACKUP_MAX_AGE = 36 * 3600;
const BACKUP_MIN_USD = 1000;
export function backupPrice(dex, id, nowSec) {
  const [price, depth] = dex?.pact?.prices?.[String(id)] ?? [];
  return price > 0 && depth >= BACKUP_MIN_USD && nowSec - dex.pact.at <= BACKUP_MAX_AGE ? price : 0;
}
export async function tokenPrice(id, nowSec, dex) {
  let list = null, failed = null;
  try { list = await getJSON(TINYMAN_PRICES); } catch (e) { failed = e; }
  const price = Number(list?.[id]?.price) || backupPrice(dex, id, nowSec);
  if (!price && failed) throw failed;
  return price;
}

// The kept figures that are more than a day old, for the daily check.
export function defiStale(D, nowSec) {
  const parts = { 'Haystack Staking': D.hay?.at, 'Myth Finance': D.myth?.at, Tardly: D.tardly?.at, Pact: D.pact?.at, 'Pact farm rates': D.pact?.farmsAt, 'Alpha Arcade Staking': D.alphaStake?.at, 'Haystack staking fees': D.hayFees?.at, Tinyman: D.tiny?.at };
  return Object.entries(parts).filter(([, at]) => at && nowSec - at > 86400).map(([name, at]) => `${name}: last read ${Math.floor((nowSec - at) / 3600)} hours ago`);
}
export function tallyFeesIn(txns, address) {
  let usd = 0;
  const walk = (t) => {
    const x = t['asset-transfer-transaction'];
    if (x && x['asset-id'] === USDC_ID && x.receiver === address && x.amount > 0) usd += x.amount / 1e6;
    for (const i of t['inner-txns'] ?? []) walk(i);
  };
  for (const t of txns) walk(t);
  return usd;
}
// Haystack staking: the HAY escrow takes in USDC from one Haystack fee account and that is what stakers share; the yearly
// rate is 30 days of it scaled (fees arrive in lumps, so a week swings), over the staked HAY at Tinyman's price.
export async function hayFeesTotal(nowSec) {
  const after = new Date((nowSec - 30 * 86400) * 1000).toISOString();
  const txns = [];
  let next = '';
  for (let page = 0; page < 4; page++) {
    const j = await getJSON(`${IDX}/v2/accounts/${HAY_ESCROW}/transactions?asset-id=${USDC_ID}&after-time=${after}&limit=1000${next}`);
    txns.push(...(j?.transactions ?? []));
    if (!j?.['next-token']) { next = null; break; }
    next = `&next=${j['next-token']}`;
  }
  if (next !== null) throw new Error('incomplete');
  return { fees30: tallyFeesIn(txns, HAY_ESCROW), d: 30, at: nowSec };
}
export async function alphaStakeTotal(nowSec, dex) {
  const held = await getJSON(`${ALGOD}/v2/accounts/${ALPHA_STAKE}/assets/${ALPHA_ID}`, { allow: [404] });
  const alpha = Number(held?.['asset-holding']?.amount ?? 0) / 1e6;
  const price = await tokenPrice(ALPHA_ID, nowSec, dex);
  if (!(alpha > 0) || !(price > 0)) throw new Error('no stake or price');
  const after = new Date((nowSec - 30 * 86400) * 1000).toISOString();
  const txns = [];
  let next = '';
  for (let page = 0; page < 4; page++) {
    const j = await getJSON(`${IDX}/v2/accounts/${ALPHA_STAKE}/transactions?asset-id=${USDC_ID}&after-time=${after}&limit=1000${next}`);
    txns.push(...(j?.transactions ?? []));
    if (!j?.['next-token']) { next = null; break; }
    next = `&next=${j['next-token']}`;
  }
  if (next !== null) throw new Error('incomplete');
  const fees30 = tallyFeesIn(txns, ALPHA_STAKE);
  const usd = alpha * price;
  return { alpha, usd, fees30, d: 30, rate: (fees30 * STAKER_SHARE * 365) / 30 / usd, at: nowSec };
}


const KEEP_AFTER_END = 30 * 86400;

const stateBytes = (app, key) => { const x = (app.params?.['global-state'] ?? []).find((g) => Buffer.from(g.key, 'base64').toString() === key); return x?.value?.bytes ? Buffer.from(x.value.bytes, 'base64').toString('utf8') : ''; };
const stateUint = (app, key) => { const x = (app.params?.['global-state'] ?? []).find((g) => Buffer.from(g.key, 'base64').toString() === key); return x ? Number(x.value.uint) : 0; };

async function scanAlpha(D, nowSec, reserveMs) {
  const A = (D.alphaScan ??= { cursor: 0, markets: [], done: false });
  if (A.markets.some((m) => m[2] === undefined)) { A.cursor = 0; A.markets = []; A.done = false; } // titles weren't kept before: list again once
  for (let page = 0; page < 400; page++) {
    if (spent(reserveMs)) return;
    const j = await getJSON(`${IDX}/v2/accounts/${ALPHA_CREATOR}/created-applications?limit=300${A.cursor ? `&next=${A.cursor}` : ''}`);
    for (const app of j.applications ?? []) {
      A.cursor = Math.max(A.cursor, app.id);
      if (app.deleted || !stateUint(app, 'is_activated') || stateUint(app, 'collateral_asset_id') !== USDC_ID) continue;
      const end = stateUint(app, 'resolution_time');
      if (end > nowSec - KEEP_AFTER_END) A.markets.push([app.id, end, stateBytes(app, 'title')]);
    }
    if (!j['next-token']) { A.done = true; return; }
  }
}

// A multi-choice market is one contract per option, titled "Question : Option". The page lists the question once,
// with the money in all its options added up and the number of options.
export function groupMarkets(open) {
  const by = new Map();
  for (const m of open) {
    const k = m.title.lastIndexOf(' : ');
    const q = k > 0 ? m.title.slice(0, k).trim() : m.title.trim();
    const g = by.get(q) ?? { title: q, id: m.id, end: m.end, usd: 0, options: 0 };
    g.usd = Math.round((g.usd + m.usd) * 100) / 100;
    g.options += 1;
    g.end = Math.min(g.end, m.end);
    by.set(q, g);
  }
  return [...by.values()].filter((g) => g.usd >= 1).sort((a, b) => b.usd - a.usd).slice(0, 100);
}

// Each market is one Nodely account, so they are read a slice a run: never-read ones first, then the longest waiting.
// Open, just-ended and funded markets are read about once a day; ended ones holding nothing, once a week.
const ALPHA_SETTLED = 2 * 86400;
const ALPHA_AGAIN = 86400;
const ALPHA_EMPTY_AGAIN = 7 * 86400;
export const ALPHA_PER_RUN = 250;
export function alphaSplit(markets, nowSec, max = ALPHA_PER_RUN) {
  const waiting = markets.filter((m) => {
    if (m[4] === undefined) return true;
    const empty = m[1] <= nowSec - ALPHA_SETTLED && !m[3];
    return nowSec - m[4] >= (empty ? ALPHA_EMPTY_AGAIN : ALPHA_AGAIN);
  }).sort((a, b) => (a[4] ?? 0) - (b[4] ?? 0));
  const due = waiting.slice(0, max);
  const reading = new Set(due);
  return { due, kept: markets.filter((m) => !reading.has(m)) };
}

async function alphaTotal(D, nowSec, reserveMs) {
  await scanAlpha(D, nowSec, reserveMs);
  const A = D.alphaScan;
  if (!A?.done) throw new Error(`still listing markets (up to app ${A?.cursor ?? 0})`);
  A.markets = A.markets.filter(([, end]) => end > nowSec - KEEP_AFTER_END);
  let usd = 0, markets = 0;
  const open = [];
  const add = ([id, end, title], amt) => {
    if (amt > 0) { usd += amt / 1e6; markets++; if (end > nowSec && title) open.push({ id, end, title, usd: Math.round(amt / 1e4) / 100 }); }
  };
  const { due, kept } = alphaSplit(A.markets, nowSec);
  for (const m of kept) add(m, m[3]);
  const todo = [...due];
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (todo.length) {
      if (spent(reserveMs)) return; // what is left waits for the next run
      const m = todo.shift();
      const h = await getJSON(`${ALGOD}/v2/accounts/${appAddress(m[0])}/assets/${USDC_ID}`, { allow: [404] });
      m[3] = Number(h?.['asset-holding']?.amount) || 0; // kept for the days it is not read again
      m[4] = nowSec;
      add(m, m[3]);
    }
  }));
  if (A.markets.some((m) => m[4] === undefined)) throw new Error('incomplete'); // no total until every market has been read once
  return { usd, markets, open: groupMarkets(open), at: nowSec, read: due.length - todo.length, kept: kept.length };
}

// Tinyman publishes each pool's own rates (fees as a yearly rate, and the yearly rate of its staking programs, which is
// the farm), so the 40 biggest pools are read from Tinyman's analytics API, one small call each, once a day.
const TINY_POOLS = 200; // every pool worth $5K or more; 1 s apart, once a day
const TINY_API = 'https://mainnet.analytics.tinyman.org/api/v1/pools';
export async function tinyPoolRates(D, nowSec) {
  const pools = {};
  const top = [...(D.tiny?.list ?? [])].filter((x) => x[3] >= 5_000).sort((a, b) => b[3] - a[3]).slice(0, TINY_POOLS);
  for (const [addr] of top) {
    await sleep(500);
    const j = await getJSON(`${TINY_API}/${addr}/`, { allow: [404] });
    const fees = Number(j?.annual_percentage_rate);
    const farm = Number(j?.staking_total_annual_percentage_rate) || 0;
    const [n1, n2] = [j?.asset_1?.unit_name, j?.asset_2?.unit_name];
    if (j?.version === '2.0' && fees >= 0 && n1 && n2) pools[addr] = { name: `${n1}/${n2}`, fees, farm, usd: Number(j.liquidity_in_usd) || 0 };
  }
  if (!Object.keys(pools).length) throw new Error('no pools read');
  return { pools, at: nowSec, v: 3 };
}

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
      const lp = held.find((x) => BigInt(x.amount) > BIG);
      if (lp) pools.push({ addr: a.address, lp: lp['asset-id'], algo: Number(a.amount), held: held.filter((x) => BigInt(x.amount) <= BIG) });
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
  const each = [];
  const list = []; // every pool: [account, side, side, dollars], for the token pages
  for (const p of pools) {
    const before = usd;
    const sides = p.held.map((x) => (P(x['asset-id']) && D.dec[x['asset-id']] !== undefined ? (Number(x.amount) / 10 ** D.dec[x['asset-id']]) * P(x['asset-id']) : null));
    const priced = sides.filter((v) => v != null);
    if (p.held.length === 1) usd += priced.length ? priced[0] * 2 : Math.max(p.algo / 1e6 - 1, 0) * P(0) * 2; // an ALGO pair
    else if (priced.length) usd += priced.length === 2 ? priced[0] + priced[1] : priced[0] * 2;
    if (usd > before) each.push([p.lp, usd - before]);
    list.push([p.addr, p.held.length === 1 ? 0 : p.held[0]['asset-id'], p.held.length === 1 ? p.held[0]['asset-id'] : p.held[1]?.['asset-id'] ?? 0, Math.round(usd - before)]);
  }
  // the biggest pools by liquidity, named by their liquidity token (shown on the Tokens page)
  const top = [];
  for (const [lp, v] of each.sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    const name = (await getJSON(`${ALGOD}/v2/assets/${lp}`, { allow: [404] }))?.params?.name ?? null;
    top.push({ id: lp, name, usd: Math.round(v) });
  }
  return { usd, pools: pools.length, top, list };
}

// Pact's pools, a page at a time (each pool carries its own dollar value).
async function pactTotal() {
  let total = 0, seen = 0, count = Infinity;
  const each = [];
  const list = []; // every pool: [account, side, side, dollars], for the token pages
  const fees = []; // pools worth over $10K that earned fees this week, for the Yield page
  const units = {};
  for (let offset = 0; offset < 30_000 && seen < count; offset += 500) {
    const j = await getJSON(`${PACT}?limit=500&offset=${offset}`);
    const page = j.results ?? [];
    if (!page.length) break;
    // Retired pools still hold money on chain, so they count as locked; they just aren't listed or linked anywhere.
    for (const p of page) if (Number(p.tvl_usd) > 0) total += Number(p.tvl_usd);
    for (const p of page) if (!p.is_deprecated && Number(p.tvl_usd) > 0) { list.push([p.on_chain_address, Number(p.primary_asset?.on_chain_id), Number(p.secondary_asset?.on_chain_id), Math.round(Number(p.tvl_usd))]); for (const a of [p.primary_asset, p.secondary_asset]) if (a?.unit_name) units[a.on_chain_id] = a.unit_name; if (p.pool_asset?.id) each.push({ id: Number(p.pool_asset.id), name: p.primary_asset?.unit_name && p.secondary_asset?.unit_name ? `${p.primary_asset.unit_name}/${p.secondary_asset.unit_name} Pact ${p.pool_type === 'STBL' ? 'stable ' : p.pool_type === 'CLAMM' ? 'concentrated ' : ''}pool` : (p.pool_asset.name ?? null), usd: Math.round(Number(p.tvl_usd)) }); }
    for (const p of page) if (!p.is_deprecated && Number(p.tvl_usd) >= 5_000 && p.primary_asset?.unit_name && p.secondary_asset?.unit_name) fees.push({ type: p.pool_type, addr: p.on_chain_address, pid: String(p.on_chain_id), name: `${p.primary_asset.unit_name}/${p.secondary_asset.unit_name}`, usd: Math.round(Number(p.tvl_usd)), fees7: Number(p.fee_usd_7d), vol7: Math.round(Number(p.volume_7d) || 0) });
    seen += page.length;
    count = Number(j.count) || seen;
    if (seen < count) await sleep(1000);
  }
  if (!(total > 0) || seen < count) throw new Error('incomplete');
  // Farms: Pact's own farm list gives each live farm's yearly rate on what is staked in it; a pool's farm rate is the sum over its live farms.
  let farms = null;
  let single = []; // farms that take one token on its own, not a pool's liquidity token
  try {
    const j = await getJSON('https://api.pact.fi/api/v1/factory-farms?chain=algorand-mainnet');
    if (Array.isArray(j?.data) && j.data.length) {
      farms = {};
      single = j.data.filter((f) => f.status === 'live' && !f.pool?.poolId && f.inputs?.length === 1 && f.aprFraction > 0 && f.tvlUsd > 0)
        .map((f) => [Number(f.inputs[0].assetId), String(f.inputs[0].symbol ?? '').slice(0, 16), f.aprFraction, f.tvlUsd, (f.outputs ?? []).map((o) => String(o.symbol ?? '').slice(0, 16)).filter(Boolean).join(' + ')]);
      for (const f of j.data) if (f.status === 'live' && f.pool?.poolId && f.aprFraction > 0) farms[f.pool.poolId] = (farms[f.pool.poolId] ?? 0) + f.aprFraction;
    }
  } catch { farms = null; single = []; }
  return { usd: total, top: each.sort((a, b) => b.usd - a.usd).slice(0, 25), list, units, fees, farms, single, all: true };
}

// The smaller parts are read every six hours. While one is missing they are tried again, but only hourly: reading them
// every run used up Pact's daily allowance when the Haystack figure could not be had.
const RETRY = 3600;
export function defiSmallDue(D, nowSec) {
  if (!D.at) return true;
  const whole = D.hay && D.myth?.contracts && D.pact?.fees?.every((f) => f.type && f.pid) && D.pact.all && D.pact.farms !== undefined && D.pact.single && D.tardly;
  return nowSec - D.at >= (whole ? EVERY : RETRY);
}

export async function refreshDefi(D, nowSec, reserveMs = 60_000, dex = null) {
  const smallDue = defiSmallDue(D, nowSec);
  const tinyDue = !(D.tiny?.at && nowSec - D.tiny.at < 24 * 3600);
  const stakeDue = !(D.alphaStake?.d === 30 && D.alphaStake?.at && nowSec - D.alphaStake.at < 24 * 3600);
  const hayFeesDue = !(D.hayFees?.d === 30 && D.hayFees?.at && nowSec - D.hayFees.at < 24 * 3600);
  const feesDue = !tinyDue && D.tiny?.list && !(D.tinyRates?.at && D.tinyRates.v === 3 && nowSec - D.tinyRates.at < 20 * 3600);
  const got = [];
  try { D.alpha = await alphaTotal(D, nowSec, reserveMs); got.push('Alpha Arcade'); } catch (e) { got.push(`Alpha Arcade failed: ${e.message}`); } // a slice every run
  if (hayFeesDue) {
    try { D.hayFees = await hayFeesTotal(nowSec); got.push('Haystack staking'); } catch (e) { got.push(`Haystack staking failed: ${e.message}`); }
  }
  if (stakeDue) {
    try { D.alphaStake = await alphaStakeTotal(nowSec, dex); got.push('Alpha staking'); } catch (e) { got.push(`Alpha staking failed: ${e.message}`); }
  }
  if (feesDue) {
    try { D.tinyRates = await tinyPoolRates(D, nowSec); got.push('Tinyman rates'); } catch (e) { got.push(`Tinyman rates failed: ${e.message}`); }
  }
  if (tinyDue) {
    try {
      const prices = await getJSON(TINYMAN_PRICES);
      D.tiny = { ...(await tinymanTotal(D, prices, reserveMs)), at: nowSec };
      got.push('Tinyman');
      try { D.tinyRates = await tinyPoolRates(D, nowSec); got.push('Tinyman rates'); } catch (e) { got.push(`Tinyman rates failed: ${e.message}`); }
    } catch (e) { got.push(`Tinyman failed: ${e.message}`); }
  }
  if (!smallDue) return got.join('; ');
  try {
    const held = await getJSON(`${ALGOD}/v2/accounts/${HAY_ESCROW}/assets/${HAY_ID}`);
    const staked = Number(held?.['asset-holding']?.amount) / 1e6;
    const price = await tokenPrice(HAY_ID, nowSec, dex);
    if (staked > 0 && price > 0) { D.hay = { staked, price, at: nowSec }; got.push('Haystack'); } else D.hay = null;
  } catch (e) { got.push(`Haystack failed: ${e.message}`); } // a failed read keeps the last figure
  try {
    const contracts = [];
    let next = '';
    for (let page = 0; page < 20; page++) {
      const j = await getJSON(`${IDX}/v2/accounts/${MYTH_DEPLOYER}/created-applications?limit=100${next}`);
      for (const app of j.applications ?? []) if (!app.deleted && (app.params?.['global-state'] ?? []).some((g) => Buffer.from(g.key, 'base64').toString() === 'noderunner_fee_bps')) contracts.push(app.id);
      if (!j['next-token']) { next = null; break; }
      next = `&next=${j['next-token']}`;
    }
    if (next !== null) throw new Error('incomplete');
    let algo = 0;
    for (const id of contracts) algo += Number((await getJSON(`${ALGOD}/v2/accounts/${appAddress(id)}?exclude=all`)).amount) / 1e6;
    if (algo > 0) { D.myth = { algo, contracts: contracts.length, at: nowSec }; got.push('Myth Finance'); } else D.myth = null;
  } catch (e) { got.push(`Myth failed: ${e.message}`); } // a failed read keeps the last figure
  try {
    const pact = await pactTotal();
    pact.at = nowSec;
    if (pact.farms) pact.farmsAt = nowSec;
    else if (D.pact?.farms) Object.assign(pact, { farms: D.pact.farms, single: D.pact.single, farmsAt: D.pact.farmsAt }); // keep the last farm rates
    D.pact = pact;
    got.push('Pact');
  } catch (e) { got.push(`Pact failed: ${e.message}`); } // a failed read keeps the last figures
  try {
    const algo = Number((await getJSON(`${ALGOD}/v2/accounts/${TARDLY_POOL}?exclude=all`)).amount) / 1e6;
    if (algo > 0) { D.tardly = { algo, at: nowSec }; got.push('Tardly'); } else D.tardly = null;
  } catch (e) { got.push(`Tardly failed: ${e.message}`); } // a failed read keeps the last figure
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
    { name: 'xALGO Liquid Staking', url: 'https://app.folks.finance/liquid-staking', category: 'Liquid Staking', tvl: own.xalgo },
    { name: 'tALGO Liquid Staking', url: 'https://app.tinyman.org/liquid-stake', category: 'Liquid Staking', tvl: own.talgo },
    { name: 'Folks Finance Lending', url: 'https://app.folks.finance/loans', category: 'Lending', tvl: own.folks },
    { name: 'Alpha Arcade', url: 'https://alphaarcade.com', category: 'Prediction Market', tvl: D.alpha?.usd },
    { name: 'Tinyman', url: 'https://tinyman.org', category: 'Dexs', tvl: D.tiny?.usd },
    { name: 'Alpha Arcade Staking', url: 'https://www.alphaarcade.com/stake', category: 'Staking', tvl: D.alphaStake?.usd, rate: D.alphaStake?.rate },
    { name: 'Lofty', url: 'https://www.lofty.ai', category: 'Tokenised property', tvl: own.lofty },
    { name: 'Pact', url: 'https://pact.fi', category: 'Dexs', tvl: D.pact?.usd },
    { name: 'Haystack Staking', url: 'https://hay.app/stake', category: 'Staking', tvl: D.hay ? D.hay.staked * D.hay.price : null },
    { name: 'Myth Finance dualSTAKE', url: 'https://myth.finance', category: 'Liquid Staking', tvl: D.myth && algoUsd ? D.myth.algo * algoUsd : null },
    // Tardly's deposits sit in one Réti pool, so they are already inside Réti's figure: shown, not added again.
    { name: 'Tardly', url: 'https://algotard.io', category: 'No-loss lottery', tvl: D.tardly && algoUsd ? D.tardly.algo * algoUsd : null, inside: 'Réti Pooling' },
  ].filter((x) => x.tvl > 0).map((x) => ({ ...x, tvl: Math.round(x.tvl) })).sort((a, b) => b.tvl - a.tvl);
  if (!rows.length) return null;
  const tvl = rows.filter((x) => !x.inside).reduce((s, x) => s + x.tvl, 0);
  const history = [...(D.counting === COUNTING ? D.history ?? [] : [])];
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
    pools: [...(D.tiny?.top ?? []).map((x) => ({ ...x, dex: 'Tinyman' })), ...(D.pact?.top ?? []).map((x) => ({ ...x, dex: 'Pact' }))].sort((a, b) => b.usd - a.usd).slice(0, 30),
    protocolCount: rows.filter((x) => !x.inside).length,
    protocols: rows,
    tvlSeries: history,
    algo: algo ? { cap: algo.cap ?? null, rank: algo.rank ?? null, price: algo.price ?? null } : null,
  };
}

// One reading of the headline a day, kept so the chart can grow.
// 2: retired Pact pools count, and liquid staking tokens lent on Folks Finance are no longer counted twice (Dec 23, 2026).
export const COUNTING = 2;
export function recordDefiDay(D, defi, today) {
  if (!defi?.tvl) return;
  // Readings from before a change in what is counted can't be compared with later ones: they are set aside, not charted.
  if (D.counting !== COUNTING) { D.earlier = D.history ?? []; D.history = []; D.counting = COUNTING; }
  D.history ??= [];
  const last = D.history.at(-1);
  if (last?.day === today) last.value = defi.tvl; else D.history.push({ day: today, value: defi.tvl });
  D.history = D.history.slice(-800);
}

// Every pool the collector has seen, for the token pages: { addr: [dex, sideA, sideB, dollars] } and the units Pact names its assets by.
// Which tokens have a page on Haystack (hay.app/asset/<id>): its own API answers for up to 100 asset IDs at a time.
// A key is optional (HAYSTACK_API_KEY, a repository secret); without one the request goes keyless and, if Haystack refuses it, the page falls back to the pool lists.
const HAYSTACK_VALID = 'https://api.hay.app/api/assets/validAssets';
export async function refreshHaystackPages(D, ids, nowSec) {
  const H = (D.hayPages ??= { at: null, ids: {} });
  if (H.at && nowSec - H.at < 6 * 3600 && ids.every((id) => id in H.ids)) return 'Haystack pages: up to date';
  if (H.refusedAt && nowSec - H.refusedAt < 24 * 3600 && H.refusedKey === !!process.env.HAYSTACK_API_KEY) return 'Haystack pages: refused the last request, not asking again for a day';
  const key = process.env.HAYSTACK_API_KEY;
  const fresh = {};
  let failed = null;
  for (let i = 0; i < ids.length && !failed; i += 100) {
    try {
      budget.hosts['api.hay.app'] = (budget.hosts['api.hay.app'] ?? 0) + 1; // counted toward Haystack's daily allowance
      const res = await fetch(HAYSTACK_VALID, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': `ALGO-Tables/2 (+${SITE})`, ...(key ? { 'x-api-key': key } : {}) },
        body: JSON.stringify({ assetIds: ids.slice(i, i + 100).map(String) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 429) { H.refusedAt = nowSec; H.refusedKey = !!key; } // don't keep knocking; a new key is worth a new try
        throw new Error(`HTTP ${res.status}`);
      }
      for (const [id, v] of Object.entries((await res.json()).assets ?? {})) fresh[id] = v ? 1 : 0;
    } catch (e) { failed = e.message; }
    await sleep(1000); // Haystack allows 80 a minute here
  }
  const have = Object.keys(fresh).length;
  if (have) { H.ids = { ...H.ids, ...fresh }; if (!failed) { H.at = nowSec; H.refusedAt = null; } }
  if (failed) throw new Error(`Haystack pages: ${failed}${have ? ` after ${have} tokens` : ''}`);
  return `Haystack pages: ${have} tokens checked`;
}

export function poolIndex(D) {
  const pools = {};
  for (const x of D?.tiny?.list ?? []) if (x[0]) pools[x[0]] = ['Tinyman', x[1], x[2], x[3]];
  for (const x of D?.pact?.list ?? []) if (x[0]) pools[x[0]] = ['Pact', x[1], x[2], x[3]];
  return { pools, units: D?.pact?.units ?? {}, hay: D?.hayPages?.ids ?? {} };
}

// Alpha lists 50% (or a hair off it) for some options nobody has priced. No chance is shown when the bids (in millionths) put Yes well
// above or below that, or when the order book's midpoint is far from it and the bids aren't close on both sides.
const unpriced = (o) => Math.abs(o.p - 0.5) <= 0.005 && (o.nb > 520_000 || o.yb > 520_000 || (o.mid != null && Math.abs(o.mid - 500_000) > 100_000 && !(o.yb >= 400_000 && o.nb >= 400_000)));

// The Predictions page: open Alpha Arcade markets with money in them, or null before the first read.
export function buildPredictions(D, nowSec = Math.floor(Date.now() / 1000), api = null) {
  const by = new Map((api?.markets ?? []).map((m) => [alphaKey(m.title), m]));
  const rows = (D?.alpha?.open ?? []).filter((m) => m.end > nowSec && !(m.options > 1000) && !/^parlay pool$/i.test(String(m.title ?? '').trim())).map((m) => {
    const a = by.get(alphaKey(m.title));
    return a ? { ...m, slug: a.slug, vol: a.vol, vol24: a.vol24 ?? 0, choices: a.options?.map((o) => (unpriced(o) ? { ...o, p: 0 } : o)), options: a.options?.length || m.options, p: a.p, usdcDay: a.usdcDay, alphaDay: a.alphaDay } : m;
  });
  if (!rows.length) return null;
  return {
    asOf: D.alpha.at,
    count: rows.length,
    usd: Math.round(rows.reduce((t, m) => t + m.usd, 0)),
    soon: rows.filter((m) => m.end < nowSec + 7 * 86400).length,
    rows,
  };
}
