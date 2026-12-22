// After each deploy: loads the live site and checks it the way a visitor would. Pages must load and carry no NaN,
// undefined or "[object Object]" in their text; tables must have rows; every data file must parse; every internal link on
// the main pages must resolve. A failure turns the workflow red, which GitHub emails to the owner. Run: node collect/smoke.mjs [base]
const BASE = (process.argv[2] ?? process.env.SITE_URL ?? 'https://algotables.github.io').replace(/\/$/, '');

// The text a visitor would see: no scripts, styles or tags.
export const visibleText = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ');

// Problems on one page's HTML, as a list of short strings.
export function checkPage(html) {
  const out = [];
  const text = visibleText(html);
  // "Infinity" is also a word in token names, so it only counts as a broken number when it sits where a number should: a whole cell, or touching a digit, $, % or a unit.
  const bad = text.match(/\bNaN\b|\bundefined\b|\[object Object\]/) ?? html.match(/<t[dh][^>]*>\s*-?Infinity\s*<\/t[dh]>/) ?? text.match(/[$\d.,-]Infinity\b|\bInfinity\s?(?:%|[KMBT]\b|ALGO\b)/);
  if (bad) out.push(`shows "${bad[0].trim()}"`);
  if (!/<h1[\s>]/.test(html)) out.push('has no heading');
  for (const m of html.matchAll(/<table[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/g)) if (!/<tr[\s>]/.test(m[2])) out.push(`table ${m[1]} is empty`);
  return out;
}

// Same-site links (relative or to the base) found in a page, as absolute URLs without hashes or queries.
export function internalLinks(html, pageUrl) {
  const found = new Set();
  for (const m of html.matchAll(/<a [^>]*href="([^"#?]+)[^"]*"/g)) {
    const href = m[1];
    if (/^(mailto:|tel:|javascript:)/.test(href)) continue;
    let u;
    try { u = new URL(href, pageUrl); } catch { continue; }
    if (u.origin === new URL(BASE).origin) found.add(u.href);
  }
  return [...found];
}

async function get(url, tries = 3, waitMs = 15_000) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
      if (r.ok) return r;
      last = new Error(`${r.status}`);
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, waitMs)); // a fresh deploy can take a moment to reach every edge
  }
  throw last;
}

async function main() {
  const problems = [];
  const llms = await (await get(`${BASE}/llms.txt`)).text();
  // llms.txt names the site by the address it was built for; read that address from its first link and test the same pages under BASE.
  const built = (llms.match(/\]\((https:\/\/[^/)]+)/) ?? [])[1] ?? BASE;
  const urls = [...new Set([...llms.matchAll(new RegExp(`${built.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^\\s,)]*`, 'g'))].map((m) => m[0].replace(built, BASE)))];
  const pages = urls.filter((u) => /\/$/.test(u));
  const files = urls.filter((u) => !/\/$/.test(u) && /\.(json|csv)$/.test(u));
  pages.unshift(`${BASE}/`);
  const checked = new Set(pages);
  const links = new Set();
  const linkedFrom = new Map();
  for (const u of [...new Set(pages)]) {
    try {
      const html = await (await get(u)).text();
      for (const p of checkPage(html)) problems.push(`${u} ${p}`);
      for (const l of internalLinks(html, u)) { links.add(l); linkedFrom.set(l, u); }
    } catch (e) { problems.push(`${u} did not load (${e.message})`); }
  }
  for (const f of files) {
    try {
      const body = await (await get(f)).text();
      if (f.endsWith('.json')) JSON.parse(body);
      else if (body.trim().split('\n').length < 2) problems.push(`${f} has no rows`);
    } catch (e) { problems.push(`${f} is not readable (${e.message})`); }
  }
  const rest = [...links].filter((l) => !checked.has(l));
  let n = 0;
  for (const l of rest) {
    if (n++ >= 300) break;
    try { await get(l, 3, 4000); } catch (e) {
      // Right after a deploy an edge can still hand out the page from before it, linking to an account that has
      // since left the lists. Only a link the current page still has is a broken one.
      const from = linkedFrom.get(l);
      const now = await get(`${from}?fresh=${Date.now()}`).then((r) => r.text()).catch(() => null);
      if (now == null || internalLinks(now, from).includes(l)) problems.push(`link ${l} on ${from} fails (${e.message})`);
    }
  }
  console.log(`checked ${checked.size} pages, ${files.length} data files, ${Math.min(rest.length, 300)} links`);
  if (problems.length) {
    console.log(problems.slice(0, 40).join('\n'));
    process.exitCode = 1;
  } else console.log('live site ok');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
