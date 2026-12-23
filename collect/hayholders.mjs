// Daily largest holders for the 100 busiest tokens, from Haystack's documented top holders call: one request a token, its 100 largest.
// A free-tier key is allowed 15 a minute there, so a request goes out every 5 seconds, a few each run, inside the day's shared allowance.
// Only the holder list is renewed; settings, activity and anything below the 100th holder stay from the weekly reading.
import { getJSON, outOfTime, sleep } from './lib.mjs';
import { BURN, DAILY_PAGES } from './tokens.mjs';

const API = 'https://api.hay.app/api/assets/topHolders';
const DAY = 86400;
const GAP_MS = 5000;
export const HAY_HOLDER_TOKENS = 100;
const FULL = 100; // a shorter answer is every holder there is
export const emptyHayHolders = () => ({ tried: {}, refusedAt: null });

// Puts Haystack's list into a token's entry. Staked tokens are taken back out: the chain shows them in the staking contract.
export function mergeHolders(entry, rows, nowSec) {
  const e = { ...entry, names: { ...entry.names } }; // worked on a copy: a list that doesn't add up is not kept
  const scale = 10 ** e.d;
  const raw = (v) => Math.round(v * scale);
  const listed = rows.filter((r) => typeof r?.address === 'string' && r.address.length === 58 && !r.unissued && Number.isFinite(r.amount));
  const fresh = listed.map((r) => [r.address, raw(r.amount - (r.stakedAmount || 0))]).filter(([, n]) => n > 0);
  if (!fresh.length) return false;
  const whole = rows.length < FULL;
  const floor = raw(Math.min(...listed.map((r) => r.amount)));
  const seen = new Set(listed.map((r) => r.address));
  const old = e.deep ?? e.top ?? [];
  const tail = whole ? [] : old.filter(([a, n]) => !seen.has(a) && n <= floor);
  const all = [...fresh, ...tail].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const find = (a) => fresh.find(([x]) => x === a)?.[1];
  const [hadRes, hadBurn] = [e.res ?? 0, e.burn ?? 0];
  if (e.r && find(e.r) != null) e.res = find(e.r);
  if (find(BURN) != null) e.burn = find(BURN);
  // By what left or entered the reserve and the burn address: this also holds for supplies too large to subtract exactly.
  e.circ = Math.max(0, e.circ + (hadRes - (e.res ?? 0)) + (e.r === BURN ? 0 : hadBurn - (e.burn ?? 0)));
  const others = all.filter(([a]) => a !== e.r && a !== BURN);
  const threshold = Math.floor(e.circ / 1000);
  // The count over 0.1% is exact only when the list reaches down past that line.
  if (whole || (others.length && others[others.length - 1][1] <= threshold)) {
    const over = others.filter(([, n]) => n > threshold);
    e.above = over.length;
    e.aboveSum = over.reduce((sum, [, n]) => sum + n, 0);
  }
  e.top = others.slice(0, 10);
  if (e.deep) e.deep = others.slice(0, Math.max(FULL, e.deep.length));
  for (const r of listed) if (typeof r.nfd === 'string' && /^[a-z0-9.-]+\.algo$/i.test(r.nfd)) (e.names ??= {})[r.address] = r.nfd;
  if (e.aboveSum > e.circ * 1.01 + 1) return false;
  e.hs = nowSec;
  Object.assign(entry, e);
  return true;
}

export async function refreshHayHolders(H, T, ids, nowSec, key = process.env.HAYSTACK_API_KEY, maxRequests = 3, gap = GAP_MS) {
  if (!key) return 'no key';
  if (H.refusedAt && nowSec - H.refusedAt < (H.holdFor ?? DAY)) return 'Haystack asked us to slow down or refused the last request, waiting before asking again';
  const due = ids.map(String)
    .filter((id) => !DAILY_PAGES.has(Number(id)) && T.pages?.[id] && !T.pages[id].gone && T.pages[id].circ > 0)
    .filter((id) => !(Math.max(H.tried[id] ?? 0, T.pages[id].at) > nowSec - DAY))
    .sort((a, b) => (H.tried[a] ?? 0) - (H.tried[b] ?? 0));
  let requests = 0;
  for (const id of due) {
    if (requests >= maxRequests || outOfTime(30_000)) break;
    if (requests) await sleep(gap);
    requests++;
    try {
      const rows = await getJSON(`${API}?asset=${encodeURIComponent(id)}`, { headers: { 'X-API-Key': key }, tries: 1, allow: [404] });
      if (Array.isArray(rows)) mergeHolders(T.pages[id], rows, nowSec);
      H.tried[id] = nowSec;
    } catch (e) {
      if (/\b(401|403|429)\b/.test(e.message)) { H.refusedAt = nowSec; H.holdFor = /\b429\b/.test(e.message) ? 3600 : DAY; }
      throw new Error(`Haystack holders: ${e.message}`);
    }
  }
  if (requests) H.refusedAt = null;
  for (const [id, at] of Object.entries(H.tried)) if (nowSec - at > 7 * DAY) delete H.tried[id];
  return `${requests} tokens read, ${Math.max(0, due.length - requests)} waiting`;
}
