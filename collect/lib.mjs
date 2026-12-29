// Shared helpers: polite HTTP within a per-run budget, state files, CSV and dates.
import { gzipSync, gunzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

// Nodely: with the project's token (a repository secret) the commercial hosts on nodely.io are used; without one, the free ones on nodely.dev.
const NODELY_KEY = process.env.NODELY_API_KEY || '';
export const IDX = process.env.INDEXER_URL || (NODELY_KEY ? 'https://mainnet-idx.4160.nodely.io' : 'https://mainnet-idx.4160.nodely.dev');
export const ALGOD = process.env.ALGOD_URL || (NODELY_KEY ? 'https://mainnet-api.4160.nodely.io' : 'https://mainnet-api.4160.nodely.dev');
export const ALGO = 1e6; // microalgos per ALGO

// The public address of the site. One setting, so a move to another domain is a one-line change.
export const SITE = (process.env.SITE_URL || 'https://algotables.github.io').replace(/\/+$/, '');
const UA = `ALGO-Tables/2 (+${SITE})`;
const GAP_MS = 220; // Nodely's free tier allows bots 5 requests a second

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const budget = {
  started: Date.now(),
  maxMs: Number(process.env.MAX_MINUTES || 14) * 60_000,
  maxBytes: Number(process.env.MAX_MB || 1200) * 1e6,
  bytes: 0, // everything downloaded, for the log
  nodely: 0, // what came from Nodely: the part the daily quota counts
  requests: 0,
  hosts: {}, // requests this run by host, so we can see no source is being hit harder than it should
  quotaOut: false, // Nodely has said today's quota is used up
  quotaGB: 0,
};
// Nodely's free quota counts per UTC day for this runner's address: 5 GB or 200k requests until 1 January 2027, then 2 GB.
// Once it is used up every request is refused until 00:00 UTC (and the refused ones count), so each run is given an even
// share of what is left of the day instead of the whole of it.
// The Unlimited plan has no daily quota, so with the token the day's share is just a generous ceiling and each run's own cap (MAX_MB) paces it.
export const dailyNodelyBytes = (day) => (NODELY_KEY ? 60e9 : day < '2027-01-01' ? 4.2e9 : 1.6e9);
export function runAllowance(usage, day, nowSec) {
  const cap = dailyNodelyBytes(day);
  const used = usage?.day === day ? usage.bytes ?? 0 : 0;
  const left = Math.max(0, cap - used);
  const secs = nowSec % 86400;
  const runsLeft = Math.max(1, (86400 - secs) / 900);
  // The pace: what an even spread of the day's quota would have used by the end of this slot. Extra runs (every deploy is one)
  // push the total past it, and the next runs then read less until the day is back on pace, so the quota never runs dry hours early.
  const pace = cap * Math.min(1, (secs + 900) / 86400) - used;
  if (left < 5e6) return 0;
  return Math.floor(Math.min(left, Math.max(1.5e6, Math.min(left / runsLeft, pace)))); // never under 1.5 MB, so the chain tip still moves
}
// History filling (old blocks, token and app days, the Falcon backfill) may only use the first 80% of the day's quota, so the last fifth
// is kept for the live reads that come first in every run. Returns what the run may have read in all once the live steps are done.
export const BACKFILL_SHARE = 0.8;
export function backfillCeiling(usage, day, readSoFar, runMax) {
  const cap = dailyNodelyBytes(day);
  const used = usage?.day === day ? usage.bytes ?? 0 : 0;
  return Math.min(runMax, Math.max(readSoFar, BACKFILL_SHARE * cap - used));
}
export const msLeft = () => budget.maxMs - (Date.now() - budget.started);
// True once the run has used its download allowance or is inside the time reserve.
// Time only, for work that doesn't touch Nodely (CoinGecko, Binance, Coinbase, the DEXs' own price lists).
export const outOfTime = (reserveMs = 0) => msLeft() <= reserveMs;
export const spent = (reserveMs = 0) => budget.nodely >= budget.maxBytes || budget.quotaOut || msLeft() <= reserveMs;

// Each host gets its own pace: Nodely's 5 a second, the free public APIs much slower. A host that answers 429 (too many requests)
// is left alone for as long as it asks, or a minute, and anything else wanting it in this run fails at once rather than queueing up.
const HOST_GAP_MS = { 'data-api.binance.vision': 300, 'api.exchange.coinbase.com': 400, 'api.hay.app': 1000, 'api.kucoin.com': 1000, 'api.coingecko.com': 10000, 'api.wise.com': 1500, 'api.nf.domains': 600, 'api.github.com': 600, 'mempool.space': 1000, 'api.llama.fi': 1000, 'stablecoins.llama.fi': 1000, 'api.pact.fi': 1000, 'mainnet.analytics.tinyman.org': 500, 'api.exchange.coinbase.com': 350, 'ethereum-rpc.publicnode.com': 1000, 'www.okx.com': 1000 };
const nextSlot = new Map();
const coolingUntil = new Map();
// A host that answered 429 is left alone for at least an hour, and the hold is kept between runs (state/cooldowns.json.gz).
export const loadCooldowns = (o) => { for (const [h, t] of Object.entries(o ?? {})) if (t > Date.now()) coolingUntil.set(h, t); };
// A daily ceiling per host (UTC day), kept between runs: a host never gets more than this from us, whatever a step asks for.
export const DAILY_CAP = { 'api.coingecko.com': 600, 'data-api.binance.vision': 9000, 'api.exchange.coinbase.com': 4000, 'api.hay.app': 700, 'api.kucoin.com': 200, 'mainnet.analytics.tinyman.org': 1500, 'api.pact.fi': 500, 'api.lofty.ai': 300, 'platform.alphaarcade.com': 300, 'api.github.com': 1500, 'api.wise.com': 200, 'api.nf.domains': 2000, 'mempool.space': 1500, 'api.llama.fi': 300, 'stablecoins.llama.fi': 300, 'api.gateio.ws': 500, 'ethereum-rpc.publicnode.com': 300, 'www.okx.com': 600 };
const DEFAULT_CAP = 1000;
let used = { day: null, hosts: {} };
export const loadUsage = (o) => { const day = new Date().toISOString().slice(0, 10); used = o?.day === day ? { day, hosts: { ...o.hosts } } : { day, hosts: {} }; };
export const usageNow = () => used;
// Every service with a ceiling is listed, called yet today or not, so none seems to vanish when the count restarts at 00:00 UTC.
export const usageRows = () => [...new Set([...Object.keys(DAILY_CAP), ...Object.keys(used.hosts)])].map((host) => ({ host, used: used.hosts[host] ?? 0, cap: DAILY_CAP[host] ?? DEFAULT_CAP })).sort((a, b) => b.used / b.cap - a.used / a.cap || a.host.localeCompare(b.host));
export const cooldownsNow = () => Object.fromEntries([...coolingUntil].filter(([, t]) => t > Date.now()));
const isNodelyHost = (h) => h.endsWith('.nodely.dev') || h.endsWith('.nodely.io');
const hostKey = (url) => { const h = new URL(url).hostname; return isNodelyHost(h) ? 'nodely.dev' : h; };
let keyRejected = false; // Nodely answered 403 invalid token: the rest of the run uses the free hosts instead of failing
// Each request books its turn before waiting for it, so requests made side by side still leave one gap apart.
export async function takeSlot(host) {
  const at = Math.max(Date.now(), nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + (HOST_GAP_MS[host] ?? GAP_MS));
  if (at > Date.now()) await sleep(at - Date.now());
}
export async function getJSON(url, { allow = [], tries = 4, timeout = 45_000, headers = {}, body } = {}) {
  let lastError;
  if (keyRejected) url = url.replace('.nodely.io/', '.nodely.dev/');
  const isNodely = isNodelyHost(new URL(url).hostname);
  const authFor = (u) => (NODELY_KEY && new URL(u).hostname.endsWith('.nodely.io') ? { 'X-API-Key': NODELY_KEY } : {}); // the token goes to Nodely's commercial hosts and nowhere else
  const host = hostKey(url);
  for (let attempt = 0; attempt < tries; attempt++) {
    if (isNodely && budget.quotaOut) throw new Error("Nodely's daily quota is used up");
    if (!isNodely && (coolingUntil.get(host) ?? 0) > Date.now()) throw new Error(`${host} asked us to slow down, so it is left alone until later`);
    await takeSlot(host);
    if (!isNodely && (coolingUntil.get(host) ?? 0) > Date.now()) throw new Error(`${host} asked us to slow down, so it is left alone until later`); // a 429 may have arrived while this one queued
    if (!isNodely && (used.hosts[host] ?? 0) >= (DAILY_CAP[host] ?? DEFAULT_CAP)) throw new Error(`${host} has had its daily share of requests from us, so it is left alone until tomorrow`);
    if (!isNodely) used.hosts[host] = (used.hosts[host] ?? 0) + 1;
    budget.requests++;
    budget.hosts[host] = (budget.hosts[host] ?? 0) + 1;
    try {
      const nodelyAuth = authFor(url);
      const res = await fetch(url, {
        ...(body ? { method: 'POST', body } : {}),
        headers: { 'User-Agent': UA, Accept: 'application/json', ...headers, ...nodelyAuth, ...(url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
        signal: AbortSignal.timeout(timeout),
      });
      const text = await res.text();
      budget.bytes += text.length;
      if (isNodely) budget.nodely += text.length;
      if (res.status === 403 && /invalid token/i.test(text) && nodelyAuth['X-API-Key']) {
        keyRejected = true;
        console.log('Nodely refused the token (invalid token); using the free hosts for the rest of this run');
        url = url.replace('.nodely.io/', '.nodely.dev/');
        continue;
      }
      if (res.status === 403 && /quota exceeded/i.test(text)) {
        budget.quotaOut = true;
        budget.quotaGB = Number(/([\d.]+) GB/.exec(text)?.[1]) || budget.quotaGB;
      }
      if (!isNodely) { // a host that says how much it has left is believed: at 80% of its stated limit we stop for its reset time
        const left = Number(res.headers.get('x-ratelimit-remaining') ?? res.headers.get('ratelimit-remaining'));
        const limit = Number(res.headers.get('x-ratelimit-limit') ?? res.headers.get('ratelimit-limit'));
        if (Number.isFinite(left) && Number.isFinite(limit) && limit > 0 && left <= limit * 0.2) {
          const reset = Number(res.headers.get('x-ratelimit-reset') ?? res.headers.get('ratelimit-reset') ?? res.headers.get('retry-after'));
          coolingUntil.set(host, Date.now() + Math.min(Math.max(Number.isFinite(reset) && reset > 0 && reset < 86_400 ? reset * 1000 : 60_000, 60_000), 3_600_000));
        }
      }
      if (res.ok) return JSON.parse(text);
      if (allow.includes(res.status)) return null;
      lastError = new Error(`HTTP ${res.status} ${text.slice(0, 160)}`);
      if (res.status === 429) {
        const said = Number(/"secsRemaining":\s*(\d+)/.exec(text)?.[1]); // some hosts put the wait in the body
        const asked = Number(res.headers.get('retry-after')) || said;
        const pause = Math.min(Number.isFinite(asked) && asked > 0 ? asked * 1000 : 60_000, 120_000);
        if (!isNodely) { coolingUntil.set(host, Date.now() + Math.max(pause, 3_600_000)); break; }
        await sleep(Math.min(pause, 30_000));
        continue;
      }
      if (res.status < 500) break; // retrying won't help
    } catch (error) {
      lastError = error;
    }
    if (attempt + 1 < tries) await sleep(1500 * 2 ** attempt);
  }
  throw new Error(`${url.split('?')[0]} failed: ${lastError?.message}`);
}

export async function readState(path, fallback) {
  if (!existsSync(path)) return fallback;
  const buf = await readFile(path);
  return JSON.parse((path.endsWith('.gz') ? gunzipSync(buf) : buf).toString('utf8'));
}

export async function writeOut(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  await writeFile(path, path.endsWith('.gz') ? gzipSync(body) : body);
}

export function toCSV(rows, columns) {
  const cell = (value) => {
    if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '';
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.join(','), ...rows.map((row) => columns.map((c) => cell(row[c])).join(','))].join('\n') + '\n';
}

export const utcDay = (unixSeconds) => new Date(unixSeconds * 1000).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
