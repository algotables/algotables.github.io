// Click or press Enter on a column header to sort; type in a filter box to narrow a table.
// The address bar keeps the sort, as ?sort=table.column.desc, so a copied link opens the table sorted the same
// way, and the time-window links carry it to the other windows.
// Moving between the pages of one section (time windows, ALGO and USDC, Pools and Liquidations) swaps the new page's
// content in and leaves the scroll where it is, instead of loading a whole new page.
// A price's colour flash: green or red against the price at the last flash, fading to plain over about 3 seconds.
const CYCLE = 15_000; // a price is redrawn once per cycle: flash and fade for about 3 seconds, then plain and still
const FLASH_GAP = 10_000; // a guard so two flashes never overlap
// The numbers on the page, keyed so they can be matched after a data swap: tiles and headline stats by their label,
// table cells by table, row name and column. A changed number flashes green or red (up or down) like the ALGO price, or blue when it isn't a plain number.
const numeric = (t) => {
  const m = String(t).replace(/,/g, '').match(/-?\d+(?:\.\d+)?\s*([KMBT])?/);
  return m ? parseFloat(m[0]) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[1]] ?? 1) : null;
};
function snapNumbers(root) {
  const out = new Map();
  root.querySelectorAll('.tile').forEach((t) => { const v = t.querySelector('.value'); if (v) out.set(`t:${t.querySelector('.label')?.textContent}`, [v, v.textContent.trim()]); });
  root.querySelectorAll('.ps').forEach((t) => { const v = t.querySelector('.bv'); if (v) out.set(`p:${t.querySelector('.bl')?.textContent}`, [v, v.textContent.trim()]); });
  root.querySelectorAll('table').forEach((tb, ti) => {
    const id = tb.id || `#${ti}`;
    tb.querySelectorAll('tbody tr').forEach((tr) => {
      const cells = [...tr.children];
      const name = cells.find((c) => /[A-Za-z]/.test(c.textContent))?.textContent.trim().slice(0, 60);
      if (!name) return;
      cells.forEach((c, i) => { if (c.classList.contains('num')) out.set(`c:${id}:${name}:${i}`, [c, c.textContent.trim(), tb.tHead?.rows[0]?.cells[i]?.dataset.key ?? '']); });
    });
  });
  return out;
}
// Counts over the last hour or 24 hours roll: older activity leaves as new arrives, so a count can fall on an update.
const PRICE_ONLY_FLASH = /^\/(markets|technicals)\//;
const ROLLING_PAGE = /^\/(tokens|apps)\/(1h\/)?(index\.html)?$/;
let fellInWindow = false;
function flashChanges(before, root) {
  let n = 0;
  fellInWindow = false;
  for (const [key, [el, text, col]] of snapNumbers(root)) {
    const old = before.get(key)?.[1];
    if (old === undefined || old === text) continue;
    // Markets and Technicals: only the price itself animates; the change columns just show their green or red and switch colour when the sign flips.
    if (PRICE_ONLY_FLASH.test(location.pathname) && col !== undefined && col !== 'price') continue;
    const a = numeric(old);
    const b = numeric(text);
    el.classList.add(a != null && b != null && a !== b ? (b > a ? 'flash-up' : 'flash-down') : 'flash-chg');
    if (a != null && b != null && b < a && ROLLING_PAGE.test(location.pathname)) fellInWindow = true;
    n++;
  }
  return n;
}

// The currency switch. One switch in the header sets the unit for every amount of money on every page. A value the
// page marked itself is a .mv carrying its amount in dollars (data-u) or ALGO (data-a); any other amount written as
// "$1.2M" or "12,000 ALGO" is found in the text and wrapped the same way, charts included. They are shown in the chosen
// unit, converted at the ALGO price the page was built with. The choice is kept in this browser.
const CUR_KEY = 'algotables.currency';
const curMode = () => { try { return localStorage.getItem(CUR_KEY) === 'algo' ? 'algo' : 'usd'; } catch { return 'usd'; } };
// The live price when the header ticker has one (so ALGO reads exactly 1 ALGO beside live prices), else the build-time price.
const algoRate = () => { const live = Number(document.documentElement.dataset.algo); if (live > 0) return live; const p = Number(document.body.dataset.algoUsd); return p > 0 ? p : null; };
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
function sayNumber(v) {
  if (v >= 1000) return Math.round(v).toLocaleString('en-US');
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (v >= 0.000001) return String(Number(v.toFixed(Math.min(8, Math.max(2, 2 - Math.floor(Math.log10(v)))))));
  return v > 0 ? '<0.000001' : '0';
}
function fmtMv(v, k, unit, bare) {
  let t;
  if (k === 'c') t = COMPACT.format(v);
  else if (k === 'p') t = v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toLocaleString('en-US', { maximumSignificantDigits: 4 });
  else if (k === 'a' || k === 'x') t = sayNumber(v);
  else t = v >= 1 ? Math.round(v).toLocaleString('en-US') : v >= 0.01 ? v.toFixed(2) : v > 0 ? '<0.01' : '0';
  return unit === 'usd' ? `$${t}` : bare ? t : `${t} ALGO`;
}
// A value in its own unit, for tables the page draws itself; applyCurrency() then shows it in the chosen one.
function mvSpan(v, unit, k) {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = document.createElement('span');
  s.className = 'mv';
  s.dataset[unit === 'usd' ? 'u' : 'a'] = String(v);
  s.dataset.k = k;
  s.textContent = fmtMv(v, k, unit);
  return s;
}
// Amounts written in text: "$1,234", "$1.2M", "$0.0001", "1,234 ALGO", "12M ALGO". "$500 USDC" counts as dollars.
const MONEY = /\$(\d[\d,]*(?:\.\d+)?)([KMBT]?)(?: USDC\b)?|(\d[\d,]*(?:\.\d+)?)([KMBT]?) ALGO\b/g;
const MONEY_ANY = /\$\d|\d(?:[KMBT])? ALGO\b/;
const SCALE = { '': 1, K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
const MONEY_SKIP = '.mv, .nc, th, summary, details, h1, h2, h3, button, script, style, textarea, input, code, .promo, header, footer, nav, .updatebar, .chart-tip, .site-search, .cur, .chips';
// What one amount reads as in a unit: its own text when it is already in that unit, else converted.
function moneyText(m, mode, rate) {
  const own = m.u ? 'usd' : 'algo';
  if (own === mode || !rate) return m.o;
  const v = m.u ? m.v / rate : m.v * rate;
  return fmtMv(v, m.c ? 'c' : 'x', mode);
}
function moneyFind(str) {
  const out = [];
  MONEY.lastIndex = 0;
  for (let hit = MONEY.exec(str); hit; hit = MONEY.exec(str)) {
    // A limit a page states ("100,000 ALGO or more", "accounts over 1M ALGO") is a fixed figure, not a worth: it stays as written.
    if (/^ or (?:more|higher|above)/i.test(str.slice(hit.index + hit[0].length)) || /\b(?:over|at least|minimum|payments? of|transfers? of) $/i.test(str.slice(0, hit.index))) continue;
    const usd = hit[0].startsWith('$');
    const num = Number((usd ? hit[1] : hit[3]).replace(/,/g, '')) * SCALE[(usd ? hit[2] : hit[4]) || ''];
    out.push({ at: hit.index, o: hit[0], u: usd, v: num, c: Boolean(usd ? hit[2] : hit[4]) });
  }
  return out;
}
// Wraps the amounts found in a text node; chart text (inside an svg, where a span can't go) keeps its first wording on the element and is rewritten whole.
function moneyNode(node, mode, rate) {
  const el = node.parentElement;
  if (!el || !MONEY_ANY.test(node.nodeValue) || el.closest(MONEY_SKIP)) return;
  if (el.closest('svg')) {
    if (el.dataset.c !== node.nodeValue) el.dataset.o = node.nodeValue; // new wording from the page, not our own rewrite
    return;
  }
  const found = moneyFind(node.nodeValue);
  if (!found.length) return;
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of found) {
    if (m.at > last) frag.append(node.nodeValue.slice(last, m.at));
    const s = document.createElement('span');
    s.className = 'mv';
    s.dataset.o = m.o;
    s.dataset[m.u ? 'u' : 'a'] = String(m.v);
    s.dataset.k = m.c ? 'c' : 'x';
    s.textContent = moneyText(m, mode, rate);
    frag.append(s);
    last = m.at + m.o.length;
  }
  if (last < node.nodeValue.length) frag.append(node.nodeValue.slice(last));
  node.replaceWith(frag);
}
function moneyScan(root, mode, rate) {
  if (root.nodeType === 3) return moneyNode(root, mode, rate);
  if (root.nodeType !== 1 || root.closest?.(MONEY_SKIP)) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (MONEY_ANY.test(n.nodeValue)) nodes.push(n);
  for (const n of nodes) moneyNode(n, mode, rate);
  if (root.matches?.('svg text, svg title') && root.dataset.o === undefined && MONEY_ANY.test(root.textContent)) root.dataset.o = root.textContent;
}
let curApplying = false;
function applyCurrency(scope) {
  if (curApplying) return;
  curApplying = true;
  const mode = curMode();
  const rate = algoRate();
  document.documentElement.dataset.cur = mode;
  const sw = document.querySelector('.cur');
  if (sw) {
    sw.hidden = !rate;
    for (const b of sw.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.cur === mode));
  }
  const main = document.querySelector('main');
  if (rate && main) {
    for (const r of scope ?? [main]) if (main.contains(r) || r === main) moneyScan(r, mode, rate);
    for (const n of main.querySelectorAll('.mv')) {
      let text;
      if (n.dataset.o !== undefined) {
        text = moneyText({ o: n.dataset.o, u: n.dataset.u != null, v: Number(n.dataset.u ?? n.dataset.a), c: n.dataset.k === 'c' }, mode, rate);
      } else {
        const v = mode === 'usd' ? (n.dataset.u != null ? Number(n.dataset.u) : Number(n.dataset.a) * rate) : (n.dataset.a != null ? Number(n.dataset.a) : Number(n.dataset.u) / rate);
        if (!Number.isFinite(v)) continue;
        text = (n.dataset.s ?? '') + fmtMv(Math.abs(v), n.dataset.k, mode, n.dataset.bare != null);
      }
      if (n.textContent !== text) n.textContent = text;
    }
    // Chart labels and tooltips are rewritten from their first wording.
    for (const n of main.querySelectorAll('svg [data-o]')) {
      const o = n.dataset.o;
      const text = mode === 'usd' && !/ALGO\b/.test(o) ? o : o.replace(MONEY, (hit, ud, us, ad, as, at) => {
        const usd = hit.startsWith('$');
        const raw = usd ? ud : ad;
        const suffix = (usd ? us : as) || '';
        return moneyText({ o: hit, u: usd, v: Number(raw.replace(/,/g, '')) * SCALE[suffix], c: Boolean(suffix) }, mode, rate);
      });
      // Ticks drop the unit (the chart names it) and keep 3 digits, so a long label like 531.91M doesn't run off the chart's edge.
      let shown = text;
      if (mode === 'algo' && (n.classList.contains('tick') || n.classList.contains('label'))) {
        shown = text.replace(/ ALGO$/, '');
        const m = /^(-?[\d,]*\.\d+)([KMBT])$/.exec(shown);
        if (m) shown = `${Number(Number(m[1].replace(/,/g, '')).toPrecision(3))}${m[2]}`;
      }
      if (n.textContent !== shown) n.textContent = shown;
      n.dataset.c = shown;
    }
  }
  // A chart of money names its unit above the axis, and drops the unit from each tick so the labels stay inside the margin.
  for (const svg of document.querySelectorAll('main svg:has([data-o])')) {
    let tag = svg.querySelector('text.unit');
    if (!tag) {
      tag = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      tag.setAttribute('class', 'unit');
      tag.setAttribute('x', '48');
      tag.setAttribute('y', '11');
      tag.setAttribute('text-anchor', 'end');
      svg.append(tag);
    }
    tag.textContent = mode === 'usd' ? 'USD' : 'ALGO';
  }
  for (const n of document.querySelectorAll('.cu')) n.textContent = mode === 'usd' ? 'USD' : 'ALGO';
  for (const n of document.querySelectorAll('.bv, .big .bv, .ps .bv, .tile .value')) n.classList.toggle('long', n.textContent.trim().length > 9);
  curApplying = false;
}
let curFrame = 0;
let curQueue = new Set();
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.cur button');
  if (!b) return;
  try { localStorage.setItem(CUR_KEY, b.dataset.cur); } catch { /* the choice just isn't kept */ }
  applyCurrency();
});
// New content (a page swapped in, a live price written, a table drawn) is looked over for amounts as it arrives.
new MutationObserver((records) => {
  for (const r of records) {
    if (r.type === 'characterData') curQueue.add(r.target);
    else for (const n of r.addedNodes) curQueue.add(n);
  }
  cancelAnimationFrame(curFrame);
  curFrame = requestAnimationFrame(() => { const scope = [...curQueue].filter((n) => n.isConnected); curQueue = new Set(); applyCurrency(scope); });
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

// Every request gives up after 30 seconds, so a connection that hangs ends in the page's own "couldn't load" path
// instead of waiting forever. A caller that passes its own signal keeps it.
{
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    if (init.signal || typeof AbortController === 'undefined') return nativeFetch(input, init);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    return nativeFetch(input, { ...init, signal: ctl.signal }).finally(() => clearTimeout(timer));
  };
}
let quietUntil = 0;
let titlePrefix = ''; // the live "ALGO $0.1079 ▲ +4.35% · " in front of the page name in the tab title
document.addEventListener('visibilitychange', () => { if (!document.hidden) quietUntil = Date.now() + 2500; });
function flashPrice(el, price) {
  const base = Number(el.dataset.fp);
  const now = Date.now();
  if (!(base > 0)) {
    el.dataset.fp = String(price);
    el.dataset.ft = String(now);
    el.dataset.fx = el.textContent;
    return null;
  }
  // While the tab is hidden, and for a moment after it comes back, prices only take their new value: no flash is queued,
  // so coming back doesn't replay the moves made while away (and the header and tables can't disagree about them).
  if (document.hidden || now < quietUntil) {
    el.classList.remove('flash-up', 'flash-down');
    el.dataset.fp = String(price);
    el.dataset.ft = String(now);
    el.dataset.fx = el.textContent;
    return null;
  }
  // No flash unless the number on screen actually changed (a raw change hidden by rounding doesn't count).
  if (price === base || el.textContent === el.dataset.fx || now - Number(el.dataset.ft) < FLASH_GAP) return null;
  const dir = price > base ? 'up' : 'down';
  el.classList.remove('flash-up', 'flash-down');
  el.style.animationDelay = '';
  void el.offsetWidth;
  el.classList.add(`flash-${dir}`);
  el.dataset.fp = String(price);
  el.dataset.ft = String(now);
  el.dataset.fx = el.textContent;
  return dir;
}
// ALGO's price is shown in the header and in the tables. The header decides whether it flashes (and which way) on each
// beat; the table's ALGO price copies that decision, so the two always flash together or not at all.
const algoFlash = { at: 0, price: 0, dir: null };
function flashAlgo(el, price) {
  if (Date.now() - algoFlash.at < 3000 && price === algoFlash.price) {
    el.classList.remove('flash-up', 'flash-down');
    el.style.animationDelay = '';
    if (algoFlash.dir) { void el.offsetWidth; el.classList.add(`flash-${algoFlash.dir}`); }
    el.dataset.fp = String(price);
    el.dataset.ft = String(algoFlash.at);
    el.dataset.fx = el.textContent;
    return;
  }
  flashPrice(el, price);
}
// The menu scrolls sideways on narrow screens. Moving between pages swaps the header, which would put the menu back
// at its first item, so the scroll position is carried over, and the page you are on is brought to the middle if it
// isn't fully in view.
// An arrow at either end of the menu shows whenever there are more pages that way. The header is replaced between
// pages, so this is wired up again for each new menu.
function menuArrows(nav) {
  const rail = nav?.closest('.nav-rail');
  if (!rail || rail.dataset.wired) return;
  rail.dataset.wired = '1';
  const prev = rail.querySelector('.nav-arrow.prev');
  const next = rail.querySelector('.nav-arrow.next');
  const sync = () => {
    next.hidden = !(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
    prev.hidden = !(nav.scrollLeft > 4);
  };
  const go = (way) => nav.scrollBy({ left: way * Math.max(120, nav.clientWidth * 0.7), behavior: 'smooth' });
  next.addEventListener('click', () => go(1));
  prev.addEventListener('click', () => go(-1));
  nav.addEventListener('scroll', sync, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(sync).observe(nav);
  sync();
}
function keepMenuPlace(prev = null) {
  const nav = document.querySelector('.top nav');
  menuArrows(nav);
  const here = nav?.querySelector('[aria-current="page"]');
  if (!nav || !here || nav.scrollWidth <= nav.clientWidth) return;
  if (prev != null) nav.scrollLeft = prev;
  const h = here.getBoundingClientRect();
  const n = nav.getBoundingClientRect();
  if (prev == null || h.left < n.left + 8 || h.right > n.right - 8) nav.scrollLeft += h.left + h.width / 2 - (n.left + n.width / 2);
}
let loadedPath = location.pathname + location.search;
// The tab icon's address is relative to the page first opened, and pages are swapped in place from other folders: fix it
// to the full address while it still points to the right one.
const tabIcon = document.querySelector('link[rel="icon"]');
if (tabIcon) tabIcon.setAttribute('href', tabIcon.href);
// Pages fetched ahead of a click (on hover, touch or focus, and quietly for the menu when idle), kept for a few minutes.
const pageCache = new Map();
function fetchPage(href) {
  const key = href.split('#')[0];
  const hit = pageCache.get(key);
  if (hit && Date.now() - hit.at < 180_000) return hit.text;
  const text = fetch(key, { cache: 'no-store' }).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  });
  pageCache.set(key, { at: Date.now(), text });
  text.catch(() => pageCache.delete(key));
  return text;
}
// A deep link lands with the thing it points to at the top of the view, just under the site header when that sticks,
// so a table's first row or a chart's heading isn't left hidden behind it.
function scrollToTop(node) {
  const head = document.querySelector('header.top');
  const stuck = head && getComputedStyle(head).position === 'sticky' ? head.getBoundingClientRect().height : 0;
  scrollTo(0, Math.max(0, Math.round(node.getBoundingClientRect().top + scrollY - stuck - 14)));
}
async function softLoad(href, push = true, top = false) {
  // A thin bar shows if the page takes more than a moment.
  const slow = setTimeout(() => document.documentElement.classList.add('loading'), 140);
  let html;
  try {
    html = await fetchPage(href);
  } finally {
    clearTimeout(slow);
    document.documentElement.classList.remove('loading');
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const main = doc.querySelector('main');
  if (!main || /^Not found/.test(doc.title)) throw new Error('not a page');
  const swap = () => swapPage(doc, main, href, push, top);
  if (top && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) await document.startViewTransition(swap).updateCallbackDone;
  else swap();
}
function swapPage(doc, main, href, push, top) {
  const y = scrollY;
  // The address changes first: images in the new page (the logo) have paths relative to it and are fetched as they are put in.
  if (push) history.pushState(null, '', href);
  document.querySelector('main').replaceWith(document.adoptNode(main));
  const foot = doc.querySelector('footer');
  if (foot) document.querySelector('footer')?.replaceWith(document.adoptNode(foot));
  document.title = titlePrefix + doc.title; // the live price stays in the title; only the page name changes
  // The header's links are relative to the page they came from, so it is swapped too (the theme button carried over).
  const head = doc.querySelector('header.top');
  const toggle = document.querySelector('.theme-toggle');
  const ticker = document.querySelector('.ticker');
  if (head) {
    const menuAt = document.querySelector('.top nav')?.scrollLeft ?? null;
    document.querySelector('header.top').replaceWith(document.adoptNode(head));
    const bar = document.querySelector('header.top .bar');
    if (ticker && bar) {
      // Moving an element restarts its CSS animation, so a flash in progress would start over on every page change.
      // Resume it where it was instead.
      const pe = ticker.querySelector('.tk-price');
      const gone = Date.now() - Number(pe?.dataset.ft);
      const flashing = pe && (pe.classList.contains('flash-up') || pe.classList.contains('flash-down'));
      // A flash that has already finished keeps its class until the next update; moving the element would play it again.
      if (flashing && !(gone >= 0 && gone < 3200)) pe.classList.remove('flash-up', 'flash-down');
      bar.append(ticker);
      if (flashing && gone >= 0 && gone < 3200) pe.style.animationDelay = `-${gone}ms`;
    }
    if (toggle && bar) bar.append(toggle);
    keepMenuPlace(menuAt);
    watchHead?.();
  }
  for (const k of ['generated', 'build', 'root', 'algoUsd']) if (doc.body.dataset[k]) document.body.dataset[k] = doc.body.dataset[k];
  document.querySelector('a.ticker')?.setAttribute('href', `${document.body.dataset.root ?? ''}token/0/`); // the price box opens the ALGO page from any depth
  loadedPath = location.pathname + location.search;
  run(false, true);
  applyCurrency(); // the new header's USD/ALGO switch arrives hidden
  if (scrollY !== (top ? 0 : y)) scrollTo(0, top ? 0 : y); // untouched when already there, so a finger pulling the page down isn't cut short
  if (typeof gtag === 'function') gtag('event', 'page_view', { page_location: location.href, page_title: document.title });
}

// One run binds everything on the page. The first run also sets up what belongs to the whole site (the update bar,
// the theme button, the resize listeners); a soft update calls it again, with first false, after swapping in the
// new page's content.
let stopPrevious = null;
function run(first, soft) {
stopPrevious?.abort();
const abort = new AbortController();
stopPrevious = abort;
const sig = abort.signal;
function sortTable(table, th, direction) {
  const headers = [...table.tHead.rows[0].cells];
  const index = headers.indexOf(th);
  headers.forEach((h) => h.setAttribute('aria-sort', 'none'));
  th.setAttribute('aria-sort', direction);
  const numeric = th.dataset.type === 'num';
  const key = (row) => {
    const cell = row.cells[index];
    const raw = cell.dataset.v ?? cell.textContent.trim();
    if (!numeric) return raw.toLowerCase();
    return raw === '' ? -Infinity : Number(raw);
  };
  const sign = direction === 'ascending' ? 1 : -1;
  const rows = [...table.tBodies[0].rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sign;
  });
  table.tBodies[0].append(...rows);
}
function carrySort() {
  const sort = new URLSearchParams(location.search).get('sort');
  for (const a of document.querySelectorAll('nav.windows a')) {
    const url = new URL(a.href);
    if (sort) url.searchParams.set('sort', sort);
    else url.searchParams.delete('sort');
    a.href = url.pathname + url.search;
  }
}
for (const table of document.querySelectorAll('table.sortable')) {
  const headers = [...table.tHead.rows[0].cells];
  headers.forEach((th) => {
    if (!th.querySelector('.sort')) return;
    th.tabIndex = 0;
    if (!th.hasAttribute('aria-sort')) th.setAttribute('aria-sort', 'none');
    const sort = () => {
      const direction = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
      sortTable(table, th, direction);
      if (!table.id || !th.dataset.key) return;
      const url = new URL(location.href);
      url.searchParams.set('sort', `${table.id}.${th.dataset.key}.${direction === 'ascending' ? 'asc' : 'desc'}`);
      history.replaceState(history.state, '', url);
      carrySort();
    };
    // Only the heading's name and arrow sort. A click elsewhere in the cell leaves the order alone, so the arrow
    // keys can then scroll the table.
    th.addEventListener('click', (event) => {
      if (event.target.closest('.sort')) sort();
    });
    th.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        sort();
      }
    });
  });
}

