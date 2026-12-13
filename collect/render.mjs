// Static HTML for every page, plus the data files. No framework: plain strings, escaped.
import { cp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeOut, toCSV } from './lib.mjs';
import { WINDOWS, PAGE_TOP, HOLDER_PAGES_TOP, BURN } from './tokens.mjs';
import { PAGE_TOP as APP_PAGE_TOP, appAddress } from './apps.mjs';
import { buildAccountPages, labelOf, MIN_CHANGE } from './accounts.mjs';
import { LOAN_APPS } from './liquidations.mjs';
import { MIN_BUSY, MIN_USUAL } from './movers.mjs';
import { RETI_REGISTRY, RETI_SITE } from './reti.mjs';
import { XALGO_APP, TALGO_APP, USDC as USDC_ID, TARDLY_POOL, TARDLY_APP } from './staking.mjs';
import { FLOW_ASSETS } from './flows.mjs';

const GA_ID = 'G-06STK04RPZ';
const REPO = 'https://github.com/algotables/algotables.github.io';
const TIP_ADDRESS = 'AT5FZJ3SMNUA5EBVFB65TJ4T4T6KJZUFTXQFRXITQKXFBIGHJLPETATYUM';
// Chain links go to Lora, the Algorand Foundation's open-source explorer.
const LORA = 'https://lora.algokit.io/mainnet';
const lora = {
  account: (address) => `${LORA}/account/${address}`,
  app: (id) => `${LORA}/application/${id}`,
  asset: (id) => `${LORA}/asset/${id}`,
  block: (round) => `${LORA}/block/${round}`,
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.googletagmanager.com",
  "connect-src 'self' https://mainnet-api.4160.nodely.dev https://mainnet-idx.4160.nodely.dev https://api.nf.domains https://api.coingecko.com https://data-api.binance.vision wss://data-stream.binance.vision https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com",
  "style-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
// Each asset's URL carries a hash of its contents, so a browser holding an old copy fetches the new one
// as soon as a deploy changes it (GitHub Pages lets browsers cache files for 10 minutes).
const assetUrl = (() => {
  const versions = {};
  for (const name of ['style.css', 'app.js', 'ga.js', 'theme.js']) {
    versions[name] = createHash('sha256').update(readFileSync(new URL(`./assets/${name}`, import.meta.url))).digest('hex').slice(0, 10);
  }
  return (root, name) => `${root}assets/${name}?v=${versions[name]}`;
})();
// Recommended links in the header, from registry/promos.json (set "show" to put one up).
// Only https links are used.
const PROMOS = JSON.parse(readFileSync(new URL('../registry/promos.json', import.meta.url), 'utf8'));
function promoBar() {
  const shown = PROMOS.promos.filter((p) => p.show && /^https:\/\//.test(p.url ?? ''));
  if (!shown.length) return '';
  return `<div class="promos"><span class="promo-label">${esc(PROMOS.label)}</span>${shown.map((p) => `<a class="promo" href="${esc(p.url)}" rel="noopener sponsored"><strong>${esc(p.name)}</strong> ${esc(p.text)}</a>`).join('')}</div>`;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => v != null && Number.isFinite(v);
const fmt = (digits) => new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
const n0 = (v) => (ok(v) ? fmt(0).format(v) : '—');
const n1 = (v) => (ok(v) ? fmt(1).format(v) : '—');
const n2 = (v) => (ok(v) ? fmt(2).format(v) : '—');
const n4 = (v) => (ok(v) ? fmt(4).format(v) : '—');
const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const compact = (v) => (ok(v) ? compactFmt.format(v) : '—');
const usd = (v) => (ok(v) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(v) : '—');
// Near 100% a share gets two decimals, and anything short of the whole never rounds up to 100.
const pct = (v, digits = 1) => {
  if (!ok(v)) return '—';
  if (v < 1 && v >= 0.99) {
    const two = (v * 100).toFixed(2);
    return `${Number(two) >= 100 ? '99.99' : two}%`;
  }
  return `${(v * 100).toFixed(digits)}%`;
};
// Shares of a total: one decimal, two when small, and "<0.01%" rather than a misleading zero.
const share = (v) => (!ok(v) ? '—' : v >= 0.001 ? pct(v, 1) : v >= 0.0001 ? pct(v, 2) : v > 0 ? '<0.01%' : '0%');
const short = (address) => `${address.slice(0, 5)}…${address.slice(-4)}`;
const monthLabel = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} '${key.slice(2, 4)}`;
const utc = (sec) => new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
// Long NFD names may break after a dot, so a narrow window can still fit the whole table.
// An account links to its page here if it has one: validators, large holders, top token holders and accounts
// in a move of 1M or more. Any other, like a smaller account on Flows, opens the live lookup.
let ACCOUNT_PAGES = new Set();
export const accountHref = (address, root) => (ACCOUNT_PAGES.has(address) ? `${root}account/${address}/index.html` : `${root}lookup/index.html?address=${address}`);
// The commit the pages were built from. Each page carries it, and data/version.json names the one being
// served now, so an open page can tell a new version has gone live (app.js).
let BUILD = null;
// Réti pools are app accounts named by the chain for their validator; validators holding stake have a page.
let RETI_POOLS = new Map();
let RETI_PAGES = new Set();
// Accounts of the other ways to stake (xALGO, tALGO, dualSTAKE, Pact): { name, note, about }. Valar's delegators
// are people's own accounts and are never named.
let STAKERS = new Map();
const retiHref = (id, root) => (RETI_PAGES.has(id) ? `${root}stake/reti/${id}/index.html` : `${RETI_SITE}/validators/${id}`);
const stakerOf = (address) => {
  const pool = RETI_POOLS.get(address);
  if (pool && address === TARDLY_POOL) return { name: 'Tardly', note: `no-loss lottery, Réti pool ${pool.pool}`, pool };
  return pool ? { name: pool.name, note: `Réti pool ${pool.pool}`, pool } : STAKERS.get(address) ?? null;
};
const stakerTitle = (x) => `${x.name}, ${x.pool ? `pool ${x.pool.pool}` : x.note}`;
const accountLink = (address, name, root) => {
  const staker = stakerOf(address);
  const label = name || staker ? null : labelOf(address);
  if (label) return `<a class="addr name" href="${accountHref(address, root)}" title="Label from ${esc(label.source)}">${esc(label.label)}</a><span class="addr muted sub">${short(address)} · label</span>`;
  const shown = name ?? staker?.name;
  return shown
    ? `<a class="addr name" href="${accountHref(address, root)}">${esc(shown).replaceAll('.', '.<wbr>')}</a><span class="addr muted sub">${short(address)}${staker ? ` · ${esc(staker.note)}` : ''}</span>`
    : `<a class="addr" href="${accountHref(address, root)}">${short(address)}</a>`;
};

// Links point at the folder, not its index.html: GitHub Pages serves the same page at both, and the
// shorter address is the one people copy and share. Links to other sites are left alone.
const cleanLinks = (html) => html.replace(/href="([^"]*?)index\.html(?=[?#"])/g, (m, path) => (/^([a-z]+:|\/\/)/i.test(path) ? m : `href="${path || './'}`));

function page({ title, description, depth, active, body, meta, root }) {
  const r = root ?? '../'.repeat(depth);
  const links = [
    ['quantum/index.html', 'Quantum'],
    ['security-budget/index.html', 'Validation'],
    ['stake/index.html', 'Stake'],
    ['tokens/index.html', 'Tokens'],
    ['apps/index.html', 'Apps'],
    ['accounts/index.html', 'Accounts'],
    ['flows/index.html', 'Flows'],
    ['movers/index.html', 'Movers'],
    ['markets/index.html', 'Markets'],
    ['technicals/index.html', 'Technicals'],
    ['lending/index.html', 'Lending'],
    ['bonfire/index.html', 'Bonfire'],
    ['methodology/index.html', 'Method'],
  ]
    .map(([href, label]) => `<a href="${r}${href}"${label === active || (label === 'Lending' && active === 'Liquidations') ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');
  const stale = meta.lastTime && meta.now - meta.lastTime > 3 * 3600
    ? `<p class="notice">The newest block here is from ${utc(meta.lastTime)}. Updates are behind; numbers below are the latest that passed checks.</p>`
    : '';
  return cleanLinks(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="icon" href="${r}assets/favicon.svg" type="image/svg+xml">
<script src="${assetUrl(r, 'theme.js')}"></script>
<link rel="stylesheet" href="${assetUrl(r, 'style.css')}">
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
<script src="${assetUrl(r, 'ga.js')}"></script>
<script src="${assetUrl(r, 'app.js')}" defer></script>
</head>
<body${BUILD ? ` data-build="${BUILD}"` : ''}${meta.generatedAt ? ` data-generated="${esc(meta.generatedAt)}"` : ''} data-root="${r}">
<header class="top"><div class="wrap bar"><a class="brand" href="${r}index.html"${active === 'Home' ? ' aria-current="page"' : ''}><img src="${r}assets/favicon.svg" alt="" width="30" height="30"><span>ALGO Tables</span></a>
<div class="site-search" role="search" data-root="${r}">
<input type="search" placeholder="Search accounts, tokens, projects" aria-label="Search accounts, tokens, projects and apps, or look up any address or NFD" autocomplete="off" spellcheck="false">
<ul class="results" hidden></ul>
</div>
<nav aria-label="Main">${links}</nav></div></header>${promoBar() ? `<div class="wrap promos-wrap">${promoBar()}</div>` : ''}
<main class="wrap">
${stale}${body}
</main>
<footer class="wrap foot">
<p>Chain data through round ${n0(meta.round)}${meta.lastTime ? ` (${utc(meta.lastTime)})` : ''}, refreshed about every 15 minutes from Algorand blocks, asset transfers and app calls via Nodely's free API. <a href="${r}methodology/index.html">How the numbers are made</a> · <a href="${r}data/index.html">Data</a> · <a href="${r}status/index.html">Data status</a> · <a href="${REPO}">Code</a></p>
<p>ALGO Tables is independent and free. Tips go to <a href="https://app.nf.domains/name/algotables.algo">algotables.algo</a>.</p>
</footer>
</body>
</html>
`);
}

// A page's opening banner: what it is in one proud line, and the strongest true numbers on it. The h1 stays the page's name.
const pageHero = (kicker, title, tagline, stats = []) => {
  const list = stats.filter((x) => x && x[0] && x[0] !== '—');
  return `<section class="phero"><p class="kicker">${esc(kicker)}</p><h1>${title}</h1><p class="tagline">${tagline}</p>${list.length ? `<div class="pstats">${list.map(([v, l, n]) => `<div class="ps"><span class="bv">${v}</span><span class="bl">${esc(l)}</span>${n ? `<span class="bn">${esc(n)}</span>` : ''}</div>`).join('')}</div>` : ''}</section>`;
};
const xcard = (icon, title, href, blurb, stat) =>
  `<a class="xcard" href="${href}index.html"><span class="xi" aria-hidden="true">${icon}</span><span class="xa" aria-hidden="true">→</span><span class="xt">${title}</span><span class="xd">${esc(blurb)}</span>${stat ? `<span class="xs">${stat}</span>` : ''}</a>`;
const big = (value, label, note, href) =>
  `<a class="big" href="${href}"><span class="bv">${value}</span><span class="bl">${esc(label)}</span><span class="bn">${esc(note)}</span></a>`;
// A fee in dollars, with enough digits to show how small it is: $0.00011.
const feeUsd = (v) => (ok(v) ? `$${v >= 0.01 ? v.toFixed(3) : v.toFixed(5).replace(/0+$/, '')}` : '—');
const tile = (label, value, note = '') =>
  `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${value}</div>${note ? `<div class="note">${note}</div>` : ''}</div>`;

// The name column (the first, or the one after the rank) stays in view while the rest scrolls sideways.
// Phones show only the columns not marked phone: false, with a button above the table for the rest.
// A table given star (row -> "a:ADDRESS", "t:ID"…) gets a star beside each name and a watchlist button.
// A long one shows its first 100 rows, with a button under it for the rest; sorting, its find box and the
// watchlist still reach every row, so the hidden ones are never out of reach.
const LONG = 150;
export function table(id, columns, rows, { rowKey, sorted, sortable = true, star } = {}) {
  const pin = columns[0]?.label === '#' ? 1 : 0;
  const cls = (c, i, cell) => {
    const list = [c.num ? 'num' : '', i === pin ? 'pin' : '', c.phone === false ? 'wide' : '', cell && c.wrap ? 'long' : ''].filter(Boolean);
    return list.length ? ` class="${list.join(' ')}"` : '';
  };
  const head = columns
    .map((c, i) => `<th scope="col"${cls(c, i, false)}${c.num ? ' data-type="num"' : ''}${sortable ? ` data-key="${esc(c.key)}"` : ''}${sorted?.key === c.key ? ` aria-sort="${sorted.dir}"` : ''}>${esc(c.label)}</th>`)
    .join('');
  const body = rows
    .map((row) => {
      const cells = columns
        .map((c, i) => {
          const value = c.value ? c.value(row) : row[c.key];
          const shown = c.html ? c.html(row) : esc(c.fmt ? c.fmt(value, row) : value ?? '—');
          // What a click on the header sorts by: the number itself, or a column's own key when its text
          // doesn't sort the way it reads (months by name, periods, times shown without the year).
          const key = !sortable ? undefined : c.sort ? c.sort(row) : c.num ? (ok(value) ? value : '') : undefined;
          const sortValue = key === undefined ? '' : ` data-v="${esc(String(key))}"`;
          const starred = star && i === pin ? `<button class="star" aria-label="Star" data-w="${esc(star(row))}"></button>` : '';
          const tone = c.tone && ok(value) && value !== 0 ? (value > 0 ? ' up' : ' down') : '';
          return `<td${cls(c, i, true).replace(/^( class="[^"]*)?"?$/, (m) => (tone ? (m ? m.slice(0, -1) + tone + '"' : ` class="${tone.trim()}"`) : m))}${sortValue}>${starred}${shown}</td>`;
        })
        .join('');
      const key = rowKey ? ` data-k="${esc(rowKey(row))}"` : '';
      return `<tr${row.partial ? ' class="partial"' : row.mark ? ' class="mark"' : ''}${key}>${cells}</tr>`;
    })
    .join('\n');
  const more = columns.some((c) => c.phone === false) ? `<button type="button" class="all-cols" aria-pressed="false" data-n="${columns.length}">All ${columns.length} columns</button>` : '';
  const watch = star ? `<button type="button" class="watch-filter" data-for="${id}" aria-pressed="false">★ Watchlist</button>` : '';
  const long = rows.length > LONG;
  const classes = [sortable ? 'sortable' : '', long ? 'collapsed' : ''].filter(Boolean).join(' ');
  const all = long ? `<button type="button" class="show-all" data-for="${id}" data-n="${n0(rows.length)}" aria-expanded="false">Show all ${n0(rows.length)}</button>` : '';
  return `${watch}${more}<div class="card"><table id="${id}"${classes ? ` class="${classes}"` : ''}><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table></div>${all}`;
}

function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(raw));
  const n = raw / power;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * power;
}

// One series, so no legend: the title names it. Thin columns, rounded data end, square at the baseline.
// Partial periods are lighter, a period without a value leaves a gap, and the newest whole one can be labelled.
export function barChart({ rows, value, xLabel, tip, aria, caption, labelLast = true, fmt = compact }) {
  const W = 720;
  const H = 260;
  const L = 56;
  const R = 16;
  const T = 24;
  const B = 36;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const max = Math.max(1, ...rows.map(value).filter(ok));
  const step = Math.max(1, niceStep(max / 4)); // counts and amounts in these charts are never fractions of one
  const top = Math.ceil(max / step) * step;
  const y = (v) => T + plotH - (v / top) * plotH;
  const band = plotW / rows.length;
  const barW = Math.max(4, Math.min(24, band - 2));
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  const grid = ticks
    .map((v) => `<line class="${v === 0 ? 'axis' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="tick" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`)
    .join('');
  const lastFull = [...rows].reverse().find((r) => !r.partial && ok(value(r)));
  // The last whole column's value, drawn after every column so none covers it, and raised above the tallest
  // column under its width, so in a crowded chart it doesn't sit on its neighbours. It stays inside the plot,
  // and when it had to rise, a thin line runs down to its column.
  let valueLabel = '';
  if (labelLast && lastFull) {
    const i = rows.indexOf(lastFull);
    const text = fmt(value(lastFull));
    const half = (text.length * 7.4) / 2 + 3;
    const own = L + band * i + band / 2;
    const cx = Math.min(Math.max(own, L + half), W - R - half);
    const under = rows.filter((r, k) => ok(value(r)) && Math.abs(L + band * k + band / 2 - cx) <= half + band / 2).map(value);
    const yLabel = Math.max(14, y(Math.max(...under)) - 8);
    const yColumn = y(value(lastFull));
    const leader = yColumn - yLabel > 16 ? `<line class="leader" x1="${own.toFixed(1)}" x2="${own.toFixed(1)}" y1="${(yLabel + 4).toFixed(1)}" y2="${(yColumn - 3).toFixed(1)}"/>` : '';
    valueLabel = `${leader}<text class="label" x="${cx.toFixed(1)}" y="${yLabel.toFixed(1)}" text-anchor="middle">${text}</text>`;
  }
  const bars = rows
    .map((r, i) => {
      const v = value(r);
      const cx = L + band * i + band / 2;
      const x = cx - barW / 2;
      let column = '';
      if (ok(v) && v > 0) {
        const yTop = y(v);
        const height = T + plotH - yTop;
        const rr = Math.min(4, height, barW / 2);
        const f = (v) => Number(v.toFixed(1));
        column = `<path d="M${f(x)},${T + plotH}v${f(-(height - rr))}q0,${f(-rr)} ${f(rr)},${f(-rr)}h${f(barW - 2 * rr)}q${f(rr)},0 ${f(rr)},${f(rr)}v${f(height - rr)}z"/>`;
      }
      const label = xLabel(r, i);
      const xText = label ? `<text class="tick" x="${cx.toFixed(1)}" y="${H - B + 20}" text-anchor="middle">${esc(label)}</text>` : '';
      return `<g class="bar${r.partial ? ' partial' : ''}"><title>${esc(tip(r))}</title><path class="hit" d="M${(L + band * i).toFixed(1)},${T}h${band.toFixed(1)}v${plotH}h-${band.toFixed(1)}z"/>${column}</g>${xText}`;
    })
    .join('');
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${bars}${valueLabel}</svg><figcaption>${caption}</figcaption></figure>`;
}

// A line for one series on the same columns as barChart above it (same margins), so the days line up.
// Its own axis from its own range, in its own chart: two measures are never put on one axis.
export function lineChart({ rows, value, xLabel, tip, aria, caption, format }) {
  const W = 720;
  const H = 180;
  const L = 56;
  const R = 16;
  const T = 16;
  const B = 30;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const vals = rows.map(value).filter(ok);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const step = niceStep(Math.max(hi - lo, hi / 20) / 3);
  const bottom = Math.max(0, Math.floor(lo / step) * step);
  const top = Math.ceil(hi / step) * step;
  const y = (v) => T + plotH - ((v - bottom) / (top - bottom)) * plotH;
  const band = plotW / rows.length;
  const x = (i) => L + band * i + band / 2;
  const ticks = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);
  const grid = ticks.map((v) => `<line class="${v === bottom ? 'axis' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="tick" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${format(v)}</text>`).join('');
  // A gap in the data breaks the line instead of joining across it.
  let path = '';
  let pen = false;
  rows.forEach((r, i) => {
    const v = value(r);
    if (!ok(v)) {
      pen = false;
      return;
    }
    path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const hits = rows.map((r, i) => `<g class="bar"><title>${esc(tip(r))}</title><path class="hit" d="M${(L + band * i).toFixed(1)},${T}h${band.toFixed(1)}v${plotH}h-${band.toFixed(1)}z"/></g>`).join('');
  const xs = rows.map((r, i) => (xLabel(r, i) ? `<text class="tick" x="${x(i).toFixed(1)}" y="${H - B + 20}" text-anchor="middle">${esc(xLabel(r, i))}</text>` : '')).join('');
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}<path class="line" d="${path}"/>${hits}${xs}</svg><figcaption>${caption}</figcaption></figure>`;
}

// The same months in dollars at each day's ALGO price: the months with a price for every day.
function monthlyUsdChart(monthly) {
  const rows = monthly.filter((r) => r.payoutUsd != null).slice(-24);
  if (rows.length < 3) return '';
  const every = rows.length > 12 ? 3 : 1;
  return barChart({
    rows,
    value: (r) => r.payoutUsd,
    xLabel: (r, i) => (i % every === 0 || (i === rows.length - 1 && i % every >= 2) ? monthLabel(r.month) : ''),
    tip: (r) => `${monthLabel(r.month)}: $${n0(r.payoutUsd)} paid to validators, $${n0(r.feesUsd)} in fees${r.partial ? ' (partial month)' : ''}`,
    aria: 'Dollars paid to validators each month',
    labelLast: true,
    fmt: (v) => `$${compact(v)}`,
    caption: "The same payouts in dollars, each day's ALGO paid at that day's price. When the price falls, the same ALGO is worth less as security. Lighter columns are partial months.",
  });
}

function monthlyChart(monthly) {
  const rows = monthly.slice(-24);
  if (rows.length < 2) return '';
  const every = rows.length > 12 ? 3 : 1;
  return barChart({
    rows,
    value: (r) => r.payout,
    // Every `every`th month, plus the newest month when it sits at least two columns past the last label.
    xLabel: (r, i) => (i % every === 0 || (i === rows.length - 1 && i % every >= 2) ? monthLabel(r.month) : ''),
    tip: (r) => `${monthLabel(r.month)}: ${n0(r.payout)} ALGO paid to validators, ${n0(r.fees)} ALGO collected in fees${r.partial ? ' (partial month)' : ''}`,
    aria: 'ALGO paid to validators each month',
    caption: 'ALGO paid to validators each month. Lighter columns are partial months; hover a column for its fees. The table below has every value.',
  });
}

const dayLabel = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

// A token's transfers with range buttons: days for up to a year, months for All. Each range is drawn when the site is built.
function dailyChart(daily, monthly) {
  const days = daily.filter((r) => ok(r.transfers)).length;
  if (days < 2) return '';
  const ranges = [['7', '7 days', 7], ['30', '30 days', 30], ['60', '60 days', 60], ['90', '90 days', 90], ['180', '180 days', 180], ['365', '1 year', 365], ['all', 'All', null]];
  const draw = ([key, , n]) => {
    if (n == null) {
      if ((monthly ?? []).length < 2) return '';
      const last = monthly.at(-1).month;
      return barChart({
        rows: monthly,
        value: (r) => r.n,
        xLabel: (r) => (r.month.endsWith('-01') && (monthly.length <= 48 || r.month.slice(5) === '01') ? r.month.slice(0, 4) : ''),
        tip: (r) => `${MONTHS[Number(r.month.slice(5)) - 1]} ${r.month.slice(0, 4)}${r.month === last ? ' so far' : ''}: ${n0(r.n)} transfers`,
        aria: 'Transfers each month',
        labelLast: false,
        caption: 'Transfers each month since the first one collected. A month with days not collected yet adds up only the days we have. Hover a column for its number.',
      });
    }
    const rows = daily.slice(-(n + (daily.at(-1)?.partial ? 1 : 0)));
    if (rows.filter((r) => ok(r.transfers)).length < 2) return '';
    return barChart({
      rows,
      value: (r) => r.transfers,
      xLabel: (r, i) => (n <= 7 ? dayLabel(r.day) : n <= 31 ? (i % 7 === 0 ? dayLabel(r.day) : '') : r.day.endsWith('-01') || (n <= 60 && r.day.endsWith('-15')) ? dayLabel(r.day) : ''),
      tip: (r) => (ok(r.transfers) ? `${dayLabel(r.day)}${r.partial ? ' so far' : ''}: ${n0(r.transfers)} transfers, ${n0(r.wallets)} active wallets` : `${dayLabel(r.day)}: not collected yet`),
      aria: `Transfers each day, last ${n} days`,
      labelLast: false, // its label would sit against today's column
      caption: `Transfers each UTC day for the last ${n} days. The lighter column is today so far; hover a column for its active wallets. Days not collected yet are blank.`,
    });
  };
  const figs = ranges.map((x) => [x, draw(x)]).filter(([, h]) => h);
  const def = figs.some(([x]) => x[0] === '90') ? '90' : figs.at(-1)[0][0];
  const buttons = figs.map(([[key, label]]) => `<button type="button" data-group="tok" data-r="${key}"${key === def ? ' aria-pressed="true"' : ''}>${label}</button>`).join('');
  return `<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>\n${figs.map(([[key], h]) => `<div class="range" data-group="tok" data-r="${key}"${key === def ? '' : ' hidden'}>${h}</div>`).join('\n')}`;
}


function coverageNote(meta) {
  if (meta.historyDone) return '';
  return `<p class="notice">History is still filling in: data now starts ${esc(meta.oldestDay)} and reaches back to January 2025 as the collector works through older blocks (${pct(meta.historyProgress, 0)} done). Totals for earlier periods appear once they're covered.</p>`;
}

function homePage({ sb, stake, tokens, apps, largest, reti, ways, flows, liquidations, movers, lending, markets, technicals, health, quantum, burnList, meta }) {
  const h = sb.headline;
  const s = stake.summary;
  // Each kind of large move over a window: how many, and how much moved.
  const moved = (f, w, label) => tile(`${label}, last ${w === '24h' ? '24 hours' : '30 days'}`, n0(f.windows[w].moves), `${compact(f.windows[w].amount)} ${f.unit}`);
  const body = `
<section class="hero">
<p class="kicker">LIVE FROM THE CHAIN · ROUND ${n0(meta.round)}</p>
<h1>Final in one block. Fractions of a cent. Quantum-ready today.</h1>
<p class="lede">${ok(h.blockTime) ? `Algorand settles a block every ${n1(h.blockTime)} seconds, ` : 'Algorand settles every block for good, '}charges ${ok(h.feePerTxn) && ok(h.priceUsd) ? `about ${feeUsd(h.feePerTxn * h.priceUsd)} a transaction` : 'next to nothing a transaction'}, and is already signing with post-quantum Falcon on mainnet. Don't take our word for it: every number here is counted straight from the chain every 15 minutes, every page says how, and every table downloads as CSV or JSON.</p>
<div class="cta"><a class="btn primary" href="quantum/index.html">See post-quantum Algorand live <span aria-hidden="true">→</span></a><a class="btn" href="security-budget/index.html">What validators earn</a></div>
<div class="bigstats">
${ok(h.blockTime) ? big(`${n1(h.blockTime)} s`, 'A new block, again and again', 'final the moment it lands', 'security-budget/index.html') : ''}
${ok(h.feePerTxn) && ok(h.priceUsd) ? big(feeUsd(h.feePerTxn * h.priceUsd), 'To send a transaction', `${n4(h.feePerTxn)} ALGO on average, last ${h.windowDays} days`, 'security-budget/index.html') : ''}
${ok(h.txns30) ? big(compact(h.txns30), 'Transactions, last 30 days', 'all settled on one chain', 'security-budget/index.html') : ''}
${ok(s.onlineStake) ? big(`${compact(s.onlineStake)} ALGO`, 'Online and securing the chain', `${n0(s.proposers30)} accounts proposed blocks in ${s.windowDays.d30} days`, 'stake/index.html') : ''}
${quantum ? big(n0(quantum.windows['24h'].transactions), 'Post-quantum transactions, last 24 hours', `${n0(quantum.windows['24h'].accounts)} accounts signing with Falcon`, 'quantum/index.html') : ''}
${lending?.stables?.total ? big(usd(lending.stables.total), 'In stablecoins on Algorand', 'USDC, USDt and more', 'lending/index.html') : ''}
</div>
</section>
<h2 class="explore-head">Explore Algorand</h2>
<p class="lede">Twelve ways into the chain. Every one is live, sourced and downloadable.</p>
<div class="explore">
${xcard('⚛️', 'Quantum', 'quantum/', 'Post-quantum Falcon signing, live on mainnet.', quantum ? `${n0(quantum.windows['24h'].transactions)} Falcon transactions today` : '')}
${xcard('🛡️', 'Validation', 'security-budget/', 'What validators earn for securing every block.', ok(h.payout30) ? `${compact(h.payout30)} ALGO paid in ${h.windowDays} days` : '')}
${xcard('⚡', 'Stake', 'stake/', 'Everyone proposing blocks, and every way to stake.', ok(s.onlineStake) ? `${compact(s.onlineStake)} ALGO online` : '')}
${xcard('🪙', 'Tokens', 'tokens/', 'The most active tokens, from the last hour to all time.', '')}
${xcard('🧩', 'Apps', 'apps/', 'What people are building and using on Algorand.', '')}
${xcard('🐋', 'Accounts', 'accounts/', 'The biggest ALGO balances, and how much is online.', '')}
${xcard('🌊', 'Flows', 'flows/', 'Large ALGO and USDC payments, with names on them.', flows ? `${n0(flows.algo.windows['24h'].moves)} large payments today` : '')}
${xcard('🚀', 'Movers', 'movers/', "What's heating up right now.", '')}
${xcard('📈', 'Markets', 'markets/', "ALGO's price against the biggest coins.", '')}
${xcard('🔬', 'Technicals', 'technicals/', 'Ranges, RSI and moving averages, plainly read.', '')}
${xcard('🏦', 'Lending', 'lending/', 'Folks Finance pools, rates and balances.', lending ? `${usd(lending.totals.deposits)} deposited` : '')}
${xcard('🔥', 'Bonfire', 'bonfire/', 'Burned for good at the ARC-54 address.', burnList ? `${n0(burnList.valueAlgo)} ALGO burned` : '')}
</div>
<h2><a href="quantum/index.html">Quantum</a></h2>
<p>Algorand isn't waiting for the quantum era. Accounts are signing with Falcon, a post-quantum signature scheme, on mainnet right now: every transaction and account, counted from the chain.</p>
${quantum ? `<div class="tiles">
${tile('Falcon transactions', n0(quantum.windows['24h'].transactions), 'last 24 hours')}
${tile('Falcon transactions', n0(quantum.windows['7d'].transactions), 'last 7 days')}
${tile('Falcon accounts', n0(quantum.windows['24h'].accounts), 'active in the last 24 hours')}
${tile('Falcon accounts', n0(quantum.windows['30d'].accounts), 'active in the last 30 days')}
</div>
<p class="downloads"><a href="quantum/index.html">Daily counts and the busiest accounts</a></p>` : '<p class="muted">Collecting the first days.</p>'}
<h2><a href="security-budget/index.html">Validation</a></h2>
<p>Every block pays the people who secure Algorand, round the clock. Watch the millions of ALGO that flow to validators.</p>
<div class="tiles">
${tile(`Paid to validators, last ${h.windowDays} days`, `${compact(h.payout30)} ALGO`, h.priceUsd ? `about ${usd(h.payout30 * h.priceUsd)}` : '')}
${tile('Bonus per block', ok(h.bonusNow) ? `${n2(h.bonusNow)} ALGO` : '—', ok(h.bonusAtEnd) ? `about ${n2(h.bonusAtEnd)} by the end of January 2028` : '')}
</div>
<h2><a href="stake/index.html">Stake</a></h2>
<p>Billions of ALGO are online and securing the chain. Every account that proposed a block in the last 90 days is here, with how its blocks compare with its stake.</p>
<div class="tiles">
${tile('Online stake', `${compact(s.onlineStake)} ALGO`)}
${tile(`Accounts proposing, last ${s.windowDays.d30} days`, n0(s.proposers30))}
</div>
${ways ? `<p class="links">Not running a node? <a href="stake/ways/index.html">Compare the ways to stake</a>${reti?.rows.length ? `, or <a href="stake/reti/index.html">Réti's ${n0(reti.rows.length)} validators</a>` : ''}.</p>` : ''}
<h2><a href="tokens/index.html">Tokens</a></h2>
<p>Algorand is busy. The most active tokens by transfers, from the last hour to all time, with a page for each of the busiest: activity day by day, largest holders and settings.</p>
${tokens ? table('home-tokens', tokenColumns('24h', tokenLinker('', pageSet(tokens))).filter((c) => c.key !== 'share'), tokens.windows['24h'].rows.slice(0, 5), { sorted: { key: 'transfers', dir: 'descending' } }) + `<p class="downloads">Last 24 hours. <a href="tokens/index.html">All tokens and windows</a></p>` : '<p class="muted">Collecting the first day of transfers.</p>'}
<h2><a href="apps/index.html">Apps</a></h2>
<p>What people are building and using on Algorand: the apps with the most wallets behind them, grouped into projects.</p>
${apps ? table('home-apps', projectColumns(apps, '24h', '').filter((c) => c.key !== 'share'), apps.windows['24h'].projectRows.slice(0, 5), { sorted: { key: 'wallets', dir: 'descending' } }) + `<p class="downloads">Last 24 hours. <a href="apps/index.html">All projects, apps and windows</a></p>` : '<p class="muted">Collecting the first days of app calls.</p>'}
<h2><a href="accounts/index.html">Accounts</a></h2>
<p>The biggest believers: the largest ALGO balances, and how much of each is online securing the chain.</p>
${largest ? table('home-accounts', accountColumns(largest, '').filter((c) => ['rank', 'address', 'algo', 'share', 'status'].includes(c.key)), largest.rows.slice(0, 5), { sorted: { key: 'algo', dir: 'descending' } }) + `<p class="downloads"><a href="accounts/index.html">Every account over ${compact(largest.min)} ALGO</a></p>` : '<p class="muted">Listing the largest accounts.</p>'}
<h2><a href="flows/index.html">Flows</a></h2>
<p>Real money moving on Algorand: every payment of 100,000 ALGO or more, and every transfer of 100,000 USDC or more, with exchanges, the Foundation, staking contracts and apps named.</p>
${flows ? `<div class="tiles">
${moved(flows.algo, '24h', 'Large ALGO payments')}
${moved(flows.algo, '30d', 'Large ALGO payments')}
${flows.usdc ? `${moved(flows.usdc, '24h', 'Large USDC transfers')}
${moved(flows.usdc, '30d', 'Large USDC transfers')}` : ''}
</div>
<p class="downloads"><a href="flows/index.html">ALGO payments</a> · <a href="flows/usdc/index.html">USDC transfers</a></p>` : '<p class="muted">Collecting the first large payments.</p>'}
<h2><a href="movers/index.html">Movers</a></h2>
<p>What's heating up on Algorand: wallets active in the last 24 hours against the average day of the last 30.</p>
${movers && (movers.tokens.up.length || movers.projects.up.length) ? `${movers.tokens.up.length ? `<h3>Tokens</h3>\n${table('home-mv-tokens', moverColumns((x, root) => tokenLinker(root, pageSet(tokens))(x), '').filter((c) => c.key !== 'usual'), movers.tokens.up.slice(0, 5), { sorted: { key: 'now', dir: 'descending' } })}` : ''}${movers.projects.up.length ? `<h3>Projects</h3>\n${table('home-mv-projects', moverColumns((x, root) => projectLink(apps, x, '24h', root), '').filter((c) => c.key !== 'usual'), movers.projects.up.slice(0, 5), { sorted: { key: 'now', dir: 'descending' } })}` : ''}
<p class="downloads"><a href="movers/index.html">All movers, up and down</a></p>` : '<p class="muted">Needs a month of token and app history.</p>'}
<h2><a href="markets/index.html">Markets</a></h2>
<p>How ALGO's price has moved against the largest coins over a day, week, month, 90 days, 180 days, a year and, for coins Coinbase trades, 2, 3 and 5 years.</p>
${markets ? `${table('home-markets', WHERE_COLUMNS.filter((c) => c.key !== 'vsBtc'), WHERE_ALGO(markets), { sortable: false })}
<p class="downloads"><a href="markets/index.html">Every coin and window, and against BTC</a></p>` : '<p class="muted">Collecting the first prices.</p>'}
<h2><a href="technicals/index.html">Technicals</a></h2>
<p>Where ALGO's price sits between its highs and lows from the last hour to all time, with RSI and moving averages. Measurements, not signals.</p>
${technicals ? `${table('home-technicals', [{ key: 'window', label: 'Window', html: (x) => esc(TECH_LABEL[x.window]) }, { key: 'fromLow', label: 'From low', num: true, fmt: arrowed(1), tone: true }, { key: 'pos', label: 'Where in the range', num: true, fmt: (v) => (v == null ? '—' : pct(v, 0)) }], technicals.windows.filter((w) => ['24h', '30d', '1y', 'All'].includes(w)).map((w) => techRange(technicals.rows.find((x) => x.id === 'algorand'), w)), { sortable: false })}
<p class="downloads"><a href="technicals/index.html">Every window, the indicators and every coin</a></p>` : '<p class="muted">Reading the first candles.</p>'}
<h2><a href="lending/index.html">Lending</a></h2>
<p>Money at work on Algorand: what Folks Finance's pools hold, with deposits, borrows and the rates on each asset.</p>
${lending ? `<div class="tiles">
${tile('Deposited', usd(lending.totals.deposits), `${n0(lending.rows.length)} pools`)}
${tile('Borrowed', usd(lending.totals.borrowed), pct(lending.totals.utilisation, 0) + ' of deposits')}
${tile('Open loans', n0(lending.loans), 'borrowing $10 or more')}
</div>
<p class="downloads"><a href="lending/index.html">Every pool, its rates and who owes the most</a></p>` : '<p class="muted">Collecting the first pools.</p>'}
<h2><a href="bonfire/index.html">Bonfire</a></h2>
<p>Gone for good: everything burned at the ARC-54 burn address, ALGO and tokens, valued, with a daily history.</p>
${burnList ? `<div class="tiles">
${tile('Burned, in ALGO', n0(burnList.valueAlgo), 'about, all tokens valued')}
${tile('Tokens burned', n0(burnList.count), `${n0(burnList.priced)} have a price`)}
</div>
<p class="downloads"><a href="bonfire/index.html">Every token burned and what it is worth</a></p>` : '<p class="muted">Collecting the first readings.</p>'}
<h2><a href="status/index.html">Data status</a></h2>
<p>${health ? (health.nodely.out ? "Chain data is paused until Nodely's daily quota resets; prices and candles are still updating." : 'Every part of the collector, and when it last worked.') : 'Whether each part of the collector is working.'} <a href="status/index.html">See the status page</a>.</p>
<h2>Done well elsewhere</h2>
<ul class="elsewhere">
<li><a href="https://lora.algokit.io">Lora</a> for accounts, assets, apps and transactions</li>
<li><a href="https://hay.app">Haystack</a> for prices, charts and swaps</li>
<li><a href="https://perawallet.app/">Pera Wallet</a> for a wallet to hold, send and swap ALGO and tokens</li>
<li><a href="https://defillama.com/chain/algorand">DefiLlama</a> for DeFi TVL and fees</li>
<li><a href="https://app.nf.domains">NFDomains</a> for .algo names</li>
<li><a href="https://reti.nodely.io">Réti Pooling</a> for staking with a validator's pool</li>
<li><a href="https://akita.community/">Akita Hyperspace</a> for social posts, a wallet, shared-wallet guilds and AI agents in one Algorand app</li>
<li><a href="https://zerosignal.ai">ZeroSignal</a> for private AI, paid per question and settled on Algorand</li>
</ul>`;
  return page({ title: 'ALGO Tables: independent Algorand data', description: 'Independent tables built from the Algorand chain: who pays validators, how stake performs, and more.', depth: 0, active: 'Home', body, meta });
}

// Every file under /data, by the page it comes from. The tests check this list against what a build writes.
export const DATA_FILES = [
  { page: 'Validation', href: 'security-budget/', what: "What validators are paid, month by month and day by day, with fees, the bonus and, from the past year, each day's ALGO price.", files: ['security-budget.json', 'security-budget-monthly.csv', 'security-budget-daily.csv'] },
  { page: 'Stake', href: 'stake/', what: 'Every account that proposed a block in the last 90 days: stake, blocks, expected blocks, pay and suspensions.', files: ['stake.json', 'stake.csv'] },
  { page: 'Staking ways', href: 'stake/ways/', what: 'The ways to stake ALGO (a node, a Réti pool, liquid staking and others) with their fees, size and yearly rates.', files: ['staking.json', 'staking.csv'] },
  { page: 'Réti validators', href: 'stake/reti/', what: "Réti Pooling's validators: pools, staked ALGO, commission and limits.", files: ['reti.json', 'reti.csv'] },
  { page: 'Tokens', href: 'tokens/', what: 'Token transfers, wallets and ranks for every window, from the last hour to all time.', files: ['tokens.json', 'tokens.csv'] },
  { page: 'Apps', href: 'apps/', what: 'App calls, wallets and ranks for apps and the projects they belong to, for every window.', files: ['apps.json', 'apps.csv', 'app-projects.csv'] },
  { page: 'Accounts', href: 'accounts/', what: 'Every account holding over 1 million ALGO: balance, share, status, and what it is.', files: ['accounts.json', 'accounts.csv'] },
  { page: 'Flows: ALGO', href: 'flows/', what: 'Payments of 100,000 ALGO or more, with who sent and received them, and the totals for each window.', files: ['flows.json', 'flows.csv'] },
  { page: 'Flows: USDC', href: 'flows/usdc/', what: 'Transfers of 100,000 USDC or more, the same way.', files: ['flows-usdc.json', 'flows-usdc.csv'] },
  { page: 'Movers', href: 'movers/', what: 'Tokens and projects busier or quieter than usual.', files: ['movers.json'] },
  { page: 'Data status', href: 'status/', what: 'Whether each part of the collector is working, when it last did, how much of Nodely\'s daily quota is used, and how much history is still filling.', files: ['health.json'] },
  { page: 'Technicals', href: 'technicals/', what: "ALGO's high and low over each window from the last hour to all time, RSI and moving averages, and the same for the other coins.", files: ['technicals.json', 'technicals-charts.json'] },
  { page: 'Markets', href: 'markets/', what: "ALGO's price change against the largest coins over 24h to 5y, in dollars and against BTC.", files: ['markets.json'] },
  { page: 'Lending', href: 'lending/', what: "Folks Finance's pools (deposits, borrows, utilisation, rates), the biggest loans, the daily snapshots and USDC and USDt supply.", files: ['lending.json'] },
  { page: 'Bonfire', href: 'bonfire/', what: 'Every token the Bonfire burn address holds, with the amount burned, price and value of each, and a daily total.', files: ['burn-tokens.json'] },
  { page: 'Account pages: Folks Finance loans', href: 'lookup/', what: "What each account has deposited as collateral and borrowed in Folks Finance loans, read from the loan apps' own records.", files: ['folks-loans.json'] },
  { page: 'Portfolio values', href: 'lookup/', what: 'Prices, pool depth and liquidity-token shares the account pages use to value any address\'s holdings.', files: ['portfolio.json'] },
  { page: 'Method', href: 'methodology/', what: "Our totals beside DefiLlama's for stablecoins, Réti, xALGO and Folks Finance lending.", files: ['cross-checks.json'] },
  { page: 'Quantum', href: 'quantum/', what: 'Transactions and accounts signing with Falcon, a post-quantum scheme: daily counts and the busiest accounts.', files: ['quantum.json'] },
  { page: 'Liquidations', href: 'liquidations/', what: 'Every liquidation in the last year, the loans closest to liquidation and the ALGO-fall ladder.', files: ['liquidations.json', 'liquidations.csv', 'loans-at-risk.csv'] },
  { page: 'The site itself', href: 'methodology/', what: "The search index, the build's version, and the data status: whether the last run passed its checks and any problems it listed.", files: ['search.json', 'version.json', 'manifest.json'] },
];
function dataPage({ meta }) {
  const r = '../';
  const link = (f) => `<a href="${r}data/${f}">${esc(f)}</a>`;
  const body = `
<h1>Data</h1>
<p class="lede">Every table on this site can be downloaded as JSON or CSV, free and without a key, and every file is rebuilt with each update (about every 15 minutes). Files are plain static files, so they can be fetched from a script or a spreadsheet.</p>
${table('data-files', [
    { key: 'page', label: 'Page', html: (x) => `<a href="${r}${x.href}">${esc(x.page)}</a>`, sort: (x) => x.page },
    { key: 'what', label: "What's in it", wrap: true },
    { key: 'files', label: 'Files', html: (x) => x.files.map(link).join('<br>'), phone: false, sort: (x) => x.files[0] },
  ], DATA_FILES, { sorted: { key: 'page', dir: 'ascending' }, sortable: false })}
<h2>One file each</h2>
<p>Each account, token and project page has its own file: <code>data/account/ADDRESS.json</code> for an account, <code>data/token/ID.json</code> for a token (with its daily transfers) and <code>data/project/SLUG.json</code> for an app project. The link is at the foot of the page. A file's <code>generatedAt</code> says when it was built.</p>
<p class="downloads">Prices come from <a href="https://www.coingecko.com/">CoinGecko</a>; chain data from Nodely's public API. How each number is made is on <a href="${r}methodology/index.html">Method</a>.</p>`;
  return page({ title: 'Data · ALGO Tables', description: 'Every ALGO Tables download: JSON and CSV for each table, free and rebuilt every 15 minutes.', depth: 1, body, meta });
}

function securityPage({ sb, meta }) {
  const h = sb.headline;
  const monthlyColumns = [
    { key: 'month', label: 'Month', fmt: (v, r) => `${monthLabel(v)}${r.partial ? ' (partial)' : ''}`, sort: (r) => r.month },
    { key: 'blocks', label: 'Blocks', num: true, fmt: n0, phone: false },
    { key: 'paidShare', label: 'Blocks that paid', num: true, fmt: (v) => pct(v), phone: false },
    { key: 'payout', label: 'Paid to validators (ALGO)', num: true, fmt: n0 },
    { key: 'payoutUsd', label: 'Paid (USD)', num: true, fmt: (v) => (ok(v) ? `$${n0(v)}` : '—'), phone: false },
    { key: 'fees', label: 'Fees (ALGO)', num: true, fmt: n0 },
    { key: 'feesUsd', label: 'Fees (USD)', num: true, fmt: (v) => (ok(v) ? `$${n0(v)}` : '—'), phone: false },
    { key: 'txns', label: 'Transactions', num: true, fmt: n0, phone: false },
    { key: 'feePerTxn', label: 'Fee per txn (ALGO)', num: true, fmt: n4, phone: false },
    { key: 'bonusEnd', label: 'Bonus at month end', num: true, fmt: n2, phone: false },
  ];
  const topups = sb.topups.length
    ? table('topups', [
        { key: 'date', label: 'Date' },
        { key: 'algo', label: 'Inferred top-up (ALGO)', num: true, fmt: n0 },
        { key: 'round', label: 'Seen by round', num: true, fmt: n0, html: (r) => `<a href="${lora.block(r.round)}">${n0(r.round)}</a>` },
      ], [...sb.topups].reverse())
    : `<p class="muted">None seen since tracking began${meta.firstSample ? ` on ${esc(meta.firstSample)}` : ''}.</p>`;
  const holdings = table('holdings', [
    { key: 'date', label: 'Quarter end' },
    { key: 'algo', label: 'Foundation ALGO', num: true, fmt: n0 },
    { key: 'change', label: 'Change from previous', num: true, fmt: (v) => (ok(v) ? (v > 0 ? '+' : '') + n0(v) : '—') },
    { key: 'usdInvestments', label: 'Investments (USD)', num: true, fmt: (v) => (ok(v) ? usd(v) : '—'), phone: false },
    { key: 'source', label: 'Source', html: (r) => `<a href="${esc(r.source)}">report</a>${r.note ? ` <span class="muted">${esc(r.note)}</span>` : ''}`, phone: false, wrap: true },
  ], [...sb.holdings].reverse(), { sorted: { key: 'date', dir: 'descending' } });
  // Newest first: by the day a period ends, then the later start (the shorter period) first.
  const byEnd = (r) => `${r.to}|${r.from}`;
  const checks = table('checks', [
    { key: 'label', label: 'Period', sort: byEnd, wrap: true },
    { key: 'algo', label: 'Published (ALGO)', num: true, fmt: n0 },
    { key: 'ours', label: 'ALGO Tables (ALGO)', num: true, fmt: (v) => (ok(v) ? n0(v) : 'not covered yet'), phone: false },
    { key: 'diff', label: 'Difference', num: true, fmt: (v) => (ok(v) ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(2)}%` : '—') },
    { key: 'source', label: 'Published by', html: (r) => `<a href="${esc(r.source)}">${esc(r.by)}</a>`, phone: false, wrap: true },
  ], [...sb.checks].sort((a, b) => byEnd(b).localeCompare(byEnd(a))), { sorted: { key: 'label', dir: 'descending' } });
  const body = `
${pageHero('VALIDATION · SECURING EVERY BLOCK', 'Validation', 'Every single block pays the validator who proposed it, round the clock, with nobody switching it on.', [ok(h.payout30) ? [`${compact(h.payout30)} ALGO`, 'Paid to validators', `last ${h.windowDays} days`] : null, ok(h.txns30) ? [compact(h.txns30), 'Transactions secured', `last ${h.windowDays} days`] : null, ok(h.blockTime) ? [`${n1(h.blockTime)} s`, 'A new block every', 'on average'] : null])}
${ok(h.payout30) && h.windowDays ? `<p class="finding">In the last ${h.windowDays} days Algorand paid its validators ${compact(h.payout30)} ALGO${ok(h.payoutUsd30) ? `, ${usd(h.payoutUsd30)} at each day's price,` : ''} for securing the chain.</p>` : ''}
<p class="lede">Every single block pays the validator who proposed it: half the block's fees plus a bonus the Foundation funds. The bonus started at 10 ALGO a block in January 2025 and drops 1% every million blocks, and the Foundation has committed to it through January 2028. Here is what that adds up to, month after month.</p>
${coverageNote(meta)}
<div class="tiles">
${tile(`Paid to validators, last ${h.windowDays} days`, `${compact(h.payout30)} ALGO`, ok(h.payoutUsd30) ? `${usd(h.payoutUsd30)} at each day's price; ${usd(h.payout30 * h.priceUsd)} at today's` : h.priceUsd ? `about ${usd(h.payout30 * h.priceUsd)} at today's price` : '')}
${tile('Bonus per block', ok(h.bonusNow) ? `${n2(h.bonusNow)} ALGO` : '—', ok(h.bonusAtEnd) ? `about ${n2(h.bonusAtEnd)} by the end of January 2028, ${n0(h.daysToEnd)} days away` : '')}
</div>
${monthlyChart(sb.monthly)}
${monthlyUsdChart(sb.monthly)}
<h2>Month by month</h2>
${table('monthly', monthlyColumns, [...sb.monthly].reverse(), { sorted: { key: 'month', dir: 'descending' } })}
<p class="downloads">Download: <a href="../data/security-budget-monthly.csv">monthly CSV</a> · <a href="../data/security-budget-daily.csv">daily CSV</a> · <a href="../data/security-budget.json">JSON</a></p>
<h2>Top-ups into the FeeSink</h2>
<p>A top-up is FeeSink balance growth that fees and payouts don't explain, measured between two updates. Amounts under 100,000 ALGO are ignored.</p>
${topups}
<h2>Foundation holdings</h2>
<p>As reported in the Foundation's quarterly transparency reports (their figures are in thousands). Quarters without a published figure are left out.</p>
${holdings}
<h2>Checks against published figures</h2>
<p>Validator payouts summed from block headers, next to the totals the Foundation and Blockworks published for the same periods.</p>
${checks}`;
  return page({ title: 'Validation · ALGO Tables', description: "Millions of ALGO a month go to the people who secure Algorand: what validators earn, block by block.", depth: 1, active: 'Validation', body, meta });
}

function stakePage({ stake, reti, meta }) {
  const s = stake.summary;
  // Nodes quiet for longer than a working one with their stake would be 999 times in 1,000, as on their pages.
  const quiet = new Set(stake.pages.filter((p) => p.quiet?.chance < 0.001).map((p) => p.address));
  const sinceFmt = (v) => (ok(v) ? (v < 10 ? `${v.toFixed(1)} h` : v < 48 ? `${n0(v)} h` : `${n0(v / 24)} d`) : '—');
  const columns = [
    { key: 'rank', label: '#', num: true, value: (r) => r.rank, fmt: n0, phone: false },
    { key: 'address', label: 'Account', html: (r) => accountLink(r.address, r.name, '../') },
    { key: 'stake', label: 'Stake (ALGO)', num: true, fmt: n0 },
    { key: 'status', label: 'Status', fmt: (v) => v ?? 'checking', phone: false },
    { key: 'eligible', label: 'Takes rewards', fmt: (v) => (v == null ? '—' : v ? 'yes' : 'no'), phone: false },
    { key: 'blocks7', label: 'Blocks, 7 days', num: true, fmt: n0, phone: false },
    { key: 'blocks30', label: 'Blocks, 30 days', num: true, fmt: n0, phone: false },
    { key: 'expected30', label: 'Expected, 30 days', num: true, fmt: (v) => (ok(v) ? (v >= 100 ? n0(v) : v.toFixed(1)) : '—'), phone: false },
    { key: 'ratio30', label: 'Actual ÷ expected', num: true, fmt: (v) => (ok(v) ? v.toFixed(2) : '—'), phone: false },
    { key: 'blocks90', label: 'Blocks, 90 days', num: true, fmt: n0, phone: false },
    { key: 'payout30', label: 'ALGO paid, 30 days', num: true, fmt: n0 },
    { key: 'hoursSinceProposal', label: 'Since last block', num: true, html: (r) => `${sinceFmt(r.hoursSinceProposal)}${quiet.has(r.address) ? ' <span class="warn" title="No block or heartbeat for longer than a working node with this stake goes 999 times in 1,000: its node may be down">⚠</span>' : ''}` },
    { key: 'suspensions90', label: 'Suspended, 90 days', num: true, fmt: n0, phone: false },
  ];
  const rows = stake.rows.map((r, i) => ({ ...r, rank: i + 1 }));
  const body = `
${pageHero('STAKE · ALGO STANDING GUARD', 'Stake', 'Billions of ALGO are online and securing the chain, and anyone can join them.', [[`${compact(s.onlineStake)} ALGO`, 'Online and securing the chain'], [n0(s.proposers30), 'Accounts proposing blocks', `last ${s.windowDays.d30} days`], reti?.rows?.length ? [n0(reti.rows.length), 'Réti validators', 'open to everyone'] : null])}
<p class="finding">${n0(s.proposers30)} different accounts proposed blocks in the last ${s.windowDays.d30} days, and anyone can run a node.</p>
<p class="lede">Every account that proposed a block in the last ${s.windowDays.d90} days. "Expected" is what the account's current share of online stake predicts: an account with 1% of the stake should propose about 1% of blocks. Luck matters a lot for small accounts, so the ratio only shows once 5 blocks are expected.</p>
${coverageNote(meta)}
<div class="tiles">
${tile('Online stake', `${compact(s.onlineStake)} ALGO`)}
${tile(`Accounts proposing, last ${s.windowDays.d30} days`, n0(s.proposers30), `${n0(s.eligibleOnline)} of the online ones take rewards`)}
</div>
<p class="links">Not running a node? <a href="ways/index.html">Compare the ways to stake</a>${reti?.rows.length ? `, or <a href="reti/index.html">Réti's ${n0(reti.rows.length)} validators</a>` : ''}.</p>
<label class="search-label" for="stake-search">Find an account</label>
<input id="stake-search" class="search" type="search" placeholder="Address or NFD name" data-filter="stake-table" autocomplete="off">
${table('stake-table', columns, rows, { sorted: { key: 'stake', dir: 'descending' }, star: (r) => `a:${r.address}` })}
<p class="downloads">Download: <a href="../data/stake.csv">CSV</a> · <a href="../data/stake.json">JSON</a></p>`;
  return page({ title: 'Stake · ALGO Tables', description: 'Every Algorand account that proposed a block in the last 90 days, with blocks against stake.', depth: 1, active: 'Stake', body, meta });
}

// Réti: validators, the pools they run for their stakers, and what those pools were paid.
const commissionFmt = (c) => (ok(c) ? `${+(c * 100).toFixed(2)}%` : '—');
const yearlyFmt = (v) => (ok(v) ? `${(v * 100).toFixed(2)}%` : '—');
const GATES = {
  1: 'only stakers holding a token made by a set account',
  2: 'only stakers holding a set token',
  3: "only stakers holding a token made by one of an NFD's addresses",
  4: 'only stakers holding a segment of a set NFD',
};
const retiNotes = (v) =>
  [v.commission >= 1 ? 'Keeps all pay' : null, v.gate ? 'Gated' : null, v.rewardToken ? 'Also pays a token' : null, v.sunsetOn ? 'Closing' : null, !v.pools.some((p) => p.staked >= 30_000) ? 'Pools under 30,000 ALGO' : null].filter(Boolean);
function retiPage({ reti, meta }) {
  const r = '../../';
  const s = reti.summary;
  const b = reti.base;
  const columns = [
    { key: 'rank', label: '#', num: true, fmt: n0, phone: false },
    { key: 'name', label: 'Validator', html: (v) => `<a class="name" href="${v.id}/index.html">${esc(v.name).replaceAll('.', '.<wbr>')}</a>${v.nameFrom ? `<span class="muted sub">Réti ${v.id}</span>` : ''}` },
    { key: 'staked', label: 'Staked (ALGO)', num: true, fmt: n0 },
    { key: 'stakers', label: 'Stakers', num: true, fmt: n0, phone: false },
    { key: 'poolsHolding', label: 'Pools', num: true, fmt: n0, phone: false },
    { key: 'commission', label: 'Commission', num: true, fmt: commissionFmt, phone: false },
    { key: 'ratio30', label: 'Blocks ÷ expected, 30 days', num: true, fmt: (v) => (ok(v) ? v.toFixed(2) : '—'), phone: false },
    { key: 'net', label: 'Paid stakers, a year', num: true, fmt: yearlyFmt },
    { key: 'minEntry', label: 'Minimum stake (ALGO)', num: true, fmt: n0, phone: false },
    { key: 'notes', label: 'Notes', value: (v) => retiNotes(v).join(', '), phone: false },
  ];
  const body = `
<p class="crumbs"><a href="${r}stake/index.html">Stake</a></p>
<h1>Réti validators</h1>
<p class="finding">${n0(s.validators)} Réti validators hold ${compact(s.staked)} ALGO for ${n0(s.stakers)} stakers, ${pct(s.share)} of online stake.${ok(b.yearly) ? ` Over the last ${b.days} days staking paid ${yearlyFmt(b.yearly)} a year to accounts taking rewards; a Réti staker gets that less the validator's commission, most often ${commissionFmt(s.commonCommission)}.` : ''}</p>
<p class="lede">Réti lets anyone stake through a validator's pools instead of running a node. Each pool is an account that goes online with its stakers' ALGO and proposes blocks like any other, and the validator keeps a commission on what the pool is paid. "Paid stakers" is what a validator's pools were paid over the last ${b.days} days, less its commission, as a yearly rate of what's staked now. Over 30 days luck still moves small validators' numbers, so commission and blocks against expected are the steadier guides.</p>
<div class="tiles">
${tile('Staked through Réti', `${compact(s.staked)} ALGO`, `${pct(s.share)} of online stake`)}
${tile('Validators with stake', n0(s.validators), `${n0(s.pools)} pools; ${n0(s.registered)} registered in all`)}
${tile('Stakers', n0(s.stakers), 'counted once in each pool they use')}
${tile(`Staking paid, last ${b.days} days`, ok(b.yearly) ? `${yearlyFmt(b.yearly)} a year` : '—', 'to accounts taking rewards, before any commission')}
</div>
<label class="search-label" for="reti-search">Find a validator</label>
<input id="reti-search" class="search" type="search" placeholder="Name or number" data-filter="reti-table" autocomplete="off">
${table('reti-table', columns, reti.rows, { sorted: { key: 'staked', dir: 'descending' }, star: (v) => `v:${v.id}` })}
<p class="downloads">From Réti's registry contract (app <a href="${lora.app(reti.registry)}">${reti.registry}</a>), read daily${reti.asOf ? `, last at ${utc(reti.asOf)}` : ''}; blocks and pay from the Stake table. Validators are named by the NFD they chose to describe themselves, or else by number. Stake with any of them on <a href="${RETI_SITE}">Réti</a>.</p>
<p class="downloads">Download: <a href="${r}data/reti.csv">CSV</a> · <a href="${r}data/reti.json">JSON</a></p>`;
  return page({ title: 'Réti validators · Stake · ALGO Tables', description: "Every Réti staking validator on Algorand: what's staked, commission, and what its pools paid stakers over the last 30 days.", depth: 2, active: 'Stake', body, meta });
}
function validatorPage({ v, reti, meta }) {
  const r = '../../../';
  const b = reti.base;
  const n = v.poolsHolding;
  const pools = v.pools.filter((p) => p.staked > 0 || p.blocks30 > 0);
  const empty = v.pools.length - pools.length;
  const paid = v.payout30 > 0
    ? ` and were paid ${n0(v.payout30)} ALGO: ${yearlyFmt(v.gross)} a year, or ${yearlyFmt(v.net)} for stakers after its ${commissionFmt(v.commission)} commission.`
    : ', and were paid nothing.';
  const finding = `${esc(v.name)}'s ${n === 1 ? 'pool holds' : `${n0(n)} pools hold`} ${n0(v.staked)} ALGO for ${n0(v.stakers)} ${v.stakers === 1 ? 'staker' : 'stakers'}. In the last ${b.days} days ${n === 1 ? 'it' : 'they'} proposed ${n0(v.blocks30)} ${v.blocks30 === 1 ? 'block' : 'blocks'}${ok(v.ratio30) ? `, ${v.ratio30.toFixed(2)} times the ${expectedFmt(v.expected30)} ${n === 1 ? 'its' : 'their'} stake predicts,` : ''}${paid}`;
  const poolColumns = [
    { key: 'pool', label: 'Pool', html: (p) => `<a class="addr name" href="${accountHref(p.address, r)}">Pool ${p.pool}</a><span class="addr muted sub">${short(p.address)}</span>` },
    { key: 'stakers', label: 'Stakers', num: true, fmt: n0, phone: false },
    { key: 'staked', label: 'Staked (ALGO)', num: true, fmt: n0 },
    { key: 'status', label: 'Status', fmt: (x) => x ?? '—', phone: false },
    { key: 'eligible', label: 'Takes rewards', fmt: (x) => (x == null ? '—' : x ? 'yes' : 'no'), phone: false },
    { key: 'blocks30', label: 'Blocks, 30 days', num: true, fmt: n0 },
    { key: 'expected30', label: 'Expected, 30 days', num: true, fmt: expectedFmt, phone: false },
    { key: 'payout30', label: 'ALGO paid, 30 days', num: true, fmt: n0 },
  ];
  const hours = ok(v.epochHours) ? (v.epochHours < 1.5 ? `about ${n0(v.epochHours * 60)} minutes` : v.epochHours < 36 ? `about ${n0(v.epochHours)} hours` : `about ${n0(v.epochHours / 24)} days`) : null;
  const facts = [
    ['Commission', commissionFmt(v.commission), v.commission >= 1 ? 'it keeps everything its pools are paid, so stakers earn nothing through Réti' : 'of what its pools are paid, taken at each payout'],
    ['Minimum stake', `${n0(v.minEntry)} ALGO`],
    ['Most per pool', v.maxPerPool ? `${n0(v.maxPerPool)} ALGO` : "Réti's own limit"],
    ['Pays out', `every ${n0(v.epochRounds)} rounds${hours ? `, ${hours}` : ''}`, "stakers' shares grow at each payout"],
    ['Who can stake', v.gate ? GATES[v.gate] ?? 'only stakers meeting its conditions' : 'anyone'],
    ['Also pays', v.rewardToken ? `token <a href="${lora.asset(v.rewardToken)}">${v.rewardToken}</a>` : 'ALGO only'],
    ...(v.sunsetOn ? [['Closing', `${aboutDay(v.sunsetOn)}${v.sunsetTo ? `, moving to <a href="${retiHref(v.sunsetTo, r)}">validator ${v.sunsetTo}</a>` : ''}`]] : []),
    ['Owner', accountLink(v.owner, null, r)],
    ['Manager', accountLink(v.manager, null, r), 'runs its nodes and payouts'],
    ['Commission goes to', accountLink(v.commissionTo, null, r)],
    ['Checked', agoText(v.checkedAt, meta.now), 'read from the Réti registry daily'],
  ];
  const factRows = facts.map(([label, value, note]) => `<tr><th scope="row">${esc(label)}</th><td>${value}${note ? `<span class="muted sub">${esc(note)}</span>` : ''}</td></tr>`).join('\n');
  const body = `
<p class="crumbs"><a href="${r}stake/reti/index.html">All Réti validators</a></p>
<h1>${esc(v.name).replaceAll('.', '.<wbr>')}</h1>
<p class="subhead muted">Réti validator ${v.id} · ${n0(n)} ${n === 1 ? 'pool' : 'pools'} · ${commissionFmt(v.commission)} commission${v.rank ? ` · ${nthLargest(v.rank).slice(4)} by stake` : ''}</p>
<p class="finding">${finding}</p>
<p class="lede">A Réti validator runs pools that stake for other people: each is an account that goes online with its stakers' ALGO and proposes blocks. "Expected" is what the pools' share of online stake predicts. ${v.nameFrom ? "It's named by the NFD it chose to describe itself." : "It hasn't set an NFD, so it goes by its number."}</p>
<p class="links">Its page on Réti, with its stakers: <a href="${RETI_SITE}/validators/${v.id}">reti.nodely.io/validators/${v.id}</a></p>
<div class="tiles">
${tile('Staked', `${compact(v.staked)} ALGO`, v.share ? `${share(v.share)} of online stake` : '')}
${tile('Stakers', n0(v.stakers), 'counted once in each pool they use')}
${tile('Commission', commissionFmt(v.commission), 'of what its pools are paid')}
${tile(`Paid stakers, last ${b.days} days`, ok(v.net) ? `${yearlyFmt(v.net)} a year` : '—', ok(b.yearly) ? `staking paid ${yearlyFmt(b.yearly)} before commission` : '')}
</div>
<h2>Pools</h2>
${table('pools', poolColumns, pools, { sortable: false })}
<p class="downloads">${empty ? `Plus ${n0(empty)} empty ${empty === 1 ? 'pool' : 'pools'}. ` : ''}Each pool links to its account page, with its blocks day by day. Pools under 30,000 ALGO are paid nothing for their blocks.</p>
<h2>Its settings</h2>
<div class="card"><table class="facts"><tbody>
${factRows}
</tbody></table></div>
<p class="downloads">Download all validators' data: <a href="${r}data/reti.json">JSON</a></p>`;
  return page({ title: `${v.name} · Réti · ALGO Tables`, description: `Réti validator ${v.id} on Algorand: its pools, stakers, commission, and what its pools paid stakers over the last 30 days.`, depth: 3, active: 'Stake', body, meta });
}

// Ways to stake: each way on the Algorand Foundation's list, with what it paid over 30 days where the chain
// shows whose accounts stake for it.
const FOUNDATION_STAKING = 'https://algorand.co/staking-rewards/';
const NOT_MEASURED = [
  { name: 'P2P.org', url: 'https://p2p.org', kind: 'Delegated staking', custody: 'You: P2P.org runs the node', why: "The chain doesn't show which accounts are its customers'." },
  { name: 'Kiln', url: 'https://www.kiln.fi/protocols/algorand', kind: 'For institutions', custody: 'Depends on the setup', why: 'Its Réti validators, kiln.algo and kiln2.algo, are measured with Réti; the rest of its staking isn\'t visible as Kiln\'s.' },
  { name: 'Bitpanda', url: 'https://www.bitpanda.com', kind: 'Exchange', custody: 'The exchange', why: 'The exchange stakes from its own accounts and sets what it pays.' },
  { name: 'Bitrue', url: 'https://www.bitrue.com/flexible-staking/algo', kind: 'Exchange', custody: 'The exchange', why: 'The exchange stakes from its own accounts and sets what it pays.' },
  { name: 'Gate', url: 'https://www.gate.com/earn/staking/ALGO', kind: 'Exchange', custody: 'The exchange', why: 'The exchange stakes from its own accounts and sets what it pays.' },
];
function waysPage({ ways, meta }) {
  const r = '../../';
  const b = ways.base;
  const by = Object.fromEntries(ways.rows.map((w) => [w.key, w]));
  const paid = ['reti', 'xalgo', 'talgo', 'valar'].map((k) => by[k]).filter((w) => ok(w?.net)).map((w) => `${w.key === 'reti' ? 'Réti stakers' : w.key === 'valar' ? "Valar's delegators" : `${w.name} holders`} ${yearlyFmt(w.net)}${w.key === 'reti' ? ' at the median' : ''}`);
  const withNote = (text, note) => `${esc(text)}${note ? `<span class="muted sub">${esc(note)}</span>` : ''}`;
  const columns = [
    { key: 'name', label: 'Way to stake', html: (w) => `${w.page ? `<a class="name" href="${w.page.replace('reti/', '../reti/')}">${esc(w.name)}</a>` : w.url ? `<a class="name" href="${esc(w.url)}">${esc(w.name)}</a>` : `<span class="name">${esc(w.name)}</span>`}<span class="muted sub">${esc([w.provider && w.provider !== w.name.replace(/ pools$/, '') ? w.provider : null, w.kind].filter(Boolean).join(' · '))}</span>` },
    { key: 'net', label: 'Paid a year, after fees', num: true, html: (w) => withNote(ok(w.net) ? yearlyFmt(w.net) : '—', w.netNote ?? (w.key === 'node' ? 'before running costs' : null)) },
    { key: 'staked', label: 'Staked (ALGO)', num: true, html: (w) => (w.staked ? withNote(n0(w.staked), `${share(w.share)} of online stake`) : '—'), phone: false },
    { key: 'fee', label: 'Fee', html: (w) => withNote(w.fee, w.feeNote), phone: false },
    { key: 'custody', label: 'Who holds your ALGO', html: (w) => withNote(w.custody, w.custodyNote), phone: false },
    { key: 'minimum', label: 'Minimum', html: (w) => withNote(w.minimum, w.minimumNote), wrap: true },
    { key: 'exit', label: 'Getting out', phone: false },
  ];
  const v = by.valar;
  const body = `
<p class="crumbs"><a href="${r}stake/index.html">Stake</a></p>
<h1>Ways to stake</h1>
${ok(b.yearly) ? `<p class="finding">Over the last ${b.days} days staking paid ${yearlyFmt(b.yearly)} a year to accounts taking rewards.${paid.length ? ` After fees, ${joinAnd(paid)}.` : ''}</p>` : ''}
<p class="lede">Every way to stake on the <a href="${FOUNDATION_STAKING}">Algorand Foundation's list</a>, and what each paid over the last ${b.days} days where the chain shows whose accounts stake for it. Only accounts holding 30,000 ALGO or more that opt in are paid, so anyone with less stakes through someone else's account. Rates are yearly, after each one's fee, and measured from the blocks those accounts proposed, so over 30 days luck moves them a little.</p>
<div class="tiles">
${tile(`Staking paid, last ${b.days} days`, ok(b.yearly) ? `${yearlyFmt(b.yearly)} a year` : '—', 'to accounts taking rewards, before fees')}
${tile('Staked through the ways below', `${compact(ways.summary.staked)} ALGO`, `${pct(ways.summary.share)} of online stake`)}
${v ? tile('Valar delegators', n0(v.delegators), `with ${n0(v.nodeRunners)} node runners`) : ''}
</div>
${table('ways-table', columns, ways.rows, { sortable: false })}
<p class="downloads">Fees and accounts come from each one's own contracts: Réti's registry, Folks Finance's xALGO app (${ways.sources.xalgo}), Tinyman's tALGO app (${ways.sources.talgo}), the dualSTAKE contracts Myth Finance deployed, Valar's live delegator contracts, found through its platform app (${ways.sources.valar}), and Tardly's app (${ways.sources.tardly}), which stakes in one Réti pool: that pool is already in Réti's total, so Tardly is left out of the staked sum above. Pact's pools are those of its pools holding 30,000 ALGO or more, which take part in consensus; <a href="https://medium.com/@pact.fi/02d71150b136">Pact pays their rewards out through its own program</a>, so what an LP gets depends on that.</p>
<h2>Not measured here</h2>
${table('ways-unmeasured', [
    { key: 'name', label: 'Provider', html: (x) => `<a class="name" href="${esc(x.url)}">${esc(x.name)}</a><span class="muted sub">${esc(x.kind)}</span>` },
    { key: 'custody', label: 'Who holds your ALGO', wrap: true },
    { key: 'why', label: 'Why not', wrap: true },
  ], NOT_MEASURED, { sortable: false })}
<p class="downloads">Download: <a href="${r}data/staking.csv">CSV</a> · <a href="${r}data/staking.json">JSON</a></p>`;
  return page({ title: 'Ways to stake · Stake · ALGO Tables', description: 'Every way to stake ALGO, with who holds your ALGO, the minimum, the fee and what each paid over the last 30 days.', depth: 2, active: 'Stake', body, meta });
}

// Flows: every payment of 100,000 ALGO or more, and every transfer of 100,000 USDC or more, over 90 days,
// with each side named where a label or the chain says whose it is. ALGO is at flows/, USDC at flows/usdc/.
const FLOW_GROUPS = { exchange: 'Exchanges', foundation: 'Algorand Foundation', issuer: 'Issuer', staking: 'Staking contracts', app: 'Apps', protocol: 'Protocol', other: 'Unlabelled' };
// Flows reach back a year, past the 90 days of Tokens and Apps.
const FLOW_WINDOWS = WINDOWS;
const flowPath = (unit, w = '24h') => `flows/${unit === 'USDC' ? 'usdc/' : ''}${w === '24h' ? '' : `${w}/`}index.html`;
const FLOW_PATH = { ALGO: flowPath('ALGO'), USDC: flowPath('USDC') };
const plural = (n, noun) => `${noun}${n === 1 ? '' : 's'}`;
function flowSide(m, side, root) {
  const address = m[side];
  const w = m[`${side}Who`];
  const nfd = m[`${side}Name`];
  const shown = nfd ?? w.name;
  const note = [w.note, w.label ? 'label' : null, !nfd && !w.name ? null : short(address)].filter(Boolean);
  if (!shown) return `<a class="addr" href="${accountHref(address, root)}">${short(address)}</a>`;
  return `<a class="addr name" href="${accountHref(address, root)}"${w.label ? ` title="Label from ${esc(labelOf(address)?.source ?? '')}"` : ''}>${esc(shown).replaceAll('.', '.<wbr>')}</a><span class="addr muted sub">${esc(note.join(' · '))}</span>`;
}
const whenFmt = (sec, year) => (year ? utc(sec).slice(0, 16).replaceAll('-', '/') : utc(sec).slice(5, 16).replace('-', '/'));
const YEAR_WINDOWS = new Set(['1y', '2y', '3y', '5y', 'all']);
function flowColumns(root, f, year) {
  return [
    { key: 'time', label: 'When (UTC)', fmt: (v) => whenFmt(v, year), sort: (m) => m.time },
    { key: 'amount', label: f.unit, num: true, fmt: n0 },
    { key: 'from', label: 'From', html: (m) => flowSide(m, 'from', root), wrap: true },
    { key: 'to', label: 'To', html: (m) => flowSide(m, 'to', root), wrap: true },
  ];
}
// The chart above a windowed table covers its window: a column every 5 minutes for the last hour, every hour for
// the last 24 hours, and every UTC day for the longer windows. `recent` is the last day's 5-minute buckets
// ({ t, n }) and `daily` each day's total ({ day, n }). Tokens and Apps count whole days, up to yesterday, and
// leave out days not collected; Flows runs to now, so its last day is today so far, and a day without a large
// move is a zero.
function windowChart({ w, recent, daily, monthly, meta, toNow = false, aria, tip, what }) {
  const hhmm = (t) => utc(t).slice(11, 16);
  const isoDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
  let rows;
  let xLabel;
  let span;
  if (w === '1h' || w === '24h') {
    if (!recent?.length) return '';
    const size = w === '1h' ? 300 : 3600;
    const bins = new Map();
    for (const r of recent) {
      const t = Math.floor(r.t / size) * size;
      const e = bins.get(t) ?? { t, n: 0, moves: 0 };
      e.n += r.n;
      e.moves += r.moves ?? 0;
      bins.set(t, e);
    }
    rows = [...bins.values()].slice(w === '1h' ? -12 : -24).map((r, i, list) => ({ ...r, partial: i === list.length - 1, label: `${hhmm(r.t)} to ${hhmm(r.t + size)} UTC` }));
    xLabel = w === '1h' ? (r, i) => (i % 3 === 0 ? hhmm(r.t) : '') : (r) => (new Date(r.t * 1000).getUTCHours() % 6 === 0 ? hhmm(r.t) : '');
    span = w === '1h' ? 'every 5 minutes over the last hour' : 'each hour over the last 24 hours';
  } else if (monthly) {
    // Years of data: one column a month.
    if (monthly.length < 2) return '';
    const last = monthly.at(-1).month;
    rows = monthly.map((r) => ({ ...r, n: r.n, partial: r.month === last && toNow, label: `${MONTHS[Number(r.month.slice(5)) - 1]} ${r.month.slice(0, 4)}` }));
    xLabel = (r, i) => (r.month.endsWith('-01') && (monthly.length <= 48 || r.month.slice(5) === '01') ? r.month.slice(0, 4) : '');
    span = 'each month';
  } else {
    if (w !== '1y' && !/^\d+d$/.test(w)) return ''; // years of days: only the monthly chart draws these
    const n = w === '1y' ? 365 : Number(w.slice(0, -1));
    const end = toNow ? isoDay(meta.now) : isoDay(meta.now - 86_400);
    const byDay = new Map(daily.map((d) => [d.day, d]));
    rows = Array.from({ length: n }, (_, k) => {
      const day = isoDay(Date.parse(`${end}T00:00:00Z`) / 1000 - (n - 1 - k) * 86_400);
      const d = byDay.get(day);
      return { day, n: d ? d.n : toNow ? 0 : null, moves: d?.moves ?? 0, partial: toNow && day === end, label: dayLabel(day) };
    });
    if (rows.filter((r) => ok(r.n)).length < 2) return '';
    xLabel = (r, i) => (n <= 7 ? dayLabel(r.day) : n <= 31 ? (i % 7 === 0 ? dayLabel(r.day) : '') : r.day.endsWith('-01') || (n <= 60 && r.day.endsWith('-15')) ? dayLabel(r.day) : '');
    span = `each UTC day over the last ${n} days`;
  }
  // Nothing to draw: the finding above already says there was nothing in the window.
  if (!rows.some((r) => r.n > 0)) return '';
  const lighter = rows.at(-1)?.partial ? `; the lighter column is ${w === '1h' || w === '24h' ? 'still filling in' : 'today so far'}` : '';
  return barChart({ rows, value: (r) => r.n, xLabel, tip: (r) => `${r.label}${r.partial ? ' so far' : ''}: ${tip(r)}`, aria, caption: `${what} ${span}${lighter}. Hover a column for its numbers.` });
}
// The two kinds side by side, as the window switcher on Tokens and Apps does it.
const flowSwitcher = (unit, root, w = '24h') => `<nav class="windows" aria-label="Asset">${['ALGO', 'USDC'].map((u) => `<a href="${root}${flowPath(u, w)}"${u === unit ? ' aria-current="page"' : ''}>${u}</a>`).join('')}</nav>`;
// What the Flows pages cover, for their lede and description: both kinds of move, whichever one is shown.
const FLOWS_WHAT = 'Every payment of 100,000 ALGO or more and every transfer of 100,000 USDC or more, read from the chain, including the ones apps make and accounts closed out to another';

function flowsPage({ f, w, meta }) {
  const usdc = f.unit === 'USDC';
  const depth = (usdc ? 2 : 1) + (w === '24h' ? 0 : 1);
  const r = '../'.repeat(depth);
  const W = f.windows[w];
  const Noun = f.noun[0].toUpperCase() + f.noun.slice(1);
  const phrase = WINDOW_PHRASE[w];
  const Phrase = phrase[0].toUpperCase() + phrase.slice(1);
  const label = WINDOW_LABEL[w].toLowerCase();
  const nameOf = (address, who, nfd) => esc(nfd ?? flowsWhoName(who) ?? short(address));
  const lead = W.accounts[0];
  const top = W.largest;
  const finding = W.moves
    ? `${Phrase}, ${n0(W.moves)} ${plural(W.moves, f.noun)} of ${compact(f.min)} ${f.unit} or more moved ${compact(W.amount)} ${f.unit} between ${n0(W.accountCount)} accounts. ${nameOf(lead.address, lead.who, lead.name)} sent the most, ${compact(lead.sent)} ${f.unit} in ${n0(lead.out)} ${plural(lead.out, f.noun)}; the largest, ${compact(top.amount)} ${f.unit}, went from ${nameOf(top.from, top.fromWho, top.fromName)} to ${nameOf(top.to, top.toWho, top.toName)}.`
    : `No ${f.noun} of ${compact(f.min)} ${f.unit} or more ${phrase}.`;
  const switcher = `<nav class="windows" aria-label="Time window">${FLOW_WINDOWS.map((x) => `<a href="${r}${flowPath(f.unit, x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const accountColumns = [
    { key: 'rank', label: '#', num: true, fmt: n0, phone: false },
    { key: 'address', label: 'Account', html: (a) => flowSide({ acct: a.address, acctWho: a.who, acctName: a.name }, 'acct', r) },
    { key: 'sent', label: `Sent (${f.unit})`, num: true, fmt: n0 },
    { key: 'received', label: `Received (${f.unit})`, num: true, fmt: n0 },
    { key: 'net', label: 'Net', num: true, tone: true, fmt: (v) => `${v > 0 ? '+' : ''}${n0(v)}`, phone: false },
    { key: 'count', label: `${Noun}s`, num: true, value: (a) => a.out + a.in, fmt: n0, phone: false },
  ];
  const labelColumns = [
    { key: 'name', label: 'Labelled as', html: (x) => `<a href="${r}accounts/?filter=${encodeURIComponent(x.name)}">${esc(x.name)}</a><span class="muted sub">${x.group === 'exchange' ? 'Exchange' : 'Foundation'}</span>` },
    { key: 'sent', label: `Sent (${f.unit})`, num: true, fmt: n0 },
    { key: 'received', label: `Received (${f.unit})`, num: true, fmt: n0 },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0, phone: false },
  ];
  const pairColumns = [
    { key: 'from', label: 'From', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'to', label: 'To', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'amount', label: f.unit, num: true, fmt: n0 },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0, phone: false },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0 },
    { key: 'amount', label: f.unit, num: true, fmt: n0 },
  ];
  const reserve = usdc ? ' USDC leaving its reserve account is newly in circulation, and USDC sent back to it leaves circulation; the reserve is named from the token\'s own settings.' : '';
  const file = usdc ? 'flows-usdc' : 'flows';
  const none = (text) => `<p class="muted">${text}</p>`;
  const body = `
${pageHero(`${f.unit} · REAL MONEY MOVING`, 'Flows', usdc ? 'Large USDC transfers on Algorand, with the names on them.' : 'Large ALGO payments, with the exchanges, the Foundation, staking contracts and apps named.', W.moves ? [[n0(W.moves), `Large ${f.noun}s`, phrase], [`${compact(W.amount)} ${f.unit}`, 'Moved', phrase], [n0(W.accountCount), 'Accounts involved']] : [])}
<p class="finding">${finding}</p>
<p class="lede">${FLOWS_WHAT}. This page shows ${usdc ? 'USDC' : 'ALGO'}.${reserve} Exchanges and the Algorand Foundation are named from <a href="${r}methodology/index.html">cited labels</a>, staking contracts and apps from the chain, and other accounts by their own NFD where they have one. An exchange moving ${f.unit} between its own accounts shows up here too, so a ${f.noun} to or from an exchange isn't necessarily a customer's.</p>
${flowSwitcher(f.unit, r, w)}
${switcher}
${W.partial
  ? `<p class="notice">${f.archiveDone ? '' : f.archiveFrom ? `History is still being added: these totals reach back to ${utc(f.archiveFrom).slice(0, 7)} so far. ` : 'The years before the last one are still being added: for now these totals cover the last year. '}${w === 'all' ? '' : `This window starts on the first day of ${W.first ?? 'the month it falls in'}, so it can reach a few weeks past its name. `}Labelled accounts and group totals need every move, so they're only kept for the last year.</p>`
  : (w === '1y' ? f.completeYear : f.complete) ? '' : `<p class="notice">History is still filling in: ${f.noun}s here go back to ${f.from ? utc(f.from).slice(0, 10) : 'the first run'} so far, and reach back ${w === '1y' ? f.keepDays : f.days} days as it fills.</p>`}
<div class="tiles">
${tile(`${Noun}s, ${label}`, n0(W.moves), `${compact(W.amount)} ${f.unit}${W.big ? `, ${n0(W.big)} over ${compact(f.page)}` : ''}`)}
${tile(`Accounts, ${label}`, n0(W.accountCount), 'sending or receiving')}
${top ? tile(`Largest, ${label}`, `${compact(top.amount)} ${f.unit}`, `${nameOf(top.from, top.fromWho, top.fromName)} to ${nameOf(top.to, top.toWho, top.toName)}`) : ''}
</div>
${windowChart({ w, recent: f.recent, daily: f.daily.map((d) => ({ day: d.day, n: d.amount, moves: d.moves })), monthly: W.monthly, meta, toNow: true, aria: `${f.unit} moved in large ${f.noun}s, ${label}`, tip: (r) => `${compact(r.n)} ${f.unit} in ${n0(r.moves)} ${plural(r.moves, f.noun)}`, what: `${f.unit} moved in ${f.noun}s of ${n0(f.min)} ${f.unit} or more,` })}
<h2>Who sent the most, ${label}</h2>
${W.accounts.length ? `<label class="search-label" for="flows-account-search">Find an account</label>
<input id="flows-account-search" class="search" type="search" placeholder="Address, name or label" data-filter="flows-accounts" autocomplete="off">
${table('flows-accounts', accountColumns, W.accounts, { sorted: { key: 'sent', dir: 'descending' }, star: (a) => `a:${a.address}` })}
<p class="downloads">${W.accounts.length < W.accountCount ? `The ${n0(W.accounts.length)} that sent the most of ${n0(W.accountCount)} accounts` : `All ${n0(W.accountCount)} ${W.accountCount === 1 ? 'account' : 'accounts'}`} in a ${f.noun} of ${compact(f.min)} ${f.unit} or more ${phrase}, by what each sent in them. Find any of them by address, NFD or label and star it to watch it here and on the other tables. Smaller ${f.noun}s aren't counted.</p>` : none('None.')}
<h2>Largest, ${label}</h2>
${W.top.length ? table('flows-largest', flowColumns(r, f, YEAR_WINDOWS.has(w)), W.top, { sorted: { key: 'amount', dir: 'descending' } }) : none('None.')}
<h2>Latest, ${label}</h2>
${W.latest.length ? table('flows-recent', flowColumns(r, f, YEAR_WINDOWS.has(w)), W.latest, { sortable: false }) : none('None.')}
<h2>Labelled accounts, ${label}</h2>
${W.partial ? none('Only kept for the last year.') : W.labelled.length ? table('flows-labelled', labelColumns, W.labelled, { sorted: { key: 'sent', dir: 'descending' } }) : none(`No ${f.noun} to or from a labelled account.`)}
<p class="downloads">${Noun}s between accounts with the same label, such as one Kraken account to another, are left out. Labels only cover the largest ALGO accounts, so an exchange's smaller accounts count as unlabelled.</p>
<h2>Between groups, ${label}</h2>
${W.partial ? none('Only kept for the last year.') : W.pairs.length ? table('flows-groups', pairColumns, W.pairs, { sortable: false }) : none('None.')}
<details class="more"><summary>Day by day</summary>
${table('flows-days', dayColumns, [...f.daily].reverse(), { sortable: false })}
</details>
<p class="downloads">Download: <a href="${r}data/${file}.csv">CSV</a> (every ${f.noun} of the last ${f.days} days, whichever window this is) · <a href="${r}data/${file}.json">JSON</a></p>`;
  const description = `${FLOWS_WHAT}, ${phrase}: who sent the most, the largest and latest, with exchanges, the Foundation${usdc ? ', the USDC reserve' : ''}, staking contracts and apps named.`;
  return page({ title: `Flows, ${usdc ? 'USDC, ' : ''}${WINDOW_SHORT[w]} · ALGO Tables`, description, depth, active: 'Flows', body, meta });
}

const flowsWhoName = (w) => (w?.name ? `${w.name}${w.note ? ` (${w.note})` : ''}` : null);
// What an account sent and received in large moves, for its page.
const flowFinding = (label, f, t) =>
  `${esc(label)} ${[t.sent ? `sent ${compact(t.sent)} ${f.unit}` : null, t.received ? `received ${compact(t.received)} ${f.unit}` : null].filter(Boolean).join(' and ')} in ${f.noun}s of ${n0(f.min)} ${f.unit} or more over the last 90 days.`;
function flowsPendingPage({ meta, unit = 'ALGO' }) {
  const usdc = unit === 'USDC';
  const body = `
<h1>Flows</h1>
<p class="lede">${FLOWS_WHAT}, over the last 90 days. The first ${usdc ? 'transfers' : 'payments'} come in with the next collector run.</p>
${flowSwitcher(unit, usdc ? '../../' : '../')}`;
  return page({ title: `Flows${usdc ? ', USDC' : ''} · ALGO Tables`, description: `${FLOWS_WHAT}, over the last 90 days.`, depth: usdc ? 2 : 1, active: 'Flows', body, meta });
}



// Movers: tokens and projects busier or quieter than their usual.
const moverColumns = (link, root) => [
  { key: 'name', label: 'Name', html: (x) => link(x, root) },
  { key: 'now', label: 'Wallets, last 24 hours', num: true, fmt: walletFmt('24h') },
  { key: 'usual', label: 'Wallets, usual day', num: true, fmt: (v) => (v >= 10 ? n0(v) : n1(v)) },
  { key: 'ratio', label: 'Compared with usual', num: true, html: (x) => (x.ratio == null ? 'New' : x.ratio >= 1 ? `${x.ratio.toFixed(1)}×` : `${Math.round(x.ratio * 100)}%`), value: (x) => x.ratio ?? 1e9, phone: false },
];
function moversPage({ mv, tokens, apps, meta }) {
  const r = '../';
  const tokenLink = (x, root) => tokenLinker(root, pageSet(tokens))(x);
  const projectLinkCell = (x, root) => projectLink(apps, x, '24h', root);
  const section = (kind, title, rows, link, empty) => (rows.length ? `<h3>${title}</h3>\n${table(`mv-${kind}-${title.startsWith('Busier') ? 'up' : 'down'}`, moverColumns(link, r), rows, { sorted: { key: 'now', dir: 'descending' } })}` : `<h3>${title}</h3>\n<p class="muted">${empty}</p>`);
  const body = `
${pageHero('MOVERS · WHAT IS HEATING UP', 'Movers', 'The tokens and projects drawing more wallets than usual right now.', [[n0(mv.tokens.up.length), 'Tokens busier than usual'], [n0(mv.projects.up.length), 'Projects busier than usual']])}
<p class="lede">Tokens and projects busier or quieter than usual: the wallets active in the last 24 hours against the average day of the last 30. Only those with enough traffic to mean something are listed: ${n0(MIN_BUSY)} wallets or more for a rise, and ${n0(MIN_USUAL)} on an average day for a fall.</p>
<h2>Tokens</h2>
${section('tokens', 'Busier than usual', mv.tokens.up, tokenLink, 'No token is at least twice as busy as usual.')}
${section('tokens', 'Quieter than usual', mv.tokens.down, tokenLink, 'No token is down by half.')}
<h2>Projects</h2>
${section('projects', 'Busier than usual', mv.projects.up, projectLinkCell, 'No project is at least twice as busy as usual.')}
${section('projects', 'Quieter than usual', mv.projects.down, projectLinkCell, 'No project is down by half.')}
<p class="downloads">From the Tokens and Apps tables. A token or project not in their top 500 isn't covered. Download: <a href="${r}data/movers.json">JSON</a></p>`;
  return page({ title: 'Movers · ALGO Tables', description: 'Algorand tokens and projects busier or quieter than usual: wallets active in the last 24 hours against the average day of the last 30.', depth: 1, active: 'Movers', body, meta });
}
function moversPendingPage({ meta }) {
  return page({ title: 'Movers · ALGO Tables', description: 'Algorand tokens and projects busier or quieter than usual.', depth: 1, active: 'Movers', body: '<h1>Movers</h1>\n<p class="lede">Needs a month of token and app history. It appears when the tables have it.</p>', meta });
}

// Markets: ALGO's price against the other large coins over several windows.
const signed = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);
// In the tables: a small triangle for the direction and the size without a sign, two decimals for the hour.
const arrowed = (digits) => (v) => (v == null ? '—' : `${v > 0 ? '▲ ' : v < 0 ? '▼ ' : ''}${Math.abs(v * 100).toFixed(digits)}%`);
const placeOf = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`;
const WHERE_ALGO = (mk) => {
  const algo = mk.rows.find((r) => r.id === 'algorand');
  return algo ? mk.windows.map((w) => ({ window: w, change: algo.usd[w], vsBtc: algo.btc[w], ...(mk.standing[w] ?? {}) })) : [];
};
const WHERE_COLUMNS = [
  { key: 'window', label: 'Window' },
  { key: 'change', label: 'ALGO', num: true, fmt: arrowed(1), tone: true },
  { key: 'rank', label: 'Place among the coins', num: true, fmt: (v, x) => (v ? `${placeOf(v)} of ${x.of}` : '—') },
  { key: 'beaten', label: 'Coins it beat', num: true, fmt: (v) => (v == null ? '—' : n0(v)) },
  { key: 'vsBtc', label: 'Against BTC', num: true, fmt: arrowed(1), tone: true, phone: false },
];
function marketsPage({ mk, meta }) {
  const coinCell = (x) => `<span class="name">${esc(x.name)}</span><span class="muted sub">${esc(x.symbol)}</span>`;
  const price = (v) => (v >= 100 ? `$${n0(v)}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
  const phoneShown = new Set(['24h', '30d', '1y']);
  const changeCols = (of) => mk.windows.map((w) => ({ key: w, label: w, num: true, fmt: arrowed(w === '1h' ? 2 : 1), tone: true, value: (x) => x[of][w], phone: phoneShown.has(w) }));
  const rows = mk.rows.map((x) => ({ ...x, mark: x.id === 'algorand' }));
  const usdCols = [{ key: 'rank', label: '#', num: true, fmt: n0 }, { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name }, { key: 'price', label: 'Price', num: true, fmt: price, phone: false }, ...changeCols('usd')];
  const btcUsd = mk.rows.find((x) => x.id === 'bitcoin')?.price;
  const inBtc = (v) => (v == null ? '—' : v >= 1 ? v.toFixed(4) : v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))))));
  const btcCols = [{ key: 'rank', label: '#', num: true, fmt: n0 }, { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name }, { key: 'priceBtc', label: 'Price (BTC)', num: true, fmt: inBtc, value: (x) => (btcUsd > 0 ? x.price / btcUsd : null), phone: false }, ...changeCols('btc')];
  const where = WHERE_ALGO(mk);
  const yr = mk.standing['1y'];
  const yearChange = where.find((w) => w.window === '1y')?.change;
  const finding = yr && yearChange != null ? `Over the last year ALGO moved ${signed(yearChange)} in dollars, ${placeOf(yr.rank)} of ${yr.of} coins here, ahead of ${n0(yr.beaten)}.` : 'ALGO against the other large coins.';
  const body = `
${pageHero('MARKETS · ALGO AMONG THE LARGEST', 'Markets', 'ALGO next to the biggest coins in crypto, priced live.', [])}
<p class="finding">${finding}</p>
<p class="lede">ALGO's price change over a day, week, month, 90 days, 180 days, a year, 2, 3 and 5 years, next to the blockchains that compete with it and the largest as benchmarks. Prices only: this says how a coin's price moved, not why, and nothing about what it will do.</p>
<p class="muted" id="markets-live">The two tables further down follow prices live, every 15 seconds for coins on Binance (from its live price stream) and about once a minute for the rest, while this page is open; this table refreshes with the rest of the site every 15 minutes.</p>
<h2>Where ALGO stands</h2>
${table('markets-algo', WHERE_COLUMNS, where, { sortable: false })}
<h2>Price change</h2>
${table('markets-usd', usdCols, rows, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
<h2>Against BTC</h2>
<p class="muted">The same changes measured against Bitcoin's: whether a coin did better or worse than BTC over the window.</p>
${table('markets-btc', btcCols, rows, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
<p class="downloads">Prices from <a href="https://www.coingecko.com/">CoinGecko</a>, as of ${utc(mk.asOf)}. Download: <a href="../data/markets.json">JSON</a></p>`;
  return page({ title: 'Markets · ALGO Tables', description: "ALGO's price change over 24 hours, 7 days, 30 days, 90 days, 180 days, a year, 2, 3 and 5 years against the largest coins by market cap.", depth: 1, active: 'Markets', body, meta });
}
function marketsPendingPage({ meta }) {
  return page({ title: 'Markets · ALGO Tables', description: "ALGO's price change against the largest coins.", depth: 1, active: 'Markets', body: '<h1>Markets</h1>\n<p class="lede">The first comparison comes in with the next collector run.</p>', meta });
}


