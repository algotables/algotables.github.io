// Zillow's own estimates for each Lofty property, read through a data service (ZilloData) with a key kept in the repository's
// secrets (ZILLODATA_API_KEY) at https://api.zillodata.com (ZILLODATA_API_URL can override it). One lookup per property is paid for
// once and kept: a home's identity does not change, and its estimate is refreshed only monthly. Each run reads a few at most.
import { getJSON } from './lib.mjs';

const REFRESH = 30 * 86400;
const RETRY_MISS = 60 * 86400;
const PER_RUN = 15; // by ID costs 1 credit and by address 3
const RESERVE = 25; // credits left alone, so the plan never runs dry on this site's account
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

// Is the record Zillow returned really this property? The zip code and the street number must both agree with Lofty's listing.
export function sameHome(p, k) {
  const ours = String(p.addr ?? '').match(/\d+/)?.[0];
  const theirs = String(k.street ?? '').match(/\d+/)?.[0];
  return Boolean(k.zip && String(p.zip ?? '').slice(0, 5) === k.zip && ours != null && ours === theirs);
}

export const emptyZillo = () => ({ at: null, by: {} });

function keep(d, at) {
  const z = d?.data ?? d ?? {};
  return {
    zpid: num(z.zpid),
    zest: num(z.zestimate),
    rentZ: num(z.rentZestimate),
    sold: num(z.lastSoldPrice),
    soldOn: z.dateSold ? String(z.dateSold).slice(0, 10) : null,
    assessed: num(z.taxAssessedValue),
    street: z.address?.streetAddress ?? z.listingAddress?.street ?? null,
    zip: String(z.address?.zipcode ?? z.listingAddress?.zipCode ?? '').slice(0, 5) || null,
    type: typeof z.homeType === 'string' ? z.homeType : null,
    chk: 2,
    url: typeof z.propertyUrl === 'string' && z.propertyUrl.startsWith('https://www.zillow.com/') ? z.propertyUrl : null,
    at,
  };
}