// A table that fits its card keeps its header in view as the page scrolls; one that doesn't
// (narrow screens) scrolls sideways inside its card instead.
// Cards are looked up each time, since the watchlist builds its tables after the page loads.
const fit = () => {
  for (const card of document.querySelectorAll('.card')) {
    const table = card.querySelector('table');
    if (table) card.classList.toggle('fits', table.offsetWidth <= card.clientWidth + 1);
  }
};
fit();
if (first) {
  addEventListener('resize', fit);
  addEventListener('toggle', fit, true);
}
// // a table inside <details> has no width until it opens

// What this browser remembers about tables.
const store = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
  },
};

// A long table shows its first 100 rows; the button under it shows the rest, and the choice is kept per table.
// Sorting still orders every row, so the first 100 are always the top of the current order.
for (const button of document.querySelectorAll('.show-all')) {
  const table = document.getElementById(button.dataset.for);
  if (!table) continue;
  const key = `rows:${table.id}`;
  const show = (all) => {
    table.classList.toggle('collapsed', !all);
    button.setAttribute('aria-expanded', String(all));
    button.textContent = all ? 'Show the first 100' : `Show all ${button.dataset.n}`;
  };
  if (store.get(key) === 'all') show(true);
  button.addEventListener('click', () => {
    const all = table.classList.contains('collapsed');
    show(all);
    store.set(key, all ? 'all' : null);
    fit();
    if (!all) button.scrollIntoView({ block: 'nearest' }); // back to the end of the first 100, not far below it
  });
}
fit();

// Governance: one account's ballots, by address or NFD name, from data/governance.json (loaded on first use).
const voteBox = document.getElementById('vote-search');
if (voteBox) {
  const out = document.getElementById('vote-result');
  let file = null;
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const show = async () => {
    const q = voteBox.value.trim().toLowerCase();
    if (q.length < 4) return out.replaceChildren();
    file ??= fetch(`${voteBox.dataset.root}data/governance.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const data = await file;
    if (q !== voteBox.value.trim().toLowerCase()) return;
    if (!data) { file = null; return out.replaceChildren(el('p', 'The votes could not be loaded just now.', 'muted')); }
    const all = Object.entries(data.voters);
    const hit = all.find(([a, x]) => a.toLowerCase() === q || x.name === q || x.name === `${q}.algo`) ?? all.find(([a, x]) => a.toLowerCase().startsWith(q) || x.name?.startsWith(q));
    if (!hit) return out.replaceChildren(el('p', 'No ballot from that account here. Names are looked up for recent voters; the full address always works.', 'muted'));
    const [address, x] = hit;
    const list = el('ul');
    const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    for (const [n, time, power, choice] of x.proposals) list.append(el('li', `Proposal ${n} · ${day(time)} · ${choice} · ${power.toLocaleString('en-US')} TINY Power`));
    for (const [cycle, time, power, pools] of x.farm) list.append(el('li', `Farm cycle ${cycle} · ${day(time)} · ${power.toLocaleString('en-US')} TINY Power · ${pools.map(([name, p]) => `${name} ${p}%`).join(', ')}`));
    const link = el('a', x.name ?? `${address.slice(0, 5)}…${address.slice(-4)}`, 'tok');
    link.href = `${voteBox.dataset.root}lookup/?address=${address}`;
    const head = el('p');
    head.append(link);
    out.replaceChildren(head, list);
  };
  voteBox.addEventListener('input', show);
}

for (const input of document.querySelectorAll('input[data-filter]')) {
  const table = document.getElementById(input.dataset.filter);
  if (!table) continue;
  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    for (const row of table.tBodies[0].rows) {
      const link = row.querySelector('a[href]');
      const haystack = `${link ? link.getAttribute('href') : ''} ${row.textContent}`.toLowerCase();
      row.hidden = query !== '' && !haystack.includes(query);
    }
    table.classList.toggle('searching', query !== ''); // a search looks past a long table's first 100 rows
    fit();
  });
  // A link can arrive filtered, such as an exchange's accounts from Flows: ?filter=Kraken
  const preset = new URLSearchParams(location.search).get('filter');
  if (preset) {
    input.value = preset;
    input.dispatchEvent(new Event('input'));
  }
}

// Search: everything with a page here, from data/search.json (loaded the first time the box is used).
// Any other address goes to the live lookup; any other number to Lora. Built with textContent only:
// names come from token creators and NFD owners.
const LORA = 'https://lora.algokit.io/mainnet';
const ADDRESS = /^[A-Z2-7]{58}$/;
// An NFD name: lowercase letters and digits, with any segments, ending in .algo (like algotables.algo).
const NFD = /^[a-z0-9]+(\.[a-z0-9]+)*\.algo$/;
const shortAddress = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const box = document.querySelector('.site-search');
const root = box ? box.dataset.root : '';
let searchIndex = null;
let indexLoading = null;
const loadIndex = () =>
  (indexLoading ??= fetch(`${root}data/search.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      searchIndex = j;
      if (j) for (const list of [j.accounts, j.tokens, j.projects, j.apps, j.validators ?? []]) for (const row of list) row.push(row.map((v) => (typeof v === 'string' ? v.toLowerCase() : '')).join(' '));
      return j;
    })
    .catch(() => null));

// Names within a couple of typos of what was typed, for when nothing matches ("alorand" finds Algorand).
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (row[j] < low) low = row[j];
    }
    if (low > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}
function nearestMatches(text) {
  const q = text.trim().toLowerCase();
  if (!searchIndex || q.length < 4 || ADDRESS.test(q.toUpperCase()) || /^\d+$/.test(q)) return [];
  const max = q.length >= 7 ? 2 : 1;
  const found = [];
  const look = (name, make) => {
    if (!name) return;
    const n = name.toLowerCase();
    const d = Math.min(editDistance(q, n, max), editDistance(q, n.slice(0, q.length), max), ...n.split(/[\s/·()-]+/).filter((w) => w.length >= 3).map((w) => editDistance(q, w, max)));
    if (d <= max) found.push([d, make()]);
  };
  for (const [id, name, unit] of searchIndex.tokens) look(name, () => ({ kind: 'Token', name, sub: `${unit ? `${unit} · ` : ''}${id}`, href: `${root}token/${id}/`, key: String(id) }));
  for (const [slug, name] of searchIndex.projects) look(name, () => ({ kind: 'Project', name, sub: '', href: `${root}project/${slug}/`, key: slug }));
  for (const [id, name] of searchIndex.validators ?? []) look(name, () => ({ kind: 'Validator', name, sub: `Réti validator ${id}`, href: `${root}stake/reti/${id}/`, key: `reti-${id}` }));
  for (const [address, name] of searchIndex.accounts) look(name, () => ({ kind: 'Account', name, sub: shortAddress(address), href: `${root}account/${address}/`, key: address }));
  for (const a of document.querySelectorAll('.top nav a, .more-panel a')) look(a.textContent.trim(), () => ({ kind: 'Page', name: a.textContent.trim(), sub: '', href: a.getAttribute('href'), key: `page-${a.textContent.trim()}` }));
  look('algorand', () => ({ kind: 'Coin', name: 'ALGO', sub: 'Algorand · price, staking and pools', href: `${root}token/0/`, key: 'algo' }));
  return found.sort((a, b) => a[0] - b[0] || (b[1].kind === 'Page') - (a[1].kind === 'Page')).slice(0, 3).map(([, item]) => item);
}
// The last few results opened, kept in this browser and offered when the box is empty. Stored without the page's own depth.
const RECENT_KEY = 'algotables.recent';
const recentSearches = () => { try { return (JSON.parse(store.get(RECENT_KEY) ?? '[]') ?? []).filter((x) => x && typeof x.href === 'string' && typeof x.name === 'string').slice(0, 5); } catch { return []; } };
function rememberSearch(m) {
  if (!m.href || m.kind === 'Address' || m.kind === 'NFD' || m.kind === 'Lora') return;
  const href = m.href.startsWith(root) && root ? m.href.slice(root.length) : m.href;
  if (/^(https?:|\/\/)/.test(href)) return;
  const kept = recentSearches().filter((x) => x.href !== href);
  kept.unshift({ kind: m.kind, name: m.name, sub: m.sub ?? '', href });
  store.set(RECENT_KEY, JSON.stringify(kept.slice(0, 5)));
}

function findMatches(text) {
  const query = text.trim();
  if (!query) return [];
  const lower = query.toLowerCase();
  const upper = query.toUpperCase();
  const scored = [];
  const score = (name, haystack) => {
    const n = (name ?? '').toLowerCase();
    if (n && n === lower) return 3;
    if (n && n.startsWith(lower)) return 2;
    return haystack.includes(lower) ? 1 : 0;
  };
  // ALGO is the native coin; its page is /token/0/.
  if ('algo'.startsWith(lower) && lower.length >= 2 || 'algorand'.startsWith(lower) && lower.length >= 3) scored.push([4, { kind: 'Coin', name: 'ALGO', sub: 'Algorand · price, staking and pools', href: `${root}token/0/`, key: 'algo' }]);
  // The site's own pages, read from the header's links, so "earn" or "tech" opens the page.
  if (lower.length >= 2) {
    for (const a of document.querySelectorAll('.top nav a, .more-panel a')) {
      const label = a.textContent.trim();
      if (label.toLowerCase().startsWith(lower)) scored.push([2, { kind: 'Page', name: label, sub: '', href: a.getAttribute('href'), key: `page-${label}` }]);
    }
  }
  if (searchIndex) {
    for (const [address, name, hay] of searchIndex.accounts) {
      const s = address === upper ? 5 : score(name, hay);
      if (s) scored.push([s, { kind: 'Account', name: name ?? shortAddress(address), sub: name ? shortAddress(address) : '', href: `${root}account/${address}/`, key: address }]);
    }
    for (const [id, name, unit, , hay] of searchIndex.tokens) {
      const s = String(id) === query ? 5 : Math.max(score(name, hay), score(unit, ''));
      if (s) scored.push([s, { kind: 'Token', name: name || unit || `ASA ${id}`, sub: `${name && unit ? `${unit} · ` : ''}${id}`, href: `${root}token/${id}/`, key: String(id) }]);
    }
    for (const [slug, name, hay] of searchIndex.projects) {
      const s = score(name, hay);
      if (s) scored.push([s, { kind: 'Project', name, sub: '', href: `${root}project/${slug}/`, key: slug }]);
    }
    for (const [id, name, slug, hay] of searchIndex.apps) {
      const s = String(id) === query ? 5 : score(name, hay);
      if (s) scored.push([s, { kind: 'App', name: name ?? `App ${id}`, sub: `${id}, on its project's page`, href: `${root}project/${slug}/`, key: String(id) }]);
    }
    for (const [id, name, hay] of searchIndex.validators ?? []) {
      const s = score(name, `${hay} réti ${id} reti ${id}`);
      if (s) scored.push([s, { kind: 'Validator', name, sub: `Réti validator ${id}`, href: `${root}stake/reti/${id}/`, key: `reti-${id}` }]);
    }
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length);
  const out = scored.slice(0, 8).map(([, item]) => item);
  if (ADDRESS.test(upper) && !out.some((x) => x.key === upper)) {
    out.unshift({ kind: 'Address', name: 'Look it up live', sub: shortAddress(upper), href: `${root}lookup/?address=${upper}` });
  }
  // Most people know their NFD better than their address, so an NFD without a page here is looked up live too.
  if (NFD.test(lower) && !out.some((x) => x.kind === 'Account' && x.name.toLowerCase() === lower)) {
    out.unshift({ kind: 'NFD', name: 'Look it up live', sub: lower, href: `${root}lookup/?nfd=${encodeURIComponent(lower)}`, key: lower });
  }
  if (/^\d+$/.test(query) && !out.some((x) => x.key === query)) {
    out.push({ kind: 'Token', name: `Token ${query}`, sub: 'read live from the chain', href: `${root}token/live/?id=${query}` });
    out.push({ kind: 'Lora', name: `Token ${query}`, sub: 'on Lora', href: `${LORA}/asset/${query}` });
    out.push({ kind: 'Lora', name: `App ${query}`, sub: 'on Lora', href: `${LORA}/application/${query}` });
  }
  return out;
}

if (box) {
  const input = box.querySelector('input');
  const list = box.querySelector('.results');
  let active = -1;
  const links = () => [...list.querySelectorAll('a')];
  const highlight = (i) => {
    const all = links();
    active = all.length ? (i + all.length) % all.length : -1;
    all.forEach((a, k) => a.classList.toggle('active', k === active));
  };
  const show = () => {
    const query = input.value.trim();
    list.replaceChildren();
    active = -1;
    if (!query) {
      const recent = recentSearches();
      if (!recent.length) { list.hidden = true; return; }
      const head = document.createElement('li');
      head.className = 'empty';
      head.textContent = 'Recent';
      list.append(head);
      for (const m of recent) {
        const a = document.createElement('a');
        a.href = `${root}${m.href}`;
        for (const [cls, text] of [['kind', m.kind], ['name', m.name], ['sub', m.sub]]) {
          const span = document.createElement('span');
          span.className = cls;
          span.textContent = text;
          a.append(span);
        }
        const li = document.createElement('li');
        li.append(a);
        list.append(li);
      }
      list.hidden = false;
      return;
    }
    let matches = findMatches(query);
    let nearest = false;
    if (!matches.length) { matches = nearestMatches(query); nearest = matches.length > 0; }
    if (nearest) {
      const head = document.createElement('li');
      head.className = 'empty';
      head.textContent = 'No exact match. Did you mean:';
      list.append(head);
    }
    for (const m of matches) {
      const a = document.createElement('a');
      a.href = m.href;
      a.addEventListener('click', () => rememberSearch(m));
      for (const [cls, text] of [['kind', m.kind], ['name', m.name], ['sub', m.sub]]) {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        a.append(span);
      }
      const li = document.createElement('li');
      li.append(a);
      list.append(li);
    }
    if (!matches.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = searchIndex ? 'Nothing here by that name. Paste an address or an NFD (like algotables.algo) to look it up live.' : 'Loading…';
      list.append(li);
    }
    list.hidden = false;
  };
  input.addEventListener('focus', () => loadIndex().then(show));
  input.addEventListener('input', () => {
    show();
    if (!searchIndex) loadIndex().then(show);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = links()[active >= 0 ? active : 0];
      if (target) { target.click?.(); }
    } else if (event.key === 'Escape') {
      list.hidden = true;
      input.blur();
    }
  });
  document.addEventListener('click', (event) => {
    if (!box.contains(event.target)) list.hidden = true;
  }, { signal: sig });
  // "/" jumps to the search box from anywhere but another input.
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) {
      event.preventDefault();
      input.focus();
    }
  }, { signal: sig });
}