// Data status: what each part of the collector last did, so a stale number can be explained.
const STEP_INFO = {
  'chain tip': ['Chain tip', 'Chain'], 'new blocks': ['New blocks', 'Chain'], 'token transfers': ['Token transfers', 'Chain'], 'network sample': ['Network sample', 'Chain'],
  price: ['ALGO price', 'Prices'], 'price history': ['Price history', 'Prices'], markets: ['Coin prices', 'Prices'], technicals: ['Candles', 'Prices'], 'dex prices': ['Token prices (Pact, Tinyman)', 'Prices'],
  accounts: ['Account balances', 'Accounts'], names: ['Account names', 'Accounts'], 'largest accounts': ['Largest accounts', 'Accounts'], reti: ['Réti validators', 'Stake'], 'ways to stake': ['Ways to stake', 'Stake'],
  flows: ['Large payments', 'Flows'], 'loans near liquidation': ['Loans near liquidation', 'Lending'], 'lending pools': ['Lending pools', 'Lending'], stablecoins: ['Stablecoin supply', 'Lending'], liquidations: ['Liquidations', 'Lending'],
  'burn address tokens': ['Burn address tokens', 'Bonfire'], 'burn address pools': ['Burned liquidity pools', 'Bonfire'], history: ['Block history', 'Chain'], 'token history': ['Token history', 'Tokens'], 'token names': ['Token names', 'Tokens'], 'token pages': ['Token holders', 'Tokens'], 'token checks': ['Token checks', 'Tokens'],
  'falcon transactions': ['Falcon transactions', 'Quantum'], 'cross-checks': ['Cross-checks', 'Method'], 'app calls': ['App calls', 'Apps'], 'app names': ['App names', 'Apps'], 'app history': ['App history', 'Apps'], 'app checks': ['App checks', 'Apps'],
};
const NODELY_STEPS = new Set(['chain tip', 'new blocks', 'token transfers', 'network sample', 'accounts', 'largest accounts', 'reti', 'ways to stake', 'flows', 'loans near liquidation', 'lending pools', 'stablecoins', 'burn address tokens', 'burn address pools', 'history', 'token history', 'token names', 'token pages', 'falcon transactions', 'liquidations', 'app calls', 'app names', 'app history']);
const agoShort = (sec, now) => {
  const d = Math.max(0, now - sec);
  return d < 90 ? 'just now' : d < 5400 ? `${Math.round(d / 60)} min ago` : d < 172800 ? `${Math.round(d / 3600)} h ago` : `${Math.round(d / 86400)} days ago`;
};
export function stepStatus(rec, now) {
  if (!rec) return 'Waiting';
  if (rec.failed && (!rec.ok || rec.failed >= rec.ok)) return rec.ok && now - rec.ok < 3600 ? 'Retrying' : 'Failing';
  return rec.ok ? 'Working' : 'Waiting';
}
function statusPage({ health, meta }) {
  const now = meta.now;
  const rows = Object.entries(health.steps)
    .filter(([name]) => STEP_INFO[name])
    .map(([name, rec]) => {
      const chain = NODELY_STEPS.has(name);
      // A chain step has "worked" when it last read something; with the quota used up it is paused, not working.
      const status = chain && health.nodely.out ? 'Paused' : stepStatus(rec, now);
      return { name: STEP_INFO[name][0], group: STEP_INFO[name][1], status, ok: chain ? rec.read ?? null : rec.ok ?? null, error: status === 'Paused' ? 'Waiting for the daily quota to reset' : rec.error ?? null };
    });
  const failing = rows.filter((x) => x.status === 'Failing').length;
  const n = health.nodely;
  const lag = health.chain.tip != null && health.chain.round != null ? health.chain.tip - health.chain.round : null;
  const behind = meta.lastTime ? now - meta.lastTime : null;
  const quota = n.out
    ? `<p class="notice">Nodely's free daily quota is used up, so anything read from the chain is paused until ${utc(n.resetsAt)}. Prices and candles come from other sources and keep updating.</p>`
    : '';
  const paused = rows.filter((x) => x.status === 'Paused').length;
  const line = paused ? `${paused} parts that read the chain are paused until the quota resets.${failing ? ` ${failing} are failing.` : ''}` : failing ? `${failing} ${failing === 1 ? 'part is' : 'parts are'} failing right now.` : 'Every part of the collector is working.';
  const cols = [
    { key: 'group', label: 'Area' },
    { key: 'name', label: 'Part' },
    { key: 'status', label: 'Status' },
    { key: 'ok', label: 'Last read', num: true, html: (x) => (x.ok ? `${esc(agoShort(x.ok, now))}<span class="muted sub">${esc(utc(x.ok))}</span>` : '—'), value: (x) => x.ok ?? 0 },
    { key: 'error', label: 'Note', wrap: true, phone: false, html: (x) => (x.status === 'Working' ? '' : esc(x.error ?? '')) },
  ];
  const p = health.progress;
  const todo = [
    ['Block history', p.historyDone ? 'complete' : `${pct(p.historyProgress ?? 0, 0)} read`],
    ['Token history', p.tokenArchiveDone && !p.tokenDaysMissing ? 'complete' : `${n0(p.tokenDaysMissing)} days to go`],
    ['App history', p.appArchiveDone && !p.appDaysMissing ? 'complete' : `${n0(p.appDaysMissing)} days to go`],
    ['Liquidations history', p.liquidationsDone ? 'complete' : 'still filling'],
    ['Falcon history', p.quantumRoundsToGo ? `${n0(p.quantumRoundsToGo)} rounds to go` : 'complete'],
  ];
  const body = `
<h1>Data status</h1>
<p class="finding">${esc(line)}${behind != null ? ` The newest block here is ${esc(agoShort(meta.lastTime, now))}${lag != null && lag > 0 ? `, ${n0(lag)} rounds behind the chain` : ''}.` : ''}</p>
${quota}
<div class="tiles">
${tile('Nodely quota today', pct(Math.min(1, n.usedBytes / n.capBytes), 0), `${(n.usedBytes / 1e9).toFixed(2)} of ${(n.capBytes / 1e9).toFixed(1)} GB; resets ${utc(n.resetsAt)}`)}
${tile('This run may read', `${Math.round(n.runBytes / 1e6)} MB`, "an even share of what's left of the day")}
${tile('Last run', esc(agoShort(Date.parse(health.generatedAt) / 1000, now)), esc(utc(Date.parse(health.generatedAt) / 1000)))}
</div>
<h2>Each part of the collector</h2>
${table('status-steps', cols, rows, { sorted: { key: 'group', dir: 'ascending' }, sortable: false })}
<p class="downloads">A run starts about every 15 minutes, sooner while history is filling. Failing means its latest attempt failed and it hasn't worked in the last hour; Retrying means it failed but worked within the hour; Paused means it reads from Nodely and today's quota is used up. For parts that read from Nodely, last read is when one last downloaded something, so a quiet part with nothing due keeps its older time. Download: <a href="../data/health.json">JSON</a> · <a href="../data/manifest.json">the last run's checks</a></p>
<h2>History still filling</h2>
${table('status-history', [{ key: 'what', label: 'Dataset' }, { key: 'state', label: 'Progress', num: true }], todo.map(([what, state]) => ({ what, state })), { sortable: false })}
<p class="downloads">Older days fill in a little each run, within what Nodely's free quota allows. Tables built on them say when their early days are still partial.</p>`;
  return page({ title: 'Data status · ALGO Tables', description: 'Whether each part of the ALGO Tables collector is working, how far behind the chain it is, and how much history is still filling.', depth: 1, active: 'Method', body, meta });
}

