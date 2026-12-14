// Zillow's own estimates for each Lofty property, read through a data service (ZilloData) with a key kept in the repository's
// secrets (ZILLODATA_API_KEY) and its address in a repository variable (ZILLODATA_API_URL). One lookup per property is paid for
// once and kept: a home's identity does not change, and its estimate is refreshed only monthly. Each run reads a few at most.
import { getJSON } from './lib.mjs';

const REFRESH = 30 * 86400;
const RETRY_MISS = 60 * 86400;
const PER_RUN = 25;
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

export async function refreshZillo(Z, nowSec, props, key = process.env.ZILLODATA_API_KEY, base = process.env.ZILLODATA_API_URL) {
  if (!key || !base || !/^https:\/\//.test(base)) return 'no key or address set';
  const headers = { Authorization: `Bearer ${key}` };
  const root = base.replace(/\/+$/, '');
  const due = (props ?? [])
    .filter((p) => p.addr && p.city && p.state && p.zip)
    .map((p) => ({ p, e: Z.by[p.id] }))
    .filter(({ e }) => !e || (e.miss ? nowSec - e.at > RETRY_MISS : nowSec - e.at > REFRESH))
    .sort((a, b) => (a.e?.at ?? 0) - (b.e?.at ?? 0))
    .slice(0, PER_RUN);
  let read = 0, missed = 0, stopped = '';
  for (const { p, e } of due) {
    try {
      let d;
      if (e?.zpid) d = await getJSON(`${root}/v1/properties/${e.zpid}`, { headers, tries: 2, allow: [404] });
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