// The burn address table: every token burned there with its price and value. Used on the Bonfire page and the address page.
async function mountBurnTable(el, box, status) {
  const index = await loadIndex();
    status.textContent = 'Loading the list…';
    let list;
    try {
      const res = await fetch(`${root}data/burn-tokens.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      list = await res.json();
    } catch {
      status.textContent = "The list isn't ready yet. It comes in with the collector's next daily run.";
      return;
    }
    const rows = list.rows;
    const pages = new Set((index?.tokens ?? []).map((t) => t[0]));
    const input = el('input', { id: 'bonfire-filter', name: 'filter', type: 'search', className: 'search', placeholder: 'Find a token', ariaLabel: 'Find a token: name, unit or ID', autocomplete: 'off' });
    const body = el('tbody');
    const LIMIT = 500;
    const algo = (v) => (v == null ? '—' : v >= 1000 ? Math.round(v).toLocaleString('en-US') : v >= 1 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v >= 0.01 ? v.toFixed(3) : v > 0 ? '<0.01' : '0');
    const price = (v) => (v == null ? '—' : v >= 1 ? v.toLocaleString('en-US', { maximumFractionDigits: 3 }) : v.toPrecision(3).replace(/e-(\d+)$/, (_, n) => `e-${n}`));
    // Most valuable first, which is how the list arrives; a click on a column heading sorts by it instead.
    const SORTS = { value: (a, b) => (b[7] ?? -1) - (a[7] ?? -1) || b[4] - a[4] || a[0] - b[0], amount: (a, b) => (b[10] > 0 ? b[4] / b[10] : -1) - (a[10] > 0 ? a[4] / a[10] : -1) || b[4] - a[4] || a[0] - b[0], price: (a, b) => (b[6] ?? -1) - (a[6] ?? -1) || b[4] - a[4], pool: (a, b) => (b[8] ?? -1) - (a[8] ?? -1) || b[4] - a[4] };
    let sortKey = 'value';
    const heads = {};
    const head = (key) => {
      heads[key] = el('span', { className: 'sort', onclick: () => { sortKey = key; draw(); } });
      return el('th', { scope: 'col', className: 'num' }, heads[key]);
    };
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const hits = (q ? rows.filter((r) => `${r[1]} ${r[2]} ${r[0]}`.toLowerCase().includes(q)) : [...rows]).sort(SORTS[sortKey]);
      for (const [k, label] of Object.entries(heads)) {
        label.textContent = { value: 'Value', amount: '% burned', price: 'Price', pool: 'Pool depth' }[k];
        label.parentElement.setAttribute('aria-sort', k === sortKey ? 'descending' : 'none');
      }
      body.replaceChildren(...hits.slice(0, LIMIT).map((r) => el('tr', {},
        el('td', {}, r[0] === 0 ? el('a', { className: 'tok', href: `${root}token/0/`, textContent: 'ALGO' }) : el('a', { className: 'tok', href: pages.has(r[0]) ? `${root}token/${r[0]}/` : `${root}token/live/?id=${r[0]}`, textContent: r[1] || r[2] || `ASA ${r[0]}` }), el('span', { className: 'muted sub', textContent: r[9]?.pools ? `${r[9].held.toLocaleString('en-US', { maximumFractionDigits: 2 })} held, ${r[9].pools.toLocaleString('en-US', { maximumFractionDigits: 2 })} inside ${r[9].count.toLocaleString('en-US')} burned liquidity ${r[9].count === 1 ? 'token' : 'tokens'}` : r[9] === 'pool' ? 'Liquidity token; what is inside it is counted in the ALGO and token rows' : `${r[2] && r[1] && r[2] !== r[1] ? `${r[2]} · ` : ''}${r[0]}` })),
        el('td', { className: 'num', title: `${r[4].toLocaleString('en-US', { maximumFractionDigits: 4 })} burned`, textContent: r[9] === 'pool' || !(r[10] > 0) ? '—' : (() => { const p = (r[4] / r[10]) * 100; return p >= 10 ? `${p.toFixed(1)}%` : p >= 0.01 ? `${p.toFixed(2)}%` : '<0.01%'; })() }),
        el('td', { className: 'num' }, mvSpan(r[6], 'algo', 'p')),
        el('td', { className: 'num' }, mvSpan(r[7], 'algo', 'a')),
        el('td', { className: 'num' }, mvSpan(r[8], 'algo', 'a')))));
      status.textContent = `${hits.length.toLocaleString('en-US')} ${q ? 'matching ' : ''}${hits.length === 1 ? 'token' : 'tokens'}${hits.length > LIMIT ? `, the ${LIMIT} first shown. Filter to find the rest` : ''}. Amounts as of ${new Date(list.asOf * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC${list.named < list.count ? `; ${(list.count - list.named).toLocaleString('en-US')} names are still being read` : ''}.`;
    };
    input.addEventListener('input', draw);
    box.append(input, el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Token' }), head('amount'), head('price'), head('value'), head('pool'))), body)),
      el('p', { className: 'downloads' }, `${(list.priced ?? 0).toLocaleString('en-US')} of ${list.count.toLocaleString('en-US')} tokens have a price`, ...(list.priced ? [', worth about ', mvSpan(list.valueAlgo, 'algo', 'a'), ' together'] : []), `.${list.liquidityTokens ? ` ${list.liquidityTokens.toLocaleString('en-US')} burned liquidity tokens are counted inside the tokens they hold.` : ''}`),
      el('details', { className: 'fold how' }, el('summary', { textContent: 'How the value is worked out' }), el('p', { textContent: "Each token counts what it holds plus its share of the Tinyman and Pact liquidity tokens burned here, ALGO included. Prices come from Tinyman's price list and, for tokens it doesn't price, the deepest Pact pool, read about twice a day; tokens with neither show a dash. Value is what the burned amount would fetch sold into that pool, not price times amount: a pool can only pay out the ALGO it holds, so a huge amount against a small pool is worth less than the pool's depth (the ALGO on one side of it). It's an estimate of liquidity, not a bid." })));
    draw();
}

// The live lookup: any address's balance, status and tokens, asked of Nodely by this browser.
const lookup = document.getElementById('lookup');
if (lookup) {
  const out = document.getElementById('lookup-out');
  const title = document.getElementById('lookup-title');
  const sub = document.getElementById('lookup-sub');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const algo = (micro) => (micro / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const say = (text) => { out.replaceChildren(el('p', { className: 'muted', textContent: text })); if (!text.startsWith('Asking')) lookup.classList.add('ready'); };
  const params = new URLSearchParams(location.search);
  // An account page names its own address; the lookup page reads one from the link.
  const fixed = lookup.dataset.address || null;
  const address = fixed ?? (params.get('address') ?? '').trim().toUpperCase();
  const nfd = fixed ? '' : (params.get('nfd') ?? '').trim().toLowerCase();
  // Payments of 100,000 ALGO or more and transfers of 100,000 USDC or more in the last 90 days, from the indexer:
  // what Flows counts, for an address that has no page of its own.
  const USDC = 31566704;
  const KINDS = [
    { unit: 'ALGO', noun: 'payment', query: 'tx-type=pay', part: (t) => t['payment-transaction'] },
    { unit: 'USDC', noun: 'transfer', query: `tx-type=axfer&asset-id=${USDC}`, part: (t) => t['asset-transfer-transaction'] },
  ];
  const fillMoves = async (box, index) => {
    const names = new Map((index?.accounts ?? []).map(([a, n]) => [a, n]));
    const since = new Date(Date.now() - 90 * 864e5).toISOString();
    for (const kind of KINDS) {
      let list = [];
      try {
        const res = await fetch(`${lookup.dataset.indexer}/v2/accounts/${address}/transactions?${kind.query}&currency-greater-than=99999999999&after-time=${since}&limit=1000`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        list = ((await res.json()).transactions ?? [])
          .map((t) => ({ time: t['round-time'], round: t['confirmed-round'], from: kind.part(t)?.sender || t.sender, to: kind.part(t)?.receiver, amount: kind.part(t)?.amount ?? 0 }))
          .filter((m) => m.to && m.amount >= 100_000 * 1e6)
          .sort((a, b) => b.round - a.round);
      } catch {
        box.append(el('h2', { textContent: kind.unit === 'ALGO' ? 'Large payments' : 'Large USDC transfers' }), el('p', { className: 'muted', textContent: "Couldn't load these from Nodely's indexer just now." }));
        continue;
      }
      if (!list.length && kind.unit !== 'ALGO') continue;
      const heading = el('h2', { textContent: kind.unit === 'ALGO' ? 'Large payments' : 'Large USDC transfers' });
      if (!list.length) {
        box.append(heading, el('p', { className: 'muted', textContent: 'No payments of 100,000 ALGO or more in the last 90 days.' }));
        continue;
      }
      const shown = list.slice(0, 25);
      const rows = shown.map((m) => {
        const other = m.from === address ? m.to : m.from;
        const href = names.has(other) ? `${root}account/${other}/` : `${root}lookup/?address=${other}`;
        return el('tr', {},
          el('td', { textContent: new Date(m.time * 1000).toISOString().slice(5, 16).replace('-', '/').replace('T', ' ') }),
          el('td', { textContent: m.from === address ? 'Sent' : 'Received' }),
          el('td', { className: 'num', textContent: Math.round(m.amount / 1e6).toLocaleString('en-US') }),
          el('td', { className: 'long' }, el('a', { className: names.get(other) ? 'addr name' : 'addr', href, textContent: names.get(other) ?? shortAddress(other) })));
      });
      box.append(
        heading,
        el('div', { className: 'card' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'When (UTC)' }), el('th', { scope: 'col' }), el('th', { scope: 'col', className: 'num', textContent: kind.unit }), el('th', { scope: 'col', textContent: 'To or from' }))), el('tbody', {}, ...rows))),
        el('p', { className: 'downloads' }, `${kind.noun[0].toUpperCase()}${kind.noun.slice(1)}s of 100,000 ${kind.unit} or more in the last 90 days${list.length > 25 ? ', the 25 most recent' : ''}. `, el('a', { href: `${root}${kind.unit === 'ALGO' ? 'flows' : 'flows/usdc'}/`, textContent: `All large ${kind.unit === 'ALGO' ? 'payments' : 'USDC transfers'}` })),
      );
    }
  };
  (async () => {
    // An NFD name is looked up on NFDomains, then its account is looked up like any address.
    if (nfd && !address) {
      if (!NFD.test(nfd)) return say("That isn't an NFD name: NFDs are lowercase letters and digits ending in .algo, like algotables.algo.");
      if (box) box.querySelector('input').value = nfd;
      say(`Looking up ${nfd}…`);
      let to = null;
      try {
        const res = await fetch(`https://api.nf.domains/nfd/${encodeURIComponent(nfd)}?view=tiny`);
        if (res.status === 404) return say(`No NFD is named ${nfd}. Check it for typos.`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        to = j.depositAccount ?? j.owner ?? null;
      } catch {
        return say("Couldn't reach NFDomains just now. Try again in a minute.");
      }
      if (!to || !ADDRESS.test(to)) return say(`${nfd} doesn't point at an account.`);
      location.replace(`${root}lookup/?address=${to}`);
      return;
    }
    if (!address) return;
    if (!ADDRESS.test(address)) return say("That isn't an Algorand address: it should be 58 letters and digits.");
    if (box) box.querySelector('input').value = address;
    const index = await loadIndex();
    if (!fixed && index?.accounts.some(([a]) => a === address)) {
      location.replace(`${root}account/${address}/`);
      return;
    }
    say('Asking the chain…');
    let account;
    let holdings = [];
    try {
      const res = await fetch(`${lookup.dataset.algod}/v2/accounts/${address}?exclude=all`);
      if (res.status === 400 || res.status === 404) return say("The chain doesn't recognise that address. Check it for typos.");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      account = await res.json();
    } catch {
      return say("Couldn't reach Nodely's public API just now. Try again in a minute.");
    }
    // The indexer hands back 1000 holdings at a time; follow next-token to the end (the burn address has about 9,000).
    try {
      let next = '';
      for (let page = 0; page < 40; page++) {
        const res = await fetch(`${lookup.dataset.indexer}/v2/accounts/${address}/assets?limit=1000${next ? `&next=${next}` : ''}`);
        if (!res.ok) break;
        const j = await res.json();
        holdings.push(...(j.assets ?? []));
        next = j['next-token'] ?? '';
        if (!next || !(j.assets ?? []).length) break;
      }
    } catch {}
    let name = null;
    if (!fixed) {
      try {
        const res = await fetch(`https://api.nf.domains/nfd/lookup?address=${address}&view=tiny`);
        if (res.ok) name = (await res.json())?.[address]?.name ?? null;
      } catch {}
      document.title = `${name ?? shortAddress(address)} · ALGO Tables`;
      title.textContent = name ?? shortAddress(address);
      if (!name) title.className = 'addr-title';
      sub.textContent = `Live from the chain at round ${Number(account.round).toLocaleString('en-US')}`;
    }
    const online = account.status === 'Online';
    // A node's record. Rounds read as times at the site's recent block time, passed on by the page.
    const round = Number(account.round);
    const blockTime = Number(lookup.dataset.blockTime) || 0;
    const onlineStake = Number(lookup.dataset.online) || 0;
    const stake = account.amount / 1e6;
    const count = (v) => Number(v).toLocaleString('en-US');
    const span = (sec) => {
      const h = sec / 3600;
      if (h < 1) {
        const m = Math.max(1, Math.round(h * 60));
        return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
      }
      const t = h < 10 ? Math.round(h * 10) / 10 : Math.round(h);
      if (h < 48) return `${t} ${t === 1 ? 'hour' : 'hours'}`;
      return `${Math.round(h / 24)} days`;
    };
    const ago = (r) => (blockTime ? `, about ${span((round - r) * blockTime)} ago` : '');
    const lastBlock = account['last-proposed'] ?? 0;
    const lastBeat = account['last-heartbeat'] ?? 0;
    const keyLast = account.participation?.['vote-last-valid'] ?? 0;
    const eligible = Boolean(account['incentive-eligible']);
    // A block pays its proposer only while the proposer holds 30,000 to 70 million ALGO.
    const outside = eligible ? (stake < 30_000 ? 'under 30,000' : stake > 70_000_000 ? 'over 70 million' : null) : null;
    const share = online && onlineStake ? stake / onlineStake : 0;
    const node = online || lastBlock || keyLast;
    // The chance a working node with its stake goes this long without a block: (1 - share)^rounds. The protocol
    // counts a heartbeat like a block when it judges an account absent, and going online sets one just ahead.
    const seen = Math.max(lastBlock, lastBeat);
    const chance = share && seen && round > seen ? Math.exp((round - seen) * Math.log1p(-share)) : 1;
    const odds = chance < 0.0001 ? 'less than 0.01%' : `only ${(chance * 100).toFixed(chance >= 0.001 ? 1 : 2)}%`;
    const tokens = new Map((index?.tokens ?? []).map(([id, n, unit, decimals]) => [id, { n, unit, decimals }]));
    const held = holdings.filter((h) => h.amount > 0);
    const known = held.filter((h) => tokens.has(h['asset-id']));
    const tile = (label, value, note) => el('div', { className: 'tile' }, el('div', { className: 'label', textContent: label }), el('div', { className: 'value', textContent: value }), ...(note ? [el('div', { className: 'note', textContent: note })] : []));
    const row = (label, ...value) => el('tr', {}, el('th', { scope: 'row', textContent: label }), el('td', {}, ...value));
    const facts = [
      row('Address', el('span', { className: 'addr full', textContent: address })),
      row('Status', online ? 'Online: its ALGO counts toward consensus' : account.status === 'Offline' ? 'Offline' : "Not taking part in consensus"),
      ...(node ? [
        row('Takes rewards', eligible
          ? (outside ? `Yes, but it holds ${outside} ALGO, so its blocks earn nothing: a block pays only while its proposer holds 30,000 to 70 million ALGO` : 'Yes: its blocks earn the proposer payout')
          : 'No: its blocks earn no payout. An account opts in by paying a 2 ALGO fee when it registers its keys'),
        row('Last block', lastBlock ? `Round ${count(lastBlock)}${ago(lastBlock)}` : 'None on record'),
        row('Last heartbeat', !lastBeat ? 'None on record' : lastBeat > round ? `Round ${count(lastBeat)}, set just ahead when it went online or added stake` : `Round ${count(lastBeat)}${ago(lastBeat)}`),
        row('Participation key', !keyLast ? 'None registered' : keyLast <= round ? `Expired at round ${count(keyLast)}${online ? ": it can't propose until it registers a new key" : ''}` : `Valid until round ${count(keyLast)}${blockTime ? `, about ${new Date(Date.now() + (keyLast - round) * blockTime * 1000).toISOString().slice(0, 10)}` : ''}`),
      ] : []),
      row('Minimum balance', `${algo(account['min-balance'] ?? 0)} ALGO`),
      ...(account['auth-addr'] ? [row('Signed for by', el('a', { href: `${root}lookup/?address=${account['auth-addr']}`, textContent: shortAddress(account['auth-addr']) }), ' (rekeyed)')] : []),
      row('Apps', `opted into ${Number(account['total-apps-opted-in'] ?? 0).toLocaleString('en-US')}, created ${Number(account['total-created-apps'] ?? 0).toLocaleString('en-US')}`),
      row('Tokens created', Number(account['total-created-assets'] ?? 0).toLocaleString('en-US')),
    ];
    const parts = [
      ...(chance < 0.001 && !lookup.dataset.proposer ? [el('p', { className: 'finding', textContent: `No block or heartbeat in ${blockTime ? span((round - seen) * blockTime) : `${count(round - seen)} rounds`}: at its stake, a working node goes that long without one ${odds} of the time. Its node may be down.` })] : []),
      ...(fixed ? [] : [
        el('p', { className: 'finding', textContent: `${name ?? shortAddress(address)} holds ${algo(account.amount)} ALGO${online ? `, online${account['incentive-eligible'] ? ' and taking rewards' : ''}` : ''}.` }),
        el('p', { className: 'links' }, 'Its full history is on ', el('a', { href: `${LORA}/account/${address}`, textContent: 'Lora' }), '.'),
      ]),
      el('div', { className: 'tiles' },
        tile('ALGO', algo(account.amount)),
        tile('Status', online ? 'Online' : account.status === 'Offline' ? 'Offline' : 'Not participating', online ? (account['incentive-eligible'] ? 'takes rewards' : 'takes no rewards') : ''),
        ...(online && !lookup.dataset.proposer ? [tile('Last block', lastBlock ? (blockTime ? `${span((round - lastBlock) * blockTime)} ago` : `Round ${count(lastBlock)}`) : 'None yet', share && blockTime ? `one expected about every ${span(blockTime / share).replace(/^1 /, '')}` : '')] : []),
        tile('Tokens held', held.length.toLocaleString('en-US'), `opted into ${Number(account['total-assets-opted-in'] ?? holdings.length).toLocaleString('en-US')}`)),
      el('h2', { textContent: 'The account now' }),
      el('div', { className: 'card' }, el('table', { className: 'facts' }, el('tbody', {}, ...facts))),
    ];
    // Large payments: an account page lists the ones it collected; any other address is asked of the indexer.
    const moves = fixed ? null : el('div');
    const BURNADDR = 'BNFIREKGRXEHCFOEQLTX3PU5SUCMRKDU7WHNBGZA4SXPW42OAHZBP7BPHY';
    const isBurn = address === BURNADDR;
    // The balance sentences are a snapshot from the last 6-hourly listing. If the chain says otherwise, say what it says now.
    for (const span of document.querySelectorAll('span.snap')) {
      const was = Number(span.dataset.snap);
      const now = account.amount / 1e6;
      if (Math.abs(now - was) <= Math.max(1, was * 0.001)) continue;
      const text = span.dataset.compact ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(now) : Math.round(now).toLocaleString('en-US');
      const old = span.dataset.compact ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(was) : Math.round(was).toLocaleString('en-US');
      span.textContent = `${text} ALGO now, was ${old} at ${span.dataset.asof}`;
    }
    // The portfolio: every holding valued in ALGO from the collector's shared price file, liquidity tokens (Pact and
    // Tinyman V2) taken apart into what they hold. A token needs some depth in its pools to be valued at all.
    if (!isBurn) {
      const status = el('p', { className: 'muted', textContent: 'Valuing holdings…' });
      const box = el('div');
      const lpBox = el('div');
      parts.push(el('h2', { textContent: 'Portfolio' }), status, box);
      parts.push(lpBox);
      (async () => {
        const fmt = (n, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? Math.max(d, 4) : d });
        let P;
        try { P = await (await fetch(`${root}data/portfolio.json`)).json(); } catch { status.textContent = "Couldn't load the price list just now."; return; }
        let tiers = {};
        try { tiers = (await (await fetch(`${root}data/token-verification.json`)).json()).tokens ?? {}; } catch { /* no badges this time */ }
        const tierLabel = { trusted: 'Trusted', verified: 'Verified', suspicious: 'Suspicious' };
        const badge = (id) => (tiers[id]?.v ? el('span', { className: `vbadge vbadge-${tiers[id].v}`, title: 'Verification from Haystack', textContent: tierLabel[tiers[id].v] }) : '');
        const raw = new Map(held.map((h) => [h['asset-id'], h.amount]));
        const inside = new Map(); // raw amounts of each token inside liquidity tokens held
        const lps = new Set();
        const positions = []; // the pools the account has liquidity tokens in
        const add = (id, amount) => { if (amount > 0) inside.set(id, (inside.get(id) ?? 0) + amount); };
        for (const [id, amount] of raw) {
          const t = P.pact[id];
          if (!t) continue;
          const [issued, tvl, a, pa, da, b, pb, db] = t;
          const half = (Math.min(1, amount / issued) * tvl) / 2;
          if (pa > 0) add(a, (half / pa) * 10 ** da);
          if (pb > 0) add(b, (half / pb) * 10 ** db);
          lps.add(id);
          positions.push({ id, provider: 'Pact', share: Math.min(1, amount / issued), a, b, worth: P.algoUsd > 0 ? (Math.min(1, amount / issued) * tvl) / P.algoUsd : null });
        }
        // Tinyman V2 liquidity tokens: only those this site already knows a pool for are read, one request each.
        let poolOf = {};
        try { poolOf = (await (await fetch(`${root}data/pool-lps.json`)).json()).pools ?? {}; } catch { /* no Tinyman positions or pool links this time */ }
        // One request at a time, at least a quarter of a second apart. Nodely is a public good and nobody is in a hurry.
        const get = async (url) => { const gap = new Promise((r) => setTimeout(r, 250)); try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; } finally { await gap; } };
        for (const id of [...raw.keys()].filter((id) => poolOf[id] && !P.tokens[id] && !lps.has(id))) {
          const acc = await get(`${lookup.dataset.algod}/v2/accounts/${poolOf[id]}`);
          const kv = acc?.['apps-local-state']?.find((x) => x.id === 1002541853)?.['key-value'];
          if (!kv) continue;
          const v = Object.fromEntries(kv.map((k) => [atob(k.key), k.value.uint]));
          if (!(v.issued_pool_tokens > 0)) continue;
          const share = Math.min(1, raw.get(id) / v.issued_pool_tokens);
          add(v.asset_1_id, share * v.asset_1_reserves);
          add(v.asset_2_id, share * v.asset_2_reserves);
          lps.add(id);
          positions.push({ id, provider: 'Tinyman', share, a: v.asset_1_id, b: v.asset_2_id, raw: [share * v.asset_1_reserves, share * v.asset_2_reserves] });
        }
        const rows = [];
        let unvalued = 0;
        for (const id of new Set([0, ...raw.keys(), ...inside.keys()])) {
          if (lps.has(id)) continue;
          const own = raw.get(id) ?? 0;
          const algo = id === 0;
          const t = algo ? [1, null, 6, 'ALGO'] : P.tokens[id];
          if (!t) { if (own > 0) unvalued++; continue; }
          const [price, depth, decimals, unit] = t;
          const held = (algo ? account.amount : own) / 10 ** decimals;
          const pools = (inside.get(id) ?? 0) / 10 ** decimals;
          const amount = held + pools;
          if (!(amount > 0)) continue;
          const spot = price * amount;
          const reserve = depth ? depth / price : 0;
          const value = algo ? amount : (depth * amount) / (reserve + amount);
          rows.push({ id, unit, held, pools, amount, price, value, spot });
        }
        rows.sort((a, b) => b.value - a.value || a.id - b.id);
        const total = rows.reduce((n, r) => n + r.value, 0);
        const spotTotal = rows.reduce((n, r) => n + r.spot, 0);
        status.replaceChildren(`${rows.length.toLocaleString('en-US')} valued ${rows.length === 1 ? 'holding' : 'holdings'}, worth about `, mvSpan(total, 'algo', 'a'), '.');
        const num = (text) => el('td', { className: 'num', textContent: text });
        const numNode = (node) => el('td', { className: 'num' }, node);
        // An account with nothing to value gets no table, rather than a row of headings over nothing.
        box.append(...(rows.length ? [el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Token' }), el('th', { scope: 'col', className: 'num', textContent: 'Amount' }), el('th', { scope: 'col', className: 'num', textContent: 'Price' }), el('th', { scope: 'col', className: 'num', textContent: 'Value' }), el('th', { scope: 'col', className: 'num', textContent: 'Spot value' }))), el('tbody', {}, ...rows.map((r) => el('tr', {},
          el('td', {}, r.id === 0 ? el('a', { className: 'tok', href: `${root}token/0/`, textContent: 'ALGO' }) : el('a', { className: 'tok', href: tokens.has(r.id) ? `${root}token/${r.id}/` : `${root}token/live/?id=${r.id}`, textContent: r.unit || `ASA ${r.id}` }), badge(r.id), ...(r.pools > 0 ? [el('span', { className: 'muted sub', textContent: `${fmt(r.held, 2)} held, ${fmt(r.pools, 2)} inside liquidity tokens` })] : [])),
          num(fmt(r.amount, 2)), numNode(mvSpan(r.price, 'algo', 'p')), numNode(mvSpan(r.value, 'algo', 'a')), numNode(mvSpan(r.spot, 'algo', 'a')))))))] : []),
        el('details', { className: 'fold how' }, el('summary', { textContent: 'How holdings are valued' }), el('p', { textContent: `Only tokens with at least $${P.minDepthUsd.toLocaleString('en-US')} of liquidity on one side of their pools are valued${unvalued ? `; ${unvalued.toLocaleString('en-US')} other ${unvalued === 1 ? 'token is' : 'tokens are'} left out` : ''}. Pact liquidity tokens, and Tinyman ones for pools with a page here, are counted as the tokens inside them. Value is what the amount would fetch sold into the pools, so a large holding of a thinly traded token is worth less than price times amount (the spot value). It's an estimate of liquidity, not a bid. Prices read ${P.asOf ? new Date(P.asOf * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'recently'}.` })));
        // The pools the account is in: each liquidity token held, with the account's share of that pool.
        if (positions.length) {
          const unitOf = (id) => (id === 0 ? 'ALGO' : P.tokens[id]?.[3] || `ASA ${id}`);
          const algoOf = (id, rawAmount) => (id === 0 ? rawAmount / 1e6 : P.tokens[id] ? (P.tokens[id][0] * rawAmount) / 10 ** P.tokens[id][2] : null);
          for (const q of positions) {
            if (q.worth == null && q.raw) {
              const [x, y] = [algoOf(q.a, q.raw[0]), algoOf(q.b, q.raw[1])];
              q.worth = x != null && y != null ? x + y : x != null ? 2 * x : y != null ? 2 * y : null;
            }
          }
          positions.sort((p, q) => (q.worth ?? -1) - (p.worth ?? -1));
          const rows = positions.map((q) => {
            const name = `${unitOf(q.a)}/${unitOf(q.b)}`;
            const pct = q.share * 100;
            return el('tr', {},
              el('td', {}, poolOf[q.id] ? el('a', { className: 'tok', href: `${root}pool/${poolOf[q.id]}/`, textContent: name }) : el('span', { textContent: name }), el('span', { className: 'muted sub', textContent: q.provider })),
              el('td', { className: 'num', textContent: pct < 0.001 ? '<0.001%' : pct < 1 ? `${Number(pct.toPrecision(2))}%` : `${pct.toLocaleString('en-US', { maximumFractionDigits: 1 })}%` }),
              q.worth != null ? el('td', { className: 'num' }, mvSpan(q.worth, 'algo', 'a')) : el('td', { className: 'num', textContent: '—' }));
          });
          lpBox.append(
            el('h2', { textContent: 'Liquidity pools' }),
            el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Pool' }), el('th', { scope: 'col', className: 'num', textContent: 'Share of the pool' }), el('th', { scope: 'col', className: 'num', textContent: 'Worth' }))), el('tbody', {}, ...rows))),
            el('p', { className: 'downloads', textContent: 'Liquidity tokens held in this wallet. Tokens staked in a farm or held by a contract are not counted.' }),
          );
        }
      })();
    }
    // Folks Finance loans: collateral and borrows live in a loan account, so they are not among the wallet's holdings.
    if (!isBurn) {
      const folksBox = el('div');
      parts.push(folksBox);
      (async () => {
        let F;
        let P;
        try {
          [F, P] = await Promise.all([fetch(`${root}data/folks-loans.json`).then((r) => r.json()), fetch(`${root}data/portfolio.json`).then((r) => r.json())]);
        } catch { return; }
        const loans = F.loans?.[address];
        if (!loans?.length) return;
        const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 4 : n < 1000 ? 2 : 0 });
        const side = (list) => {
          const cell = el('td');
          let algo = 0;
          let unpriced = 0;
          list.forEach(([id, raw], i) => {
            const t = id === 0 ? [1, null, 6, 'ALGO'] : P.tokens[id];
            const amount = raw / 10 ** (t ? t[2] : 0);
            if (i) cell.append(document.createElement('br'));
            cell.append(`${fmt(amount)} `, id === 0 ? 'ALGO' : el('a', { className: 'tok', href: `${root}token/live/?id=${id}`, textContent: t?.[3] || `ASA ${id}` }));
            if (t) algo += amount * t[0]; else unpriced++;
          });
          return { cell, algo, unpriced };
        };
        let coll = 0;
        let debt = 0;
        const rows = loans.map(([app, c, b]) => {
          const cs = side(c);
          const bs = side(b);
          coll += cs.algo;
          debt += bs.algo;
          return el('tr', {}, el('td', { textContent: F.apps[app] ?? `App ${app}` }), cs.cell, bs.cell);
        });
        const section = [
          el('h2', { textContent: 'Folks Finance loans' }),
          el('p', { className: 'muted', textContent: `${loans.length.toLocaleString('en-US')} ${loans.length === 1 ? 'loan' : 'loans'}: about ${fmt(coll)} ALGO deposited as collateral${debt > 0 ? ` and ${fmt(debt)} ALGO borrowed` : ''}, at spot prices (tokens without a price here are left out of these totals).` }),
          el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Loan' }), el('th', { scope: 'col', textContent: 'Collateral' }), el('th', { scope: 'col', textContent: 'Borrowed' }))), el('tbody', {}, ...rows))),
          el('p', { className: 'downloads', textContent: `Read from the loan apps ${new Date(F.asOf * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC. Collateral sits in the loan, not the wallet, so it isn't in the holdings above.` }),
        ];
        folksBox.append(...section);
      })();
    }
    // Haystack staking: each staker has a box in the staking app named by the account's public key, whose first
    // 8 bytes are the HAY staked (6 decimals). Staked HAY has left the wallet, so it isn't among the holdings.
    if (!isBurn) {
      const stakeBox = el('div');
      parts.push(stakeBox);
      (async () => {
        let key;
        try {
          const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
          let bits = '';
          for (const ch of address) bits += chars.indexOf(ch).toString(2).padStart(5, '0');
          key = Uint8Array.from({ length: 32 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
        } catch { return; }
        const name = `b64:${btoa(String.fromCharCode(...key))}`;
        let res;
        try { res = await fetch(`${lookup.dataset.algod}/v2/applications/3321763884/box?name=${encodeURIComponent(name)}`); } catch { return; }
        if (!res.ok) return;
        const bytes = Uint8Array.from(atob((await res.json()).value), (c) => c.charCodeAt(0));
        if (bytes.length < 8) return;
        const staked = Number(new DataView(bytes.buffer).getBigUint64(0)) / 1e6;
        if (!(staked > 0)) return;
        let worth = '';
        try {
          const P = await (await fetch(`${root}data/portfolio.json`)).json();
          const t = P.tokens[3160000000];
          if (t) worth = ` (about ${(staked * t[0]).toLocaleString('en-US', { maximumFractionDigits: 0 })} ALGO at spot)`;
        } catch { /* no price list: leave the value out */ }
        stakeBox.append(
          el('h2', { textContent: 'Staked in Haystack' }),
          el('p', {}, `${staked.toLocaleString('en-US', { maximumFractionDigits: 2 })} `, el('a', { className: 'tok', href: `${root}token/live/?id=3160000000`, textContent: 'HAY' }), ` staked${worth}. Staked HAY sits in the staking app, not the wallet, so it isn't among the holdings above. It doesn't include rewards waiting to be claimed.`),
        );
      })();
    }
    // Tardly no-loss lottery: each depositor has a box named "a" plus the account's public key, whose 8 bytes are a slot number.
    // The ALGO entered sits in that slot of the amounts list ("c" plus a chunk number, 4096 slots of 8 bytes, micro-ALGO).
    // The amounts add up to the app's algoInRaffle total. Entered ALGO is in Tardly's contract, not the wallet.
    if (!isBurn) {
      const tardlyBox = el('div');
      parts.push(tardlyBox);
      (async () => {
        const TARDLY = 2875198019;
        const algod = lookup.dataset.algod;
        let key;
        try {
          const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
          let bits = '';
          for (const ch of address) bits += chars.indexOf(ch).toString(2).padStart(5, '0');
          key = Uint8Array.from({ length: 32 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
        } catch { return; }
        const boxName = (bytes) => encodeURIComponent(`b64:${btoa(String.fromCharCode(...bytes))}`);
        const readBox = async (bytes) => {
          const res = await fetch(`${algod}/v2/applications/${TARDLY}/box?name=${boxName(bytes)}`);
          if (!res.ok) return null;
          return Uint8Array.from(atob((await res.json()).value), (c) => c.charCodeAt(0));
        };
        try {
          const slotBytes = await readBox([0x61, ...key]);
          if (!slotBytes || slotBytes.length < 8) return;
          const slot = Number(new DataView(slotBytes.buffer).getBigUint64(0));
          const chunk = Math.floor(slot / 4096);
          const chunkBytes = await readBox([0x63, 0, 0, 0, 0, ...new Uint8Array(new Uint32Array([chunk]).buffer).reverse()]);
          if (!chunkBytes || chunkBytes.length < ((slot % 4096) + 1) * 8) return;
          const entered = Number(new DataView(chunkBytes.buffer).getBigUint64((slot % 4096) * 8)) / 1e6;
          if (!(entered > 0)) return;
          const app = await (await fetch(`${algod}/v2/applications/${TARDLY}`)).json();
          const g = Object.fromEntries((app.params['global-state'] || []).map((kv) => [atob(kv.key), kv.value.uint]));
          const total = Number(g.algoInRaffle) / 1e6;
          const nextRound = Number(g.nextRaffleRound);
          const now = Number(account.round);
          const share = total > 0 ? (entered / total) * 100 : 0;
          const left = (nextRound - now) * 2.8; // seconds, at about 2.8 s a round
          const when = !(nextRound > now) ? '' : left < 3600 ? 'within the hour' : left < 172800 ? `in about ${Math.round(left / 3600)} hours` : `in about ${Math.round(left / 86400)} days`;
          const f = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
          tardlyBox.append(
            el('h2', { textContent: "In Tardly's no-loss lottery" }),
            el('p', {}, `${f(entered)} ALGO entered, ${share < 0.001 ? 'under 0.001' : share < 1 ? Number(share.toPrecision(2)).toString() : f(share)}% of the ${f(total)} ALGO in this draw. `, when ? `Next draw ${when}, at round ${nextRound.toLocaleString('en-US')}. ` : '', 'Entered ALGO sits in Tardly\'s contract, not the wallet, so it isn\'t among the holdings above.'),
          );
        } catch { /* the lottery's data can't be read right now: leave the section out */ }
      })();
    }
    if (!isBurn && known.length) {
      known.sort((a, b) => b.amount / 10 ** (tokens.get(b['asset-id']).decimals ?? 0) - a.amount / 10 ** (tokens.get(a['asset-id']).decimals ?? 0));
      const rows = known.map((h) => {
        const t = tokens.get(h['asset-id']);
        const label = t.n || t.unit || `ASA ${h['asset-id']}`;
        const amount = h.amount / 10 ** (t.decimals ?? 0);
        return el('tr', {},
          el('td', {}, el('a', { className: 'tok', href: `${root}token/${h['asset-id']}/`, textContent: label }), el('span', { className: 'muted sub', textContent: `${t.n && t.unit ? `${t.unit} · ` : ''}${h['asset-id']}` })),
          el('td', { className: 'num', textContent: amount.toLocaleString('en-US', { maximumFractionDigits: 4 }) }));
      });
      parts.push(
        el('h2', { textContent: 'Tokens with pages here' }),
        el('div', { className: 'card' }, el('table', { id: 'lookup-tokens', className: rows.length > 10 ? 'short' : '' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Token' }), el('th', { scope: 'col', className: 'num', textContent: 'Amount' }))), el('tbody', {}, ...rows))),
        ...(rows.length > 10 ? [el('button', { type: 'button', className: 'show-all', textContent: `Show all ${rows.length}`, onclick: (e) => {
          const t = document.getElementById('lookup-tokens');
          const open = t.classList.toggle('open');
          e.target.textContent = open ? 'Show fewer' : `Show all ${rows.length}`;
        } })] : []),
        el('p', { className: 'downloads', textContent: `Amounts as of round ${Number(account.round).toLocaleString('en-US')}.` }),
      );
    }
    const others = held.filter((h) => !tokens.has(h['asset-id']));
    if (!isBurn && others.length) {
      parts.push(el('h2', { textContent: 'Other tokens' }), el('p', { className: 'muted', textContent: `${others.length.toLocaleString('en-US')} more ${others.length === 1 ? 'token' : 'tokens'} without a page on this site. Search an asset ID to see any one of them.` }));
    }
    // The burn address holds thousands of tokens that never leave it, so the collector keeps the list (names and
    // amounts, refreshed daily) and one table with a filter replaces the two lists other accounts get.
    if (isBurn) {
      const box = el('div');
      const status = el('p', { className: 'muted' });
      mountBurnTable(el, box, status);
      parts.push(el('h2', { textContent: 'Tokens burned here' }), el('p', { className: 'muted', textContent: 'Everything sent to this address stays. The list is kept on this site and refreshed daily.' }), status, box);
    }
    if (moves) parts.push(moves);
    parts.push(el('p', { className: 'downloads', textContent: fixed ? `Balance, status and tokens are live: your browser asked the chain at round ${Number(account.round).toLocaleString('en-US')}, through Nodely's public API.` : "This address doesn't have a page here, so your browser asked the chain for it directly, through Nodely's public API." }));
    out.replaceChildren(...parts);
    lookup.classList.add('ready');
    if (moves) fillMoves(moves, index);
  })();
}

// A token with no page of its own (the site keeps pages for the busiest only): /token/<id>/ lands on a 404, which
// sends it to the live page, and the live page asks Nodely for the token itself.
{
  const m = location.pathname.match(/^\/token\/(\d+)\/?(?:index\.html)?$/);
  if (m && document.title.startsWith('Not found')) location.replace(`/token/live/?id=${m[1]}`);
  // Accounts come and go from the lists too: an old link to one opens the lookup, which reads it from the chain.
  const a = location.pathname.match(/^\/account\/([A-Z2-7]{58})\/?(?:index\.html)?$/);
  if (a && document.title.startsWith('Not found')) location.replace(`/lookup/?address=${a[1]}`);
}
const live = document.getElementById('tokenlive');
if (live) {
  const out = document.getElementById('tokenlive-out');
  const title = document.getElementById('tokenlive-title');
  const sub = document.getElementById('tokenlive-sub');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const say = (text) => out.replaceChildren(el('p', { className: 'muted', textContent: text }));
  const id = (new URLSearchParams(location.search).get('id') ?? '').trim();
  (async () => {
    if (!id) return;
    if (!/^\d{1,19}$/.test(id)) return say("That isn't an asset ID: it's a number, like 31566704.");
    const index = await loadIndex();
    if (index?.tokens.some(([t]) => String(t) === id)) {
      location.replace(`../${id}/`);
      return;
    }
    say('Asking the chain…');
    const idx = live.dataset.indexer;
    let params;
    try {
      const res = await fetch(`${idx}/v2/assets/${id}?include-all=true`);
      if (res.status === 404) return say(`No token has the ID ${id}. Check it for typos.`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      params = j.asset?.params;
      if (!params) return say(`No token has the ID ${id}.`);
      params.deleted = !!j.asset.deleted;
    } catch {
      return say("Couldn't reach Nodely's public API just now. Try again in a minute.");
    }
    const decimals = params.decimals ?? 0;
    const scale = 10 ** decimals;
    const name = params.name || params['unit-name'] || `ASA ${id}`;
    document.title = `${name} · ALGO Tables`;
    title.textContent = name;
    sub.textContent = `${params['unit-name'] ? `${params['unit-name']} · ` : ''}ASA ${id}, live from the chain`;
    const held = async (address) => {
      try {
        const res = await fetch(`${live.dataset.algod}/v2/accounts/${address}/assets/${id}`);
        if (!res.ok) return 0;
        return (await res.json())['asset-holding']?.amount ?? 0;
      } catch {
        return 0;
      }
    };
    const burn = live.dataset.burn;
    const [reserveHeld, burned] = await Promise.all([params.reserve ? held(params.reserve) : 0, held(burn)]);
    const total = params.total;
    // A reserve holds what hasn't been issued; the circulating supply is what's left once that and the burn address are out.
    const circulating = Math.max(0, total - (params.reserve && params.reserve !== burn ? reserveHeld : 0) - burned);
    const pctOf = (v) => (v < 1 && v >= 0.99 ? `${Math.min(99.99, v * 100).toFixed(2)}%` : `${(v * 100).toFixed(v >= 0.01 ? 1 : 2)}%`);
    const fmt = (raw) => (raw / scale).toLocaleString('en-US', { maximumFractionDigits: Math.min(decimals, 4) });
    const tile = (label, value, note) => el('div', { className: 'tile' }, el('div', { className: 'label', textContent: label }), el('div', { className: 'value', textContent: value }), ...(note ? [el('div', { className: 'note', textContent: note })] : []));
    const addr = (a) => (a && !/^A+Y5HFKQ$/.test(a) ? el('a', { className: 'addr', href: `${root}lookup/?address=${a}`, textContent: `${a.slice(0, 5)}…${a.slice(-4)}` }) : el('span', { className: 'muted', textContent: 'None' }));
    const facts = [
      ['Asset ID', String(id)],
      ['Decimals', String(decimals)],
      ['Total created', fmt(total)],
      ['Creator', addr(params.creator)],
      ['Reserve', addr(params.reserve)],
      ['Manager', addr(params.manager)],
      ['Freeze', addr(params.freeze)],
      ['Clawback', addr(params.clawback)],
      ...(params.url ? [['URL', params.url]] : []),
    ].map(([k, v]) => el('tr', {}, el('th', { scope: 'row', textContent: k }), el('td', {}, typeof v === 'string' ? v : v)));
    const parts = [
      ...(params.deleted ? [el('p', { className: 'finding', textContent: 'The creator deleted this token.' })] : []),
      el('div', { className: 'tiles' },
        tile('Circulating', fmt(circulating), total ? `${pctOf(circulating / total)} of what was created` : ''),
        tile('Total created', fmt(total)),
        tile('Burned', fmt(burned), total ? `${pctOf(burned / total)} of the supply` : 'sent to the burn address')),
      el('h2', { textContent: 'The token' }),
      el('div', { className: 'card' }, el('table', { className: 'facts' }, el('tbody', {}, ...facts))),
      el('p', { className: 'links' }, 'Its full history is on ', el('a', { href: `https://lora.algokit.io/mainnet/asset/${id}`, textContent: 'Lora' }), '.'),
    ];
    out.replaceChildren(...parts);
    // Largest holders: the indexer can't sort by amount, so read them all when there are few enough.
    const box = el('div');
    parts.push(box);
    out.append(box);
    box.append(el('p', { className: 'muted', textContent: 'Reading the holders…' }));
    const balances = [];
    let next = '';
    let complete = false;
    try {
      for (let page = 0; page < 6; page++) {
        const res = await fetch(`${idx}/v2/assets/${id}/balances?limit=1000&currency-greater-than=0${next ? `&next=${next}` : ''}`);
        if (!res.ok) break;
        const j = await res.json();
        balances.push(...(j.balances ?? []));
        next = j['next-token'] ?? '';
        if (!next) {
          complete = true;
          break;
        }
      }
    } catch {}
    if (!complete) {
      box.replaceChildren(el('p', { className: 'muted', textContent: balances.length ? `More than ${balances.length.toLocaleString('en-US')} accounts hold it, too many to rank live. Lora has the full list.` : "Couldn't read the holders just now." }));
      return;
    }
    balances.sort((a, b) => b.amount - a.amount);
    const shown = balances.slice(0, 25);
    box.replaceChildren(
      el('h2', { textContent: `Largest holders (${balances.length.toLocaleString('en-US')} hold it)` }),
      el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Account' }), el('th', { scope: 'col', className: 'num', textContent: 'Amount' }), el('th', { scope: 'col', className: 'num', textContent: 'Share of created' }))),
        el('tbody', {}, ...shown.map((b) => el('tr', {},
          el('td', { className: 'long' }, addr(b.address), ...(b.address === burn ? [el('span', { className: 'muted sub', textContent: 'Burn address (Bonfire)' })] : b.address === params.reserve ? [el('span', { className: 'muted sub', textContent: 'Reserve' })] : [])),
          el('td', { className: 'num', textContent: fmt(b.amount) }),
          el('td', { className: 'num', textContent: total ? pctOf(b.amount / total) : '' })))))),
    );
  })();
}

// Watchlists: a star beside each name in the main tables, and a "★ Watchlist" button above each table that
// shows only the starred rows, like a saved filter. Stars belong to the account, token, project, app or
// validator, so one starred on Stake is starred on Accounts too, and in every window of Tokens and Apps. They're
// kept in this browser only.
const watched = (() => {
  try {
    const list = JSON.parse(store.get('watch') ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((k) => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
})();
// The first watchlist kept "account:…" and "token:…" entries for its own page; carry those over once.
try {
  const old = JSON.parse(store.get('watchlist') ?? 'null');
  if (Array.isArray(old)) {
    for (const w of old) {
      const [kind, id] = [w?.k?.slice(0, w.k.indexOf(':')), w?.k?.slice(w.k.indexOf(':') + 1)];
      if (kind === 'account') watched.add(`a:${id}`);
      if (kind === 'token') watched.add(`t:${id}`);
    }
    store.set('watch', watched.size ? JSON.stringify([...watched]) : null);
    store.set('watchlist', null);
  }
} catch {}
const stars = [...document.querySelectorAll('button.star')];
const filters = [...document.querySelectorAll('button.watch-filter')];
const showStars = () => {
  for (const star of stars) {
    const on = watched.has(star.dataset.w);
    star.setAttribute('aria-pressed', String(on));
    star.closest('tr')?.classList.toggle('starred', on);
  }
  for (const button of filters) {
    const table = document.getElementById(button.dataset.for);
    if (!table) continue;
    const n = table.querySelectorAll('tbody tr.starred').length;
    const on = table.classList.contains('watching');
    button.setAttribute('aria-pressed', String(on));
    button.replaceChildren(`★ Watchlist${n ? ` ${n}` : ''}${on ? ' · show all' : ''}`);
    // Under the starred rows: how to star something when nothing here is, and how many starred ones of this
    // table's kind it doesn't have, such as a whale with no large moves in this window.
    const kind = table.querySelector('button.star')?.dataset.w.split(':')[0];
    const here = new Set([...table.querySelectorAll('button.star')].map((s) => s.dataset.w));
    const missing = kind ? [...watched].filter((k) => k.startsWith(`${kind}:`) && !here.has(k)).length : 0;
    const noun = { a: 'account', t: 'token', p: 'project', x: 'app', v: 'validator', l: 'pool', h: 'property' }[kind] ?? 'item';
    const text = !on ? null
      : !n && !missing ? 'Nothing starred in this table yet. Press ☆ beside a name to add it, then this button shows only your starred rows.'
      : !missing ? null
      : n ? `${missing} more starred ${noun}${missing === 1 ? " isn't" : "s aren't"} in this table.`
      : missing === 1 ? `Your starred ${noun} isn't in this table.`
      : `None of your ${missing} starred ${noun}s are in this table.`;
    let note = table.closest('.card').nextElementSibling;
    if (!note?.classList.contains('watch-empty')) note = null;
    if (text && !note) table.closest('.card').after((note = Object.assign(document.createElement('p'), { className: 'watch-empty muted' })));
    if (text) note.textContent = text;
    else note?.remove();
  }
};
for (const button of filters) {
  const table = document.getElementById(button.dataset.for);
  if (!table) continue;
  const key = `watching:${table.id}`;
  if (store.get(key) === 'on') table.classList.add('watching');
  button.addEventListener('click', () => {
    const on = table.classList.toggle('watching');
    store.set(key, on ? 'on' : null);
    showStars();
    fit();
  });
}
document.addEventListener('click', (event) => {
  const star = event.target.closest?.('button.star');
  if (!star) return;
  const k = star.dataset.w;
  if (watched.has(k)) watched.delete(k);
  else watched.add(k);
  store.set('watch', watched.size ? JSON.stringify([...watched]) : null);
  showStars();
}, { signal: sig });
showStars();

// The Watchlist page: everything starred anywhere, grouped by kind, with a button to take each off. Names come from the search index.
{
  const out = document.getElementById('watchlist-out');
  if (out) {
    const GROUPS = [['t', 'Tokens'], ['a', 'Accounts'], ['p', 'Projects'], ['x', 'Apps'], ['v', 'Validators'], ['m', 'Coins'], ['h', 'Properties'], ['l', 'Pools'], ['e', 'Ways to earn']];
    const save = () => store.set('watch', watched.size ? JSON.stringify([...watched]) : null);
    // Every name the list and its find box can use, read once.
    let loading = null;
    const load = () => (loading ??= (async () => {
      const idx = await loadIndex();
      const names = { t: new Map(), a: new Map(), p: new Map(), x: new Map(), v: new Map(), l: new Map(), e: new Map(), m: new Map(), h: new Map() };
      const J = (f) => fetch(`${root}data/${f}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const [earn, mk, props] = await Promise.all([J('earn.json'), J('markets.json'), J('properties.json')]);
      for (const r of earn?.pools ?? []) {
        const key = String(r.addr ?? r.poolId);
        const href = r.provider === 'Lofty' ? (r.asset ? `${root}token/${r.asset}/` : `${root}earn/`) : r.addr ? `${root}pool/${r.addr}/` : `${root}earn/`;
        names.l.set(key, { name: r.name, sub: r.provider, href });
      }
      for (const r of [...(earn?.stake ?? []), ...(earn?.lending ?? [])]) names.e.set(`${r.provider}|${r.name}`, { name: r.name, sub: `${r.kind === 'Stake' ? 'Stake' : 'Lend'} · ${r.provider}`, href: `${root}earn/` });
      for (const r of mk?.rows ?? []) names.m.set(r.id, { name: r.name, sub: r.symbol, href: `${root}markets/` });
      for (const r of props?.rows ?? []) names.h.set(r.id, { name: `${r.addr}, ${r.city}`, sub: r.state ?? '', href: r.asset ? `${root}token/${r.asset}/` : `${root}properties/` });
      if (idx) {
        for (const [id, name, unit] of idx.tokens) names.t.set(String(id), { name: name || unit || `ASA ${id}`, sub: `${name && unit ? `${unit} · ` : ''}${id}`, href: `${root}token/${id}/` });
        for (const [address, name] of idx.accounts) names.a.set(address, { name: name ?? shortAddress(address), sub: name ? shortAddress(address) : '', href: `${root}account/${address}/` });
        for (const [slug, name] of idx.projects) {
          const key = idx.projectKeys?.[slug] ?? slug;
          names.p.set(key, { name, sub: '', href: `${root}project/${slug}/` });
          // A project added by its page's name before the find box used the stars' key.
          if (key !== slug && watched.delete(`p:${slug}`)) { watched.add(`p:${key}`); save(); }
        }
        for (const [id, name, slug] of idx.apps) names.x.set(String(id), { name: name ?? `App ${id}`, sub: String(id), href: `${root}project/${slug}/` });
        for (const [id, name] of idx.validators ?? []) names.v.set(String(id), { name, sub: `Réti validator ${id}`, href: `${root}stake/reti/${id}/` });
      }
      return names;
    })());
    // Moving the list to another browser or device: a link that carries it after #add=, which is never sent to
    // any server. Opening one asks first, then adds to what's already there.
    const share = document.getElementById('watch-share');
    const shareLine = (...nodes) => {
      share.replaceChildren(...nodes);
    };
    const button = (text, press) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'watch-x', textContent: text });
      b.addEventListener('click', press);
      return b;
    };
    const say = (text) => Object.assign(document.createElement('span'), { className: 'muted', textContent: text });
    const copyButton = () => {
      if (!watched.size) return shareLine();
      shareLine(button('Copy watchlist link', async () => {
        const url = `${location.origin}${location.pathname}#add=${[...watched].map(encodeURIComponent).join(',')}`;
        try {
          await navigator.clipboard.writeText(url);
          shareLine(say('Copied. Open it on another device to add this list there. Anyone with the link can see the list.'));
        } catch {
          const field = Object.assign(document.createElement('input'), { className: 'search', readOnly: true, value: url });
          field.setAttribute('aria-label', 'Watchlist link');
          shareLine(say('Copy this link:'), field);
          field.select();
        }
      }));
    };
    // Only items this site can name (or a well-formed address or ID) are taken from a link.
    const fromLink = (text, names) => {
      const keys = new Set();
      for (const part of text.split(',').slice(0, 500)) {
        let key;
        try { key = decodeURIComponent(part); } catch { continue; }
        const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
        const ok = kind === 'a' ? ADDRESS.test(id) : ['t', 'x', 'v'].includes(kind) ? /^\d{1,20}$/.test(id) : Object.hasOwn(names, kind) && names[kind].has(id);
        if (ok) keys.add(key);
      }
      return [...keys];
    };
    const offer = async () => {
      const text = window.watchAdd ?? (location.hash.startsWith('#add=') ? location.hash.slice(5) : null);
      if (text === null) return copyButton();
      window.watchAdd = undefined;
      if (location.hash.startsWith('#add=')) history.replaceState(history.state, '', location.pathname + location.search);
      const found = fromLink(text, await load());
      const fresh = found.filter((k) => !watched.has(k));
      if (!fresh.length) return shareLine(say(found.length ? 'Everything in that link is already on your watchlist.' : "That link has nothing this page can add."));
      const n = `${fresh.length} item${fresh.length === 1 ? '' : 's'}`;
      shareLine(say(`Add ${n} from this link to your watchlist?`), button(`Add ${n}`, () => {
        for (const k of fresh) watched.add(k);
        save();
        copyButton();
        draw();
      }), button('No thanks', copyButton));
    };
    window.addEventListener('hashchange', () => { if (location.hash.startsWith('#add=')) offer(); }, { signal: sig });

    const draw = async () => {
      const names = await load();
      const info = (kind, id) => {
        if (kind === 'm' && !names.m.has(id)) return { name: id.charAt(0).toUpperCase() + id.slice(1), sub: '', href: `${root}markets/` };
        if (kind === 'h' && !names.h.has(id)) return { name: `Property ${id}`, sub: '', href: `${root}properties/` };
        return names[kind].get(id) ?? { name: kind === 'a' ? shortAddress(id) : id, sub: '', href: kind === 'a' ? `${root}lookup/?address=${id}` : kind === 'l' ? `${root}earn/` : root };
      };
      out.replaceChildren();
      let any = false;
      for (const [kind, title] of GROUPS) {
        const ids = [...watched].filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(2));
        if (!ids.length) continue;
        any = true;
        const h = document.createElement('h2');
        h.textContent = `${title} · ${ids.length}`;
        const ul = document.createElement('ul');
        ul.className = 'watch-list';
        for (const id of ids) {
          const m = info(kind, id);
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.href = m.href;
          a.textContent = m.name;
          const sub = document.createElement('span');
          sub.className = 'muted sub';
          sub.textContent = m.sub;
          const x = document.createElement('button');
          x.type = 'button';
          x.className = 'watch-x';
          x.textContent = 'Remove';
          x.setAttribute('aria-label', `Remove ${m.name} from the watchlist`);
          x.addEventListener('click', () => {
            watched.delete(`${kind}:${id}`);
            save();
            if (!watched.size) copyButton();
            draw();
          });
          li.append(a, sub, x);
          ul.append(li);
        }
        out.append(h, ul);
      }
      if (!any) {
        const p = document.createElement('p');
        p.className = 'lede';
        p.textContent = 'Find something above, or star a row in any table.';
        out.append(p);
      }
    };
    draw();
    offer();

    // The find box: anything that can be starred, added with one press.
    const add = document.getElementById('watch-add');
    const list = document.getElementById('watch-add-results');
    const KINDS = { t: 'Token', a: 'Account', p: 'Project', x: 'App', v: 'Validator', m: 'Coin', h: 'Property', l: 'Pool', e: 'Earn' };
    let active = 0;
    const buttons = () => [...list.querySelectorAll('button')];
    const highlight = (i) => {
      const all = buttons();
      active = all.length ? (i + all.length) % all.length : 0;
      all.forEach((b, k) => b.classList.toggle('active', k === active));
    };
    const show = async () => {
      const names = await load();
      const query = add.value.trim();
      const lower = query.toLowerCase();
      list.replaceChildren();
      list.hidden = !query;
      if (!query) return;
      const found = [];
      for (const [kind] of GROUPS) {
        for (const [id, m] of names[kind]) {
          const name = m.name.toLowerCase();
          const words = `${name} ${m.sub.toLowerCase()} ${kind === 'a' ? id.toLowerCase() : ''}`;
          if (!words.includes(lower)) continue;
          // An exact name or symbol first, then names starting with it; coins and tokens ahead of the rest.
          const exact = name === lower || m.sub.toLowerCase().split(' · ')[0] === lower;
          found.push([(exact ? 4 : name.startsWith(lower) ? 2 : 0) + (kind === 'm' ? 1 : kind === 't' ? 0.5 : 0), kind, id, m]);
        }
      }
      found.sort((a, b) => b[0] - a[0] || a[3].name.length - b[3].name.length);
      const address = query.toUpperCase();
      if (ADDRESS.test(address) && !names.a.has(address)) found.unshift([9, 'a', address, { name: shortAddress(address), sub: '' }]);
      for (const [, kind, id, m] of found.slice(0, 8)) {
        const key = `${kind}:${id}`;
        const b = document.createElement('button');
        b.type = 'button';
        for (const [cls, text] of [['kind', KINDS[kind]], ['name', m.name], ['sub', m.sub]]) {
          const span = document.createElement('span');
          span.className = cls;
          span.textContent = text;
          b.append(span);
        }
        const star = document.createElement('span');
        star.className = 'mark';
        b.append(star);
        const on = watched.has(key);
        star.textContent = on ? '★' : '☆';
        b.setAttribute('aria-pressed', String(on));
        // Picking adds it, then the box clears and the list closes. Something already starred stays starred (Remove is below).
        b.addEventListener('click', (event) => {
          watched.add(key);
          save();
          add.value = '';
          list.replaceChildren();
          list.hidden = true;
          copyButton();
          // A tap or click also lets go of the box, so a phone's keyboard closes; Enter keeps it for the next search.
          if (event.detail) add.blur();
          draw();
        });
        const li = document.createElement('li');
        li.append(b);
        list.append(li);
      }
      if (!found.length) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = 'Nothing by that name.';
        list.append(li);
      }
      highlight(0);
    };
    add.addEventListener('input', show);
    add.addEventListener('focus', show);
    add.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        buttons()[active]?.click();
      } else if (event.key === 'Escape') {
        list.hidden = true;
      }
    });
    const box = add.closest('.watch-add');
    document.addEventListener('click', (event) => {
      if (!box.contains(event.target)) list.hidden = true;
    }, { signal: sig });
    box.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !box.contains(event.relatedTarget)) list.hidden = true;
    });
  }
}

