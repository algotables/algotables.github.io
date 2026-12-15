// Haystack's view of each token: whether it is trusted, verified or suspicious, and any warning that recent trading
// looks manipulated. Read from Haystack's documented asset list, ten tokens a request,
// with the API key in the HAYSTACK_API_KEY secret. A token is read again after a day.
import { getJSON, outOfTime } from './lib.mjs';

const API = 'https://api.hay.app/api/assets';
const DAY = 86400;
export const TIERS = ['trusted', 'verified', 'suspicious'];
export const emptyHayAssets = () => ({ by: {}, refusedAt: null });

const toSec = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v)) / 1000;
  return Number.isFinite(n) && n > 0 ? Math.floor(n > 1e12 ? n / 1000 : n) : null;
};

// What is kept of one asset: v the tier (or null), s the trading-warning level (or null) and sx when it expires.
export function compactHayAsset(a) {
  const v = TIERS.includes(a?.verified) ? a.verified : null;
  const level = ['caution', 'warning'].includes(a?.marketSignals?.level) ? a.marketSignals.level : null;
  return { v, s: level, sx: level ? toSec(a.marketSignals.expiresAt) : null };
}

export async function refreshHayAssets(H, ids, nowSec, key = process.env.HAYSTACK_API_KEY, maxRequests = 15) {
  if (!key) return 'no key';
  if (H.refusedAt && nowSec - H.refusedAt < DAY) return 'Haystack refused the last request, not asking again for a day';
  const due = [...new Set(ids.map(String))]
    .filter((id) => !(H.by[id]?.at > nowSec - DAY))
    .sort((a, b) => (H.by[a]?.at ?? 0) - (H.by[b]?.at ?? 0));
  let requests = 0;
  let read = 0;
  for (let i = 0; i < due.length && requests < maxRequests; i += 10) {
    if (outOfTime(30_000)) break; // Haystack is not Nodely: only the clock counts
    const batch = due.slice(i, i + 10);
    requests++;
    let j;
    try {
      j = await getJSON(`${API}?${batch.map((id) => `asset=${encodeURIComponent(id)}`).join('&')}&limit=10`, { headers: { 'X-API-Key': key }, tries: 2 });
    } catch (e) {
      if (/\b(401|403|429)\b/.test(e.message)) H.refusedAt = nowSec;
      throw new Error(`Haystack assets: ${e.message}${read ? ` after ${read} tokens` : ''}`);
    }
    const seen = new Map((j?.assets ?? []).map((a) => [String(a.id), a]));
    for (const id of batch) H.by[id] = { ...compactHayAsset(seen.get(id)), at: nowSec };
    read += batch.length;
  }
  if (read) H.refusedAt = null;
  return `${read} tokens read in ${requests} requests, ${Math.max(0, due.length - read)} waiting`;
}

// Only tokens with something to show, and a trading warning only until it expires.
export function buildHayAssets(H, nowSec) {
  const by = {};
  for (const [id, e] of Object.entries(H?.by ?? {})) {
    const s = e.s && (!e.sx || e.sx > nowSec) ? e.s : null;
    if (e.v || s) by[id] = { v: e.v ?? null, s };
  }
  return Object.keys(H?.by ?? {}).length ? { by } : null;
}
