// Lofty: tokenised rental property on Algorand. Read from Lofty's documented public API (properties and AMM pools), with
// a read-only key kept in the repository's secrets (LOFTY_API_KEY). Only the marketplace's own listings are read: never an
// account's balances, positions or orders. The figures are Lofty's, so the page labels them as such.
import { getJSON } from './lib.mjs';

const API = 'https://api.lofty.ai/public/v1';
const EVERY = 6 * 3600;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

export const emptyLofty = () => ({ at: null, props: [], pools: [] });

export async function refreshLofty(L, nowSec, key = process.env.LOFTY_API_KEY) {
  if (!key) return 'no key';
  if (L.at && L.poolsScaled === 2 && L.v === 6 && L.shape && nowSec - L.at < EVERY && L.props?.length) return `fresh; sample: ${L.sample}`;
  const headers = { Authorization: `Bearer ${key}` };
  const props = [];
  let shape = '';
  let sample = '';
  for (let page = 1; page <= 60; page++) {
    const j = await getJSON(`${API}/properties?page=${page}&pageSize=100`, { headers });
    const list = j?.result?.properties ?? [];
    if (!shape && list[0]) shape = Object.keys(list[0]).join(',') + Object.entries(list[0]).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([k, v]) => ` | ${k}: ${Object.keys(v).join(',')}`).join('');
    for (const p of list) {
      if (!p?.id) continue;
      if (!sample && /Sederholm/i.test(p.slug ?? '')) sample = ['sale_price', 'total_investment', 'monthly_rent', 'taxes', 'insurance', 'management_fees', 'utilities', 'curr_maintenance_reserve', 'cap_rate', 'coc', 'irr', 'cash_flow', 'projected_annual_cash_flow', 'projected_rental_yield', 'projected_annual_return', 'appreciation', 'tokens', 'numIssued', 'num_sold', 'current_loan', 'monthly_loan_repayment'].map((k) => `${k}=${p[k]}`).join(' ') + ` trading=${JSON.stringify(p.trading)}`;
      props.push({
        id: p.id,
        slug: p.slug ?? null,
        addr: p.address_line1 ?? null,
        city: p.city ?? null,
        state: p.state ?? null,
        type: p.property_type ?? null,
        tokens: num(p.tokens),
        sold: num(p.num_sold),
        invested: num(p.total_investment),
        rent: num(p.monthly_rent),
        yieldPct: num(p.projected_rental_yield),
        cap: num(p.cap_rate),
        asset: num(p.assetId),
        unit: p.assetUnit ?? null,
        beds: num(p.beds),
        baths: num(p.baths),
        sqft: num(p.sqft),
        built: num(p.year_built),
        zip: p.zipcode ?? null,
        sale: num(p.sale_price),
        taxes: num(p.taxes),
        ins: num(p.insurance),
        mgmt: num(p.management_fees),
        util: num(p.utilities),
        maint: num(p.curr_maintenance_reserve),
        flow: num(p.projected_annual_cash_flow),
        ret: num(p.projected_annual_return),
        occ: p.is_occupied ?? null,
        loan: num(p.current_loan),
        loanPay: num(p.monthly_loan_repayment),
        // The order book: lowest and highest asking price and how many tokens are for sale; highest bid and how many tokens are wanted.
        ask: num(p.trading?.sell?.min),
        askHi: num(p.trading?.sell?.max),
        askTok: num(p.trading?.sellOrderTokens),
        bid: num(p.trading?.buy?.max),
        bidTok: num(p.trading?.buyOrderTokens),
      });
    }
    if (!j?.result?.meta?.next || !list.length) break;
  }
  if (!props.length) throw new Error('no properties');
  const pj = await getJSON(`${API}/amm/pools`, { headers });
  const pools = (pj?.pools ?? []).filter((p) => p.active !== false).map((p) => ({
    id: p.poolId,
    property: p.propertyId,
    usdSide: (num(p.liquidity?.quoteUSD) ?? 0) / 1e6,
    apyUsd30: num(p.apy30d?.quote),
    apyUsd7: num(p.apy7d?.quote),
    // Lofty gives these in millionths of a dollar (the total matches the $139K its own pools page shows)
    usd: ((num(p.liquidity?.baseUSD) ?? 0) + (num(p.liquidity?.quoteUSD) ?? 0)) / 1e6,
    apy7d: num(p.apy7d?.base),
  }));
  L.props = props;
  L.pools = pools;
  L.poolsScaled = 2;
  L.shape = shape;
  L.sample = sample;
  L.v = 6;
  L.at = nowSec;
  return `${props.length} properties, ${pools.length} pools; sample: ${sample}`;
}

