// A token's project links (website, X, Telegram, Discord) as Haystack lists them, read from its documented
// asset details call, one token a request, slowly: that call is limited to 30 a minute, but Haystack's own answer says 15 a minute, so a request goes out every
// 6 seconds and a few tokens are read each run. A token is read again after a week. API key: HAYSTACK_API_KEY.
import { getJSON, outOfTime } from './lib.mjs';

const API = 'https://api.hay.app/api/assets/details';
const WEEK = 7 * 86400;
const GAP_MS = 6000; // Haystack's answer to a faster pace was "limit 15 a minute", so ten a minute stays well inside it
export const emptyHayLinks = () => ({ by: {}, refusedAt: null, use: { day: null, n: 0 } });

// One shared allowance for every Haystack request: the free key allows 1,000 a day, so we plan for 700 (a 30% margin) and
// spread it over the runs left in the UTC day. The count is kept in this state and covers markets, pages, assets and links.
export const HAY_DAILY = 700;
export function hayBudget(H, hostsNow, nowSec) {
  const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
  H.use = H.use?.day === day ? H.use : { day, n: 0 };
  const startHosts = hostsNow();
  const runsLeft = Math.max(1, Math.ceil((86400 - (nowSec % 86400)) / 900));
  const perRun = Math.floor(Math.max(0, HAY_DAILY - H.use.n) / runsLeft);
  return {
    room: () => Math.max(0, perRun - (hostsNow() - startHosts)),
    perRun,
    close: () => { H.use.n += hostsNow() - startHosts; },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Only a plain https address, on the host that kind of link should be on, and nothing with a login in it.
const HOSTS = { w: null, x: /^(x|twitter)\.com$/, t: /^(t|telegram)\.me$/, d: /^(discord\.gg|discord\.com)$/ };
export function cleanLink(kind, v) {
  if (typeof v !== 'string') return null;
  let s = v.trim();
  if (kind === 'x' && /^@?[A-Za-z0-9_]{1,15}$/.test(s)) s = `https://x.com/${s.replace('@', '')}`;
  if (s.length > 200 || /[\s<>"']/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || !host.includes('.') || /^[\d.]+$/.test(host) || u.port) return null;
  const rule = HOSTS[kind];
  if (rule && !rule.test(host)) return null;
  return u.href;
}
const pick = (o, k) => o?.[k] ?? o?.[k[0].toUpperCase() + k.slice(1)] ?? o?.[k.toLowerCase()];
export function compactHayLinks(d) {
  const out = {};
  for (const [kind, key] of [['w', 'url'], ['x', 'twitterUrl'], ['t', 'telegramUrl'], ['d', 'discordUrl']]) {
    const c = cleanLink(kind, pick(d, key));
    if (c) out[kind] = c;
  }
  return out;
}

export async function refreshHayLinks(H, ids, nowSec, key = process.env.HAYSTACK_API_KEY, maxRequests = 10, gap = GAP_MS) {
  if (!key) return 'no key';
  if (H.refusedAt && nowSec - H.refusedAt < (H.holdFor ?? 86400)) return 'Haystack asked us to slow down or refused the last request, waiting before asking again';
  const due = [...new Set(ids.map(String))]
    .filter((id) => !(H.by[id]?.at > nowSec - WEEK))
    .sort((a, b) => (H.by[a]?.at ?? 0) - (H.by[b]?.at ?? 0));
  let requests = 0;
  for (const id of due) {
    if (requests >= maxRequests || outOfTime(30_000)) break;
    if (requests) await sleep(gap);
    requests++;
    try {
      const j = await getJSON(`${API}?asset=${encodeURIComponent(id)}`, { headers: { 'X-API-Key': key }, tries: 1, allow: [404] });
      H.by[id] = { ...compactHayLinks(j), at: nowSec };
    } catch (e) {
      if (/\b(401|403|429)\b/.test(e.message)) { H.refusedAt = nowSec; H.holdFor = /\b429\b/.test(e.message) ? 3600 : 86400; throw new Error(`Haystack links: ${e.message}`); }
      if (/\b404\b/.test(e.message)) H.by[id] = { at: nowSec };
      else throw new Error(`Haystack links: ${e.message}`);
    }
  }
  if (requests) H.refusedAt = null;
  return `${requests} tokens read, ${Math.max(0, due.length - requests)} waiting`;
}

// Links only for tokens with at least one, and none for a token Haystack calls suspicious or warns about.
export function buildHayLinks(H, hayAssets = null) {
  const by = {};
  for (const [id, e] of Object.entries(H?.by ?? {})) {
    const { at, ...links } = e;
    const a = hayAssets?.by?.[id];
    if (Object.keys(links).length && !(a && (a.v === 'suspicious' || a.s === 'warning'))) by[id] = links;
  }
  return Object.keys(by).length ? { by } : null;
}
