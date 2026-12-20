// Turns readings from the Financials tab of Lofty's property pages into registry/lofty-cashflow.json.
// Each input line is: <slug>|<monthly rent>|<monthly expenses>|<net monthly cash flow>|<paid to investors>|<not paying rent flag 1/0>|<tab found 1/0>
// A home that is not paying rent right now shows "Paid to investors" instead of a net figure (always $0).
// Usage: node collect/set-lofty-cashflow.mjs readings.txt 2026-12-19
import { readFile, writeFile } from 'node:fs/promises';

const [file, readOn] = process.argv.slice(2);
if (!file || !/^\d{4}-\d\d-\d\d$/.test(readOn ?? '')) throw new Error('usage: node collect/set-lofty-cashflow.mjs readings.txt YYYY-MM-DD');
const n = (v) => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const rows = {};
for (const line of (await readFile(file, 'utf8')).split('\n')) {
  const f = line.trim().split('|');
  if (f.length < 7 || f[6] !== '1') continue;
  const notPaying = f[5] === '1';
  const net = notPaying ? 0 : n(f[3]);
  if (net == null) continue;
  rows[f[0]] = { rent: n(f[1]), exp: n(f[2]), pay: net, notPaying };
}
const out = {
  _about: "What each Lofty property's own page shows under Financials (monthly rent, monthly expenses, and the net cash flow, or $0 paid to investors when it is not paying rent right now), read by hand one page at a time on the date below. The collector applies this file and makes no requests.",
  readOn,
  rows,
};
await writeFile(new URL('../registry/lofty-cashflow.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(rows).length} properties, ${Object.values(rows).filter((r) => r.notPaying).length} not paying, read ${readOn}`);