const median = (a) => { const s = a.filter((x) => x > 0).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

// The rows and headline for the page, or null before the first read.
// Lofty's own average and current yield for a property, read by hand from its page (registry/lofty-yields.json).
// Shown exactly as Lofty shows it.
export function loftyYields(y) {
  if (!y) return { avgYield: null, curYield: null };
  const ok = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  return { avgYield: ok(y.avg), curYield: ok(y.cur) };
}

// Property tokens made by Lofty's account on-chain that its public feed does not list (registry/lofty-onchain.json).
// One that turns up in the feed drops out here. Shown on its own; never added to the totals.
export function loftyUnlisted(reg, listed) {
  const assets = new Set(listed.map((r) => r.asset));
  const names = new Set(listed.map((r) => r.addr?.toLowerCase()));
  const rows = (reg?.rows ?? []).filter((r) => !assets.has(r.asset) && !names.has(r.name.toLowerCase()));
  return rows.length ? { readOn: reg.readOn, rows } : null;
}

// What a token is backed by, from numbers anyone can check: the home's value divided by its tokens, against what a token costs now.
// The value is Lofty's total investment or Zillow's estimate, and is not reduced for any loan. Nothing here is a forecast.
export function tokenValue(p, zest = null, cash = null) {
  const tokens = p.tokens > 0 ? p.tokens : null;
  const price = p.ask > 0 ? p.ask : null; // the lowest price anyone is asking for a token right now
  const valLofty = tokens && p.invested > 0 ? p.invested / tokens : null;
  const valZillow = tokens && zest > 0 ? zest / tokens : null;
  // Lofty's page: what it pays investors a month right now (its net monthly cash flow, or $0 when the home is not paying rent).
  const payMo = cash && Number.isFinite(cash.pay) ? cash.pay : null;
  const payTok = tokens && payMo != null ? (payMo * 12) / tokens : null;
  return {
    price,
    sharePct: tokens ? 100 / tokens : null, // the share of the home one token is
    valLofty,
    valZillow,
    backLofty: price && valLofty != null ? valLofty / price : null,
    backZillow: price && valZillow != null ? valZillow / price : null,
    payMo,
    notPaying: cash ? Boolean(cash.notPaying) : null,
    yieldAtPrice: price && payTok != null ? (payTok / price) * 100 : null,
  };
}

export function buildLofty(L, Z = null, Y = null, C = null) {
  if (!L?.at || !L.props?.length) return null;
  const poolOf = new Map(L.pools.map((p) => [p.property, p]));
  const rows = L.props.map((p) => {
    const q = poolOf.get(p.id);
    const z = Z?.by?.[p.id];
    // Only a record whose address was checked against Lofty's listing is shown.
    const ok = z && z.chk === 2 && !z.miss && !z.bad;
    const multi = ok && /MULTI/i.test(z.type ?? '');
    const zz = multi ? { zmulti: true } : ok ? { zest: z.zest, zrent: z.rentZ, zurl: z.url, zat: z.at, znote: z.note ?? null } : {};
    const gross = p.rent > 0 && p.invested > 0 ? (p.rent * 12 * 100) / p.invested : null;
    return { ...p, ...zz, ...loftyYields(Y?.rows?.[p.slug]), ...tokenValue(p, zz.zest, C?.rows?.[p.slug]), rentVsZillow: p.rent > 0 && zz.zrent > 0 ? (p.rent / zz.zrent) * 100 : null, gross, pool: q?.usd ?? null, poolId: q?.id ?? null, usdSide: q?.usdSide ?? null, apyUsd: q && (q.apyUsd30 ?? q.apyUsd7) != null ? (q.apyUsd30 ?? q.apyUsd7) / 100 : null };
  })
    .sort((a, b) => (b.invested ?? 0) - (a.invested ?? 0));
  const invested = rows.reduce((s, r) => s + (r.invested ?? 0), 0);
  const rent = rows.reduce((s, r) => s + (r.rent ?? 0), 0);
  const poolUsd = L.pools.reduce((s, p) => s + p.usd, 0);
  const holders = rows.filter((r) => r.sold > 0).length;
  return {
    asOf: L.at,
    properties: rows.length,
    invested,
    monthlyRent: rent,
    medianYield: median(rows.map((r) => r.yieldPct)),
    medianAvgYield: median(rows.map((r) => r.avgYield)),
    yieldReadOn: Y?.readOn ?? null,
    pools: L.pools.length,
    poolUsd,
    withSales: holders,
    rows,
  };
}
