// Turns a list of readings from Lofty's property pages into registry/lofty-yields.json.
// Each input line is: <property slug> <average yield %> <current yield %>   (the slug may contain spaces).
// Usage: node collect/set-lofty-yields.mjs readings.txt 2026-12-19
import { readFile, writeFile } from 'node:fs/promises';

const [file, readOn] = process.argv.slice(2);
if (!file || !/^\d{4}-\d\d-\d\d$/.test(readOn ?? '')) throw new Error('usage: node collect/set-lofty-yields.mjs readings.txt YYYY-MM-DD');
const rows = {};
for (const line of (await readFile(file, 'utf8')).split('\n')) {
  const m = line.trim().match(/^(.+?) ([\d.]+) ([\d.]+)$/);
  if (!m) continue;
  rows[m[1]] = { avg: Number(m[2]), cur: Number(m[3]) };
}
const out = {
  _about: "Average and current rental yield shown on each Lofty property's own page, read by hand one page at a time (never by a timer or service) on the date below. The collector applies this file and makes no requests.",
  readOn,
  rows,
};
await writeFile(new URL('../registry/lofty-yields.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(rows).length} properties, read ${readOn}`);
