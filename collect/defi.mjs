// DeFi on Algorand, counted from the protocols themselves rather than an aggregator: each row is read from the chain
// (Nodely) or the protocol's own API, and the headline is the sum of the rows. Réti, xALGO and Folks Finance come from
// this site's own chain tables (passed to buildDefi); Haystack, Myth Finance and Pact are read here, at most every six hours.
// Each part is read on its own, so one that fails doesn't hide the others.
import { ALGOD, IDX, getJSON, sleep, spent } from './lib.mjs';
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
// Lofty: each property is its own token made by this account, and each property's liquidity pool is an account with no keys of its own
// that holds that one token and USDL ("USD Lofty", Lofty's dollar token, counted here as $1 as Lofty states).
export const LOFTY_CREATOR = 'LOFTYRITC3QUX6TVQBGT3BARKWAZDEB2TTJWYQMH6YITKNH7IOMWRLC7SA';
export const USDL_ID = 3006211886;
// Alpha Arcade staking: found from the staking page's own reads. One account holds the staked ALPHA and receives the USDC trading fees;
// the page states that 70% of fees go to ALPHA stakers. Value = ALPHA held x Tinyman's ALPHA price; yearly rate = 70% of 7 days of USDC in, scaled.
export const ALPHA_STAKE = 'X7YSJCJBNHXR3WHOCZ7JLAOIUICU343QR23FC5BSGNXTB5ESXYQBRHN5SA';
export const ALPHA_ID = 2726252423;
export const STAKER_SHARE = 0.7;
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
export async function alphaStakeTotal(nowSec) {
  const acct = await getJSON(`${ALGOD}/v2/accounts/${ALPHA_STAKE}?exclude=all`);
  const alpha = Number((acct.assets ?? []).find((a) => a['asset-id'] === ALPHA_ID)?.amount ?? 0) / 1e6;
  const prices = await getJSON(TINYMAN_PRICES);
  const price = Number(prices?.[ALPHA_ID]?.price);
  if (!(alpha > 0) || !(price > 0)) throw new Error('no stake or price');
  const after = new Date((nowSec - 7 * 86400) * 1000).toISOString();
  const txns = [];
  let next = '';
  for (let page = 0; page < 4; page++) {
    const j = await getJSON(`${IDX}/v2/accounts/${ALPHA_STAKE}/transactions?asset-id=${USDC_ID}&after-time=${after}&limit=1000${next}`);
    txns.push(...(j?.transactions ?? []));
    if (!j?.['next-token']) { next = null; break; }
    next = `&next=${j['next-token']}`;
  }
  if (next !== null) throw new Error('incomplete');
  const fees7 = tallyFeesIn(txns, ALPHA_STAKE);
  const usd = alpha * price;
  return { alpha, usd, fees7, rate: (fees7 * STAKER_SHARE * 365) / 7 / usd, at: nowSec };
}


const KEEP_AFTER_END = 30 * 86400;

const stateUint = (app, key) => { const x = (app.params?.['global-state'] ?? []).find((g) => Buffer.from(g.key, 'base64').toString() === key); return x ? Number(x.value.uint) : 0; };

async function scanAlpha(D, nowSec, reserveMs) {
  const A = (D.alphaScan ??= { cursor: 0, markets: [], done: false });
  for (let page = 0; page < 400; page++) {
    if (spent(reserveMs)) return;
    const j = await getJSON(`${IDX}/v2/accounts/${ALPHA_CREATOR}/created-applications?limit=300${A.cursor ? `&next=${A.cursor}` : ''}`);
    for (const app of j.applications ?? []) {
      A.cursor = Math.max(A.cursor, app.id);
      if (app.deleted || !stateUint(app, 'is_activated') || stateUint(app, 'collateral_asset_id') !== USDC_ID) continue;
      const end = stateUint(app, 'resolution_time');
      if (end > nowSec - KEEP_AFTER_END) A.markets.push([app.id, end]);
    }
    if (!j['next-token']) { A.done = true; return; }
  }
}

async function alphaTotal(D, nowSec, reserveMs) {
  await scanAlpha(D, nowSec, reserveMs);
  const A = D.alphaScan;
  if (!A?.done) throw new Error(`still listing markets (up to app ${A?.cursor ?? 0})`);
  A.markets = A.markets.filter(([, end]) => end > nowSec - KEEP_AFTER_END);
  let usd = 0, markets = 0;
  const todo = [...A.markets];
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (todo.length) {
      if (spent(reserveMs)) throw new Error('incomplete');
      const [id] = todo.pop();
      const h = await getJSON(`${ALGOD}/v2/accounts/${appAddress(id)}/assets/${USDC_ID}`, { allow: [404] });
      const amt = Number(h?.['asset-holding']?.amount) || 0;
      if (amt > 0) { usd += amt / 1e6; markets++; }
    }
  }));
  return { usd, markets, at: nowSec };
}

