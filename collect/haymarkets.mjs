// Haystack's prediction markets from its documented API (https://api.hay.app/markets/list), read with the Haystack API key kept in the
// repository's secrets (HAYSTACK_API_KEY, the free-tier key from Haystack's developer docs). Only the public market list is read.
// These are up-or-down markets on a price feed: each has a window, a start price, the pools on each side and a prediction count.
import { getJSON } from './lib.mjs';

const API = 'https://api.hay.app/markets/list?status=active';
const EVERY = 30 * 60; // the list is cached on Haystack's side and limited to 30 requests a minute
const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

export const emptyHayMarkets = () => ({ at: null, markets: [] });

// Times may arrive as seconds, milliseconds or an ISO string.
const toSec = (v) => {
  const n = num(v);
  if (n != null) return Math.round(n > 1e11 ? n / 1000 : n);
  const d = Date.parse(String(v ?? ''));
  return Number.isFinite(d) ? Math.round(d / 1000) : null;
};

export function compactHayMarket(m, nowSec) {
  const end = toSec(m?.endTime);
  const dec = num(m?.decimals) ?? 0;
  const scale = (v) => (num(v) != null ? num(v) / 10 ** dec : null);
  if (!m?.marketId || !end || end <= nowSec || (m.status && m.status !== 'active')) return null;
  const yes = num(m.yesPool) ?? 0;
  const no = num(m.noPool) ?? 0;
  return {
    id: String(m.marketId),
    feed: String(m.feedName ?? m.identifier ?? '').trim(),
    cat: String(m.feedCategory ?? m.assetClass ?? '').trim(),
    cur: String(m.currency ?? '').trim(),
    start: toSec(m.startTime),
    end,
    startPrice: scale(m.startPrice),
    price: scale(m.oraclePrice),
    yesShare: yes + no > 0 ? yes / (yes + no) : null,
    pool: yes + no,
    vol: num(m.totalVolume),
    n: num(m.predictionCount) ?? 0,
  };
}

export async function refreshHayMarkets(H, nowSec, key = process.env.HAYSTACK_API_KEY) {
  if (!key) return 'no key';
  if (H.at && nowSec - H.at < EVERY && H.markets?.length) return 'fresh';
  const j = await getJSON(API, { headers: { 'X-API-Key': key } });
  const list = Array.isArray(j) ? j : j?.markets;
  if (!Array.isArray(list)) throw new Error('unexpected market list');
  const sample = list[0] ? ` fields: ${Object.keys(list[0]).join(',')} | sample: ${['status', 'startTime', 'endTime', 'startPrice', 'oraclePrice', 'yesPool', 'noPool', 'totalVolume', 'decimals', 'currency', 'feedName'].map((k) => `${k}=${String(list[0][k]).slice(0, 24)}`).join(' ')}` : '';
  H.markets = list.map((m) => compactHayMarket(m, nowSec)).filter(Boolean).sort((a, b) => a.end - b.end);
  H.at = nowSec;
  return `${list.length} listed, ${H.markets.length} open${sample}`;
}

export function buildHayMarkets(H, nowSec) {
  const rows = (H?.markets ?? []).filter((m) => m.end > nowSec);
  if (!rows.length) return null;
  return {
    asOf: H.at,
    count: rows.length,
    predictions: rows.reduce((t, m) => t + m.n, 0),
    // Pools are USDC in 6 decimals (Haystack's market page shows a 1,482,600 pool as $1.48), whatever the feed's own decimals.
    usd: rows.reduce((t, m) => t + m.pool / 1e6, 0),
    soon: rows.filter((m) => m.end < nowSec + 7 * 86400).length,
    rows: rows.map((m) => ({ ...m, usd: m.pool / 1e6 })),
  };
}