// Technicals: ranges and plain indicator readings from candles. No signals, no verdicts.
const techPrice = (v) => (v == null ? '—' : v >= 100 ? `$${n0(v)}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
const techNum = (v) => (v == null ? '—' : v >= 100 ? n0(v) : v >= 1 ? v.toFixed(2) : v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))))));
const TECH_LABEL = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': '7 days', '30d': '30 days', '60d': '60 days', '90d': '90 days', '1y': '1 year', '2y': '2 years', '3y': '3 years', '5y': '5 years', All: 'All time' };
export function techRange(row, w) {
  const hl = row.win[w];
  if (!hl) return { window: w, hi: null, lo: null, fromHigh: null, fromLow: null, pos: null };
  const [hi, lo] = hl;
  return { window: w, hi, lo, fromHigh: row.price / hi - 1, fromLow: row.price / lo - 1, pos: hi > lo ? (row.price - lo) / (hi - lo) : null };
}

// Technicals charts: pre-drawn for each range and switched by the range buttons (app.js).
const CHART_DAY = 86400;
function thin(series, from, to) {
  // [day, value] pairs from `from` to `to`, one per bucket (the bucket's last value) so a long range stays near 360 points.
  const n = to - from + 1;
  const stepDays = Math.max(1, Math.ceil(n / 360));
  const out = [];
  for (let d = to; d >= from; d -= stepDays) out.push(d);
  return out.reverse().map((d) => [d, series.map((s) => s(d))]);
}
function logTicks(lo, hi) {
  const out = [];
  for (let p = Math.floor(Math.log10(lo)); p <= Math.ceil(Math.log10(hi)); p++) for (const m of [1, 2, 5]) {
    const v = m * 10 ** p;
    if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v);
  }
  return out.length >= 2 ? out : [lo, hi];
}
function dayLabelAt(d, spanDays) {
  const date = new Date(d * CHART_DAY * 1000);
  const mon = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return spanDays > 400 ? `${mon} ${String(date.getUTCFullYear()).slice(2)}` : `${mon} ${date.getUTCDate()}`;
}
// lines: [{ cls, get(day) -> value|null, name, fmt }]; log: log-scaled y axis.
function techLine({ from, to, lines, log, format, aria, endLabels }) {
  const W = 720;
  const H = 260;
  const L = 60;
  const R = endLabels ? 70 : 16;
  const T = 14;
  const B = 28;
  const pts = thin(lines.map((l) => l.get), from, to);
  const all = pts.flatMap(([, vs]) => vs).filter((v) => v > 0);
  if (all.length < 2) return '';
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const f = log ? Math.log : (v) => v;
  let ticks;
  if (log) {
    ticks = logTicks(lo, hi);
    lo = Math.min(lo, ticks[0]);
    hi = Math.max(hi, ticks.at(-1));
  } else {
    const step = niceStep((hi - lo || hi) / 4);
    lo = Math.max(0, Math.floor(lo / step) * step);
    hi = Math.ceil(hi / step) * step;
    ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
  }
  const y = (v) => T + (H - T - B) * (1 - (f(v) - f(lo)) / (f(hi) - f(lo) || 1));
  const x = (d) => L + ((d - from) / Math.max(1, to - from)) * (W - L - R);
  const grid = ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="tick" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${format(v)}</text>`).join('');
  const span = to - from;
  const xl = [0, 0.25, 0.5, 0.75, 1].map((p) => Math.round(from + span * p));
  const xs = xl.map((d, i) => `<text class="tick" x="${x(d).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === xl.length - 1 ? 'end' : 'middle'}">${dayLabelAt(d, span)}</text>`).join('');
  const paths = lines.map((l, k) => {
    let d = '';
    let pen = false;
    for (const [day, vs] of pts) {
      const v = vs[k];
      if (!(v > 0)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(day).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d ? `<path class="line ${l.cls}" d="${d}"/>` : '';
  }).join('');
  const labels = endLabels ? lines.map((l, k) => {
    const last = pts.at(-1)?.[1][k];
    return last > 0 ? `<text class="label end ${l.cls}" x="${(W - R + 6).toFixed(1)}" y="${(y(last) + 4).toFixed(1)}">${esc(l.short)} ${format(last)}</text>` : '';
  }).join('') : '';
  const every = Math.ceil(pts.length / 150);
  const hp = pts.filter((_, i) => i % every === 0);
  const band = (W - L - R) / Math.max(1, hp.length);
  const hits = hp.map(([day, vs]) => `<g class="bar"><title>${esc(`${new Date(day * CHART_DAY * 1000).toISOString().slice(0, 10)}: ${lines.map((l, k) => (vs[k] > 0 ? `${l.name} ${l.fmt(vs[k])}` : null)).filter(Boolean).join(', ')}`)}</title><path class="hit" d="M${(x(day) - band / 2).toFixed(1)},${T}h${band.toFixed(1)}v${H - T - B}h-${band.toFixed(1)}z"/></g>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${xs}${paths}${labels}${hits}</svg>`;
}
function rangeSet(group, ranges, def, draw, caption, legend) {
  const buttons = ranges.map((r) => `<button type="button" data-group="${group}" data-r="${esc(r.key)}"${r.key === def ? ' aria-pressed="true"' : ''}>${esc(r.label)}</button>`).join('');
  const figs = ranges.map((r) => `<figure class="chart range" data-group="${group}" data-r="${esc(r.key)}"${r.key === def ? '' : ' hidden'}>${draw(r)}<figcaption>${caption}</figcaption></figure>`).join('');
  return `<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>\n${legend ? `<p class="legend">${legend}</p>\n` : ''}${figs}`;
}
function technicalsCharts(ch, now) {
  const today = Math.floor(now / CHART_DAY);
  const A = ch.algo;
  const at = (arr, t0) => (d) => arr[d - t0] ?? null;
  const day0 = A.t0;
  const last = day0 + A.c.length - 1;
  const priceRanges = [['90', '3 months', 90], ['365', '1 year', 365], ['1095', '3 years', 1095], ['1825', '5 years', 1825], ['all', 'All', null]].map(([key, label, n]) => ({ key, label, from: n ? Math.max(day0, last - n + 1) : day0, to: last }));
  const usd = (v) => techPrice(v);
  const price = rangeSet('price', priceRanges, '365', (r) => techLine({
    from: r.from, to: r.to, log: true, format: usd, aria: "ALGO's price with its 50 and 200 day averages",
    lines: [
      { cls: 'l1', get: at(A.c, day0), name: 'Price', short: '', fmt: usd },
      { cls: 'l2', get: at(A.sma50, day0), name: '50-day average', short: '', fmt: usd },
      { cls: 'l3', get: at(A.sma200, day0), name: '200-day average', short: '', fmt: usd },
    ],
  }), "ALGO's daily closing price on a log scale, so equal distances are equal percentage moves, with the average of its last 50 and 200 closes. Hover for the numbers. Long ranges show one point per few days.",
  '<span class="key l1"></span> Price <span class="key l2"></span> 50-day average <span class="key l3"></span> 200-day average');
  const peers = ch.peers;
  let compare = '';
  if (peers.bitcoin && peers.ethereum) {
    const cmpRanges = [['30', '30 days', 30], ['90', '3 months', 90], ['365', '1 year', 365], ['1095', '3 years', 1095]].map(([key, label, n]) => ({ key, label, n, from: Math.max(day0, peers.bitcoin.t0, peers.ethereum.t0, peers.solana?.t0 ?? 0, last - n + 1), to: last }));
    const rebased = (arr, t0, from) => { const base = arr[from - t0]; return (d) => (base > 0 && arr[d - t0] > 0 ? (arr[d - t0] / base) * 100 : null); };
    compare = rangeSet('compare', cmpRanges, '365', (r) => techLine({
      from: r.from, to: r.to, log: false, endLabels: true, format: (v) => v.toFixed(0), aria: 'ALGO, BTC, ETH and SOL rebased to 100 at the start of the range',
      lines: [
        { cls: 'l1', get: rebased(A.c, day0, r.from), name: 'ALGO', short: 'ALGO', fmt: (v) => v.toFixed(1) },
        { cls: 'l2', get: rebased(peers.bitcoin.c, peers.bitcoin.t0, r.from), name: 'BTC', short: 'BTC', fmt: (v) => v.toFixed(1) },
        { cls: 'l3', get: rebased(peers.ethereum.c, peers.ethereum.t0, r.from), name: 'ETH', short: 'ETH', fmt: (v) => v.toFixed(1) },
        ...(peers.solana ? [{ cls: 'l4', get: rebased(peers.solana.c, peers.solana.t0, r.from), name: 'SOL', short: 'SOL', fmt: (v) => v.toFixed(1) }] : []),
      ],
    }), 'Each coin\'s daily closing price as a percentage of its price on the first day shown, so 100 is where it started: above is a gain, below a loss. Hover for the numbers.',
    `<span class="key l1"></span> ALGO <span class="key l2"></span> BTC <span class="key l3"></span> ETH${peers.solana ? ' <span class="key l4"></span> SOL' : ''}`);
  }
  return `<h2>ALGO's price</h2>\n${price}${compare ? `\n<h2>ALGO against BTC, ETH and SOL</h2>\n${compare}` : ''}`;
}
function technicalsPage({ tk, meta }) {
  const algo = tk.rows.find((x) => x.id === 'algorand');
  const winRows = tk.windows.map((w) => techRange(algo, w));
  const winCols = [
    { key: 'window', label: 'Window', html: (x) => esc(TECH_LABEL[x.window]), sort: (x) => tk.windows.indexOf(x.window) },
    { key: 'lo', label: 'Low', num: true, fmt: techPrice },
    { key: 'hi', label: 'High', num: true, fmt: techPrice },
    { key: 'fromHigh', label: 'From high', num: true, fmt: arrowed(1), tone: true },
    { key: 'fromLow', label: 'From low', num: true, fmt: arrowed(1), tone: true },
    { key: 'pos', label: 'Where in the range', num: true, fmt: (v) => (v == null ? '—' : pct(v, 0)) },
  ];
  const ind = (tf) => algo.ind[tf];
  const against = (v) => (v > 0 ? algo.price / v - 1 : null);
  const indRows = [
    { name: 'RSI (14)', h: ind('h')?.rsi ?? null, hv: null, d: ind('d')?.rsi ?? null, dv: null, rsi: true },
    ...[20, 50, 100, 200].map((n) => ({ name: `Average of the last ${n} closes`, h: ind('h')?.sma?.[n] ?? null, hv: against(ind('h')?.sma?.[n]), d: ind('d')?.sma?.[n] ?? null, dv: against(ind('d')?.sma?.[n]) })),
  ];
  const indCols = [
    { key: 'name', label: 'Indicator' },
    { key: 'h', label: '1 hour', num: true, fmt: (v, x) => (v == null ? '—' : x.rsi ? v.toFixed(1) : techPrice(v)) },
    { key: 'hv', label: 'Price against it', num: true, fmt: arrowed(1), tone: true, phone: false },
    { key: 'd', label: '1 day', num: true, fmt: (v, x) => (v == null ? '—' : x.rsi ? v.toFixed(1) : techPrice(v)) },
    { key: 'dv', label: 'Price against it', num: true, fmt: arrowed(1), tone: true, phone: false },
  ];
  const coinCell = (x) => `<span class="name">${esc(x.name)}</span><span class="muted sub">${esc(x.symbol)}</span>`;
  const peer = tk.rows.map((x) => {
    const y = techRange(x, '1y');
    const a = techRange(x, 'All');
    return { ...x, rsiH: x.ind.h?.rsi ?? null, rsiD: x.ind.d?.rsi ?? null, vs50: x.ind.d?.sma?.[50] > 0 ? x.price / x.ind.d.sma[50] - 1 : null, vs200: x.ind.d?.sma?.[200] > 0 ? x.price / x.ind.d.sma[200] - 1 : null, from1y: y.fromHigh, pos1y: y.pos, fromAll: a.fromHigh, mark: x.id === 'algorand' };
  });
  const peerCols = [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name },
    { key: 'price', label: 'Price', num: true, fmt: techPrice, phone: false },
    { key: 'rsiH', label: 'RSI 1h', num: true, fmt: (v) => (v == null ? '—' : v.toFixed(1)), phone: false },
    { key: 'rsiD', label: 'RSI 1d', num: true, fmt: (v) => (v == null ? '—' : v.toFixed(1)) },
    { key: 'vs50', label: 'Against 50-day average', num: true, fmt: arrowed(1), tone: true },
    { key: 'vs200', label: 'Against 200-day average', num: true, fmt: arrowed(1), tone: true, phone: false },
    { key: 'from1y', label: 'From 1-year high', num: true, fmt: arrowed(1), tone: true },
    { key: 'pos1y', label: 'Where in the 1-year range', num: true, fmt: (v) => (v == null ? '—' : pct(v, 0)), phone: false },
    { key: 'fromAll', label: 'From all-time high', num: true, fmt: arrowed(1), tone: true, phone: false },
  ];
  const y = techRange(algo, '1y');
  const finding = y.pos != null ? `ALGO is ${pct(y.pos, 0)} of the way up its 1-year range, ${pct(Math.abs(y.fromHigh), 0)} below its 1-year high.` : 'ALGO against its own highs and lows.';
  const body = `
${pageHero('TECHNICALS · THE PRICE, MEASURED', 'Technicals', "Ranges, RSI and moving averages for ALGO, plainly read.", [])}
<p class="finding">${finding}</p>
<p class="lede">Where ALGO's price sits in its range over every window from the last hour to all time, and plain readings from its price history: RSI and moving averages on hourly and daily candles. These are measurements, not buy or sell signals, and nothing here says what a price will do.</p>
<p class="muted" id="technicals-live">The ranges follow ALGO's price live, and the all-coins table follows each coin's price, redrawn every 15 seconds while this page is open; highs, lows and indicators refresh with the rest of the site every 15 minutes.</p>
${tk.charts ? technicalsCharts(tk.charts, meta.now) : ''}
<h2>ALGO's range</h2>
${table('tech-windows', winCols, winRows, { sortable: false, rowKey: (x) => x.window })}
<h2>ALGO's indicators</h2>
${table('tech-indicators', indCols, indRows, { sortable: false })}
<p class="downloads">RSI is Wilder's 14-period reading from 0 to 100 on closing prices; an average is the plain mean of the last 20, 50, 100 or 200 closes, hourly on the left and daily on the right. "Price against it" is how far the price is above (▲) or below (▼) that average.</p>
<h2>Every coin</h2>
${table('tech-coins', peerCols, peer, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
<p class="downloads">Candles from Binance's public market-data endpoint (USDT treated as a dollar) or, for coins it doesn't list, Coinbase's. ALGO's history starts ${esc(algo.since)} from ${esc(algo.source)}${algo.complete ? '' : ' (older candles are still being read, so "All time" can only widen)'}. Download: <a href="../data/technicals.json">JSON</a>${tk.charts ? ' · <a href="../data/technicals-charts.json">chart data (JSON)</a>' : ''}</p>`;
  return page({ title: 'Technicals · ALGO Tables', description: "ALGO's price against its highs and lows from the last hour to all time, with RSI and moving averages.", depth: 1, active: 'Technicals', body, meta });
}
function technicalsPendingPage({ meta }) {
  return page({ title: 'Technicals · ALGO Tables', description: "ALGO's price against its highs and lows.", depth: 1, active: 'Technicals', body: '<h1>Technicals</h1>\n<p class="lede">The first candles are being read; this page fills in over the next few collector runs.</p>', meta });
}

// Lending and Liquidations share one tab; this row switches between them.
const lendingTabs = (current, root) => `<nav class="subnav" aria-label="Folks Finance"><a href="${root}lending/index.html"${current === 'Lending' ? ' aria-current="page"' : ''}>Pools</a><a href="${root}liquidations/index.html"${current === 'Liquidations' ? ' aria-current="page"' : ''}>Liquidations</a></nav>`;
// Lending on Folks Finance: what each pool holds and charges, and who owes the most.
function lendingPage({ g, tokens, meta }) {
  const r = '../';
  const link = tokenLinker(r, tokens ? pageSet(tokens) : new Set());
  const assetCell = (x) => (x.id === 0 ? '<span class="name">ALGO</span><span class="muted sub">native asset</span>' : link({ id: x.id, name: x.name, unit: x.unit }));
  const amt = (v) => (v >= 100 ? n0(v) : v >= 1 ? v.toFixed(2) : v.toPrecision(2));
  const dollars = (v, x) => (v == null ? '<span class="muted">—</span>' : `$${n0(v)}`);
  const columns = [
    { key: 'asset', label: 'Asset', html: assetCell, sort: (x) => x.unit ?? x.name ?? '' },
    { key: 'deposits', label: 'Deposited', num: true, html: (x) => `${amt(x.deposits)}${x.depositsUsd != null ? `<span class="muted sub">$${n0(x.depositsUsd)}</span>` : ''}`, value: (x) => x.depositsUsd ?? x.deposits },
    { key: 'borrowed', label: 'Borrowed', num: true, html: (x) => `${amt(x.borrowed)}${x.borrowedUsd != null ? `<span class="muted sub">$${n0(x.borrowedUsd)}</span>` : ''}`, value: (x) => x.borrowedUsd ?? x.borrowed },
    { key: 'utilisation', label: 'Utilisation', num: true, fmt: (v) => pct(v, 0) },
    { key: 'borrowRate', label: 'Borrow rate', num: true, fmt: (v) => pct(v, 2) },
    { key: 'depositRate', label: 'Deposit rate', num: true, fmt: (v) => pct(v, 2) },
    { key: 'stableRate', label: 'Stable rate', num: true, fmt: (v) => (v == null ? '—' : pct(v, 2)), phone: false },
  ];
  const topColumns = [
    { key: 'share', label: 'Share of debt', num: true, fmt: (v) => pct(v, 1) },
    { key: 'borrowed', label: 'Borrowed', num: true, fmt: (v) => `$${n0(v)}` },
    { key: 'lender', label: 'Loan app', html: (x) => loanApp(x.app, r) },
    { key: 'owner', label: 'Owner', html: (x) => `<a href="${accountHref(x.owner ?? x.escrow, r)}">${short(x.owner ?? x.escrow)}</a>`, phone: false },
    { key: 'loan', label: 'Loan', html: (x) => `<a href="${lora.account(x.escrow)}">Open on Lora</a>`, sort: (x) => x.escrow, phone: false },
    { key: 'health', label: 'Health', num: true, fmt: (v) => v.toFixed(2) },
  ];
  const t = g.totals;
  const days = g.history.slice(-90);
  const mark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  const cash = (v) => `$${compact(v)}`;
  const atRisk = days.filter((d) => d.fall20 != null);
  const historyHtml = days.length >= 3
    ? `<h2>Over time</h2>
${barChart({ rows: days, value: (d) => d.borrowed, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ${cash(d.borrowed)} borrowed of ${cash(d.deposits)} deposited`, aria: 'Dollars borrowed each day', labelLast: true, fmt: cash, caption: "Dollars borrowed from the pools, one snapshot a day. It moves with ALGO's price as well as with borrowing, since most of it is valued in ALGO." })}
${atRisk.length >= 3 ? barChart({ rows: atRisk, value: (d) => d.fall20, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ${cash(d.fall20)} of debt in loans that a 20% fall in ALGO would make liquidatable, ${cash(d.fall10 ?? 0)} for 10%`, aria: 'Debt a 20% fall in ALGO would put at risk', labelLast: true, fmt: cash, caption: 'Debt in loans that could be liquidated if ALGO fell 20% (the ladder on the Liquidations page), one snapshot a day. A higher column is a more fragile day.' }) : ''}
${table('lending-days', [{ key: 'day', label: 'Day (UTC)' }, { key: 'deposits', label: 'Deposited', num: true, fmt: (v) => `$${n0(v)}` }, { key: 'borrowed', label: 'Borrowed', num: true, fmt: (v) => `$${n0(v)}` }, { key: 'loans', label: 'Open loans', num: true, fmt: n0, phone: false }, { key: 'under105', label: 'Health under 1.05', num: true, fmt: n0, phone: false }, { key: 'fall10', label: 'At risk if ALGO falls 10%', num: true, fmt: (v) => (v == null ? '—' : `$${n0(v)}`), phone: false }, { key: 'fall20', label: 'At risk if ALGO falls 20%', num: true, fmt: (v) => (v == null ? '—' : `$${n0(v)}`) }], [...g.history].reverse().slice(0, 60), { sorted: { key: 'day', dir: 'descending' } })}`
    : '<h2>Over time</h2>\n<p class="muted">A snapshot is kept each day; charts appear once there are three.</p>';
  const st = g.stables;
  const sdays = st?.history.slice(-90) ?? [];
  const stablesHtml = st?.coins.length
    ? `<h2>Stablecoins on Algorand</h2>
${table('lending-stables', [
      { key: 'unit', label: 'Stablecoin', html: (x) => link({ id: x.id, name: x.name, unit: x.unit }), sort: (x) => x.unit },
      { key: 'supply', label: 'In circulation', num: true, fmt: (v) => `$${n0(v)}` },
      { key: 'change7d', label: '7 days', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)) },
      { key: 'change30d', label: '30 days', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)), phone: false },
      { key: 'inFolks', label: 'Deposited in Folks Finance', num: true, fmt: (v) => (v == null ? '—' : `$${n0(v)}`), phone: false },
      { key: 'share', label: 'Share lent out', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)), phone: false },
    ], st.coins, { sorted: { key: 'supply', dir: 'descending' } })}
${sdays.length >= 3 ? barChart({ rows: sdays, value: (d) => d.total, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ${cash(d.total)} of USDC and USDt in circulation`, aria: 'Dollar stablecoins in circulation each day', labelLast: true, fmt: cash, caption: 'USDC and USDt in circulation, one reading a day. Stablecoins are worth a dollar each, so no price is needed.' }) : '<p class="muted">A reading is kept each day; the chart appears once there are three.</p>'}
<p class="muted">Circulating is the total minus what the issuer's reserve account holds and, for USDC, Circle's pre-mint reserve accounts (coins minted ahead of demand). Exchange accounts count as circulating. Only USDC and USDt are counted; smaller stablecoins aren't.</p>`
    : '';
  const body = `
${lendingTabs('Lending', r)}
${pageHero('LENDING · MONEY AT WORK', 'Lending', 'Real deposits earning real yield on Algorand, in the largest lender on the chain.', [[usd(t.deposits), 'Deposited', `${n0(g.rows.length)} pools`], [usd(t.borrowed), 'Put to work', `${pct(t.utilisation, 0)} of deposits`], [n0(g.loans), 'Open loans']])}
<p class="lede">What Folks Finance's lending pools hold and charge: ${usd(t.deposits)} deposited and ${usd(t.borrowed)} borrowed across ${n0(g.rows.length)} pools, ${pct(t.utilisation, 0)} of deposits in use. Folks Finance is the largest lender on Algorand.</p>
${stablesHtml}
<h2>Pools</h2>
${table('lending-pools', columns, g.rows, { sorted: { key: 'borrowed', dir: 'descending' } })}
${historyHtml}
${g.topLoans.length ? `<h2>Who owes the most</h2>\n${table('lending-top', topColumns, g.topLoans, { sorted: { key: 'share', dir: 'descending' } })}` : ''}
<p class="downloads">Rates are yearly. Utilisation is borrowed (variable and stable) over deposited. ${t.unpriced ? `${n0(t.unpriced)} ${plural(t.unpriced, 'pool')} without an oracle price ${t.unpriced === 1 ? 'is' : 'are'} not valued. ` : ''}Download: <a href="${r}data/lending.json">JSON</a></p>`;
  return page({ title: 'Lending · ALGO Tables', description: "Folks Finance's lending pools on Algorand: deposits, borrows, utilisation and rates for each asset, and who owes the most.", depth: 1, active: 'Lending', body, meta });
}
function lendingPendingPage({ meta }) {
  return page({ title: 'Lending · ALGO Tables', description: "Folks Finance's lending pools on Algorand.", depth: 1, active: 'Lending', body: '<h1>Lending</h1>\n<p class="lede">The first pools come in with the next collector run.</p>', meta });
}