// Tinyman pools' own fee counters. Each v2 pool keeps the protocol's cut of its fees (asset_1_protocol_fees, asset_2_protocol_fees)
// in its app state, and the fee settings (total_fee_share in basis points, protocol_fee_ratio: protocol gets 1/ratio of the fee).
// Depositors get the rest. Once a day the counters of the 40 biggest pools are saved; a week of changes gives a measured yearly rate
// (a counter that drops was emptied by the protocol: what it grew from zero since counts). Pools need ~5 days of readings before they show.
const TINY_POOLS = 40;
const KEEP_SNAPS = 10 * 86400;
export const MIN_SPAN = 5 * 86400;
const stateOf = (j) => {
  const out = {};
  for (const k of j?.['app-local-state']?.['key-value'] ?? []) out[Buffer.from(k.key, 'base64').toString()] = Number(k.value.uint);
  return out;
};
export async function tinyFeeSnaps(D, prices, nowSec, reserveMs) {
  const P = (id) => Number(prices?.[String(id)]?.price) || 0;
  const snaps = D.tinyFees?.snaps ?? {};
  const units = D.tinyFees?.units ?? {};
  const pools = [...(D.tiny?.list ?? [])].filter((x) => x[3] >= 10_000).sort((a, b) => b[3] - a[3]).slice(0, TINY_POOLS);
  for (const [addr, a, b] of pools) {
    if (spent(reserveMs)) break;
    const st = stateOf(await getJSON(`${ALGOD}/v2/accounts/${addr}/applications/${TINYMAN_APP}`, { allow: [404] }));
    if (!(st.protocol_fee_ratio > 1) || st.asset_1_protocol_fees === undefined) continue;
    for (const id of [st.asset_1_id ?? a, st.asset_2_id ?? b]) {
      if (units[id] === undefined) units[id] = id === 0 ? 'ALGO' : (await getJSON(`${ALGOD}/v2/assets/${id}`, { allow: [404] }))?.params?.['unit-name'] ?? null;
      if (D.dec[id] === undefined && id !== 0 && P(id)) D.dec[id] = Number((await getJSON(`${ALGOD}/v2/assets/${id}`)).params.decimals);
    }
    const [i1, i2] = [st.asset_1_id ?? a, st.asset_2_id ?? b];
    const usd = (id, raw) => (P(id) && (id === 0 || D.dec[id] !== undefined) ? (raw / 10 ** (id === 0 ? 6 : D.dec[id])) * P(id) : null);
    // raw counters and dollars per raw unit: a reset is then visible even when prices moved
    const per = (id) => (P(id) && (id === 0 || D.dec[id] !== undefined) ? P(id) / 10 ** (id === 0 ? 6 : D.dec[id]) : 0);
    if (!per(i1) && !per(i2)) continue;
    const list = (snaps[addr] ??= { a: i1, b: i2, ratio: st.protocol_fee_ratio, rows: [] });
    list.ratio = st.protocol_fee_ratio;
    list.rows = [...list.rows, [nowSec, st.asset_1_protocol_fees, st.asset_2_protocol_fees, per(i1), per(i2)]].filter((r) => r[0] > nowSec - KEEP_SNAPS);
  }
  return { snaps, units, at: nowSec };
}

