// Static HTML for every page, plus the data files. No framework: plain strings, escaped.
import { withStakes, HAY_ID, HAY_STAKING_ADDRESS, ALPHA_STAKING_ADDRESS, ALPHA_ID as ALPHA_TOKEN } from './haystake.mjs';
import { cp, writeFile, readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeOut as writeFileOut, toCSV, SITE } from './lib.mjs';
import { WINDOWS, PAGE_TOP, HOLDER_PAGES_TOP, BURN, DAILY_PAGES } from './tokens.mjs';
import { PAGE_TOP as APP_PAGE_TOP, appAddress } from './apps.mjs';
import { buildAccountPages, labelOf, MIN_CHANGE } from './accounts.mjs';
import { LOAN_APPS } from './positions.mjs';
import { RETI_REGISTRY, RETI_SITE } from './reti.mjs';
import { XALGO_APP, TALGO_APP, USDC as USDC_ID, TARDLY_POOL, TARDLY_APP } from './staking.mjs';
import { FLOW_ASSETS } from './flows.mjs';
import { MIN_WORTH, MIN_DEPTH } from './tokenflows.mjs';
import { piecesLive } from './compare.mjs';

const GA_ID = 'G-06STK04RPZ';
const REPO = 'https://github.com/algotables/algotables.github.io';
const TIP_ADDRESS = 'AT5FZJ3SMNUA5EBVFB65TJ4T4T6KJZUFTXQFRXITQKXFBIGHJLPETATYUM';
// Chain links go to Lora, Algorand's open-source explorer.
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
  "connect-src 'self' https://mainnet-api.4160.nodely.io https://mainnet-idx.4160.nodely.io https://mainnet-api.4160.nodely.dev https://mainnet-idx.4160.nodely.dev https://api.nf.domains https://api.coingecko.com https://data-api.binance.vision wss://data-stream.binance.vision https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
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
  return `<div class="promo-rail"><button type="button" class="promo-arrow prev" aria-label="Show earlier links" hidden>‹</button><div class="promos" aria-label="${esc(PROMOS.label)}">${shown.map((p) => `<a class="promo" href="${esc(p.url)}" rel="noopener${p.sponsored ? ' sponsored' : ''}"><strong>${esc(p.name)}</strong> ${esc(p.text)}</a>`).join('')}</div><button type="button" class="promo-arrow next" aria-label="Show more links" hidden>›</button></div>`;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => v != null && Number.isFinite(v);
