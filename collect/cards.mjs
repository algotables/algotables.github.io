// Share cards: the 1200x630 picture that chat apps and social sites show under a link. One per main page, with its
// headline number, drawn from a small HTML page by the Chrome that GitHub's runners already have (no packages).
// A card that can't be drawn is replaced by the shared default, so a link never points at a missing image.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE } from './lib.mjs';

export const CARD_W = 1200;
export const CARD_H = 630;
const BUDGET_MS = 120_000; // all the cards together; what isn't drawn by then uses the default
const MARK = `data:image/svg+xml;base64,${readFileSync(new URL('./assets/logo-mark.svg', import.meta.url)).toString('base64')}`;
export const DEFAULT_CARD = new URL('../registry/card-default.png', import.meta.url);
export const DEFAULT_TEXT = { name: 'ALGO Tables', kicker: 'Independent Algorand data', stat: 'Every number, from the chain', blurb: 'Tokens, apps, staking, earning and more. Free and open source.' };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plain = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// The card's own page: no scripts, fonts the runner has, sized exactly to the picture.
export function cardHtml({ name, kicker = 'ALGO Tables', stat = '', blurb = '' }) {
  return `<!doctype html><meta charset="utf-8"><title>${esc(name)}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${CARD_W}px;height:${CARD_H}px;overflow:hidden}
body{background:radial-gradient(900px 520px at 92% -8%,#1d2f5c 0,transparent 62%),radial-gradient(700px 420px at -5% 112%,#10343a 0,transparent 60%),#080a12;color:#eef1fb;font-family:Inter,"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,"Liberation Sans","DejaVu Sans",sans-serif;padding:60px 72px;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:18px;font-size:34px;font-weight:700;letter-spacing:.01em}
.brand img{width:58px;height:58px}
.main{margin-top:auto}
.kick{font-size:28px;letter-spacing:.16em;text-transform:uppercase;color:#8ab4ff;font-weight:700}
h1{font-size:${name.length > 11 ? 104 : 124}px;line-height:1.02;font-weight:800;margin-top:10px;letter-spacing:-.01em}
.stat{font-size:54px;line-height:1.12;font-weight:700;margin-top:24px;background:linear-gradient(90deg,#6ea2ff,#3ddbb4);-webkit-background-clip:text;background-clip:text;color:transparent;padding-bottom:6px}
.blurb{font-size:31px;line-height:1.3;color:#a9b3d0;margin-top:14px;max-width:1000px}
.url{position:absolute;right:72px;top:70px;font-size:27px;color:#7d88a8}
</style><body><div class="brand"><img src="${MARK}" alt=""><span>ALGO Tables</span></div><div class="url">${new URL(SITE).host}</div>
<div class="main"><div class="kick">${esc(kicker)}</div><h1>${esc(name)}</h1>${stat ? `<div class="stat">${esc(plain(stat))}</div>` : ''}${blurb ? `<div class="blurb">${esc(plain(blurb))}</div>` : ''}</div></body>`;
}

export const cardSlug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function shoot(chrome, html, png, dir) {
  const src = join(dir, `${cardSlug(png)}.html`);
  writeFileSync(src, html);
  const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${CARD_W},${CARD_H}`, `--screenshot=${png}`, `file://${src}`], { timeout: 30_000, stdio: 'ignore' });
  return r.status === 0 && existsSync(png);
}

// `list` is [{ name, blurb, stat }] for each page that has a card; names with no entry still get a plain one.
export function makeCards(siteDir, list, { names = [], chrome = process.env.CHROME || 'google-chrome' } = {}) {
  const out = join(siteDir, 'cards');
  mkdirSync(out, { recursive: true });
  const fallback = existsSync(DEFAULT_CARD) ? DEFAULT_CARD : null;
  const work = mkdtempSync(join(tmpdir(), 'cards-'));
  const t0 = Date.now();
  const byName = new Map([['Compare tokens', { stat: 'Any two tokens, side by side', blurb: 'Price, activity, wallets, supply and burn.' }], ...list.map((c) => [c.name, c])]);
  const todo = [['default', DEFAULT_TEXT], ...names.filter((n) => n !== 'Home').map((n) => [cardSlug(n), { name: n, kicker: 'Live from the Algorand chain', stat: byName.get(n)?.stat ?? '', blurb: byName.get(n)?.blurb ?? '' }])];
  let drawn = 0;
  let copied = 0;
  for (const [slug, text] of todo) {
    const png = join(out, `${slug}.png`);
    let ok = false;
    if (Date.now() - t0 < BUDGET_MS) ok = shoot(chrome, cardHtml(text), png, work);
    if (ok) drawn++;
    else if (fallback) { copyFileSync(fallback, png); copied++; }
  }
  rmSync(work, { recursive: true, force: true });
  return `${drawn} drawn, ${copied} from the default${fallback ? '' : ' (no default image kept)'}`;
}
