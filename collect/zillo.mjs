// Zillow's own estimates for each Lofty property, read through a data service (ZilloData) with a key kept in the repository's
// secrets (ZILLODATA_API_KEY) at https://api.zillodata.com (ZILLODATA_API_URL can override it). One lookup per property is paid for
// once and kept: a home's identity does not change, and its estimate is refreshed only monthly. Each run reads a few at most.
import { getJSON } from './lib.mjs';

const REFRESH = 30 * 86400;
const RETRY_MISS = 60 * 86400;
const PER_RUN = 8; // by address costs 3 credits, so a run spends at most about 25
const RESERVE = 25; // credits left alone, so the plan never runs dry on this site's account
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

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
    url: typeof z.propertyUrl === 'string' && z.propertyUrl.startsWith('https://www.zillow.com/') ? z.propertyUrl : null,
    at,
  };
}

export async function refreshZillo(Z, nowSec, props, key = process.env.ZILLODATA_API_KEY, base = process.env.ZILLODATA_API_URL || 'https://api.zillodata.com', known = {}) {
  if (!key || !/^https:\/\//.test(base)) return 'no key set';
  const headers = { Authorization: `Bearer ${key}` };
  const root = base.replace(/\/+$/, '');
  // null in the list of IDs means "no Zillow figures for this one": anything kept for it is dropped.
  for (const p of props ?? []) if (known[p.slug] === null) delete Z.by[p.id];
  const due = (props ?? [])
    .filter((p) => known[p.slug] !== null)
    .filter((p) => p.addr && p.city && p.state && p.zip)
    .map((p) => ({ p, e: Z.by[p.id] }))
    .filter(({ p, e }) => !e || (known[p.slug] != null && num(known[p.slug]) !== e.zpid) || (e.miss ? known[p.slug] != null || nowSec - e.at > RETRY_MISS : nowSec - e.at > REFRESH))
    .sort((a, b) => (a.e?.at ?? 0) - (b.e?.at ?? 0))
    .slice(0, PER_RUN);
  let read = 0, missed = 0, stopped = '';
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
      Z.by[p.id] = k.zpid ? k : { miss: true, at: nowSec };
      read++;
    } catch (error) {
      stopped = String(error.message).slice(0, 120);
      break; // out of credits, rate limited or the service is down: leave the rest for a later run
    }
  }
  Z.at = nowSec;
  return `${read} read, ${missed} not found, ${due.length - read - missed} left${stopped ? `; stopped: ${stopped}` : ''}`;
}