// One formatter per precision: making a new one for every number is most of what drawing a big page costs.
const FMT = new Map();
const fmt = (digits) => FMT.get(digits) ?? FMT.set(digits, new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0, signDisplay: 'negative' })).get(digits);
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
// Liquidity pools (Tinyman and Pact), from the collector: { addr: [dex, sideA, sideB, dollars] }, and what each asset is called.
let POOLS = { pools: {}, units: {}, hay: {} };
// Haystack's verification tier and trading warning for each token, id -> { v, s }.
let HAYA = {};
let HAYL = {};
const TIER_LABEL = { trusted: 'Trusted', verified: 'Verified', suspicious: 'Suspicious' };
const hayBadge = (id) => {
  const a = HAYA[id];
  return a?.v ? `<span class="vbadge vbadge-${a.v}" title="Verification from Haystack">${TIER_LABEL[a.v]}</span>` : '';
};
// A token's project links, as its project gave them to Haystack: shown only for plain https links, never for a token Haystack calls suspicious.
const LINK_LABEL = { w: 'Website', x: 'X', t: 'Telegram', d: 'Discord' };
const hayLinkLine = (id) => {
  const L = HAYL[id];
  const parts = L ? Object.keys(LINK_LABEL).filter((k) => L[k]).map((k) => `<a href="${esc(L[k])}" rel="nofollow noopener" target="_blank">${LINK_LABEL[k]}</a>`) : [];
  return parts.length ? ` Project links, as its project gave them to Haystack: ${parts.join(' · ')}.` : '';
};
const WARN_TEXT = { caution: 'Haystack flags recent trading in this token as unusual: be careful.', warning: 'Haystack warns that recent trading in this token looks manipulated.' };
let POOL_LINKED = new Set(); // pools shown on a token page without an Earn row: they get a plain pool page too
let HOLD = {}; // pool address -> its biggest liquidity providers
let GOV = null; // Tinyman's votes, for the pool pages
let HAY_STAKES = null; // address -> HAY staked in Haystack (raw units)
let ALPHA_STAKES = null; // the same for ALPHA on Alpha Arcade
let LP_OF = {}; // liquidity token id -> its pool's account
let BURNED = new Map(); // token id -> its Bonfire row (amount burned incl. burned liquidity tokens, in whole units)
let PORT = {}; // id -> [price in ALGO, pool depth in ALGO, decimals, unit], the same file the account pages value holdings with
let EARN_WAYS = new Map(); // asset id -> its staking and lending rows on Earn
let EARN_POOLS = new Map(); // address (or Lofty pool id) -> the Earn row, for rates and pool pages
let HAS = { earn: false, properties: false, predictions: false }; // pages that exist this run, so the menu never links to one that doesn't
const unitOfAsset = (id) => (Number(id) === 0 ? 'ALGO' : POOLS.units[id] || String(id));
const pairOf = (pool) => `${unitOfAsset(pool[1])}/${unitOfAsset(pool[2])}`;
// Pact keeps many of its pools' tokens together in one account.
const PACT_SHARED = '7FSDP27MVWXOUT55I2GNQIEF6OFDFWFJBD3GIZQ4VJHZHXCLFOG2X3PZGM';
const accountLink = (address, name, root) => {
  if (address === PACT_SHARED) return `<a class="addr name" href="${accountHref(address, root)}">Pact pools</a><span class="addr muted sub">${short(address)} · one account shared by many Pact pools</span>`;
  if (address === ALPHA_STAKING_ADDRESS) return `<a class="addr name" href="${accountHref(address, root)}">Alpha Arcade staking app</a><span class="addr muted sub">${short(address)}</span>`;
  if (address === HAY_STAKING_ADDRESS) return `<a class="addr name" href="${accountHref(address, root)}">Haystack staking app</a><span class="addr muted sub">${short(address)}</span>`;
  const pool = name ? null : POOLS.pools[address];
  if (pool) return `<a class="addr name" href="${accountHref(address, root)}">${esc(pairOf(pool))}</a><span class="addr muted sub">${short(address)} · ${pool[0]} pool</span>`;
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
// Every link to hay.app, alphaarcade.com and lofty.ai carries the site's referral code, once.
const REFERRALS = [
  { host: 'hay\\.app', key: 'ref', code: 'y2VlOScUU4YPHlZAI6FQI' },
  { host: '(?:www\\.)?alphaarcade\\.com', key: 'r', code: 'EBEUT3AJ' },
  { host: '(?:(?:www|amm)\\.)?lofty\\.ai', key: 'grsf', code: 'lfzyz6' }, // Lofty's referral program (GrowSurf) reads grsf on any page
];
const withReferrals = (html) => REFERRALS.reduce((out, { host, key, code }) => out.replace(new RegExp(`href="(https://${host}(?:[/?][^"#]*)?)(#[^"]*)?"`, 'g'),
  (m, url, hash = '') => (new RegExp(`[?&;]${key}=`).test(url) ? m : `href="${url}${url.includes('?') ? '&amp;' : '?'}${key}=${code}${hash}"`)), html);
const cleanLinks = (html) => withReferrals(html).replace(/href="([^"]*?)index\.html(?=[?#"])/g, (m, path) => (/^([a-z]+:|\/\/)/i.test(path) ? m : `href="${path || './'}`));

// Dates and number-hyphen words (2026-12-15, 50-day) stay in one piece when a line wraps on a phone. Only text between tags is touched,
// and never inside an svg, so attributes, links and chart titles are left alone.
const nbText = (html) => html.split(/(<svg[\s\S]*?<\/svg>|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>)/).map((part, i) => i % 2 ? part : part.replace(/>([^<>]+)</g, (m, t) => `>${t.replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d+-(?:day|hour|month|year|week|minute)s?\b|\b[A-Z2-7]{3,6}…[A-Z2-7]{4}\b/g, '<span class="nb">$&</span>').replace(/\b([Hh])over\b/g, (m, c) => `<span class="hv">${m}</span><span class="tp">${c === 'H' ? 'Tap' : 'tap'}</span>`)}<`)).join('');
function page({ title, description, depth, active, body, meta, root, card = active }) {
  const r = root ?? '../'.repeat(depth);
  const NAV = [
    ['quantum/index.html', 'Quantum'],
    ['compare/index.html', 'Compare'],
    ['watchlist/index.html', 'Watchlist'],
    ['validation/index.html', 'Validation'],
    ['stake/index.html', 'Stake'],
    ['tokens/index.html', 'Tokens'],
    ['apps/index.html', 'Apps'],
    ['defi/index.html', 'DeFi'],
    ...(HAS.earn ? [['earn/index.html', 'Earn']] : []),
    ['markets/index.html', 'Markets'],
  ];
  // The quieter pages sit under More.
  const MORE = [
    ...(HAS.properties ? [['properties/index.html', 'Properties']] : []),
    ...(HAS.predictions ? [['predictions/index.html', 'Predictions']] : []),
    ...(HAS.governance ? [['governance/index.html', 'Governance']] : []),
    ['builders/index.html', 'Builders'],
    ['flows/index.html', 'Flows'],
    ['bonfire/index.html', 'Bonfire'],
    ['accounts/index.html', 'Accounts'],
    ['technicals/index.html', 'Technicals'],
  ];
  const link = ([href, label]) => `<a href="${r}${href}"${label === active ? ' aria-current="page"' : ''}>${label}</a>`;
  const links = `${NAV.map(link).join('')}<details class="more"${MORE.some(([, label]) => label === active) ? ' data-current' : ''}><summary>More</summary><div class="more-panel" aria-label="More pages">${MORE.map(link).join('')}</div></details>`;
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
<meta property="og:site_name" content="ALGO Tables">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${cardImage(card)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${r}assets/favicon.svg" type="image/svg+xml">
<script src="${assetUrl(r, 'theme.js')}"></script>
<link rel="stylesheet" href="${assetUrl(r, 'style.css')}">
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
<script src="${assetUrl(r, 'ga.js')}"></script>
<script src="${assetUrl(r, 'app.js')}" defer></script>
</head>
<body${LIVE.price > 0 ? ` data-algo-usd="${LIVE.price}"` : ''}${BUILD ? ` data-build="${BUILD}"` : ''}${meta.generatedAt ? ` data-generated="${esc(meta.generatedAt)}"` : ''} data-root="${r}">
<header class="top"><div class="wrap bar"><a class="brand" href="${r}index.html"${active === 'Home' ? ' aria-current="page"' : ''}><img src="${r}assets/favicon.svg" alt="" width="30" height="30"><span>ALGO Tables</span></a>
<div class="site-search" role="search" data-root="${r}">
<input id="site-search" name="q" type="search" placeholder="Search accounts, tokens, projects" aria-label="Search accounts, tokens, projects and apps, or look up any address or NFD" autocomplete="off" spellcheck="false">
<ul class="results" hidden></ul>
</div>
<div class="cur" role="group" aria-label="Show values in" hidden><button type="button" data-cur="usd" aria-pressed="true">USD</button><button type="button" data-cur="algo" aria-pressed="false">ALGO</button></div>
<div class="nav-rail"><button type="button" class="nav-arrow prev" aria-label="Show earlier pages" hidden>‹</button><nav aria-label="Main">${links}</nav><button type="button" class="nav-arrow next" aria-label="Show more pages" hidden>›</button></div></div></header>${promoBar() ? `<div class="wrap promos-wrap">${promoBar()}</div>` : ''}
<main class="wrap">
${stale}${nbText(body)}
</main>
<footer class="wrap foot">
<div class="foot-top">
<div class="foot-brand"><img src="${r}assets/favicon.svg" alt="" width="36" height="36"><div><strong>ALGO Tables</strong><span>Every number straight from the Algorand chain.</span></div></div>
<nav class="foot-links" aria-label="Footer"><a href="${r}about/index.html">About</a><a href="${r}data/index.html">Data</a><a href="${r}status/index.html">Status</a><a href="${r}methodology/index.html"${active === 'Method' ? ' aria-current="page"' : ''}>Method</a><a href="${REPO}">GitHub</a><a href="https://x.com/algotables">X</a></nav>
</div>
<p class="foot-live"><span class="pulse" aria-hidden="true"></span>Live through round ${n0(meta.round)}${meta.lastTime ? ` · ${utc(meta.lastTime)}` : ''} · refreshed every 15 minutes from Nodely's API</p>
<p class="foot-line">An independent, free, open-source project by a member of the Algorand community, for anyone who wants to see the chain for themselves. Not run by Algorand. Tips welcome at <a href="${r}lookup/?address=AT5FZJ3SMNUA5EBVFB65TJ4T4T6KJZUFTXQFRXITQKXFBIGHJLPETATYUM">algotables.algo</a>.</p>
</footer>
</body>
</html>
`);
}

// A page's opening banner: what it is in one proud line, and the strongest true numbers on it. The h1 stays the page's name.
const pageHero = (kicker, title, tagline, stats = []) => {
  const list = stats.filter((x) => x && x[0] && x[0] !== '—');
  return `<section class="phero"><p class="kicker">${esc(kicker)}</p><h1>${title}</h1>${list.length ? '' : `<p class="tagline">${tagline}</p>`}${list.length ? `<div class="pstats">${list.map(([v, l, n]) => `<div class="ps"><span class="bv">${v}</span><span class="bl">${esc(l)}</span>${n ? `<span class="bn">${esc(n)}</span>` : ''}</div>`).join('')}</div>` : ''}</section>`;
};
// The cards chat apps show under a link: one per main page, drawn from what the home page's cards say (see cards.mjs).
export const CARD_NAMES = ['Quantum', 'Compare', 'Validation', 'Stake', 'Tokens', 'Builders', 'Apps', 'DeFi', 'Earn', 'Properties', 'Predictions', 'Flows', 'Bonfire', 'Accounts', 'Markets', 'Technicals', 'Method', 'Data', 'Compare tokens', 'Governance'];
const SITE_URL = `${SITE}/`;
let CARD_LIST = [];
export const cardList = () => CARD_LIST;
const cardImage = (active) => `${SITE_URL}cards/${CARD_NAMES.includes(active) ? String(active).toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'default'}.png`;
const xcard = (icon, title, href, blurb, stat) =>
  (CARD_LIST.push({ name: title, blurb, stat: String(stat || '').replace(/<span class="only-usd">.*?<\/span>/g, '').replace(/<[^>]+>/g, '') }), `<a class="xcard" href="${href}index.html"><span class="xi" aria-hidden="true">${icon}</span><span class="xa" aria-hidden="true">→</span><span class="xt">${title}</span><span class="xd">${esc(blurb)}</span>${stat ? `<span class="xs">${stat}</span>` : ''}</a>`);
const big = (value, label, note, href) =>
  `<a class="big" href="${href}"><span class="bv">${value}</span><span class="bl">${esc(label)}</span><span class="bn">${esc(note)}</span></a>`;
// A fee in dollars, with enough digits to show how small it is: $0.00011.
const feeUsd = (v) => (ok(v) ? `$${v >= 0.01 ? v.toFixed(3) : v.toFixed(5).replace(/0+$/, '')}` : '—');
// The explaining text of a page, kept out of the way: closed until someone wants it, so the page leads with the numbers.
const howFold = (html, title = 'How this is measured') => `<details class="fold how"><summary>${title}</summary>\n${html}\n</details>`;
// A value the currency switch can show in either unit (see app.js). Its text is already in its own unit; `k` says how
// to write it after a switch: c compact (1.2M), n whole number, p price (4 significant digits), a whatever fits.
const mv = (v, unit, k, text) => `<span class="mv" data-${unit === 'usd' ? 'u' : 'a'}="${v}" data-k="${k}">${text}</span>`;
// One amount that is told differently in each unit (a sum of daily dollar values is not the ALGO sum at today's price), so each unit shows its own.
const pair = (algoHtml, usdHtml) => `<span class="only-algo">${algoHtml}</span><span class="only-usd">${usdHtml}</span>`;
const mvUsd = (v, k = 'n') => (ok(v) ? mv(v, 'usd', k, k === 'c' ? `$${compact(v)}` : `$${n0(v)}`) : '—');
const mvAlgo = (v, k = 'n') => (ok(v) ? mv(v, 'algo', k, `${k === 'p' ? sig4.format(v) : k === 'c' ? compact(v) : n0(v)} ALGO`) : '—');
const tile = (label, value, note = '') =>
  `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${value}</div>${note ? `<div class="note">${note}</div>` : ''}</div>`;

// The name column (the first, or the one after the rank) stays in view while the rest scrolls sideways.
// Phones show only the columns not marked with a button above the table for the rest.
// The star beside a page's own name: the same stars as the tables'.
const pageStar = (key) => `<button type="button" class="star page-star" aria-label="Watchlist" data-w="${esc(key)}"></button>`;

// A table given star (row -> "a:ADDRESS", "t:ID"…) gets a star beside each name and a watchlist button.
// A long one shows its first 100 rows, with a button under it for the rest; sorting, its find box and the
// watchlist still reach every row, so the hidden ones are never out of reach.
const LONG = 150;
export function table(id, columns, rows, { rowKey, sorted, sortable = true, star } = {}) {
  const pin = columns[0]?.label === '#' ? 1 : 0;
  const cls = (c, i, cell) => {
    const list = [c.num ? 'num' : '', i === pin ? 'pin' : '', cell && c.wrap ? 'long' : '', c.only ? `only-${c.only}` : ''].filter(Boolean);
    return list.length ? ` class="${list.join(' ')}"` : '';
  };
  const head = columns
    .map((c, i) => {
      const sorts = sortable && c.label !== ''; // a column of buttons has no title and nothing to sort by
      return `<th scope="col"${cls(c, i, false)}${c.num ? ' data-type="num"' : ''}${sorts ? ` data-key="${esc(c.key)}"` : ''}${sorted?.key === c.key ? ` aria-sort="${sorted.dir}"` : ''}>${sorts ? '<span class="sort">' : ''}${esc(c.label).replace(/\b\d+-(?:day|hour|month|year|week)s?\b/g, '<span class="nb">$&</span>').replace(/\((ALGO|USD)\)/, (m, u) => (c.money ? `(<span class="cu">${u}</span>)` : m))}${sorts ? '</span>' : ''}</th>`;
    })
    .join('');
  const body = rows
    .map((row) => {
      const cells = columns
        .map((c, i) => {
          const value = c.value ? c.value(row) : row[c.key];
          let shown = c.html ? c.html(row) : esc(c.fmt ? c.fmt(value, row) : value ?? '—');
          // A column whose cells are amounts of money in one unit: the currency switch shows them in the chosen one.
          if (c.money && !c.html && ok(value)) shown = `<span class="mv" data-${c.money === 'usd' ? 'u' : 'a'}="${Math.abs(value)}" data-k="${c.k ?? 'n'}" data-bare="1"${c.signed && value !== 0 ? ` data-s="${value > 0 ? '+' : '−'}"` : ''}>${shown}</span>`;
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
  const watch = star ? `<button type="button" class="watch-filter" data-for="${id}" aria-pressed="false">★ Watchlist</button>` : '';
  const long = rows.length > LONG;
  const classes = [sortable ? 'sortable' : '', long ? 'collapsed' : ''].filter(Boolean).join(' ');
  const all = long ? `<button type="button" class="show-all" data-for="${id}" data-n="${n0(rows.length)}" aria-expanded="false">Show all ${n0(rows.length)}</button>` : '';
  return `${watch}<div class="card"><table id="${id}"${classes ? ` class="${classes}"` : ''}><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table></div>${all}`;
}

function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(raw));
  const n = raw / power;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * power;
}

// One series, so no legend: the title names it. Thin columns, rounded data end, square at the baseline.
// Partial periods are lighter, a period without a value leaves a gap, and the newest whole one can be labelled.
// A chart's caption shows its first sentence; the rest (how to read it, what the faded column is) opens on request.
const capHtml = (caption) => {
  const text = String(caption ?? '');
  const at = text.search(/\. (?=\S)/);
  if (text.length < 90 || at < 20) return text;
  return `${text.slice(0, at + 1)}<details class="more"><summary>More</summary>${text.slice(at + 2)}</details>`;
};
// A day-by-day chart with range buttons: a range appears once there are more days of readings than it covers
// (7d after a week, 30d after a month and so on); "All" is always there. With nothing shorter than All, just the chart.
export function dayRanges(rows, draw, group) {
  const figs = [[7, '7d'], [30, '30d'], [60, '60d'], [90, '90d'], [180, '180d'], [365, '1y']]
    .filter(([n]) => rows.length > n)
    .map(([n, label]) => [label, draw(rows.slice(-n))])
    .filter(([, h]) => h);
  const all = draw(rows);
  if (!figs.length || !all) return all;
  figs.push(['All', all]);
  const buttons = figs.map(([label]) => `<button type="button" data-group="${group}" data-r="${label}"${label === 'All' ? ' aria-pressed="true"' : ''}>${label}</button>`).join('');
  return `<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>\n${figs.map(([label, h]) => `<div class="range" data-group="${group}" data-r="${label}"${label === 'All' ? '' : ' hidden'}>${h}</div>`).join('\n')}`;
}

export function barChart({ rows, value, xLabel, tip, aria, caption, fmt = compact }) {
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
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${bars}</svg><figcaption>${capHtml(caption)}</figcaption></figure>`;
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
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}<path class="line" d="${path}"/>${hits}${xs}</svg><figcaption>${capHtml(caption)}</figcaption></figure>`;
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
    fmt: (v) => `$${compact(v)}`,
    caption: "The same payouts in dollars, each day's ALGO paid at that day's price. When the price falls, the same ALGO is worth less as security. Faded columns are partial months.",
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
    caption: 'ALGO paid to validators each month. Faded columns are partial months; hover a column for its fees. The table below has every value.',
  });
}

// Axis labels of a chart in ALGO say so, which is how the currency switch finds them and converts them with the tooltips.
const algoTick = (v) => `${compact(v)} ALGO`;
const dayLabel = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

// A token's transfers with range buttons: days for up to a year, months for All. Each range is drawn when the site is built.
function dailyChart(daily, monthly) {
  const days = daily.filter((r) => ok(r.transfers)).length;
  if (days < 2) return '';
  const ranges = [['7', '7 days', 7], ['30', '30 days', 30], ['60', '60 days', 60], ['90', '90 days', 90], ['180', '180 days', 180], ['365', '1 year', 365], ['all', 'All', null]];
  const monthName = (r) => `${MONTHS[Number(r.month.slice(5)) - 1]} ${r.month.slice(0, 4)}`;
  const yearLabel = (r) => (r.month.endsWith('-01') && (monthly.length <= 48 || r.month.slice(5) === '01') ? r.month.slice(0, 4) : '');
  const dayTick = (n) => (r, i) => (n <= 7 ? dayLabel(r.day) : n <= 31 ? (i % 7 === 0 ? dayLabel(r.day) : '') : r.day.endsWith('-01') || (n <= 60 && r.day.endsWith('-15')) ? dayLabel(r.day) : '');
  // Active wallets under the transfers, for the same range.
  const wallets = (opts) => `\n<h3>Active wallets</h3>\n${barChart(opts)}`;
  const draw = ([key, , n]) => {
    if (n == null) {
      if ((monthly ?? []).length < 2) return '';
      const last = monthly.at(-1).month;
      return barChart({
        rows: monthly,
        value: (r) => r.n,
        xLabel: yearLabel,
        tip: (r) => `${monthName(r)}${r.month === last ? ' so far' : ''}: ${n0(r.n)} transfers`,
        aria: 'Transfers each month',
        caption: 'Transfers each month since the first one collected. A month with days not collected yet adds up only the days collected so far. Hover a column for its number.',
      }) + wallets({
        rows: monthly,
        value: (r) => r.w,
        xLabel: yearLabel,
        tip: (r) => `${monthName(r)}${r.month === last ? ' so far' : ''}: ${ok(r.w) ? `${r.w < 10 ? n1(r.w) : n0(r.w)} active wallets on an average day` : 'not collected yet'}`,
        aria: 'Average daily active wallets each month',
        caption: 'Average daily active wallets in each month: addresses that sent or received the token in a day, averaged over the days collected.',
      });
    }
    const rows = daily.slice(-(n + (daily.at(-1)?.partial ? 1 : 0)));
    if (rows.filter((r) => ok(r.transfers)).length < 2) return '';
    return barChart({
      rows,
      value: (r) => r.transfers,
      xLabel: dayTick(n),
      tip: (r) => (ok(r.transfers) ? `${dayLabel(r.day)}${r.partial ? ' so far' : ''}: ${n0(r.transfers)} transfers` : `${dayLabel(r.day)}: not collected yet`),
      aria: `Transfers each day, last ${n} days`,
      caption: `Transfers each UTC day for the last ${n} days. The faded column is today so far; hover a column for its number. Days not collected yet are blank.`,
    }) + wallets({
      rows,
      value: (r) => r.wallets,
      xLabel: dayTick(n),
      tip: (r) => (ok(r.wallets) ? `${dayLabel(r.day)}${r.partial ? ' so far' : ''}: ${n0(r.wallets)} active wallets` : `${dayLabel(r.day)}: not collected yet`),
      aria: `Active wallets each day, last ${n} days`,
      caption: 'Addresses that sent or received the token each UTC day. The faded column is today so far.',
    });
  };
  const figs = ranges.map((x) => [x, draw(x)]).filter(([, h]) => h);
  const def = figs.some(([x]) => x[0] === '90') ? '90' : figs.at(-1)[0][0];
  const buttons = figs.map(([[key, label]]) => `<button type="button" data-group="tok" data-r="${key}"${key === def ? ' aria-pressed="true"' : ''}>${label}</button>`).join('');
  return `<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>\n${figs.map(([[key], h]) => `<div class="range" data-group="tok" data-r="${key}"${key === def ? '' : ' hidden'}>${h}</div>`).join('\n')}`;
}


function coverageNote(meta) {
  if (meta.historyDone) return '';
  return `<p class="chip">History is still filling in: data starts ${esc(meta.oldestDay)}, ${pct(meta.historyProgress, 0)} of the way back to January 2025</p>`;
}

function homePage({ governance, lofty, predictions, yields, builders, compare, defi, sb, stake, tokens, apps, largest, reti, ways, flows, lending, markets, technicals, health, quantum, burnList, meta }) {
  const h = sb.headline;
  const s = stake.summary;
  // Each kind of large move over a window: how many, and how much moved.
  const moved = (f, w, label) => tile(`${label}, last ${w === '24h' ? '24 hours' : '30 days'}`, n0(f.windows[w].moves), `${compact(f.windows[w].amount)} ${f.unit}`);
  const usdc = lending?.stables?.coins?.find((c) => c.unit === 'USDC' && c.supply > 0) ?? null;
  const cAlgo = compare?.chains?.find((c) => c.id === 'algorand');
  const compareLive = compare ? piecesLive(compare.postQuantum)[0] : null;
  const compareWin = compareLive ? 'Post-quantum accounts live today' : '';
  const t24 = tokens?.windows?.['24h'];
  const a24 = apps?.windows?.['24h'];
  const fees30Usd = ok(h.txns30) && ok(h.feePerTxn) && ok(h.priceUsd) ? h.txns30 * h.feePerTxn * h.priceUsd : null;
  const todayBand = `<h2 class="explore-head">Algorand today</h2>
<div class="bigstats">
${ok(h.blockTime) ? big(n0(Math.round(86400 / h.blockTime)), 'Blocks a day', `one every ${n1(h.blockTime)} seconds, each final`, 'validation/index.html') : ''}
${a24?.apps ? big(n0(a24.apps), 'Apps in use', `${n0(a24.projects)} projects, ${compact(a24.total)} app calls`, 'apps/index.html') : ''}
${t24?.tokens ? big(n0(t24.tokens), 'Tokens on the move', `${compact(t24.total)} transfers`, 'tokens/index.html') : ''}
${quantum?.adoptionStats?.newLast7 ? big(n0(quantum.adoptionStats.newLast7), 'New post-quantum accounts this week', 'adopting Falcon', 'quantum/index.html') : ''}
${flows ? big(`${compact(flows.algo.windows['24h'].amount)} ALGO`, 'In large payments', `${n0(flows.algo.windows['24h'].moves)} payments of 100,000 or more`, 'flows/index.html') : ''}
${fees30Usd != null ? big(usd(fees30Usd), `Total fees for ${compact(h.txns30)} transactions`, `last ${h.windowDays} days`, 'validation/index.html') : ''}
</div>
`;
  const body = `
<section class="hero">
<p class="kicker">LIVE FROM THE CHAIN · ROUND ${n0(meta.round)}</p>
<h1>Final in one block. Fractions of a cent. Post-quantum accounts, live today.</h1>
<p class="lede">${ok(h.blockTime) ? `Algorand settles a block every ${n1(h.blockTime)} seconds, ` : 'Algorand settles every block for good, '}charges ${ok(h.feePerTxn) && ok(h.priceUsd) ? `about ${feeUsd(h.feePerTxn * h.priceUsd)} a transaction` : 'next to nothing a transaction'}, and already signs with post-quantum Falcon on mainnet. Every number here is counted straight from the chain.</p>
<div class="cta"><a class="btn primary" href="quantum/index.html">See post-quantum Algorand live <span aria-hidden="true">→</span></a><a class="btn" href="validation/index.html">What validators earn</a></div>
<div class="bigstats">
${ok(h.blockTime) ? big(`${n1(h.blockTime)} s`, 'A new block, again and again', 'final the moment it lands', 'validation/index.html') : ''}
${ok(h.feePerTxn) && ok(h.priceUsd) ? big(feeUsd(h.feePerTxn * h.priceUsd), 'To send a transaction', `${n4(h.feePerTxn)} ALGO on average, last ${h.windowDays} days`, 'validation/index.html') : ''}
${ok(h.txns30) ? big(compact(h.txns30), 'Transactions, last 30 days', 'all settled on one chain', 'validation/index.html') : ''}
${ok(s.onlineStake) ? big(`${compact(s.onlineStake)} ALGO`, 'Online and securing the chain', `${n0(s.proposers30)} accounts proposed blocks in ${s.windowDays.d30} days`, 'stake/index.html') : ''}
${quantum ? big(n0(quantum.windows['24h'].transactions), 'Post-quantum transactions, last 24 hours', `${n0(quantum.windows['24h'].accounts)} accounts signing with Falcon`, 'quantum/index.html') : ''}
${usdc ? big(usd(usdc.supply), 'USDC on Algorand', 'Send it to and from Kraken and Coinbase', 'earn/index.html') : ''}
</div>
</section>
<h2 class="explore-head">Explore Algorand</h2>
<div class="explore">
${xcard('⚛️', 'Quantum', 'quantum/', 'Post-quantum Falcon signing, live on mainnet.', quantum ? `${n0(quantum.windows['24h'].transactions)} Falcon transactions today` : '')}
${xcard('⚖️', 'Compare', 'compare/', 'Post-quantum readiness, fees and speed next to Bitcoin, Ethereum and Solana.', compareWin)}
${xcard('🛡️', 'Validation', 'validation/', 'What validators earn for securing every block.', ok(h.payout30) ? pair(`${compact(h.payout30)} ALGO paid in ${h.windowDays} days`, ok(h.payoutUsd30) ? `${usd(h.payoutUsd30)} paid in ${h.windowDays} days` : `${compact(h.payout30)} ALGO paid in ${h.windowDays} days`) : '')}
${xcard('⚡', 'Stake', 'stake/', 'Everyone proposing blocks, and every way to stake.', ok(s.onlineStake) ? `${compact(s.onlineStake)} ALGO online` : '')}
${xcard('🪙', 'Tokens', 'tokens/', 'The most active tokens, from the last hour to all time.', t24?.tokens ? `${n0(t24.tokens)} tokens on the move today` : '')}
${xcard('🛠️', 'Builders', 'builders/', 'What is being built on Algorand, in the open.', builders ? `${n0(builders.updated30)} projects updated this month` : '')}
${xcard('🧩', 'Apps', 'apps/', 'What people are building and using on Algorand.', a24?.apps ? `${n0(a24.apps)} apps in use today` : '')}
${xcard('💎', 'DeFi', 'defi/', 'Value locked and the protocols behind it.', defi?.tvl ? `${usd(defi.tvl)} locked` : '')}
${yields ? xcard('🌱', 'Earn', 'earn/', 'Staking, lending and pools, every rate measured.', `${n0(yields.ways)} ways to earn`) : ''}
${lofty ? xcard('🏠', 'Properties', 'properties/', 'Rental homes owned as Algorand tokens.', `${n0(lofty.properties)} properties, ${usd(lofty.monthlyRent)} rent a month`) : ''}
${predictions ? xcard('🔮', 'Predictions', 'predictions/', 'Open markets on what happens next.', `${n0((predictions.count || 0) + (predictions.hay?.count || 0))} open markets on ${predictions.hay && predictions.count ? 'Haystack and Alpha Arcade' : predictions.hay ? 'Haystack' : 'Alpha Arcade'}`) : ''}
${governance?.farm.length ? xcard('🗳️', 'Governance', 'governance/', 'How Tinyman holders are voting, pool by pool.', `Cycle ${governance.farm[0].cycle}: ${n0(governance.farm[0].voters)} voters`) : ''}
${xcard('🌊', 'Flows', 'flows/', 'Large ALGO, USDC and token transfers, with names on them.', flows ? `${n0(flows.algo.windows['24h'].moves)} large payments today` : '')}
${xcard('🔥', 'Bonfire', 'bonfire/', 'Burned for good at the ARC-54 address.', burnList ? `${n0(burnList.valueAlgo)} ALGO burned` : '')}
${xcard('🐋', 'Accounts', 'accounts/', 'The biggest ALGO balances, and how much is online.', largest?.summary?.accounts ? `${n0(largest.summary.accounts)} accounts hold over ${compact(largest.min)} ALGO` : '')}
${xcard('📈', 'Markets', 'markets/', "ALGO's price against the biggest coins.", markets?.rows?.length ? `${n0(markets.rows.length)} coins, live prices` : '')}
${xcard('🔬', 'Technicals', 'technicals/', 'Ranges, RSI and moving averages, plainly read.', technicals?.rows?.length ? `${n0(technicals.rows.length)} coins charted` : '')}
${xcard('🧭', 'Method', 'methodology/', 'How every number is made, and where it comes from.', '')}
${xcard('⬇️', 'Data', 'data/', 'Every table, free as JSON or CSV.', `${n0(DATA_FILES.reduce((n, f) => n + f.files.length, 0))} free data files`)}
</div>
${todayBand}
<section class="finale">
<p class="kicker">BUILT DIFFERENT</p>
<h2>One chain. Final every block. Open to everyone.</h2>
<p class="lede">Every number on this site is read straight from the Algorand chain, refreshed every 15 minutes, and free to download. Pick a door above and look for yourself.</p>
<div class="cta"><a class="btn primary" href="quantum/index.html">Start with Quantum <span aria-hidden="true">→</span></a><a class="btn" href="data/index.html">Download the data</a></div>
</section>`;
  return page({ title: 'ALGO Tables: independent Algorand data', description: 'Independent tables built from the Algorand chain: who pays validators, how stake performs, and more.', depth: 0, active: 'Home', body, meta });
}

// Every file under /data, by the page it comes from. The tests check this list against what a build writes.
export const DATA_FILES = [
  { page: 'Governance', href: 'governance/', what: "Tinyman's farm reward votes and yes/no proposals, read from the chain, with each account's ballot.", files: ['governance.json'] },
  { page: 'Properties', href: 'properties/', what: "Lofty's tokenised rental properties: total investment, monthly rent, projected yield and pool size.", files: ['properties.json'] },
  { page: 'Predictions', href: 'predictions/', what: 'Open Haystack and Alpha Arcade markets.', files: ['predictions.json'] },
  { page: 'Earn', href: 'earn/', what: 'Measured ways to earn that Haystack can do: Folks Finance lending and Pact pools, with the yearly rate and what is in each.', files: ['earn.json', 'pool-holders.json'] },
  { page: 'Validation', href: 'validation/', what: "What validators are paid, month by month and day by day, with fees, the bonus and, from the past year, each day's ALGO price.", files: ['validation.json', 'validation-monthly.csv', 'validation-daily.csv'] },
  { page: 'Stake', href: 'stake/', what: 'Every account that proposed a block in the last 90 days: stake, blocks, expected blocks and pay.', files: ['stake.json', 'stake.csv'] },
  { page: 'Staking ways', href: 'stake/ways/', what: 'The ways to stake ALGO (a node, a Réti pool, liquid staking and others) with their fees, size and yearly rates.', files: ['staking.json', 'staking.csv'] },
  { page: 'Réti validators', href: 'stake/reti/', what: "Réti Pooling's validators: pools, staked ALGO, commission and limits.", files: ['reti.json', 'reti.csv'] },
  { page: 'Tokens', href: 'tokens/', what: 'Token transfers, wallets and ranks for every window, from the last hour to all time.', files: ['tokens.json', 'tokens.csv'] },
  { page: 'Tokens', href: 'tokens/', what: 'Which tokens carry a trusted, verified or suspicious badge from Haystack, and any trading warning.', files: ['token-verification.json', 'token-links.json'] },
  { page: 'Apps', href: 'apps/', what: 'App calls, wallets and ranks for apps and the projects they belong to, for every window.', files: ['apps.json', 'apps.csv', 'app-projects.csv'] },
  { page: 'Accounts', href: 'accounts/', what: 'Every account holding over 1 million ALGO: balance, share, status, and what it is.', files: ['accounts.json', 'accounts.csv'] },
  { page: 'Builders', href: 'builders/', what: 'Projects tagged algorand on GitHub: how many were updated this month and the busiest ones, from GitHub.', files: ['builders.json'] },
  { page: 'Compare', href: 'compare/', what: 'Post-quantum readiness, cost and time to send on Algorand, Bitcoin, Ethereum and Solana, and what banks and transfer apps charge to send $500 abroad.', files: ['compare.json'] },
  { page: 'DeFi', href: 'defi/', what: "Value locked in Algorand DeFi, counted from the protocols' own contracts and APIs, and the USDC in circulation.", files: ['defi.json'] },
  { page: 'Flows: ALGO', href: 'flows/', what: 'Payments of 100,000 ALGO or more, with who sent and received them, and the totals for each window.', files: ['flows.json', 'flows.csv'] },
  { page: 'Flows: USDC', href: 'flows/usdc/', what: 'Transfers of 100,000 USDC or more, the same way.', files: ['flows-usdc.json', 'flows-usdc.csv'] },
  { page: 'Flows: other tokens', href: 'flows/other/', what: 'Transfers of other tokens worth 50,000 ALGO or more, for tokens with real money in their pools.', files: ['flows-other.json'] },
  { page: 'Data status', href: 'status/', what: 'Whether each part of the collector is working, when it last did, how much of Nodely\'s daily quota is used, and how much history is still filling.', files: ['health.json'] },
  { page: 'Technicals', href: 'technicals/', what: "ALGO's high and low over each window from the last hour to all time, RSI and moving averages, and the same for the other coins.", files: ['technicals.json', 'technicals-charts.json'] },
  { page: 'Markets', href: 'markets/', what: "ALGO's price change against the largest coins over 24h to 5y, in dollars and against BTC.", files: ['markets.json'] },
  { page: 'Earn (Folks lending)', href: 'earn/', what: "Folks Finance's pools (deposits, borrows, utilisation, rates), the daily snapshots and USDC supply.", files: ['lending.json'] },
  { page: 'Bonfire', href: 'bonfire/', what: 'Every token the Bonfire burn address holds, with the share of its supply burned, price and value of each, and a daily total.', files: ['burn-tokens.json'] },
  { page: 'Account pages: Folks Finance loans', href: 'accounts/', what: "What each account has deposited as collateral and borrowed in Folks Finance loans, read from the loan apps' own records.", files: ['folks-loans.json'] },
  { page: 'Portfolio values', href: 'accounts/', what: 'Prices, pool depth and liquidity-token shares the account pages use to value any address\'s holdings, and which pool page each liquidity token belongs to.', files: ['portfolio.json', 'pool-lps.json'] },
  { page: 'Method', href: 'methodology/', what: "Totals from this site beside DefiLlama's for stablecoins, Réti, xALGO and Folks Finance lending.", files: ['cross-checks.json'] },
  { page: 'Quantum', href: 'quantum/', what: 'Transactions and accounts signing with Falcon, a post-quantum scheme: daily counts and the busiest accounts.', files: ['quantum.json'] },
  { page: 'The site itself', href: 'methodology/', what: "The search index, the build's version, and the data status: whether the last run passed its checks and any problems it listed.", files: ['search.json', 'version.json', 'manifest.json'] },
];
function dataPage({ meta }) {
  const r = '../';
  const link = (f) => `<a href="${r}data/${f}">${esc(f)}</a>`;
  const body = `
<h1>Data</h1>
<p class="lede">Every table, as JSON or CSV. Free, no key, rebuilt about every 15 minutes. Last rebuilt ${utc(meta.now)}.</p>
${table('data-files', [
    { key: 'page', label: 'Page', html: (x) => `<a href="${r}${x.href}">${esc(x.page)}</a>`, sort: (x) => x.page },
    { key: 'what', label: "What's in it", wrap: true },
    { key: 'files', label: 'Files', html: (x) => x.files.map(link).join('<br>'), sort: (x) => x.files[0] },
  ], DATA_FILES, { sorted: { key: 'page', dir: 'ascending' }, sortable: false })}
${howFold(`<p>Every file keeps the same address from one rebuild to the next, so it can be fetched straight from a page or a script: <code>${SITE}/data/&lt;file&gt;</code>. Any site may fetch them from the browser. Each table's page says how its numbers are made.</p>`, 'Using the files')}
<h2>One file each</h2>
<p>Each account, token and project page has its own file: <code>data/account/ADDRESS.json</code> for an account, <code>data/token/ID.json</code> for a token (with its daily transfers) and <code>data/project/SLUG.json</code> for an app project. The link is at the foot of the page. A file's <code>generatedAt</code> says when it was built.</p>
<p class="downloads">Prices come from <a href="https://www.coingecko.com/">CoinGecko</a>; chain data from Nodely's public API. How each number is made is on <a href="${r}methodology/index.html">Method</a>.</p>`;
  return page({ title: 'Data · ALGO Tables', description: 'Every ALGO Tables download: JSON and CSV for each table, free and rebuilt every 15 minutes.', depth: 1, body, meta });
}

// A plain-text index for AI assistants and scripts (the llms.txt convention): what the site is, its pages and every data file.
export function llmsText() {
  const lines = [
    '# ALGO Tables',
    '',
    `> Free, independent tables of Algorand on-chain data, rebuilt every 15 minutes from the chain and public price feeds. Every table is also a JSON or CSV file with a stable address. Not run by Algorand. ${SITE_URL}`,
    '',
    '## Pages and their data',
    '',
    ...DATA_FILES.map((f) => `- [${f.page}](${SITE_URL}${f.href}): ${f.what}${f.files.length ? ` Files: ${f.files.map((x) => `${SITE_URL}data/${x}`).join(', ')}` : ''}`),
    '',
    '## More',
    '',
    `- [Data](${SITE_URL}data/): every download, with notes.`,
    `- [Method](${SITE_URL}methodology/): how each number is made.`,
    `- [Status](${SITE_URL}status/): whether each part of the collector is working.`,
    `- [About](${SITE_URL}about/): what this is and where numbers come from.`,
    `- [Search index](${SITE_URL}data/search.json): accounts, tokens, projects and apps that have a page.`,
    '',
  ];
  return lines.join('\n');
}

// A short page for a new visitor: what this is and where the numbers come from.
function aboutPage({ meta }) {
  const body = `
${pageHero('ABOUT · THE ALGORAND CHAIN, IN TABLES', 'About', 'Free tables of what is happening on Algorand, read from the chain and rebuilt every 15 minutes. Independent, not run by Algorand.', [])}
<div class="tiles">
${tile('Every 15 minutes', 'Rebuilt', `last ${utc(meta.now)}`)}
${tile('Free', 'No key, no sign-up', 'every table is a download too')}
${tile('Open', 'Source on GitHub', 'anyone can check the code')}
</div>
<h2>Where the numbers come from</h2>
<ul class="plain">
<li><strong>Chain data:</strong> blocks, balances, tokens and apps, read from Nodely's public Algorand API.</li>
<li><strong>Prices:</strong> ALGO and the other coins from Binance and CoinGecko; token and pool prices from Pact and Tinyman.</li>
<li><strong>Staking, lending and earning:</strong> each protocol's own contracts, and Haystack for the buttons that open a deposit.</li>
<li><strong>Everything else</strong> says where it is from on its own page, in the fold at the bottom.</li>
</ul>
<p class="downloads"><a href="${'../'}methodology/index.html">Method</a> · <a href="${'../'}data/index.html">Data</a> · <a href="${'../'}status/index.html">Status</a> · <a href="${REPO}">GitHub</a> · <a href="https://x.com/algotables">X</a></p>`;
  return page({ title: 'About · ALGO Tables', description: 'What ALGO Tables is and where its numbers come from.', depth: 1, body, meta });
}

// Two tokens side by side. The page is a shell; the visitor's browser picks the tokens (from the search index) and reads
// each one's own data file, the price file and the verification file. The choice lives in the address (?a=ID&b=ID).
function tokenComparePage({ meta }) {
  const body = `
<p class="crumbs"><a href="../index.html">All tokens</a></p>
<h1>Compare tokens</h1>
<p class="lede">Pick two tokens to put them side by side.</p>
<div id="tcompare" data-root="../../"><p class="muted">Loading…</p></div>`;
  return page({ title: 'Compare tokens · ALGO Tables', description: 'Two Algorand tokens side by side: price, activity, wallets, supply and burn.', depth: 2, active: 'Tokens', card: 'Compare tokens', body, meta });
}

// Everything the visitor has starred, in one place. Built in their browser from the stars kept there.
function watchlistPage({ meta }) {
  const body = `
<h1>Watchlist</h1>
<p class="lede">What you've starred, kept in this browser only.</p>
<div class="watch-add"><input id="watch-add" class="search" type="search" placeholder="Find something to add" aria-label="Add to your watchlist: find a coin, token, account or project" autocomplete="off"><ul class="results" id="watch-add-results" hidden></ul></div>
<div id="watch-share"></div>
<div id="watchlist-out" data-root="../"><p class="muted">Loading…</p></div>`;
  return page({ title: 'Watchlist · ALGO Tables', description: 'Everything you have starred on ALGO Tables, in one list.', depth: 1, active: 'Watchlist', body, meta });
}

function securityPage({ sb, meta }) {
  const h = sb.headline;
  const monthlyColumns = [
    { key: 'month', label: 'Month', fmt: (v, r) => `${monthLabel(v)}${r.partial ? ' (partial)' : ''}`, sort: (r) => r.month },
    { key: 'blocks', label: 'Blocks', num: true, fmt: n0 },
    { key: 'paidShare', label: 'Blocks that paid', num: true, fmt: (v) => pct(v) },
    { key: 'payout', label: 'Paid to validators (ALGO)', num: true, fmt: n0, money: 'algo', only: 'algo' },
    { key: 'payoutUsd', label: 'Paid to validators (USD)', num: true, fmt: (v) => (ok(v) ? `$${n0(v)}` : '—'), money: 'usd', only: 'usd' },
    { key: 'fees', label: 'Fees (ALGO)', num: true, fmt: n0, money: 'algo', only: 'algo' },
    { key: 'feesUsd', label: 'Fees (USD)', num: true, fmt: (v) => (ok(v) ? `$${n0(v)}` : '—'), money: 'usd', only: 'usd' },
    { key: 'txns', label: 'Transactions', num: true, fmt: n0 },
    { key: 'feePerTxn', label: 'Fee per txn (ALGO)', num: true, fmt: n4, money: 'algo', k: 'x' },
    { key: 'bonusEnd', label: 'Bonus at month end', num: true, fmt: n2 },
  ];
  const topups = sb.topups.length
    ? table('topups', [
        { key: 'date', label: 'Date' },
        { key: 'algo', label: 'Inferred top-up (ALGO)', num: true, fmt: n0, money: 'algo' },
        { key: 'round', label: 'Seen by round', num: true, fmt: n0, html: (r) => `<a href="${lora.block(r.round)}">${n0(r.round)}</a>` },
      ], [...sb.topups].reverse())
    : `<p class="muted">None seen since tracking began${meta.firstSample ? ` on ${esc(meta.firstSample)}` : ''}.</p>`;
  const holdings = table('holdings', [
    { key: 'date', label: 'Quarter end' },
    { key: 'algo', label: 'Algorand (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'change', label: 'Change from previous (ALGO)', num: true, fmt: (v) => (ok(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + n0(Math.abs(v)) : '—'), money: 'algo', signed: true },
    { key: 'usdInvestments', label: 'Investments (USD)', num: true, fmt: (v) => (ok(v) ? usd(v) : '—'), money: 'usd', k: 'c' },
    { key: 'source', label: 'Source', html: (r) => `<a href="${esc(r.source)}">report</a>${r.note ? ` <span class="muted">${esc(r.note)}</span>` : ''}`, wrap: true },
  ], [...sb.holdings].reverse(), { sorted: { key: 'date', dir: 'descending' } });
  // Newest first: by the day a period ends, then the later start (the shorter period) first.
  const byEnd = (r) => `${r.to}|${r.from}`;
  const checks = table('checks', [
    { key: 'label', label: 'Period', sort: byEnd, wrap: true },
    { key: 'algo', label: 'Published (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'ours', label: 'ALGO Tables (ALGO)', num: true, fmt: (v) => (ok(v) ? n0(v) : 'not covered yet'), money: 'algo' },
    { key: 'diff', label: 'Difference', num: true, fmt: (v) => (ok(v) ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(2)}%` : '—') },
    { key: 'source', label: 'Published by', html: (r) => `<a href="${esc(r.source)}">${esc(r.by)}</a>`, wrap: true },
  ], [...sb.checks].sort((a, b) => byEnd(b).localeCompare(byEnd(a))), { sorted: { key: 'label', dir: 'descending' } });
  const body = `
${pageHero('VALIDATION · SECURING EVERY BLOCK', 'Validation', 'Every single block pays the validator who proposed it, round the clock, with nobody switching it on.', [ok(h.payout30) ? [ok(h.payoutUsd30) ? pair(`${compact(h.payout30)} ALGO`, usd(h.payoutUsd30)) : `${compact(h.payout30)} ALGO`, 'Paid to validators', `last ${h.windowDays} days`] : null, ok(h.txns30) ? [compact(h.txns30), 'Transactions secured', `last ${h.windowDays} days`] : null, ok(h.blockTime) ? [`${n1(h.blockTime)} s`, 'A new block every', 'on average'] : null])}
${coverageNote(meta)}
<div class="tiles">
${tile('Bonus per block', ok(h.bonusNow) ? mv(h.bonusNow, 'algo', 'a', `${n2(h.bonusNow)} ALGO`) : '—', ok(h.bonusAtEnd) ? `On its set schedule, about ${mv(h.bonusAtEnd, 'algo', 'a', `${n2(h.bonusAtEnd)} ALGO`)} by the end of January 2028 (${n0(h.daysToEnd)} days)` : '')}
</div>
<div class="only-algo">${monthlyChart(sb.monthly)}</div>
<div class="only-usd">${monthlyUsdChart(sb.monthly)}</div>
<h2>Month by month</h2>
${table('monthly', monthlyColumns, [...sb.monthly].reverse(), { sorted: { key: 'month', dir: 'descending' } })}
${howFold(`<p>Every block pays the validator who proposed it. Here is the total, month by month.</p>
${ok(h.payout30) && h.windowDays ? `<p>In the last ${h.windowDays} days Algorand paid its validators ${compact(h.payout30)} ALGO${ok(h.payoutUsd30) ? `, ${usd(h.payoutUsd30)} at each day's price,` : ''} for securing the chain.</p>` : ''}`)}
<p class="downloads">Download: <a href="../data/validation-monthly.csv">monthly CSV</a> · <a href="../data/validation-daily.csv">daily CSV</a> · <a href="../data/validation.json">JSON</a></p>
<h2>Top-ups into the FeeSink</h2>
<p>A top-up is FeeSink balance growth that fees and payouts don't explain, measured between two updates. Amounts under 100,000 ALGO are ignored.</p>
${topups}
<h2>Algorand holdings</h2>
<p>As reported in Algorand's quarterly transparency reports (their figures are in thousands). Quarters without a published figure are left out.</p>
${holdings}
<h2>Checks against published figures</h2>
<p>Validator payouts summed from block headers, next to the totals Algorand and Blockworks published for the same periods.</p>
${checks}`;
  return page({ title: 'Validation · ALGO Tables', description: "Millions of ALGO a month go to the people who secure Algorand: what validators earn, block by block.", depth: 1, active: 'Validation', body, meta });
}

function stakePage({ stake, reti, meta }) {
  const s = stake.summary;
  // Nodes quiet for longer than a working one with their stake would be 999 times in 1,000, as on their pages.
  const quiet = new Set(stake.pages.filter((p) => p.quiet?.chance < 0.001).map((p) => p.address));
  const sinceFmt = (v) => (ok(v) ? (v < 10 ? `${v.toFixed(1)} h` : v < 48 ? `${n0(v)} h` : `${n0(v / 24)} d`) : '—');
  const columns = [
    { key: 'rank', label: '#', num: true, value: (r) => r.rank, fmt: n0 },
    { key: 'address', label: 'Account', html: (r) => accountLink(r.address, r.name, '../') },
    { key: 'stake', label: 'Stake (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'status', label: 'Status', fmt: (v) => v ?? 'checking' },
    { key: 'eligible', label: 'Takes rewards', fmt: (v) => (v == null ? '—' : v ? 'yes' : 'no') },
    { key: 'blocks7', label: 'Blocks, 7 days', num: true, fmt: n0 },
    { key: 'blocks30', label: 'Blocks, 30 days', num: true, fmt: n0 },
    { key: 'expected30', label: 'Expected, 30 days', num: true, fmt: (v) => (ok(v) ? (v >= 100 ? n0(v) : v.toFixed(1)) : '—') },
    { key: 'blocks90', label: 'Blocks, 90 days', num: true, fmt: n0 },
    { key: 'payout30', label: 'Paid, 30 days (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'hoursSinceProposal', label: 'Since last block', num: true, html: (r) => `${sinceFmt(r.hoursSinceProposal)}${quiet.has(r.address) ? ' <span class="warn" title="No block or heartbeat for longer than a working node with this stake goes 999 times in 1,000: its node may be down">⚠</span>' : ''}` },
  ];
  const rows = stake.rows.map((r, i) => ({ ...r, rank: i + 1 }));
  const body = `
${pageHero('STAKE · ALGO STANDING GUARD', 'Stake', 'Billions of ALGO are online and securing the chain, and anyone can join them.', [[`${compact(s.onlineStake)} ALGO`, 'Online and securing the chain'], [n0(s.proposers30), 'Accounts proposing blocks', `last ${s.windowDays.d30} days`], reti?.rows?.length ? [n0(reti.rows.length), 'Réti validators', 'open to everyone'] : null])}
${coverageNote(meta)}
<p class="links">Not running a node? <a href="ways/index.html">Compare the ways to stake</a>${reti?.rows.length ? `, or <a href="reti/index.html">Réti's ${n0(reti.rows.length)} validators</a>` : ''}.</p>
<input id="stake-search" class="search" type="search" placeholder="Find an account" aria-label="Find an account: Address or NFD name" data-filter="stake-table" autocomplete="off">
${table('stake-table', columns, rows, { sorted: { key: 'stake', dir: 'descending' }, star: (r) => `a:${r.address}` })}
${howFold(`<p>Every account that proposed a block in the last ${s.windowDays.d90} days, and how its blocks compare with its stake.</p>`)}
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
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'name', label: 'Validator', html: (v) => `<a class="name" href="${v.id}/index.html">${esc(v.name).replaceAll('.', '.<wbr>')}</a>${v.nameFrom ? `<span class="muted sub">Réti ${v.id}</span>` : ''}` },
    { key: 'staked', label: 'Staked (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'stakers', label: 'Stakers', num: true, fmt: n0 },
    { key: 'poolsHolding', label: 'Pools', num: true, fmt: n0 },
    { key: 'commission', label: 'Commission', num: true, fmt: commissionFmt },
    { key: 'net', label: 'Paid stakers, a year', num: true, html: (v) => (v.stakeLeft ? '—<span class="muted sub">stake left</span>' : ok(v.net) ? yearlyFmt(v.net) : '—'), value: (v) => v.net ?? -1 },
    { key: 'minEntry', label: 'Minimum stake (ALGO)', num: true, fmt: n0 },
    { key: 'notes', label: 'Notes', value: (v) => retiNotes(v).join(', ') },
  ];
  const body = `
<p class="crumbs"><a href="${r}stake/index.html">Stake</a></p>
<h1>Réti validators</h1>
<div class="tiles">
${tile('Staked through Réti', `${compact(s.staked)} ALGO`, `${pct(s.share)} of online stake`)}
${tile('Validators with stake', n0(s.validators), `${n0(s.pools)} pools; ${n0(s.registered)} registered in all`)}
${tile('Stakers', n0(s.stakers), 'counted once in each pool they use')}
${tile(`Staking paid, last ${b.days} days`, ok(b.yearly) ? `${yearlyFmt(b.yearly)} a year` : '—', 'to accounts taking rewards, before any commission')}
</div>
<input id="reti-search" class="search" type="search" placeholder="Find a validator" aria-label="Find a validator: name or number" data-filter="reti-table" autocomplete="off">
${table('reti-table', columns, reti.rows, { sorted: { key: 'staked', dir: 'descending' }, star: (v) => `v:${v.id}` })}
${howFold(`<p>Stake through a validator's pools without running a node. Commission, stakers and blocks, side by side.</p>
<p>${n0(s.validators)} Réti validators hold ${compact(s.staked)} ALGO for ${n0(s.stakers)} stakers, ${pct(s.share)} of online stake.${ok(b.yearly) ? ` Over the last ${b.days} days staking paid ${yearlyFmt(b.yearly)} a year to accounts taking rewards; a Réti staker gets that less the validator's commission, most often ${commissionFmt(s.commonCommission)}.` : ''}</p>

<p>From Réti's registry contract (app <a href="${lora.app(reti.registry)}">${reti.registry}</a>), read daily${reti.asOf ? `, last at ${utc(reti.asOf)}` : ''}; blocks and pay from the Stake table. Validators are named by the NFD they chose to describe themselves, or else by number. Stake with any of them on <a href="${RETI_SITE}">Réti</a>.</p>
`)}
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
    ? ` and were paid ${n0(v.payout30)} ALGO${v.stakeLeft ? '. Stake has left since, so no yearly rate is given.' : `: ${yearlyFmt(v.gross)} a year, or ${yearlyFmt(v.net)} for stakers after its ${commissionFmt(v.commission)} commission.`}`
    : ', and were paid nothing.';
  const finding = `${esc(v.name)}'s ${n === 1 ? 'pool holds' : `${n0(n)} pools hold`} ${n0(v.staked)} ALGO for ${n0(v.stakers)} ${v.stakers === 1 ? 'staker' : 'stakers'}. In the last ${b.days} days ${n === 1 ? 'it' : 'they'} proposed ${n0(v.blocks30)} ${v.blocks30 === 1 ? 'block' : 'blocks'}${ok(v.ratio30) ? `, ${v.ratio30.toFixed(2)} times the ${expectedFmt(v.expected30)} ${n === 1 ? 'its' : 'their'} stake predicts,` : ''}${paid}`;
  const poolColumns = [
    { key: 'pool', label: 'Pool', html: (p) => `<a class="addr name" href="${accountHref(p.address, r)}">Pool ${p.pool}</a><span class="addr muted sub">${short(p.address)}</span>` },
    { key: 'stakers', label: 'Stakers', num: true, fmt: n0 },
    { key: 'staked', label: 'Staked (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'status', label: 'Status', fmt: (x) => x ?? '—' },
    { key: 'eligible', label: 'Takes rewards', fmt: (x) => (x == null ? '—' : x ? 'yes' : 'no') },
    { key: 'blocks30', label: 'Blocks, 30 days', num: true, fmt: n0 },
    { key: 'expected30', label: 'Expected, 30 days', num: true, fmt: expectedFmt },
    { key: 'payout30', label: 'Paid, 30 days (ALGO)', num: true, fmt: n0, money: 'algo' },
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
<div class="title-row"><h1>${esc(v.name).replaceAll('.', '.<wbr>')}</h1>${pageStar(`v:${v.id}`)}</div>
<p class="subhead muted">Réti validator ${v.id} · ${n0(n)} ${n === 1 ? 'pool' : 'pools'} · ${commissionFmt(v.commission)} commission${v.rank ? ` · ${nthLargest(v.rank).slice(4)} by stake` : ''}</p>
<p class="finding">${finding}</p>
<p class="links">Its page on Réti, with its stakers: <a href="${RETI_SITE}/validators/${v.id}">reti.nodely.io/validators/${v.id}</a></p>
<div class="tiles">
${tile('Staked', `${compact(v.staked)} ALGO`, v.share ? `${share(v.share)} of online stake` : '')}
${tile('Stakers', n0(v.stakers), 'counted once in each pool they use')}
${tile('Commission', commissionFmt(v.commission), 'of what its pools are paid')}
${tile(`Paid stakers, last ${b.days} days`, ok(v.net) ? `${yearlyFmt(v.net)} a year` : '—', v.stakeLeft ? 'no rate: stake left during these days' : ok(b.yearly) ? `staking paid ${yearlyFmt(b.yearly)} before commission` : '')}
</div>
<h2>Pools</h2>
${table('pools', poolColumns, pools, { sortable: false })}
<p class="downloads">${empty ? `Plus ${n0(empty)} empty ${empty === 1 ? 'pool' : 'pools'}. ` : ''}Each pool links to its blocks, day by day.</p>
<h2>Its settings</h2>
<div class="card"><table class="facts"><tbody>
${factRows}
</tbody></table></div>
${howFold(`<p>This validator's pools, stakers and blocks. ${v.nameFrom ? "Named by the NFD it chose." : "It hasn't set an NFD, so it goes by its number."}</p>`)}
<p class="downloads">Download all validators' data: <a href="${r}data/reti.json">JSON</a></p>`;
  return page({ title: `${v.name} · Réti · ALGO Tables`, description: `Réti validator ${v.id} on Algorand: its pools, stakers, commission, and what its pools paid stakers over the last 30 days.`, depth: 3, active: 'Stake', body, meta });
}

// Ways to stake: each way on Algorand's list, with what it paid over 30 days where the chain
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
    { key: 'staked', label: 'Staked (ALGO)', num: true, money: 'algo', html: (w) => (w.staked ? `<span class="mv" data-a="${w.staked}" data-k="n" data-bare="1">${n0(w.staked)}</span><span class="muted sub">${share(w.share)} of online stake</span>` : '—') },
    { key: 'fee', label: 'Fee', html: (w) => withNote(w.fee, w.feeNote) },
    { key: 'custody', label: 'Who holds your ALGO', html: (w) => withNote(w.custody, w.custodyNote) },
    { key: 'minimum', label: 'Minimum', html: (w) => withNote(w.minimum, w.minimumNote), wrap: true },
    { key: 'exit', label: 'Getting out' },
  ];
  const v = by.valar;
  const body = `
<p class="crumbs"><a href="${r}stake/index.html">Stake</a></p>
<h1>Ways to stake</h1>
<div class="tiles">
${tile(`Staking paid, last ${b.days} days`, ok(b.yearly) ? `${yearlyFmt(b.yearly)} a year` : '—', 'to accounts taking rewards, before fees')}
${tile('Staked through the ways below', `${compact(ways.summary.staked)} ALGO`, `${pct(ways.summary.share)} of online stake`)}
${v ? tile('Valar delegators', n0(v.delegators), `with ${n0(v.nodeRunners)} node runners`) : ''}
</div>
${table('ways-table', columns, ways.rows, { sortable: false })}
<h2>Not measured here</h2>
${table('ways-unmeasured', [
    { key: 'name', label: 'Provider', html: (x) => `<a class="name" href="${esc(x.url)}">${esc(x.name)}</a><span class="muted sub">${esc(x.kind)}</span>` },
    { key: 'custody', label: 'Who holds your ALGO', wrap: true },
    { key: 'why', label: 'Why not', wrap: true },
  ], NOT_MEASURED, { sortable: false })}
${howFold(`<p>Every way to stake on <a href="${FOUNDATION_STAKING}">Algorand's list</a>, and what each paid over the last ${b.days} days where the chain shows whose accounts stake for it. Only accounts holding 30,000 ALGO or more that opt in are paid, so anyone with less stakes through someone else's account. Rates are yearly, after each one's fee, and measured from the blocks those accounts proposed, so over 30 days luck moves them a little.</p>
<p>Every figure is read from each option's own contracts. Sources and caveats are on <a href="../../methodology/index.html">Method</a>.</p>`)}
<p class="downloads">Download: <a href="${r}data/staking.csv">CSV</a> · <a href="${r}data/staking.json">JSON</a></p>`;
  return page({ title: 'Ways to stake · Stake · ALGO Tables', description: 'Every way to stake ALGO, with who holds your ALGO, the minimum, the fee and what each paid over the last 30 days.', depth: 2, active: 'Stake', body, meta });
}

// Flows: every payment of 100,000 ALGO or more, and every transfer of 100,000 USDC or more, over 90 days,
// with each side named where a label or the chain says whose it is. ALGO is at flows/, USDC at flows/usdc/.
const FLOW_GROUPS = { exchange: 'Exchanges', foundation: 'Algorand', issuer: 'Issuer', staking: 'Staking contracts', app: 'Apps', protocol: 'Protocol', other: 'Unlabelled' };
// Flows reach back a year, past the 90 days of Tokens and Apps.
const FLOW_WINDOWS = WINDOWS;
const flowPath = (unit, w = '24h') => `flows/${unit === 'USDC' ? 'usdc/' : unit === 'OTHER' ? 'other/' : ''}${w === '24h' ? '' : `${w}/`}index.html`;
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
function windowChart({ w, recent, daily, monthly, meta, toNow = false, aria, tip, what, fmt }) {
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
  const lighter = rows.at(-1)?.partial ? `; the faded column is ${w === '1h' || w === '24h' ? 'still filling in' : span === 'each month' ? 'this month so far' : 'today so far'}` : '';
  return barChart({ rows, value: (r) => r.n, xLabel, tip: (r) => `${r.label}${r.partial ? ' so far' : ''}: ${tip(r)}`, aria, fmt, caption: `${what} ${span}${lighter}. Hover a column for its numbers.` });
}
// The two kinds side by side, as the window switcher on Tokens and Apps does it.
const OTHER_WINDOWS = ['1h', '24h', '7d', '30d', '60d', '90d'];
const flowSwitcher = (unit, root, w = '24h') => `<nav class="windows" aria-label="Asset">${['ALGO', 'USDC', 'OTHER'].map((u) => `<a href="${root}${flowPath(u, u === 'OTHER' && !OTHER_WINDOWS.includes(w) ? '90d' : w)}"${u === unit ? ' aria-current="page"' : ''}>${u === 'OTHER' ? 'Other tokens' : u}</a>`).join('')}</nav>`;
// What the Flows pages cover, for their lede and description: both kinds of move, whichever one is shown.
const FLOWS_WHAT = 'Every payment of 100,000 ALGO or more and every transfer of 100,000 USDC or more, read from the chain, including the ones apps make and accounts closed out to another';

// Every other token, valued in ALGO at today's pool price. Rows carry their own token, so it has its own page shape.
function otherFlowsPage({ f, w, meta, pages }) {
  const depth = w === '24h' ? 2 : 3;
  const r = '../'.repeat(depth);
  const W = f?.windows[w];
  const phrase = WINDOW_PHRASE[w];
  const label = WINDOW_LABEL[w].toLowerCase();
  const link = (x) => `<a class="tok" href="${pages.has(x.id) ? `${r}token/${x.id}/index.html` : lora.asset(x.id)}">${esc(x.unit)}</a>${x.name && x.name !== x.unit ? `<span class="muted sub">${esc(x.name)}</span>` : ''}`;
  const moveColumns = [
    { key: 'time', label: 'When (UTC)', fmt: (v) => whenFmt(v, false), sort: (m) => m.time },
    { key: 'unit', label: 'Token', html: link },
    { key: 'amount', label: 'Amount', num: true, fmt: amount },
    { key: 'worth', label: 'Worth today', num: true, html: (m) => mvAlgo(m.worth) },
    { key: 'from', label: 'From', html: (m) => flowSide(m, 'from', r), wrap: true },
    { key: 'to', label: 'To', html: (m) => flowSide(m, 'to', r), wrap: true },
  ];
  const tokenCols = [
    { key: 'unit', label: 'Token', html: link },
    { key: 'moves', label: 'Transfers', num: true, fmt: n0 },
    { key: 'amount', label: 'Amount', num: true, fmt: amount },
    { key: 'worth', label: 'Worth today', num: true, html: (x) => mvAlgo(x.worth) },
  ];
  const none = '<p class="muted">None.</p>';
  const nameOf = (address, who, nfd) => esc(nfd ?? flowsWhoName(who) ?? short(address));
  const top = W?.largest;
  // The same sections as the ALGO and USDC pages, in ALGO worth, since the tokens differ.
  const accountColumns = [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'address', label: 'Account', html: (a) => flowSide({ acct: a.address, acctWho: a.who, acctName: a.name }, 'acct', r) },
    { key: 'sent', label: 'Sent (worth today)', num: true, html: (a) => mvAlgo(a.sent) },
    { key: 'received', label: 'Received (worth today)', num: true, html: (a) => mvAlgo(a.received) },
    { key: 'net', label: 'Net', num: true, value: (a) => Math.round(a.net) || 0, html: (a) => `${a.net >= 0.5 ? '+' : a.net <= -0.5 ? '−' : ''}${mvAlgo(Math.abs(a.net))}` },
    { key: 'count', label: 'Transfers', num: true, value: (a) => a.out + a.in, fmt: n0 },
  ];
  const labelColumns = [
    { key: 'name', label: 'Labelled as', html: (x) => `<a href="${r}accounts/?filter=${encodeURIComponent(x.name)}">${esc(x.name)}</a><span class="muted sub">${x.group === 'exchange' ? 'Exchange' : 'Algorand'}</span>` },
    { key: 'sent', label: 'Sent (worth today)', num: true, html: (x) => mvAlgo(x.sent) },
    { key: 'received', label: 'Received (worth today)', num: true, html: (x) => mvAlgo(x.received) },
    { key: 'moves', label: 'Transfers', num: true, fmt: n0 },
  ];
  const pairColumns = [
    { key: 'from', label: 'From', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'to', label: 'To', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'amount', label: 'Worth today', num: true, html: (x) => mvAlgo(x.amount) },
    { key: 'moves', label: 'Transfers', num: true, fmt: n0 },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'moves', label: 'Transfers', num: true, fmt: n0 },
    { key: 'amount', label: 'Worth today', num: true, html: (x) => mvAlgo(x.amount) },
  ];
  const body = `
${pageHero('OTHER TOKENS · REAL MONEY MOVING', 'Flows', 'Large transfers of the other tokens on Algorand.', W?.moves ? [[n0(W.moves), 'Large transfers', phrase], [mvAlgo(W.worth, 'c'), 'Moved, at today’s prices', phrase], [n0(W.accountCount), 'Accounts involved']] : [])}
${flowSwitcher('OTHER', r, w)}
<nav class="windows" aria-label="Time window">${OTHER_WINDOWS.map((x) => `<a href="${r}${flowPath('OTHER', x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>
${!f ? '<p class="lede">The first transfers come in with the next collector run.</p>' : `${f.complete ? '' : '<p class="chip">Older transfers are still being added</p>'}
<div class="tiles">
${top ? tile(`Largest, ${label}`, mvAlgo(top.worth, 'c'), `${esc(top.unit)} · ${nameOf(top.from, top.fromWho, top.fromName)} to ${nameOf(top.to, top.toWho, top.toName)}`) : ''}
</div>
${windowChart({ w, recent: f.recent, daily: f.daily.map((d) => ({ day: d.day, n: d.amount, moves: d.moves })), meta, toNow: true, aria: `Worth moved in large transfers of other tokens, ${label}`, tip: (x) => `${compact(x.n)} ALGO worth in ${n0(x.moves)} ${plural(x.moves, 'transfer')}`, what: 'Value moved in large transfers, at today’s prices,', fmt: algoTick })}
<h2>Who sent the most, ${label}</h2>
${W.accounts.length ? `<input id="flows-account-search" class="search" type="search" placeholder="Find an account" aria-label="Find an account: address, name or label" data-filter="flows-accounts" autocomplete="off">
${table('flows-accounts', accountColumns, W.accounts, { sorted: { key: 'sent', dir: 'descending' }, star: (a) => `a:${a.address}` })}
` : none}
<h2>Largest, ${label}</h2>
${W.top.length ? table('flows-largest', moveColumns, W.top, { sorted: { key: 'worth', dir: 'descending' } }) : none}
<h2>Latest, ${label}</h2>
${W.latest.length ? table('flows-recent', moveColumns, W.latest, { sortable: false }) : none}
<h2>By token, ${label}</h2>
${W.tokens.length ? table('flows-tokens', tokenCols, W.tokens, { sorted: { key: 'worth', dir: 'descending' } }) : none}
<h2>Labelled accounts, ${label}</h2>
${W.labelled.length ? table('flows-labelled', labelColumns, W.labelled, { sorted: { key: 'sent', dir: 'descending' } }) : '<p class="muted">No transfer to or from a labelled account.</p>'}
<h2>Between groups, ${label}</h2>
${W.pairs.length ? table('flows-groups', pairColumns, W.pairs, { sortable: false }) : none}
<details class="more"><summary>Day by day</summary>
${table('flows-days', dayColumns, [...f.daily].reverse(), { sortable: false })}
</details>
${howFold(`<p>Transfers worth ${n0(MIN_WORTH)} ALGO or more at today's price on Tinyman and Pact, for ${n0(f.tokens)} tokens whose pools hold at least ${n0(MIN_DEPTH)} ALGO on one side. USDC and ALGO have their own pages; pool tokens and Folks Finance deposit receipts are left out.</p>\n<p>Totals add up what each transfer is worth at today's price. Transfers between accounts with the same label are left out of the labelled and group tables.</p>`)}
<p class="downloads">Download: <a href="${r}data/flows-other.json">JSON</a></p>`}`;
  return page({ title: `Flows, other tokens, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `Large transfers of Algorand tokens other than ALGO and USDC ${phrase}.`, depth, active: 'Flows', body, meta });
}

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
  const switcher = `<nav class="windows" aria-label="Time window">${FLOW_WINDOWS.map((x) => `<a href="${r}${flowPath(f.unit, x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const accountColumns = [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'address', label: 'Account', html: (a) => flowSide({ acct: a.address, acctWho: a.who, acctName: a.name }, 'acct', r) },
    { key: 'sent', label: `Sent (${f.unit})`, num: true, fmt: n0 },
    { key: 'received', label: `Received (${f.unit})`, num: true, fmt: n0 },
    { key: 'net', label: 'Net', num: true, tone: true, value: (a) => Math.round(a.net) || 0, fmt: (v) => `${v > 0 ? '+' : ''}${n0(v)}` },
    { key: 'count', label: `${Noun}s`, num: true, value: (a) => a.out + a.in, fmt: n0 },
  ];
  const labelColumns = [
    { key: 'name', label: 'Labelled as', html: (x) => `<a href="${r}accounts/?filter=${encodeURIComponent(x.name)}">${esc(x.name)}</a><span class="muted sub">${x.group === 'exchange' ? 'Exchange' : 'Algorand'}</span>` },
    { key: 'sent', label: `Sent (${f.unit})`, num: true, fmt: n0 },
    { key: 'received', label: `Received (${f.unit})`, num: true, fmt: n0 },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0 },
  ];
  const pairColumns = [
    { key: 'from', label: 'From', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'to', label: 'To', fmt: (v) => FLOW_GROUPS[v] },
    { key: 'amount', label: f.unit, num: true, fmt: n0 },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0 },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'moves', label: `${Noun}s`, num: true, fmt: n0 },
    { key: 'amount', label: f.unit, num: true, fmt: n0 },
  ];
  const file = usdc ? 'flows-usdc' : 'flows';
  const none = (text) => `<p class="muted">${text}</p>`;
  const body = `
${pageHero(`${f.unit} · REAL MONEY MOVING`, 'Flows', usdc ? 'Large USDC transfers on Algorand, with the names on them.' : 'Large ALGO payments, with the exchanges, Algorand, staking contracts and apps named.', W.moves ? [[n0(W.moves), `Large ${f.noun}s`, phrase], [`${compact(W.amount)} ${f.unit}`, 'Moved', phrase], [n0(W.accountCount), 'Accounts involved']] : [])}
${flowSwitcher(f.unit, r, w)}
${switcher}
${W.partial
  ? `<p class="chip">${W.covered ? 'Labelled accounts and group totals cover the last year' : 'Older history is still being added'}</p>`
  : (w === '1y' ? f.completeYear : f.complete) ? '' : `<p class="chip">Still filling in: ${f.noun}s go back to ${f.from ? utc(f.from).slice(0, 10) : 'the first run'} so far</p>`}
<div class="tiles">
${top ? tile(`Largest, ${label}`, `${compact(top.amount)} ${f.unit}`, `${nameOf(top.from, top.fromWho, top.fromName)} to ${nameOf(top.to, top.toWho, top.toName)}`) : ''}
</div>
${windowChart({ w, recent: f.recent, daily: f.daily.map((d) => ({ day: d.day, n: d.amount, moves: d.moves })), monthly: W.monthly, meta, toNow: true, aria: `${f.unit} moved in large ${f.noun}s, ${label}`, tip: (r) => `${compact(r.n)} ${f.unit} in ${n0(r.moves)} ${plural(r.moves, f.noun)}`, what: `${f.unit} moved in ${f.noun}s of ${n0(f.min)} ${f.unit} or more,`, fmt: f.unit === 'ALGO' ? algoTick : undefined })}
<h2>Who sent the most, ${label}</h2>
${W.accounts.length ? `<input id="flows-account-search" class="search" type="search" placeholder="Find an account" aria-label="Find an account: address, name or label" data-filter="flows-accounts" autocomplete="off">
${table('flows-accounts', accountColumns, W.accounts, { sorted: { key: 'sent', dir: 'descending' }, star: (a) => `a:${a.address}` })}
` : none('None.')}
<h2>Largest, ${label}</h2>
${W.top.length ? table('flows-largest', flowColumns(r, f, YEAR_WINDOWS.has(w)), W.top, { sorted: { key: 'amount', dir: 'descending' } }) : none('None.')}
<h2>Latest, ${label}</h2>
${W.latest.length ? table('flows-recent', flowColumns(r, f, YEAR_WINDOWS.has(w)), W.latest, { sortable: false }) : none('None.')}
<h2>Labelled accounts, ${label}</h2>
${W.partial ? none('Only kept for the last year.') : W.labelled.length ? table('flows-labelled', labelColumns, W.labelled, { sorted: { key: 'sent', dir: 'descending' } }) : none(`No ${f.noun} to or from a labelled account.`)}
<h2>Between groups, ${label}</h2>
${W.partial ? none('Only kept for the last year.') : W.pairs.length ? table('flows-groups', pairColumns, W.pairs, { sortable: false }) : none('None.')}
<details class="more"><summary>Day by day</summary>
${table('flows-days', dayColumns, [...f.daily].reverse(), { sortable: false })}
</details>
${howFold(`<p>${Noun}s of ${compact(f.min)} ${f.unit} or more. Exchanges moving ${f.unit} between their own accounts show up too.</p>\n<p>${W.accounts.length < W.accountCount ? `Who sent the most shows the top ${n0(W.accounts.length)} of ${n0(W.accountCount)} accounts, by what each sent.` : `Who sent the most lists all ${n0(W.accountCount)} ${W.accountCount === 1 ? 'account' : 'accounts'}, by what each sent.`} ${Noun}s between accounts with the same label are left out of the labelled and group tables.</p>`)}
<p class="downloads">Download: <a href="${r}data/${file}.csv">CSV</a> (every ${f.noun} of the last ${f.days} days, whichever window this is) · <a href="${r}data/${file}.json">JSON</a></p>`;
  const description = `${FLOWS_WHAT}, ${phrase}: who sent the most, the largest and latest, with exchanges, Algorand${usdc ? ', the USDC reserve' : ''}, staking contracts and apps named.`;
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
<p class="lede">The first ${usdc ? 'transfers' : 'payments'} come in with the next collector run.</p>
${flowSwitcher(unit, usdc ? '../../' : '../')}`;
  return page({ title: `Flows${usdc ? ', USDC' : ''} · ALGO Tables`, description: `${FLOWS_WHAT}, over the last 90 days.`, depth: usdc ? 2 : 1, active: 'Flows', body, meta });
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
  { key: 'vsBtc', label: 'Against BTC', num: true, fmt: arrowed(1), tone: true },
];
function marketsPage({ mk, meta }) {
  const coinCell = (x) => `<span class="name">${esc(x.name)}</span><span class="muted sub">${esc(x.symbol)}</span>`;
  const price = (v) => (v >= 100 ? `$${n0(v)}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
  const changeCols = (of) => mk.windows.map((w) => ({ key: w, label: w, num: true, fmt: arrowed(2), tone: true, value: (x) => x[of][w] }));
  const rows = mk.rows.map((x) => ({ ...x, mark: x.id === 'algorand' }));
  const usdCols = [{ key: 'rank', label: '#', num: true, fmt: n0 }, { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name }, { key: 'price', label: 'Price', num: true, fmt: price }, ...changeCols('usd')];
  const btcUsd = mk.rows.find((x) => x.id === 'bitcoin')?.price;
  const inBtc = (v) => (v == null ? '—' : v >= 1 ? v.toFixed(4) : v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))))));
  const btcCols = [{ key: 'rank', label: '#', num: true, fmt: n0 }, { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name }, { key: 'priceBtc', label: 'Price (BTC)', num: true, fmt: inBtc, value: (x) => (btcUsd > 0 ? x.price / btcUsd : null) }, ...changeCols('btc')];
  const where = WHERE_ALGO(mk);
  const yr = mk.standing['1y'];
  const yearChange = where.find((w) => w.window === '1y')?.change;
  const body = `
${pageHero('MARKETS · ALGO AMONG THE LARGEST', 'Markets', 'ALGO next to the biggest coins in crypto, priced live.', [])}
<p class="muted" id="markets-live">Prices as of ${utc(mk.asOf)}. They turn live once the feed connects.</p>
<h2>Where ALGO stands</h2>
${table('markets-algo', WHERE_COLUMNS, where, { sortable: false })}
<h2>Price change</h2>
${table('markets-usd', usdCols, rows, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
<h2>Against BTC</h2>
<p class="muted">Better or worse than Bitcoin, over each window.</p>
${table('markets-btc', btcCols, rows, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
${howFold(`<p>ALGO's price against the biggest coins, from a day to five years. Prices only, from <a href="https://www.coingecko.com/">CoinGecko</a>, as of ${utc(mk.asOf)}.</p>\n<p>The two tables further down follow prices live while this page is open: every 15 seconds for coins on Binance (from its live price stream) and about once a minute for the rest. This table refreshes with the rest of the site every 15 minutes.</p>`)}
<p class="downloads">Download: <a href="../data/markets.json">JSON</a></p>`;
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
  flows: ['Large payments', 'Flows'], 'folks loans': ['Folks Finance loans', 'Lending'], 'asset names': ['Lending asset names', 'Lending'], 'lending pools': ['Lending pools', 'Lending'], stablecoins: ['Stablecoin supply', 'Lending'],
  'burn address tokens': ['Burn address tokens', 'Bonfire'], 'burn address pools': ['Burned liquidity pools', 'Bonfire'], history: ['Block history', 'Chain'], 'token history': ['Token history', 'Tokens'], 'token names': ['Token names', 'Tokens'], 'token pages': ['Token holders', 'Tokens'], 'token checks': ['Token checks', 'Tokens'],
  'own history': ['History from our own node', 'Method'], 'falcon transactions': ['Falcon transactions', 'Quantum'], 'cross-checks': ['Cross-checks', 'Method'], defi: ['DeFi', 'DeFi'], 'haystack pages': ['Haystack token pages', 'Tokens'], compare: ['Cost comparison', 'Compare'], builders: ['GitHub projects', 'Builders'], 'app calls': ['App calls', 'Apps'], 'app names': ['App names', 'Apps'], 'app history': ['App history', 'Apps'], 'app checks': ['App checks', 'Apps'],
};
const NODELY_STEPS = new Set(['chain tip', 'new blocks', 'token transfers', 'network sample', 'accounts', 'largest accounts', 'reti', 'ways to stake', 'flows', 'token flows', 'folks loans', 'asset names', 'lending pools', 'stablecoins', 'burn address tokens', 'burn address pools', 'history', 'token history', 'token names', 'token pages', 'falcon transactions', 'app calls', 'app names', 'app history']);
const FAST_STEPS = new Set(['chain tip', 'new blocks', 'price', 'markets', 'dex prices', 'flows', 'technicals']);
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
      let status = chain && (health.nodely.out || health.nodely.runBytes <= 0) ? 'Paused' : stepStatus(rec, now);
      // A part that should refresh every run but hasn't worked for 3 hours is flagged even if its last attempt didn't fail.
      const seen = chain ? rec?.read ?? rec?.ok : rec?.ok;
      if (status === 'Working' && FAST_STEPS.has(name) && seen && now - seen > 3 * 3600) status = 'Stale';
      return { name: STEP_INFO[name][0], group: STEP_INFO[name][1], status, ok: chain ? rec.read ?? rec.ok ?? null : rec.ok ?? null, error: status === 'Paused' ? 'Waiting for the daily quota to reset' : status === 'Stale' ? 'Not updated for over 3 hours' : rec.error ?? null };
    });
  const failing = rows.filter((x) => x.status === 'Failing' || x.status === 'Stale').length;
  const n = health.nodely;
  const lag = health.chain.tip != null && health.chain.round != null ? health.chain.tip - health.chain.round : null;
  const behind = meta.lastTime ? now - meta.lastTime : null;
  const quota = n.out || n.runBytes <= 0
    ? `<p class="notice">Nodely's free daily quota is used up, so anything read from the chain is paused until ${utc(n.resetsAt)}. Prices and candles come from other sources and keep updating.</p>`
    : '';
  const paused = rows.filter((x) => x.status === 'Paused').length;
  const line = paused ? `${paused} parts that read the chain are paused until the quota resets.${failing ? ` ${failing} are failing.` : ''}` : failing ? `${failing} ${failing === 1 ? 'part is' : 'parts are'} failing or out of date right now.` : 'Every part of the collector is working.';
  const cols = [
    { key: 'group', label: 'Area' },
    { key: 'name', label: 'Part' },
    { key: 'status', label: 'Status' },
    { key: 'ok', label: 'Last read', num: true, html: (x) => (x.ok ? `${esc(agoShort(x.ok, now))}<span class="muted sub">${esc(utc(x.ok))}</span>` : '—'), value: (x) => x.ok ?? 0 },
    // The note column only appears when a part has something to say (not working, paused or stale).
    ...(rows.some((x) => x.status !== 'Working' && x.error) ? [{ key: 'error', label: 'Note', wrap: true, html: (x) => (x.status === 'Working' ? '' : esc(x.error ?? '')) }] : []),
  ];
  const p = health.progress;
  const todo = [
    ['Block history', p.historyDone ? 'complete' : `${pct(p.historyProgress ?? 0, 0)} read`],
    ['Token history', p.tokenArchiveDone && !p.tokenDaysMissing ? 'complete' : `${n0(p.tokenDaysMissing)} days to go`],
    ['App history', p.appArchiveDone && !p.appDaysMissing ? 'complete' : `${n0(p.appDaysMissing)} days to go`],
    ['Falcon history', p.quantumRoundsToGo ? `${n0(p.quantumRoundsToGo)} rounds to go` : 'complete'],
  ];
  const body = `
<h1>Data status</h1>
<p class="finding">${esc(line)}${behind != null ? ` The newest block here is ${esc(agoShort(meta.lastTime, now))}${lag != null && lag > 0 ? `, ${n0(lag)} rounds behind the chain` : ''}.` : ''}</p>
${quota}
<div class="tiles">
${n.capBytes > 10e9 ? tile('Read from Nodely today', `${(n.usedBytes / 1e9).toFixed(2)} GB`, 'no daily limit on its Unlimited plan') : tile('Nodely quota today', pct(Math.min(1, n.usedBytes / n.capBytes), 0), `${(n.usedBytes / 1e9).toFixed(2)} of ${(n.capBytes / 1e9).toFixed(1)} GB; resets ${utc(n.resetsAt)}`)}
${tile('This run may read', `${Math.round(n.runBytes / 1e6)} MB`, "an even share of what's left of the day")}
${tile('Last run', esc(agoShort(Date.parse(health.generatedAt) / 1000, now)), esc(utc(Date.parse(health.generatedAt) / 1000)))}
</div>
<h2>Each part of the collector</h2>
${table('status-steps', cols, rows, { sorted: { key: 'group', dir: 'ascending' }, sortable: false })}
<p class="downloads">A run starts about every 15 minutes, sooner while history is filling. Failing means its latest attempt failed and it hasn't worked in the last hour; Retrying means it failed but worked within the hour; Stale means a part that should refresh every run hasn't worked in 3 hours; Paused means it reads from Nodely and today's quota is used up. For parts that read from Nodely, last read is when one last downloaded something, so a quiet part with nothing due keeps its older time. Download: <a href="../data/health.json">JSON</a> · <a href="../data/manifest.json">the last run's checks</a></p>
${health.hosts?.length ? `<h2>Requests to other services today</h2>
${table('status-hosts', [{ key: 'host', label: 'Service' }, { key: 'used', label: 'Requests today', num: true, fmt: n0 }, { key: 'cap', label: 'Our daily ceiling', num: true, fmt: n0 }, { key: 'share', label: 'Used', num: true, fmt: (v) => pct(v, 0) }], health.hosts.map((h) => ({ ...h, share: h.cap ? h.used / h.cap : 0 })), { sortable: false })}
<p class="downloads">Each service gets no more than its ceiling from this site in a UTC day, counted across runs; one that answers "too many requests" is left alone for at least an hour.</p>` : ''}
<h2>History still filling</h2>
${table('status-history', [{ key: 'what', label: 'Dataset' }, { key: 'state', label: 'Progress', num: true }], todo.map(([what, state]) => ({ what, state })), { sortable: false })}
<p class="downloads">Older days fill in a little each run, within each run's allowance. Tables built on them say when their early days are still partial.</p>`;
  return page({ title: 'Data status · ALGO Tables', description: 'Whether each part of the ALGO Tables collector is working, how far behind the chain it is, and how much history is still filling.', depth: 1, active: 'Status', body, meta });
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
  const hp = pts.filter((_, i) => (pts.length - 1 - i) % every === 0); // counted from the end, so today is always one
  const band = (W - L - R) / Math.max(1, hp.length);
  const hits = hp.map(([day, vs]) => `<g class="bar"><title>${esc(`${new Date(day * CHART_DAY * 1000).toISOString().slice(0, 10)}: ${lines.map((l, k) => (vs[k] > 0 ? `${l.name} ${l.fmt(vs[k])}` : null)).filter(Boolean).join(', ')}`)}</title><path class="hit" d="M${(x(day) - band / 2).toFixed(1)},${T}h${band.toFixed(1)}v${H - T - B}h-${band.toFixed(1)}z"/></g>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${xs}${paths}${labels}${hits}</svg>`;
}
function rangeSet(group, ranges, def, draw, caption, legend) {
  const buttons = ranges.map((r) => `<button type="button" data-group="${group}" data-r="${esc(r.key)}"${r.key === def ? ' aria-pressed="true"' : ''}>${esc(r.label)}</button>`).join('');
  const figs = ranges.map((r) => `<figure class="chart range" data-group="${group}" data-r="${esc(r.key)}"${r.key === def ? '' : ' hidden'}>${draw(r)}<figcaption>${capHtml(caption)}</figcaption></figure>`).join('');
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
    { key: 'pos', label: 'Range position', num: true, fmt: (v) => (v == null ? '—' : pct(v, 0)) },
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
    { key: 'hv', label: 'Price against it', num: true, fmt: arrowed(1), tone: true },
    { key: 'd', label: '1 day', num: true, fmt: (v, x) => (v == null ? '—' : x.rsi ? v.toFixed(1) : techPrice(v)) },
    { key: 'dv', label: 'Price against it', num: true, fmt: arrowed(1), tone: true },
  ];
  const px = algo.price;
  const side = (d) => {
    if (!d) return { macd: null, bbPos: null, bbWidth: null, atr: null };
    const b = d.bb;
    return { macd: d.macd ? d.macd.hist / px : null, bbPos: b && b.up > b.lo ? (px - b.lo) / (b.up - b.lo) : null, bbWidth: b && b.mid > 0 ? (b.up - b.lo) / b.mid : null, atr: d.atr > 0 ? d.atr / px : null };
  };
  const sh = side(algo.ind.h);
  const sd = side(algo.ind.d);
  const sw = side(algo.ind.w);
  const moveRows = [
    { name: 'MACD against its signal line', h: sh.macd, d: sd.macd, w: sw.macd, f: arrowed(2), tone: true },
    { name: 'Position in the Bollinger bands', h: sh.bbPos, d: sd.bbPos, w: sw.bbPos, f: (v) => (v == null ? '—' : pct(v, 0)) },
    { name: 'Width of the Bollinger bands', h: sh.bbWidth, d: sd.bbWidth, w: sw.bbWidth, f: (v) => (v == null ? '—' : pct(v, 1)) },
    { name: 'Typical candle travel (ATR 14)', h: sh.atr, d: sd.atr, w: sw.atr, f: (v) => (v == null ? '—' : pct(v, 2)) },
  ];
  const rd = algo.read ?? {};
  const readRows = [
    { name: 'Trend', key: 'trend', h: rd.h?.trend, d: rd.d?.trend, w: rd.w?.trend },
    { name: 'Momentum', key: 'mom', h: rd.h?.mom, d: rd.d?.mom, w: rd.w?.mom },
    { name: 'Stretch', key: 'stretch', h: rd.h?.stretch, d: rd.d?.stretch, w: rd.w?.stretch },
  ];
  const READ_HELP = { 'Lined up': 'All up when every timeframe is in an uptrend with rising momentum, all down for the reverse, split otherwise.', Trend: 'Whether the price is above or below its 50 and 200 averages.', Momentum: 'Whether the price is gaining or losing speed (MACD).', Stretch: 'Whether the price has run unusually far up or down (RSI and Bollinger bands).' };
  const sayLined = (v) => (v ? (v === 'Split' ? 'Split' : `All ${v.toLowerCase()}`) : '—');
  const btcLined = tk.rows.find((x) => x.id === 'bitcoin')?.read?.lined ?? null;
  const word = (v) => (v == null ? '—' : `<span class="${v === 'Up' || v === 'Rising' ? 'rd-up' : v === 'Down' || v === 'Falling' ? 'rd-down' : ''}">${esc(v)}</span>`);
  const UNIT = { h: 'hour', d: 'day', w: 'week' };
  const readCell = (row, tf) => {
    const v = row[tf];
    if (v == null) return '—';
    const held = algo.held?.[tf]?.[row.key];
    const lv = row.key === 'trend' ? algo.levels?.[tf] : null;
    const flips = !lv ? [] : v === 'Up' ? [`Mixed below ${techPrice(lv[1])}`] : v === 'Down' ? [`Mixed above ${techPrice(lv[0])}`] : [`Up above ${techPrice(lv[1])}`, `Down below ${techPrice(lv[0])}`];
    const lines = [held ? `${held.n}${held.more ? '+' : ''} ${UNIT[tf]}${held.n === 1 && !held.more ? '' : 's'}` : null, ...flips].filter(Boolean);
    return `${word(v)}${lines.map((t) => `<span class="muted sub">${esc(t)}</span>`).join('')}`;
  };
  const readCols = [
    { key: 'name', label: 'Reading', html: (x) => `<abbr title="${esc(READ_HELP[x.name] ?? '')}">${esc(x.name)}</abbr>`, sort: (x) => x.name },
    { key: 'h', label: '1 hour', html: (x) => readCell(x, 'h') },
    { key: 'd', label: '1 day', html: (x) => readCell(x, 'd') },
    { key: 'w', label: '1 week', html: (x) => readCell(x, 'w') },
  ];
  const HELP = {
    'MACD against its signal line': 'MACD is the gap between a fast and a slow average of the closes. Above its own average means momentum is building.',
    'Position in the Bollinger bands': 'Bollinger bands sit two standard deviations either side of the 20-close average. 0% is the lower band, 100% the upper.',
    'Width of the Bollinger bands': 'How wide the bands are against the average. Wide means the price has been swinging a lot.',
    'Typical candle travel (ATR 14)': 'ATR is the average distance the price travels in one candle, over 14 candles, as a share of the price.',
  };
  const moveCols = [
    { key: 'name', label: 'Reading', html: (x) => `<abbr title="${esc(HELP[x.name] ?? '')}">${esc(x.name)}</abbr>`, sort: (x) => x.name },
    { key: 'h', label: '1 hour', num: true, html: (x) => (x.h == null ? '—' : esc(x.f(x.h))), value: (x) => x.h },
    { key: 'd', label: '1 day', num: true, html: (x) => (x.d == null ? '—' : esc(x.f(x.d))), value: (x) => x.d },
    { key: 'w', label: '1 week', num: true, html: (x) => (x.w == null ? '—' : esc(x.f(x.w))), value: (x) => x.w },
  ];
  const vsRows = (tk.versus ?? []).map((v) => ({ ...v, label: v.days === 365 ? '1 year' : `${v.days} days` }));
  const vsCols = [
    { key: 'label', label: 'Over', sort: (x) => x.days },
    { key: 'algo', label: 'ALGO', num: true, fmt: arrowed(1), tone: true },
    { key: 'btc', label: 'Bitcoin', num: true, fmt: arrowed(1), tone: true },
    { key: 'rel', label: 'ALGO against Bitcoin', num: true, fmt: arrowed(1), tone: true },
  ];
  const dv = tk.deriv;
  const futRows = dv ? [
    { name: 'Funding rate, per 8 hours', v: `${dv.rate >= 0 ? '+' : '−'}${Math.abs(dv.rate * 100).toFixed(4)}%` },
    { name: 'Funding rate, yearly', v: `${dv.yearly >= 0 ? '+' : '−'}${Math.abs(dv.yearly * 100).toFixed(1)}%` },
    { name: 'Open interest', v: `$${n0(dv.oiUsd)}` },
    { name: 'Open interest, 24 hours', v: dv.oiChange == null ? '—' : arrowed(1)(dv.oiChange) },
    ...(dv.ls ? [{ name: 'Accounts long, of all with a position', v: pct(dv.ls / (1 + dv.ls), 0) }] : []),
    ...(dv.liqHours >= 1 ? [{ name: `Liquidated in the last ${dv.liqHours < 24 ? `${dv.liqHours} hours` : '24 hours'}: longs`, v: `$${n0(dv.liqLong)}` }, { name: 'Liquidated, shorts', v: `$${n0(dv.liqShort)}` }] : []),
  ] : [];
  const volRow = algo.vol?.day ? [
    { name: 'Traded in 24 hours', v: `$${n0(algo.vol.day)}` },
    { name: 'Against the 30-day average', v: algo.vol.ratio == null ? '—' : `${algo.vol.ratio.toFixed(2)}×` },
  ] : [];
  const exRows = (tk.exchangeFlow ?? []).map((x) => ({ name: `Change in ALGO held on labeled exchange wallets, ${x.window === '24h' ? '24 hours' : x.window === '7d' ? '7 days' : '30 days'}`, v: `${x.change > 0 ? '▲ ' : x.change < 0 ? '▼ ' : ''}${compact(Math.abs(x.change))} ALGO` }));
  const dd = tk.depth;
  const depthRows = ['binance', 'okx'].flatMap((k) => ['1', '2'].map((p) => (dd?.[k]?.[p] ? { name: `Order book within ${p}%, ${k === 'binance' ? 'Binance' : 'OKX'}: buy side · sell side`, v: `$${compact(dd[k][p].bid)} · $${compact(dd[k][p].ask)}` } : null)).filter(Boolean));
  const actRows = [...volRow, ...depthRows, ...futRows, ...exRows];
  const actCols = [{ key: 'name', label: 'Reading' }, { key: 'v', label: 'Now', num: true, html: (x) => esc(x.v) }];
  const coinCell = (x) => `<span class="name">${esc(x.name)}</span><span class="muted sub">${esc(x.symbol)}</span>`;
  const peer = tk.rows.map((x) => {
    const y = techRange(x, '1y');
    const a = techRange(x, 'All');
    return { ...x, rsiH: x.ind.h?.rsi ?? null, rsiD: x.ind.d?.rsi ?? null, vs50: x.ind.d?.sma?.[50] > 0 ? x.price / x.ind.d.sma[50] - 1 : null, vs200: x.ind.d?.sma?.[200] > 0 ? x.price / x.ind.d.sma[200] - 1 : null, from1y: y.fromHigh, pos1y: y.pos, volRatio: x.vol?.ratio ?? null, trendD: x.read?.d?.trend ?? null, momD: x.read?.d?.mom ?? null, strD: x.read?.d?.stretch ?? null, linedD: x.read?.lined ?? null, fromAll: a.fromHigh, mark: x.id === 'algorand' };
  });
  const peerCols = [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'name', label: 'Coin', html: coinCell, sort: (x) => x.name },
    { key: 'price', label: 'Price', num: true, fmt: techPrice },
    { key: 'rsiD', label: 'RSI 1d', num: true, fmt: (v) => (v == null ? '—' : v.toFixed(1)) },
    { key: 'trendD', label: 'Trend', sort: (x) => x.trendD ?? '', html: (x) => word(x.trendD) },
    { key: 'momD', label: 'Momentum', sort: (x) => x.momD ?? '', html: (x) => word(x.momD) },
    { key: 'linedD', label: 'Lined up', sort: (x) => x.linedD ?? '', html: (x) => esc(x.linedD ? (x.linedD === 'Split' ? 'Split' : `All ${x.linedD.toLowerCase()}`) : '—') },
    { key: 'strD', label: 'Stretch', sort: (x) => x.strD ?? '', html: (x) => esc(x.strD ?? '—') },
    { key: 'from1y', label: 'From 1-year high', num: true, fmt: arrowed(1), tone: true },
    { key: 'volRatio', label: 'Volume vs 30-day avg', num: true, fmt: (v) => (v == null ? '—' : `${v.toFixed(1)}×`) },
  ];
  const y = techRange(algo, '1y');
  const body = `
${pageHero('TECHNICALS · THE PRICE, MEASURED', 'Technicals', "Ranges, RSI, moving averages, MACD, Bollinger bands, volume and futures for ALGO, plainly read.", [])}
<p class="curnote">Prices on this page stay in dollars: it measures ALGO's own price, the rate every other value converts at.</p>
<div class="nc">
<p class="muted" id="technicals-live">Ranges and the all-coins table follow the live price once it loads; the rest updates every 15 minutes.</p>
<h2>In plain words</h2>
${table('tech-read', readCols, readRows, { sortable: false })}
<p class="muted">Hour, day and week lined up: ALGO <strong>${esc(sayLined(rd.lined))}</strong> · Bitcoin <strong>${esc(sayLined(btcLined))}</strong></p>
${tk.charts ? technicalsCharts(tk.charts, meta.now) : ''}
<details class="fold"><summary>The numbers behind it</summary>
<h2>ALGO's range</h2>
${table('tech-windows', winCols, winRows, { sortable: false, rowKey: (x) => x.window })}
<h2>ALGO's indicators</h2>
${table('tech-indicators', indCols, indRows, { sortable: false })}
<h2>Momentum and volatility</h2>
${table('tech-moves', moveCols, moveRows, { sortable: false })}
</details>
${vsRows.length ? `<h2>ALGO against Bitcoin</h2>
${table('tech-versus', vsCols, vsRows, { sortable: false })}` : ''}
${actRows.length ? `<h2>Activity</h2>
${table('tech-activity', actCols, actRows, { sortable: false })}` : ''}
<h2>Every coin</h2>
${table('tech-coins', peerCols, peer, { sorted: { key: 'rank', dir: 'ascending' }, rowKey: (x) => x.id, star: (x) => `m:${x.id}` })}
</div>
${howFold(`<p>Where ALGO's price sits in its range, from the last hour to all time, with RSI, moving averages, MACD, Bollinger bands (20 closes, 2 standard deviations), ATR (14) and volume. Measurements, not signals. Every reading, cutoff and source is explained on <a href="../methodology/index.html">Method</a>.</p>
<p>Candles from Binance, or Coinbase for coins Binance doesn't list (with older days from Gate.io where the exchange listed the coin more recently). ALGO's history starts ${esc(algo.since)}${algo.complete ? '' : ' (older candles are still being read)'}.</p>`)}
<p class="downloads">Download: <a href="../data/technicals.json">JSON</a>${tk.charts ? ' · <a href="../data/technicals-charts.json">chart data (JSON)</a>' : ''}</p>`;
  return page({ title: 'Technicals · ALGO Tables', description: "ALGO's price against its highs and lows from the last hour to all time, with RSI and moving averages.", depth: 1, active: 'Technicals', body, meta });
}
function technicalsPendingPage({ meta }) {
  return page({ title: 'Technicals · ALGO Tables', description: "ALGO's price against its highs and lows.", depth: 1, active: 'Technicals', body: '<h1>Technicals</h1>\n<p class="lede">The first candles are being read; this page fills in over the next few collector runs.</p>', meta });
}

// Lending on Folks Finance: what each pool holds and charges, and who owes the most.
function lendingPage({ g, tokens, meta, parts = false }) {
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
    { key: 'stableRate', label: 'Stable rate', num: true, fmt: (v) => (v == null ? '—' : pct(v, 2)) },
  ];
  const t = g.totals;
  const days = g.history.slice(-90);
  const mark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  const cash = (v) => `$${compact(v)}`;
  const historyHtml = days.length >= 3
    ? `<h2>Over time</h2>
${days[days.length - 1].borrowed >= days[0].borrowed ? barChart({ rows: days, value: (d) => d.borrowed, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ${cash(d.borrowed)} borrowed of ${cash(d.deposits)} deposited`, aria: 'Dollars borrowed each day', fmt: cash, caption: "Dollars borrowed from the pools, one snapshot a day. It moves with ALGO's price as well as with borrowing, since most of it is valued in ALGO." }) : ''}
${table('lending-days', [{ key: 'day', label: 'Day (UTC)' }, { key: 'deposits', label: 'Deposited', num: true, fmt: (v) => `$${n0(v)}` }, { key: 'borrowed', label: 'Borrowed', num: true, fmt: (v) => `$${n0(v)}` }, { key: 'loans', label: 'Open loans', num: true, fmt: n0 }], [...g.history].reverse().slice(0, 60), { sorted: { key: 'day', dir: 'descending' } })}`
    : '<h2>Over time</h2>\n<p class="muted">A snapshot is kept each day; charts appear once there are three.</p>';
  const st = g.stables;
  const sdays = st?.history.slice(-90) ?? [];
  const stablesHtml = st?.coins.length
    ? `<h2>USDC on Algorand</h2>
${table('lending-stables', [
      { key: 'unit', label: 'Stablecoin', html: (x) => link({ id: x.id, name: x.name, unit: x.unit }), sort: (x) => x.unit },
      { key: 'supply', label: 'In circulation', num: true, fmt: (v) => `$${n0(v)}` },
      { key: 'change7d', label: '7 days', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)) },
      { key: 'change30d', label: '30 days', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)) },
      { key: 'inFolks', label: 'Deposited in Folks Finance', num: true, fmt: (v) => (v == null ? '—' : `$${n0(v)}`) },
      { key: 'share', label: 'Share lent out', num: true, fmt: (v) => (v == null ? '—' : pct(v, 1)) },
    ], st.coins, { sorted: { key: 'supply', dir: 'descending' } })}
${sdays.length >= 3 ? (sdays[sdays.length - 1].total >= sdays[0].total ? barChart({ rows: sdays, value: (d) => d.total, xLabel: mark, tip: (d) => `${dayLabel(d.day)}: ${cash(d.total)} of USDC in circulation`, aria: 'USDC in circulation each day', fmt: cash, caption: 'USDC in circulation, one reading a day. It is worth a dollar each, so no price is needed.' }) : '') : '<p class="muted">A reading is kept each day; the chart appears once there are three.</p>'}
<p class="muted">Circulating means issued and not held in reserve. How it's counted is on <a href="${r}methodology/index.html">Method</a>.</p>`
    : '';
  if (parts) return `<div class="lend-stats"><span><strong>${usd(t.deposits)}</strong> deposited</span><span><strong>${usd(t.borrowed)}</strong> put to work</span><span><strong>${pct(t.utilisation, 0)}</strong> utilisation</span><span><strong>${n0(g.loans)}</strong> open loans</span></div>\n${stablesHtml}\n<h2>Pools</h2>\n${table('lending-pools', columns, g.rows, { sorted: { key: 'borrowed', dir: 'descending' } })}\n${historyHtml}\n<p class="muted">Rates are yearly. ${t.unpriced ? `${n0(t.unpriced)} ${plural(t.unpriced, 'pool')} without an oracle price ${t.unpriced === 1 ? 'is' : 'are'} not valued. ` : ''}Download: <a href="${r}data/lending.json">JSON</a></p>`;
  return '';
}

// Compare: what a payment costs and how long it takes, on Algorand and next to other chains and the banks.
const sayTime = (sec) => (sec < 60 ? `${sec < 10 ? n1(sec) : n0(Math.round(sec))} seconds` : sec < 3600 ? `${n0(Math.round(sec / 60))} minutes` : `${n0(Math.round(sec / 3600))} ${Math.round(sec / 3600) === 1 ? 'hour' : 'hours'}`);
function comparePage({ c, meta }) {
  // Chains that fix their next block maker ahead of time, so it can be aimed at before it acts.
  const knownAhead = new Set(['ethereum', 'solana']);
  const algo = c.chains.find((x) => x.id === 'algorand');
  const eur = c.corridors[0];
  // The headline compares against the cheapest row of the table, whichever currency that is.
  const best = c.corridors.reduce((a, b) => (!a || b.low < a.low ? b : a), null);
  const pq = c.postQuantum;
  const [mine, ...rest] = piecesLive(pq);
  const checked = new Date(`${pq.checked}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const stats = [
    // The headline claim stands only while Algorand has more pieces live than every other chain here.
    rest.every((x) => x.live < mine.live) ? ['Leading the way', 'Post-quantum security', `among ${joinAnd(pq.chains)}`] : ['Live', 'Post-quantum accounts, today', 'on Algorand\'s main network'],
    [feeUsd(algo.feeUsd), 'To send, signed post-quantum', `${n4(algo.fee)} ALGO with Falcon-1024`],
    [algo.finalSeconds ? `${n1(algo.finalSeconds)} s` : '—', 'Until final', 'every block is final the moment it lands, and its maker stays secret until it proposes'],
    [best ? `${feeUsd(algo.feeUsd)} vs $${n1(best.low)}+` : '—', `To send $${n0(best?.send ?? 500)} abroad`, best ? 'network fee on Algorand, against the cheapest bank or app today' : ''],
  ];
  // One cell of the post-quantum table: what state the piece is in, and a short note or target date under it.
  const state = (k) => (row) => `<span class="pq pq-${row[k][0].toLowerCase().replace(/ /g, '-')}">${esc(row[k][0])}</span>${row[k][1] ? `<span class="muted sub">${esc(row[k][1])}</span>` : ''}`;
  const rank = ['Live', 'Planned', 'Research', 'Proposal', 'None found', 'No', 'Not needed'];
  const pqCols = [
    { key: 0, label: 'Piece', html: (row) => `${esc(row[0])}${row[0] === 'Crypto agility' ? '<span class="muted sub">new scheme, old key retired, same address</span>' : ''}`, sort: (row) => row[0] },
    ...pq.chains.map((label, i) => ({ key: i + 1, label, html: state(i + 1), sort: (row) => rank.indexOf(row[i + 1][0]) })),
  ];
  const columns = [
    { key: 'name', label: 'Chain', html: (x) => (x.id === 'algorand' ? `<strong>${esc(x.name)}</strong>` : esc(x.name)), sort: (x) => x.name },
    { key: 'feeUsd', label: 'Cost of a payment', num: true, fmt: feeUsd },
    { key: 'finalSeconds', label: 'Time to final', num: true, fmt: (v) => (v ? sayTime(v) : '—') },
    { key: 'nextMaker', label: 'Next block maker', html: (x) => esc(x.nextMaker ?? '—'), sort: (x) => x.nextMaker ?? '' },
    { key: 'times', label: 'Algorand is', html: (x) => (x.id === 'algorand' ? '' : [x.feeUsd > algo.feeUsd * 1.5 ? `${n0(Math.floor(x.feeUsd / algo.feeUsd))}× cheaper` : '', algo.finalSeconds && x.finalSeconds > algo.finalSeconds * 1.5 ? `${n0(Math.floor(x.finalSeconds / algo.finalSeconds))}× faster to final` : '', knownAhead.has(x.id) ? 'harder to attack in advance' : ''].filter(Boolean).join(', ')), sort: (x) => x.feeUsd },
  ];
  const cCols = [
    { key: 'word', label: 'Sending $' + n0(eur?.send ?? 500) + ' to', html: (x) => esc(x.word), sort: (x) => x.word },
    { key: 'low', label: 'Cheapest', num: true, fmt: (v) => `$${n1(v)}` },
    { key: 'high', label: 'Dearest', num: true, fmt: (v) => `$${n1(v)}` },
    { key: 'providers', label: 'Banks and apps compared', num: true, fmt: n0 },
  ];
  const body = `
${pageHero('COMPARE · POST-QUANTUM, FEES, SPEED', 'Compare', 'Post-quantum readiness, fees and speed, next to Bitcoin, Ethereum and Solana.', stats)}
<h2>Post-quantum, piece by piece</h2>
${table('compare-pq', pqCols, pq.pieces)}
<p class="muted">Checked ${checked}. Dates are targets.</p>
<h2>Cost and speed</h2>
${table('compare-chains', columns, c.chains, { sorted: { key: 'feeUsd', dir: 'ascending' } })}
${c.corridors.length ? `<h2>Banks and apps</h2>
${table('compare-banks', cCols, c.corridors, { sorted: { key: 'low', dir: 'ascending' } })}
` : ''}
${howFold(`<ul>
<li><strong>Accounts</strong>: your funds can be held by a key a quantum computer isn't expected to break.</li>
<li><strong>Crypto agility</strong>: an account can change its kind of signature, keep its address, and the old key stops working.</li>
<li><strong>History proofs</strong>: signed records of the chain that other systems can check.</li>
<li><strong>Block votes</strong> and <strong>choosing who makes blocks</strong>: how the network agrees. Bitcoin uses mining for this, not signatures.</li>
</ul>
<p>Connections between nodes aren't part of this table.</p>
<p>Checked by hand against ${joinAnd(pq.sources.map(([n, u]) => `<a href="${u}" rel="noopener">${n}'s</a>`))} published pages. How the fees and times are made is on <a href="../methodology/index.html">Method</a>.</p>
${c.corridors.length ? `<p>Bank and app costs are fee and exchange-rate margin together, from Wise's public comparison of ${n0(Math.max(...c.corridors.map((x) => x.providers)))} providers. Moving money into and out of USDC costs something at each end, so the fair comparison is with the network fee: ${feeUsd(algo.feeUsd)}.</p>` : ''}`)}
<p class="downloads">Download: <a href="../data/compare.json">JSON</a></p>`;
  return page({ title: 'Compare · ALGO Tables', description: 'What a payment costs and how long it takes on Algorand, Bitcoin, Ethereum and Solana, and what banks and transfer apps charge to send money abroad.', depth: 1, active: 'Compare', body, meta });
}

// Builders: Algorand projects in the open on GitHub.
function buildersPage({ b, meta }) {
  const stats = [
    [n0(b.updated30), 'Projects updated this month', 'on GitHub, tagged algorand'],
    ...(b.new30 ? [[n0(b.new30), 'New this month', 'started in the last 30 days']] : []),
    ...(b.new365 ? [[n0(b.new365), 'New this year', 'started in the last 12 months']] : []),
    ...(b.total ? [[n0(b.total), 'Projects in all', 'open source, tagged algorand']] : []),
  ];
  const columns = [
    { key: 'name', label: 'Project', html: (x) => `<a href="${esc(x.url)}" rel="noopener">${esc(x.name)}</a>${x.description ? `<span class="muted sub">${esc(x.description)}</span>` : ''}`, sort: (x) => x.name },
    { key: 'stars', label: 'Stars', num: true, fmt: n0 },
    { key: 'pushed', label: 'Last update', num: true, fmt: (v) => esc(v) },
  ];
  const teamColumns = [
    { key: 'name', label: 'Team', html: (x) => `<a href="${esc(x.url)}" rel="noopener">${esc(x.name)}</a>`, sort: (x) => x.name },
    { key: 'updated30', label: 'Projects updated this month', num: true, fmt: n0 },
    { key: 'total', label: 'Public projects', num: true, fmt: n0 },
  ];
  const body = `
${pageHero('BUILDERS · IN THE OPEN', 'Builders', 'Algorand projects on GitHub: how many were updated this month, and who is shipping.', stats)}
${b.teams.length ? `<h2>Teams</h2>\n${table('builders-teams', teamColumns, b.teams, { sorted: { key: 'updated30', dir: 'descending' } })}` : ''}
${b.top.length ? `<h2>Busiest this month</h2>\n${table('builders-top', columns, b.top, { sorted: { key: 'stars', dir: 'descending' } })}` : ''}
${howFold(`<p>${n0(b.updated30)} open-source projects tagged algorand were updated on GitHub in the last 30 days. Teams: ${joinAnd(b.teams.map((t) => esc(t.name)))}, all their public projects that aren't forks or archived.</p>`)}
<p class="downloads">Download: <a href="../data/builders.json">JSON</a></p>`;
  return page({ title: 'Builders · ALGO Tables', description: 'Open-source projects tagged algorand on GitHub: how many were updated this month and the busiest ones.', depth: 1, active: 'Builders', body, meta });
}

// DeFi on Algorand, counted from the protocols themselves.
function defiPage({ d, meta }) {
  const cash = (v) => `$${compact(v)}`;
  const gr = (v) => (v > 0 ? `up ${pct(v, 0)}` : '');
  const mark = (x, i) => (x.day.endsWith('-01') || i === 0 ? dayLabel(x.day) : '');
  // A history is charted only when it ends higher than it began; otherwise the headline figure stands alone.
  const chart = (rows, aria, what, caption) => (rows.length >= 3 && rows[rows.length - 1].value >= rows[0].value
    ? barChart({ rows, value: (x) => x.value, xLabel: rows.length <= 31 ? (x, i) => (i % 7 === 0 ? dayLabel(x.day) : '') : mark, tip: (x) => `${dayLabel(x.day)}: ${cash(x.value)} ${what}`, aria, fmt: cash, caption })
    : '');
  const stats = [
    [d.tvl ? cash(d.tvl) : '—', 'Locked in DeFi', gr(d.tvlGrowth.d30) ? `${gr(d.tvlGrowth.d30)} in 30 days` : ''],
    [d.stable ? cash(d.stable) : '—', 'USDC on Algorand'],
    [d.protocolCount ? n0(d.protocolCount) : '—', 'Protocols with funds on Algorand'],
    [d.algo?.rank ? `#${n0(d.algo.rank)}` : '—', 'ALGO by market cap', d.algo?.cap ? `${cash(d.algo.cap)} market cap` : ''],
  ];
  const columns = [
    { key: 'name', label: 'Protocol', html: (x) => (x.url ? `<a href="${esc(x.url)}" rel="noopener">${esc(x.name)}</a>` : esc(x.name)), sort: (x) => x.name },
    { key: 'category', label: 'Kind', fmt: (v) => (v ? esc(v) : '—') },
    { key: 'tvl', label: 'Locked on Algorand', num: true, fmt: (v) => `$${n0(v)}` },
  ];
  const tvlChart = dayRanges(d.tvlSeries ?? [], (rows) => chart(rows, 'Value locked in Algorand DeFi each day', 'locked in Algorand DeFi', `Value locked in the protocols listed below, one reading a day.`), 'defi');
  const body = `
${pageHero('DEFI · VALUE LOCKED', 'DeFi', 'Real money working on Algorand: the value locked in its protocols, the dollars moving as stablecoins and the apps that hold them.', stats)}
${tvlChart ? `<h2>Value locked</h2>\n${tvlChart}` : ''}
${d.protocols.length ? `<h2>Protocols</h2>\n${table('defi-protocols', columns, d.protocols, { sorted: { key: 'tvl', dir: 'descending' } })}` : ''}
${howFold(`<p>${cash(d.tvl)} locked across ${n0(d.protocolCount)} protocols, counted from the protocols themselves. Values are US dollars. Only protocols whose figure can be read from their own contracts or API are listed.</p>`)}
<p class="downloads">Download: <a href="../data/defi.json">JSON</a></p>`;
  return page({ title: 'DeFi · ALGO Tables', description: 'Value locked in Algorand DeFi, counted from the protocols themselves: Réti, xALGO, tALGO, Folks Finance, Tinyman, Pact, Alpha Arcade, Lofty, Haystack and Myth Finance.', depth: 1, active: 'DeFi', body, meta });
}

// Earn: the ways to earn that Haystack can do, each rate measured here, each row ending at Haystack.
// The pool table, the same on Earn and on a token's page: pool, exchange, yearly rate, TVL, button.
// href(row) is where the pool's name goes, if it has a page.
// A small button beside a table's numbers. On phones only its first word shows ("Earn ↗"), so the names keep their room.
const smallBuy = (href, label) => {
  const [first, ...rest] = String(label).split(' ');
  return `<a class="buy small" href="${esc(href)}" rel="noopener" target="_blank" aria-label="${esc(label)}">${esc(first)}${rest.length ? `<span class="rest"> ${esc(rest.join(' '))}</span>` : ''}<span aria-hidden="true">↗</span></a>`;
};
const poolButton = (r) => (r.url ? smallBuy(r.url, r.cta ?? 'Earn on Haystack') : '');
const poolHref = (r, root) => (r.provider === 'Lofty' ? (r.asset ? `${root}token/${r.asset}/` : null) : r.addr ? `${root}pool/${r.addr}/` : null);
const poolColumns = (root) => [
  { key: 'name', label: 'Pool', html: (r) => { const h = poolHref(r, root); return `${h ? `<a class="tok" href="${esc(h)}">${esc(r.name)}</a>` : `<strong>${esc(r.name)}</strong>`}${r.sub ? `<span class="muted sub">${esc(r.sub)}</span>` : ''}`; }, sort: (r) => r.name },
  { key: 'provider', label: 'Exchange' },
  { key: 'rate', label: 'Yearly rate', num: true, html: (r) => (r.rate > 0 ? `${pct(r.rate, 1)}<span class="muted sub">${esc(r.how ?? '')}</span>` : `—<span class="muted sub">${esc(r.how ?? '')}</span>`), value: (r) => r.rate ?? -1 },
  { key: 'usd', label: 'TVL', num: true, html: (r) => (r.usd > 0 ? mvUsd(r.usd) : '—') },
  { key: 'go', label: '', html: poolButton, sort: () => 0 },
];

function earnPage({ y, meta, lend = '', pages = new Set() }) {
  const cash = (v) => `$${compact(v)}`;
  const go = (x) => smallBuy(x.url, x.cta ?? 'Earn on Haystack');
  const stats = [
    [pct(y.best.rate, 1), 'Top rate, pools of $100K+', `${y.best.name} on ${y.best.provider}`],
    [String(y.ways), 'Ways to earn', 'stake, lend and pools'],
    [mvUsd(y.usd, 'c'), 'Earning in these'],
  ];
  const columns = (what) => [
    { key: 'name', label: what, html: (x) => `${x.asset != null && (x.asset === 0 || pages.has(Number(x.asset))) ? `<a class="tok" href="../token/${x.asset}/">${esc(x.name)}</a>` : `<strong>${esc(x.name)}</strong>`}${x.asset != null ? hayBadge(x.asset) : ''}<span class="muted sub">${esc(x.provider)}</span>`, sort: (x) => x.name },
    { key: 'rate', label: 'Yearly rate', num: true, html: (x) => `${pct(x.rate, 1)}<span class="muted sub">${esc(x.how)}</span>` },
    { key: 'usd', label: 'TVL', num: true, html: (x) => mvUsd(x.usd) },
    { key: 'go', label: '', html: go, sort: () => 0 },
  ];
  const notes = [];
  const section = (id, title, blurb, rows, what) => (rows.length ? (notes.push([title, blurb]), `<h2>${title}</h2>\n${table(id, columns(what), rows, { sorted: { key: 'rate', dir: 'descending' }, star: (x) => `e:${x.provider}|${x.name}` })}`) : '');
  const alphaUrl = (x) => (x.slug ? `https://www.alphaarcade.com/market/${x.slug}` : 'https://www.alphaarcade.com');
  const rewardCols = [
    { key: 'title', label: 'Market', html: (x) => `${x.page ? `<a class="tok" href="../prediction/${x.page}/">${esc(x.title)}</a>` : x.slug ? `<a class="tok" href="${esc(alphaUrl(x))}" rel="noopener" target="_blank">${esc(x.title)}</a>` : `<strong>${esc(x.title)}</strong>`}<span class="muted sub">Alpha Arcade${x.end ? ` · closes ${utc(x.end).slice(0, 10)}` : ''}</span>`, sort: (x) => x.title },
    { key: 'usdcDay', label: 'USDC a day', num: true, fmt: (v) => (v > 0 ? `$${n0(v)}` : '—') },
    { key: 'alphaDay', label: 'ALPHA a day', num: true, fmt: (v) => (v > 0 ? n0(v) : '—') },
    { key: 'go', label: '', html: (x) => smallBuy(alphaUrl(x), 'Earn on Alpha Arcade'), sort: () => 0 },
  ];
  const rewardsSection = y.rewards?.length ? (notes.push(['Market making', "Alpha Arcade pays for resting orders near a market's midpoint. These are the biggest daily reward pools, as Alpha lists them: pools shared by those who qualify, not a yearly rate."]), `<h2>Market making</h2>\n${table('earn-rewards', rewardCols, y.rewards, { sorted: { key: 'usdcDay', dir: 'descending' } })}`) : '';
  const body = `
${pageHero('EARN · MEASURED', 'Earn', 'Stake, lend and provide liquidity on Algorand, with every rate measured.', stats)}
${section('earn-stake', 'Stake', 'Put ALGO, HAY or ALPHA to work. ALGO\'s rate is what stakers were actually paid over 30 days, after the provider\'s fee; HAY and ALPHA stakers share the USDC fees their platform takes in.', y.stake, 'Asset')}
${section('earn-lending', 'Lend', 'Deposit and earn from borrowers. The rate is the pool\'s own, read from the chain. Where Folks Finance has a second, isolated pool for an asset, it is listed separately.', y.lending, 'Asset')}
${lend ? `<details class="fold"><summary>Folks Finance in full: borrowing, USDC and history</summary>\n${lend}\n</details>` : ''}
${y.pools.length ? `<h2>Pools</h2>\n${(notes.push(['Pools', 'Provide liquidity and earn the trading fees. The rate is last week\'s fees as a yearly rate (Lofty\'s own 30-day rate for its property pools), plus the farm rate where a Pact pool has a live farm (the same total Haystack shows).']), '')}<input id="pool-search" class="search" type="search" placeholder="Find a pool" aria-label="Find a pool: pair, exchange or property" data-filter="earn-pools" autocomplete="off">\n${table('earn-pools', poolColumns('../'), y.pools, { sorted: { key: 'rate', dir: 'descending' }, rowKey: (r) => String(r.addr ?? r.poolId), star: (r) => `l:${r.addr ?? r.poolId}` })}` : ''}
${rewardsSection}
${howFold(`${['Stake', 'Lend', 'Pools', 'Market making'].map((t) => notes.find((n) => n[0] === t)).filter(Boolean).map(([t, text]) => `<p><strong>${t}.</strong> ${text}</p>`).join('\n')}\n<p>Staking and lending are listed from $10K in them, Pact's single-token farms from $1K, pools from $5K, and Lofty's property pools from $500 on the USD side. Other ways to stake ALGO are on the <a href="../stake/">Stake page</a>.</p>`, 'How these rates are measured')}
<p class="downloads">Rates move with activity and are not a promise. Download: <a href="../data/earn.json">JSON</a></p>`;
  return page({ title: 'Earn · ALGO Tables', description: 'Where to earn on Algorand: staking, lending, liquidity pools and market making, with each rate measured and a button to earn it.', depth: 1, active: 'Earn', body, meta });
}

// One pool: the numbers behind its Earn row, the tokens in it, and where to earn on it.
// A pool's record in the farm reward vote: a chart of votes and of voters, who is voting now, and every cycle.
function poolVotes(addr) {
  if (!GOV) return '';
  const all = [...GOV.farm].reverse().map((v) => ({ v, row: v.rows.find((x) => x.pool === addr) }));
  const first = all.findIndex((a) => a.row);
  if (first < 0) return '';
  const rows = all.slice(first).map(({ v, row }) => ({ cycle: v.cycle, start: v.start, partial: v.open, power: row?.power ?? 0, share: row?.share ?? 0, voters: row?.voters ?? 0 }));
  const latest = GOV.farm[0];
  const now = latest.rows.find((x) => x.pool === addr);
  const tip = (x) => `Cycle ${x.cycle}${x.partial ? ' (open)' : ''}, ${day(x.start)}: ${n0(x.power)} votes (${(x.share * 100).toFixed(2)}%), ${n0(x.voters)} ${x.voters === 1 ? 'voter' : 'voters'}`;
  const every = Math.ceil(rows.length / 12);
  const chart = (value, what) => barChart({ rows, value, xLabel: (x, i) => (i % every === 0 ? String(x.cycle) : ''), tip, aria: `${what} for this pool in each farm vote cycle`, caption: `${what} by cycle.` });
  return `<h2>Farm reward votes</h2>
${rows.length > 1 ? `${chart((x) => x.power, 'Votes')}\n${chart((x) => x.voters, 'Voters')}` : ''}
${now ? `<h3>Voting for it ${latest.open ? 'now' : `in cycle ${latest.cycle}`}</h3>
${table('pool-voters', [
    { key: 'address', label: 'Account', html: (h) => whoLink(h.address, GOV.voters, '../../'), sort: (h) => GOV.voters[h.address]?.name ?? h.address },
    { key: 'power', label: 'Votes', num: true, fmt: n0 },
    { key: 'share', label: "Share of the pool's votes", num: true, fmt: (s) => `${(s * 100).toFixed(2)}%` },
  ], now.who.map(([address, power]) => ({ address, power, share: now.power ? power / now.power : 0 })), { sorted: { key: 'power', dir: 'descending' } })}` : `<p class="muted">No votes for this pool in cycle ${latest.cycle}.</p>`}
<details class="fold"><summary>Every cycle</summary>
${table('pool-cycles', [
    { key: 'cycle', label: 'Cycle', num: true, html: (x) => `<a href="../../governance/${x.cycle === latest.cycle ? '' : `cycle/${x.cycle}/`}index.html">${x.cycle}</a>` },
    { key: 'start', label: 'Opened', fmt: day },
    { key: 'power', label: 'Votes', num: true, fmt: n0 },
    { key: 'share', label: 'Vote %', num: true, fmt: (s) => `${(s * 100).toFixed(2)}%` },
    { key: 'voters', label: 'Voters', num: true, fmt: n0 },
  ], [...rows].reverse(), { sorted: { key: 'cycle', dir: 'descending' } })}
</details>`;
}

function poolPage({ x, pages, meta }) {
  const info = POOLS.pools[x.addr];
  const tokenLink = (id) => {
    const name = esc(unitOfAsset(id));
    return Number(id) === 0 || pages.has(Number(id)) ? `<a class="tok" href="../../token/${Number(id)}/">${name}</a>` : `<a class="tok" href="${lora.asset(id)}">${name}</a>`;
  };
  const tiles = [
    x.rate > 0 ? tile('Yearly rate', pct(x.rate, 1), x.how ?? '') : '',
    x.fees > 0 ? tile('From fees', pct(x.fees, 1), 'trading fees, yearly') : '',
    x.farm > 0 ? tile('From the farm', pct(x.farm, 1), "the exchange's published farm rate") : '',
    tile('TVL', mvUsd(x.usd), 'what the pool holds'),
  ].join('');
  const hold = HOLD[x.addr];
  const holdersHtml = hold ? `<h2>Biggest liquidity providers</h2>
${table('pool-holders', [
    { key: 'address', label: 'Account', html: (h) => (h.burned ? '<strong>Burned</strong><span class="muted sub">sent to the burn address</span>' : accountLink(h.address, null, '../../')), sort: (h) => h.address },
    { key: 'share', label: 'Share of the pool', num: true, fmt: (v) => (v < 0.01 ? '<1%' : pct(v, 1)) },
    { key: 'worth', label: 'Worth', num: true, html: (h) => (h.worth > 0 ? mvUsd(h.worth) : '—') },
  ], hold.holders.map((h) => ({ ...h, worth: h.share * x.usd })), { sorted: { key: 'share', dir: 'descending' } })}
${howFold('<p>Accounts holding at least 1% of the pool\'s liquidity tokens, read once a day. Tokens staked in a farm or held by a contract count for that contract\'s account. The pool\'s own account is left out.</p>')}` : '';
  const body = `
<p class="crumbs"><a href="../../earn/">Earn</a></p>
<div class="title-row"><h1>${esc(x.name)}</h1>${pageStar(`l:${x.addr}`)}${poolButton({ ...x, url: x.url })}</div>
<p class="subhead muted">${esc(x.provider)} pool · ${short(x.addr)}</p>
<div class="tiles">${tiles}</div>
${holdersHtml}
${poolVotes(x.addr)}
${info ? `<p>Holds ${tokenLink(info[1])} and ${tokenLink(info[2])}. Its account is on <a href="${accountHref(x.addr, '../../')}">its account page</a> and <a href="${lora.account(x.addr)}">Lora</a>.</p>` : ''}
${howFold(`<p>${x.rate > 0 ? `The rate is last week's fees as a yearly rate${x.farm > 0 ? ', plus the farm rate the exchange publishes' : ''}. Rates move with activity and are not a promise.` : 'No yearly rate here: the pool earned no fees this week, or it is a concentrated pool, whose yield depends on the range chosen.'}</p>`)}`;
  return page({ title: `${x.name} (${x.provider}) · ALGO Tables`, description: `${x.name} on ${x.provider}: its TVL and where to earn on it.`, depth: 2, active: 'Earn', body, meta });
}

// Properties: tokenised rental property on Algorand (Lofty). Each property is an Algorand token, so the pages work like token pages.
// Lofty's own listings and pools; the figures are Lofty's.
const loftyHome = (x) => (x.slug ? `https://www.lofty.ai/property_deal/${encodeURI(x.slug)}` : 'https://www.lofty.ai');
const loftyPool = (x) => (x.poolId ? `https://amm.lofty.ai/deposit/${x.poolId}` : null);
function propertiesPage({ l, meta }) {
  const cash = (v) => `$${compact(v)}`;
  const stats = [
    [n0(l.properties), 'Properties', 'each one an Algorand token'],
    [cash(l.invested), 'Total investment', 'as Lofty lists it'],
    [cash(l.monthlyRent), 'Rent a month', 'as Lofty lists it'],
    l.medianYield > 0 ? [`${n1(l.medianYield)}%`, 'Median projected rental yield', "Lofty's projection"] : null,
    l.medianAvgYield > 0 ? [`${n1(l.medianAvgYield)}%`, 'Median average rental yield', "Lofty's all-time average per property"] : null,
    l.rows.some((x) => x.zest > 0) ? [n0(l.rows.filter((x) => x.zest > 0).length), 'With a Zillow estimate', "not every property is on Zillow"] : null,
    l.poolUsd > 0 ? [cash(l.poolUsd), 'In trading pools', `${n0(l.pools)} pools`] : null,
  ].filter(Boolean);
  const columns = [
    { key: 'addr', label: 'Property', html: (x) => `${x.asset ? `<a class="tok" href="../token/${x.asset}/">${esc(x.addr ?? '—')}</a>` : `<strong>${esc(x.addr ?? '—')}</strong>`}<span class="muted sub">${esc([x.city, x.state].filter(Boolean).join(', '))}${x.type ? ` · ${esc(x.type)}` : ''}</span>`, sort: (x) => x.addr ?? '' },
    { key: 'price', label: 'Token price', num: true, fmt: (v) => (v > 0 ? `$${n2(v)}` : '—') },
    { key: 'backZillow', label: 'Zillow value per $1', num: true, fmt: (v) => (v != null ? `$${n2(v)}` : '—') },
    { key: 'yieldAtPrice', label: 'Yield at price', num: true, fmt: (v) => (v != null ? `${n1(v)}%` : '—') },
    { key: 'avgYield', label: 'Average yield', num: true, fmt: (v) => (v != null ? `${n1(v)}%` : '—')  },
    { key: 'curYield', label: 'Current yield', num: true, fmt: (v) => (v != null ? `${n1(v)}%` : '—') },
    { key: 'payMo', label: 'Cash flow a month', num: true, fmt: (v) => (v != null ? `$${n0(v)}` : '—') },
    { key: 'askTok', label: 'Tokens for sale', num: true, fmt: (v) => (v > 0 ? n0(v) : '—') },
    { key: 'invested', label: 'Total investment', num: true, fmt: (v) => (v > 0 ? `$${n0(v)}` : '—') },
    { key: 'zest', label: 'Zillow estimate', num: true, fmt: (v) => (v > 0 ? `$${n0(v)}` : '—') },
  ];
  const body = `
${pageHero('PROPERTIES · ON ALGORAND', 'Properties', 'Rental homes owned as Algorand tokens, each one paying its share of the rent.', stats)}
<input id="property-search" class="search" type="search" placeholder="Find a property" aria-label="Find a property: address, city or state" data-filter="properties" autocomplete="off">
${table('properties', columns, l.rows, { sorted: { key: 'invested', dir: 'descending' }, star: (x) => `h:${x.id}` })}
${l.unlisted ? `<h2>Not in Lofty's public feed</h2>
<p>${n0(l.unlisted.rows.length)} more property tokens made by Lofty's account on Algorand, with at least a tenth of the supply held outside its creator and reserve accounts, read on ${esc(l.unlisted.readOn)}. A token being held does not show that the property is still active. They are not counted in the totals above.</p>
${table('properties-unlisted', [
    { key: 'name', label: 'Property', html: (x) => `<a class="tok" href="../token/live/?id=${x.asset}">${esc(x.name)}</a><span class="muted sub">${esc(x.code)} · <a href="${lora.asset(x.asset)}">Lora</a></span>`, sort: (x) => x.name },
    { key: 'held', label: 'Tokens held', num: true, fmt: n0 },
    { key: 'share', label: 'Share of supply held', num: true, fmt: (v) => `${n0(v)}%` },
  ], [...l.unlisted.rows].sort((a, b) => b.held - a.held), { sorted: { key: 'held', dir: 'descending' } })}` : ''}
${howFold(`<p>Property details, rents and projected yields are Lofty's own figures, read from its public listings; a projection is not a promise. Average yield and current yield are the two figures on each property's own Lofty page${l.yieldReadOn ? `, read on ${esc(l.yieldReadOn)}` : ''}: the average over its whole life, and the current one, exactly as Lofty shows them. Gross rent yield is a year of rent over the total investment, calculated here. Token price is the lowest price anyone is asking right now (the price shown on Lofty's own page can be lower, because it follows trades). Tokens for sale counts every token on offer, at that price or higher. \"Value per $1\" is the home's value divided by its tokens, divided by that price: the value is Lofty's total investment or Zillow's estimate, and is not reduced for any loan on the property. Cash flow a month is what Lofty's own page shows under Financials, read by hand on the date above: its net monthly cash flow, or $0 when the home is not paying rent right now. Yield at price is that cash flow for a year, per token, over the token price. A loan on a property adds risk, a Zillow estimate can be well off, and a low price on only a few tokens is not a deal you can size up. Zillow estimates are Zillow's own, shown where the property is on Zillow. Pools are Lofty's liquidity pools, counted in dollars. Buy and sell at <a href="https://www.lofty.ai" rel="noopener" target="_blank">Lofty</a>.</p>`)}
<p class="downloads">Download: <a href="../data/properties.json">JSON</a></p>`;
  return page({ title: 'Properties · ALGO Tables', description: 'Tokenised rental property on Algorand: every Lofty property with its total investment, monthly rent and projected yield.', depth: 1, active: 'Properties', body, meta });
}

// The parts of a property that its token page shows: the facts, what it is, and its Lofty pool.
function propertyBits(x) {
  const poolUrl = loftyPool(x);
  const cap = (v) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : '');
  const tiles = [
    x.invested > 0 ? tile('Total investment', `$${compact(x.invested)}`, 'what Lofty raised for it') : null,
    x.rent > 0 ? tile('Rent a month', `$${n0(x.rent)}`, "Lofty's figure") : null,
    x.payMo != null ? tile('Cash flow a month', `$${n0(x.payMo)}`, x.notPaying ? 'not paying rent right now, per Lofty' : "Lofty's net monthly cash flow") : null,
    x.yieldPct > 0 ? tile('Projected rental yield', `${n1(x.yieldPct)}%`, 'a projection, a year') : null,
    x.avgYield != null ? tile('Average rental yield', `${n1(x.avgYield)}%`, "Lofty's figure, its whole life") : null,
    x.curYield != null ? tile('Current rental yield', `${n1(x.curYield)}%`, "Lofty's figure, current") : null,
    x.price > 0 ? tile('Token price', `$${n2(x.price)}`, x.askTok > 0 ? `${n0(x.askTok)} tokens for sale${x.askHi > x.price ? `, asking $${n2(x.price)} to $${n2(x.askHi)}` : ''}${x.bid > 0 ? `; best bid $${n2(x.bid)}` : ''}` : "the lowest price asked") : null,
    x.sharePct > 0 ? tile('One token is', `${Number(x.sharePct.toPrecision(2))}%`, 'of the property') : null,
    x.backLofty != null ? tile('Lofty value per $1', `$${n2(x.backLofty)}`, `$${n2(x.valLofty)} of total investment a token, behind $1`) : null,
    x.backZillow != null ? tile('Zillow value per $1', `$${n2(x.backZillow)}`, `$${n2(x.valZillow)} of Zillow estimate a token, behind $1`) : null,
    x.yieldAtPrice != null ? tile('Yield at today’s price', `${n1(x.yieldAtPrice)}%`, "Lofty's projected cash flow per token ÷ price") : null,
    x.rentVsZillow != null ? tile('Rent against Zillow', `${n0(x.rentVsZillow)}%`, "Lofty's rent ÷ Zillow's rent estimate") : null,
    x.gross > 0 ? tile('Gross rent yield', `${n1(x.gross)}%`, "a year's rent ÷ total investment") : null,
    x.zmulti ? tile('Zillow estimate', '—', 'a multi-family building: Zillow has no single estimate') : null,
    x.zest > 0 ? tile('Zillow estimate', `$${compact(x.zest)}`, (x.znote ? `${x.znote}. ` : '') + (x.sale > 0 ? `Lofty's price $${compact(x.sale)}` : "Zillow's figure")) : null,
    x.zrent > 0 ? tile('Zillow rent estimate', `$${n0(x.zrent)} a month`, x.rent > 0 ? `Lofty's rent $${n0(x.rent)}` : "Zillow's figure") : null,
    x.tokens > 0 ? tile('Tokens', n0(x.tokens), x.sold >= x.tokens ? 'all sold' : x.sold > 0 ? `${n0(x.sold)} sold` : '') : null,
  ].filter(Boolean).join('');
  const poolCols = [
    { key: 'name', label: 'Pool', html: () => `<strong>${esc(x.addr ?? 'Pool')}</strong><span class="muted sub">USD and this property's tokens</span>`, sort: () => 0 },
    { key: 'pool', label: 'TVL', num: true, fmt: (v) => (v > 0 ? `$${n0(v)}` : '—') },
    { key: 'apyUsd', label: 'Yearly rate, 30 days', num: true, fmt: (v) => (v > 0 ? pct(v, 1) : '—') },
    { key: 'go', label: '', html: () => smallBuy(poolUrl, 'Earn on Lofty'), sort: () => 0 },
  ];
  return {
    buy: `<a class="buy" href="${esc(loftyHome(x))}" rel="noopener" target="_blank">Buy on Lofty<span aria-hidden="true">↗</span></a>`,
    sub: `${esc([x.city, x.state].filter(Boolean).join(', '))}${x.type ? ` · ${esc(cap(x.type))}` : ''}${x.unit ? ` · ${esc(x.unit)}` : ''}`,
    facts: [x.beds > 0 ? `${n0(x.beds)} bed${x.beds === 1 ? '' : 's'}` : null, x.baths > 0 ? `${n1(x.baths).replace(/\.0$/, '')} bath${x.baths === 1 ? '' : 's'}` : null, x.sqft > 0 ? `${n0(x.sqft)} sqft` : null, x.built > 1700 ? `built ${x.built}` : null].filter(Boolean).join(' · '),
    intro: `A rental property owned through tokens on Algorand: each token is a share of it, and rent is paid to holders through Lofty.${x.zest > 0 ? ` Zillow's own estimates are shown beside Lofty's figures${x.zurl ? ` (<a href="${esc(x.zurl)}" rel="noopener" target="_blank">see it on Zillow</a>)` : ''}.` : ''}`,
    tiles,
    pool: poolUrl ? `<h2>Earn on it</h2>\n<p>Put USD and this property's tokens into Lofty's pool and earn trading fees. The rate is Lofty's own 30-day figure.</p>\n${table('property-pool', poolCols, [x], {})}` : '',
  };
}
// A property whose token has no activity page of its own gets this slimmer page at the same address, /token/<asset>/.
function propertyPage({ x, meta }) {
  const b = propertyBits(x);
  const body = `
<p class="crumbs"><a href="../../properties/">All properties</a></p>
<div class="title-row"><h1>${esc(x.addr ?? 'Property')}</h1>${pageStar(`h:${x.id}`)}${b.buy}</div>
<p class="subhead muted">${b.sub}</p>
${b.facts ? `<p class="muted">${b.facts}</p>` : ''}
${b.tiles ? `<div class="tiles">${b.tiles}</div>` : ''}
${b.pool}
${howFold(`<p>${b.intro}</p>\n<p>Figures are Lofty's, from its public listings. Projections are estimates, not promises. Token ASA ${x.asset}; its transactions are on <a href="${lora.asset(x.asset)}">Lora</a>.</p>`)}`;
  return page({ title: `${x.addr ?? 'Property'} · ALGO Tables`, description: `${x.addr ?? 'A property'}${x.city ? ` in ${x.city}` : ''}: a tokenised rental property on Algorand, with its rent, projected yield and Lofty pool.`, depth: 2, active: 'Properties', body, meta });
}

// ALGO's own page, at the same address as every token's: /token/0/. It gathers what the rest of the site holds on ALGO.
function algoPage({ mk, yields, meta }) {
  const row = mk?.rows?.find((x) => x.id === 'algorand');
  const where = mk ? WHERE_ALGO(mk) : [];
  const change = (w) => where.find((x) => x.window === w)?.change;
  const priceText = row?.price > 0 ? `$${row.price >= 1 ? row.price.toFixed(2) : row.price.toFixed(4)}` : null;
  const stakeRows = (yields?.stake ?? []).filter((x) => x.name === 'ALGO');
  const tiles = [
    priceText ? tile('Price', priceText, 'from Markets') : '',
    ok(change('24h')) ? tile('24 hours', arrowed(1)(change('24h')), 'in dollars') : '',
    stakeRows.length ? tile('Staking ALGO', `up to ${pct(Math.max(...stakeRows.map((x) => x.rate)), 1)}`, 'liquid staking, a year') : '',
  ].join('');
  const go = (href, title, what) => `<li><a href="../../${href}"><strong>${title}</strong></a> ${what}</li>`;
  const body = `
<p class="crumbs"><a href="../../tokens/index.html">All tokens</a></p>
<div class="title-row"><h1>ALGO</h1>${pageStar('m:algorand')}<a class="buy" href="https://hay.app/asset/0" rel="noopener" target="_blank">Buy or earn yield on Haystack<span aria-hidden="true">↗</span></a></div>
<p class="subhead muted">Algorand's native coin · asset 0</p>
<div class="tiles">${tiles}</div>
<h2>Everything on ALGO</h2>
<ul class="links">
${go('markets/', 'Markets', "ALGO's price against the biggest coins, from a day to five years.")}
${go('stake/', 'Stake', 'who proposes blocks and the ALGO staked.')}
${go('earn/', 'Earn', 'every way to earn with ALGO: staking, lending and pools.')}
${go(FLOW_PATH.ALGO, 'Flows', 'large ALGO payments, in and out of exchanges.')}
${go('accounts/', 'Accounts', 'look up any account and what it holds.')}
${go('quantum/', 'Quantum', 'where post-quantum rekeying stands.')}
</ul>
${poolsSection({ id: 0, unit: 'ALGO', name: 'ALGO' })}
<p class="links">Its transactions are on <a href="${lora.asset(0)}">Lora</a>.</p>`;
  return page({ title: 'ALGO · ALGO Tables', description: "ALGO, Algorand's native coin: its price, ways to stake and earn with it, and the pools it trades in.", depth: 2, active: 'Tokens', body, meta });
}

// Predictions: open Alpha Arcade markets, with the USDC in each, read from the chain.
const alphaMarketUrl = (x) => (x.slug ? `https://www.alphaarcade.com/market/${x.slug}` : 'https://www.alphaarcade.com');
const leader = (x) => {
  const top = (x.choices ?? []).filter((o) => o.p > 0).sort((a, b) => b.p - a.p)[0];
  if (top) return { label: top.title, p: top.p };
  return x.p > 0 ? { label: 'Yes', p: x.p } : null;
};
// Time left until a market closes, shared by both platforms' tables.
const timeLeft = (end) => { const s = Math.max(0, end - Math.floor(Date.now() / 1000)); return s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`; };
const leftCol = { key: 'left', label: 'Time left', html: (x) => timeLeft(x.end), value: (x) => x.end };

// Haystack's up-or-down markets on a price feed, from its public API. Same columns as the Alpha Arcade table.
function hayMarketsSection(h) {
  const px = (v, cur) => (v == null ? '—' : `${cur === 'USD' ? '$' : ''}${v >= 100 ? n0(v) : v >= 1 ? v.toFixed(2) : v.toPrecision(3)}${cur && cur !== 'USD' ? ` ${esc(cur)}` : ''}`);
  const lead = (x) => (x.yesShare == null ? null : x.yesShare >= 0.5 ? { p: x.yesShare, label: 'Higher' } : { p: 1 - x.yesShare, label: 'Lower' });
  const columns = [
    { key: 'feed', label: 'Market', html: (x) => `<a class="tok" href="../prediction/haystack-${encodeURIComponent(x.id)}/">${esc(x.feed || 'Market ' + x.id)} up or down</a><span class="muted sub">${px(x.startPrice, x.cur)} at the start, ${px(x.price, x.cur)} now</span>`, sort: (x) => x.feed },
    { key: 'p', label: 'Leading', num: true, html: (x) => { const l = lead(x); return l ? `${pct(l.p, 0)}<span class="muted sub">${l.label}</span>` : '—'; }, value: (x) => lead(x)?.p ?? 0 },
    { key: 'end', label: 'Closes', fmt: (v) => utc(v).slice(0, 10), value: (x) => x.end },
    leftCol,
    { key: 'usd', label: 'USDC in it', num: true, fmt: (v) => `$${v < 100 ? v.toFixed(2) : n0(v)}` },
    { key: 'go', label: '', html: (x) => smallBuy(`https://hay.app/pvp/${encodeURIComponent(x.id)}`, 'Trade on Haystack'), sort: () => 0 },
  ];
  return `<h2>Haystack</h2>\n${table('hay-markets', columns, h.rows, { sorted: { key: 'usd', dir: 'descending' } })}`;
}

function predictionsPage({ p, meta }) {
  const go = (x) => smallBuy(alphaMarketUrl(x), 'Trade on Alpha Arcade');
  const stats = [
    [n0((p.count || 0) + (p.hay?.count || 0)), 'Open markets', p.hay && p.count ? 'on Haystack and Alpha Arcade' : p.hay ? 'on Haystack' : 'on Alpha Arcade'],
    (p.soon || p.hay?.soon) ? [n0((p.soon || 0) + (p.hay?.soon || 0)), 'Closing this week'] : null,
    (p.usd || p.hay?.usd) ? [`$${compact((p.usd || 0) + (p.hay?.usd || 0))}`, 'USDC in them', p.hay && p.count ? 'on Haystack and Alpha Arcade' : null].filter(Boolean) : null,
    p.hay && p.count ? [n0(2), 'Platforms', 'Haystack and Alpha Arcade'] : null,
  ].filter(Boolean);
  const columns = [
    { key: 'title', label: 'Market', html: (x) => `<a class="tok" href="../prediction/${x.id}/">${esc(x.title)}</a>${x.options > 1 ? `<span class="muted sub">${n0(x.options)} options</span>` : ''}`, sort: (x) => x.title },
    { key: 'p', label: 'Leading', num: true, html: (x) => { const l = leader(x); return l ? `${pct(l.p, 0)}<span class="muted sub">${esc(l.label)}</span>` : '—'; }, value: (x) => leader(x)?.p ?? 0 },
    { key: 'end', label: 'Closes', fmt: (v) => utc(v).slice(0, 10), value: (x) => x.end },
    leftCol,
    { key: 'usd', label: 'USDC in it', num: true, fmt: (v) => `$${n0(v)}` },
    { key: 'go', label: '', html: go, sort: () => 0 },
  ];
  const body = `
${pageHero('PREDICTIONS · ON ALGORAND', 'Predictions', 'Markets on what happens next, settled on Algorand.', stats)}
${p.hay ? hayMarketsSection(p.hay) : ''}
${p.rows.length ? `<h2>Alpha Arcade</h2>\n${table('predictions', columns, p.rows, { sorted: { key: 'usd', dir: 'descending' } })}` : ''}
<p class="downloads">${p.hay ? `Haystack's markets are Haystack's own, from its public API: each asks whether a price will be higher or lower when its window ends, and the pool share is the split of money between the two sides, not a probability. They are read about every half hour. ` : ''}${p.rows.length ? `Markets are found on the chain from Alpha Arcade's market creator and counted by the USDC each one holds; the biggest ${n0(p.rows.length)} are listed. Links, odds and reward pools are Alpha Arcade's own, from its public market list. ` : ''}Download: <a href="../data/predictions.json">JSON</a></p>`;
  return page({ title: 'Predictions · ALGO Tables', description: 'Open prediction markets on Algorand: Alpha Arcade markets, with the USDC each one holds, read from the chain.', depth: 1, active: 'Predictions', body, meta });
}

// One Haystack market: its facts and where to trade it.
function hayMarketPage({ x, meta }) {
  const url = `https://hay.app/pvp/${encodeURIComponent(x.id)}`;
  const px = (v) => (v == null ? '—' : `${x.cur === 'USD' ? '$' : ''}${v >= 100 ? n0(v) : v >= 1 ? v.toFixed(2) : v.toPrecision(3)}${x.cur && x.cur !== 'USD' ? ` ${esc(x.cur)}` : ''}`);
  const lead = x.yesShare == null ? null : x.yesShare >= 0.5 ? { p: x.yesShare, label: 'Higher' } : { p: 1 - x.yesShare, label: 'Lower' };
  const name = `${x.feed || 'Market ' + x.id} up or down`;
  const tiles = [
    tile('USDC in it', `$${x.usd < 100 ? x.usd.toFixed(2) : n0(x.usd)}`, "Haystack's figure"),
    x.startPrice != null ? tile('Start price', px(x.startPrice), x.start ? utc(x.start) : '') : '',
    x.price != null ? tile('Price now', px(x.price), 'as of the last read') : '',
    tile('Closes', utc(x.end).slice(0, 10), timeLeft(x.end) + ' left'),
    lead ? tile('Leading', pct(lead.p, 0), lead.label) : '',
  ].join('');
  const body = `
<p class="crumbs"><a href="../../predictions/">All predictions</a></p>
<div class="title-row"><h1>${esc(name)}</h1><a class="buy" href="${esc(url)}" rel="noopener" target="_blank">Trade on Haystack<span aria-hidden="true">↗</span></a></div>
<p class="subhead muted">Prediction market on Haystack${x.cat ? ` · ${esc(x.cat)}` : ''}</p>
<div class="tiles">${tiles}</div>
${howFold(`<p>Each side of this market bets on whether the price is higher or lower when the window ends. The leading side is the one with more money behind it, which is a split of the pool, not a probability. Figures are Haystack's own, from its public API, read about every half hour. Odds are not a promise.</p>`)}`;
  return page({ title: `${name} · ALGO Tables`, description: `${name}: an open prediction market on Haystack, with what is in it and where to trade it.`, depth: 2, active: 'Predictions', body, meta });
}

// One prediction market: its facts, its options, and where to trade and earn on it.
function predictionPage({ x, meta }) {
  const url = alphaMarketUrl(x);
  const l = leader(x);
  const tiles = [
    tile('USDC in it', `$${n0(x.usd)}`, 'held by the market, from the chain'),
    x.vol > 0 ? tile('Traded', `$${n0(x.vol)}`, "Alpha Arcade's figure") : '',
    x.end ? tile('Closes', utc(x.end).slice(0, 10)) : '',
    l ? tile('Leading', pct(l.p, 0), l.label) : '',
  ].join('');
  const optCols = [
    { key: 'title', label: 'Option', html: (o) => `<strong>${esc(o.title)}</strong>`, sort: (o) => o.title },
    { key: 'p', label: 'Chance', num: true, fmt: (v) => (v > 0 ? pct(v, v < 0.1 ? 1 : 0) : '—') },
    { key: 'pays', label: 'Pays per $1 if right', num: true, value: (o) => (o.p >= 0.005 ? 1 / o.p : 0), fmt: (v) => (v > 0 ? `$${v < 10 ? v.toFixed(2) : n0(v)}` : '—') },
  ];
  const rewarded = x.usdcDay > 0 || x.alphaDay > 0;
  const body = `
<p class="crumbs"><a href="../../predictions/">All predictions</a></p>
<div class="title-row"><h1>${esc(x.title)}</h1><a class="buy" href="${esc(url)}" rel="noopener" target="_blank">Trade on Alpha Arcade<span aria-hidden="true">↗</span></a></div>
<p class="subhead muted">Prediction market on Alpha Arcade${x.options > 1 ? ` · ${n0(x.options)} options` : ''}</p>
<div class="tiles">${tiles}</div>
${x.choices?.length ? `<h2>Options</h2>\n${table('prediction-options', x.choices.some((o) => o.p > 0) ? optCols : optCols.slice(0, 1), x.choices, { sorted: x.choices.some((o) => o.p > 0) ? { key: 'p', dir: 'descending' } : { key: 'title', dir: 'ascending' } })}` : ''}
${rewarded ? `<h2>Earn on it</h2>\n<p>Alpha Arcade pays for resting orders near this market's midpoint: ${x.usdcDay > 0 ? `a reward pool of $${n0(x.usdcDay)} USDC a day` : ''}${x.usdcDay > 0 && x.alphaDay > 0 ? ' and ' : ''}${x.alphaDay > 0 ? `${n0(x.alphaDay)} ALPHA a day` : ''}, shared by those who qualify. It is a pool, not a yearly rate. <a class="buy small" href="${esc(url)}" rel="noopener" target="_blank">Earn on Alpha Arcade<span aria-hidden="true">↗</span></a></p>` : ''}
${howFold(`<p>USDC held is read from the chain; links, odds, trading volume and reward pools are Alpha Arcade's own. \"Pays per $1 if right\" is a dollar divided by the listed chance: what a share bought at that chance pays out if the option wins, before any gap between the buying and selling price. A low chance pays a lot because it is less likely; nothing here says a price is too high or too low. A dash in place of 50% means the order book doesn't back that figure. Odds are not a promise.</p>`)}`;
  return page({ title: `${x.title} · ALGO Tables`, description: `${x.title}: an open prediction market on Algorand, with what is in it and where to trade it.`, depth: 2, active: 'Predictions', body, meta });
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
    { key: 'first', label: 'First seen', fmt: (v) => utc(v), value: (x) => x.first },
    { key: 'last', label: 'Last seen', fmt: (v) => utc(v), value: (x) => x.last },
  ];
  const finding = qm.total60 > 0
    ? `${n0(W.transactions)} transactions signed with Falcon ${WINDOW_PHRASE[w]}${W.partial ? ' so far' : ''}, from ${n0(W.accounts)} ${plural(W.accounts, 'account')}.`
    : 'No Falcon transactions found in the days read so far.';
  const A = qm.adoption ?? [];
  const st = qm.adoptionStats ?? {};
  const aMark = (d, i) => (d.day.endsWith('-01') || i === 0 ? dayLabel(d.day) : '');
  // All is the running total since launch; a shorter window shows the new accounts on each of its last full days.
  const full = A.filter((d) => !d.partial);
  const readNote = qm.complete ? '' : ' (older days are still being read, so early days can only rise)';
  const adoptionView = (rows) => (rows.length === full.length
    ? `<div class="tiles">
${tile('All accounts', n0(qm.accountsSeen), qm.complete ? 'first seen since August 20, 2026' : 'seen so far')}
</div>
${barChart({ rows: A, value: (d) => d.accounts, xLabel: aMark, tip: (d) => `${dayLabel(d.day)}: ${n0(d.accounts)} Falcon accounts seen so far, ${n0(d.newAccounts)} of them new that day`, aria: 'Falcon accounts seen, cumulative', caption: `Every account that has signed with Falcon, counted from the day it was first seen${readNote}. Hover a column for its numbers.` })}`
    : `<div class="tiles">
${tile('New accounts', n0(rows.reduce((t, d) => t + d.newAccounts, 0)), `first seen in the last ${rows.length} full days`)}
</div>
${barChart({ rows, value: (d) => d.newAccounts, xLabel: (d, i) => (i % Math.ceil(rows.length / 7) === 0 ? dayLabel(d.day) : ''), tip: (d) => `${dayLabel(d.day)}: ${n0(d.newAccounts)} new Falcon ${plural(d.newAccounts, 'account')}`, aria: 'New Falcon accounts each day', caption: `New Falcon accounts on each of the last ${rows.length} full days. Hover a column for its number.` })}`);
  const adoptionHtml = A.length >= 3 ? `<h2>Adoption</h2>\n${dayRanges(full, adoptionView, 'quantum-adoption')}` : '';
  const body = `
${pageHero('POST-QUANTUM · LIVE ON MAINNET', 'Quantum', 'Falcon post-quantum signatures, live on Algorand mainnet.', [[n0(qm.windows['24h'].transactions), 'Falcon transactions', 'last 24 hours'], [n0(qm.transactionsTotal), 'Falcon transactions in total', qm.complete ? 'since August 20, 2026' : 'counted so far'], [n0(qm.accountsSeen), 'Accounts signing with Falcon', qm.complete ? 'since August 20, 2026' : 'seen so far']])}
${w === '24h' ? '' : `<div class="tiles">
${tile(`Transactions ${WINDOW_PHRASE[w]}`, `${n0(W.transactions)}${W.partial ? '+' : ''}`, `from ${n0(W.accounts)} ${plural(W.accounts, 'account')}`)}
</div>`}
${qm.complete ? '' : '<p class="chip">Still reading older days: totals can only rise</p>'}
<h2>Activity by window</h2>
${table('quantum-windows', [{ key: 'w', label: 'Window', fmt: (v) => (v === 'all' ? 'Since launch' : WINDOW_LABEL[v] ?? v) }, { key: 'transactions', label: 'Falcon transactions', num: true, fmt: (v, row) => `${n0(v)}${row.partial ? ' so far' : ''}` }, { key: 'accounts', label: 'Active accounts', num: true, fmt: n0 }], qm.windowList, { sortable: false })}
<h2>Falcon transactions, ${WINDOW_LABEL[w].toLowerCase()}</h2>
${switcher}
${windowChart({ w, recent: qm.recent, daily: qm.daily, monthly: monthsFor(w, qm.monthly, qm.from), meta, aria: `Falcon transactions, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} Falcon transactions`, what: 'Falcon transactions' })}
${adoptionHtml}
${qm.accounts.length ? `<h2>Busiest accounts</h2>\n${table('quantum-accounts', columns, qm.accounts, { sorted: { key: 'transactions', dir: 'descending' } })}` : ''}
${howFold(`<p>Since August 20, 2026, any Algorand account can sign with Falcon-1024, a scheme built to resist quantum computers. ${esc(finding)}</p>
<p>Accounts are the better measure of adoption than transactions. Full counting rules: <a href="${r}methodology/index.html">Method</a>. <a href="${r}compare/index.html">Compare chains</a>.</p>`)}
<p class="downloads">Download: <a href="${r}data/quantum.json">JSON</a></p>`;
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
  // ALGO burned in the last 30 days: today's amount less the reading from 30 or more days ago, once there is one.
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const before = [...(bl.history ?? [])].reverse().find((d) => d.day <= cutoff && ok(d.algo));
  const burned30 = before && algoRow && algoRow[4] > before.algo ? algoRow[4] - before.algo : null;
  const chart = days.length >= 2
    ? `<h2>Over time</h2>
${dayRanges(days, (rows) => barChart({ rows, value: (d) => d.value, xLabel: (d, i) => (rows.length <= 31 ? (i % 7 === 0 ? dayLabel(d.day) : '') : mark(d, i)), tip: (d) => `${dayLabel(d.day)}: about ${n0(d.value)} ALGO burned in total, ${n0(d.algo)} of it ALGO itself, across ${n0(d.tokens)} tokens`, aria: 'ALGO value of everything burned, each day', fmt: algoTick, caption: `What everything burned here is worth in ALGO, one reading a day since ${dayLabel(rows[0].day)}. It moves with prices and pool depth as well as with new burns.` }), 'burn')}`
    : '<h2>Over time</h2>\n<p class="muted">The chart starts once there are two daily readings. The first was taken today.</p>';
  const body = `
${pageHero('BONFIRE · BURNED FOR GOOD', 'Bonfire', 'Everything sent to the ARC-54 burn address is gone forever. This is how much.', [[mvAlgo(bl.valueAlgo, 'c'), 'Burned, all tokens', 'valued like holdings'], [n0(bl.count), 'Tokens burned', `${n0(bl.priced)} have a price`], algoRow ? [mvAlgo(algoRow[4], 'c'), 'ALGO burned', `${n0(algoRow[9]?.held)} held, ${n0(algoRow[9]?.pools)} in pools`] : null, burned30 ? [mvAlgo(burned30, 'c'), 'ALGO burned, last 30 days', 'from the daily readings'] : null].filter(Boolean))}
${chart}
<h2>Everything burned</h2>
<div id="bonfire-table" data-root="${r}"><p class="muted">Loading the list…</p></div>
${howFold(`<p>The ARC-54 burn address: anything sent there can never move again. As of ${utc(bl.asOf)}. How the value is worked out is on <a href="${r}methodology/index.html">Method</a>; the address itself is <a href="${accountHref(BURN, r)}">here</a>.</p>`)}`;
  return page({ title: 'Bonfire · ALGO Tables', description: 'Everything burned at the Algorand Bonfire burn address, in ALGO and tokens, with what it is worth.', depth: 1, active: 'Bonfire', body, meta });
}
function bonfirePendingPage({ meta }) {
  return page({ title: 'Bonfire · ALGO Tables', description: 'Everything burned at the Algorand Bonfire burn address.', depth: 1, active: 'Bonfire', body: '<h1>Bonfire</h1>\n<p class="lede">The first readings come in with the next collector run.</p>', meta });
}

// A Folks Finance loan app, named as apps are on the Apps table: its name linking to its account, then who runs it and its ID.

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
    caption: 'Blocks the account proposed each UTC day. The faded column is today so far; hover a column for its pay. The day-by-day table below has every day with a block.',
  });
}

// The part of an account page the browser fills from the chain: balance, status, tokens held and the account's
// facts, the same on every account page and on the lookup. What this site collected follows it.
let LIVE = { online: null, blockTime: null, price: null };
let HAS_FLOWS = false;
const liveBlock = (address, proposer = false) => `<div id="lookup" data-address="${address}" data-algod="https://mainnet-api.4160.nodely.io" data-indexer="https://mainnet-idx.4160.nodely.io" data-root="../../"${proposer ? ' data-proposer="1"' : ''}${ok(LIVE.online) ? ` data-online="${LIVE.online}"` : ''}${ok(LIVE.blockTime) ? ` data-block-time="${LIVE.blockTime}"` : ''}>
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
    ['Checked', p.checkedAt ? agoText(p.checkedAt, meta.now) : none('not yet'), 'status, stake and keys are read from algod every 6 hours'],
  ];
  const body = rows.map(([label, value, note]) => `<tr><th scope="row">${esc(label)}</th><td>${value}${note ? `<span class="muted sub">${esc(note)}</span>` : ''}</td></tr>`).join('\n');
  return `<h2>Rewards</h2>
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
<p>${esc(l.from)} labels this account as ${esc(l.label)}${l.kind === 'exchange' ? ' (an exchange)' : ''}. Source: ${esc(l.source)}.</p>`);
  }
  if (a.balance) {
    const b = a.balance;
    const what = b.protocol === 'FeeSink' ? ' This is the FeeSink, the protocol account that pays block proposers.' : b.protocol === 'Rewards pool' ? ' This is the rewards pool, a protocol account.' : '';
    const status = b.status === 'Online' ? `Its ALGO is online${b.eligible ? ' and takes rewards' : ', without taking rewards'}.` : b.status === 'Offline' ? 'Its ALGO is offline.' : "Its ALGO doesn't take part in consensus.";
    out.push(`<h2>ALGO balance</h2>
<p>${snap(b, `${n0(b.algo)} ALGO, ${share(b.share)} of all ALGO: the ${b.rank === 1 ? 'largest' : `${ordinal(b.rank)} largest`} balance on Algorand`)}.${what} ${status}${b.rekeyed ? ' It has been rekeyed.' : ''}</p>
<p class="downloads">As of ${utc(b.asOf)}. <a href="${r}accounts/index.html">All the largest accounts</a></p>`);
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
      ? ` It is pool ${pool.pool} of <a href="${retiHref(pool.validator, r)}">${esc(pool.name)}</a>, a Réti validator that keeps ${commissionFmt(pool.commission)} of what its pools are paid. ${a.address === TARDLY_POOL ? ` <a href="https://algotard.io/tardly">Tardly</a>, Algotardio's no-loss lottery (app <a href="${lora.app(TARDLY_APP)}">${TARDLY_APP}</a>), stakes its depositors' ALGO here, alongside other people staking in the pool directly.` : ''}`
      : staker
        ? ` It is ${esc(staker.about)}. <a href="${r}stake/ways/index.html">All the ways to stake</a>`
        : '';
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
      ...(c30?.days ? [{ key: 'wallets_30d', label: `Wallets a day, ${days30.replace(/^last /, "")}`, num: true, fmt: walletFmt('30d') }] : []),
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
    a.label && !a.name ? `${a.label.kind === 'exchange' ? 'Exchange' : 'Algorand'} account, labelled by ${a.label.from}` : null,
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
<div class="title-row"><h1${a.name || a.label || staker ? '' : ' class="addr-title"'}>${a.name ? esc(a.name).replaceAll('.', '.<wbr>') : esc(label)}</h1>${pageStar(`a:${a.address}`)}</div>
<p class="subhead muted">${kinds.join(' · ')}</p>
${finding ? `<p class="finding">${finding}</p>` : ''}
<p class="links">Full history on <a href="${lora.account(a.address)}">Lora</a>.</p>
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
    { key: 'expected', label: 'Expected', num: true, fmt: expectedFmt },
    { key: 'ratio', label: 'Actual ÷ expected', num: true, fmt: (v) => (ok(v) ? v.toFixed(2) : '—') },
    { key: 'payout', label: 'Paid (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'yearly', label: 'Paid a year', num: true, fmt: (v) => (ok(v) ? yearlyFmt(v) : '—') },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'blocks', label: 'Blocks', num: true, fmt: n0 },
    { key: 'payout', label: 'Paid (ALGO)', num: true, fmt: n0, money: 'algo' },
  ];
  const active = [...p.daily].reverse().filter((d) => d.blocks > 0);

  const body = `
<p class="crumbs"><a href="${r}stake/index.html">All accounts</a></p>
<div class="title-row"><h1${a.name || a.label || staker ? '' : ' class="addr-title"'}>${a.name ? esc(a.name).replaceAll('.', '.<wbr>') : esc(label)}</h1>${pageStar(`a:${p.address}`)}</div>
<p class="subhead muted">${a.label && !a.name ? `${a.label.kind === 'exchange' ? 'Exchange' : 'Algorand'} account, labelled by ${esc(a.label.from)} · ` : ''}${staker ? `${esc(staker.note)} · ` : ''}Block proposer${p.status ? ` · ${esc(p.status.toLowerCase())}` : ''}${p.rank ? ` · ${nthLargest(p.rank).slice(4)} by stake` : ''}</p>
${quietFinding(p)}${finding}
<p class="links">Its transactions and holdings are on <a href="${lora.account(p.address)}">Lora</a>.</p>
<p class="addr full">${p.address}</p>
${liveBlock(p.address, true)}
<h2>As a block proposer</h2>
<div class="tiles">
${tile('Stake', p.stake > 0 ? `${compact(p.stake)} ALGO` : p.stake === 0 ? 'Offline' : '—', p.share ? `${share(p.share)} of online stake` : p.stake === 0 ? 'no stake online now' : 'not checked yet')}
${tile(`Blocks, last ${w30.days} days`, n0(w30.blocks), ok(w30.expected) ? `${expectedFmt(w30.expected)} expected` : '')}
${tile(`Paid, last ${w30.days} days`, mvAlgo(w30.payout, 'c'), p.eligible === false ? 'takes no rewards' : ok(w30.yearly) ? `${yearlyFmt(w30.yearly)} a year on its stake` : '')}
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
    { key: 'algo', label: 'Balance (ALGO)', num: true, fmt: n0, money: 'algo' },
    { key: 'share', label: 'Share of all ALGO', num: true, fmt: share },
    { key: 'status', label: 'Status', fmt: (v) => STATUS[v] ?? v ?? '—' },
    { key: 'eligible', label: 'Takes rewards', fmt: (v, r) => (r.status === 'Online' ? (v ? 'yes' : 'no') : '—') },
    { key: 'what', label: 'What it is', html: (r) => whatLink(r.what, root) },
  ];
}

function accountsPage({ largest, meta }) {
  const L = largest;
  const s = L.summary;
  const of = (v) => (L.total ? pct(v / L.total) : '—');
  const changeColumns = [
    { key: 'address', label: 'Account', html: (r) => accountLink(r.address, r.name, '../') },
    { key: 'change', label: 'Change (ALGO)', num: true, fmt: (v) => `${v > 0 ? '+' : '−'}${n0(Math.abs(v))}`, money: 'algo', signed: true },
    { key: 'algo', label: 'Now', num: true, fmt: n0 },
    { key: 'was', label: 'Before', num: true, fmt: n0 },
    { key: 'what', label: 'What it is', html: (r) => whatLink(r.what, '../') },
  ];
  const label = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' };
  const changesHtml = L.changes
    ? `<h2>Biggest gains</h2>
<p class="muted">Gains under ${n0(MIN_CHANGE)} ALGO are left out.</p>
${L.changes.map((c) => `<h3>${label[c.window]}</h3>
${c.up.length ? `<p class="muted">Since ${c.from}</p>\n${table(`ch-${c.window}-up`, changeColumns, c.up, { sorted: { key: 'change', dir: 'descending' } })}` : ''}
${c.crossed ? `<p class="muted">${n0(c.crossed)} ${plural(c.crossed, 'account')} newly over ${compact(L.min)} ALGO since ${c.from}, not ranked.</p>` : ''}`).join('\n')}`
    : '<h2>Biggest gains</h2>\n<p class="muted">Needs a day of snapshots; the first comparison appears tomorrow.</p>';
  const body = `
${pageHero('ACCOUNTS · BELIEVERS, ONLINE', 'Accounts', 'The biggest ALGO balances, and how much of them is online securing the chain.', [[n0(s.accounts), `Accounts over ${compact(L.min)} ALGO`, `${of(s.held)} of all ALGO`], [pct(s.onlineAlgo / s.held), 'Of their ALGO is online', `${n0(s.online)} accounts`], [n0(s.eligible), 'Accounts taking rewards']])}
${changesHtml}
<h2>All accounts</h2>
<input id="accounts-search" class="search" type="search" placeholder="Find an account" aria-label="Find an account: address, NFD name or label" data-filter="accounts-table" autocomplete="off">
${table('accounts-table', accountColumns(L, '../'), L.rows, { sorted: { key: 'algo', dir: 'descending' }, star: (r) => `a:${r.address}` })}
${howFold(`<p>Every account holding over ${compact(L.min)} ALGO, largest first, and how much of it is online securing the chain. The ${n0(s.accounts)} accounts holding over ${compact(L.min)} ALGO hold ${of(s.held)} of all ALGO, and ${pct(s.onlineAlgo / s.held)} of that is online securing the chain.</p>
<p>Shares are of the ${compact(L.total)} ALGO in all accounts. Balances as of ${utc(L.asOf)}.</p>`)}
<p class="downloads">Download: <a href="../data/accounts.csv">CSV</a> · <a href="../data/accounts.json">JSON</a></p>`;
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
<div id="lookup" data-algod="https://mainnet-api.4160.nodely.io" data-indexer="https://mainnet-idx.4160.nodely.io" data-root="../"${ok(online) ? ` data-online="${online}"` : ''}${ok(blockTime) ? ` data-block-time="${blockTime}"` : ''}>
<h1 id="lookup-title">Look up an address or NFD</h1>
<p class="subhead muted" id="lookup-sub">Live from the chain</p>
<div id="lookup-out"><p class="lede">Type an address or an NFD name (like algotables.algo) into the search box to look it up live.</p></div>
</div>`;
  return page({ title: 'Look up an address or NFD · ALGO Tables', description: "Any Algorand address's or NFD's ALGO balance, node status and tokens, live from the chain.", depth: 1, body, meta });
}

// Any token, looked up live in the visitor's browser: static pages exist only for the busiest tokens.
function liveTokenPage({ meta }) {
  const body = `
<div id="tokenlive" data-algod="https://mainnet-api.4160.nodely.io" data-indexer="https://mainnet-idx.4160.nodely.io" data-root="../../" data-burn="${BURN}">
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
  `<a class="tok" href="${pages.has(row.id) ? `${root}token/${row.id}/index.html` : lora.asset(row.id)}">${esc(tokenName(row))}</a>${hayBadge(row.id)}${row.name || row.unit ? `<span class="muted sub">${row.unit && row.name ? `${esc(row.unit)} · ` : ''}${row.id}</span>` : ''}`;
// The months of a long window's chart: from the month its data starts. Shorter windows draw days.
const monthsFor = (w, months, from) => {
  if (!['2y', '3y', '5y', 'all'].includes(w) || !from) return undefined;
  const kept = (months ?? []).filter((m) => m.month >= from.slice(0, 7));
  // Empty months before the first of anything (app calls began well after the chain did) are left off.
  const first = kept.findIndex((m) => m.n > 0);
  return kept.slice(Math.max(0, first));
};
// The Apps headline card. On the longest views a short burst from an account nobody can name can average out on top, so the card shows the busiest named project.
export function headlineProject(w, rows, names) {
  const named = (p) => Boolean(names[p.key]) || p.key.startsWith('name:');
  const pick = ['2y', '3y', '5y', 'all'].includes(w) && rows[0] && !named(rows[0]) ? rows.find(named) : null;
  return pick ? { row: pick, label: 'Most used named project' } : { row: rows[0], label: 'Used by the most wallets' };
}
const isRolling = (w) => w === '1h' || w === '24h';
const walletFmt = (w) => (v) => (isRolling(w) || v >= 10 ? n0(v) : n1(v));

function tokenColumns(w, link) {
  return [
    { key: 'rank', label: '#', num: true, fmt: n0 },
    { key: 'name', label: 'Token', html: link },
    { key: 'transfers', label: 'Transfers', num: true, fmt: n0 },
    { key: 'wallets', label: isRolling(w) ? 'Active wallets' : 'Daily wallets', num: true, fmt: walletFmt(w) },
    { key: 'share', label: 'Share', num: true, fmt: share },
    { key: 'price', label: 'Price', num: true, html: (r) => (r.price > 0 ? mvAlgo(r.price, 'p') : '—') },
    { key: 'depth', label: 'Pool depth', num: true, html: (r) => (r.depth > 0 ? mvAlgo(r.depth) : '—') },
  ];
}

function tokenCoverage(tokens, w, meta) {
  const c = tokens.windows[w].coverage;
  const behind = meta.now - tokens.asOf > 3600;
  if (isRolling(w)) {
    if (!c.complete) return `<p class="chip">Still catching up: transfers run to ${utc(tokens.asOf)}</p>`;
    return behind ? `<p class="chip">Transfers run to ${utc(tokens.asOf)}</p>` : '';
  }
  if (c.complete) return '';
  return `<p class="chip">Collected so far: ${n0(c.days)} of ${n0(c.of)} days${c.from ? ` (${esc(c.from)} to ${esc(c.to)})` : ''}, older days still filling in</p>`;
}

// Liquidity-pool receipts (Tinyman, Pact) and Alpha Arcade's yes and no market shares aren't tokens people use; pools show on the pages of the tokens inside them, and the markets are on Predictions.
export const isPoolToken = (t) => /^TinymanPool|PACT LP|^TMPOOL|-LH-LP-|^HLT\d|^BLP$|^Alpha Market \d+ |(^| )ALPHA-[YN]$/i.test(`${t.name ?? ''} ${t.unit ?? ''}`);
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
${pageHero('TOKENS · ALGORAND IS BUSY', 'Tokens', 'Every transfer, every token, counted straight off the chain.', [[n0(W.total), 'Transfers', phrase], [n0(W.tokens), 'Assets that moved', 'NFTs included'], top ? [esc(tokenName(top)), 'The most active token', `${n0(top.transfers)} transfers`] : null])}
${switcher}
${tokenCoverage(tokens, w, meta)}
${windowChart({ w, recent: tokens.recent, daily: (tokens.daily ?? []).map((d) => ({ day: d.day, n: d.transfers })), monthly: monthsFor(w, tokens.monthly, W.coverage.from), meta, aria: `Token transfers, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} transfers`, what: 'Token transfers' })}
<p class="links"><a href="${r}tokens/compare/">Compare two tokens</a></p>
<input id="token-search" class="search" type="search" placeholder="Find a token" aria-label="Find a token: name, unit or asset ID" data-filter="token-table" autocomplete="off">
${table('token-table', tokenColumns(w, tokenLinker(r, pageSet(tokens))), W.rows.filter((t) => !isPoolToken(t)).slice(0, 500).map((t, k) => ({ ...t, rank: k + 1, price: PORT[t.id]?.[0] ?? null, depth: PORT[t.id]?.[1] ?? null })), { sorted: { key: 'transfers', dir: 'descending' }, star: (t) => `t:${t.id}` })}
${howFold(`<p>The last hour and last 24 hours roll forward with every update: new transfers come in and the oldest leave, so a token's count can fall as well as rise.</p>
<p>Algorand tokens ranked by how often they move. Each one has its own page, and so does <a href="${r}token/0/">ALGO</a>. ${top ? `${esc(tokenName(top))} was the most active token ${phrase}: ${n0(top.transfers)} transfers, ${pct(top.share, 0)} of all of them, with ${walletsText}.` : ''}</p>\n<p>${W.tokens > 500 ? `The table shows the top 500 of ${n0(W.tokens)} assets that moved. ` : ''}${Object.keys(HAYA).length ? 'Badges are Haystack\'s, read from its API about once a day. A token with no badge has none from them.' : ''}</p>`)}
<p class="downloads">Download the leaderboards, every window side by side: <a href="${r}data/tokens.csv">CSV</a> · <a href="${r}data/tokens.json">JSON</a></p>`;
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

// What is burned of a token, both ways Bonfire counts it: held at the burn address, and inside burned liquidity tokens.
// share is of the total supply. null when nothing is burned.
const burnedParts = (p) => {
  const i = p.info;
  const row = BURNED.get(p.id);
  const pools = row?.[9]?.pools > 0 ? row[9].pools : 0;
  const held = i?.burned > 0 ? units(i.burned, i.decimals) : 0;
  const total = i?.total > 0 ? units(i.total, i.decimals) : 0;
  if (!(held + pools > 0) || !(total > 0)) return null;
  return { held, pools, count: row?.[9]?.count ?? 0, share: (held + pools) / total };
};
const burnedWords = (b, unit) => `${amount(b.held)}${unit} held at the burn address${b.pools > 0 ? `, ${amount(b.pools)}${unit} inside ${b.count > 1 ? `${b.count} burned liquidity tokens` : 'a burned liquidity token'}` : ''}`;
const burnedLine = (i, p) => {
  const parts = [[7, '7 days'], [30, '30 days'], [90, '90 days']].filter(([d]) => i.burnedOver?.[d] != null).map(([d, label]) => `${amount(units(i.burnedOver[d], i.decimals))}${p.unit ? ` ${esc(p.unit)}` : ''} in the last ${label}`);
  return parts.length ? ` Burned: ${parts.join(', ')}, from the weekly readings.` : '';
};
// The liquidity pools a token is in, biggest first: each named by its pair, from Tinyman's pool accounts and Pact's pool list.
function poolsSection(p) {
  const rows = Object.entries(POOLS.pools)
    .filter(([, x]) => Number(x[1]) === p.id || Number(x[2]) === p.id)
    .map(([address, x]) => {
      const e = EARN_POOLS.get(address);
      const lofty = x[0] === 'Lofty';
      return {
        name: pairOf(x),
        sub: `${short(address)}`,
        provider: x[0],
        addr: e?.addr ?? (/^(Pact|Tinyman)$/.test(x[0]) ? address : null),
        rate: e?.rate ?? null,
        how: e?.how ?? '',
        usd: x[3],
        url: e?.url ?? (/^(Pact|Tinyman)$/.test(x[0]) ? `https://hay.app/pools/${x[0].toLowerCase()}/${address}` : (x[4] ?? null)),
        cta: lofty ? 'Earn on Lofty' : 'Earn on Haystack',
      };
    })
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 20);
  const ways = (EARN_WAYS.get(String(p.id)) ?? []).map((r) => ({ name: r.provider, sub: '', provider: r.kind ?? '', addr: null, rate: r.rate, how: r.how, usd: r.usd, url: r.url, cta: r.cta ?? 'Earn on Haystack' }));
  // The same five columns as the pools table below, so the two line up: only the first two headings change.
  const waysCols = poolColumns('../../').map((c) => (c.key === 'name' ? { ...c, label: 'Provider' } : c.key === 'provider' ? { ...c, label: 'Type' } : c));
  const waysHtml = ways.length ? `<h2>Stake and lend</h2>\n${table('token-ways', waysCols, ways, { sorted: { key: 'rate', dir: 'descending' } })}\n` : '';
  if (!rows.length) return waysHtml;
  for (const r of rows) if (r.addr && !EARN_POOLS.has(r.addr)) POOL_LINKED.add(r.addr);
  return `${waysHtml}<h2>Liquidity pools</h2>
${table('token-pools', poolColumns('../../'), rows, { sorted: { key: 'usd', dir: 'descending' } })}
<p class="muted sub">The biggest pools ${esc(p.unit || p.name || 'this token')} is in, on Tinyman and Pact. TVL is at each exchange's own prices; a yearly rate is shown where it is measured, as on Earn.</p>`;
}
// "Buy or earn yield on Haystack": a link when the token has a page on hay.app, nothing when it doesn't.
// Haystack's own API says which tokens have a page; if that wasn't read, a token in a Tinyman or Pact pool counts as having one.
const hayHas = (id) => (id in (POOLS.hay ?? {}) ? POOLS.hay[id] === 1 : Object.values(POOLS.pools).some((x) => Number(x[1]) === id || Number(x[2]) === id));
function haystackButton(p) {
  return hayHas(p.id) ? `<a class="buy" href="https://hay.app/asset/${p.id}" rel="noopener" target="_blank">Buy or earn yield on Haystack<span aria-hidden="true">↗</span></a>` : '';
}
function holdersSection(p) {
  const i = p.id === HAY_ID ? withStakes(p.info, HAY_STAKES) : p.id === ALPHA_TOKEN ? withStakes(p.info, ALPHA_STAKES, ALPHA_STAKING_ADDRESS) : p.info;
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
  const act = i.activity?.rows ?? {};
  const rows = i.holders.map((h, k) => {
    const x = act[h.address];
    return { ...h, rank: k + 1, units: units(h.amount, i.decimals), share: h.amount / i.circulating, transfers: x ? x[0] : null, sent: x ? x[1] : null, received: x ? x[2] : null, net: x ? x[2] - x[1] : null };
  });
  // The burn address holds tokens too, though they're out of circulation: listed by amount, its share is of the total supply.
  if (i.burned > 0 && i.total > 0) rows.push({ address: BURN, name: 'Burn address (Bonfire)', amount: i.burned, rank: null, units: units(i.burned, i.decimals), share: i.burned / i.total, burn: true });
  rows.sort((a, b) => b.amount - a.amount); // the table shows its first rows and hides the rest, so the burn address goes in at its place by amount
  const columns = [
    { key: 'rank', label: '#', num: true, fmt: (v) => (v == null ? '—' : n0(v)) },
    { key: 'address', label: 'Account', html: (r) => `${accountLink(r.address, r.name, '../../')}${r.staked ? `<span class="muted sub">${amount(units(r.staked, i.decimals))} staked</span>` : ''}${r.stakingApp ? '<span class="muted sub">rewards; stakes are counted under each staker</span>' : ''}${role(r.address) ? `<span class="muted sub">${role(r.address)}</span>` : ''}` },
    { key: 'units', label: p.unit ? `Amount (${p.unit})` : 'Amount', num: true, fmt: amount },
    { key: 'share', label: 'Share of circulating supply', num: true, html: (r) => (r.burn ? `${sharePct(r.share)}<span class="muted sub">of the total supply</span>` : sharePct(r.share)), value: (r) => r.share },
    ...(i.activity && Object.keys(i.activity.rows).length ? (() => {
      const u = p.unit ? ` (${p.unit})` : '';
      const amt = (v) => (v == null ? '—' : amount(units(v, i.decimals)));
      const net = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${amount(Math.abs(units(v, i.decimals)))}`);
      return [
        { key: 'transfers', label: 'Transfers', num: true, fmt: (v) => (v == null ? '—' : n0(v)) },
        { key: 'sent', label: `Sent${u}`, num: true, fmt: amt },
        { key: 'received', label: `Received${u}`, num: true, fmt: amt },
        { key: 'net', label: `Net${u}`, num: true, fmt: net },
      ];
    })() : []),
  ];
  return `${heading}
<p>${sentence}${i.holders.length > 10 ? ` The ${n0(i.holders.length)} largest holders are listed below.` : ''}</p>
${rows.length ? `<input id="holder-search" class="search" type="search" placeholder="Find a holder" aria-label="Find a holder: name or address" data-filter="holders" autocomplete="off">` : ''}
${rows.length ? table('holders', columns, rows, { sorted: { key: 'units', dir: 'descending' } }) : ''}
${i.burned > 0 && i.total > 0 ? `<p class="burn-note">The <a href="${accountHref(BURN, '../../')}">burn address (Bonfire)</a> holds ${amount(units(i.burned, i.decimals))}${p.unit ? ` ${esc(p.unit)}` : ''}, ${sharePct(i.burned / i.total)} of the total supply. It's listed above but isn't part of the circulating supply. It's burned for good: ARC-54's burn address can never move what it receives.${burnedLine(i, p)}</p>` : ''}
<p class="downloads">As of ${utc(i.asOf)}, refreshed ${DAILY_PAGES.has(p.id) ? 'daily' : 'weekly'}. Big holders are often DEX pools, lending apps or exchanges.${i.activity && Object.keys(i.activity.rows).length ? ` Transfers, sent, received and net cover the last ${i.activity.days} days for the ${n0(Object.keys(i.activity.rows).length)} largest holders; an account too busy to read whole is left blank.` : ''}</p>`;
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
    ...(burnedParts(p) ? [['Burned', `${amount(burnedParts(p).held + burnedParts(p).pools)}${unit}`, `${burnedWords(burnedParts(p), p.unit ? ` ${p.unit}` : '')}. Sent to the ARC-54 burn address (Bonfire), where it can never move again`]] : []),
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

function tokenPage({ p, tokens, meta, property = null }) {
  const r = '../../';
  const pb = property ? propertyBits(property) : null;
  const name = property?.addr ?? tokenName(p);
  const buy = pb ? pb.buy : haystackButton(p);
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
    { key: 'share', label: 'Share', num: true, fmt: share },
  ];
  const dayColumns = [
    { key: 'day', label: 'Day (UTC)', fmt: (v, row) => `${v}${row.partial ? ' (so far)' : ''}` },
    { key: 'transfers', label: 'Transfers', num: true, fmt: (v) => (ok(v) ? n0(v) : 'not collected') },
    { key: 'wallets', label: 'Active wallets', num: true, fmt: n0 },
  ];
  const body = `
<p class="crumbs">${pb ? `<a href="${r}properties/">All properties</a>` : `<a href="${r}tokens/index.html">All tokens</a>`}</p>
<div class="title-row"><h1>${esc(name)}${hayBadge(p.id)}</h1>${pageStar(property ? `h:${property.id}` : `t:${p.id}`)}${buy}</div>
${HAYA[p.id]?.s ? `<p class="notice">${WARN_TEXT[HAYA[p.id].s]} <span class="muted">From Haystack.</span></p>` : ''}
<p class="subhead muted">${pb ? `${pb.sub} · ` : ''}${!pb && p.name && p.unit ? `${esc(p.unit)} · ` : ''}ASA ${p.id}${i?.deleted ? ' · deleted' : ''}</p>${pb ? `${pb.facts ? `<p class="muted">${pb.facts}</p>` : ''}<p class="lede">${pb.intro}</p><div class="tiles">${pb.tiles}</div>` : ''}
<p class="links">Its transactions are on <a href="${lora.asset(p.id)}">Lora</a>.${hayLinkLine(p.id)}${pb ? '' : ` <a href="${r}tokens/compare/?a=${p.id}">Compare with another token</a>.`}</p>
<div class="tiles">
${tile('Transfers, last 24 hours', n0(w24.transfers), w24.rank ? `the ${mostActive(w24.rank)} of any token` : '')}
${tile('Active wallets, last 24 hours', n0(w24.wallets))}
${tile('Transfers, last 30 days', n0(w30.transfers), w30.rank ? `the ${mostActive(w30.rank)} of any token` : '')}
${holdersTile}
${i && !i.deleted && i.burned != null && i.total > 0 ? (burnedParts(p) ? tile('Burned', `${sharePct(burnedParts(p).share)} of the supply`, burnedWords(burnedParts(p), p.unit ? ` ${esc(p.unit)}` : '')) : tile('Burned', 'None', 'nothing in the burn address')) : ''}
${i?.burnedOver?.[30] != null ? tile('Burned, last 30 days', `${compact(units(i.burnedOver[30], i.decimals))}${p.unit ? ` ${esc(p.unit)}` : ''}`, i.burnedOver[7] != null ? `${compact(units(i.burnedOver[7], i.decimals))} in the last 7 days` : '') : ''}
</div>
${dailyChart(p.daily, p.monthly)}
<h2>Activity by window</h2>
${table('windows', windowColumns, WINDOWS.map((w) => ({ w, ...p.windows[w] })), { sortable: false })}
${pb ? pb.pool : poolsSection(p)}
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
    active: null,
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
const walletColumn = (w) => ({ key: 'wallets', label: isRolling(w) ? 'Active wallets' : 'Daily wallets', num: true, fmt: walletFmt(w) });
const callShare = { key: 'share', label: 'Share of calls', num: true, fmt: share };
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
    if (!c.complete) return `<p class="chip">Still catching up: app calls run to ${utc(apps.asOf)}</p>`;
    return meta.now - apps.asOf > 3600 ? `<p class="chip">App calls run to ${utc(apps.asOf)}</p>` : '';
  }
  if (c.complete) return '';
  const spans = (c.ranges ?? []).map(([a, b]) => (a === b ? esc(a) : `${esc(a)} to ${esc(b)}`)).join(' and ');
  return `<p class="chip">Collected so far: ${n0(c.days)} of ${n0(c.of)} days${spans ? ` (${spans})` : ''}, older days still filling in</p>`;
}

// Total app calls each day, from the day totals.
// Full columns split between the window's busiest projects and everyone else.
function shareChart(apps) {
  const S = apps.shares;
  if (!S?.ranges.length) return '';
  const date = (at, opts) => new Date(`${at}${at.length === 7 ? '-01' : ''}T00:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
  const monthName = (at) => date(at, { month: 'short', year: 'numeric' });
  const def = S.ranges.some((x) => x.label === 'All') ? 'All' : S.ranges.at(-1).label;
  const figure = ({ keys, rows, unit }) => {
    const names = [...keys.map((k) => projectName(apps, k)), 'All others'];
    const cls = [...keys.map((k) => `s${S.colors[k]}`), 'so'];
    const W = 720; const H = 260; const L = 56; const R = 16; const T = 12; const B = 36;
    const plotW = W - L - R; const plotH = H - T - B;
    const band = plotW / rows.length;
    const barW = Math.max(3, Math.min(24, band - (band > 5 ? 2 : 0.5)));
    const f = (v) => Number(v.toFixed(1));
    const y = (p) => T + plotH - p * plotH;
    const grid = [0, 0.25, 0.5, 0.75, 1].map((p) => `<line class="${p === 0 ? 'axis' : 'grid'}" x1="${L}" x2="${W - R}" y1="${f(y(p))}" y2="${f(y(p))}"/><text class="tick" x="${L - 8}" y="${f(y(p) + 4)}" text-anchor="end">${p * 100}%</text>`).join('');
    const every = Math.ceil(rows.length / 6);
    const last = rows.at(-1).at;
    const bars = rows.map((d, i) => {
      const parts = d.total ? d.calls.map((n) => Math.min(1, n / d.total)) : [];
      if (d.total) parts.push(Math.max(0, 1 - parts.reduce((a, b) => a + b, 0)));
      const x = L + band * i + (band - barW) / 2;
      let at = 0;
      const column = parts.map((p, s) => {
        const top = y(at + p);
        const height = y(at) - top;
        at += p;
        return p > 0 ? `<path class="sh ${cls[s]}" data-s="${s}" data-p="${Number(p.toFixed(5))}" data-x="${f(x)}" data-w="${f(barW)}" d="M${f(x)},${f(top + 1)}h${f(barW)}v${f(Math.max(0, height - 1))}h-${f(barW)}z"/>` : '';
      }).join('');
      const month = Number(d.at.slice(5, 7));
      // Days are labelled counting back from the newest; months at round points in the year.
      const mark = unit === 'day' ? ((rows.length - 1 - i) % every === 0 ? date(d.at, { month: 'short', day: 'numeric' }) : '')
        : rows.length > 40 ? (month === 1 ? d.at.slice(0, 4) : '') : rows.length > 14 ? (month === 1 || month === 7 ? monthName(d.at) : '') : i % 2 === 0 ? monthName(d.at) : '';
      const partial = unit === 'month' && d.at === last;
      const when = unit === 'day' ? date(d.at, { month: 'short', day: 'numeric', year: 'numeric' }) : monthName(d.at);
      const tip = `${when}${partial ? ' so far' : ''}: ${n0(d.total)} app calls\n${parts.map((p, s) => `${names[s]} ${share(p)}`).join('\n')}`;
      return `<g class="bar${partial ? ' partial' : ''}"><title>${esc(tip)}</title><path class="hit" d="M${f(L + band * i)},${T}h${f(band)}v${plotH}h-${f(band)}z"/>${column}</g>${mark ? `<text class="tick" x="${f(x + barW / 2)}" y="${H - B + 20}" text-anchor="middle">${esc(mark)}</text>` : ''}`;
    }).join('');
    // Each name is a switch for its band. The project pages are linked from the table below.
    const legend = names.map((name, s) => `<button type="button" class="item" data-s="${s}" data-name="${esc(name)}" aria-pressed="true"><span class="key ${cls[s]}"></span>${esc(name)}</button>`).join(' ');
    const caption = unit === 'day' ? 'The four busiest projects of these days, day by day; hover a column for its numbers.' : 'The four busiest projects of this period, month by month. The faded column is this month so far; hover a column for its numbers.';
    return `<p class="legend" data-toggle="app-share">${legend}</p>\n<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of app calls by project" data-top="${T}" data-plot="${plotH}">${grid}${bars}</svg><figcaption>${capHtml(`${caption} Tap a name above to hide or show it.`)}</figcaption></figure>`;
  };
  const buttons = S.ranges.map(({ label }) => `<button type="button" data-group="app-share" data-r="${label}"${label === def ? ' aria-pressed="true"' : ''}>${label}</button>`).join('');
  return `<h2>Share of app calls</h2>
<div class="range-tabs" role="group" aria-label="Range">${buttons}</div>
${S.ranges.map((x) => `<div class="range" data-group="app-share" data-r="${x.label}"${x.label === def ? '' : ' hidden'}>${figure(x)}</div>`).join('\n')}`;
}

function appsPage({ apps, w, meta }) {
  const depth = w === '24h' ? 1 : 2;
  const r = '../'.repeat(depth);
  const W = apps.windows[w];
  const top = W.projectRows[0];
  const head = headlineProject(w, W.projectRows, apps.names);
  const switcher = `<nav class="windows" aria-label="Time window">${WINDOWS.map((x) => `<a href="${r}${appPath(x)}"${x === w ? ' aria-current="page"' : ''}>${WINDOW_SHORT[x]}</a>`).join('')}</nav>`;
  const phrase = phraseFor(apps, w, meta);
  const walletsText = top ? (isRolling(w) ? `${n0(top.wallets)} wallets` : `about ${walletFmt(w)(top.wallets)} wallets a day`) : '';
  const finding = top ? `<p class="finding">${esc(projectName(apps, top.key))} was used by the most wallets ${phrase}: ${walletsText} signed ${n0(top.calls)} calls to its apps, ${pct(top.share, 1)} of all app calls.</p>` : '';
  const covered = apps.daily.filter((d) => W.coverage.from && d.day >= W.coverage.from && d.day <= W.coverage.to);
  if (!isRolling(w) && W.coverage.days === 0) {
    const body = `
<h1>Apps</h1>
${switcher}
<p class="chip">No whole day of app calls has been collected yet. Collection started at ${esc(apps.start)} and has reached ${utc(apps.asOf)}; this window starts with the first whole day. <a href="${r}apps/index.html">The last 24 hours</a> are already in.</p>`;
    return page({ title: `Apps, ${WINDOW_SHORT[w]} · ALGO Tables`, description: `The Algorand apps and projects used by the most wallets ${WINDOW_PHRASE[w]}.`, depth, active: 'Apps', body, meta });
  }
  const body = `
${pageHero('APPS · BUILT ON ALGORAND', 'Apps', 'What people are building and using on Algorand, by the wallets that show up.', [[n0(W.total), 'App calls', phrase], [n0(W.projects), 'Projects used', isRolling(w) ? `${n0(W.apps)} apps` : ''], top ? [esc(projectName(apps, head.row.key)), head.label, isRolling(w) ? `${n0(head.row.wallets)} wallets` : `about ${walletFmt(w)(head.row.wallets)} wallets a day`] : null])}
${switcher}
${appsCoverage(apps, w, meta)}
${windowChart({ w, recent: apps.recent, daily: apps.daily.map((d) => ({ day: d.day, n: d.calls, apps: d.apps })), monthly: monthsFor(w, apps.monthly, W.coverage.from), meta, aria: `App calls, ${WINDOW_LABEL[w].toLowerCase()}`, tip: (r) => `${n0(r.n)} app calls${r.apps ? ` to ${n0(r.apps)} apps` : ''}`, what: 'App calls' })}
${shareChart(apps)}
<h2>By project</h2>
<input id="project-search" class="search" type="search" placeholder="Find a project" aria-label="Find a project: name or address" data-filter="project-table" autocomplete="off">
${table('project-table', projectColumns(apps, w, r), W.projectRows.slice(0, 250), { sorted: { key: 'wallets', dir: 'descending' }, star: (p) => `p:${p.key}` })}
<h2>By app</h2>
<input id="app-search" class="search" type="search" placeholder="Find an app" aria-label="Find an app: name or app ID" data-filter="app-table" autocomplete="off">
${table('app-table', appColumns(apps, w, r), W.appRows.slice(0, 250), { sorted: { key: 'wallets', dir: 'descending' }, star: (a) => `x:${a.id}` })}
${howFold(`<p>Algorand apps ranked by how many wallets use them, grouped into projects. ${finding.replace(/^<p class="finding">/, '').replace(/<\/p>$/, '')}</p>\n<p>Names come from <a href="${REPO}/blob/main/registry/apps.json">a file in the repo</a>, each with a source; add one by pull request.${W.projects > 250 ? ` The tables show the top 250 of ${n0(W.projects)} projects and of ${n0(W.apps)} apps.` : ''}</p>`)}
<p class="downloads">Download: <a href="${r}data/app-projects.csv">projects CSV</a> · <a href="${r}data/apps.csv">apps CSV</a> · <a href="${r}data/apps.json">JSON</a></p>`;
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
      caption: `Wallets that used the project each UTC day for the last ${n} days. The faded column is the day still being collected; hover a column for its calls and apps. Days not collected yet are blank.`,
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
      : `<p class="downloads">Collected for ${n0(c90.days)} ${c90.days === 1 ? 'day' : 'days'} so far, since ${esc(c90.from)}. Longer windows cover those days only.</p>`;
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
    ...(c30.days ? [{ key: 'wallets_30d', label: `Wallets a day, ${days30.replace(/^last /, "")}`, num: true, fmt: walletFmt('30d') }, { key: 'calls_30d', label: `Calls, ${days30}`, num: true, fmt: n0 }] : []),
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
<p class="downloads">${p.accounts.length > 1 ? "Lora has each account's own transactions and holdings." : "Lora has the account's own transactions and holdings."}</p>`
    : '';
  const sources = p.sources.length
    ? `<h2>Where the name comes from</h2>
<ul>${p.sources.map((x) => `<li>${esc(x.name)} (app <a href="${lora.app(x.id)}">${x.id}</a>)${!x.source ? '' : /^https:\/\//.test(x.source) ? `: <a href="${esc(x.source)}">source</a>` : `: ${esc(x.source)}`}</li>`).join('')}</ul>
<p class="downloads">From <a href="${REPO}/blob/main/registry/apps.json">the app registry</a>; anyone can add or fix an entry by pull request.</p>`
    : '';
  const body = `
<p class="crumbs"><a href="${r}apps/index.html">All apps</a></p>
<div class="title-row"><h1>${esc(name)}</h1>${pageStar(`p:${p.key}`)}</div>
<p class="subhead muted">${named ? 'Project' : p.key.startsWith('app:') ? 'One app with an unknown deployer' : `Deployer ${esc(short(p.key))}`}</p>
${meta.now - apps.asOf > 3600 ? `<p class="chip">App calls run to ${utc(apps.asOf)}</p>` : ''}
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
<p class="downloads">${p.appsListed > p.apps.length ? `The 50 most used of ${n0(p.appsListed)} apps. ` : ''}Each app links to Lora.</p>
${accounts}
${sources}
<details class="more"><summary>Day by day</summary>
${table('days', dayColumns, p.daily.slice(-91).reverse(), { sortable: false })}
</details>
${finding ? howFold(finding.replace('<p class="finding">', '<p>')) : ''}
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
<h2>Where the data comes from</h2>
<ul>
<li><strong>Block headers</strong> from Nodely's Algorand indexer: every block's proposer, payout, fees, bonus and the accounts suspended in it, back to the start of staking rewards in January 2025.</li>
<li><strong>Accounts and supply</strong> from Nodely's algod API: each proposer's balance, status and reward eligibility, online stake, and the FeeSink balance.</li>
<li><strong>Names</strong> from the NFD API, verified links only, for proposers, the accounts on token pages and the deployers behind apps.</li>
<li><strong>Prices</strong> from CoinGecko, Binance, Coinbase and other public exchange and DEX pool data, as each section below says.</li>
<li><strong>Haystack, Alpha Arcade and Lofty</strong> figures from their documented APIs and public pages, and <strong>Zillow</strong> estimates read by hand from its property pages.</li>
<li><strong>Older token, app and Falcon days</strong> can also come from the site's own Algorand node, which counts them block by block. Those days fill only gaps, and are checked against the block headers where the site has them.</li>
<li><strong>Algorand holdings and published totals</strong>, copied by hand from Algorand's transparency reports and monthly reports into <a href="${REPO}/tree/main/registry">a file in the repo</a>.</li>
</ul>
<h2>Quantum</h2>
<ul>
<li><strong>Falcon transactions</strong> are the transactions the indexer lists with a post-quantum signature (<code>pqsig</code>): native Falcon-1024 accounts, live on mainnet since August 20, 2026. The earlier way of using Falcon, a logic signature that checks the signature in a program, isn't counted. Algorand's own totals can differ for that reason, and in how they count.</li>
<li><strong>Windows:</strong> the last hour and 24 hours are counted from 5-minute buckets of the last two days; the longer windows are whole UTC days ending today, so they include today so far. A window only appears once the chain has been live that long, and Since launch is everything from August 20, 2026. Active accounts are different senders in the window.</li>
<li><strong>Adoption</strong> counts each account on the day it was first seen signing with Falcon (cumulative). Early days can only rise until the history is fully read.</li>
<li><strong>Accounts</strong> are the sender of those transactions. Days are UTC days. A page of the indexer's answers is about 5 MB, so the first collection reads the history backwards from today a few days at a time and takes about a day; the page says so until it has reached the start.</li>
</ul>
<h2>Compare</h2>
<ul>
<li><strong>Cost of a payment</strong> is a plain transfer priced at the current fee rate and coin price (prices from the Markets table). Algorand's is 0.003 ALGO, the price of a payment signed with a post-quantum Falcon signature: its larger size adds twice the 0.001 ALGO base fee (Algorand's fee documentation). A standard Ed25519 payment costs the 0.001 ALGO base. Bitcoin's rate is the fastest recommended rate from mempool.space times 141 virtual bytes, a typical one-input, two-output transfer. Ethereum's is the gas price from a public node times 21,000 gas. Solana's is its fixed signature fee of 5,000 lamports. Priority tips and busy-time surges are not included.</li>
<li><strong>Post-quantum, piece by piece</strong> is checked by hand against each chain's published pages, not collected; the page gives the date. Live means on the main network today, and a date beside Planned is the chain's own target.</li>
<li><strong>Time to final</strong> is when a payment can no longer be reversed: Algorand's block time, Bitcoin's usual six confirmations (about an hour), Ethereum's two epochs (about 13 minutes) and Solana's finalised commitment under Alpenglow (about 0.2 seconds, as <a href="https://blog.stake.fish/solana-after-alpenglow-data/" rel="noopener">measured in December 2026</a>). Bitcoin's and Ethereum's are protocol figures; none of the three is measured live here.</li>
<li><strong>Next block maker</strong> is whether anyone can tell who makes the next block before it appears, checked by hand. Algorand's is drawn privately and shows itself only by proposing (<a href="https://dev.algorand.co/concepts/protocol/overview" rel="noopener">Algorand's docs</a>); Bitcoin's is whoever mines it; Ethereum fixes its proposers at least one epoch, 6.4 minutes, ahead (<a href="https://eips.ethereum.org/EIPS/eip-7917" rel="noopener">EIP-7917</a>); Solana publishes its leader schedule an epoch in advance (<a href="https://docs.anza.xyz/consensus/leader-rotation" rel="noopener">Anza's docs</a>). "Harder to attack in advance" means the next block maker cannot be picked out and attacked before it proposes, as it can where it is known ahead.</li>
<li><strong>Banks and apps</strong> are the providers in Wise's public comparison of sending $500 to each currency. The cost is what the recipient gets short of the mid-market rate, so it covers the fee and the exchange-rate margin. Quotes are refreshed about hourly.</li>
</ul>
<h2>Validation</h2>
<ul>
<li><strong>Paid to validators</strong> is the sum of each block's proposer payout. A block pays nothing when its proposer isn't eligible for rewards, which is why the share of blocks that pay out stays near the community's share of stake.</li>
<li><strong>In dollars</strong>, each day's payouts and fees are multiplied by that day's ALGO price (CoinGecko: the day's last reading since this site began collecting it, and the day's opening price before that, for the past year), and a month is added up only when every one of its days has a price. The price is the market price of ALGO, so this is what the same ALGO was worth, not what Algorand spent.</li>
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
<h2>Ways to stake</h2>
<ul>
<li><strong>The list</strong> follows <a href="https://algorand.co/staking-rewards/">Algorand's staking page</a>. A way is measured when the chain shows which accounts stake for it; the others are listed with the reason they aren't.</li>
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
<li><strong>Paid stakers, a year</strong> is what a validator's pools were paid over Stake's last 30 days, divided by what's staked with it now, scaled from the window's rounds to a year's at the current block time, less its commission. It's a simple yearly rate: payouts compound for stakers, which adds a little. No rate is given where a validator proposed far more blocks than its stake now could, because stake has left. Stake added during the window makes a rate look lower, and over 30 days luck still moves small validators' numbers.</li>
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
<li><strong>The transfers chart</strong> on a token's page has buttons for 7, 30, 60, 90 and 180 days and a year, drawn one column a day from the same daily counts as the table below it (days not collected yet are blank), and All, one column a month since the first collected. A month adds up only the days collected so far, and a token the archive trimmed out of an old month counts 0 there, so early months can read low until the history is complete. There is no 1 hour or 24 hour chart: those windows keep totals, not a series. Each range is drawn when the site is built, so the buttons only switch between them.</li>
<li><strong>Pool receipts</strong> (Tinyman and Pact pool tokens) are left out of the Tokens table; each pool shows on the page of the tokens inside it.</li>
<li><strong>Holder activity</strong>: for the 10 largest holders of each token with a page, the indexer's transfers of that token over the last 7 days are tallied each week: how many, and how much the account sent and received (DEX swaps included), net being received minus sent. An account too busy to read in two indexer pages is left blank rather than estimated.</li>
<li>Pools have the same table on Earn and on a token's page (pool, exchange, yearly rate, TVL, button), and each Pact or Tinyman pool on Earn has its own page at /pool/ with its rate split into fees and farm. Lofty pools open the property's token page. Liquidhog's LP receipts are left out of the Tokens list, as other exchanges' pool tokens are, and are not listed on Earn.</li>
<li><strong>ALGO</strong> has a page like every token's, at /token/0/: its price, where to stake and earn it, and its pools.</li>
<li>Links to Haystack, Alpha Arcade and Lofty carry this site's referral codes, so each may reward the site for them. It costs the visitor nothing extra.</li>
<li><strong>Buy or earn yield on Haystack</strong> links to the token's page on hay.app when Haystack's own API says it has one (checked every six hours, 100 tokens a request). A token without a Haystack page, usually one with no pool on Pact or Tinyman, shows no button. If Haystack's API can't be reached, a token that is in a Tinyman or Pact pool here counts as having a page.</li>
<li>Every token on the leaderboards, the top ${PAGE_TOP} of each window, has a page, so pages come and go as activity changes. Other tokens link to Lora.</li>
<li><strong>Transfers each day</strong> count the same transfers and active wallets as the leaderboards, one UTC day at a time. Today is partial.</li>
<li><strong>Largest holders</strong> are the accounts holding more than 0.1% of the circulating supply each, from Nodely's indexer, refreshed weekly (daily for USDC, USDt, xALGO, tALGO, HAY and ALPHA). HAY staked in Haystack and ALPHA staked on Alpha Arcade are counted under each staker, not under the staking app. Circulating supply follows <a href="https://dev.algorand.co/arc-standards/arc-0054">ARC-54</a>: the total supply minus what the reserve account holds and what has been sent to the ARC-54 burn address. Neither the reserve nor the burn address is listed. Big holders are often DEX pools, lending apps or exchanges holding tokens for many people, so a large share isn't necessarily one person's.</li>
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
<h2>Builders</h2>
<ul>
<li><strong>Projects</strong> are the public repositories on GitHub tagged algorand (the topic), counted by GitHub's own search: all of them, those pushed to in the last 30 days, and those created in the last 30 days and 12 months. Forks are not counted. A tag is the owner's choice, so the counts measure open-source activity, not everything built on Algorand.</li>\n<li><strong>Teams</strong> are the GitHub organisations of the Algorand project, Algorand, TxnLab, Pera Wallet, Akita Labs, Galaxy Pay, Folks Finance and GoPlausible. Each team's projects are all its public repositories that aren't forks or archived, counted as updated if pushed to in the last 30 days. "Busiest this month" is those projects ranked by stars.</li>
</ul>
<h2>Lending</h2>
<ul>
<li><strong>Pools</strong> are read from each Folks Finance v2 pool app's own state: total deposits, total variable and stable borrows, and the borrow and deposit rates, which are yearly rates the pool has set from its utilisation. Dollar values use the oracle prices Folks Finance's loan apps use. A pool whose asset has no oracle price is listed without a value. Utilisation is borrowed over deposited.</li>
<li><strong>Over time</strong> is one snapshot a day, the last of each UTC day, of the dollars deposited and borrowed (valued at the oracle prices of that moment, so they move with ALGO's price too), and the open loans. History starts when this site began keeping it and isn't backfilled.</li>
<li><strong>USDC</strong> is read from the indexer about hourly: its total supply minus what the issuer's reserve account holds, the burn address and Circle's two pre-mint reserve accounts, which is what is in circulation. The change over 7 and 30 days compares with the reading on the nearest earlier day, so it starts blank and fills in as days are kept. Share lent out is what Folks Finance holds as deposits of that coin over the circulating supply.</li>
</ul>
<h2>Properties</h2>
<ul>
<li>The Properties page lists every property on Lofty's marketplace, from Lofty's documented public API (properties and liquidity pools only: nothing about any account). Each property is an Algorand token. Total investment, monthly rent and projected yield are Lofty's own figures, shown as Lofty lists them: a projection is not a promise. The pool figure is the dollars in the property's Lofty pool. Gross rent yield is calculated here (a year of Lofty's rent over its total investment), so it is not Lofty's own "average yield", which Lofty shows only on its site. Where available, Zillow's own estimate and rent estimate sit beside them, read from each property's Zillow page and compared with Lofty's listing (address, beds, baths and size) before being shown. Where Zillow's record differs, a note says how, and where it describes something else (one unit of a building, or vacant land) nothing is shown. Figures are refreshed about monthly.</li>
</ul>
<h2>Predictions</h2>
<ul>
<li>The Predictions page finds Alpha Arcade's markets on the chain (every contract its market creator made, read for its question, close time and the USDC it holds). Multi-choice markets are one contract per option, so they are listed once with their options added up. Each market has its own page, with the link to trade it, its odds and its liquidity-reward pool, all taken from Alpha Arcade's public market list (read with a read-only key, every few hours); the same reward pools make up the Market making table on Earn. A reward pool is what Alpha pays for resting orders near a market's midpoint, so it is shown as a pool and not as a yearly rate.</li>
<li>Haystack's up-or-down price markets come from its documented API, read about every half hour, and are shown first. The split between the two sides is the money on each, not a probability.</li>
</ul>
<h2>Earn</h2>
<ul>
<li>Rates are measured here, except where a row says it is the provider's own published figure. <strong>Staking</strong>: for ALGO (liquid staking with Folks Finance or Tinyman) it is what stakers were actually paid over 30 days after the provider's fee, the same measure as the Stake page; HAY and ALPHA staking are the USDC fees paid into each one's staking account over 30 days (ALPHA: the 70% stakers' share Alpha states), scaled to a year over the staked amount at Tinyman's price (Pact's when that can't be read). <strong>Lending</strong> rows are Folks Finance's own deposit rate in each pool's on-chain state; where an asset has two Folks pools, the bigger is the main pool and the other is listed as isolated, matching how Haystack labels them. <strong>Pools</strong> include Lofty's property pools (the USD side, at Lofty's own 30-day rate). Otherwise they are the fees each pool earned over a week, scaled to a year and divided by what the pool holds: Pact's own 7-day fee figure, and for Tinyman the rates Tinyman's own analytics publish for each of its 40 biggest pools.</li>
<li>For a Pact pool the total is its fees plus its farm: the farm rate is Pact's own published figure for each live farm (and Tinyman's for its pools) (the rate on what is staked in it), added to the fees, as Haystack does. Tinyman's farm rate is its own published staking-program rate for the pool. Concentrated-liquidity pools are left out, since their return depends on the range chosen.</li>
<li>Staking and lending are listed from $10K, pools from $5K (Lofty's property pools from $500 on the USD side), and Pact's single-token farms from $1K (at Pact's published rate). Rates move with activity and are not a promise. Each row's button opens that asset's or pool's own page on Haystack, where the deposit is made.</li>
</ul>
<h2>DeFi</h2>
<p>The DeFi page counts each protocol from the source itself, not an aggregator, and the headline is their sum. <strong>Réti</strong> is the ALGO staked in its pools, <strong>xALGO</strong> the ALGO behind it, <strong>tALGO</strong> (Tinyman's liquid staking) the ALGO in its staking accounts, and <strong>Folks Finance Lending</strong> the pool deposits less what is borrowed (without xALGO and tALGO, whose ALGO is already counted as staked), all from the chain tables on this site. <strong>Pact</strong> is the dollar value of its pools from Pact's own API, retired pools included since their funds are still on chain. <strong>Tinyman</strong> is counted once a day from its v2 pool accounts on the chain (every account opted in to its validator app that holds a pool token): each pool is worth its two sides at Tinyman's own asset prices, and a pool with only one priced side counts that side twice. <strong>Alpha Arcade</strong> is the USDC held by its prediction-market contracts (every market its creator account made that is open or ended in the last 30 days; each contract's own account holds the collateral behind its YES and NO tokens). <strong>Tardly</strong> is the ALGO in its Réti pool; it is already inside Réti's figure, so it is shown but not added to the total again. <strong>Haystack</strong> is the HAY in its staking escrow account at Tinyman's HAY price, or the Pact price when Tinyman's can't be read. <strong>Myth Finance dualSTAKE</strong> is the ALGO held by all of its token contracts (every contract made by Myth's deployer account, each holding its staked ALGO in its own account). ALGO and HAY are priced at the current market price. A protocol appears only when its figure can be read this way; the headline's daily history starts on December 23, 2026, when what is counted last changed. <strong>Alpha Arcade staking</strong> is the ALPHA held by its staking account (found from the staking page's own reads) at Tinyman's ALPHA price (Pact's when Tinyman's can't be read); the yearly rate in <code>defi.json</code> is the 70% stakers' share (as Alpha's page states) of 30 days of USDC fees received, scaled to a year. <strong>Lofty</strong> is the total investment of its listed properties as Lofty states it (the Properties page), each property being an Algorand token.</p>
${cross ? `<h2>Cross-checks</h2>
<p>A few totals from this site beside <a href="${cross.source}">DefiLlama's</a> count of the same thing on Algorand, so you can see where two independent counts agree. DefiLlama's figures are read from its public API every few hours and are as of ${utc(cross.asOf)}; the other figures come from the tables on this site. Small gaps are expected: the two read at different moments, and each one decides for itself what counts.</p>
${table('cross-checks', [
  { key: 'label', label: 'What', html: (r) => `${esc(r.label)}<br><span class="muted">${esc(r.what)}</span>` },
  { key: 'ours', label: 'ALGO Tables', num: true, fmt: (v) => (v > 0 ? `$${compact(v)}` : '—') },
  { key: 'theirs', label: 'DefiLlama', num: true, fmt: (v) => (v > 0 ? `$${compact(v)}` : '—') },
  { key: 'diff', label: 'Difference', num: true, fmt: (v) => (ok(v) ? `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toFixed(1)}%` : '—') },
], cross.rows, { sortable: false })}` : ''}
<h2>Governance</h2>
<ul>
<li><strong>Read from the chain only.</strong> Tinyman's farm reward vote (app 2200609638) and yes/no proposals (app 2200608887): each vote's box gives its times and, for proposals, the tally; each account's ballot is in the log of its call, which also adds up to the farm totals pool by pool. Folks Finance's votes are not on Algorand, so they are not here.</li>
<li><strong>Vote %</strong> is a pool's share of the TINY Power cast in that cycle, and <strong>Change</strong> is the difference in that share from the cycle before, in percentage points. A proposal passes when quorum (votes for plus abstentions) is met and more is cast for than against.</li>
<li><strong>Proposal titles are not on the chain.</strong> A few are added by hand; the rest show their number.</li>
</ul>
<h2>Flows</h2>
<ul>
<li><strong>Payments</strong> of 100,000 ALGO or more, read from Nodely's indexer a day of rounds at a time, including payments apps make (inner transactions) and what's left in an account closed out to another. The last year is kept move by move, and older years are read back into totals for the longer windows.</li>
<li><strong>USDC transfers</strong> of 100,000 USDC (asset ${USDC_ID}) or more, read the same way, on their own page. USDC leaving its reserve account enters circulation and USDC sent back to it leaves circulation, so the reserve, named from the token's own settings, shows where USDC is issued and redeemed.</li>
<li><strong>Other tokens</strong>, on their own page: transfers worth 50,000 ALGO or more at today's pool price, for tokens whose pools hold at least 100,000 ALGO on one side. Pool tokens and Folks Finance deposit receipts are left out.</li>
<li><strong>Names:</strong> exchanges and Algorand from the cited labels described under Accounts; protocol accounts, the USDC reserve, Réti pools, the other staking contracts and apps' own accounts from the chain; any other account by its own NFD. The rest are unlabelled. The labels come from a list of the largest ALGO holders, so exchange accounts that mostly hold USDC may be unlabelled.</li>
<li><strong>Windows</strong> run from the last hour to the last year, as on Tokens and Apps, and Flows adds 2, 3 and 5 years and All; each section of a Flows page covers its window, except the day-by-day table, which shows every day collected. Account pages and the CSV cover the last 90 days. The 1y page lists the 3,000 accounts that sent the most. On Flows, Tokens and Apps the chart covers the window too: a column every 5 minutes for the last hour, every hour for the last 24 hours, and every UTC day for the longer windows.</li>
<li><strong>Who sent the most</strong> ranks every account in a large move in the window by what it sent in them, next to what it received and the difference. It counts only moves of 100,000 ALGO or USDC or more, so it ranks the large movers, not all of an account's activity. Every such account is listed, so the find box reaches all of them.</li>
<li><strong>Labelled accounts</strong> leave out moves between two accounts with the same label. Labels cover only the largest accounts, so a move from a labelled exchange account to one of the same exchange's unlabelled accounts still counts as sent.</li>
<li>Accounts in a move of 1M ALGO or 1M USDC or more get a page, and every account page lists its large payments and USDC transfers.</li>
</ul>
<h2>Bonfire</h2>
<ul>
<li><strong>Burned</strong> is everything at the ARC-54 burn address, read from the indexer once a day: its ALGO balance and its tokens. Tinyman V2 and Pact liquidity tokens burned there count for what is inside them (their share of each pool's reserves), added to the ALGO and to each token. Tinyman V1 and Algofi liquidity tokens aren't opened and show only as tokens.</li>
<li><strong>Value in ALGO</strong> is what the amount would fetch sold into the pools, not price times amount: a pool can only pay the ALGO it holds, so a huge amount against a small pool is worth less than the pool's depth. Depth sums every Tinyman and Pact pool for the token; tokens with no pool have no value. It's an estimate of liquidity, not a bid.</li>
<li><strong>Over time</strong> is one reading a day, starting from the first day every pool had been read; days before that aren't rebuilt. Today's reading is replaced by each run.</li>
</ul>
<h2>Accounts</h2>
<ul>
<li><strong>Balances</strong> come from Nodely's indexer: every account holding over 1 million ALGO, listed every 6 hours. Shares are of all ALGO in accounts, from algod's ledger supply.</li>
<li><strong>Biggest changes</strong> compare today's balances with a snapshot of the same list kept once a day (the last listing of each UTC day, in whole ALGO, 35 days back), so a comparison appears once a snapshot that old exists. Only accounts over the threshold at both times are ranked, so an account that crossed it, or fell below it, isn't, and a balance moving between one owner's accounts shows as both a rise and a fall.</li>
<li><strong>Folks Finance loans</strong> on an account page list the collateral an account has deposited and what it has borrowed, from the loan apps' records (a loan lives in its own account, which names its owner). They are read about every run with the loan scan (<code>data/folks-loans.json</code>), so they can be a few minutes old; a loan holding under $1 is left out, and so is one with an asset the oracle doesn't price, such as a liquidity token. Amounts include interest to the read time and are valued in ALGO like the holdings above, at spot prices. Collateral isn't in the account's wallet, so it is not in the holdings total.</li>
<li><strong>Liquidity pools</strong> on an account page lists the Pact liquidity tokens the wallet holds, and the Tinyman ones for pools with a page here: the account's share of each pool (its tokens over all issued) and what that share is worth at spot, split the same way as the holdings above. Pools with a page here link to it. Other tokens without a page are only counted; search an asset ID to see one. Tokens staked in a farm or held by a contract are not in the wallet, so they are not counted.</li>
<li><strong>Biggest liquidity providers</strong> on a pool's page are the accounts holding at least 1% of the pool's liquidity tokens, read once a day for every pool that has a page. Tokens staked in a farm count for the farm's account.</li>
<li><strong>In Tardly's no-loss lottery</strong> on an account page is read from the chain when the page opens: Tardly's app (2875198019) keeps a box for each depositor, named by the account's public key, that points to a slot in its list of amounts; the ALGO in that slot is what the account has entered, and the slots add up to the lottery's own total. The share is that amount over the total in the draw, and the next draw's round comes from the app's own state (time at about 2.8 seconds a round). It only appears for accounts that have ALGO entered.</li>
<li><strong>Staked in Haystack</strong> on an account page is read from the chain when the page opens: the Haystack staking app (3321763884) keeps a box for each staker, named by the account's public key, and the first 8 bytes of it are the HAY staked (6 decimals). It shows the stake only, not rewards waiting to be claimed, and is valued like the holdings above.</li>
<li><strong>Holdings</strong> on an account page are valued in ALGO the way the Bonfire page values what is burned: what the amount would fetch sold into the Tinyman and Pact pools for that token, not price times amount, with the Tinyman and Pact liquidity tokens the account holds opened up into their share of each pool. Tokens whose pools hold under $1,000 on one side are left out and counted as a number. Prices and depths are read about twice a day (<code>data/portfolio.json</code>). The balance in the opening sentence follows the live chain balance when it differs from the six-hourly snapshot, with the snapshot's figure beside it.</li>
<li><strong>Online</strong> is the account's participation status, and <strong>takes rewards</strong> its incentive eligibility, as on Stake.</li>
<li><strong>What it is</strong> comes from the chain where it can: the FeeSink and the rewards pool are protocol accounts, and an app's own account is named by its app and project. Exchanges and Algorand can't be named from the chain, so their labels come from <a href="${REPO}/blob/main/registry/labels.json">a file in the repo</a> that cites a source for each, today Haystack's ALGO and USDC holders lists. The site shows the source wherever it shows a label. ALGO Tables doesn't label private individuals.</li>
</ul>
<h2>Markets</h2>
<ul>
<li><strong>Coins</strong> are a list chosen by hand: Bitcoin and Ethereum as benchmarks and the blockchains that compete with Algorand or are often compared with it (Solana, Cardano, Stellar, Hedera, Avalanche, Aptos, Sui, NEAR and others), plus ALGO. Meme coins, exchange tokens, gold, stablecoins, tokenised funds and wrapped, staked or bridged copies of another coin are left out on purpose. They are coins, not whole blockchains, and a coin's market cap is CoinGecko's. The list is read about hourly.</li>
<li><strong>2, 3 and 5 years</strong> come from public daily candles (the day's opening price against today's price): Coinbase's, with the days it lacks from Binance's and then KuCoin's (USDT treated as a dollar). A coin too young for a window shows a dash. An exchange's days are only used if its price about a year ago is within a third of CoinGecko's, in case two coins share a symbol. These are read a few coins per run, once, since old days don't change.</li>
<li><strong>Changes</strong> are a coin's current price against its price 1 hour, 24 hours, 7, 30 and 365 days ago from CoinGecko's list, and against the start of the day 90 and 180 days back from its daily prices, which are read a few coins per collector run, so a coin's 90 and 180 day figures can be blank for the first few hours. A window ends now, so the 24-hour figure is a rolling day. <strong>Against BTC</strong> divides a coin's change by Bitcoin's over the same window.</li>
<li><strong>Live prices:</strong> while the Markets page is open, the Price change and Against BTC tables ask for current prices (your browser asks directly, only while the tab is visible): CoinGecko about once a minute for every coin (one call that also gives the exact 1-hour and 24-hour changes, so those two windows are worked out fresh each minute), and Binance's public price stream for the coins it lists against USDT, which is treated as a dollar: the page takes the latest streamed price at each 15-second redraw (and asks Binance every 15 seconds in case the stream drops). A Binance price is used only if it is within 3% of CoinGecko's latest, in case two coins share a symbol. Each change is recomputed from the page's own numbers: a coin's price at the start of a window is its price divided by one plus its change, so a new price gives a new change. A table sorted by one of those columns stays sorted as they move. Green is a rise and red a fall, with a triangle for the direction and no sign (two decimals for the hour, one for the rest); the price itself stays plain and is redrawn once every 15 seconds with the latest price: the number changes and flashes green or red, fading to plain over about six seconds, then holds still and plain until the next redraw. The Where ALGO stands table and its places refresh with the rest of the site, not live. Prices under $1 show four significant digits. The Against BTC table also shows each coin's price in BTC (its dollar price over Bitcoin's), live the same way.</li>
<li><strong>#</strong> is CoinGecko's market cap rank, so it skips the coins left out. <strong>Place</strong> is ALGO's rank by change among the coins with a figure for that window, shown once at least 20 have one: 1st had the best change. Prices only, from <a href="https://www.coingecko.com/">CoinGecko</a>; nothing here says what a price will do.</li>
</ul>
<h2>Technicals</h2>
<ul>
<li><strong>Candles</strong> come from Binance's public market-data endpoint (ALGO against USDT, which is treated as a dollar) or, for coins it doesn't list, from Coinbase's public candles; where the exchange listed a coin only recently, Gate.io's public daily candles supply the older days, once, when its prices match. Each coin uses the first source whose latest price is within about a fifth of CoinGecko's, in case a symbol belongs to two coins. Daily candles are kept for the coin's whole history, with a few older pages read every run until they reach its first day; 5-minute and hourly candles are read each run for the last day and the last 12 days.</li>
<li><strong>Range:</strong> the high and low over a window, from 5-minute candles for the last hour and day, hourly candles for 7 days and daily candles for 30 days to 5 years and all time. A coin shows a dash for a window longer than its history. <strong>From high</strong> and <strong>from low</strong> are the price against each; <strong>where in the range</strong> is 0% at the low and 100% at the high. The price is the latest candle's close, so a new high or low is counted at once. All time is the coin's history on that exchange, which can begin after the coin's very first trades.</li>
<li><strong>RSI</strong> is Wilder's 14-period relative strength index of closing prices, from 0 to 100, and an <strong>average</strong> is the plain mean of the last 20, 50, 100 or 200 closes: hourly candles for the 1 hour readings, daily for the 1 day readings. These describe what the price has done; they are not buy or sell signals, and this site gives none.</li>
<li><strong>Charts:</strong> ALGO's price is its daily close (today's is the latest price) on a log scale, with the plain average of its last 50 and 200 closes; the comparison rebases ALGO, Bitcoin, Ethereum and Solana to 100 on the first day of the range. Long ranges thin to about one point per few days so the page stays light. The charts are drawn when the site is built, so they move with the collector, not live.</li>
<li><strong>Live:</strong> on the Technicals page, ALGO's range table is recomputed from the header price every 15 seconds. In the all-coins table, the price and the columns worked out from it (against the 50 and 200-day averages, from the 1-year and all-time highs, where in the 1-year range) follow Binance's price stream the same way for the coins it lists, with the price flashing green or red as on Markets; RSI, the averages themselves and the coins Binance doesn't list refresh with the collector.</li>
</ul>
<h2>Search</h2>
<ul>
<li>The search box finds every account, token, project and app with a page here. Any other address opens a live lookup, and so does a link to an account without a page, such as a smaller one on Flows. Your browser asks Nodely's public API for it directly: its balance, status and tokens, and for an online account its last block, heartbeat and key, with the same check for a quiet node, as of that moment. Any other number links to Lora as an asset or an app.</li>
<li><strong>Watchlists:</strong> a star beside each name on Stake, Accounts, Réti, Tokens, Apps, Flows, Markets, Properties and Earn adds it to your watchlist, as do the star beside the name on a page of its own and the find box on the Watchlist page, and the ★ Watchlist button above a table shows only your starred rows. A star belongs to the account, token, project, app, validator or coin, so it carries across tables and windows. They're kept in your browser, not on any server, so they're per device; the button remembers whether it was on.</li>
<li><strong>Sorting</strong> a table by a column puts it in the address, so a copied link opens the table sorted the same way, and the time-window links keep it.</li>
<li><strong>Long tables</strong> show their first 100 rows, in whatever order they're sorted, with a button under them for the rest. Every row is on the page, so a table's find box, sorting and the watchlist reach all of them; the button remembers your choice per table.</li>
</ul>
<h2>Data status</h2>
<ul>
<li>The <a href="../status/index.html">status page</a> lists each part of the collector with when it last worked and, if its latest attempt failed, why. <strong>Failing</strong> means the latest attempt failed and it hasn't worked in the last hour; <strong>Retrying</strong> means it failed but worked within the hour; <strong>Paused</strong> means it reads from Nodely and the day's quota is used up. The failure notes are the first line of the error the collector got.</li>
<li><strong>Nodely quota:</strong> chain data comes from Nodely's API, on its Unlimited plan for public-good projects. Each run reads within its own allowance so the collector stays gentle; if Nodely ever limits it (the free tier allows 5 GB a UTC day until 1 January 2027, 2 GB after), chain data waits for the reset at 00:00 UTC while prices and candles carry on. The usage shown is what this collector has read, so it can sit a little under Nodely's own count.</li>
<li><strong>History still filling</strong> shows how much older data the collector still has to read, a little per run.</li>
</ul>
<h2>Freshness and failures</h2>
<p>A GitHub Actions job runs about every 15 minutes. Each run picks up new blocks and asset transfers, refreshes a slice of accounts and names, and spends any spare time filling in history. Before publishing, it checks that every round is counted exactly once and that no day pays more than the bonus allows; if a check fails, nothing is published and the site keeps its last good version. If a source is down, the run publishes what it has and lists the problem in <a href="../data/manifest.json">the data status file</a>.</p>
<p>The bar at the top of each page counts down to the next refresh. When new data lands, an open page fetches the new version and swaps its content in without reloading, keeping your scroll position, filter boxes and open sections; it waits while you type, pauses while the tab is hidden, and falls back to a normal reload if anything is off. The Auto-update button turns this off, and a Refresh now button appears instead. The site is dark by default; the button in the header switches to light, and the choice is kept in your browser.</p>
<p><strong>USD | ALGO switch:</strong> one switch in the header changes every amount on every page, converted at ALGO's live price (the build-time price until it loads). The choice is kept in this browser. Charts convert their whole history at that same price. ALGO's own price on Technicals stays in dollars, since it is the rate everything else converts at.</p>
<p><strong>Link previews:</strong> when a page is shared in a chat app or on social media, the preview shows a picture with the page's name and the same headline figure its card has on the home page. Each main page has its own picture, redrawn every update; account, token, pool and project pages use the page's section picture, and any other page uses the default.</p>
<p><strong>ALGO's price in the header and the tab title:</strong> next to the brand on every page, ALGO's price with an arrow and its change over the last 24 hours, and the same reading at the front of the browser tab's title, followed by the page and site names. Your browser listens to Binance's public price stream (ALGO against USDT, treated as a dollar), which pushes a new price about once a second (the header takes the latest one every 15 seconds), and asks the ticker every 15 seconds as a fallback, and CoinGecko if that fails. It keeps going in a background tab so the title stays current there; browsers slow a hidden tab's timers, often to about once a minute, and may freeze a tab they have put to sleep, in which case the title catches up when you return. The 24-hour change is Binance's rolling day: the price now against the price 24 hours ago. The price is redrawn once every 15 seconds: the number changes and flashes green or red, fading to plain over about six seconds, then holds still and plain until the next redraw; the change stays green or red.</p>
<p><strong>Leaving the site:</strong> a link to another site first shows a reminder about phishing and wallet safety, with the address it is going to. Continue opens it; the tick box turns the reminder off for good in your browser. Links within ALGO Tables are not affected.</p>
<h2>What the words mean</h2>
<ul>
<li><strong>Expected blocks:</strong> what an account's share of online stake predicts. An account with 1% of the stake should propose about 1% of blocks. Luck matters for small accounts, so the ratio only shows once 5 blocks are expected.</li>
<li><strong>Réti, "paid stakers":</strong> what a validator's pools were paid over the window, less its commission, as a yearly rate of what is staked now. Over 30 days luck still moves small validators, so commission and blocks against expected are steadier guides. Pools under 30,000 ALGO are paid nothing for their blocks.</li>
<li><strong>Tokens:</strong> a transfer is any asset transfer of a non-zero amount, including the ones apps make, such as DEX swaps. Active wallets are the addresses that sent or received the token. Names and units are set by each token's creator and aren't checked; the asset ID is what identifies a token.</li>
<li><strong>Apps:</strong> a call is any application call, including apps calling each other. Wallets are the accounts that signed the transactions behind the calls. A project is every app one account deployed, directly or through apps it made, named when its team publishes the app's ID.</li>
<li><strong>Technicals:</strong> RSI is Wilder's 14-period reading from 0 to 100 on closing prices. An average is the plain mean of the last 20, 50, 100 or 200 closes. "Price against it" is how far the price is above (▲) or below (▼) that average. Candles come from Binance (USDT treated as a dollar) or, for coins it doesn't list, Coinbase.</li>
<li><strong>Technicals, more readings:</strong> MACD is the gap between 12- and 26-close averages of the closes against its own 9-close average. Bollinger bands sit 2 standard deviations either side of the 20-close average, and ATR is the average distance the price travels in one candle over 14 candles. Weekly readings use 7-day candles ending today.</li>
<li><strong>Technicals, plain words:</strong> they describe conditions, not what to do. Under each of ALGO's words is how many candles in a row it has held (hours, days or weeks; + means at least that many), and under Trend the price where it would change, from the current 50 and 200 averages, which move as new candles arrive. Trend is Up above both the 50 and 200 averages, Down below both, Mixed otherwise. Momentum is Flat when MACD is within a tenth of ATR of its signal line, else Rising or Falling. Stretch is Overbought at RSI 70 or more (or above the upper band) and Oversold at 30 or less (or below the lower band). Activity is Busy at 1.5 times the 30-day average volume or more, Quiet at 0.6 or less. Lined up is All up when the hour, day and week are each Up with Rising momentum, All down when each is Down and Falling, and Split otherwise. The all-coins table uses daily candles.</li>
<li><strong>Technicals, volume, depth, futures and exchange wallets:</strong> order book depth is the dollars of resting buy orders (bids) and sell orders (asks) within 1% and 2% of the middle price on Binance and OKX, read about every 30 minutes; it shows how much it would take to move the price, and orders can be pulled at any time. Volume is dollars traded on the exchange the candles come from, the last 24 hours against the average of the 30 days before. Funding rate, open interest, liquidations and the long/short ratio are OKX's, for ALGO's USDT perpetual, read about every 15 minutes: funding is what longs pay shorts (or the reverse) every 8 hours, open interest is the dollar value of open contracts, liquidations are the forced closes OKX lists, added up over a rolling day from when the site began watching, and accounts long is OKX's hourly share of accounts with a long position. Change in ALGO held on labeled exchange wallets is the net change in what the labeled exchange accounts on the Accounts page hold, against the daily snapshot that many days back (accounts present in both only); it covers those accounts, not every exchange wallet, and moves between them cancel out.</li>
<li><strong>Circulating supply:</strong> the total minus what the issuer's reserve holds (and for USDC, Circle's pre-mint reserve accounts) and what has been burned. Exchange accounts count as circulating. Only USDC and USDt are counted among stablecoins.</li>
<li><strong>Flows:</strong> every payment of 100,000 ALGO or more and every transfer of 100,000 USDC or more, read from the chain, including the ones apps make and accounts closed out to another. <a href="../flows/other/index.html">Other tokens</a>: transfers worth 50,000 ALGO or more at today's pool price, for tokens whose pools hold at least 100,000 ALGO on one side, leaving out pool tokens and Folks Finance deposit receipts. A transfer valued at over 100 times what the pools hold is left out, since it could not be sold for that. Exchanges and Algorand are named from cited labels, staking contracts and apps from the chain, and other accounts by their own NFD. An exchange moving funds between its own accounts shows up too, so a payment to or from an exchange isn't necessarily a customer's. USDC leaving the reserve account is newly in circulation, and USDC sent back to it leaves circulation; the reserve is named from the token's own settings. Payments between accounts with the same label are left out of the labelled-account totals.</li>
<li><strong>Accounts:</strong> names are the NFDs accounts set for themselves. The chain names protocol accounts and apps' own accounts; exchanges and Algorand are labelled from Haystack's holders list, since the chain can't name them. Labels only cover the largest ALGO accounts, so an exchange's smaller accounts count as unlabelled.</li>
<li><strong>Staking options:</strong> fees and accounts are read from each option's own contracts: Réti's registry, Folks Finance's xALGO app, Tinyman's tALGO app, the dualSTAKE contracts Myth Finance deployed, Valar's delegator contracts and Tardly's app, which stakes in one Réti pool already counted in Réti's total. Pact's pools holding 30,000 ALGO or more take part in consensus; Pact pays their rewards through its own program, so what an LP gets depends on that.</li>
</ul>
<h2>Data and code</h2>
<p>Every table is available as CSV and JSON, listed on the <a href="../data/index.html">Data page</a>. The collector is plain Node with no dependencies: <a href="${REPO}">${REPO.replace('https://', '')}</a>.</p>`;
  return page({ title: 'Method · ALGO Tables', description: 'How ALGO Tables computes its numbers.', depth: 1, active: 'Method', body, meta });
}

function notFoundPage({ meta }) {
  const body = `<h1>Not here</h1><p class="lede">Nothing at this address. ALGO Tables was rebuilt in November 2026 and the old tabs are gone, and token pages come and go as tokens move in and out of the top ${PAGE_TOP}. Start from <a href="/index.html">the home page</a> or <a href="/tokens/index.html">the tokens list</a>.</p>`;
  return page({ title: 'Not found · ALGO Tables', description: 'Page not found.', depth: 0, active: '', body, meta, root: '/' });
}

// Tinyman governance: the farm reward vote pool by pool, the yes/no proposals, and each account's ballot.
const VOTE_URL = 'https://app.tinyman.org/governance';
const day = (t) => utc(t).slice(0, 10);
function farmTable(v, before, r, id) {
  const was = new Map((before?.rows ?? []).map((x) => [x.lp, x.share]));
  const rows = v.rows.map((x, i) => ({ ...x, rank: i + 1, change: before ? (x.share - (was.get(x.lp) ?? 0)) * 100 : null }));
  const name = (x) => (x.pool && (EARN_POOLS.has(x.pool) || POOLS.pools[x.pool]) ? `<a class="tok" href="${r}pool/${x.pool}/index.html">${esc(x.name)}</a>` : `<strong>${esc(x.name)}</strong>`);
  return table(id, [
    { key: 'rank', label: '#', num: true },
    { key: 'name', label: 'Pool', html: name, sort: (x) => x.name },
    { key: 'power', label: 'Votes', num: true, fmt: n0 },
    { key: 'share', label: 'Vote %', num: true, fmt: (s) => `${(s * 100).toFixed(2)}%` },
    { key: 'voters', label: 'Voters', num: true, html: (x) => `${n0(x.voters)}${x.voters > 1 ? `<span class="muted sub">largest ${n0(x.top * 100)}%</span>` : ''}` },
    ...(before ? [{ key: 'change', label: 'Change', num: true, tone: true, fmt: (c) => (Math.abs(c) < 0.005 ? '0.00' : `${c > 0 ? '+' : '−'}${Math.abs(c).toFixed(2)}`) }] : []),
    { key: 'usd', label: 'TVL', num: true, fmt: (u) => (ok(u) ? usd(u) : '—') },
  ], rows, { sorted: { key: 'power', dir: 'descending' } });
}
const cycleTiles = (v) => `<div class="tiles">
${tile(v.open ? 'Voting closes' : 'Closed', day(v.end), `${utc(v.end).slice(11)}`)}
${tile('TINY Power voted', compact(v.total), v.snapshot ? `${n1((v.total / v.snapshot) * 100)}% of all TINY Power` : '')}
${tile('Voters', n0(v.voters), `${n0(v.rows.length)} pools voted for`)}
</div>`;
const cycleLinks = (farm, here, r) => `<details class="fold"><summary>Other cycles</summary>\n<p class="cycles">${farm.map((v) => (v.cycle === here ? `<strong>${v.cycle}</strong>` : `<a href="${r}governance/${v.cycle === farm[0].cycle ? '' : `cycle/${v.cycle}/`}index.html">${v.cycle}</a>`)).join(' ')}</p>\n</details>`;
const whoLink = (address, names, r) => `<a class="tok" href="${accountHref(address, r)}">${esc(names[address]?.name ?? `${address.slice(0, 5)}…${address.slice(-4)}`)}</a>`;

// What is open, scheduled or expected. Only the farm vote has a rhythm; proposals appear once they are on chain.
function scheduleTable(g, r) {
  const rows = g.schedule.map((s) => ({ what: `Farm reward vote, cycle ${s.cycle}`, state: s.state, opens: s.state === 'Expected' ? `about ${day(s.start)}` : utc(s.start), closes: s.state === 'Expected' ? `about ${day(s.end)}` : utc(s.end), rewards: `${day(s.rewardsFrom)} to ${day(s.rewardsTo)}` }));
  const live = g.proposals.filter((x) => ['Open', 'Upcoming', 'Awaiting approval'].includes(x.state));
  for (const x of live) rows.push({ what: x.title ?? `Proposal ${x.n}`, href: `${r}governance/proposal/${x.n}/index.html`, state: x.state === 'Upcoming' ? 'Scheduled' : x.state, opens: x.start ? utc(x.start) : '—', closes: x.end ? utc(x.end) : '—', rewards: '—' });
  return `${table('schedule-table', [
    { key: 'what', label: 'Vote', wrap: true, html: (x) => `${x.href ? `<a class="tok" href="${x.href}">${esc(x.what)}</a>` : `<strong>${esc(x.what)}</strong>`}` },
    { key: 'state', label: 'Status' },
    { key: 'opens', label: 'Opens (UTC)' },
    { key: 'closes', label: 'Closes (UTC)' },
    { key: 'rewards', label: 'Rewards run' },
  ], rows, { sortable: false })}${live.length ? '' : '\n<p class="muted">No proposal is open or scheduled.</p>'}`;
}

function governancePage({ g, meta, cycle = null }) {
  const at = cycle ? g.farm.findIndex((v) => v.cycle === cycle) : 0;
  const v = g.farm[at];
  const r = cycle ? '../../../' : '../';
  const latest = !cycle && v ? Object.entries(g.voters).flatMap(([address, x]) => x.farm.filter((f) => f[0] === v.cycle).map((f) => ({ address, time: f[1], power: f[2], pools: f[3] }))).sort((a, b) => b.time - a.time).slice(0, 25) : [];
  const names = g.voters;
  const body = `
<div class="title-row"><h1>Governance</h1><a class="buy" href="${VOTE_URL}" rel="noopener" target="_blank">Vote on Tinyman<span aria-hidden="true">↗</span></a></div>
<p class="lede">Tinyman's votes, read from the chain.</p>
${cycle ? '' : `<h2>Schedule</h2>\n${scheduleTable(g, r)}`}
${v ? `<h2>Farm reward vote, cycle ${v.cycle}${v.open ? ' <span class="muted">(open)</span>' : ''}</h2>
${cycleTiles(v)}
<input type="search" class="search" data-filter="farm-table" placeholder="Find a pool" aria-label="Find a pool">
${farmTable(v, g.farm[at + 1], r, 'farm-table')}
${cycleLinks(g.farm, v.cycle, r)}` : ''}
${cycle ? `<p><a href="${r}governance/index.html">Back to the current cycle</a></p>` : `
<h2>How did an account vote?</h2>
<input type="search" class="search" id="vote-search" data-root="${r}" placeholder="Find an account" aria-label="Find an account: address or NFD name" autocomplete="off" spellcheck="false">
<div id="vote-result" aria-live="polite"></div>
${latest.length ? `<h2>Latest votes</h2>\n${table('votes-table', [
    { key: 'time', label: 'When (UTC)', num: true, fmt: (t) => utc(t).slice(5, 16) },
    { key: 'address', label: 'Account', html: (x) => whoLink(x.address, names, r), sort: (x) => names[x.address]?.name ?? x.address },
    { key: 'power', label: 'TINY Power', num: true, fmt: n0 },
    { key: 'pools', label: 'Voted for', wrap: true, html: (x) => x.pools.map(([n, p]) => `${esc(n)} ${p}%`).join(', '), sort: (x) => x.pools.length },
  ], latest, { sorted: { key: 'time', dir: 'descending' } })}` : ''}
${g.proposals.length ? `<h2>Proposals</h2>\n${table('proposals-table', [
    { key: 'n', label: '#', num: true },
    { key: 'title', label: 'Proposal', html: (x) => `<a class="tok" href="${r}governance/proposal/${x.n}/index.html">${esc(x.title ?? `Proposal ${x.n}`)}</a>${x.end ? `<span class="muted sub">${x.state === 'Open' ? 'closes' : x.state === 'Upcoming' ? `opens ${day(x.start)}, closes` : 'closed'} ${day(x.end)}</span>` : ''}`, sort: (x) => x.n },
    { key: 'state', label: 'Result' },
    { key: 'for', label: 'For', num: true, fmt: compact },
    { key: 'against', label: 'Against', num: true, fmt: compact },
    { key: 'abstain', label: 'Abstain', num: true, fmt: compact },
    { key: 'voters', label: 'Voters', num: true, fmt: n0 },
    { key: 'turnout', label: 'Turnout', num: true, value: (x) => (x.snapshot ? (x.for + x.against + x.abstain) / x.snapshot : null), fmt: (t) => (ok(t) ? `${n1(t * 100)}%` : '—') },
  ], g.proposals, { sorted: { key: 'n', dir: 'descending' } })}` : ''}`}
${howFold('<p>Everything here comes from Tinyman\'s two voting apps on Algorand. Vote % is a pool\'s share of the TINY Power cast in the cycle; Change compares that share with the cycle before. Proposal titles are not on the chain; they are added by hand.</p>')}`;
  return page({ title: cycle ? `Tinyman farm vote, cycle ${cycle} · ALGO Tables` : 'Tinyman governance · ALGO Tables', description: "Tinyman's farm reward vote pool by pool, proposals and how each account voted, read from the Algorand chain.", depth: cycle ? 3 : 1, active: 'Governance', body, meta });
}

// One proposal: the result, then every account's ballot, largest first. Its text is not on chain, so it is linked.
function proposalPage({ x, names, meta }) {
  const r = '../../../';
  const cast = x.for + x.against + x.abstain;
  const share = (v) => (cast ? `${n1((v / cast) * 100)}%` : '—');
  const title = x.title ?? `Proposal ${x.n}`;
  const rows = x.ballots.map(([address, time, power, choice], i) => ({ rank: i + 1, address, time, power, choice, of: cast ? power / cast : 0 }));
  const top = rows.slice(0, 5).reduce((t, b) => t + b.of, 0);
  const body = `
<div class="title-row"><h1>${esc(title)}</h1><a class="buy" href="https://app.tinyman.org/governance/proposals/${x.id}" rel="noopener" target="_blank">Read it on Tinyman<span aria-hidden="true">↗</span></a></div>
<p class="lede">Proposal ${x.n} · ${esc(x.state)}${x.start && x.end ? ` · voting ${day(x.start)} to ${day(x.end)}` : ''}</p>
<div class="tiles">
${tile('For', compact(x.for), share(x.for))}
${tile('Against', compact(x.against), share(x.against))}
${tile('Abstain', compact(x.abstain), share(x.abstain))}
${tile('Voters', n0(x.voters), rows.length > 5 ? `the 5 largest cast ${n1(top * 100)}%` : '')}
${tile('Turnout', x.snapshot ? `${n1((cast / x.snapshot) * 100)}%` : '—', 'of all TINY Power')}
${tile('Quorum', x.quorumMet ? 'Met' : 'Not met', `${compact(x.quorum)} for or abstain`)}
</div>
${rows.length ? `<h2>Who voted</h2>
<input type="search" class="search" data-filter="ballots-table" placeholder="Find an account" aria-label="Find an account">
${table('ballots-table', [
    { key: 'rank', label: '#', num: true },
    { key: 'address', label: 'Account', html: (b) => whoLink(b.address, names, r), sort: (b) => names[b.address]?.name ?? b.address },
    { key: 'choice', label: 'Vote' },
    { key: 'power', label: 'TINY Power', num: true, fmt: n0 },
    { key: 'of', label: 'Share', num: true, fmt: (s) => `${(s * 100).toFixed(2)}%` },
    { key: 'time', label: 'When (UTC)', num: true, fmt: (t) => utc(t).slice(5, 16) },
  ], rows, { sorted: { key: 'power', dir: 'descending' } })}` : ''}
<p><a href="${r}governance/index.html">All Tinyman votes</a></p>`;
  return page({ title: `${title} · Tinyman proposal ${x.n} · ALGO Tables`, description: `How Tinyman holders voted on proposal ${x.n}, read from the Algorand chain.`, depth: 3, active: 'Governance', body, meta });
}

// A page names its own address as it's first written: rewriting thousands of files afterwards is slow on the Pi's card.
let siteDir = '';
const withCanonical = (path, html) =>
  html.includes('rel="canonical"') ? html : html.replace('<meta name="description"', `<link rel="canonical" href="${esc(`${SITE}/${path.slice(siteDir.length + 1).replace(/index\.html$/, '')}`)}">\n<meta name="description"`);
const writeOut = (path, data) => writeFileOut(path, path.endsWith('/index.html') ? withCanonical(path, data) : data);

export async function renderSite(dir, { tokenFlows, hayAssets = null, hayLinks = null, poolHolders = null, hayStakes = null, alphaStakes = null, lofty = null, predictions = null, yields = null, poolIdx = null, builders = null, compare = null, cross = null, sb, stake, tokens, apps, meta, manifest, appIds, largest = null, reti = null, retiPools = {}, governance = null, ways = null, flows = null, lending = null, markets = null, technicals = null, quantum = null, burnList = null, portfolio = null, health = null, folks = null, defi = null }) {
  siteDir = dir;
  // Where rendering time goes: each mark names the work done since the one before it.
  const times = [];
  let last = Date.now();
  const mark = (label) => { times.push(`${label} ${((Date.now() - last) / 1000).toFixed(1)}s`); last = Date.now(); };
  BUILD = /^[0-9a-f]{7,40}$/.test(process.env.GITHUB_SHA ?? '') ? process.env.GITHUB_SHA.slice(0, 12) : null;
  POOLS = poolIdx ?? { pools: {}, units: {}, hay: {} };
  HAYA = hayAssets?.by ?? {};
  HAYL = hayLinks?.by ?? {};
  POOL_LINKED = new Set();
  EARN_POOLS = new Map((yields?.pools ?? []).map((r) => [String(r.addr ?? r.poolId), r]));
  PORT = portfolio?.tokens ?? {};
  HOLD = poolHolders?.by ?? {};
  GOV = governance ?? null;
  HAY_STAKES = hayStakes;
  ALPHA_STAKES = alphaStakes;
  LP_OF = poolHolders?.lps ?? {};
  EARN_WAYS = new Map();
  for (const r of [...(yields?.stake ?? []), ...(yields?.lending ?? [])]) if (r.asset != null) EARN_WAYS.set(String(r.asset), [...(EARN_WAYS.get(String(r.asset)) ?? []), r]);
  HAS = { earn: Boolean(yields), properties: Boolean(lofty), predictions: Boolean(predictions), governance: Boolean(governance) };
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
  LIVE = { online: stake?.summary?.onlineStake, blockTime: sb?.headline?.blockTime, price: markets?.rows?.find((x) => x.id === 'algorand')?.price ?? null };
  mark('preparing');
  const assets = new URL('./assets/', import.meta.url);
  await cp(assets, `${dir}/assets`, { recursive: true });
  await writeOut(`${dir}/.nojekyll`, '');
  await writeOut(`${dir}/.well-known/nodely-verify.txt`, '43886e30c7cc11bbb8d560be6eea1f6b'); // proves to Nodely's portal that this site is ours, so its API accepts calls from our pages
  await writeOut(`${dir}/token/0/index.html`, algoPage({ mk: markets, yields, meta }));
  const loftyByAsset = new Map((lofty?.rows ?? []).filter((x) => x.asset).map((x) => [Number(x.asset), x]));
  CARD_LIST = [];
  await writeOut(`${dir}/index.html`, homePage({ governance, lofty, predictions, yields, builders, compare, defi, sb, stake, tokens, apps, largest, reti, ways, flows, lending, markets, technicals, health, quantum, burnList, meta }));
  await writeOut(`${dir}/accounts/index.html`, largest ? accountsPage({ largest, meta }) : accountsPendingPage({ meta }));
  await writeOut(`${dir}/validation/index.html`, securityPage({ sb, meta }));
  // The page used to live at /security-budget/; anyone with the old link lands on the new one.
  await writeOut(`${dir}/security-budget/index.html`, '<!doctype html><meta charset="utf-8"><title>Moved to Validation</title><meta http-equiv="refresh" content="0; url=../validation/"><link rel="canonical" href="../validation/"><p>This page is now <a href="../validation/">Validation</a>.</p>');
  await writeOut(`${dir}/stake/index.html`, stakePage({ stake, reti, meta }));
  if (reti) {
    await writeOut(`${dir}/stake/reti/index.html`, retiPage({ reti, meta }));
    for (const v of reti.rows) await writeOut(`${dir}/stake/reti/${v.id}/index.html`, validatorPage({ v, reti, meta }));
  }
  mark('main and validator pages');
  if (ways) await writeOut(`${dir}/stake/ways/index.html`, waysPage({ ways, meta }));
  for (const w of FLOW_WINDOWS) {
    if (flows) await writeOut(`${dir}/${flowPath('ALGO', w)}`, flowsPage({ f: flows.algo, w, meta }));
    if (flows?.usdc) await writeOut(`${dir}/${flowPath('USDC', w)}`, flowsPage({ f: flows.usdc, w, meta }));
  }
  if (!flows) await writeOut(`${dir}/flows/index.html`, flowsPendingPage({ meta }));
  if (!flows?.usdc) await writeOut(`${dir}/flows/usdc/index.html`, flowsPendingPage({ meta, unit: 'USDC' }));
  for (const w of OTHER_WINDOWS) if (tokenFlows || w === '24h') await writeOut(`${dir}/${flowPath('OTHER', w)}`, otherFlowsPage({ f: tokenFlows, w, meta, pages: pageSet(tokens ?? { pages: [] }) }));
  if (tokenFlows) await writeOut(`${dir}/data/flows-other.json`, { generatedAt: meta.generatedAt, ...tokenFlows });
  await writeOut(`${dir}/markets/index.html`, markets ? marketsPage({ mk: markets, meta }) : marketsPendingPage({ meta }));
  if (markets) await writeOut(`${dir}/data/markets.json`, { generatedAt: meta.generatedAt, source: 'CoinGecko', ...markets });
  if (health) {
    await writeOut(`${dir}/status/index.html`, statusPage({ health, meta }));
    await writeOut(`${dir}/data/health.json`, health);
  }
  await writeOut(`${dir}/technicals/index.html`, technicals ? technicalsPage({ tk: technicals, meta }) : technicalsPendingPage({ meta }));
  if (technicals) {
    const { charts, ...rest } = technicals;
    await writeOut(`${dir}/data/technicals.json`, { generatedAt: meta.generatedAt, source: 'Binance, Coinbase and Gate.io candles', ...rest });
    if (charts) await writeOut(`${dir}/data/technicals-charts.json`, { generatedAt: meta.generatedAt, note: 'Daily closes from t0 (a day number: days since 1970-01-01); ALGO with its 50 and 200 day averages, Bitcoin, Ethereum and Solana.', ...charts });
  }
  mark('flows, markets, technicals');
  if (quantum) for (const w of Object.keys(quantum.windows)) await writeOut(`${dir}/${quantumPath(w)}`, quantumPage({ qm: quantum, w, meta }));
  else await writeOut(`${dir}/quantum/index.html`, quantumPendingPage({ meta }));
  await writeOut(`${dir}/bonfire/index.html`, burnList ? bonfirePage({ bl: burnList, meta }) : bonfirePendingPage({ meta }));
  if (hayLinks) await writeOut(`${dir}/data/token-links.json`, { generatedAt: meta.generatedAt, note: "Each token's project links (website, X, Telegram, Discord) as its project gave them to Haystack. Only plain https links; none for tokens Haystack calls suspicious or warns about.", tokens: hayLinks.by });
  if (hayAssets) await writeOut(`${dir}/data/token-verification.json`, { generatedAt: meta.generatedAt, note: "Haystack's verification tier for a token (trusted, verified or suspicious), and its trading warning where one is current. Tokens with neither are left out.", tokens: hayAssets.by });
  if (burnList) await writeOut(`${dir}/data/burn-tokens.json`, { generatedAt: meta.generatedAt, ...burnList });
  // Written even before the first loan scan finishes (empty), so the Data page's link never leads to a missing file.
  // The as-of time stays empty until a loan scan has actually filled the file in.
  const fk = folks ?? { at: null, owners: {} };
  await writeOut(`${dir}/data/folks-loans.json`, { generatedAt: meta.generatedAt, asOf: Object.keys(fk.owners).length ? fk.at || null : null, note: 'Every Folks Finance loan holding anything, by the account that owns it: [loan app, [[asset ID, collateral in the asset\'s base units]], [[asset ID, borrowed in base units]]]. Collateral and borrows include interest to the read time.', apps: LOAN_APPS, loans: fk.owners });
  if (portfolio) await writeOut(`${dir}/data/portfolio.json`, { generatedAt: meta.generatedAt, ...portfolio });
  if (cross) await writeOut(`${dir}/data/cross-checks.json`, { generatedAt: meta.generatedAt, ...cross });
  if (builders) {
    await writeOut(`${dir}/builders/index.html`, buildersPage({ b: builders, meta }));
    await writeOut(`${dir}/data/builders.json`, { generatedAt: meta.generatedAt, ...builders });
  }
  if (compare) {
    await writeOut(`${dir}/compare/index.html`, comparePage({ c: compare, meta }));
    await writeOut(`${dir}/data/compare.json`, { generatedAt: meta.generatedAt, ...compare });
  }
  if (lofty) {
    await writeOut(`${dir}/properties/index.html`, propertiesPage({ l: lofty, meta }));
    await writeOut(`${dir}/data/properties.json`, { generatedAt: meta.generatedAt, ...lofty });
    // Each property is its token: the token page when it has one, otherwise a slimmer page at the same address.
    const pageIds = pageSet(tokens ?? { pages: [] });
    for (const x of lofty.rows) if (x.asset && !pageIds.has(x.asset)) await writeOut(`${dir}/token/${x.asset}/index.html`, propertyPage({ x, meta }));
  }
  mark('data files and properties');
  if (predictions) {
    await writeOut(`${dir}/predictions/index.html`, predictionsPage({ p: predictions, meta }));
    for (const x of predictions.rows) await writeOut(`${dir}/prediction/${x.id}/index.html`, predictionPage({ x, meta }));
    for (const x of predictions.hay?.rows ?? []) await writeOut(`${dir}/prediction/haystack-${x.id}/index.html`, hayMarketPage({ x, meta }));
    await writeOut(`${dir}/data/predictions.json`, { generatedAt: meta.generatedAt, ...predictions });
  }
  if (yields) {
    await writeOut(`${dir}/earn/index.html`, earnPage({ y: yields, pages: pageSet(tokens ?? { pages: [] }), meta, lend: lending ? lendingPage({ g: lending, tokens, meta, parts: true }) : '' }));
    await writeOut(`${dir}/data/earn.json`, { generatedAt: meta.generatedAt, ...yields });
    await writeOut(`${dir}/data/pool-holders.json`, { generatedAt: meta.generatedAt, note: 'Accounts holding at least 1% of a pool\'s liquidity tokens, by pool account address.', by: {}, ...(poolHolders ?? {}) });
    const pageIdsE = pageSet(tokens ?? { pages: [] });
    for (const x of yields.pools) if (x.addr && x.provider !== 'Lofty') await writeOut(`${dir}/pool/${x.addr}/index.html`, poolPage({ x, pages: pageIdsE, meta }));
  }
  if (defi) {
    await writeOut(`${dir}/defi/index.html`, defiPage({ d: defi, meta }));
    await writeOut(`${dir}/data/defi.json`, { generatedAt: meta.generatedAt, ...defi });
  }
  if (quantum) await writeOut(`${dir}/data/quantum.json`, { generatedAt: meta.generatedAt, ...quantum });
  if (lending) await writeOut(`${dir}/data/lending.json`, { generatedAt: meta.generatedAt, ...lending });
  mark('predictions, pools, DeFi');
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
  mark('account pages');
  BURNED = new Map((burnList?.rows ?? []).map((r) => [r[0], r]));
  if (tokens) {
    for (const w of WINDOWS) await writeOut(`${dir}/${tokenPath(w)}`, tokensPage({ tokens, w, meta }));
    for (const p of tokens.pages) {
      await writeOut(`${dir}/token/${p.id}/index.html`, tokenPage({ p, tokens, meta, property: loftyByAsset?.get(p.id) ?? null }));
      // Day by day as parallel lists, oldest first; the last day is partial when it's today.
      const { daily, ...rest } = p;
      const days = { day: daily.map((d) => d.day), transfers: daily.map((d) => d.transfers), wallets: daily.map((d) => d.wallets), lastDayPartial: Boolean(daily.at(-1)?.partial) };
      await writeOut(`${dir}/data/token/${p.id}.json`, { generatedAt: meta.generatedAt, ...rest, daily: days });
    }
  mark('token pages');
    // Pools a token's page lists that have no Earn row (no measured rate): a plain page each, so every pool name links.
    const pageIdsP = pageSet(tokens);
    for (const addr of POOL_LINKED) {
      const info = POOLS.pools[addr];
      if (!info) continue;
      const x = { addr, name: pairOf(info), provider: info[0], usd: info[3], rate: null, how: '', url: `https://hay.app/pools/${info[0].toLowerCase()}/${addr}`, cta: 'Earn on Haystack' };
      await writeOut(`${dir}/pool/${addr}/index.html`, poolPage({ x, pages: pageIdsP, meta }));
    }
  } else {
    await writeOut(`${dir}/tokens/index.html`, tokensPendingPage({ meta }));
  }
  if (governance) {
    // Before the pool pages below, so a voted pool without an Earn row still gets one of its own.
    for (const x of governance.farm.flatMap((v) => v.rows)) if (x.pool && POOLS.pools[x.pool] && !EARN_POOLS.has(x.pool) && !POOL_LINKED.has(x.pool)) {
      const info = POOLS.pools[x.pool];
      await writeOut(`${dir}/pool/${x.pool}/index.html`, poolPage({ x: { addr: x.pool, name: pairOf(info), provider: info[0], usd: info[3], rate: null, how: '', url: `https://hay.app/pools/${info[0].toLowerCase()}/${x.pool}`, cta: 'Earn on Haystack' }, pages: pageSet(tokens ?? { pages: [] }), meta }));
      POOL_LINKED.add(x.pool);
    }
    await writeOut(`${dir}/governance/index.html`, governancePage({ g: governance, meta }));
    for (const v of governance.farm.slice(1)) await writeOut(`${dir}/governance/cycle/${v.cycle}/index.html`, governancePage({ g: governance, meta, cycle: v.cycle }));
    for (const x of governance.proposals) await writeOut(`${dir}/governance/proposal/${x.n}/index.html`, proposalPage({ x, names: governance.voters, meta }));
    await writeOut(`${dir}/data/governance.json`, { generatedAt: meta.generatedAt, ...governance });
  }
  // Liquidity token -> pool account, for the pools that have a page here: lets an account page link the pools it is in.
  await writeOut(`${dir}/data/pool-lps.json`, { generatedAt: meta.generatedAt, note: 'Liquidity token id to the pool account that issued it, for pools with a page on this site (/pool/ACCOUNT/).', pools: Object.fromEntries(Object.entries(LP_OF).filter(([, addr]) => EARN_POOLS.has(addr) || POOL_LINKED.has(addr))) });
  mark('plain pool pages');
  if (apps) {
    for (const w of WINDOWS) await writeOut(`${dir}/${appPath(w)}`, appsPage({ apps, w, meta }));
    for (const p of apps.projectPages) {
      await writeOut(`${dir}/project/${p.slug}/index.html`, projectPage({ p, apps, meta }));
      await writeOut(`${dir}/data/project/${p.slug}.json`, { generatedAt: meta.generatedAt, ...p });
    }
  } else {
    await writeOut(`${dir}/apps/index.html`, appsPendingPage({ meta }));
  }
  mark('governance, app and project pages');
  await writeOut(`${dir}/methodology/index.html`, methodologyPage({ meta, cross }));
  await writeOut(`${dir}/token/live/index.html`, liveTokenPage({ meta }));
  await writeOut(`${dir}/watchlist/index.html`, watchlistPage({ meta }));
  if (tokens) await writeOut(`${dir}/tokens/compare/index.html`, tokenComparePage({ meta }));
  await writeOut(`${dir}/about/index.html`, aboutPage({ meta }));
  await writeFile(`${dir}/llms.txt`, llmsText());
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
    projectKeys: Object.fromEntries((apps?.projectPages ?? []).map((p) => [p.slug, p.key])),
    validators: (reti?.rows ?? []).map((v) => [v.id, v.name]),
  }));
  await writeOut(`${dir}/404.html`, notFoundPage({ meta }));
  await writeOut(`${dir}/data/version.json`, { build: BUILD, generatedAt: meta.generatedAt });

  await writeOut(`${dir}/data/validation.json`, { generatedAt: meta.generatedAt, ...sb });
  await writeOut(`${dir}/data/validation-monthly.csv`, toCSV(sb.monthly, ['month', 'partial', 'days', 'blocks', 'paidBlocks', 'payout', 'payoutUsd', 'fees', 'feesUsd', 'feeShare', 'txns', 'feePerTxn', 'neededFeePerTxn', 'bonusEnd']));
  await writeOut(`${dir}/data/validation-daily.csv`, toCSV(sb.daily, ['date', 'partial', 'firstRound', 'lastRound', 'blocks', 'paidBlocks', 'payout', 'fees', 'price', 'txns', 'bonus', 'suspensions']));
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
  mark('other pages and data files');
  await addSeoFiles(dir, meta.generatedAt);
  mark('sitemap');
  console.log(`render times: ${times.join(', ')}`);
}

// Search-engine basics, added once every page is written: each page names its own address (so a sorted view like ?sort=...
// counts as the same page), a sitemap lists the pages worth finding, and robots.txt points to it.
const NOT_LISTED = /^(watchlist|lookup|token\/live|tokens\/compare)\//;
async function addSeoFiles(dir, generatedAt) {
  const files = (await readdir(dir, { recursive: true })).map((f) => f.split('\\').join('/'));
  const pages = files.filter((f) => f === 'index.html' || f.endsWith('/index.html'));
  const urls = [];
  for (const f of pages) {
    const path = f.replace(/index\.html$/, '');
    const url = `${SITE}/${path}`;
    const html = await readFile(`${dir}/${f}`, 'utf8');
    if (!html.includes('rel="canonical"')) await writeFile(`${dir}/${f}`, html.replace('<meta name="description"', `<link rel="canonical" href="${esc(url)}">\n<meta name="description"`));
    if (!NOT_LISTED.test(path)) urls.push(url);
  }
  const day = String(generatedAt ?? '').slice(0, 10);
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<lastmod>${day}</lastmod>` : '';
  await writeFile(`${dir}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.sort().map((u) => `<url><loc>${esc(u)}</loc>${lastmod}</url>`).join('\n')}\n</urlset>\n`);
  await writeFile(`${dir}/robots.txt`, `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
}