// Compare two tokens: the choice is in the address (?a=ID&b=ID); each token's numbers come from its own data file.
{
  const box = document.getElementById('tcompare');
  if (box) {
    const r = box.dataset.root;
    const el = (tag, props = {}, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    const pick = new URLSearchParams(location.search);
    const chosen = { a: /^\d+$/.test(pick.get('a') ?? '') ? pick.get('a') : '', b: /^\d+$/.test(pick.get('b') ?? '') ? pick.get('b') : '' };
    const J = (f) => fetch(`${r}data/${f}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    const cache = {};
    const n0 = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
    const money = (v) => (v == null ? '—' : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `$${Math.round(v / 1e3)}K` : v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
    const load = async (id) => {
      if (cache[id]) return cache[id];
      const [tok, port, ver, burn] = await Promise.all([J(`token/${id}.json`), cache.port ?? J('portfolio.json'), cache.ver ?? J('token-verification.json'), cache.burn ?? J('burn-tokens.json')]);
      cache.port = port;
      cache.ver = ver;
      cache.burn = burn;
      const bRow = burn?.rows?.find((x) => String(x[0]) === String(id)); // Bonfire's own count: held at the burn address plus inside burned liquidity tokens
      const row = port?.tokens?.[id];
      const algoUsd = port?.algoUsd;
      const i = tok?.info;
      const w = tok?.windows ?? {};
      return (cache[id] = tok && {
        id,
        name: tok.name || tok.unit || `ASA ${id}`,
        unit: tok.unit,
        price: row && algoUsd ? row[0] * algoUsd : null,
        depth: row && algoUsd ? row[1] * algoUsd : null,
        badge: ver?.tokens?.[id]?.v ?? null,
        t24: w['24h']?.transfers, t7: w['7d']?.transfers, t30: w['30d']?.transfers,
        w24: w['24h']?.wallets, w30: w['30d']?.wallets,
        rank: w['24h']?.rank,
        supply: i?.total > 0 && i.total / 10 ** (i.decimals ?? 0) < 1e12 ? i.total / 10 ** (i.decimals ?? 0) : null, // a total near the chain's maximum is a reserve, not a supply
        burned: bRow && bRow[10] > 0 ? bRow[4] / bRow[10] : i?.total > 0 && i.burned != null ? i.burned / i.total : null,
        burnedHeld: bRow?.[9]?.held ?? (i?.burned > 0 ? i.burned / 10 ** (i.decimals ?? 0) : 0), // what sits at the burn address
        burnedPools: bRow?.[9]?.pools ?? 0, // what is inside burned liquidity tokens
        burnedLps: bRow?.[9]?.count ?? 0,
      });
    };
    const ROWS = [
      ['Price', (t) => money(t.price), null],
      ['In its pools', (t) => money(t.depth), 'depth'],
      ['Haystack badge', (t) => (t.badge ? t.badge[0].toUpperCase() + t.badge.slice(1) : '—'), null],
      ['Transfers, 24 hours', (t) => n0(t.t24), 't24'],
      ['Transfers, 7 days', (t) => n0(t.t7), 't7'],
      ['Transfers, 30 days', (t) => n0(t.t30), 't30'],
      ['Active wallets, 24 hours', (t) => n0(t.w24), 'w24'],
      ['Active wallets, 30 days', (t) => n0(t.w30), 'w30'],
      ['Activity rank, 24 hours', (t) => (t.rank ? `#${t.rank}` : '—'), null],
      ['Supply', (t) => (t.supply == null ? '—' : t.supply >= 1e9 ? `${(t.supply / 1e9).toFixed(2)}B` : t.supply >= 1e6 ? `${(t.supply / 1e6).toFixed(2)}M` : n0(t.supply)), null],
      ['Burned', (t) => {
        if (t.burned == null) return '—';
        const amt = (v) => `${v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2 })}${t.unit ? ` ${t.unit}` : ''}`;
        const words = t.burnedHeld + t.burnedPools > 0 ? `${amt(t.burnedHeld)} held at the burn address${t.burnedPools > 0 ? `, ${amt(t.burnedPools)} inside ${t.burnedLps > 1 ? `${t.burnedLps} burned liquidity tokens` : 'a burned liquidity token'}` : ''}` : '';
        return [`${(t.burned * 100).toFixed(t.burned < 0.1 ? 2 : 1)}%`, words]; // a line under the figure, as on the token page
      }, 'burned'],
    ];
    const draw = async () => {
      const idx = await loadIndex();
      const names = new Map((idx?.tokens ?? []).map((row) => [String(row[0]), row[1] || row[2] || `ASA ${row[0]}`]));
      const url = new URLSearchParams();
      for (const k of ['a', 'b']) if (chosen[k]) url.set(k, chosen[k]);
      history.replaceState(null, '', `${location.pathname}${url.size ? `?${url}` : ''}`);
      box.replaceChildren();
      const slots = el('div', { className: 'tc-slots' });
      for (const k of ['a', 'b']) {
        const slot = el('div', { className: 'tc-slot' });
        const input = el('input', { className: 'search', type: 'search', placeholder: chosen[k] ? (names.get(chosen[k]) ?? `ASA ${chosen[k]}`) : `Token ${k === 'a' ? 'one' : 'two'}: name, unit or ID`, autocomplete: 'off', value: '' });
        input.setAttribute('aria-label', `Token ${k === 'a' ? 'one' : 'two'}`);
        const list = el('div', { className: 'tc-list' });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') list.querySelector('button')?.click(); });
        input.addEventListener('input', () => {
          const q = input.value.trim().toLowerCase();
          list.replaceChildren();
          if (q.length < 2) return;
          if (/^\d+$/.test(q)) {
            const b = el('button', { type: 'button', textContent: `ASA ${q}${names.get(q) ? ` · ${names.get(q)}` : ''}` });
            b.addEventListener('click', () => { chosen[k] = q; draw(); });
            list.append(b);
          }
          for (const row of (idx?.tokens ?? []).filter((x) => !/^\d+$/.test(q) && x[x.length - 1].includes(q)).slice(0, 8)) {
            const b = el('button', { type: 'button', textContent: `${row[1] || row[2] || 'ASA'} · ${row[0]}` });
            b.addEventListener('click', () => { chosen[k] = String(row[0]); draw(); });
            list.append(b);
          }
        });
        slot.append(input, list);
        slots.append(slot);
      }
      box.append(slots);
      if (!chosen.a && !chosen.b) return;
      const [A, B] = await Promise.all([chosen.a ? load(chosen.a) : null, chosen.b ? load(chosen.b) : null]);
      if (!A && !B) { box.append(el('p', { className: 'muted', textContent: "Those tokens don't have a page here yet." })); return; }
      const table = el('table');
      const head = el('tr', {}, el('th', { textContent: '' }), ...[A, B].map((t, k) => {
        const th = el('th', { scope: 'col' });
        if (t) th.append(el('a', { href: `${r}token/${t.id}/`, textContent: t.name }), el('span', { className: 'muted sub', textContent: t.unit ? `${t.unit} · ${t.id}` : String(t.id) }));
        else th.textContent = '—';
        return th;
      }));
      table.append(el('thead', {}, head));
      const body = el('tbody');
      for (const [label, fmt, lead] of ROWS) {
        const cell = (t) => { const v = t ? fmt(t) : '—'; return Array.isArray(v) ? v : [v, '']; };
        const [a, aSub] = cell(A);
        const [b, bSub] = cell(B);
        const more = lead && A && B && A[lead] != null && B[lead] != null && A[lead] !== B[lead] ? (A[lead] > B[lead] ? 0 : 1) : -1;
        body.append(el('tr', {}, el('th', { scope: 'row', textContent: label }), el('td', { className: more === 0 ? 'lead' : '' }, a, ...(aSub ? [el('span', { className: 'muted sub', textContent: aSub })] : [])), el('td', { className: more === 1 ? 'lead' : '' }, b, ...(bSub ? [el('span', { className: 'muted sub', textContent: bSub })] : []))));
      }
      table.append(body);
      box.append(el('div', { className: 'card' }, table));
      if (A && B) {
        // The link alone says nothing in a chat, so the shared text names both tokens in front of it.
        const share = el('button', { type: 'button', className: 'share pair', textContent: 'Share this comparison' });
        const title = `${A.name} vs ${B.name} · ALGO Tables`;
        share.addEventListener('click', async () => {
          const url = location.href;
          try {
            if (navigator.share) await navigator.share({ title, text: title, url });
            else { await navigator.clipboard.writeText(`${title}\n${url}`); share.textContent = 'Copied with both names'; setTimeout(() => { share.textContent = 'Share this comparison'; }, 2000); }
          } catch (e) {
            if (e?.name !== 'AbortError') { share.textContent = "Couldn't share"; setTimeout(() => { share.textContent = 'Share this comparison'; }, 2500); }
          }
        });
        box.append(share);
      }
      applyCurrency();
    };
    draw();
  }
}

// When a new version of the site goes live, say so, as Eden Pods does. Each page carries the commit it was
// built from, and data/version.json names the one served now. The data refreshes every 15 minutes without
// changing it, so only new code shows the notice. Checked 30 seconds after the page loads, every 5 minutes
// while the tab is visible, and whenever the tab comes back into view.
if (first) {
  const build = document.body.dataset.build;
  const base = document.body.dataset.root ?? '';
  let timer = null;
  let found = false;
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const show = () => {
    const close = make('button', { type: 'button', className: 'close', textContent: '×', onclick: () => toast.remove() });
    close.setAttribute('aria-label', 'Dismiss');
    const toast = make('div', { className: 'update-toast' },
      make('div', {},
        make('p', { className: 'title', textContent: 'Update available' }),
        make('p', { className: 'text', textContent: 'A new version of ALGO Tables is ready.' }),
        make('button', { type: 'button', className: 'refresh', textContent: 'Refresh now →', onclick: () => location.reload() })),
      close);
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  };
  const check = async () => {
    if (found || document.hidden) return;
    try {
      const res = await fetch(`/data/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const now = (await res.json()).build;
      if (now && now !== build) {
        found = true;
        clearInterval(timer);
        // With auto-update on, the next data refresh reloads the page and brings the new version with it; a popup
        // as well only raced that reload.
        if (store.get('autoupdate') === 'off') show();
      }
    } catch {
      // offline or mid-deploy: try again next time
    }
  };
  if (build) {
    setTimeout(check, 30_000);
    timer = setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) check();
    });
  }
}

// The data refreshes about every 15 minutes. A slim bar at the top counts down to the next refresh, and when
// new data lands the page reloads itself (the sort in the address and the watchlist survive), unless the
// person is typing, or switched Auto-update off, in which case it offers a button. The page says when its data
// was made (data-generated); data/version.json says when the newest was.
if (first) {
  const gen = () => Date.parse(document.body.dataset.generated ?? '');
  const base = document.body.dataset.root ?? '';
  const header = document.querySelector('header.top');
  if (gen() && header) {
    const EVERY = 15 * 60_000;
    const el = (tag, props = {}, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    let auto = store.get('autoupdate') !== 'off';
    let fresh = false;
    let changedMsg = '';
    const clock = el('span', { className: 'clock' });
    const status = el('span', { className: 'status' });
    const toggle = el('button', { type: 'button', className: 'auto', onclick: () => {
      auto = !auto;
      store.set('autoupdate', auto ? null : 'off');
      draw();
      if (auto && fresh) go();
    } });
    const reload = el('button', { type: 'button', className: 'refresh', textContent: 'Refresh now', hidden: true, onclick: () => location.reload() });
    const prog = el('div', { className: 'prog', hidden: true });
    const bar = el('div', { className: 'updatebar' }, el('div', { className: 'wrap' }, status, clock, reload, toggle), prog);
    bar.setAttribute('aria-label', 'Data refresh');
    header.before(bar);
    const two = (n) => String(n).padStart(2, '0');
    const ago = (ms) => {
      const m = Math.floor(ms / 60_000);
      return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
    };
    const draw = () => {
      const left = gen() + EVERY - Date.now();
      status.textContent = `Updated ${ago(Date.now() - gen())}.${changedMsg}`;
      clock.textContent = fresh ? ' New data is ready.' : left > 0 ? (left <= 60_000 ? ' Next update within a minute.' : ` Next update in about ${Math.ceil(left / 60_000)} min.`) : ` Updating, ${Math.max(0, Math.floor(-left / 60_000))} min so far. It usually takes 10 to 20.`;
      prog.hidden = fresh || left > 0;
      toggle.replaceChildren(el('span', { className: 'long', textContent: 'Auto-update: ' }), auto ? 'on' : 'off');
      toggle.setAttribute('aria-pressed', String(auto));
      reload.hidden = !fresh || auto;
    };
    // Reload now, or a moment later if the person is typing in a box.
    // Swap the new page's content in without a reload: the scroll position, filter boxes and open sections are put
    // back, and the page's scripts run again on the new content. Anything unexpected falls back to a reload.
    const swap = async () => {
      try {
        const res = await fetch(location.pathname + location.search, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const main = doc.querySelector('main');
        if (!main || !doc.body.dataset.generated || Date.parse(doc.body.dataset.generated) <= gen()) throw new Error('no newer page');
        const y = scrollY;
        const filters = [...document.querySelectorAll('main input[data-filter]')].map((i) => i.value);
        const opened = [...document.querySelectorAll('main details')].map((d) => d.open);
        // the windows picked stay picked
        const picked = [...document.querySelectorAll('main .range-tabs button[aria-pressed="true"]')].map((b) => `main .range-tabs button[data-group="${b.dataset.group}"][data-r="${b.dataset.r}"]`);
        const before = snapNumbers(document.querySelector('main'));
        document.querySelector('main').replaceWith(document.adoptNode(main));
        const foot = doc.querySelector('footer');
        if (foot) document.querySelector('footer')?.replaceWith(document.adoptNode(foot));
        document.title = doc.title;
        for (const k of ['generated', 'build']) if (doc.body.dataset[k]) document.body.dataset[k] = doc.body.dataset[k];
        [...document.querySelectorAll('main details')].forEach((d, i) => { if (opened[i]) d.open = true; });
        run(false, true);
        [...document.querySelectorAll('main input[data-filter]')].forEach((input, i) => {
          if (filters[i]) {
            input.value = filters[i];
            input.dispatchEvent(new Event('input'));
          }
        });
        for (const q of picked) document.querySelector(q)?.click();
        if (scrollY !== y) scrollTo(0, y);
        applyCurrency();
        const changed = flashChanges(before, document.querySelector('main'));
        if (changed) { changedMsg = ` ${changed.toLocaleString('en-US')} ${changed === 1 ? 'number' : 'numbers'} changed.${fellInWindow ? ' Counts can fall as older activity leaves the window.' : ''}`; setTimeout(() => { changedMsg = ''; draw(); }, 30_000); }
        fresh = false;
        draw();
      } catch {
        location.reload();
      }
    };
    const go = () => {
      if (!auto) return;
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.value) return setTimeout(go, 5_000);
      swap();
    };
    let polling = false;
    const poll = async () => {
      if (fresh || polling || document.hidden) return;
      polling = true;
      try {
        const res = await fetch(`/data/version.json?t=${Date.now()}`, { cache: 'no-store' });
        const latest = res.ok ? Date.parse((await res.json()).generatedAt ?? '') : 0;
        if (latest > gen()) {
          fresh = true;
          draw();
          go();
        }
      } catch {
        // offline or mid-deploy: the next poll tries again
      }
      polling = false;
    };
    draw();
    setInterval(draw, 1000);
    // From a minute before the expected refresh, look every 20 seconds until it lands.
    setInterval(() => {
      if (gen() + EVERY - Date.now() < 60_000) poll();
    }, 20_000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && gen() + EVERY - Date.now() < 60_000) poll();
    });
  }
}

// A link with ?sort=table.column.desc opens that table sorted, with its heading and find box at the top of the screen.
{
  const [id, key, dir] = (new URLSearchParams(location.search).get('sort') ?? '').split('.');
  const table = id ? document.getElementById(id) : null;
  const th = table?.matches('table.sortable') ? [...table.tHead.rows[0].cells].find((h) => h.dataset.key === key) : null;
  if (th) {
    sortTable(table, th, dir === 'asc' ? 'ascending' : 'descending');
    carrySort();
    let top = table.closest('.card') ?? table;
    while (top.previousElementSibling?.matches('h2, h3, label, input, button')) top = top.previousElementSibling;
    if (!soft) scrollToTop(top);
  }
}

// Markets: prices and changes in the two big tables follow CoinGecko's live prices about once a minute. Each coin's
// price at the start of every window is worked out from the page's own data (price and change), so a new price
// gives a new change without any history. The standings table above them stays with the 15-minute refresh.
{
  const usdTable = document.getElementById('markets-usd');
  if (usdTable) {
    const btcTable = document.getElementById('markets-btc');
    const note = document.getElementById('markets-live');
    const dollars = (v) => (v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
    const signed = (v, digits = 1) => `${v > 0 ? '▲ ' : v < 0 ? '▼ ' : ''}${Math.abs(v * 100).toFixed(digits)}%`;
    const put = (cell, value, text) => {
      cell.textContent = text;
      cell.dataset.v = String(value);
      cell.classList.toggle('up', value > 0);
      cell.classList.toggle('down', value < 0);
    };
    const inBtc = (v) => (v >= 1 ? v.toFixed(4) : v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))))));
    // The price itself stays in the normal text color; when it moves it flashes green or red and fades back.
    const putPrice = (cell, value, text, algo = false) => {
      cell.textContent = text;
      cell.dataset.v = String(value);
      (algo ? flashAlgo : flashPrice)(cell, value);
    };
    let ref = null;
    let rows = [];
    const load = async () => {
      try {
        const res = await fetch(`${root}data/markets.json`);
        rows = res.ok ? (await res.json()).rows ?? [] : [];
      } catch {
        rows = [];
      }
      ref = {};
      for (const r of rows) {
        ref[r.id] = {};
        for (const [w, c] of Object.entries(r.usd ?? {})) if (c != null && r.price > 0) ref[r.id][w] = r.price / (1 + c);
      }
    };
    const columns = (table) => Object.fromEntries([...table.tHead.rows[0].cells].map((h, i) => [h.dataset.key, i]));
    // Two sources: CoinGecko once a minute for every coin, and Binance's public market-data endpoint every 15 seconds for
    // the coins it lists against USDT (about a dollar). A Binance price is only used if it is within 3% of the latest
    // CoinGecko one, in case two coins share a symbol.
    const BINANCE = 'https://data-api.binance.vision/api/v3/ticker/price';
    const gecko = {};
    const fast = {};
    let pairs = null; // id -> Binance symbol
    let stamp = '';
    const priceOf = (id) => {
      // ALGO is the header's price, so the two always agree.
      if (id === 'algorand' && Number(document.documentElement.dataset.algo) > 0) return Number(document.documentElement.dataset.algo);
      const a = gecko[id];
      const f = fast[id];
      const base = a ?? rows.find((r) => r.id === id)?.price;
      return f > 0 && base > 0 && Math.abs(f / base - 1) < (a ? 0.03 : 0.3) ? f : a;
    };
    const apply = () => {
      if (!ref) return;
      lastApply = Date.now();
      const open = Number(document.documentElement.dataset.algoOpen);
      if (open > 0) (ref.algorand ??= {})['24h'] = open; // the header's own 24-hour reference
      const btc = priceOf('bitcoin');
      for (const [table, vsBtc] of [[usdTable, false], [btcTable, true]]) {
        if (!table) continue;
        const col = columns(table);
        for (const tr of table.tBodies[0].rows) {
          const id = tr.dataset.k;
          const now = priceOf(id);
          if (!(now > 0) || !ref[id]) continue;
          if (!vsBtc && col.price != null) putPrice(tr.cells[col.price], now, dollars(now), id === 'algorand');
          if (vsBtc && col.priceBtc != null && btc > 0) putPrice(tr.cells[col.priceBtc], now / btc, inBtc(now / btc));
          for (const [w, base] of Object.entries(ref[id])) {
            if (col[w] == null) continue;
            let change = now / base - 1;
            if (vsBtc) {
              const baseBtc = ref.bitcoin?.[w];
              if (!(btc > 0 && baseBtc > 0)) continue;
              change = now / base / (btc / baseBtc) - 1;
            }
            put(tr.cells[col[w]], change, signed(change, 2));
          }
        }
      }
      // A table sorted by a live column keeps its order as the numbers move.
      for (const table of [usdTable, btcTable]) {
        const th = table && [...table.tHead.rows[0].cells].find((h) => /^(ascending|descending)$/.test(h.getAttribute('aria-sort') ?? ''));
        if (th && th.dataset.key !== 'rank' && th.dataset.key !== 'name') sortTable(table, th, th.getAttribute('aria-sort'));
      }
      if (note) note.textContent = `Live prices · last reading ${stamp}`;
    };
    const pullGecko = async () => {
      if (document.hidden || !rows.length) return;
      try {
        // One call gives the current price and the exact rolling 1-hour and 24-hour changes; from those the price an
        // hour and a day ago is worked out fresh each minute, so the live figures between readings stay true.
        const res = await fetch(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${rows.map((r) => r.id).join(',')}&per_page=250&price_change_percentage=1h,24h`);
        if (!res.ok) return;
        for (const c of await res.json()) {
          if (!(c.current_price > 0)) continue;
          gecko[c.id] = c.current_price;
          ref[c.id] ??= {};
          for (const [w, k] of [['1h', 'price_change_percentage_1h_in_currency'], ['24h', 'price_change_percentage_24h_in_currency']]) if (typeof c[k] === 'number') ref[c.id][w] = c.current_price / (1 + c[k] / 100);
        }
        stamp = new Date().toLocaleTimeString();
        if (Date.now() - lastApply >= 2 * CYCLE) apply(); // fallback: the header's price beat normally drives this
      } catch {
        // offline or rate limited: the next minute tries again
      }
    };
    // Binance's price stream for the same coins: a new price about once a second, so rows keep flashing between the polls.
    let stream = null;
    let streamWait = 1000;
    let lastApply = 0;
    const openStream = () => {
      if (stream || sig.aborted || !pairs) return;
      const bySym = Object.fromEntries(Object.entries(pairs).map(([id, s]) => [s, id]));
      let ws;
      try { ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${Object.values(pairs).map((s) => `${s.toLowerCase()}@miniTicker`).join('/')}`); } catch { return; }
      stream = ws;
      ws.onopen = () => { streamWait = 1000; };
      ws.onmessage = (e) => {
        try {
          const d = JSON.parse(e.data).data;
          const price = Number(d?.c);
          const id = bySym[d?.s];
          if (!id || !(price > 0)) return;
          fast[id] = price;
          if (Date.now() - lastApply >= 2 * CYCLE) apply(); // fallback: the header's price beat normally drives this
        } catch { /* ignore a bad frame */ }
      };
      ws.onclose = () => {
        stream = null;
        if (!sig.aborted) setTimeout(openStream, streamWait);
        streamWait = Math.min(streamWait * 2, 60_000);
      };
      ws.onerror = () => ws.close();
      sig.addEventListener('abort', () => ws.close());
    };
    const pullBinance = async () => {
      if (document.hidden || !rows.length) return;
      try {
        if (!pairs) {
          // Once: which of our coins Binance lists, from its whole price list.
          const res = await fetch(BINANCE);
          if (!res.ok) return;
          const have = new Set((await res.json()).map((x) => x.symbol));
          pairs = {};
          for (const r of rows) if (have.has(`${r.symbol}USDT`)) pairs[r.id] = `${r.symbol}USDT`;
        }
        const ids = Object.keys(pairs);
        if (!ids.length) return;
        openStream();
        const res = await fetch(`${BINANCE}?symbols=${encodeURIComponent(JSON.stringify(ids.map((id) => pairs[id])))}`);
        if (!res.ok) return;
        const bySymbol = Object.fromEntries((await res.json()).map((x) => [x.symbol, Number(x.price)]));
        for (const id of ids) if (bySymbol[pairs[id]] > 0) fast[id] = bySymbol[pairs[id]];
        stamp = new Date().toLocaleTimeString();
        if (Date.now() - lastApply >= 2 * CYCLE) apply(); // fallback: the header's price beat normally drives this
      } catch {
        // blocked or offline: CoinGecko keeps the numbers moving
      }
    };
    load().then(async () => {
      await pullGecko();
      pullBinance();
    });
    const timers = [setInterval(pullGecko, 60_000), setInterval(pullBinance, 15_000)];
    // The header's price beat redraws the table in the same moment, so the header and table prices flash together.
    document.addEventListener('algo-price', () => apply(), { signal: sig });
    sig.addEventListener('abort', () => timers.forEach(clearInterval));
  }
}

// Range buttons above the Technicals charts: show one pre-drawn range at a time.
{
  for (const btn of document.querySelectorAll('.range-tabs button')) {
    btn.addEventListener('click', () => {
      const group = btn.dataset.group;
      for (const b of document.querySelectorAll(`.range-tabs button[data-group="${group}"]`)) b.setAttribute('aria-pressed', String(b === btn));
      for (const f of document.querySelectorAll(`.range[data-group="${group}"]`)) f.hidden = f.dataset.r !== btn.dataset.r;
    });
  }
}

// Technicals: ALGO's range table follows the header price, recomputing from the page's own highs and lows.
{
  const winTable = document.getElementById('tech-windows');
  if (winTable) {
    let algo = null;
    const money = (v) => (v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
    const arrow = (v) => `${v > 0 ? '▲ ' : v < 0 ? '▼ ' : ''}${Math.abs(v * 100).toFixed(1)}%`;
    const tone = (cell, v) => { cell.classList.toggle('up', v > 0); cell.classList.toggle('down', v < 0); };
    const paint = (price) => {
      if (!algo || !(price > 0)) return;
      for (const tr of winTable.tBodies[0].rows) {
        const hl = algo.win[tr.dataset.k];
        if (!hl) continue;
        const hi = Math.max(hl[0], price);
        const lo = Math.min(hl[1], price);
        const c = tr.cells;
        c[1].textContent = money(lo);
        c[2].textContent = money(hi);
        c[3].textContent = arrow(price / hi - 1);
        c[4].textContent = arrow(price / lo - 1);
        tone(c[3], price / hi - 1);
        tone(c[4], price / lo - 1);
        c[5].textContent = hi > lo ? `${Math.round(((price - lo) / (hi - lo)) * 100)}%` : '—';
      }
    };
    fetch(`${root}data/technicals.json`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      algo = j?.rows?.find((x) => x.id === 'algorand') ?? null;
      paint(Number(document.documentElement.dataset.algo));
    }).catch(() => {});
    document.addEventListener('algo-price', (e) => paint(e.detail), { signal: sig });
  }
  // The all-coins table follows Binance's price stream for the coins it lists; the rest (and RSI) stay as the collector left them.
  const coinTable = document.getElementById('tech-coins');
  if (coinTable) {
    const money = (v) => (v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v)))))}`);
    const arrow = (v) => `${v > 0 ? '▲ ' : v < 0 ? '▼ ' : ''}${Math.abs(v * 100).toFixed(1)}%`;
    const tone = (cell, v) => { cell.classList.toggle('up', v > 0); cell.classList.toggle('down', v < 0); };
    const idx = Object.fromEntries([...coinTable.tHead.rows[0].cells].map((h, i) => [h.dataset.key, i]));
    const by = {};
    const live = {};
    const paintCoin = (id) => {
      const r = by[id];
      // ALGO is the header's price, so the two always agree.
      const price = id === 'algorand' && Number(document.documentElement.dataset.algo) > 0 ? Number(document.documentElement.dataset.algo) : live[id];
      const tr = coinTable.tBodies[0].querySelector(`tr[data-k="${id}"]`);
      if (!r || !tr || !(price > 0)) return;
      const c = tr.cells;
      const d = r.ind?.d;
      const cell = idx.price != null ? c[idx.price] : null;
      if (cell) {
        cell.textContent = money(price);
        cell.dataset.v = String(price);
        (id === 'algorand' ? flashAlgo : flashPrice)(cell, price);
      }
      const set = (key, v, text) => { if (idx[key] != null) { c[idx[key]].textContent = text; if (text !== '—') tone(c[idx[key]], v); } };
      if (d?.sma?.[50] > 0) set('vs50', price / d.sma[50] - 1, arrow(price / d.sma[50] - 1));
      if (d?.sma?.[200] > 0) set('vs200', price / d.sma[200] - 1, arrow(price / d.sma[200] - 1));
      const y = r.win?.['1y'];
      if (y) {
        const hi = Math.max(y[0], price);
        const lo = Math.min(y[1], price);
        set('from1y', price / hi - 1, arrow(price / hi - 1));
        if (idx.pos1y != null) c[idx.pos1y].textContent = hi > lo ? `${Math.round(((price - lo) / (hi - lo)) * 100)}%` : '—';
      }
      const all = r.win?.All;
      if (all) set('fromAll', price / Math.max(all[0], price) - 1, arrow(price / Math.max(all[0], price) - 1));
    };
    let lastPaint = 0;
    const beat = () => {
      lastPaint = Date.now();
      for (const k of Object.keys(live)) paintCoin(k);
      resort();
    };
    // The header's price beat repaints the table in the same moment, so the header and table prices flash together.
    document.addEventListener('algo-price', beat, { signal: sig });
    const resort = () => {
      const th = [...coinTable.tHead.rows[0].cells].find((h) => /^(ascending|descending)$/.test(h.getAttribute('aria-sort') ?? ''));
      if (th && th.dataset.key !== 'rank' && th.dataset.key !== 'name') sortTable(coinTable, th, th.getAttribute('aria-sort'));
    };
    fetch(`${root}data/technicals.json`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j || sig.aborted) return;
      const bySym = {};
      for (const r of j.rows) {
        by[r.id] = r;
        if (r.source === 'Binance') bySym[`${r.symbol}USDT`] = r.id;
      }
      // ALGO takes the header's price straight away, so the row never shows the collector's older price while waiting for a beat.
      paintCoin('algorand');
      const syms = Object.keys(bySym);
      if (!syms.length) return;
      let wait = 1000;
      const open = () => {
        if (sig.aborted) return;
        let ws;
        try { ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${syms.map((s) => `${s.toLowerCase()}@miniTicker`).join('/')}`); } catch { return; }
        ws.onopen = () => { wait = 1000; };
        ws.onmessage = (e) => {
          try {
            const d = JSON.parse(e.data).data;
            const id = bySym[d?.s];
            const price = Number(d?.c);
            if (!id || !(price > 0) || (by[id].price > 0 && Math.abs(price / by[id].price - 1) > 0.5)) return;
            const firstSeen = !(id in live);
            live[id] = price;
            if (firstSeen) paintCoin(id); // a coin's first live price replaces the collector's at once
            if (Date.now() - lastPaint >= 2 * CYCLE) beat(); // fallback: the header's price beat normally drives this
          } catch { /* ignore a bad frame */ }
        };
        ws.onclose = () => { if (!sig.aborted) setTimeout(open, wait); wait = Math.min(wait * 2, 60_000); };
        ws.onerror = () => ws.close();
        sig.addEventListener('abort', () => ws.close());
      };
      open();
    }).catch(() => {});
  }
}

// The Bonfire page: the same table as the burn address's own page.
{
  const holder = document.getElementById('bonfire-table');
  if (holder) {
    const el = (tag, props = {}, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    const status = el('p', { className: 'muted' });
    const box = el('div');
    holder.replaceChildren(status, box);
    mountBurnTable(el, box, status);
  }
}

// The section switchers (time windows, ALGO and USDC, Pools and Liquidations) and the menu load in place; anything unusual
// (a modified click, another site, a failed load) behaves as an ordinary link.
if (first) {
  document.addEventListener('click', (event) => {
    const a = event.target.closest?.('nav.windows a, nav.subnav a, header.top nav a, header.top a.brand, a.xcard, a.big, .finale a.btn, .cta a.btn');
    if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || a.origin !== location.origin || a.target) return;
    event.preventDefault();
    softLoad(a.href, true, !a.closest('nav.windows, nav.subnav')).catch(() => { location.href = a.href; });
  });
  // Start fetching a page as soon as a pointer or finger is on its link, so the click often finds it ready.
  const warm = (event) => {
    const a = event.target.closest?.('header.top nav a, header.top a.brand, a.xcard, a.big, nav.windows a, nav.subnav a');
    if (a && a.origin === location.origin && !a.target && a.pathname + a.search !== location.pathname + location.search) fetchPage(a.href).catch(() => {});
  };
  document.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') warm(e); }, { passive: true });
  document.addEventListener('pointerdown', warm, { passive: true });
  document.addEventListener('focusin', warm);
  // On a good connection, quietly fetch the menu's pages once the page has settled.
  const net = navigator.connection;
  if (!net?.saveData && (!net?.effectiveType || net.effectiveType === '4g')) {
    setTimeout(() => {
      const links = [...document.querySelectorAll('header.top nav a')].filter((a) => a.pathname !== location.pathname);
      links.forEach((a, i) => setTimeout(() => fetchPage(a.href).catch(() => {}), i * 600));
    }, 3000);
  }
  addEventListener('popstate', () => {
    if (location.pathname + location.search === loadedPath) return;
    softLoad(location.href, false, true).catch(() => location.reload());
  });
}

// ALGO's price beside the brand on every page and in the tab's title, like a trading screen: refreshed every 15 seconds
// from Binance's public ticker (price and rolling 24-hour change in one call), with CoinGecko as the fallback.
if (first) {
  const bar = document.querySelector('.top .bar');
  if (bar) {
    const box = document.createElement('a');
    box.className = 'ticker';
    box.title = 'ALGO page';
    box.href = `${document.body.dataset.root ?? ''}token/0/`;
    box.hidden = true;
    const priceEl = document.createElement('span');
    priceEl.className = 'tk-price';
    const changeEl = document.createElement('span');
    changeEl.className = 'tk-change';
    box.append(document.createTextNode('ALGO '), priceEl, document.createTextNode(' '), changeEl);
    bar.querySelector('.theme-toggle') ? bar.insertBefore(box, bar.querySelector('.theme-toggle')) : bar.append(box);
    const digits = (v) => Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))));
    let last = 0;
    let prefix = '';
    const paintTitle = () => {
      const t = document.title;
      const base = prefix && t.startsWith(prefix) ? t.slice(prefix.length) : t;
      document.title = (prefix = titlePrefix = box.hidden ? '' : `ALGO ${priceEl.textContent} ${changeEl.textContent} · `) + base;
    };
    let shownAt = 0;
    const show = (price, pct, open) => {
      if (!(price > 0) || !Number.isFinite(pct)) return;
      if (Date.now() - shownAt < CYCLE) return; // redrawn once per cycle
      shownAt = Date.now();
      priceEl.textContent = `$${price.toFixed(digits(price))}`;
      changeEl.textContent = `${pct > 0 ? '▲ +' : pct < 0 ? '▼ −' : ''}${Math.abs(pct).toFixed(2)}%`;
      changeEl.className = `tk-change ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}`;
      box.hidden = false;
      const dir = flashPrice(priceEl, price);
      algoFlash.at = Date.now();
      algoFlash.price = price;
      algoFlash.dir = dir;
      last = price;
      document.documentElement.dataset.algo = String(price);
      document.documentElement.dataset.algoOpen = String(open > 0 ? open : price / (1 + pct / 100));
      document.dispatchEvent(new CustomEvent('algo-price', { detail: price }));
      if (curMode() === 'algo') applyCurrency();
      paintTitle();
    };
    // Keeps running in a background tab too, so the title (which shows in the tab strip) stays current. The browser may slow a hidden tab's timers to about once a minute.
    let streamAt = 0; // when Binance's stream last sent a price
    let geckoAt = 0; // CoinGecko's free API is only asked about once a minute
    const pull = async () => {
      if (Date.now() - streamAt < 30_000) return; // the stream is current; no need to ask as well
      try {
        const res = await fetch('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=ALGOUSDT&type=MINI');
        if (res.ok) {
          const t = await res.json();
          const price = Number(t.lastPrice);
          const open = Number(t.openPrice);
          if (price > 0 && open > 0) return show(price, (price / open - 1) * 100, open);
        }
        throw new Error('binance');
      } catch {
        try {
          if (Date.now() - geckoAt < 60_000) return;
          geckoAt = Date.now();
          const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=algorand&vs_currencies=usd&include_24hr_change=true');
          if (!res.ok) return;
          const t = (await res.json()).algorand;
          show(t.usd, t.usd_24h_change);
        } catch {
          // offline: the last reading stays
        }
      }
    };
    pull();
    setInterval(pull, 15_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
    // Binance's public stream pushes ALGO's price about once a second, and a browser doesn't slow a page's open
    // connection the way it slows a hidden tab's timers, so the title keeps moving in a background tab. The 15 second
    // poll above stays as the fallback while the stream is down.
    {
      let wait = 1000;
      const open = () => {
        let ws;
        try { ws = new WebSocket('wss://data-stream.binance.vision/ws/algousdt@miniTicker'); } catch { return; }
        ws.onopen = () => { wait = 1000; };
        ws.onmessage = (e) => {
          try {
            const t = JSON.parse(e.data);
            const price = Number(t.c);
            const o = Number(t.o);
            if (price > 0 && o > 0) { streamAt = Date.now(); show(price, (price / o - 1) * 100, o); }
          } catch { /* ignore a bad frame */ }
        };
        ws.onclose = () => { setTimeout(open, wait); wait = Math.min(wait * 2, 60_000); };
        ws.onerror = () => ws.close();
      };
      open();
      // Holding a Web Lock asks the browser not to freeze this page while it's in the background.
      try { navigator.locks?.request('algotables-ticker', () => new Promise(() => {})); } catch { /* not supported */ }
    }
    // A page swap changes the title; put the reading back in front of it.
    new MutationObserver(() => { if (prefix && !document.title.startsWith(prefix)) paintTitle(); }).observe(document.querySelector('title'), { childList: true, characterData: true, subtree: true });
  }
}

// Leaving the site: links to other sites ask first, with a reminder about phishing, and the question can be switched off.
if (first) {
  const KEY = 'leave-warning-off';
  let open = null;
  const close = () => { open?.remove(); open = null; };
  const ask = (a, newTab) => {
    close();
    const url = a.href;
    const go = () => { if (newTab) window.open(url, '_blank', 'noopener'); else location.href = url; };
    const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const skip = make('input', { type: 'checkbox', id: 'leave-skip' });
    const ok = make('button', { type: 'button', className: 'leave-go', textContent: 'I understand, continue' });
    const x = make('button', { type: 'button', className: 'close', textContent: '×', ariaLabel: 'Close' });
    const card = make('div', { className: 'leave-card', role: 'dialog', ariaModal: 'true', ariaLabel: 'Leaving ALGO Tables' },
      x,
      make('p', { className: 'leave-badge', textContent: '⚠ Stay safe' }),
      make('p', { className: 'leave-h', textContent: 'You are leaving ALGO Tables' }),
      make('p', { className: 'leave-t', textContent: "Anyone can copy a site's look. Never type your seed phrase, and never share your Discord or Telegram login to prove you are not a bot." }),
      make('p', { className: 'leave-h', textContent: 'Protect your wallet' }),
      make('p', { className: 'leave-t', textContent: "Only connect your wallet or approve a transaction when you are completely sure of where it is coming from. If something feels off, stop." }),
      make('div', { className: 'leave-url' }, make('span', { className: 'muted', textContent: 'Destination' }), make('code', { textContent: url })),
      ok,
      make('label', { className: 'leave-skip' }, skip, " Don't show this warning again"));
    const veil = make('div', { className: 'leave-veil' }, card);
    veil.addEventListener('click', (e) => { if (e.target === veil) close(); });
    x.addEventListener('click', close);
    ok.addEventListener('click', () => { if (skip.checked) store.set(KEY, '1'); close(); go(); });
    document.body.append(veil);
    open = veil;
    ok.focus();
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || !/^https?:$/.test(a.protocol) || a.origin === location.origin || store.get(KEY)) return;
    e.preventDefault();
    ask(a, a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey);
  }, true);
}
}
run(true);
keepMenuPlace();

// A back-to-top button, once the page has been scrolled a couple of screens. It lives outside the page content, so it
// survives moving between pages.
{
  const up = document.createElement('button');
  up.type = 'button';
  up.className = 'to-top';
  up.setAttribute('aria-label', 'Back to top');
  up.textContent = '↑';
  up.addEventListener('click', () => scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  document.body.append(up);
  let queued = false;
  const update = () => {
    queued = false;
    up.classList.toggle('show', scrollY > Math.max(700, innerHeight * 1.2));
  };
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  update();
}

// The header's More menu: opens under its button, closes on a click elsewhere, Escape, or a resize.
{
  const menu = () => document.querySelector('.top details.more');
  const place = (d) => {
    const panel = d.querySelector('.more-panel');
    const head = d.closest('.top');
    if (!panel || !head) return;
    const button = d.querySelector('summary').getBoundingClientRect();
    const bar = head.getBoundingClientRect(); // the header's blur makes it the box the panel is placed in
    const left = Math.max(8, Math.min(button.left, window.innerWidth - panel.offsetWidth - 8));
    panel.style.top = `${button.bottom - bar.top + 8}px`;
    panel.style.left = `${left - bar.left}px`;
  };
  document.addEventListener('click', (e) => {
    const d = menu();
    if (!d) return;
    const ga = (name, params) => { if (typeof gtag === 'function') gtag('event', name, params); };
    const link = e.target.closest('.more-panel a');
    if (link) ga('more_menu_link', { link_text: link.textContent.trim().slice(0, 40) });
    if (e.target.closest('summary') && e.target.closest('details.more')) requestAnimationFrame(() => { if (d.open) { place(d); ga('more_menu_open'); } });
    else if (d.open) d.open = false;
  });
  document.addEventListener('keydown', (e) => {
    const d = menu();
    if (e.key === 'Escape' && d?.open) { d.open = false; d.querySelector('summary').focus(); }
  });
  window.addEventListener('resize', () => { const d = menu(); if (d?.open) d.open = false; });
}

// Header links: each arrow shows whenever there is more to scroll that way, whether the row was moved by an arrow or by hand.
(() => {
  const rail = document.querySelector('.promo-rail');
  if (!rail) return;
  const row = rail.querySelector('.promos');
  const prev = rail.querySelector('.promo-arrow.prev');
  const next = rail.querySelector('.promo-arrow.next');
  const sync = () => {
    const more = row.scrollLeft + row.clientWidth < row.scrollWidth - 4;
    next.hidden = !more;
    prev.hidden = !(row.scrollLeft > 4);
  };
  next.addEventListener('click', () => { row.scrollBy({ left: Math.max(120, row.clientWidth * 0.8), behavior: 'smooth' }); setTimeout(sync, 450); });
  prev.addEventListener('click', () => { row.scrollBy({ left: -Math.max(120, row.clientWidth * 0.8), behavior: 'smooth' }); setTimeout(sync, 450); });
  row.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync);
  sync();
})();

// The site header sticks to the top, so a table's header row sticks just beneath it (its height changes with the window width).
// Moving between pages puts in a new header, so it is looked up each time and watched again (swapPage calls this).
var watchHead = (() => {
  const set = () => {
    const head = document.querySelector('header.top');
    if (head) document.documentElement.style.setProperty('--head-h', getComputedStyle(head).position === 'sticky' ? `${Math.round(head.getBoundingClientRect().height) - 1}px` : '0px'); // phones: the header scrolls away, so headings stick at the very top
  };
  const observer = 'ResizeObserver' in window ? new ResizeObserver(set) : null;
  addEventListener('resize', set);
  const watch = () => {
    observer?.disconnect();
    const head = document.querySelector('header.top');
    if (head) observer?.observe(head);
    set();
  };
  watch();
  return watch;
})();

// On a phone, CSS can't pin the headings of a table that also scrolls sideways, so they are moved down as the page passes it.
(() => {
  if (window.headPinReady) return;
  window.headPinReady = true;
  const phone = matchMedia('(max-width: 760px)');
  const pin = () => {
    for (const card of document.querySelectorAll('.card:not(.scroll)')) {
      const table = card.querySelector('table');
      const head = table?.tHead;
      if (!head) continue;
      let by = 0;
      if (phone.matches && !card.classList.contains('fits')) {
        const top = table.getBoundingClientRect().top;
        by = Math.round(Math.max(0, Math.min(-top, table.offsetHeight - head.offsetHeight * 2)));
      }
      if (by === Number(head.dataset.by ?? 0)) continue;
      head.dataset.by = by;
      for (const th of head.querySelectorAll('th')) th.style.transform = by ? `translateY(${by}px)` : '';
    }
  };
  addEventListener('scroll', pin, { passive: true });
  addEventListener('resize', pin);
})();

let applyNewLegends = () => {};
// Legends of switches: a hidden name leaves the columns and their numbers in every window, and the others keep their size.
(() => {
  const off = new Set();
  const apply = (legend) => {
    const buttons = [...legend.querySelectorAll('button')];
    for (const b of buttons) b.setAttribute('aria-pressed', String(!off.has(b.dataset.name)));
    const hidden = new Set(buttons.filter((b) => off.has(b.dataset.name)).map((b) => b.dataset.s));
    const svg = legend.parentElement.querySelector('svg');
    const top = Number(svg.dataset.top);
    const plot = Number(svg.dataset.plot);
    for (const g of svg.querySelectorAll('g.bar')) {
      let at = 0;
      for (const path of g.querySelectorAll('path.sh')) {
        const { s, p, x, w } = path.dataset;
        path.style.display = hidden.has(s) ? 'none' : '';
        if (hidden.has(s)) continue;
        at += Number(p);
        path.setAttribute('d', `M${x},${(top + plot - at * plot + 1).toFixed(1)}h${w}v${Math.max(0, Number(p) * plot - 1).toFixed(1)}h-${w}z`);
      }
      const title = g.querySelector('title');
      g.dataset.tip ??= title.textContent;
      title.textContent = g.dataset.tip.split('\n').filter((line, i) => i === 0 || ![...off].some((n) => line.startsWith(`${n} `))).join('\n');
    }
  };
  // Clicks are heard on the document and new legends are caught up, so switches still work after a page's content is swapped.
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('.legend[data-toggle] button');
    if (!button) return;
    const name = button.dataset.name;
    if (!off.delete(name)) off.add(name);
    document.querySelectorAll(`.legend[data-toggle="${button.closest('.legend').dataset.toggle}"]`).forEach(apply);
  });
  applyNewLegends = () => {
    for (const legend of document.querySelectorAll('.legend[data-toggle]:not([data-done])')) {
      legend.dataset.done = '1';
      if (off.size) apply(legend);
    }
  };
  applyNewLegends();
})();

// Charts tell their numbers on hover with a mouse. A touchscreen has no hover, so there a tap on a column or point shows the same text.
(() => {
  if (window.chartTipReady) return;
  window.chartTipReady = true;
  let tip = null;
  let timer = 0;
  const hide = () => { clearTimeout(timer); tip?.remove(); tip = null; };
  document.addEventListener('click', (e) => {
    const g = e.target.closest?.('.chart g.bar');
    const text = g?.querySelector('title')?.textContent;
    hide();
    if (!text || !matchMedia('(hover: none)').matches) return;
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.setAttribute('role', 'status');
    tip.textContent = text;
    document.body.append(tip);
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, e.clientX - w / 2))}px`;
    tip.style.top = `${e.clientY - h - 16 < 8 ? e.clientY + 18 : e.clientY - h - 16}px`;
    timer = setTimeout(hide, 5000);
  });
  addEventListener('scroll', hide, { passive: true });
})();