// Yearly depositor rate for a pool from its saved counters, or null before enough days are saved.
export function tinyRate(snap, usd) {
  const rows = snap?.rows ?? [];
  if (rows.length < 2 || !(usd > 0)) return null;
  const last = rows.at(-1);
  const first = rows.find((r) => r[0] >= last[0] - 8 * 86400) ?? rows[0];
  const span = last[0] - first[0];
  if (span < MIN_SPAN) return null;
  let grown = 0; // dollars of protocol fees added over the span, at today's prices
  let prev = null;
  for (const r of rows) {
    if (r[0] < first[0]) continue;
    if (prev) {
      grown += (r[1] >= prev[1] ? r[1] - prev[1] : r[1]) * last[3];
      grown += (r[2] >= prev[2] ? r[2] - prev[2] : r[2]) * last[4];
    }
    prev = r;
  }
  const lp = grown * (snap.ratio - 1);
  return (lp * 365 * 86400) / span / usd;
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
    for (const p of page) if (!p.is_deprecated && Number(p.tvl_usd) > 0) { total += Number(p.tvl_usd); list.push([p.on_chain_address, Number(p.primary_asset?.on_chain_id), Number(p.secondary_asset?.on_chain_id), Math.round(Number(p.tvl_usd))]); for (const a of [p.primary_asset, p.secondary_asset]) if (a?.unit_name) units[a.on_chain_id] = a.unit_name; if (p.pool_asset?.id) each.push({ id: Number(p.pool_asset.id), name: p.primary_asset?.unit_name && p.secondary_asset?.unit_name ? `${p.primary_asset.unit_name}/${p.secondary_asset.unit_name} Pact pool` : (p.pool_asset.name ?? null), usd: Math.round(Number(p.tvl_usd)) }); }
    for (const p of page) if (!p.is_deprecated && Number(p.tvl_usd) >= 10_000 && Number(p.fee_usd_7d) > 0 && p.primary_asset?.unit_name && p.secondary_asset?.unit_name) fees.push({ type: p.pool_type, addr: p.on_chain_address, pid: String(p.on_chain_id), name: `${p.primary_asset.unit_name}/${p.secondary_asset.unit_name}`, usd: Math.round(Number(p.tvl_usd)), fees7: Number(p.fee_usd_7d), vol7: Math.round(Number(p.volume_7d) || 0) });
    seen += page.length;
    count = Number(j.count) || seen;
    if (seen < count) await sleep(1000);
  }
  if (!(total > 0) || seen < count) throw new Error('incomplete');
  // Farms: Pact's own farm list gives each live farm's yearly rate on what is staked in it; a pool's farm rate is the sum over its live farms.
  let farms = null;
  try {
    const j = await getJSON('https://api.pact.fi/api/v1/factory-farms?chain=algorand-mainnet');
    if (Array.isArray(j?.data) && j.data.length) {
      farms = {};
      for (const f of j.data) if (f.status === 'live' && f.pool?.poolId && f.aprFraction > 0) farms[f.pool.poolId] = (farms[f.pool.poolId] ?? 0) + f.aprFraction;
    }
  } catch { farms = null; }
  return { usd: total, top: each.sort((a, b) => b.usd - a.usd).slice(0, 25), list, units, fees, farms };
}

// The USDL held by Lofty's pools. USDL holders with at least $1 are listed; each unknown one is checked once (no keys of its own,
// no rekey, USDL plus exactly one other token, made by Lofty's account) and remembered, so later runs only read the list.
export async function loftyTotal(D, nowSec, reserveMs) {
  const known = { ...(D.lofty?.known ?? {}) };
  const holders = [];
  let next = '';
  for (let page = 0; page < 8; page++) {
    const j = await getJSON(`${IDX}/v2/assets/${USDL_ID}/balances?currency-greater-than=999999&limit=1000${next}`);
    holders.push(...(j?.balances ?? []));
    if (!j?.['next-token']) { next = null; break; }
    next = `&next=${j['next-token']}`;
  }
  if (next !== null) throw new Error('incomplete');
  const made = {};
  for (const b of holders) {
    if (known[b.address] !== undefined) continue;
    if (spent(reserveMs)) break;
    const a = (await getJSON(`${IDX}/v2/accounts/${b.address}?exclude=created-assets,created-apps,apps-local-state`))?.account ?? {};
    const others = (a.assets ?? []).filter((x) => x['asset-id'] !== USDL_ID && x.amount > 0);
    let pool = !a['sig-type'] && !a['auth-addr'] && others.length === 1;
    if (pool) {
      const id = others[0]['asset-id'];
      made[id] ??= (await getJSON(`${IDX}/v2/assets/${id}`, { allow: [404] }))?.asset?.params?.creator === LOFTY_CREATOR;
      pool = made[id];
    }
    known[b.address] = pool ? 1 : 0;
  }
  let usd = 0;
  let count = 0;
  for (const b of holders) if (known[b.address] === 1) { usd += b.amount / 1e6; count++; }
  if (!count) throw new Error('no pools found');
  return { usd, pools: count, known, at: nowSec };
}

