// Zillow's own estimates for each Lofty property, read by hand from Zillow's pages (never by a service or a timer) and kept in
// registry/zillow-readings.json, with each property's ID in registry/zillow-zpids.json and the address check in
// registry/zillow-checked.json. This applies those files to the stored figures each run; it makes no requests.
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

export const emptyZillo = () => ({ at: null, by: {} });

export function refreshZillo(Z, nowSec, props, known = {}, checked = {}, readings = {}) {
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
  // Figures read by hand from Zillow's own pages.
  const readAt = Date.parse(readings.readOn ?? '') / 1000;
  for (const p of props ?? []) {
    const r = readings.rows?.[p.slug];
    const c = checked[p.slug];
    if (!r || !c || !['ok', 'differs'].includes(c.as) || r.zpid !== num(known[p.slug]) || !(readAt > 0)) continue;
    const e = Z.by[p.id];
    if (e?.zpid === r.zpid && e.at >= readAt && !r.force) continue;
    Z.by[p.id] = { zpid: r.zpid, zest: r.zest ?? null, rentZ: r.rent ?? null, chk: 2, url: `https://www.zillow.com/homedetails/${r.zpid}_zpid/`, at: readAt, note: c.as === 'differs' ? c.zillow : undefined };
  }
  Z.at = nowSec;
  return 'applied';
}