export async function refreshZillo(Z, nowSec, props, key = process.env.ZILLODATA_API_KEY, base = process.env.ZILLODATA_API_URL || 'https://api.zillodata.com', known = {}, checked = {}, readings = {}) {
  if (!key || !/^https:\/\//.test(base)) return 'no key set';
  const headers = { Authorization: `Bearer ${key}` };
  const root = base.replace(/\/+$/, '');
  // null in the list of IDs means "no Zillow figures for this one": anything kept for it is dropped.
  for (const p of props ?? []) if (known[p.slug] === null) delete Z.by[p.id];
  // Each ID in the list was read against Zillow's own page and its address compared with Lofty's (registry/zillow-checked.json).
  for (const p of props ?? []) {
    const c = checked[p.slug];
    if (!c || c.zpid !== num(known[p.slug])) continue;
    const e = Z.by[p.id];
    if (c.as === 'hide') delete Z.by[p.id];
    else if (c.as === 'multi') Z.by[p.id] = { zpid: c.zpid, chk: 2, type: 'MULTI_FAMILY', at: e?.at ?? nowSec };
    else if (e?.zpid === c.zpid) {
      e.chk = 2;
      if (c.as === 'differs') e.note = c.zillow;
      else delete e.note;
    }
  }
  // Figures read by hand from Zillow's own pages, used where the API has not read a newer one.
  const readAt = Date.parse(readings.readOn ?? '') / 1000;
  for (const p of props ?? []) {
    const r = readings.rows?.[p.slug];
    const c = checked[p.slug];
    if (!r || !c || !['ok', 'differs'].includes(c.as) || r.zpid !== num(known[p.slug]) || !(readAt > 0)) continue;
    const e = Z.by[p.id];
    if (e?.zpid === r.zpid && e.at >= readAt && !r.force) continue;
    Z.by[p.id] = { zpid: r.zpid, zest: r.zest ?? null, rentZ: r.rent ?? null, chk: 2, url: `https://www.zillow.com/homedetails/${r.zpid}_zpid/`, at: readAt, note: c.as === 'differs' ? c.zillow : undefined };
  }
  const settled = (p) => (['hide', 'multi'].includes(checked[p.slug]?.as) || checked[p.slug]?.manual) && checked[p.slug].zpid === num(known[p.slug]); // hidden, multi-family and hand-summed buildings are never paid for
  const due = (props ?? [])
    .filter((p) => known[p.slug] !== null && !settled(p))
    .filter((p) => p.addr && p.city && p.state && p.zip)
    .map((p) => ({ p, e: Z.by[p.id] }))
    .filter(({ p, e }) => {
      if (!e || (known[p.slug] != null && num(known[p.slug]) !== e.zpid)) return true;
      const age = nowSec - e.at;
      if (e.miss) return known[p.slug] != null || age > RETRY_MISS;
      if (e.bad) return age > RETRY_MISS;
      return e.chk !== 2 || age > REFRESH; // a record kept before the address check is read once more and checked
    })
    .sort((a, b) => (a.e?.at ?? 0) - (b.e?.at ?? 0))
    .slice(0, PER_RUN);
  let read = 0, missed = 0, wrong = 0, stopped = '';
  // A refused lookup (no credits left, a limit, an outage) is not retried every run: the service is left alone for 6 hours.
  if (Z.stopAt && nowSec - Z.stopAt < 6 * 3600) return `paused until ${new Date((Z.stopAt + 6 * 3600) * 1000).toISOString().slice(11, 16)} UTC after: ${Z.stopMsg}`;
  // /v1/me is free: it says how many credits are left, and the lookups stop before the last few.
  try {
    const me = await getJSON(`${root}/v1/me`, { headers, tries: 1 });
    const find = (o) => { for (const [k, v] of Object.entries(o ?? {})) { if (/remaining|balance|credits/i.test(k) && Number.isFinite(Number(v)) && typeof v !== 'object') return Number(v); if (v && typeof v === 'object') { const r = find(v); if (r != null) return r; } } return null; };
    const left = find(me?.data ?? me);
    if (left != null && left < RESERVE + 3) return `${left} credits left, kept in reserve`;
  } catch { /* the lookups below will report any real problem */ }
  for (const { p, e } of due) {
    try {
      let d;
      const zpid = num(known[p.slug] ?? known[p.id]) ?? e?.zpid;
      if (zpid) d = await getJSON(`${root}/v1/properties/${zpid}`, { headers, tries: 2, allow: [404] });
      else d = await getJSON(`${root}/v1/properties/by-address?address=${encodeURIComponent(`${p.addr}, ${p.city}, ${p.state} ${p.zip}`)}`, { headers, tries: 2, allow: [404] });
      if (!d) { Z.by[p.id] = { miss: true, at: nowSec }; missed++; continue; }
      const k = keep(d, nowSec);
      if (!k.zpid) Z.by[p.id] = { miss: true, at: nowSec };
      else if (!sameHome(p, k)) { Z.by[p.id] = { bad: true, zpid: k.zpid, street: k.street, at: nowSec }; wrong++; console.log(`zillow: zpid ${k.zpid} is ${k.street} ${k.zip}, not ${p.addr} ${p.zip}`); continue; }
      else Z.by[p.id] = k;
      read++;
    } catch (error) {
      stopped = String(error.message).slice(0, 120);
      break; // out of credits, rate limited or the service is down: leave the rest for a later run
    }
  }
  Z.at = nowSec;
  if (stopped && !read) { Z.stopAt = nowSec; Z.stopMsg = stopped; } else { delete Z.stopAt; delete Z.stopMsg; }
  return `${read} read, ${missed} not found, ${wrong} not the same home, ${due.length - read - missed} left${stopped ? `; stopped: ${stopped}` : ''}`;
}