// Share a chart as a link that opens this page scrolled to that chart (#chart-name). The preview under the link is the
// page's own share card. Charts get their id from the heading above them.
const chartSlug = (fig) => {
  let n = fig.previousElementSibling;
  while (n && !/^H[1-3]$/.test(n.tagName)) n = n.previousElementSibling;
  const base = (n?.textContent ?? fig.querySelector('svg')?.getAttribute('aria-label') ?? 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chart';
  return `chart-${base}`;
};
function addShareButtons() {
  const used = new Set([...document.querySelectorAll('main [id]')].map((n) => n.id));
  for (const fig of document.querySelectorAll('main figure.chart')) {
    if (fig.querySelector('.share') || !fig.querySelector('svg')) continue;
    // The windows of one chart (24h, 7d…) share a heading and the link: only the first carries the id.
    const sibling = fig.dataset.group ? document.querySelector(`main figure.chart[data-group="${fig.dataset.group}"][id]`) : null;
    if (!fig.id && !sibling) {
      const base = chartSlug(fig);
      let id = base, k = 2;
      while (used.has(id)) id = `${base}-${k++}`;
      used.add(id);
      fig.id = id;
    }
    const anchor = fig.id || sibling.id;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'share';
    b.textContent = 'Share';
    b.setAttribute('aria-label', 'Share a link to this chart');
    b.addEventListener('click', async () => {
      const rng = fig.dataset.r ?? fig.closest('.range')?.dataset.r; // the window showing (24h, 7d…), so the link opens on it
      const url = `${location.origin}${location.pathname}#${anchor}${rng ? `~${rng}` : ''}`;
      const title = `${(fig.previousElementSibling?.textContent || document.title.split(' · ')[1] || 'Chart').trim()} · ALGO Tables`;
      try {
        if (navigator.share) await navigator.share({ title, url });
        else { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Share'; }, 2000); }
      } catch (e) {
        if (e?.name !== 'AbortError') { b.textContent = "Couldn't share"; setTimeout(() => { b.textContent = 'Share'; }, 2500); }
      }
    });
    (fig.querySelector('figcaption') ?? fig).append(b);
  }
}
addShareButtons();
if (/^#chart-/.test(location.hash)) {
  const [hid, want] = decodeURIComponent(location.hash.slice(1)).split('~');
  let target = document.getElementById(hid);
  const group = target?.dataset.group ?? target?.closest('.range')?.dataset.group;
  if (group && want) document.querySelector(`.range-tabs button[data-group="${group}"][data-r="${want}"]`)?.click();
  if (target?.hidden && target.dataset.group) target = document.querySelector(`main figure.chart[data-group="${target.dataset.group}"]:not([hidden])`);
  if (target) {
    // Start at the chart's own heading when it sits just above it (the window buttons may be between).
    let at = target;
    for (let n = target.previousElementSibling, i = 0; n && i < 3; n = n.previousElementSibling, i++) if (/^H[1-3]$/.test(n.tagName)) { at = n; break; }
    scrollToTop(at);
  }
}
let shareQueued = false;
new MutationObserver(() => { if (shareQueued) return; shareQueued = true; requestAnimationFrame(() => { shareQueued = false; addShareButtons(); applyNewLegends(); }); }).observe(document.body, { childList: true, subtree: true });

applyCurrency();