export async function refreshDefi(D, nowSec, reserveMs = 60_000) {
  const smallDue = !(D.at && D.hay && D.myth?.contracts && D.pact?.fees?.every((f) => f.type && f.pid) && D.pact?.farms !== undefined && D.tardly && nowSec - D.at < EVERY);
  const tinyDue = !(D.tiny?.at && nowSec - D.tiny.at < 24 * 3600);
  const alphaDue = !(D.alpha?.at && nowSec - D.alpha.at < 24 * 3600);
  const stakeDue = !(D.alphaStake?.at && nowSec - D.alphaStake.at < 24 * 3600);
  const loftyDue = !(D.lofty?.at && nowSec - D.lofty.at < 24 * 3600);
  const feesDue = !tinyDue && D.tiny?.list && !(D.tinyFees?.at && nowSec - D.tinyFees.at < 20 * 3600);
  if (!smallDue && !tinyDue && !alphaDue && !loftyDue && !stakeDue && !feesDue) return 'fresh';
  const got = [];
  if (alphaDue) {
    try { D.alpha = await alphaTotal(D, nowSec, reserveMs); got.push('Alpha Arcade'); } catch (e) { got.push(`Alpha Arcade failed: ${e.message}`); }
  }
  if (stakeDue) {
    try { D.alphaStake = await alphaStakeTotal(nowSec); got.push('Alpha staking'); } catch (e) { got.push(`Alpha staking failed: ${e.message}`); }
  }
  if (loftyDue) {
    try { D.lofty = await loftyTotal(D, nowSec, reserveMs); got.push('Lofty'); } catch (e) { got.push(`Lofty failed: ${e.message}`); }
  }
  if (feesDue) {
    try { D.tinyFees = await tinyFeeSnaps(D, await getJSON(TINYMAN_PRICES), nowSec, reserveMs); got.push('Tinyman fees'); } catch (e) { got.push(`Tinyman fees failed: ${e.message}`); }
  }
  if (tinyDue) {
    try {
      const prices = await getJSON(TINYMAN_PRICES);
      D.tiny = { ...(await tinymanTotal(D, prices, reserveMs)), at: nowSec };
      got.push('Tinyman');
      try { D.tinyFees = await tinyFeeSnaps(D, prices, nowSec, reserveMs); got.push('Tinyman fees'); } catch (e) { got.push(`Tinyman fees failed: ${e.message}`); }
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
    if (algo > 0) { D.myth = { algo, contracts: contracts.length }; got.push('Myth Finance'); } else D.myth = null;
  } catch (e) { D.myth = null; got.push(`Myth failed: ${e.message}`); }
  try { D.pact = await pactTotal(); got.push('Pact'); } catch (e) { D.pact = null; got.push(`Pact failed: ${e.message}`); }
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
    { name: 'tALGO Liquid Staking', url: 'https://app.tinyman.org/liquid-stake', category: 'Liquid Staking', tvl: own.talgo },
    { name: 'Folks Finance Lending', url: 'https://folks.finance', category: 'Lending', tvl: own.folks },
    { name: 'Alpha Arcade', url: 'https://alphaarcade.com', category: 'Prediction Market', tvl: D.alpha?.usd },
    { name: 'Tinyman', url: 'https://tinyman.org', category: 'Dexs', tvl: D.tiny?.usd },
    { name: 'Alpha Arcade staking', url: 'https://www.alphaarcade.com/stake', category: 'Staking', tvl: D.alphaStake?.usd, rate: D.alphaStake?.rate },
    { name: 'Lofty', url: 'https://www.lofty.ai', category: 'Real estate pools (USDL side)', tvl: D.lofty?.usd },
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
    pools: [...(D.tiny?.top ?? []).map((x) => ({ ...x, dex: 'Tinyman' })), ...(D.pact?.top ?? []).map((x) => ({ ...x, dex: 'Pact' }))].sort((a, b) => b.usd - a.usd).slice(0, 30),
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

// Every pool the collector has seen, for the token pages: { addr: [dex, sideA, sideB, dollars] } and the units Pact names its assets by.
// Which tokens have a page on Haystack (hay.app/asset/<id>): its own API answers for up to 100 asset IDs at a time.
// A key is optional (HAYSTACK_API_KEY, a repository secret); without one the request goes keyless and, if Haystack refuses it, the page falls back to the pool lists.
const HAYSTACK_VALID = 'https://api.hay.app/api/assets/validAssets';
export async function refreshHaystackPages(D, ids, nowSec) {
  const H = (D.hayPages ??= { at: null, ids: {} });
  if (H.at && nowSec - H.at < 6 * 3600 && ids.every((id) => id in H.ids)) return 'Haystack pages: up to date';
  if (H.refusedAt && nowSec - H.refusedAt < 24 * 3600) return 'Haystack pages: refused the last request, not asking again for a day';
  const key = process.env.HAYSTACK_API_KEY;
  const fresh = {};
  let failed = null;
  for (let i = 0; i < ids.length && !failed; i += 100) {
    try {
      const res = await fetch(HAYSTACK_VALID, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'ALGO-Tables/2 (+https://algotables.github.io)', ...(key ? { 'x-api-key': key } : {}) },
        body: JSON.stringify({ assetIds: ids.slice(i, i + 100).map(String) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 429) H.refusedAt = nowSec; // don't keep knocking
        throw new Error(`HTTP ${res.status}`);
      }
      for (const [id, v] of Object.entries((await res.json()).assets ?? {})) fresh[id] = v ? 1 : 0;
    } catch (e) { failed = e.message; }
    await sleep(400);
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