// Quantum: Falcon (post-quantum) signatures in use on Algorand, counted from the chain.
const quantumPath = (w) => (w === '24h' ? 'quantum/index.html' : `quantum/${w}/index.html`);
function quantumPage({ qm, w, meta }) {
  const r = '../'.repeat(w === '24h' ? 1 : 2);
  const W = qm.windows[w];
  const switcher = `<nav class="windows" aria-label="Time window">${Object.keys(qm.windows).map((x) => `<a href="${r}${quantumPath(x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const columns = [
    { key: 'address', label: 'Account', html: (x) => `<a href="${accountHref(x.address, r)}">${short(x.address)}</a>`, sort: (x) => x.address },
    { key: 'transactions', label: 'Falcon transactions', num: true, fmt: n0 },
    { key: 'first', label: 'First seen', fmt: (v) => utc(v), value: (x) => x.first, phone: false },
    { key: 'last', label: 'Last seen', fmt: (v) => utc(v), value: (x) => x.last },
  ];
  const finding = qm.total60 > 0
    ? `${n0(W.transactions)} transactions signed with Falcon ${WINDOW_PHRASE[w]}${W.partial ? ' so far' : ''}, from ${n0(W.accounts)} ${plural(W.accounts, 'account')}.`
    : 'No Falcon transactions found in the days read so far.';
  const A = qm.adoption ?? [];
  const st = qm.adoptionStats ?? {};
  const aMark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  const adoptionHtml = A.length >= 3
    ? `<h2>Adoption</h2>
<div class="tiles">
${tile('New accounts', n0(st.newLast7), 'first seen in the last 7 full days')}
</div>
${barChart({ rows: A, value: (d) => d.accounts, xLabel: aMark, tip: (d) => `${dayLabel(d.day)}: ${n0(d.accounts)} Falcon accounts seen so far, ${n0(d.newAccounts)} of them new that day`, aria: 'Falcon accounts seen, cumulative', labelLast: true, caption: `Every account that has signed with Falcon, counted from the day it was first seen${qm.complete ? '' : ' (older days are still being read, so early days can only rise)'}. Hover a column for its numbers.` })}`
    : '';
  const body = `
${pageHero('POST-QUANTUM · LIVE ON MAINNET', 'Quantum', "Post-quantum Algorand isn't a roadmap. It's mainnet: real transactions, signed by real accounts, every day.", [[n0(qm.windows['24h'].transactions), 'Falcon transactions', 'last 24 hours'], [n0(qm.transactionsTotal), 'Falcon transactions in total', qm.complete ? 'since August 20, 2026' : 'counted so far'], [n0(qm.accountsSeen), 'Accounts signing with Falcon', qm.complete ? 'since August 20, 2026' : 'seen so far']])}
<p class="lede">Since August 20, 2026 Algorand accounts can sign with Falcon-1024, a signature scheme built to resist quantum computers. These accounts are opt-in and exist alongside normal ones. This counts the transactions they sign and the accounts behind them, straight from the chain. ${esc(finding)}</p>
<div class="tiles">
${tile(`Transactions ${WINDOW_PHRASE[w]}`, `${n0(W.transactions)}${W.partial ? '+' : ''}`, `from ${n0(W.accounts)} ${plural(W.accounts, 'account')}`)}
${tile('Transactions in total', n0(qm.transactionsTotal), qm.complete ? 'since August 20, 2026' : 'so far; older days are still being read')}
${tile('Accounts seen', n0(qm.accountsSeen), qm.complete ? 'since August 20, 2026' : 'so far')}
</div>
${qm.complete ? '' : '<p class="notice">Older days are still being read, so the totals can only rise.</p>'}
<h2>Activity by window</h2>
${table('quantum-windows', [{ key: 'w', label: 'Window', fmt: (v) => (v === 'all' ? 'Since launch' : WINDOW_LABEL[v] ?? v) }, { key: 'transactions', label: 'Falcon transactions', num: true, fmt: (v, row) => `${n0(v)}${row.partial ? ' so far' : ''}` }, { key: 'accounts', label: 'Active accounts', num: true, fmt: n0 }], qm.windowList, { sortable: false })}
<h2>Falcon transactions, ${WINDOW_LABEL[w].toLowerCase()}</h2>
${switcher}
${windowChart({ w, recent: qm.recent, daily: qm.daily, monthly: monthsFor(w, qm.monthly, qm.from), meta, aria: `Falcon transactions, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} Falcon transactions`, what: 'Falcon transactions' })}
${adoptionHtml}
${qm.accounts.length ? `<h2>Busiest accounts</h2>\n${table('quantum-accounts', columns, qm.accounts, { sorted: { key: 'transactions', dir: 'descending' } })}` : ''}
<p class="downloads">A few accounts can make most of the transactions (a minting or airdrop campaign can add hundreds of thousands), so the account count is the better measure of adoption. How this is counted is on <a href="${r}methodology/index.html">Method</a>. For how Algorand's post-quantum progress compares with other chains, see <a href="https://defillama.com/quantum-readiness">DefiLlama's Quantum Readiness</a>. Download: <a href="${r}data/quantum.json">JSON</a></p>`;
  return page({ title: `Quantum, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `Falcon post-quantum signatures in use on Algorand ${WINDOW_PHRASE[w]}: transactions and accounts, counted from the chain.`, depth: w === '24h' ? 1 : 2, active: 'Quantum', body, meta });
}
function quantumPendingPage({ meta }) {
  return page({ title: 'Quantum · ALGO Tables', description: 'Falcon post-quantum signatures in use on Algorand.', depth: 1, active: 'Quantum', body: '<h1>Quantum</h1>\n<p class="lede">The first days come in with the next collector run.</p>', meta });
}

// Bonfire: everything burned at the ARC-54 burn address, valued.
function bonfirePage({ bl, meta }) {
  const r = '../';
  const algoRow = bl.rows.find((x) => x[0] === 0);
  const days = (bl.history ?? []).slice(-365);
  const mark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  const chart = days.length >= 2
    ? `<h2>Over time</h2>
${barChart({ rows: days, value: (d) => d.value, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: about ${n0(d.value)} ALGO burned in total, ${n0(d.algo)} of it ALGO itself, across ${n0(d.tokens)} tokens`, aria: 'ALGO value of everything burned, each day', labelLast: true, caption: `What everything burned here is worth in ALGO, one reading a day since ${dayLabel(days[0].day)}. It moves with prices and pool depth as well as with new burns.` })}`
    : '<h2>Over time</h2>\n<p class="muted">The chart starts once there are two daily readings. The first was taken today.</p>';
  const body = `
${pageHero('BONFIRE · BURNED FOR GOOD', 'Bonfire', 'Everything sent to the ARC-54 burn address is gone forever. This is how much.', [[n0(bl.valueAlgo), 'Burned, in ALGO', 'all tokens valued'], [n0(bl.count), 'Tokens burned'], algoRow ? [n0(algoRow[4]), 'ALGO burned'] : null])}
<p class="lede">Bonfire is the ARC-54 burn address: anything sent there can never move again. This adds up what has been burned there, ALGO and tokens, including what sits inside the Tinyman and Pact liquidity tokens burned with it.</p>
<div class="tiles">
${tile('Burned, in ALGO', n0(bl.valueAlgo), `about, across ${n0(bl.priced)} priced tokens and ALGO`)}
${algoRow ? tile('ALGO burned', n0(algoRow[4]), `${n0(algoRow[9]?.held)} held, ${n0(algoRow[9]?.pools)} inside burned liquidity tokens`) : ''}
${tile('Tokens burned', n0(bl.count), `${n0(bl.priced)} have a price`)}
</div>
${chart}
<h2>Everything burned</h2>
<div id="bonfire-table" data-root="${r}"><p class="muted">Loading the list…</p></div>
<p class="downloads">As of ${utc(bl.asOf)}. How the value is worked out is on <a href="${r}methodology/index.html">Method</a>; the address itself is <a href="${accountHref(BURN, r)}">here</a>.</p>`;
  return page({ title: 'Bonfire · ALGO Tables', description: 'Everything burned at the Algorand Bonfire burn address, in ALGO and tokens, with what it is worth.', depth: 1, active: 'Bonfire', body, meta });
}
function bonfirePendingPage({ meta }) {
  return page({ title: 'Bonfire · ALGO Tables', description: 'Everything burned at the Algorand Bonfire burn address.', depth: 1, active: 'Bonfire', body: '<h1>Bonfire</h1>\n<p class="lede">The first readings come in with the next collector run.</p>', meta });
}

// Liquidations on Folks Finance: who was liquidated, who liquidated them and what moved.
// A Folks Finance loan app, named as apps are on the Apps table: its name linking to its account, then who runs it and its ID.
const loanApp = (app, root) => `<a class="tok" href="${accountHref(appAddress(app), root)}">${esc(LOAN_APPS[app] ?? `App ${app}`)}</a><span class="muted sub">Folks Finance · ${app}</span>`;
const LIQ_WHAT = 'Every liquidation on Folks Finance, the largest lender on Algorand';
function liquidationsPage({ q, tokens, apps, meta }) {
  const r = '../';
  const pages = tokens ? pageSet(tokens) : new Set();
  const link = tokenLinker(r, pages);
  // ALGO has no token page; any other asset is shown as on Tokens: name, then unit and ID.
  const assetCell = (id, name, unit) => (id === 0 ? '<span class="name">ALGO</span><span class="muted sub">native asset</span>' : link({ id, name, unit }));
  const amt = (v) => (v >= 100 ? n0(v) : v >= 1 ? v.toFixed(2) : v.toPrecision(2));
  const w = q.windows;
  const day = w['24h'];
  const month = w['30d'];
  const year = w['1y'];
  const finding = year.count
    ? `${n0(day.count)} ${plural(day.count, 'loan')} liquidated in the last 24 hours, ${n0(month.count)} in the last 30 days and ${n0(year.count)} in the last year, by ${n0(year.liquidators)} liquidators.`
    : 'No liquidations in the last year.';
  const columns = [
    { key: 'time', label: 'Time', value: (x) => x.time, sort: (x) => x.time, fmt: (v) => utc(v) },
    { key: 'lender', label: 'Loan app', html: (x) => loanApp(x.app, r) },
    { key: 'escrow', label: 'Liquidated loan', html: (x) => `<a href="${accountHref(x.escrow, r)}">${short(x.escrow)}</a>`, phone: false },
    { key: 'repaid', label: 'Repaid', num: true, html: (x) => `${amt(x.repaid)}${x.usd != null ? `<span class="muted sub">$${n0(x.usd)}</span>` : ''}`, value: (x) => x.repaid },
    { key: 'assetName', label: 'Borrowed asset', html: (x) => assetCell(x.asset, x.assetFull, x.assetUnit) },
    { key: 'seized', label: 'Collateral taken', num: true, html: (x) => amt(x.seized), value: (x) => x.seized, phone: false },
    { key: 'collateralName', label: 'Collateral asset', html: (x) => assetCell(x.collateral, x.collateralFull, x.collateralUnit), phone: false },
    { key: 'liquidator', label: 'Liquidator', html: (x) => `<a href="${accountHref(x.liquidator, r)}">${short(x.liquidator)}</a>`, phone: false },
    { key: 'tx', label: 'Transaction', html: (x) => `<a href="${LORA}/transaction/${x.tx}">${x.tx.slice(0, 8)}…</a>`, phone: false },
  ];
  const assetColumns = [
    { key: 'asset', label: 'Borrowed asset', html: (x) => assetCell(x.id, x.name, x.unit) },
    { key: 'count', label: 'Liquidations', num: true, fmt: n0 },
    { key: 'repaid', label: 'Repaid', num: true, fmt: n0 },
    { key: 'usd', label: 'Value (USD)', num: true, fmt: (v, x) => (x.valued ? `$${n0(v)}` : v ? `$${n0(v)}+` : '—'), phone: false },
  ];
  const liquidatorColumns = [
    { key: 'liquidator', label: 'Liquidator', html: (x) => `<a href="${accountHref(x.liquidator, r)}">${short(x.liquidator)}</a>` },
    { key: 'count', label: 'Liquidations', num: true, fmt: n0 },
    { key: 'share', label: 'Share', num: true, fmt: (v) => pct(v, 0) },
    { key: 'escrows', label: 'Loans', num: true, fmt: n0, phone: false },
    { key: 'usd', label: 'Repaid (USD)', num: true, fmt: (v, x) => (x.valued ? `$${n0(v)}` : v ? `$${n0(v)}+` : '—'), phone: false },
  ];
  const lenderColumns = [
    { key: 'lender', label: 'Loan app', html: (x) => loanApp(x.app, r) },
    { key: 'count', label: 'Liquidations, 30 days', num: true, fmt: n0 },
  ];
  const pos = q.positions;
  // A symbol two assets share (two WETH) gets its asset ID, so they can be told apart.
  const inline = (list) => {
    const count = {};
    for (const a of list) count[a.unit || a.name] = (count[a.unit || a.name] ?? 0) + 1;
    return list.map((a) => (a.id === 0 ? 'ALGO' : `<a class="tok" href="${pages.has(a.id) ? `${r}token/${a.id}/index.html` : lora.asset(a.id)}">${esc(a.unit || a.name || `ASA ${a.id}`)}${count[a.unit || a.name] > 1 ? ` ${a.id}` : ''}</a>`)).join(', ');
  };
  const dropText = (x) => (x.drop == null ? '<span class="muted">—</span>' : x.drop === 0 ? 'Now' : `−${(x.drop * 100).toFixed(1)}%${pos.algo ? `<span class="muted sub">ALGO at $${(pos.algo * (1 - x.drop)).toFixed(4)}</span>` : ''}`);
  const ladderColumns = [
    { key: 'drop', label: 'If ALGO falls', num: true, fmt: (v) => `${(v * 100).toFixed(0)}%${pos.algo ? ` (to $${(pos.algo * (1 - v)).toFixed(4)})` : ''}` },
    { key: 'loans', label: 'Loans that can be liquidated', num: true, fmt: n0 },
    { key: 'debt', label: 'Debt they owe', num: true, fmt: (v) => `$${n0(v)}` },
  ];
  const posColumns = [
    { key: 'drop', label: 'ALGO fall to liquidation', num: true, html: dropText, value: (x) => x.drop ?? 9, sort: (x) => x.drop ?? 9 },
    { key: 'health', label: 'Health', num: true, html: (x) => `${x.health.toFixed(3)}${x.health < 1 ? '<span class="muted sub">can be liquidated</span>' : ''}`, value: (x) => x.health },
    { key: 'lender', label: 'Loan app', html: (x) => loanApp(x.app, r) },
    { key: 'loan', label: 'Loan', html: (x) => `<a href="${lora.account(x.escrow)}">Open on Lora</a>`, sort: (x) => x.escrow, phone: false },
    { key: 'owner', label: 'Owner', html: (x) => (x.owner ? `<a href="${accountHref(x.owner, r)}">${short(x.owner)}</a>` : `<a href="${accountHref(x.escrow, r)}">${short(x.escrow)}</a>`), phone: false },
    { key: 'borrowed', label: 'Borrowed', num: true, html: (x) => `$${n0(x.borrowed)}<span class="muted sub">${inline(x.borList)}</span>`, value: (x) => x.borrowed, wrap: true },
    { key: 'collateral', label: 'Collateral', num: true, html: (x) => `$${n0(x.collateral)}<span class="muted sub">${inline(x.colList)}</span>`, value: (x) => x.collateral, wrap: true },
  ];
  const posAppColumns = [
    { key: 'lender', label: 'Loan app', html: (x) => loanApp(x.app, r) },
    { key: 'loans', label: 'Loans over $10', num: true, fmt: n0 },
    { key: 'borrowed', label: 'Borrowed', num: true, fmt: (v) => `$${n0(v)}`, phone: false },
    { key: 'below11', label: 'Under 1.10', num: true, fmt: n0 },
    { key: 'below105', label: 'Under 1.05', num: true, fmt: n0 },
    { key: 'below1', label: 'Under 1', num: true, fmt: n0 },
  ];
  const posTotals = pos ? pos.apps.reduce((t, a) => ({ loans: t.loans + a.loans, borrowed: t.borrowed + a.borrowed, b105: t.b105 + a.below105, b11: t.b11 + a.below11 }), { loans: 0, borrowed: 0, b105: 0, b11: 0 }) : null;
  const closest = pos
    ? `<h2>Closest to liquidation</h2>
<p class="finding">${n0(posTotals.loans)} loans of $10 or more owe $${compact(posTotals.borrowed)} between them; ${n0(posTotals.b11)} have a health under 1.10 and ${n0(posTotals.b105)} under 1.05. Health is collateral (times each asset's collateral factor) over borrowing (times its borrow factor); a loan under 1 can be liquidated. A loan stuck under 1 for long is usually too small to bother with, or its collateral has too little left to repay what it owes.</p>
${pos.ladder.length ? `<h2>If ALGO falls</h2>
<p>Loans that could be liquidated if the price of ALGO, and of tokens priced off it (xALGO, tALGO, gALGO), fell by this much from now, with every other asset held flat. It counts loans already liquidatable, and leaves out loans that don't get nearer, such as ALGO borrowed against xALGO.</p>
${table('liq-ladder', ladderColumns, pos.ladder, { sorted: { key: 'drop', dir: 'ascending' }, sortable: false })}` : ''}
${table('liq-apps', posAppColumns, pos.apps.filter((a) => a.loans), { sorted: { key: 'below105', dir: 'descending' } })}
${table('liq-loans', posColumns, pos.rows, { sorted: { key: 'health', dir: 'ascending' } })}
<p class="muted">The ${n0(pos.rows.length)} loans closest to liquidation, as of ${utc(pos.asOf)}, valued from the chain with the prices Folks Finance's own oracle holds. Loans holding an LP token aren't valued here. Folks Finance has no button for liquidating a loan: liquidators are bots, and its <a href="https://docs.folks.finance/architecture/liquidation">liquidation docs</a> explain how it works. Each loan's escrow account, with its on-chain state, opens on Lora.</p>`
    : '';
  const dayRows = q.daily.slice(-60).reverse();
  const recentDays = q.series.slice(-90);
  const mark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  const dayChart = recentDays.some((d) => d.count > 0)
    ? barChart({ rows: recentDays, value: (d) => d.count, xLabel: mark, tip: (d) => `${dayLabel(d.day)}${d.partial ? ' so far' : ''}: ${n0(d.count)} ${plural(d.count, 'liquidation')}`, aria: 'Liquidations each day, last 90 days', labelLast: false, caption: 'Liquidations each UTC day, last 90 days. The lighter column is today so far.' }) +
      (recentDays.filter((d) => d.algo != null).length > 1 ? lineChart({ rows: recentDays, value: (d) => d.algo, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ALGO $${d.algo?.toFixed(4) ?? '—'}`, aria: "ALGO's price each day, last 90 days", format: (v) => `$${v.toFixed(2)}`, caption: "ALGO's price on the same days, on its own axis: each day's last reading, or its opening price before collection began." }) : '')
    : '';
  const body = `
${lendingTabs('Liquidations', r)}
<h1>Liquidations</h1>
<p class="lede">${LIQ_WHAT}: the loan, who liquidated it, what they repaid and the collateral they took.</p>
<p class="finding">${finding}</p>
<div class="tiles">${tile('Last 24 hours', n0(day.count), `${n0(day.escrows)} loans`)}${tile('Last 7 days', n0(w['7d'].count), `${n0(w['7d'].escrows)} loans`)}${tile('Last 30 days', n0(month.count), `${n0(month.escrows)} loans`)}${tile('Last year', n0(year.count), `${n0(year.escrows)} loans`)}</div>
${closest}
<h2>Borrowed assets repaid, last 30 days</h2>
${table('liq-assets', assetColumns, month.assets, { sorted: { key: 'count', dir: 'descending' } })}
<p class="muted">Dollar values are for ALGO and USDC only; a + means other assets were repaid too and aren't valued.</p>
${year.top?.length ? `<h2>Who liquidates, last year</h2>
<p class="muted">${n0(year.liquidators)} ${plural(year.liquidators, 'account')} did them; the top 3 did ${pct(year.topShare, 0)}. Liquidators take the collateral at a discount to the debt they repay, so the repaid amount is what they paid, not what they made.</p>
${table('liq-liquidators', liquidatorColumns, year.top, { sorted: { key: 'count', dir: 'descending' } })}` : ''}
<h2>By loan app, last 30 days</h2>
${table('liq-lenders', lenderColumns, month.lenders, { sorted: { key: 'count', dir: 'descending' } })}
<h2>Most recent liquidations</h2>
<label class="search-label" for="liq-search">Find an account or asset</label>
<input id="liq-search" class="search" type="search" placeholder="Address or asset" data-filter="liq-table" autocomplete="off">
${table('liq-table', columns, q.rows.slice(0, 500), { sorted: { key: 'time', dir: 'descending' } })}
<h2>Per day</h2>
${dayChart}
<h3>Last 60 days</h3>
${table('liq-days', [{ key: 'day', label: 'Day (UTC)' }, { key: 'count', label: 'Liquidations', num: true, fmt: n0 }, { key: 'algo', label: 'ALGO price', num: true, fmt: (v) => (v == null ? '—' : `$${v.toFixed(4)}`) }], dayRows, { sorted: { key: 'day', dir: 'descending' } })}
<p class="downloads">A liquidation is a call to one of Folks Finance's six loan apps (v2) of its <code>liquidate</code> method, read from the chain; the repayment is the transaction just before it in the group and the collateral is the f-token sent to the liquidator. Showing the newest 500 of ${n0(q.rows.length)}. ALGO's price is each day's last reading, or its opening price for days before collection began. Download: <a href="${r}data/liquidations.csv">CSV</a> · <a href="${r}data/liquidations.json">JSON</a>${pos ? ` · <a href="${r}data/loans-at-risk.csv">loans closest to liquidation (CSV)</a>` : ''}</p>`;
  return page({ title: 'Liquidations · ALGO Tables', description: `${LIQ_WHAT}: each liquidated loan, the liquidator, what was repaid and the collateral taken.`, depth: 1, active: 'Liquidations', body, meta });
}
function liquidationsPendingPage({ meta }) {
  const body = `<h1>Liquidations</h1>\n<p class="lede">${LIQ_WHAT}. The first ones come in with the next collector run.</p>`;
  return page({ title: 'Liquidations · ALGO Tables', description: `${LIQ_WHAT}.`, depth: 1, active: 'Liquidations', body, meta });
}

// An account's own page: its blocks against what its stake predicts, its pay, and its keys.
const expectedFmt = (v) => (ok(v) ? (v >= 100 ? n0(v) : v.toFixed(1)) : '—');
function spanText(sec) {
  const h = sec / 3600;
  const m = n0(Math.max(1, h * 60));
  if (h < 1) return `${m} ${m === '1' ? 'minute' : 'minutes'}`;
  const t = h < 10 ? n1(h) : n0(h);
  if (h < 48) return `${t} ${t === '1' ? 'hour' : 'hours'}`;
  return `${n0(h / 24)} days`;
}
function agoText(sec, now) {
  return `${spanText(now - sec)} ago`;
}
// A block pays its proposer only while the proposer holds 30,000 to 70 million ALGO.
const PAY_MIN = 30_000;
const PAY_MAX = 70_000_000;
const outsidePay = (stake) => (stake < PAY_MIN ? 'under 30,000' : stake > PAY_MAX ? 'over 70 million' : null);
const aboutDay = (sec) => utc(sec).slice(0, 10);
// The balance sentences come from a snapshot taken every 6 hours; the account page swaps them for the live balance
// when the chain disagrees (app.js reads these data attributes).
const snap = (b, text, compactStyle = false) => `<span class="snap" data-snap="${b.algo}" data-asof="${utc(b.asOf)}" data-rank="${ordinal(b.rank)}"${compactStyle ? ' data-compact="1"' : ''}>${text}</span>`;
const nthLargest = (rank) => (rank === 1 ? 'the largest' : `the ${ordinal(rank)} largest`);

function accountChart(daily) {
  if (daily.filter((d) => d.blocks > 0).length < 2) return '';
  return barChart({
    rows: daily,
    value: (d) => d.blocks,
    xLabel: (d) => (d.day.endsWith('-01') ? dayLabel(d.day) : ''),
    tip: (d) => `${dayLabel(d.day)}${d.partial ? ' so far' : ''}: ${n0(d.blocks)} ${d.blocks === 1 ? 'block' : 'blocks'}, ${n0(d.payout)} ALGO paid${d.suspensions ? ', suspended' : ''}`,
    aria: 'Blocks proposed each day',
    labelLast: false,
    caption: 'Blocks the account proposed each UTC day. The lighter column is today so far; hover a column for its pay. The day-by-day table below has every day with a block.',
  });
}

// The part of an account page the browser fills from the chain: balance, status, tokens held and the account's
// facts, the same on every account page and on the lookup. What this site collected follows it.
let LIVE = { online: null, blockTime: null };
let HAS_FLOWS = false;
const liveBlock = (address, proposer = false) => `<div id="lookup" data-address="${address}" data-algod="https://mainnet-api.4160.nodely.dev" data-indexer="https://mainnet-idx.4160.nodely.dev" data-root="../../"${proposer ? ' data-proposer="1"' : ''}${ok(LIVE.online) ? ` data-online="${LIVE.online}"` : ''}${ok(LIVE.blockTime) ? ` data-block-time="${LIVE.blockTime}"` : ''}>
<div id="lookup-out"><p class="muted">Asking the chain…</p></div>
</div>`;

function accountFacts(p, meta) {
  const none = (text) => `<span class="muted">${text}</span>`;
  const when = (sec) => (sec ? `, about ${agoText(sec, meta.now)}` : '');
  const blockLink = (round) => `<a href="${lora.block(round)}">${n0(round)}</a>`;
  const expired = p.keyLast && p.keyLast <= meta.round;
  const suspended = p.daily.filter((d) => d.suspensions > 0);
  const outside = p.eligible && p.stake > 0 ? outsidePay(p.stake) : null;
  // Status, keys, last block and heartbeat are read live above; what's left is what only the collector knows.
  const rows = [
    ['Takes rewards', p.eligible == null ? '—' : p.eligible ? (outside ? `yes, but it holds ${outside} ALGO` : 'yes') : 'no', p.eligible === true ? (outside ? 'a block pays only while its proposer holds 30,000 to 70 million ALGO, so its blocks earn nothing for now' : 'its blocks earn the proposer payout') : p.eligible === false ? 'its blocks earn no payout; an account opts in by paying a 2 ALGO fee when it registers its keys' : null],
    ['Stake', p.stake > 0 ? `${n0(p.stake)} ALGO` : p.stake === 0 ? none('none online') : none('not checked yet'), p.share ? `${share(p.share)} of online stake, ${nthLargest(p.rank)}` : null],
    ['Suspended, last 90 days', suspended.length ? `${n0(p.windows['90d'].suspensions)} ${p.windows['90d'].suspensions === 1 ? 'time' : 'times'}: ${suspended.map((d) => dayLabel(d.day)).join(', ')}` : 'never', suspended.length ? 'the protocol suspends an account that goes too long without a block for its stake, or misses a heartbeat challenge' : null],
    ['Checked', p.checkedAt ? agoText(p.checkedAt, meta.now) : none('not yet'), 'status, stake and keys are read from algod every 6 hours'],
  ];
  const body = rows.map(([label, value, note]) => `<tr><th scope="row">${esc(label)}</th><td>${value}${note ? `<span class="muted sub">${esc(note)}</span>` : ''}</td></tr>`).join('\n');
  return `<h2>Rewards and suspensions</h2>
<div class="card"><table class="facts"><tbody>
${body}
</tbody></table></div>`;
}

// What the other tables know about an account: the app it belongs to, the projects it deploys,
// the tokens it's one of the largest holders of, and the tokens whose settings name it.
const tokenLabel = (t) => t.name || t.unit || `ASA ${t.id}`;
const joinAnd = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
function accountSections(a, apps, r) {
  const out = [];
  if (a.label) {
    const l = a.label;
    out.push(`<h2>Whose account it is</h2>
<p>${esc(l.from)} labels this account ${l.kind === 'exchange' ? `as ${esc(l.label)}'s, an exchange` : `as ${esc(l.label)}'s`}. The chain can't confirm a label like this, so ALGO Tables shows where it comes from: ${esc(l.source)}.</p>`);
  }
  if (a.balance) {
    const b = a.balance;
    const what = b.protocol === 'FeeSink' ? ' This is the FeeSink, the protocol account that pays block proposers.' : b.protocol === 'Rewards pool' ? ' This is the rewards pool, a protocol account.' : '';
    const status = b.status === 'Online' ? `Its ALGO is online${b.eligible ? ' and takes rewards' : ', without taking rewards'}.` : b.status === 'Offline' ? 'Its ALGO is offline.' : "Its ALGO doesn't take part in consensus.";
    out.push(`<h2>ALGO balance</h2>
<p>It holds ${snap(b, `${n0(b.algo)} ALGO, ${share(b.share)} of all ALGO: the ${b.rank === 1 ? 'largest' : `${ordinal(b.rank)} largest`} balance on Algorand`)}.${what} ${status}${b.rekeyed ? ' Another account signs its transactions: it has been rekeyed.' : ''}</p>
<p class="downloads">Balances over 1M ALGO are listed every 6 hours; this one is as of ${utc(b.asOf)}. <a href="${r}accounts/index.html">All the largest accounts</a></p>`);
  }
  const pool = RETI_POOLS.get(a.address);
  const staker = pool ? null : STAKERS.get(a.address);
  if (staker && !a.app) {
    out.push(`<h2>Whose account it is</h2>
<p>This account is ${esc(staker.about)}. <a href="${r}stake/ways/index.html">All the ways to stake</a></p>`);
  }
  if (a.app || pool) {
    const x = a.app ?? { id: pool.app };
    const project = x.projectSlug
      ? `<a href="${r}project/${x.projectSlug}/index.html">${esc(x.projectName ?? short(x.project))}</a>`
      : x.project && !x.project.includes(':')
        ? `<a href="${accountHref(x.project, r)}">${esc(x.projectName ?? short(x.project))}</a>`
        : x.projectName ? esc(x.projectName) : '';
    const reti = pool
      ? ` It is pool ${pool.pool} of <a href="${retiHref(pool.validator, r)}">${esc(pool.name)}</a>, a Réti validator that keeps ${commissionFmt(pool.commission)} of what its pools are paid. Stakers' ALGO sits in this account, which goes online to propose blocks for them.${a.address === TARDLY_POOL ? ` <a href="https://algotard.io/tardly">Tardly</a>, Algotardio's no-loss lottery (app <a href="${lora.app(TARDLY_APP)}">${TARDLY_APP}</a>), stakes its depositors' ALGO here, alongside other people staking in the pool directly.` : ''}`
      : staker
        ? ` It is ${esc(staker.about)}. <a href="${r}stake/ways/index.html">All the ways to stake</a>`
        : ' An app keeps its own ALGO and tokens in its account, such as a pool\'s reserves.';
    out.push(`<h2>Whose account it is</h2>
<p>This is the account of app ${x.id} (<a href="${lora.app(x.id)}">on Lora</a>)${x.name ? `, ${esc(x.name)}` : ''}${project ? `, part of ${project}` : ''}.${reti}</p>`);
  }
  for (const [list, f, title, id] of [[a.moves, FLOW_ASSETS.algo, 'Large payments', 'account-moves'], [a.usdcMoves, FLOW_ASSETS.usdc, 'Large USDC transfers', 'account-usdc-moves']]) {
    if (!list?.length) {
      if (f === FLOW_ASSETS.algo && HAS_FLOWS) out.push(`<h2>${title}</h2>\n<p class="muted">No payments of ${n0(f.min)} ALGO or more in the last 90 days.</p>`);
      continue;
    }
    const columns = [
      { key: 'time', label: 'When (UTC)', fmt: (v) => whenFmt(v) },
      { key: 'way', label: '', value: (m) => (m.from === a.address ? 'Sent' : 'Received') },
      { key: 'amount', label: f.unit, num: true, fmt: n0 },
      { key: 'other', label: 'To or from', html: (m) => flowSide(m, m.from === a.address ? 'to' : 'from', r), wrap: true },
    ];
    out.push(`<h2>${title}</h2>
${table(id, columns, list, { sortable: false })}
<p class="downloads">${f.noun[0].toUpperCase()}${f.noun.slice(1)}s of ${n0(f.min)} ${f.unit} or more in the last 90 days${list.length === 25 ? ', the 25 most recent' : ''}. <a href="${r}${FLOW_PATH[f.unit]}">All large ${f.unit === 'USDC' ? 'USDC transfers' : 'payments'}</a></p>`);
  }
  if (a.projects.length) {
    const c30 = apps?.windows['30d'].coverage;
    const days30 = !c30 || c30.complete ? 'last 30 days' : `${n0(c30.days)} ${c30.days === 1 ? 'day' : 'days'} so far`;
    const name = (x) => (x.key === a.address ? "This account's apps" : x.name ?? short(x.key));
    const columns = [
      { key: 'key', label: 'Project', html: (x) => (x.slug ? `<a class="tok" href="${r}project/${x.slug}/index.html">${esc(name(x))}</a>` : esc(name(x))) },
      { key: 'wallets_24h', label: 'Wallets, 24h', num: true, fmt: n0 },
      { key: 'calls_24h', label: 'Calls, 24h', num: true, fmt: n0 },
      ...(c30?.days ? [{ key: 'wallets_30d', label: `Wallets a day, ${days30}`, num: true, fmt: walletFmt('30d') }] : []),
    ];
    out.push(`<h2>Apps it deploys</h2>
${table('account-projects', columns, a.projects, { sortable: false })}
<p class="downloads">Apps it deployed, directly or through apps it made, count for these projects on the Apps table.</p>`);
  }
  if (a.holdings.length) {
    const columns = [
      { key: 'id', label: 'Token', html: (t) => `<a class="tok" href="${r}token/${t.id}/index.html">${esc(tokenLabel(t))}</a><span class="muted sub">${t.unit && t.name ? `${esc(t.unit)} · ` : ''}${t.id}</span>` },
      { key: 'amount', label: 'Amount', num: true, fmt: amount },
      { key: 'share', label: 'Share of circulating', num: true, fmt: share },
      { key: 'rank', label: 'Rank', num: true, fmt: (v) => ordinal(v) },
    ];
    out.push(`<h2>Among the largest holders</h2>
${table('account-holdings', columns, a.holdings, { sortable: false })}
<p class="downloads">Tokens with a page here where this account is one of the 10 largest holders, with over 0.1% of the circulating supply. Holders are checked weekly.</p>`);
  }
  if (a.roles.length && a.address !== BURN) {
    const columns = [
      { key: 'id', label: 'Token', html: (t) => `<a class="tok" href="${r}token/${t.id}/index.html">${esc(tokenLabel(t))}</a><span class="muted sub">${t.unit && t.name ? `${esc(t.unit)} · ` : ''}${t.id}</span>` },
      { key: 'roles', label: 'Named as', fmt: (v) => joinAnd(v) },
    ];
    out.push(`<h2>In token settings</h2>
${table('account-roles', columns, a.roles, { sortable: false })}
<p class="downloads">Tokens with a page here whose settings name this account. Each token's page says what these addresses can do.</p>`);
  }
  return out.join('\n');
}

// An account the site lists that isn't a block proposer: what the tables know about it.
function trackedPage(a, apps, meta) {
  const r = '../../';
  const staker = stakerOf(a.address);
  const label = a.name ?? a.label?.label ?? (staker ? stakerTitle(staker) : short(a.address));
  const lead = a.projects.find((x) => x.wallets_24h > 0);
  const top = a.holdings[0];
  const b = a.balance;
  const roleNames = ['creator', 'manager', 'reserve', 'freeze', 'clawback'].filter((role) => a.roles.some((t) => t.roles.includes(role)));
  const bonfire = a.address === BURN;
  const finding = bonfire
    ? 'A communal bonfire for verifiably burning Algorand ASAs.'
    : lead
    ? `${esc(label)} deploys ${lead.key === a.address ? 'apps' : `apps for ${esc(lead.name ?? short(lead.key))}`} that ${n0(lead.wallets_24h)} ${lead.wallets_24h === 1 ? 'wallet' : 'wallets'} used in the last 24 hours.`
    : b
      ? `${esc(label)} holds ${snap(b, `${compact(b.algo)} ALGO, ${nthLargest(b.rank)} balance on Algorand`, true)}.`
      : top
        ? `${esc(label)} holds ${share(top.share)} of ${esc(tokenLabel(top))}'s circulating supply, ${nthLargest(top.rank)} holder.`
        : a.roles.length
          ? `${esc(label)} is the ${joinAnd(a.roles[0].roles)} of ${esc(tokenLabel(a.roles[0]))}${a.roles.length > 1 ? ` and ${n0(a.roles.length - 1)} more ${a.roles.length === 2 ? 'token' : 'tokens'}` : ''}.`
          : a.app
            ? `${esc(label)} is the account of app ${a.app.id}.`
            : a.flow || a.usdcFlow
              ? flowFinding(label, a.flow ? FLOW_ASSETS.algo : FLOW_ASSETS.usdc, a.flow ?? a.usdcFlow)
              : '';
  const kinds = [
    a.label && !a.name ? `${a.label.kind === 'exchange' ? 'Exchange' : 'Foundation'} account, labelled by ${a.label.from}` : null,
    b?.protocol ? 'Protocol account' : null,
    b ? `${nthLargest(b.rank).replace(/^the /, '').replace(/^./, (c) => c.toUpperCase())} ALGO balance` : null,
    bonfire ? 'Burn address (Bonfire)' : staker ? staker.note : a.app ? 'App account' : null,
    a.projects.length ? 'App deployer' : null,
    a.holdings.length ? `Large holder of ${n0(a.holdings.length)} ${a.holdings.length === 1 ? 'token' : 'tokens'}` : null,
    roleNames.length && !bonfire ? `Token ${joinAnd(roleNames)}` : null,
    a.flow ? `In ${n0(a.flow.moves)} large ${plural(a.flow.moves, 'payment')}` : null,
    a.usdcFlow ? `In ${n0(a.usdcFlow.moves)} large USDC ${plural(a.usdcFlow.moves, 'transfer')}` : null,
  ].filter(Boolean);
  const body = `
<h1${a.name || a.label || staker ? '' : ' class="addr-title"'}>${a.name ? esc(a.name).replaceAll('.', '.<wbr>') : esc(label)}</h1>
<p class="subhead muted">${kinds.join(' · ')}</p>
${finding ? `<p class="finding">${finding}</p>` : ''}
<p class="lede">What the tables on this site know about this account.</p>
<p class="links">Its balance and full history are on <a href="${lora.account(a.address)}">Lora</a>.</p>
<p class="addr full">${a.address}</p>
${liveBlock(a.address)}
${accountSections(a, apps, r)}
<p class="downloads">Download this page's data: <a href="${r}data/account/${a.address}.json">JSON</a></p>`;
  return page({ title: `${label} · ALGO Tables`, description: `What ALGO Tables tracks about Algorand account ${short(a.address)}: the apps it deploys, the tokens it holds most of, and token settings that name it.`, depth: 2, body, meta });
}

function accountPage({ a, apps, meta }) {
  return a.proposer ? proposerPage(a, apps, meta) : trackedPage(a, apps, meta);
}

// A node quiet for longer than a working one with its stake would be 999 times in 1,000. With about 1,400
// online accounts, a looser line would flag a dozen working nodes at any moment by chance alone.
function quietFinding(p) {
  const q = p.quiet;
  if (!q || q.chance >= 0.001) return '';
  const odds = q.chance < 0.0001 ? 'less than 0.01%' : `only ${share(q.chance)}`;
  return `<p class="finding">No block or heartbeat in ${q.seconds ? spanText(q.seconds) : `${n0(q.rounds)} rounds`}: at its stake, a working node goes that long without one ${odds} of the time. Its node may be down.</p>\n`;
}

function proposerPage(a, apps, meta) {
  const p = a.proposer;
  const r = '../../';
  const staker = stakerOf(p.address);
  const label = a.name ?? a.label?.label ?? (staker ? stakerTitle(staker) : short(p.address));
  const w30 = p.windows['30d'];
  const rate = ok(w30.yearly) && w30.payout > 0 ? `: ${yearlyFmt(w30.yearly)} a year on its stake${ok(p.averageYearly) ? `, against ${yearlyFmt(p.averageYearly)} for the average account taking rewards` : ''}` : '';
  const pay = w30.payout > 0 ? `, and was paid ${n0(w30.payout)} ALGO${rate}` : p.eligible === false ? `. It doesn't take rewards, so it was paid nothing` : ', and was paid nothing';
  const finding = w30.blocks > 0
    ? `<p class="finding">${esc(label)} proposed ${n0(w30.blocks)} ${w30.blocks === 1 ? 'block' : 'blocks'} in the last ${w30.days} days${ok(w30.ratio) ? `, ${w30.ratio.toFixed(2)} times the ${expectedFmt(w30.expected)} its stake predicts` : ''}${pay}.</p>`
    : `<p class="finding">${esc(label)} hasn't proposed a block in the last ${w30.days} days${p.lastProposedAt ? `; its last was ${agoText(p.lastProposedAt, meta.now)}` : ''}.</p>`;
  const windowColumns = [
    { key: 'label', label: 'Window' },
    { key: 'blocks', label: 'Blocks', num: true, fmt: n0 },
    { key: 'expected', label: 'Expected', num: true, fmt: expectedFmt, phone: false },
    { key: 'ratio', label: 'Actual ÷ expected', num: true, fmt: (v) => (ok(v) ? v.toFixed(2) : '—') },
    { key: 'payout', label: 'ALGO paid', num: true, fmt: n0 },
    { key: 'yearly', label: 'Paid a year', num: true, fmt: (v) => (ok(v) ? yearlyFmt(v) : '—') },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'blocks', label: 'Blocks', num: true, fmt: n0 },
    { key: 'payout', label: 'ALGO paid', num: true, fmt: n0 },
    { key: 'suspensions', label: 'Suspended', fmt: (v) => (v ? 'yes' : '') },
  ];
  const active = [...p.daily].reverse().filter((d) => d.blocks > 0 || d.suspensions > 0);

  const body = `
<p class="crumbs"><a href="${r}stake/index.html">All accounts</a></p>
<h1${a.name || a.label || staker ? '' : ' class="addr-title"'}>${a.name ? esc(a.name).replaceAll('.', '.<wbr>') : esc(label)}</h1>
<p class="subhead muted">${a.label && !a.name ? `${a.label.kind === 'exchange' ? 'Exchange' : 'Foundation'} account, labelled by ${esc(a.label.from)} · ` : ''}${staker ? `${esc(staker.note)} · ` : ''}Block proposer${p.status ? ` · ${esc(p.status.toLowerCase())}` : ''}${p.rank ? ` · ${nthLargest(p.rank).slice(4)} by stake` : ''}</p>
${quietFinding(p)}${finding}
<p class="lede">This account's record as a block proposer: blocks against what its share of online stake predicts, what it was paid, and whether it was suspended. "Expected" uses its stake now, so a balance that changed recently looks lucky or unlucky.</p>
<p class="links">Its transactions and holdings are on <a href="${lora.account(p.address)}">Lora</a>.</p>
<p class="addr full">${p.address}</p>
${liveBlock(p.address, true)}
<h2>As a block proposer</h2>
<div class="tiles">
${tile('Stake', p.stake > 0 ? `${compact(p.stake)} ALGO` : p.stake === 0 ? 'Offline' : '—', p.share ? `${share(p.share)} of online stake` : p.stake === 0 ? 'no stake online now' : 'not checked yet')}
${tile(`Blocks, last ${w30.days} days`, n0(w30.blocks), ok(w30.expected) ? `${expectedFmt(w30.expected)} expected` : '')}
${tile(`ALGO paid, last ${w30.days} days`, n0(w30.payout), p.eligible === false ? 'takes no rewards' : ok(w30.yearly) ? `${yearlyFmt(w30.yearly)} a year on its stake` : '')}
${tile('Last block', p.lastProposedAt ? agoText(p.lastProposedAt, meta.now) : '—', [p.lastProposed ? `round ${n0(p.lastProposed)}` : '', ok(p.every) ? `one expected about every ${spanText(p.every).replace(/^1 /, '')}` : ''].filter(Boolean).join('; '))}
</div>
${accountChart(p.daily)}
<h2>By window</h2>
${table('windows', windowColumns, ['7d', '30d', '90d'].map((w) => ({ label: `Last ${p.windows[w].days} days`, ...p.windows[w] })), { sortable: false })}
${accountFacts(p, meta)}
${accountSections(a, apps, r)}
<details class="more"><summary>Day by day</summary>
${active.length ? table('days', dayColumns, active, { sortable: false }) : '<p class="muted">No blocks or suspensions in the last 90 days.</p>'}
</details>
<p class="downloads">Download this page's data: <a href="${r}data/account/${p.address}.json">JSON</a></p>`;
  return page({ title: `${label} · Stake · ALGO Tables`, description: `Blocks proposed by Algorand account ${short(p.address)} against what its stake predicts, what it was paid, and its keys.`, depth: 2, active: 'Stake', body, meta });
}

// Accounts: the largest ALGO balances. What each is comes from the chain (protocol accounts, apps' own accounts)
// or from registry/labels.json, which cites a source for every label.
const STATUS = { Online: 'Online', Offline: 'Offline', NotParticipating: 'Not participating' };
const labelText = (what) => (what.of === 'exchange' ? `Exchange: ${what.label}` : what.label);
const whatText = (what) =>
  !what ? ''
    : what.kind === 'protocol' ? what.label
      : what.kind === 'label' ? `${labelText(what)} (label from ${what.from})`
        : `app ${what.id}${what.projectName ? ` (${what.projectName})` : ''}`;
function whatLink(what, root) {
  if (!what) return '';
  if (what.kind === 'protocol') return esc(what.label);
  if (what.kind === 'label') return `${esc(labelText(what))}<span class="muted sub">label from ${esc(what.from)}</span>`;
  const project = what.projectSlug
    ? `<a href="${root}project/${what.projectSlug}/index.html">${esc(what.projectName ?? short(what.project))}</a>`
    : what.projectName ? esc(what.projectName) : '';
  const name = what.name ? ` · ${esc(what.name)}` : '';
  if (!project) return `<a href="${lora.app(what.id)}">App ${what.id}</a>${name ? `<span class="muted sub">${name.slice(3)}</span>` : ''}`;
  return `${project}<span class="muted sub">app <a href="${lora.app(what.id)}">${what.id}</a>${name}</span>`;
}
function accountColumns(largest, root) {
  return [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'address', label: 'Account', html: (r) => accountLink(r.address, r.name, root) },
    { key: 'algo', label: 'ALGO', num: true, fmt: n0 },
    { key: 'share', label: 'Share of all ALGO', num: true, fmt: share, phone: false },
    { key: 'status', label: 'Status', fmt: (v) => STATUS[v] ?? v ?? '—' },
    { key: 'eligible', label: 'Takes rewards', fmt: (v, r) => (r.status === 'Online' ? (v ? 'yes' : 'no') : '—'), phone: false },
    { key: 'what', label: 'What it is', html: (r) => whatLink(r.what, root), phone: false },
  ];
}

function accountsPage({ largest, meta }) {
  const L = largest;
  const s = L.summary;
  const of = (v) => (L.total ? pct(v / L.total) : '—');
  const changeColumns = [
    { key: 'address', label: 'Account', html: (r) => accountLink(r.address, r.name, '../') },
    { key: 'change', label: 'Change (ALGO)', num: true, fmt: (v) => `${v > 0 ? '+' : '−'}${n0(Math.abs(v))}` },
    { key: 'algo', label: 'Now', num: true, fmt: n0 },
    { key: 'was', label: 'Before', num: true, fmt: n0, phone: false },
    { key: 'what', label: 'What it is', html: (r) => whatLink(r.what, '../'), phone: false },
  ];
  const label = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' };
  const changesHtml = L.changes
    ? `<h2>Biggest changes</h2>
<p class="muted">Balances today against the daily snapshot at least that old, for accounts over ${compact(L.min)} ALGO in both; changes under ${n0(MIN_CHANGE)} ALGO are left out. A move between two of an owner's accounts shows as a rise and a fall.</p>
${L.changes.map((c) => `<h3>${label[c.window]}</h3>
${c.up.length ? `<p class="muted">Rose, against ${c.from}</p>\n${table(`ch-${c.window}-up`, changeColumns, c.up, { sorted: { key: 'change', dir: 'descending' } })}` : ''}
${c.down.length ? `<p class="muted">Fell, against ${c.from}</p>\n${table(`ch-${c.window}-down`, changeColumns, c.down, { sorted: { key: 'change', dir: 'ascending' } })}` : ''}
${c.crossed ? `<p class="muted">${n0(c.crossed)} ${plural(c.crossed, 'account')} newly over ${compact(L.min)} ALGO since ${c.from}, not ranked.</p>` : ''}`).join('\n')}`
    : '<h2>Biggest changes</h2>\n<p class="muted">Needs a day of snapshots; the first comparison appears tomorrow.</p>';
  const body = `
${pageHero('ACCOUNTS · BELIEVERS, ONLINE', 'Accounts', 'The biggest ALGO balances, and how much of them is online securing the chain.', [[n0(s.accounts), `Accounts over ${compact(L.min)} ALGO`], [pct(s.onlineAlgo / s.held), 'Of their ALGO is online', `${n0(s.online)} accounts`], [n0(s.eligible), 'Accounts taking rewards']])}
<p class="finding">The ${n0(s.accounts)} accounts holding over ${compact(L.min)} ALGO hold ${of(s.held)} of all ALGO, and ${pct(s.onlineAlgo / s.held)} of that is online securing the chain.</p>
<p class="lede">Every account holding over ${compact(L.min)} ALGO, largest first, checked every 6 hours. Online means the account's ALGO counts toward consensus. Names are the NFDs accounts set for themselves. The chain names protocol accounts and apps' own accounts; exchanges and the Foundation are labelled from Haystack's holders list, since the chain can't name them.</p>
<div class="tiles">
${tile(`Accounts over ${compact(L.min)} ALGO`, n0(s.accounts), `${of(s.held)} of all ALGO`)}
${tile('Online, of their ALGO', pct(s.onlineAlgo / s.held), `${n0(s.online)} accounts, ${n0(s.eligible)} taking rewards`)}
</div>
${changesHtml}
<h2>All accounts</h2>
<label class="search-label" for="accounts-search">Find an account</label>
<input id="accounts-search" class="search" type="search" placeholder="Address, NFD name or label" data-filter="accounts-table" autocomplete="off">
${table('accounts-table', accountColumns(L, '../'), L.rows, { sorted: { key: 'algo', dir: 'descending' }, star: (r) => `a:${r.address}` })}
<p class="downloads">Shares are of the ${compact(L.total)} ALGO in all accounts. Balances as of ${utc(L.asOf)}. Download: <a href="../data/accounts.csv">CSV</a> · <a href="../data/accounts.json">JSON</a></p>`;
  return page({ title: 'Accounts · ALGO Tables', description: 'Every Algorand account holding over 1 million ALGO, how much of all ALGO it holds, and whether it is online.', depth: 1, active: 'Accounts', body, meta });
}

function accountsPendingPage({ meta }) {
  const body = `
<h1>Accounts</h1>
<p class="lede">Every account holding over 1 million ALGO, largest first. The first list comes in with the next collector run.</p>`;
  return page({ title: 'Accounts · ALGO Tables', description: 'Every Algorand account holding over 1 million ALGO.', depth: 1, active: 'Accounts', body, meta });
}

// Any address, looked up live in the visitor's browser: the tables only keep pages for accounts they list.
// The page passes on online stake and the recent block time, so a node's rounds can be read as times.
function lookupPage({ meta, online = null, blockTime = null }) {
  const body = `
<div id="lookup" data-algod="https://mainnet-api.4160.nodely.dev" data-indexer="https://mainnet-idx.4160.nodely.dev" data-root="../"${ok(online) ? ` data-online="${online}"` : ''}${ok(blockTime) ? ` data-block-time="${blockTime}"` : ''}>
<h1 id="lookup-title">Look up an address or NFD</h1>
<p class="subhead muted" id="lookup-sub">Live from the chain</p>
<div id="lookup-out"><p class="lede">For an address without a page here, this page asks the chain directly, through Nodely's public API: its ALGO balance, whether it's online, its last block and keys if it runs a node, and the tokens it holds that have pages here. Type an address or an NFD name (like algotables.algo) into the search box.</p></div>
</div>`;
  return page({ title: 'Look up an address or NFD · ALGO Tables', description: "Any Algorand address's or NFD's ALGO balance, node status and tokens, live from the chain.", depth: 1, body, meta });
}

// Any token, looked up live in the visitor's browser: static pages exist only for the busiest tokens.
function liveTokenPage({ meta }) {
  const body = `
<div id="tokenlive" data-algod="https://mainnet-api.4160.nodely.dev" data-indexer="https://mainnet-idx.4160.nodely.dev" data-root="../../" data-burn="${BURN}">
<h1 id="tokenlive-title">Token lookup</h1>
<p class="subhead muted" id="tokenlive-sub">Live from the chain</p>
<div id="tokenlive-out"><p class="lede">Open this page with a token's asset ID, like <a href="?id=31566704">31566704</a>. Tokens outside the busiest have no page of their own here, so this one asks the chain directly, through Nodely's public API: the token's settings, its supply, how much is burned and its largest holders.</p></div>
</div>`;
  return page({ title: 'Token lookup · ALGO Tables', description: "Any Algorand token's settings, supply, burned amount and holders, live from the chain.", depth: 2, body, meta });
}

const WINDOW_SHORT = { '1h': '1h', '24h': '24h', '7d': '7d', '30d': '30d', '60d': '60d', '90d': '90d', '180d': '180d', '1y': '1y', '2y': '2y', '3y': '3y', '5y': '5y', all: 'All' };
const WINDOW_PHRASE = { '1h': 'in the last hour', '24h': 'in the last 24 hours', '7d': 'over the last 7 days', '30d': 'over the last 30 days', '60d': 'over the last 60 days', '90d': 'over the last 90 days', '180d': 'over the last 180 days', '1y': 'over the last year', '2y': 'over the last two years', '3y': 'over the last three years', '5y': 'over the last five years', all: 'over all time' };
// How a window reads in a sentence. A rolling window still catching up names the time it runs to;
// a daily window not yet full says how many days it covers.
function phraseFor(board, w, meta) {
  const W = board.windows[w];
  if (isRolling(w)) {
    // In the first hours of collection the window is shorter than its name.
    if (!W.coverage.complete && board.start) return `from ${board.start} 00:00 to ${utc(board.asOf)}`;
    return meta.now - board.asOf > 3600 ? `in the ${w === '1h' ? 'hour' : '24 hours'} to ${utc(board.asOf)}` : WINDOW_PHRASE[w];
  }
  return W.coverage.complete ? WINDOW_PHRASE[w] : `over the ${n0(W.coverage.days)} ${W.coverage.days === 1 ? 'day' : 'days'} collected so far`;
}
const tokenPath = (w) => (w === '24h' ? 'tokens/index.html' : `tokens/${w}/index.html`);
const tokenName = (row) => row.name || row.unit || `ASA ${row.id}`;
const pageSet = (tokens) => new Set((tokens.pages ?? []).map((p) => p.id));
// Name, then unit and asset ID underneath; a token with neither name nor unit shows just its ID.
// The name links to the token's page here when it has one, otherwise to Lora.
const tokenLinker = (root, pages) => (row) =>
  `<a class="tok" href="${pages.has(row.id) ? `${root}token/${row.id}/index.html` : lora.asset(row.id)}">${esc(tokenName(row))}</a>${row.name || row.unit ? `<span class="muted sub">${row.unit && row.name ? `${esc(row.unit)} · ` : ''}${row.id}</span>` : ''}`;
// The months of a long window's chart: from the month its data starts. Shorter windows draw days.
const monthsFor = (w, months, from) => (['2y', '3y', '5y', 'all'].includes(w) && from ? (months ?? []).filter((m) => m.month >= from.slice(0, 7)) : undefined);
const isRolling = (w) => w === '1h' || w === '24h';
const walletFmt = (w) => (v) => (isRolling(w) || v >= 10 ? n0(v) : n1(v));

function tokenColumns(w, link) {
  return [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'name', label: 'Token', html: link },
    { key: 'transfers', label: 'Transfers', num: true, fmt: n0 },
    { key: 'wallets', label: isRolling(w) ? 'Active wallets' : 'Active wallets per day', num: true, fmt: walletFmt(w) },
    { key: 'share', label: 'Share of all transfers', num: true, fmt: share, phone: false },
  ];
}

function tokenCoverage(tokens, w, meta) {
  const c = tokens.windows[w].coverage;
  const behind = meta.now - tokens.asOf > 3600;
  if (isRolling(w)) {
    if (!c.complete) return `<p class="notice">Still catching up: transfers here run to ${utc(tokens.asOf)}, and this window fills in as the collector reaches the newest blocks.</p>`;
    return behind ? `<p class="notice">Transfers here run to ${utc(tokens.asOf)}.</p>` : '';
  }
  if (c.complete) return '';
  return `<p class="notice">Collected so far: ${n0(c.days)} of ${n0(c.of)} days${c.from ? ` (${esc(c.from)} to ${esc(c.to)})` : ''}. The rest fills in as the collector works back through older days.</p>`;
}

function tokensPage({ tokens, w, meta }) {
  const depth = w === '24h' ? 1 : 2;
  const r = '../'.repeat(depth);
  const W = tokens.windows[w];
  const top = W.rows[0];
  const switcher = `<nav class="windows" aria-label="Time window">${WINDOWS.map((x) => `<a href="${r}${tokenPath(x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const walletsText = top ? (isRolling(w) ? `${n0(top.wallets)} active wallets` : `about ${walletFmt(w)(top.wallets)} active wallets a day`) : '';
  // Until a daily window is fully collected, say what the numbers actually cover.
  const phrase = phraseFor(tokens, w, meta);
  const body = `
${pageHero('TOKENS · ALGORAND IS BUSY', 'Tokens', 'Every transfer, every token, counted straight off the chain.', [[n0(W.total), `Transfers ${phrase}`], [n0(W.tokens), 'Assets that moved', 'NFTs included'], top ? [esc(tokenName(top)), 'The most active token', `${n0(top.transfers)} transfers`] : null])}
${top ? `<p class="finding">${esc(tokenName(top))} was the most active token ${phrase}: ${n0(top.transfers)} transfers, ${pct(top.share, 0)} of all of them, with ${walletsText}.</p>` : ''}
<p class="lede">Algorand tokens ranked by how often they moved. A transfer is any asset transfer of a non-zero amount, including the ones apps make, such as DEX swaps. Active wallets are the addresses that sent or received the token. Every token listed here has its own page, with activity day by day and its largest holders.</p>
${switcher}
${tokenCoverage(tokens, w, meta)}
<div class="tiles">
${tile(`Transfers ${phrase}`, n0(W.total))}
${tile('Assets that moved', n0(W.tokens), 'NFTs included')}
</div>
${windowChart({ w, recent: tokens.recent, daily: (tokens.daily ?? []).map((d) => ({ day: d.day, n: d.transfers })), monthly: monthsFor(w, tokens.monthly, W.coverage.from), meta, aria: `Token transfers, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} transfers`, what: 'Token transfers' })}
<label class="search-label" for="token-search">Find a token</label>
<input id="token-search" class="search" type="search" placeholder="Name, unit or asset ID" data-filter="token-table" autocomplete="off">
${table('token-table', tokenColumns(w, tokenLinker(r, pageSet(tokens))), W.rows.slice(0, 500), { sorted: { key: 'transfers', dir: 'descending' }, star: (t) => `t:${t.id}` })}
<p class="downloads">${W.tokens > 500 ? `The top 500 of ${n0(W.tokens)} assets that moved. ` : ''}Download the leaderboards, every window side by side: <a href="${r}data/tokens.csv">CSV</a> · <a href="${r}data/tokens.json">JSON</a></p>`;
  return page({ title: `Tokens, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `The most active Algorand tokens ${WINDOW_PHRASE[w]}, by transfers and active wallets.`, depth, active: 'Tokens', body, meta });
}

function tokensPendingPage({ meta }) {
  const body = `
<h1>Tokens</h1>
<p class="lede">The collector is reading its first day of asset transfers. This page fills in within a few runs.</p>`;
  return page({ title: 'Tokens · ALGO Tables', description: 'The most active Algorand tokens, by transfers and active wallets.', depth: 1, active: 'Tokens', body, meta });
}

// One row per token on any leaderboard, every window side by side.
const tokensCSV = (tokens) => toCSV(tokens.table, ['id', 'name', 'unit', ...WINDOWS.flatMap((w) => [`transfers_${w}`, `wallets_${w}`])]);

const WINDOW_LABEL = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days', '60d': 'Last 60 days', '90d': 'Last 90 days', '180d': 'Last 180 days', '1y': 'Last year', '2y': 'Last two years', '3y': 'Last three years', '5y': 'Last five years', all: 'All time' };
const ordinal = (n) => {
  const suffix = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n0(n)}${suffix[(v - 20) % 10] || suffix[v] || suffix[0]}`;
};
const mostActive = (rank) => (rank === 1 ? 'most' : `${ordinal(rank)} most`);
const units = (base, decimals) => (ok(base) ? base / 10 ** (decimals ?? 0) : null);
const sig4 = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 });
const amount = (v) => (!ok(v) ? '—' : Math.abs(v) >= 1000 ? n0(v) : sig4.format(v));
const sharePct = (v) => (v > 0 && v < 0.00005 ? '<0.01%' : pct(v, v >= 0.01 ? 1 : 2)); // never a misleading 0.00%

const burnedLine = (i, p) => {
  const parts = [[7, '7 days'], [30, '30 days'], [90, '90 days']].filter(([d]) => i.burnedOver?.[d] != null).map(([d, label]) => `${amount(units(i.burnedOver[d], i.decimals))}${p.unit ? ` ${esc(p.unit)}` : ''} in the last ${label}`);
  return parts.length ? ` Burned: ${parts.join(', ')}, from the weekly readings.` : '';
};
function holdersSection(p) {
  const i = p.info;
  const heading = '<h2>Largest holders</h2>';
  if (!i) return `${heading}<p class="muted">Not collected yet. Holders and settings are checked weekly, and fill in within a few hours of a token getting its page.</p>`;
  if (i.deleted) return `${heading}<p class="muted">This asset has been deleted, so nobody holds it.</p>`;
  if (!(i.circulating > 0)) return `${heading}<p class="muted">None of this token is in circulation: the reserve holds or has burned all of it.</p>`;
  const n = i.accountsOverTenthPercent;
  const together = pct(i.amountOverTenthPercent / i.circulating);
  const top10 = i.holders.slice(0, 10).reduce((sum, h) => sum + h.amount, 0) / i.circulating;
  const sentence =
    n >= 10
      ? `The 10 largest holders have ${pct(top10)} of the circulating supply. ${n0(n)} accounts hold more than 0.1% each, ${together} between them.`
      : n > 1
        ? `Only ${n0(n)} accounts hold more than 0.1% of the circulating supply each, ${together} between them.`
        : n === 1
          ? `Only one account holds more than 0.1% of the circulating supply: ${together} of it.`
          : 'No account holds more than 0.1% of the circulating supply.';
  const role = (a) => (a === i.creator ? 'creator' : a === i.manager ? 'manager' : '');
  const rows = i.holders.map((h, k) => ({ ...h, rank: k + 1, units: units(h.amount, i.decimals), share: h.amount / i.circulating }));
  // The burn address holds tokens too, though they're out of circulation: listed by amount, its share is of the total supply.
  if (i.burned > 0 && i.total > 0) rows.push({ address: BURN, name: 'Burn address (Bonfire)', amount: i.burned, rank: null, units: units(i.burned, i.decimals), share: i.burned / i.total, burn: true });
  rows.sort((a, b) => b.amount - a.amount); // the table shows its first rows and hides the rest, so the burn address goes in at its place by amount
  const columns = [
    { key: 'rank', label: '#', num: true, fmt: (v) => (v == null ? '—' : n0(v)) },
    { key: 'address', label: 'Account', html: (r) => `${accountLink(r.address, r.name, '../../')}${role(r.address) ? `<span class="muted sub">${role(r.address)}</span>` : ''}` },
    { key: 'units', label: p.unit ? `Amount (${p.unit})` : 'Amount', num: true, fmt: amount },
    { key: 'share', label: 'Share of circulating supply', num: true, html: (r) => (r.burn ? `${sharePct(r.share)}<span class="muted sub">of the total supply</span>` : sharePct(r.share)), value: (r) => r.share },
  ];
  return `${heading}
<p>${sentence}${i.holders.length > 10 ? ` The ${n0(i.holders.length)} largest holders are listed below.` : ''}</p>
${rows.length ? table('holders', columns, rows, { sorted: { key: 'units', dir: 'descending' } }) : ''}
${i.burned > 0 && i.total > 0 ? `<p class="burn-note">The <a href="${accountHref(BURN, '../../')}">burn address (Bonfire)</a> holds ${amount(units(i.burned, i.decimals))}${p.unit ? ` ${esc(p.unit)}` : ''}, ${sharePct(i.burned / i.total)} of the total supply. It's listed above but isn't part of the circulating supply. It's burned for good: ARC-54's burn address can never move what it receives.${burnedLine(i, p)}</p>` : ''}
<p class="downloads">As of ${utc(i.asOf)}, refreshed weekly. Circulating supply is the total minus what the reserve holds and what has been burned, and neither is listed here. Big holders are often DEX pools, lending apps or exchanges holding tokens for many people.</p>`;
}

function factsSection(p) {
  const i = p.info;
  if (!i) return '';
  const unit = p.unit ? ` ${esc(p.unit)}` : '';
  const who = (a) => accountLink(a, i.names[a], '../../');
  const none = (text) => `<span class="muted">${text}</span>`;
  const rows = [
    ['Asset ID', String(p.id)],
    ['Total supply', `${amount(units(i.total, i.decimals))}${unit}`],
    ...(i.reserveHolds > 0 || i.burned > 0 ? [['Circulating supply', `${amount(units(i.circulating, i.decimals))}${unit}`, `the total minus what ${i.reserveHolds > 0 && i.burned > 0 ? 'the reserve holds and what has been burned' : i.burned > 0 ? 'has been burned' : 'the reserve holds'}`]] : []),
    ...(i.burned > 0 ? [['Burned', `${amount(units(i.burned, i.decimals))}${unit}`, 'sent to the ARC-54 burn address (Bonfire), where it can never move again']] : []),
    ['Decimals', String(i.decimals)],
    ['Created', ok(i.createdRound) ? `in round <a href="${lora.block(i.createdRound)}">${n0(i.createdRound)}</a>` : '—'],
    ['Creator', i.creator ? who(i.creator) : none('unknown')],
    ['Manager', i.manager ? who(i.manager) : none('none, so these addresses can no longer change'), i.manager && 'can change the manager, reserve, freeze and clawback addresses'],
    ['Reserve', i.reserve ? who(i.reserve) : none('none'), i.reserveHolds > 0 && `holds ${amount(units(i.reserveHolds, i.decimals))}${unit}, not counted as circulating`],
    ['Freeze', i.freeze ? who(i.freeze) : none("none, so no one can freeze holders' balances"), i.freeze && "can freeze any account's balance of this token"],
    ['Clawback', i.clawback ? who(i.clawback) : none('none, so no one can take it back from holders'), i.clawback && 'can move this token out of any account'],
    ...(i.defaultFrozen ? [['Starts frozen', 'yes', 'new holders can only use it once the freeze address unfreezes them']] : []),
  ];
  const body = rows.map(([label, value, note]) => `<tr><th scope="row">${esc(label)}</th><td>${value}${note ? `<span class="muted sub">${esc(note)}</span>` : ''}</td></tr>`).join('\n');
  return `<h2>How it's set up</h2>
<p>The asset's settings on-chain, as its creator and manager set them${i.deleted ? '. It has since been deleted' : ''}.</p>
<div class="card"><table class="facts"><tbody>
${body}
</tbody></table></div>`;
}

function tokenPage({ p, tokens, meta }) {
  const r = '../../';
  const name = tokenName(p);
  const best = ['24h', '7d', '30d', '60d', '90d', '1h'].find((w) => p.windows[w].transfers > 0 && p.windows[w].rank);
  const B = best && p.windows[best];
  const walletsText = best ? (isRolling(best) ? `${n0(B.wallets)} active wallets` : `about ${walletFmt(best)(B.wallets)} active wallets a day`) : '';
  const finding = best ? `<p class="finding">${esc(name)} was the ${mostActive(B.rank)} active token ${phraseFor(tokens, best, meta)}: ${n0(B.transfers)} transfers, ${sharePct(B.share)} of all of them, with ${walletsText}.</p>` : '';
  const w24 = p.windows['24h'];
  const w30 = p.windows['30d'];
  const i = p.info;
  const n = i?.accountsOverTenthPercent;
  const holdersTile = '';
  const windowColumns = [
    { key: 'w', label: 'Window', fmt: (v) => WINDOW_LABEL[v] },
    { key: 'transfers', label: 'Transfers', num: true, fmt: n0 },
    { key: 'wallets', label: 'Active wallets', num: true, fmt: (v, row) => (isRolling(row.w) ? n0(v) : `${walletFmt(row.w)(v)} a day`) },
    { key: 'rank', label: 'Rank', num: true, fmt: (v) => (ok(v) ? ordinal(v) : '—') },
    { key: 'share', label: 'Share', num: true, fmt: share, phone: false },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'transfers', label: 'Transfers', num: true, fmt: (v) => (ok(v) ? n0(v) : 'not collected') },
    { key: 'wallets', label: 'Active wallets', num: true, fmt: n0 },
  ];
  const body = `
<p class="crumbs"><a href="${r}tokens/index.html">All tokens</a></p>
<h1>${esc(name)}</h1>
<p class="subhead muted">${p.name && p.unit ? `${esc(p.unit)} · ` : ''}ASA ${p.id}${i?.deleted ? ' · deleted' : ''}</p>
${finding}
<p class="lede">How often this token moves, who holds the most of it, and how it's set up. Names and units are set by each token's creator and aren't checked; the asset ID is what identifies a token.</p>
<p class="links">Its transactions are on <a href="${lora.asset(p.id)}">Lora</a>.</p>
<div class="tiles">
${tile('Transfers, last 24 hours', n0(w24.transfers), w24.rank ? `the ${mostActive(w24.rank)} of any token` : '')}
${tile('Active wallets, last 24 hours', n0(w24.wallets))}
${tile('Transfers, last 30 days', n0(w30.transfers), w30.rank ? `the ${mostActive(w30.rank)} of any token` : '')}
${holdersTile}
${i && !i.deleted && i.burned != null && i.total > 0 ? (i.burned > 0 ? tile('Burned', `${sharePct(i.burned / i.total)} of the supply`, `${amount(units(i.burned, i.decimals))}${p.unit ? ` ${p.unit}` : ''} in the burn address`) : tile('Burned', 'None', 'nothing in the burn address')) : ''}
${i?.burnedOver?.[30] != null ? tile('Burned, last 30 days', `${compact(units(i.burnedOver[30], i.decimals))}${p.unit ? ` ${p.unit}` : ''}`, i.burnedOver[7] != null ? `${compact(units(i.burnedOver[7], i.decimals))} in the last 7 days` : '') : ''}
</div>
${dailyChart(p.daily, p.monthly)}
<h2>Activity by window</h2>
${table('windows', windowColumns, WINDOWS.map((w) => ({ w, ...p.windows[w] })), { sortable: false })}
${holdersSection(p)}
${factsSection(p)}
<details class="more"><summary>Day by day</summary>
${table('days', dayColumns, p.daily.slice(-91).reverse(), { sortable: false })}
</details>
<p class="downloads">Download this page's data: <a href="${r}data/token/${p.id}.json">JSON</a></p>`;
  return page({
    title: `${name}${p.name && p.unit && p.unit.toLowerCase() !== p.name.toLowerCase() ? ` (${p.unit})` : ''} · ALGO Tables`,
    description: `How often ${name} (ASA ${p.id}) moves on Algorand, who holds the most of it, and how it's set up.`,
    depth: 2,
    active: 'Tokens',
    body,
    meta,
  });
}


// Apps: projects (everything one account deployed) and the apps in them, most wallets first.
const appPath = (w) => (w === '24h' ? 'apps/index.html' : `apps/${w}/index.html`);
const isApp = (key) => key.startsWith('app:');
const projectName = (apps, key) => apps.names[key] ?? (isApp(key) ? `App ${key.slice(4)}` : short(key));
const appsText = (n, w) => {
  const shown = isRolling(w) ? n0(n) : walletFmt(w)(n);
  return `${isRolling(w) ? '' : 'about '}${shown} ${shown === '1' ? 'app' : 'apps'}${isRolling(w) ? '' : ' a day'}`;
};
// A project links to its page here when it has one (every named project does), otherwise to Lora.
const projectHref = (apps, key, root) =>
  apps.projectSlugs?.[key] ? `${root}project/${apps.projectSlugs[key]}/index.html` : isApp(key) ? lora.app(key.slice(4)) : accountHref(key, root);
function projectLink(apps, row, w, root) {
  const named = row.key.startsWith('name:') || Boolean(apps.names[row.key]);
  const sub = [named && !row.key.startsWith('name:') ? short(row.key) : null, ok(row.apps) ? appsText(row.apps, w) : null].filter(Boolean).join(' · ');
  return `<a class="tok${named ? '' : ' addr'}" href="${projectHref(apps, row.key, root)}">${esc(projectName(apps, row.key))}</a>${sub ? `<span class="muted sub">${esc(sub)}</span>` : ''}`;
}
// An app links to its account's page here, which says whose it is and has its live balance and holdings; the project under it links to the project's page.
function appLink(apps, row, root) {
  const name = apps.appNames[row.id];
  const project = `<a class="muted" href="${projectHref(apps, row.project, root)}">${esc(projectName(apps, row.project))}</a>`;
  return `<a class="tok" href="${accountHref(appAddress(row.id), root)}">${esc(name ?? `App ${row.id}`)}</a><span class="muted sub">${name ? `${project} · ${row.id}` : `by ${project}`}</span>`;
}
const walletColumn = (w) => ({ key: 'wallets', label: isRolling(w) ? 'Active wallets' : 'Active wallets per day', num: true, fmt: walletFmt(w) });
const callShare = { key: 'share', label: 'Share of calls', num: true, fmt: share, phone: false };
const projectColumns = (apps, w, root) => [
  { key: 'rank', label: '#', num: true, fmt: n0 },
  { key: 'key', label: 'Project', html: (row) => projectLink(apps, row, w, root) },
  walletColumn(w),
  { key: 'calls', label: 'Calls', num: true, fmt: n0 },
  callShare,
];
const appColumns = (apps, w, root) => [
  { key: 'rank', label: '#', num: true, fmt: n0 },
  { key: 'id', label: 'App', html: (row) => appLink(apps, row, root) },
  walletColumn(w),
  { key: 'calls', label: 'Calls', num: true, fmt: n0 },
  callShare,
];

function appsCoverage(apps, w, meta) {
  const c = apps.windows[w].coverage;
  if (isRolling(w)) {
    if (!c.complete) return `<p class="notice">Still catching up: app calls here run to ${utc(apps.asOf)}, and this window fills in as the collector reaches the newest blocks.</p>`;
    return meta.now - apps.asOf > 3600 ? `<p class="notice">App calls here run to ${utc(apps.asOf)}.</p>` : '';
  }
  if (c.complete) return '';
  const spans = (c.ranges ?? []).map(([a, b]) => (a === b ? esc(a) : `${esc(a)} to ${esc(b)}`)).join(' and ');
  return `<p class="notice">Collected so far: ${n0(c.days)} of ${n0(c.of)} days${spans ? ` (${spans})` : ''}. The rest fills in as the collector works through the older days, oldest first.</p>`;
}

// Total app calls each day, from the day totals.
function appsPage({ apps, w, meta }) {
  const depth = w === '24h' ? 1 : 2;
  const r = '../'.repeat(depth);
  const W = apps.windows[w];
  const top = W.projectRows[0];
  const switcher = `<nav class="windows" aria-label="Time window">${WINDOWS.map((x) => `<a href="${r}${appPath(x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const phrase = phraseFor(apps, w, meta);
  const walletsText = top ? (isRolling(w) ? `${n0(top.wallets)} wallets` : `about ${walletFmt(w)(top.wallets)} wallets a day`) : '';
  const finding = top ? `<p class="finding">${esc(projectName(apps, top.key))} was used by the most wallets ${phrase}: ${walletsText} signed ${n0(top.calls)} calls to its apps, ${pct(top.share, 1)} of all app calls.</p>` : '';
  const covered = apps.daily.filter((d) => W.coverage.from && d.day >= W.coverage.from && d.day <= W.coverage.to);
  const appsTile = isRolling(w) ? tile('Apps called', n0(W.apps)) : tile('Apps called a day', n0(covered.reduce((sum, d) => sum + d.apps, 0) / Math.max(1, covered.length)), 'on average');
  if (!isRolling(w) && W.coverage.days === 0) {
    const body = `
<h1>Apps</h1>
<p class="lede">Algorand apps ranked by how many wallets used them, over whole UTC days.</p>
${switcher}
<p class="notice">No whole day of app calls has been collected yet. Collection started at ${esc(apps.start)} and has reached ${utc(apps.asOf)}; this window starts with the first whole day. <a href="${r}apps/index.html">The last 24 hours</a> are already in.</p>`;
    return page({ title: `Apps, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `The Algorand apps and projects used by the most wallets ${WINDOW_PHRASE[w]}.`, depth, active: 'Apps', body, meta });
  }
  const body = `
${pageHero('APPS · BUILT ON ALGORAND', 'Apps', 'What people are building and using on Algorand, by the wallets that show up.', [[n0(W.total), `App calls ${phrase}`], [n0(W.projects), 'Projects used'], top ? [esc(projectName(apps, top.key)), 'Used by the most wallets', walletsText] : null])}
${finding}
<p class="lede">Algorand apps ranked by how many wallets used them. A call is any application call, including the ones apps make to each other, such as a DEX router calling a pool. Wallets are the accounts that signed the transactions behind the calls. A project is every app one account deployed, directly or through apps it made, named when its team publishes the app's ID.</p>
${switcher}
${appsCoverage(apps, w, meta)}
<div class="tiles">
${tile(`App calls ${phrase}`, n0(W.total))}
${tile('Projects used', n0(W.projects))}
${appsTile}
</div>
${windowChart({ w, recent: apps.recent, daily: apps.daily.map((d) => ({ day: d.day, n: d.calls, apps: d.apps })), monthly: monthsFor(w, apps.monthly, W.coverage.from), meta, aria: `App calls, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} app calls${r.apps ? ` to ${n0(r.apps)} apps` : ''}`, what: 'App calls' })}
<h2>By project</h2>
<label class="search-label" for="project-search">Find a project</label>
<input id="project-search" class="search" type="search" placeholder="Name or address" data-filter="project-table" autocomplete="off">
${table('project-table', projectColumns(apps, w, r), W.projectRows.slice(0, 250), { sorted: { key: 'wallets', dir: 'descending' }, star: (p) => `p:${p.key}` })}
<p class="downloads">${W.projects > 250 ? `The top 250 of ${n0(W.projects)} projects. ` : ''}<a href="${r}data/app-projects.csv">CSV</a> · <a href="${r}data/apps.json">JSON</a></p>
<h2>By app</h2>
<label class="search-label" for="app-search">Find an app</label>
<input id="app-search" class="search" type="search" placeholder="Name or app ID" data-filter="app-table" autocomplete="off">
${table('app-table', appColumns(apps, w, r), W.appRows.slice(0, 250), { sorted: { key: 'wallets', dir: 'descending' }, star: (a) => `x:${a.id}` })}
<p class="downloads">${W.apps > 250 ? `The top 250 of ${n0(W.apps)} apps. ` : ''}<a href="${r}data/apps.csv">CSV</a> · <a href="${r}data/apps.json">JSON</a>. Names come from <a href="${REPO}/blob/main/registry/apps.json">a file in the repo</a>, each with a source; add one by pull request.</p>`;
  return page({ title: `Apps, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `The Algorand apps and projects used by the most wallets ${WINDOW_PHRASE[w]}.`, depth, active: 'Apps', body, meta });
}

// A project's own page: how many wallets use it each day, its apps, and the accounts behind it.
const mostUsed = (rank) => (rank === 1 ? 'most' : `${ordinal(rank)} most`);
function projectChart(daily) {
  if (daily.filter((r) => ok(r.wallets)).length < 2) return '';
  const ranges = [['7', '7 days', 7], ['30', '30 days', 30], ['60', '60 days', 60], ['90', '90 days', 90], ['180', '180 days', 180], ['365', '1 year', 365]];
  const figs = ranges.map(([key, , n]) => {
    const rows = daily.slice(-(n + (daily.at(-1)?.partial ? 1 : 0)));
    if (rows.filter((r) => ok(r.wallets)).length < 2) return null;
    return [key, barChart({
      rows,
      value: (r) => r.wallets,
      xLabel: (r, i) => (n <= 7 ? dayLabel(r.day) : n <= 31 ? (i % 7 === 0 ? dayLabel(r.day) : '') : r.day.endsWith('-01') || (n <= 60 && r.day.endsWith('-15')) ? dayLabel(r.day) : ''),
      tip: (r) => (ok(r.wallets) ? `${dayLabel(r.day)}${r.partial ? ' so far' : ''}: ${n0(r.wallets)} wallets, ${n0(r.calls)} calls to ${n0(r.apps)} ${r.apps === 1 ? 'app' : 'apps'}` : `${dayLabel(r.day)}: not collected yet`),
      aria: `Wallets each day, last ${n} days`,
      labelLast: false,
      caption: `Wallets that used the project each UTC day for the last ${n} days. The lighter column is the day still being collected; hover a column for its calls and apps. Days not collected yet are blank.`,
    })];
  }).filter(Boolean);
  const def = figs.some(([k]) => k === '90') ? '90' : figs.at(-1)[0];
  const labels = Object.fromEntries(ranges.map(([k, l]) => [k, l]));
  const buttons = figs.map(([k]) => `<button type="button" data-group="proj" data-r="${k}"${k === def ? ' aria-pressed="true"' : ''}>${labels[k]}</button>`).join('');
  return `<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>\n${figs.map(([k, h]) => `<div class="range" data-group="proj" data-r="${k}"${k === def ? '' : ' hidden'}>${h}</div>`).join('\n')}`;
}

function projectPage({ p, apps, meta }) {
  const r = '../../';
  const name = projectName(apps, p.key);
  const named = p.key.startsWith('name:');
  const best = ['24h', '7d', '30d', '60d', '90d', '1h'].find((w) => p.windows[w].wallets > 0 && p.windows[w].rank);
  const B = best && p.windows[best];
  const walletsText = best ? (isRolling(best) ? `${n0(B.wallets)} wallets` : `about ${walletFmt(best)(B.wallets)} wallets a day`) : '';
  const finding = best ? `<p class="finding">${esc(name)} was used by ${walletsText} ${phraseFor(apps, best, meta)}, the ${mostUsed(B.rank)} of any project: ${n0(B.calls)} calls, ${share(B.share)} of all app calls.</p>` : '';
  const w24 = p.windows['24h'];
  const w30 = p.windows['30d'];
  const c30 = apps.windows['30d'].coverage;
  const days30 = c30.complete ? 'last 30 days' : `${n0(c30.days)} ${c30.days === 1 ? 'day' : 'days'} so far`;
  const c90 = apps.windows['1y'].coverage;
  const filling = c90.complete
    ? ''
    : c90.days === 0
      ? '<p class="downloads">No whole day of app calls has been collected yet, so the longer windows start with the first one.</p>'
      : `<p class="downloads">App calls have been collected for ${n0(c90.days)} ${c90.days === 1 ? 'day' : 'days'} so far, since ${esc(c90.from)}, so the longer windows cover those days only; the collector is working back to a year.</p>`;
  const none = (row) => !isRolling(row.w) && apps.windows[row.w].coverage.days === 0;
  const windowColumns = [
    { key: 'w', label: 'Window', fmt: (v) => WINDOW_LABEL[v] },
    { key: 'wallets', label: 'Active wallets', num: true, fmt: (v, row) => (none(row) ? '—' : isRolling(row.w) ? n0(v) : `${walletFmt(row.w)(v)} a day`) },
    { key: 'calls', label: 'Calls', num: true, fmt: (v, row) => (none(row) ? '—' : n0(v)) },
    { key: 'rank', label: 'Rank', num: true, fmt: (v) => (ok(v) ? ordinal(v) : '—') },
    { key: 'share', label: 'Share of calls', num: true, fmt: (v, row) => (none(row) ? '—' : share(v)) },
  ];
  const appColumns = [
    { key: 'id', label: 'App', html: (row) => `<a class="tok" href="${accountHref(appAddress(row.id), '../../')}">${esc(row.name ?? `App ${row.id}`)}</a>${row.name ? `<span class="muted sub">${row.id}</span>` : ''}` },
    { key: 'wallets_24h', label: 'Wallets, 24h', num: true, fmt: n0 },
    { key: 'calls_24h', label: 'Calls, 24h', num: true, fmt: n0 },
    ...(c30.days ? [{ key: 'wallets_30d', label: `Wallets a day, ${days30}`, num: true, fmt: walletFmt('30d') }, { key: 'calls_30d', label: `Calls, ${days30}`, num: true, fmt: n0 }] : []),
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'wallets', label: 'Wallets', num: true, fmt: (v) => (ok(v) ? n0(v) : 'not collected') },
    { key: 'calls', label: 'Calls', num: true, fmt: n0 },
    { key: 'apps', label: 'Apps', num: true, fmt: n0 },
  ];
  const accounts = p.accounts.length
    ? `<h2>${p.accounts.length === 1 ? 'Deployed from' : `Deployed from ${p.accounts.length} accounts`}</h2>
<ul class="accounts">${p.accounts.map((a) => `<li>${accountLink(a.address, a.name, r)}</li>`).join('')}</ul>
<p class="downloads">${p.accounts.length > 1 ? 'Apps these accounts deploy, directly or through apps they made, count for the project. Lora has each account\'s own transactions and holdings.' : `${named ? 'Apps this account deploys, directly or through apps it made, count for the project. ' : ''}Lora has the account's own transactions and holdings.`}</p>`
    : '';
  const sources = p.sources.length
    ? `<h2>Where the name comes from</h2>
<ul>${p.sources.map((x) => `<li>${esc(x.name)} (app <a href="${lora.app(x.id)}">${x.id}</a>)${!x.source ? '' : /^https:\/\//.test(x.source) ? `: <a href="${esc(x.source)}">source</a>` : `: ${esc(x.source)}`}</li>`).join('')}</ul>
<p class="downloads">From <a href="${REPO}/blob/main/registry/apps.json">the app registry</a>; anyone can add or fix an entry by pull request.</p>`
    : '';
  const body = `
<p class="crumbs"><a href="${r}apps/index.html">All apps</a></p>
<h1>${esc(name)}</h1>
<p class="subhead muted">${named ? 'Project' : p.key.startsWith('app:') ? 'One app with an unknown deployer' : `Deployer ${esc(short(p.key))}`}</p>
${finding}
<p class="lede">How many wallets use this project's apps, and which apps. A project is every app one account deployed, directly or through apps it made${named ? ', and accounts whose apps the team has published count together' : ''}. Wallets are the accounts that signed the transactions behind the calls.</p>
${meta.now - apps.asOf > 3600 ? `<p class="notice">App calls here run to ${utc(apps.asOf)}, so the last hour and 24 hours on this page end there.</p>` : ''}
<div class="tiles">
${tile('Wallets, last 24 hours', n0(w24.wallets), w24.rank ? `the ${mostUsed(w24.rank)} of any project` : '')}
${tile('Calls, last 24 hours', n0(w24.calls), `to ${n0(w24.apps)} ${w24.apps === 1 ? 'app' : 'apps'}`)}
${c30.days ? tile(`Wallets a day, ${days30}`, walletFmt('30d')(w30.wallets), w30.rank ? `the ${mostUsed(w30.rank)} of any project` : '') : tile('Wallets a day, last 30 days', '—', 'no whole day collected yet')}
</div>
${projectChart(p.daily)}
<h2>Activity by window</h2>
${table('windows', windowColumns, WINDOWS.map((w) => ({ w, ...p.windows[w] })), { sortable: false })}
${filling}
<h2>Apps</h2>
${p.apps.length ? table('project-apps', appColumns, p.apps, { sorted: { key: 'wallets_24h', dir: 'descending' } }) : '<p class="muted">No calls in the last 30 days.</p>'}
<p class="downloads">${p.appsListed > p.apps.length ? `The 50 most used of ${n0(p.appsListed)} apps called in these windows. ` : ''}Each app links to Lora for its code and state.</p>
${accounts}
${sources}
<details class="more"><summary>Day by day</summary>
${table('days', dayColumns, p.daily.slice(-91).reverse(), { sortable: false })}
</details>
<p class="downloads">Download this page's data: <a href="${r}data/project/${p.slug}.json">JSON</a></p>`;
  return page({ title: `${name} · Apps · ALGO Tables`, description: `How many wallets use ${name}'s apps on Algorand, and which apps.`, depth: 2, active: 'Apps', body, meta });
}

function appsPendingPage({ meta }) {
  const body = `
<h1>Apps</h1>
<p class="lede">The collector is reading its first days of app calls. This page fills in within a few runs.</p>`;
  return page({ title: 'Apps · ALGO Tables', description: 'The Algorand apps and projects used by the most wallets.', depth: 1, active: 'Apps', body, meta });
}

const appsCSV = (apps) => toCSV(apps.appTable.map((r) => ({ ...r, project_name: apps.names[r.project] ?? null })), ['id', 'name', 'project', 'project_name', ...WINDOWS.flatMap((w) => [`calls_${w}`, `wallets_${w}`])]);
const projectsCSV = (apps) => toCSV(apps.projectTable, ['key', 'name', ...WINDOWS.flatMap((w) => [`calls_${w}`, `wallets_${w}`])]);

function methodologyPage({ meta, cross }) {
  const body = `
<h1>How the numbers are made</h1>
<p class="lede">Everything here is computed from public chain data with a method anyone can repeat. ALGO Tables reports numbers and says how it got them.</p>
<h2>Where the data comes from</h2>
<ul>
<li><strong>Block headers</strong> from Nodely's free Algorand indexer: every block's proposer, payout, fees, bonus and the accounts suspended in it, back to the start of staking rewards in January 2025.</li>
<li><strong>Accounts and supply</strong> from Nodely's free algod API: each proposer's balance, status and reward eligibility, online stake, and the FeeSink balance.</li>
<li><strong>Names</strong> from the NFD API, verified links only, for proposers, the accounts on token pages and the deployers behind apps.</li>
<li><strong>ALGO price</strong> from CoinGecko, used only to show rough dollar figures.</li>
<li><strong>Foundation holdings and published totals</strong>, copied by hand from the Foundation's transparency reports and monthly reports into <a href="${REPO}/tree/main/registry">a file in the repo</a>.</li>
</ul>
<h2>Validation</h2>
<ul>
<li><strong>Paid to validators</strong> is the sum of each block's proposer payout. A block pays nothing when its proposer isn't eligible for rewards, which is why the share of blocks that pay out stays near the community's share of stake.</li>
<li><strong>In dollars</strong>, each day's payouts and fees are multiplied by that day's ALGO price (CoinGecko: the day's last reading since this site began collecting it, and the day's opening price before that, for the past year), and a month is added up only when every one of its days has a price. The price is the market price of ALGO, so this is what the same ALGO was worth, not what the Foundation spent.</li>
<li><strong>Fees</strong> are the fees collected in each block. All fees go to the FeeSink; half go back out to proposers.</li>
<li><strong>Bonus projection</strong> applies the 1% drop per million blocks to today's bonus, at the last 30 days' block time, to the end of January 2028.</li>
<li><strong>Top-ups</strong> are inferred from the FeeSink balance between updates; only changes above 100,000 ALGO count, and only when both updates were at the chain tip.</li>
</ul>
<h2>Stake</h2>
<ul>
<li><strong>Expected blocks</strong> are the blocks in the window times the account's current online stake divided by total online stake. The protocol expects an account to propose once every <em>n</em> rounds, where <em>n</em> is total online stake divided by its own, and suspends it after 20<em>n</em> rounds without a block or heartbeat.</li>
<li>Stake is the account's balance now, not over the whole window, so accounts whose balance changed recently will look lucky or unlucky.</li>
<li><strong>Takes rewards</strong> is the account's incentive eligibility: an account opts in by paying a 2 ALGO fee when it registers its keys, and loses it if it's suspended. Even then, a block pays only while its proposer holds 30,000 to 70 million ALGO.</li>
<li><strong>Suspensions</strong> count the times the account appeared in a block's list of suspended accounts: those absent too long for their stake, or that missed a heartbeat challenge.</li>
<li><strong>Account pages</strong> exist for every account in the table: its blocks and pay each day for 90 days, and its status, stake, last heartbeat and participation key as algod reports them, re-read every 6 hours. Its last block is the later of algod's and the newest one it proposed in the block headers, so it's never more than a run old. Rounds are turned into times at the average block time of the last 30 days, so the date a key expires is an estimate.</li>
<li><strong>Paid a year</strong> on an account's page is what a window paid it, divided by its stake now and scaled from the window's rounds to a year's, as on Stake. The average beside it is what staking paid any account taking rewards over the last 30 days.</li>
<li><strong>No block or heartbeat:</strong> an account's page warns when its node has gone so long without either that a working node with its stake would do so less than 0.1% of the time. With <em>s</em> its share of online stake, the chance of no block in <em>r</em> rounds is (1 − <em>s</em>)<sup><em>r</em></sup>. The protocol counts a heartbeat like a block when it judges an account absent, and sets one just ahead when an account goes online, so a node that just came online isn't flagged.</li>
<li>Other accounts have a page too: those in a move of 1M or more on Flows, the 10 largest holders of each token in the top ${HOLDER_PAGES_TOP} of any window, the addresses in those tokens' settings, and the accounts behind the projects on the Apps table. Each page shows what these tables know about the account, including the app it belongs to when it's an app's own account. Any other account opens the live lookup. Balances and full histories are on Lora.</li>
</ul>
<h2>Movers</h2>
<ul>
<li><strong>Busier or quieter</strong> compares a token's or project's wallets in the last 24 hours with its average day over the last 30 (the same wallet counts the Tokens and Apps tables show for those windows). A rise needs ${MIN_BUSY} wallets and at least double the usual; a fall needs ${MIN_USUAL} wallets on an average day and half or less today. The 24-hour window isn't a whole UTC day, so a token whose traffic is concentrated at certain hours can look busier or quieter than it is. Only the top 500 of each table are covered.</li>
</ul>
<h2>Quantum</h2>
<ul>
<li><strong>Falcon transactions</strong> are the transactions the indexer lists with a post-quantum signature (<code>pqsig</code>): native Falcon-1024 accounts, live on mainnet since August 20, 2026. The earlier way of using Falcon, a logic signature that checks the signature in a program, isn't counted. Algorand's own totals can differ for that reason, and in how they count.</li>
<li><strong>Windows:</strong> the last hour and 24 hours are counted from 5-minute buckets of the last two days; the longer windows are whole UTC days ending today, so they include today so far. A window only appears once the chain has been live that long, and Since launch is everything from August 20, 2026. Active accounts are different senders in the window.</li>
<li><strong>Adoption</strong> counts each account on the day it was first seen signing with Falcon (cumulative). Early days can only rise until the history is fully read.</li>
<li><strong>Accounts</strong> are the sender of those transactions. Days are UTC days. A page of the indexer's answers is about 5 MB, so the first collection reads the history backwards from today a few days at a time and takes about a day; the page says so until it has reached the start.</li>
</ul>
<h2>Bonfire</h2>
<ul>
<li><strong>Burned</strong> is everything at the ARC-54 burn address, read from the indexer once a day: its ALGO balance and its tokens. Tinyman V2 and Pact liquidity tokens burned there count for what is inside them (their share of each pool's reserves), added to the ALGO and to each token. Tinyman V1 and Algofi liquidity tokens aren't opened and show only as tokens.</li>
<li><strong>Value in ALGO</strong> is what the amount would fetch sold into the pools, not price times amount: a pool can only pay the ALGO it holds, so a huge amount against a small pool is worth less than the pool's depth. Depth sums every Tinyman and Pact pool for the token; tokens with no pool have no value. It's an estimate of liquidity, not a bid.</li>
<li><strong>Over time</strong> is one reading a day, starting from the first day every pool had been read; days before that aren't rebuilt. Today's reading is replaced by each run.</li>
</ul>
<h2>Data status</h2>
<ul>
<li>The <a href="../status/index.html">status page</a> lists each part of the collector with when it last worked and, if its latest attempt failed, why. <strong>Failing</strong> means the latest attempt failed and it hasn't worked in the last hour; <strong>Retrying</strong> means it failed but worked within the hour; <strong>Paused</strong> means it reads from Nodely and the day's quota is used up. The failure notes are the first line of the error the collector got.</li>
<li><strong>Nodely quota:</strong> chain data comes from Nodely's free API, which allows a fixed amount of responses per UTC day (5 GB until 1 January 2027, 2 GB after). Each run takes an even share of what is left of the day, so the day's quota lasts and chain data keeps updating; if Nodely says it is used up, chain data waits for the reset at 00:00 UTC while prices and candles carry on. The usage shown is what this collector has read, so it can sit a little under Nodely's own count.</li>
<li><strong>History still filling</strong> shows how much older data the collector still has to read, a little per run.</li>
</ul>
<h2>Technicals</h2>
<ul>
<li><strong>Candles</strong> come from Binance's public market-data endpoint (ALGO against USDT, which is treated as a dollar) or, for coins it doesn't list, from Coinbase's public candles. Each coin uses the first source whose latest price is within about a fifth of CoinGecko's, in case a symbol belongs to two coins. Daily candles are kept for the coin's whole history, with a few older pages read every run until they reach its first day; 5-minute and hourly candles are read each run for the last day and the last 12 days.</li>
<li><strong>Range:</strong> the high and low over a window, from 5-minute candles for the last hour and day, hourly candles for 7 days and daily candles for 30 days to 5 years and all time. A coin shows a dash for a window longer than its history. <strong>From high</strong> and <strong>from low</strong> are the price against each; <strong>where in the range</strong> is 0% at the low and 100% at the high. The price is the latest candle's close, so a new high or low is counted at once. All time is the coin's history on that exchange, which can begin after the coin's very first trades.</li>
<li><strong>RSI</strong> is Wilder's 14-period relative strength index of closing prices, from 0 to 100, and an <strong>average</strong> is the plain mean of the last 20, 50, 100 or 200 closes: hourly candles for the 1 hour readings, daily for the 1 day readings. These describe what the price has done; they are not buy or sell signals, and this site gives none.</li>
<li><strong>Charts:</strong> ALGO's price is its daily close (today's is the latest price) on a log scale, with the plain average of its last 50 and 200 closes; the comparison rebases ALGO, Bitcoin, Ethereum and Solana to 100 on the first day of the range. Long ranges thin to about one point per few days so the page stays light. The charts are drawn when the site is built, so they move with the collector, not live.</li>
<li><strong>Live:</strong> on the Technicals page, ALGO's range table is recomputed from the header price every 15 seconds. In the all-coins table, the price and the columns worked out from it (against the 50 and 200-day averages, from the 1-year and all-time highs, where in the 1-year range) follow Binance's price stream the same way for the coins it lists, with the price flashing green or red as on Markets; RSI, the averages themselves and the coins Binance doesn't list refresh with the collector.</li>
</ul>
<h2>Markets</h2>
<ul>
<li><strong>Coins</strong> are a list chosen by hand: Bitcoin and Ethereum as benchmarks and the blockchains that compete with Algorand or are often compared with it (Solana, Cardano, Stellar, Hedera, Avalanche, Aptos, Sui, NEAR and others), plus ALGO. Meme coins, exchange tokens, gold, stablecoins, tokenised funds and wrapped, staked or bridged copies of another coin are left out on purpose. They are coins, not whole blockchains, and a coin's market cap is CoinGecko's. The list is read about hourly.</li>
<li><strong>2, 3 and 5 years</strong> come from Coinbase's public daily candles (the day's opening price against today's price), for the coins with a USD market there and old enough; others show a dash. A coin is only used if Coinbase's price a year ago is within a third of CoinGecko's, in case two coins share a symbol. These are read a few coins per run, once, since old days don't change.</li>
<li><strong>Changes</strong> are a coin's current price against its price 1 hour, 24 hours, 7, 30 and 365 days ago from CoinGecko's list, and against the start of the day 90 and 180 days back from its daily prices, which are read a few coins per collector run, so a coin's 90 and 180 day figures can be blank for the first hour. A window ends now, so the 24-hour figure is a rolling day. <strong>Against BTC</strong> divides a coin's change by Bitcoin's over the same window.</li>
<li><strong>Live prices:</strong> while the Markets page is open, the Price change and Against BTC tables ask for current prices (your browser asks directly, only while the tab is visible): CoinGecko about once a minute for every coin (one call that also gives the exact 1-hour and 24-hour changes, so those two windows are worked out fresh each minute), and Binance's public price stream for the coins it lists against USDT, which is treated as a dollar: the page takes the latest streamed price at each 15-second redraw (and asks Binance every 15 seconds in case the stream drops). A Binance price is used only if it is within 3% of CoinGecko's latest, in case two coins share a symbol. Each change is recomputed from the page's own numbers: a coin's price at the start of a window is its price divided by one plus its change, so a new price gives a new change. A table sorted by one of those columns stays sorted as they move. Green is a rise and red a fall, with a triangle for the direction and no sign (two decimals for the hour, one for the rest); the price itself stays plain and is redrawn once every 15 seconds with the latest price: the number changes and flashes green or red, fading to plain over about six seconds, then holds still and plain until the next redraw. The Where ALGO stands table and its places refresh with the rest of the site, not live. Prices under $1 show four significant digits. The Against BTC table also shows each coin's price in BTC (its dollar price over Bitcoin's), live the same way.</li>
<li><strong>#</strong> is CoinGecko's market cap rank, so it skips the coins left out. <strong>Place</strong> is ALGO's rank by change among the coins with a figure for that window, shown once at least 20 have one: 1st had the best change. Prices only, from <a href="https://www.coingecko.com/">CoinGecko</a>; nothing here says what a price will do.</li>
</ul>
<h2>Lending</h2>
<ul>
<li><strong>Pools</strong> are read from each Folks Finance v2 pool app's own state: total deposits, total variable and stable borrows, and the borrow and deposit rates, which are yearly rates the pool has set from its utilisation. Dollar values use the oracle prices Folks Finance's loan apps use. A pool whose asset has no oracle price is listed without a value. Utilisation is borrowed over deposited.</li>
<li><strong>Over time</strong> is one snapshot a day, the last of each UTC day, of the dollars deposited and borrowed (valued at the oracle prices of that moment, so they move with ALGO's price too), the open loans, and the debt in loans that a 10% or 20% fall in ALGO would make liquidatable, as on Liquidations. History starts when this site began keeping it and isn't backfilled.</li>
<li><strong>Stablecoins</strong> are USDC and USDt only. Each is read from the indexer about hourly: its total supply minus what the issuer's reserve account holds, the burn address and, for USDC, Circle's two pre-mint reserve accounts, which is what is in circulation. The change over 7 and 30 days compares with the reading on the nearest earlier day, so it starts blank and fills in as days are kept. Share lent out is what Folks Finance holds as deposits of that coin over the circulating supply.</li>
<li><strong>Who owes the most</strong> comes from the same scan of every open loan as Liquidations: a loan is one escrow account, owned by the address in its state, and a borrower with several loans appears once per loan. Loans holding assets the oracle doesn't price (liquidity tokens) are left out, so a share is of the debt that could be valued.</li>
</ul>
<h2>Liquidations</h2>
<ul>
<li><strong>What counts:</strong> a call to one of Folks Finance's six loan apps (${Object.keys(LOAN_APPS).join(', ')}) of its <code>liquidate</code> method, found by the method's 4-byte selector (4a5e7f23) in the call's first argument, read from Nodely's indexer a few hundred thousand rounds at a time, newest first, back one year. Other lenders aren't covered: Algofi Lend has wound down and DorkFi is not collected.</li>
<li><strong>Each row</strong> is decoded from the transaction group: the liquidated loan is the escrow account named in the call; the repayment is the transaction just before the call, and its asset is the borrowed asset; the collateral is the f-token (Folks Finance's receipt token for a deposit) its inner transactions pay to the liquidator, and the protocol's fee is the part paid to its reserve. Collateral amounts are in f-tokens, not the underlying asset.</li>
<li><strong>Values</strong> are in dollars only for ALGO (at the current price) and USDC; other assets are counted but not valued, so a total marked + leaves some out. A liquidator who repays and takes collateral in one group counts once per call.</li>
</ul>
<h2>Flows</h2>
<ul>
<li><strong>Payments</strong> of 100,000 ALGO or more, read from Nodely's indexer a day of rounds at a time, including payments apps make (inner transactions) and what's left in an account closed out to another. History reaches back 90 days.</li>
<li><strong>USDC transfers</strong> of 100,000 USDC (asset ${USDC_ID}) or more, read the same way, on their own page. USDC leaving its reserve account enters circulation and USDC sent back to it leaves circulation, so the reserve, named from the token's own settings, shows where USDC is issued and redeemed. Other tokens aren't counted.</li>
<li><strong>Names:</strong> exchanges and the Algorand Foundation from the cited labels described under Accounts; protocol accounts, the USDC reserve, Réti pools, the other staking contracts and apps' own accounts from the chain; any other account by its own NFD. The rest are unlabelled. The labels come from a list of the largest ALGO holders, so exchange accounts that mostly hold USDC may be unlabelled.</li>
<li><strong>Windows</strong> run from the last hour to the last year, as on Tokens and Apps, and Flows adds 2, 3 and 5 years and All; each section of a Flows page covers its window, except the day-by-day table, which shows every day collected. Account pages and the CSV cover the last 90 days. The 1y page lists the 3,000 accounts that sent the most. On Flows, Tokens and Apps the chart covers the window too: a column every 5 minutes for the last hour, every hour for the last 24 hours, and every UTC day for the longer windows.</li>
<li><strong>Who sent the most</strong> ranks every account in a large move in the window by what it sent in them, next to what it received and the difference. It counts only moves of 100,000 ALGO or USDC or more, so it ranks the large movers, not all of an account's activity. Every such account is listed, so the find box reaches all of them.</li>
<li><strong>Labelled accounts</strong> leave out moves between two accounts with the same label. Labels cover only the largest accounts, so a move from a labelled exchange account to one of the same exchange's unlabelled accounts still counts as sent.</li>
<li>Accounts in a move of 1M ALGO or 1M USDC or more get a page, and every account page lists its large payments and USDC transfers.</li>
</ul>
<h2>Ways to stake</h2>
<ul>
<li><strong>The list</strong> follows the <a href="https://algorand.co/staking-rewards/">Algorand Foundation's staking page</a>. A way is measured when the chain shows which accounts stake for it; the others are listed with the reason they aren't.</li>
<li><strong>Accounts:</strong> xALGO's proposers are listed in box "pr" of Folks Finance's app (${XALGO_APP}), tALGO's accounts in Tinyman's app (${TALGO_APP}) as account_0 to account_4, dualSTAKE's contracts are the apps Myth Finance deployed that hold dualSTAKE settings, Valar's delegators are the accounts in live delegator contracts listed by its node runners' ads, and Pact's are its pool apps holding 30,000 ALGO or more. Réti is described below.</li>
<li><strong>Fees</strong> come from the same contracts: xALGO's fee (four decimals) and tALGO's protocol fee are shares of rewards, as are dualSTAKE's platform and node runner fees. Valar's node runners charge a fee per round in ALGO or USDC; a year of it, with USDC at today's ALGO price, is taken off as a share of stake.</li>
<li><strong>Paid a year, after fees</strong> is what those accounts were paid over Stake's last 30 days, divided by their stake now and scaled to a year, less the fee. "Staking paid" is the same for any account taking rewards on average: the pay of a paid block times a year's blocks, over online stake. Accounts that don't propose blocks in 90 days aren't counted.</li>
<li><strong>Valar's delegators</strong> keep their ALGO in their own accounts. ALGO Tables counts them and their stake but doesn't name their accounts.</li>
</ul>
<h2>Réti validators</h2>
<ul>
<li><strong>Validators and pools</strong> come from Réti's registry contract (app ${RETI_REGISTRY}): each validator's record holds its settings, its pools and what each pool has staked. Records of validators holding stake are read daily, the rest weekly.</li>
<li><strong>Names</strong> come from the NFD a validator chose to describe itself, read from that NFD's own contract weekly; a validator without one goes by its number. Each pool is named for its validator wherever the site lists it.</li>
<li><strong>Blocks and pay</strong> are the pools' own, from the Stake table: each pool is an account that proposes blocks and is paid like any other. Pools under 30,000 ALGO are paid nothing for their blocks.</li>
<li><strong>Paid stakers, a year</strong> is what a validator's pools were paid over Stake's last 30 days, divided by what's staked with it now, scaled from the window's rounds to a year's at the current block time, less its commission. It's a simple yearly rate: payouts compound for stakers, which adds a little. Stake that came or went during the window makes it look higher or lower, and over 30 days luck still moves small validators' numbers.</li>
<li><strong>Staking paid</strong> is what an account taking rewards earned on average over the same window: the average payout of a paid block, times a year's blocks, divided by online stake.</li>
<li><strong>Stakers</strong> is the registry's count for each pool, so someone in two pools counts twice.</li>
</ul>
<h2>Tokens</h2>
<ul>
<li><strong>Transfers</strong> count asset transfers that move a non-zero amount, including the ones apps make on someone's behalf (inner transactions), such as DEX swaps. Opt-ins and other zero-amount transfers don't count. ALGO itself isn't an asset, so it isn't listed.</li>
<li><strong>Active wallets</strong> are the distinct addresses that sent or received a token. For the last hour and 24 hours they're counted directly. For longer windows, each day's count is averaged over the days in the window, and a day when the token didn't move counts as zero.</li>
<li><strong>Windows</strong>: the last hour and 24 hours run up to the newest block collected. 7, 30, 60, 90 and 180 days and a year are whole UTC days up to yesterday. On Tokens and Apps, 2, 3 and 5 years and All add months: days past the year are folded into a month (its 3,000 busiest tokens, and its total), so those windows start on the first of a month, and wallets are a daily average as everywhere else. Apps does the same with its apps and projects: a project's key is the deployer found when the day was folded, and an old app whose deployer isn't known counts as a project of its own.</li>
<li>One-of-one NFTs (a total supply of 1) are left out. Names and unit names are whatever each asset's creator set on-chain and aren't verified, so check the asset ID before trusting a name.</li>
</ul>
<h2>Token pages</h2>
<ul>
<li><strong>The transfers chart</strong> on a token's page has buttons for 7, 30, 60, 90 and 180 days and a year, drawn one column a day from the same daily counts as the table below it (days not collected yet are blank), and All, one column a month since the first collected. A month adds up only the days we have, and a token the archive trimmed out of an old month counts 0 there, so early months can read low until the history is complete. There is no 1 hour or 24 hour chart: those windows keep totals, not a series. Each range is drawn when the site is built, so the buttons only switch between them.</li>
<li>Every token on the leaderboards, the top ${PAGE_TOP} of each window, has a page, so pages come and go as activity changes. Other tokens link to Lora.</li>
<li><strong>Transfers each day</strong> count the same transfers and active wallets as the leaderboards, one UTC day at a time. Today is partial.</li>
<li><strong>Largest holders</strong> are the accounts holding more than 0.1% of the circulating supply each, from Nodely's indexer, refreshed weekly. Circulating supply follows <a href="https://dev.algorand.co/arc-standards/arc-0054">ARC-54</a>: the total supply minus what the reserve account holds and what has been sent to the ARC-54 burn address. Neither the reserve nor the burn address is listed. Big holders are often DEX pools, lending apps or exchanges holding tokens for many people, so a large share isn't necessarily one person's.</li>
<li><strong>Settings</strong> are the asset's on-chain parameters. The manager can change the other addresses; a freeze address can freeze any account's balance; a clawback address can move the token out of any account. When an address is empty, nobody can do that, ever.</li>
</ul>
<h2>Apps</h2>
<ul>
<li><strong>Calls</strong> count every application call, including the ones apps make to each other (inner transactions). An app created and deleted inside a single transaction is a throwaway helper, so its calls count for the app that made it.</li>
<li><strong>Active wallets</strong> are the accounts that signed the outer transactions behind the calls. A swap through a router counts for the router and for each pool it touched, with the swapper as the wallet. Longer windows average each day's count, like Tokens.</li>
<li><strong>Projects</strong> group every app one account deployed, directly or through apps it made, such as a factory that creates a pool or market for each pair. When a team's published app IDs show it deploys from several accounts, those accounts count as one project. Otherwise a project is a deploying account, not a company.</li>
<li><strong>Names</strong> come from <a href="${REPO}/blob/main/registry/apps.json">a file in the repo</a> that maps published app IDs to projects, each entry with the source it came from, or else from the deployer's NFD. Anyone can add one by pull request. Days collected before an entry joined a deployer to a project count for the project too; on those days, a wallet that used apps from both of its accounts counts twice.</li>
<li><strong>Project pages</strong> exist for every project in the top ${APP_PAGE_TOP} of any window and every named project. They count wallets per day for the whole project, charted with buttons for 7, 30, 60, 90 and 180 days and a year (one column a day; days not collected yet are blank; there is no All, since a project's daily wallets are kept for a year), and list its most used apps; per-app numbers for longer windows cover each day's 1,000 most used apps.</li>
<li><strong>Collection</strong> reads new blocks every run, and fills in the rest of the last year, newest first, then the years before it back to the first block of June 2019. A day collected late counts the same calls and wallets it would have on the day. App calls take 500 to 900 MB a day from Nodely's indexer.</li>
</ul>
<h2>Accounts</h2>
<ul>
<li><strong>Balances</strong> come from Nodely's indexer: every account holding over 1 million ALGO, listed every 6 hours. Shares are of all ALGO in accounts, from algod's ledger supply.</li>
<li><strong>Biggest changes</strong> compare today's balances with a snapshot of the same list kept once a day (the last listing of each UTC day, in whole ALGO, 35 days back), so a comparison appears once a snapshot that old exists. Only accounts over the threshold at both times are ranked, so an account that crossed it, or fell below it, isn't, and a balance moving between one owner's accounts shows as both a rise and a fall.</li>
<li><strong>Folks Finance loans</strong> on an account page list the collateral an account has deposited and what it has borrowed, from the loan apps' records (a loan lives in its own account, which names its owner). They are read about every run with the loans near liquidation (<code>data/folks-loans.json</code>), so they can be a few minutes old; a loan holding under $1 is left out, and so is one with an asset the oracle doesn't price, such as a liquidity token. Amounts include interest to the read time and are valued in ALGO like the holdings above, at spot prices. Collateral isn't in the account's wallet, so it is not in the holdings total.</li>
<li><strong>Staked in Haystack</strong> on an account page is read from the chain when the page opens: the Haystack staking app (3321763884) keeps a box for each staker, named by the account's public key, and the first 8 bytes of it are the HAY staked (6 decimals). It shows the stake only, not rewards waiting to be claimed, and is valued like the holdings above.</li>
<li><strong>Holdings</strong> on an account page are valued in ALGO the way the Bonfire page values what is burned: what the amount would fetch sold into the Tinyman and Pact pools for that token, not price times amount, with the Tinyman and Pact liquidity tokens the account holds opened up into their share of each pool. Tokens whose pools hold under $1,000 on one side are left out and counted as a number. Prices and depths are read about twice a day (<code>data/portfolio.json</code>). The balance in the opening sentence follows the live chain balance when it differs from the six-hourly snapshot, with the snapshot's figure beside it.</li>
<li><strong>Online</strong> is the account's participation status, and <strong>takes rewards</strong> its incentive eligibility, as on Stake.</li>
<li><strong>What it is</strong> comes from the chain where it can: the FeeSink and the rewards pool are protocol accounts, and an app's own account is named by its app and project. Exchanges and the Algorand Foundation can't be named from the chain, so their labels come from <a href="${REPO}/blob/main/registry/labels.json">a file in the repo</a> that cites a source for each, today Haystack's ALGO holders list. The site shows the source wherever it shows a label. ALGO Tables doesn't label private individuals.</li>
</ul>
<h2>Search</h2>
<ul>
<li>The search box finds every account, token, project and app with a page here. Any other address opens a live lookup, and so does a link to an account without a page, such as a smaller one on Flows. Your browser asks Nodely's public API for it directly: its balance, status and tokens, and for an online account its last block, heartbeat and key, with the same check for a quiet node, as of that moment. Any other number links to Lora as an asset or an app.</li>
<li><strong>Watchlists:</strong> a star beside each name on Stake, Accounts, Réti, Tokens, Apps, Flows and Markets adds it to your watchlist, and the ★ Watchlist button above a table shows only your starred rows. A star belongs to the account, token, project, app, validator or coin, so it carries across tables and windows. They're kept in your browser, not on any server, so they're per device; the button remembers whether it was on.</li>
<li><strong>Sorting</strong> a table by a column puts it in the address, so a copied link opens the table sorted the same way, and the time-window links keep it.</li>
<li><strong>Long tables</strong> show their first 100 rows, in whatever order they're sorted, with a button under them for the rest. Every row is on the page, so a table's find box, sorting and the watchlist reach all of them; the button remembers your choice per table.</li>
</ul>
<h2>Freshness and failures</h2>
<p>A GitHub Actions job runs about every 15 minutes. Each run picks up new blocks and asset transfers, refreshes a slice of accounts and names, and spends any spare time filling in history. Before publishing, it checks that every round is counted exactly once and that no day pays more than the bonus allows; if a check fails, nothing is published and the site keeps its last good version. If a source is down, the run publishes what it has and lists the problem in <a href="../data/manifest.json">the data status file</a>.</p>
<p>The bar at the top of each page counts down to the next refresh. When new data lands, an open page fetches the new version and swaps its content in without reloading, keeping your scroll position, filter boxes and open sections; it waits while you type, pauses while the tab is hidden, and falls back to a normal reload if anything is off. The Auto-update button turns this off, and a Refresh now button appears instead. The site is dark by default; the button in the header switches to light, and the choice is kept in your browser.</p>
<p><strong>ALGO's price in the header and the tab title:</strong> next to the brand on every page, ALGO's price with an arrow and its change over the last 24 hours, and the same reading at the front of the browser tab's title, followed by the page and site names. Your browser listens to Binance's public price stream (ALGO against USDT, treated as a dollar), which pushes a new price about once a second (the header takes the latest one every 15 seconds), and asks the ticker every 15 seconds as a fallback, and CoinGecko if that fails. It keeps going in a background tab so the title stays current there; browsers slow a hidden tab's timers, often to about once a minute, and may freeze a tab they have put to sleep, in which case the title catches up when you return. The 24-hour change is Binance's rolling day: the price now against the price 24 hours ago. The price is redrawn once every 15 seconds: the number changes and flashes green or red, fading to plain over about six seconds, then holds still and plain until the next redraw; the change stays green or red.</p>
<p><strong>Leaving the site:</strong> a link to another site first shows a reminder about phishing and wallet safety, with the address it is going to. Continue opens it; the tick box turns the reminder off for good in your browser. Links within ALGO Tables are not affected.</p>
${cross ? `<h2>Cross-checks</h2>
<p>A few of our totals beside <a href="${cross.source}">DefiLlama's</a> count of the same thing on Algorand, so you can see where two independent counts agree. DefiLlama's figures are read from its public API every few hours and are as of ${utc(cross.asOf)}; ours are from the tables on this site. Small gaps are expected: the two read at different moments, and each one decides for itself what counts.</p>
${table('cross-checks', [
  { key: 'label', label: 'What', html: (r) => `${esc(r.label)}<br><span class="muted">${esc(r.what)}</span>` },
  { key: 'ours', label: 'ALGO Tables', num: true, fmt: (v) => (v > 0 ? `$${compact(v)}` : '—') },
  { key: 'theirs', label: 'DefiLlama', num: true, fmt: (v) => (v > 0 ? `$${compact(v)}` : '—') },
  { key: 'diff', label: 'Difference', num: true, fmt: (v) => (ok(v) ? `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toFixed(1)}%` : '—') },
], cross.rows, { sortable: false })}` : ''}
<h2>Data and code</h2>
<p>Every table is available as CSV and JSON, listed on the <a href="../data/index.html">Data page</a>. The collector is plain Node with no dependencies: <a href="${REPO}">${REPO.replace('https://', '')}</a>.</p>`;
  return page({ title: 'Method · ALGO Tables', description: 'How ALGO Tables computes its numbers.', depth: 1, active: 'Method', body, meta });
}

function notFoundPage({ meta }) {
  const body = `<h1>Not here</h1><p class="lede">Nothing at this address. ALGO Tables was rebuilt in November 2026 and the old tabs are gone, and token pages come and go as tokens move in and out of the top ${PAGE_TOP}. Start from <a href="/index.html">the home page</a> or <a href="/tokens/index.html">the tokens list</a>.</p>`;
  return page({ title: 'Not found · ALGO Tables', description: 'Page not found.', depth: 0, active: '', body, meta, root: '/' });
}

export async function renderSite(dir, { cross = null, sb, stake, tokens, apps, meta, manifest, appIds, largest = null, reti = null, retiPools = {}, ways = null, flows = null, liquidations = null, movers: mv = null, lending = null, markets = null, technicals = null, quantum = null, burnList = null, portfolio = null, health = null, folks = null }) {
  BUILD = /^[0-9a-f]{7,40}$/.test(process.env.GITHUB_SHA ?? '') ? process.env.GITHUB_SHA.slice(0, 12) : null;
  RETI_POOLS = new Map(Object.entries(retiPools));
  RETI_PAGES = new Set((reti?.rows ?? []).map((v) => v.id));
  STAKERS = new Map(Object.entries(ways?.named ?? {}));
  const accounts = buildAccountPages({ stake, tokens, apps, appIds, largest, flows });
  for (const a of accounts) {
    a.moves = flows ? flows.algo.movesOf(a.address) : [];
    a.flow = a.moves.length ? flows.algo.totalsOf(a.address) : null;
    a.usdcMoves = flows?.usdc ? flows.usdc.movesOf(a.address) : [];
    a.usdcFlow = a.usdcMoves.length ? flows.usdc.totalsOf(a.address) : null;
  }
  ACCOUNT_PAGES = new Set(accounts.map((a) => a.address));
  HAS_FLOWS = Boolean(flows);
  LIVE = { online: stake?.summary?.onlineStake, blockTime: sb?.headline?.blockTime };
  const assets = new URL('./assets/', import.meta.url);
  await cp(assets, `${dir}/assets`, { recursive: true });
  await writeOut(`${dir}/.nojekyll`, '');
  await writeOut(`${dir}/index.html`, homePage({ sb, stake, tokens, apps, largest, reti, ways, flows, liquidations, movers: mv, lending, markets, technicals, health, quantum, burnList, meta }));
  await writeOut(`${dir}/accounts/index.html`, largest ? accountsPage({ largest, meta }) : accountsPendingPage({ meta }));
  await writeOut(`${dir}/security-budget/index.html`, securityPage({ sb, meta }));
  await writeOut(`${dir}/stake/index.html`, stakePage({ stake, reti, meta }));
  if (reti) {
    await writeOut(`${dir}/stake/reti/index.html`, retiPage({ reti, meta }));
    for (const v of reti.rows) await writeOut(`${dir}/stake/reti/${v.id}/index.html`, validatorPage({ v, reti, meta }));
  }
  if (ways) await writeOut(`${dir}/stake/ways/index.html`, waysPage({ ways, meta }));
  for (const w of FLOW_WINDOWS) {
    if (flows) await writeOut(`${dir}/${flowPath('ALGO', w)}`, flowsPage({ f: flows.algo, w, meta }));
    if (flows?.usdc) await writeOut(`${dir}/${flowPath('USDC', w)}`, flowsPage({ f: flows.usdc, w, meta }));
  }
  if (!flows) await writeOut(`${dir}/flows/index.html`, flowsPendingPage({ meta }));
  if (!flows?.usdc) await writeOut(`${dir}/flows/usdc/index.html`, flowsPendingPage({ meta, unit: 'USDC' }));
  await writeOut(`${dir}/movers/index.html`, mv ? moversPage({ mv, tokens, apps, meta }) : moversPendingPage({ meta }));
  if (mv) await writeOut(`${dir}/data/movers.json`, { generatedAt: meta.generatedAt, tokens: mv.tokens, projects: mv.projects });
  await writeOut(`${dir}/markets/index.html`, markets ? marketsPage({ mk: markets, meta }) : marketsPendingPage({ meta }));
  if (markets) await writeOut(`${dir}/data/markets.json`, { generatedAt: meta.generatedAt, source: 'CoinGecko', ...markets });
  if (health) {
    await writeOut(`${dir}/status/index.html`, statusPage({ health, meta }));
    await writeOut(`${dir}/data/health.json`, health);
  }
  await writeOut(`${dir}/technicals/index.html`, technicals ? technicalsPage({ tk: technicals, meta }) : technicalsPendingPage({ meta }));
  if (technicals) {
    const { charts, ...rest } = technicals;
    await writeOut(`${dir}/data/technicals.json`, { generatedAt: meta.generatedAt, source: 'Binance and Coinbase candles', ...rest });
    if (charts) await writeOut(`${dir}/data/technicals-charts.json`, { generatedAt: meta.generatedAt, note: 'Daily closes from t0 (a day number: days since 1970-01-01); ALGO with its 50 and 200 day averages, Bitcoin, Ethereum and Solana.', ...charts });
  }
  if (quantum) for (const w of Object.keys(quantum.windows)) await writeOut(`${dir}/${quantumPath(w)}`, quantumPage({ qm: quantum, w, meta }));
  else await writeOut(`${dir}/quantum/index.html`, quantumPendingPage({ meta }));
  await writeOut(`${dir}/bonfire/index.html`, burnList ? bonfirePage({ bl: burnList, meta }) : bonfirePendingPage({ meta }));
  if (burnList) await writeOut(`${dir}/data/burn-tokens.json`, { generatedAt: meta.generatedAt, ...burnList });
  // Written even before the first loan scan finishes (empty), so the Data page's link never leads to a missing file.
  // The as-of time stays empty until a loan scan has actually filled the file in.
  const fk = folks ?? { at: null, owners: {} };
  await writeOut(`${dir}/data/folks-loans.json`, { generatedAt: meta.generatedAt, asOf: Object.keys(fk.owners).length ? fk.at || null : null, note: 'Every Folks Finance loan holding anything, by the account that owns it: [loan app, [[asset ID, collateral in the asset\'s base units]], [[asset ID, borrowed in base units]]]. Collateral and borrows include interest to the read time.', apps: LOAN_APPS, loans: fk.owners });
  if (portfolio) await writeOut(`${dir}/data/portfolio.json`, { generatedAt: meta.generatedAt, ...portfolio });
  if (cross) await writeOut(`${dir}/data/cross-checks.json`, { generatedAt: meta.generatedAt, ...cross });
  if (quantum) await writeOut(`${dir}/data/quantum.json`, { generatedAt: meta.generatedAt, ...quantum });
  await writeOut(`${dir}/lending/index.html`, lending ? lendingPage({ g: lending, tokens, meta }) : lendingPendingPage({ meta }));
  if (lending) await writeOut(`${dir}/data/lending.json`, { generatedAt: meta.generatedAt, ...lending });
  await writeOut(`${dir}/liquidations/index.html`, liquidations ? liquidationsPage({ q: liquidations, tokens, apps, meta }) : liquidationsPendingPage({ meta }));
  if (liquidations) {
    await writeOut(`${dir}/data/liquidations.json`, { generatedAt: meta.generatedAt, windows: liquidations.windows, daily: liquidations.daily, rows: liquidations.rows, closestToLiquidation: liquidations.positions });
    if (liquidations.positions) await writeOut(`${dir}/data/loans-at-risk.csv`, toCSV(liquidations.positions.rows.map((x) => ({ ...x, borrowedAssets: x.borList.map((a) => a.unit || a.id).join(' '), collateralAssets: x.colList.map((a) => a.unit || a.id).join(' ') })), ['lender', 'owner', 'escrow', 'health', 'borrowed', 'collateral', 'borrowedAssets', 'collateralAssets', 'stable']));
    await writeOut(`${dir}/data/liquidations.csv`, toCSV(liquidations.rows.map((x) => ({ ...x, time: new Date(x.time * 1000).toISOString() })), ['time', 'round', 'lender', 'escrow', 'liquidator', 'assetName', 'repaid', 'usd', 'collateralName', 'seized', 'fee', 'tx']));
  }
  for (const a of accounts) {
    await writeOut(`${dir}/account/${a.address}/index.html`, accountPage({ a, apps, meta }));
    const { proposer, ...known } = a;
    let record = known;
    if (proposer) {
      const { daily, ...rest } = proposer;
      const days = { day: daily.map((d) => d.day), blocks: daily.map((d) => d.blocks), payout: daily.map((d) => d.payout), suspensions: daily.map((d) => d.suspensions), lastDayPartial: Boolean(daily.at(-1)?.partial) };
      record = { ...rest, daily: days, ...known };
    }
    await writeOut(`${dir}/data/account/${a.address}.json`, { generatedAt: meta.generatedAt, ...record });
  }
  if (tokens) {
    for (const w of WINDOWS) await writeOut(`${dir}/${tokenPath(w)}`, tokensPage({ tokens, w, meta }));
    for (const p of tokens.pages) {
      await writeOut(`${dir}/token/${p.id}/index.html`, tokenPage({ p, tokens, meta }));
      // Day by day as parallel lists, oldest first; the last day is partial when it's today.
      const { daily, ...rest } = p;
      const days = { day: daily.map((d) => d.day), transfers: daily.map((d) => d.transfers), wallets: daily.map((d) => d.wallets), lastDayPartial: Boolean(daily.at(-1)?.partial) };
      await writeOut(`${dir}/data/token/${p.id}.json`, { generatedAt: meta.generatedAt, ...rest, daily: days });
    }
  } else {
    await writeOut(`${dir}/tokens/index.html`, tokensPendingPage({ meta }));
  }
  if (apps) {
    for (const w of WINDOWS) await writeOut(`${dir}/${appPath(w)}`, appsPage({ apps, w, meta }));
    for (const p of apps.projectPages) {
      await writeOut(`${dir}/project/${p.slug}/index.html`, projectPage({ p, apps, meta }));
      await writeOut(`${dir}/data/project/${p.slug}.json`, { generatedAt: meta.generatedAt, ...p });
    }
  } else {
    await writeOut(`${dir}/apps/index.html`, appsPendingPage({ meta }));
  }
  await writeOut(`${dir}/methodology/index.html`, methodologyPage({ meta, cross }));
  await writeOut(`${dir}/token/live/index.html`, liveTokenPage({ meta }));
  await writeOut(`${dir}/lookup/index.html`, lookupPage({ meta, online: stake?.summary?.onlineStake, blockTime: sb?.headline?.blockTime }));
  // Everything with a page, for the search box: accounts, tokens (with decimals, for the lookup page),
  // projects, and the apps listed on project pages.
  const appEntries = new Map();
  for (const p of apps?.projectPages ?? []) for (const x of p.apps) if (!appEntries.has(x.id)) appEntries.set(x.id, [x.id, x.name ?? null, p.slug]);
  await writeOut(`${dir}/data/index.html`, dataPage({ meta }));
  await writeOut(`${dir}/data/search.json`, JSON.stringify({
    accounts: accounts.map((a) => {
      const staker = stakerOf(a.address);
      return [a.address, a.name ?? a.label?.label ?? (staker ? `${staker.name} ${staker.note}` : null)];
    }),
    tokens: (tokens?.pages ?? []).map((t) => [t.id, t.name ?? null, t.unit ?? null, t.info?.decimals ?? null]),
    projects: (apps?.projectPages ?? []).map((p) => [p.slug, projectName(apps, p.key)]),
    apps: [...appEntries.values()],
    validators: (reti?.rows ?? []).map((v) => [v.id, v.name]),
  }));
  await writeOut(`${dir}/404.html`, notFoundPage({ meta }));
  await writeOut(`${dir}/data/version.json`, { build: BUILD, generatedAt: meta.generatedAt });

  await writeOut(`${dir}/data/security-budget.json`, { generatedAt: meta.generatedAt, ...sb });
  await writeOut(`${dir}/data/security-budget-monthly.csv`, toCSV(sb.monthly, ['month', 'partial', 'days', 'blocks', 'paidBlocks', 'payout', 'payoutUsd', 'fees', 'feesUsd', 'feeShare', 'txns', 'feePerTxn', 'neededFeePerTxn', 'bonusEnd']));
  await writeOut(`${dir}/data/security-budget-daily.csv`, toCSV(sb.daily, ['date', 'partial', 'firstRound', 'lastRound', 'blocks', 'paidBlocks', 'payout', 'fees', 'price', 'txns', 'bonus', 'suspensions']));
  const { pages: accountPages, ...stakeTable } = stake;
  await writeOut(`${dir}/data/stake.json`, { generatedAt: meta.generatedAt, ...stakeTable });
  await writeOut(`${dir}/data/stake.csv`, toCSV(stake.rows, ['address', 'name', 'stake', 'status', 'eligible', 'blocks7', 'blocks30', 'blocks90', 'expected30', 'ratio30', 'payout30', 'lastProposed', 'hoursSinceProposal', 'suspensions90']));
  if (tokens) {
    const { pages, ...leaderboards } = tokens;
    await writeOut(`${dir}/data/tokens.json`, { generatedAt: meta.generatedAt, ...leaderboards, pages: pages.map((p) => p.id) });
    await writeOut(`${dir}/data/tokens.csv`, tokensCSV(tokens));
  }
  if (apps) {
    const { projectPages, ...leaderboards } = apps;
    await writeOut(`${dir}/data/apps.json`, { generatedAt: meta.generatedAt, ...leaderboards });
    await writeOut(`${dir}/data/apps.csv`, appsCSV(apps));
    await writeOut(`${dir}/data/app-projects.csv`, projectsCSV(apps));
  }
  for (const f of [flows?.algo, flows?.usdc].filter(Boolean)) {
    const { movesOf, totalsOf, pageAccounts, csvRows, windows, ...tables } = f;
    const file = f.unit === 'USDC' ? 'flows-usdc' : 'flows';
    const lean = Object.fromEntries(Object.entries(windows).map(([w, W]) => [w, {
      moves: W.moves, amount: W.amount, big: W.big, accountCount: W.accountCount,
      accounts: W.accounts.slice(0, 500).map((a) => ({ rank: a.rank, address: a.address, name: a.name ?? a.who.name ?? null, group: a.who.group, sent: a.sent, received: a.received, net: a.net, sentCount: a.out, receivedCount: a.in })),
      labelled: W.labelled, pairs: W.pairs,
    }]));
    await writeOut(`${dir}/data/${file}.json`, { generatedAt: meta.generatedAt, ...tables, windows: lean });
    await writeOut(`${dir}/data/${file}.csv`, toCSV(csvRows, ['time', 'round', f.unit.toLowerCase(), 'from', 'from_group', 'from_name', 'to', 'to_group', 'to_name']));
  }
  if (ways) {
    const { named, ...table } = ways;
    await writeOut(`${dir}/data/staking.json`, { generatedAt: meta.generatedAt, ...table });
    await writeOut(`${dir}/data/staking.csv`, toCSV(ways.rows, ['key', 'name', 'provider', 'kind', 'custody', 'minimum', 'exit', 'fee', 'feeRate', 'staked', 'share', 'accounts', 'blocks30', 'expected30', 'payout30', 'gross', 'net']));
  }
  if (reti) {
    await writeOut(`${dir}/data/reti.json`, { generatedAt: meta.generatedAt, ...reti });
    await writeOut(`${dir}/data/reti.csv`, toCSV(reti.rows.map((v) => ({ ...v, pools: v.poolsHolding, gated: v.gate > 0, sunsetOn: v.sunsetOn ? new Date(v.sunsetOn * 1000).toISOString() : null })), ['rank', 'id', 'name', 'staked', 'stakers', 'pools', 'commission', 'blocks30', 'expected30', 'ratio30', 'payout30', 'gross', 'net', 'minEntry', 'maxPerPool', 'epochRounds', 'gated', 'rewardToken', 'sunsetOn', 'owner']));
  }
  if (largest) {
    await writeOut(`${dir}/data/accounts.json`, { generatedAt: meta.generatedAt, ...largest });
    await writeOut(`${dir}/data/accounts.csv`, toCSV(largest.rows.map((r) => ({ ...r, what: whatText(r.what) })), ['rank', 'address', 'name', 'algo', 'share', 'status', 'eligible', 'rekeyed', 'what']));
  }
  await writeOut(`${dir}/data/manifest.json`, JSON.stringify(manifest, null, 2));
}
