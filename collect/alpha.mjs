// Alpha Arcade's market list from its documented partner API (the one its SDK uses), with the read-only key kept in the
// repository's secrets (ALPHA_API_KEY). Only the public market list is read: each market's link slug, odds, volume and
// liquidity-reward pools. Never an account's orders or positions. Reward pools are what Alpha pays for resting orders
// near the midpoint (USDC a day, ALPHA a day), not a yearly rate, so no APY is claimed.
import { getJSON } from './lib.mjs';

const API = 'https://platform.alphaarcade.com/api';
const EVERY = 3 * 3600;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const alphaKey = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

export const emptyAlpha = () => ({ at: null, markets: [] });

// Alpha lists a chance as a percent (percentage) and as millionths (yesProb: 1,000,000 is certain); either becomes a fraction.
const chance = (o) => {
  const v = o?.percentage != null ? num(o.percentage) / 100 : o?.yesProb != null ? num(o.yesProb) / 1e6 : 0;
  return v >= 0 && v <= 1 ? v : 0;
};

export function compactMarket(m, nowSec) {
  const title = String(m?.title ?? m?.topic ?? '').trim();
  const opts = Array.isArray(m?.options) ? m.options : [];
  const rewarded = opts.some((o) => num(o.totalRewards) > 0 || num(o.alphaLpRewards?.dailyMicro) > 0);
  // A parent's pool is never added to its outcomes' pools.
  const pools = rewarded ? opts : [m];
  const usdc = pools.reduce((t, o) => t + num(o.totalRewards), 0) / 1e6;
  const alpha = pools.reduce((t, o) => t + num(o.alphaLpRewards?.dailyMicro), 0) / 1e6;
  const ends = Number(m?.endTs) > 1e11 ? Number(m.endTs) / 1000 : Number(m?.endTs) || 0;
  if (!title || !m?.slug || (ends && ends < nowSec)) return null;
  return {
    title,
    slug: String(m.slug),
    end: Math.round(ends) || null,
    // A market with several options often lists volume only on each option; Alpha's own page shows their total.
    vol: Math.round(num(m.volume) || opts.reduce((t, o) => t + num(o.volume), 0)),
    // Raw order-book fields kept as Alpha lists them (best qualified Yes and No bids, midpoint, liquidity near it); units are read off a sample before any is shown.
    vol24: Math.round(num(m.twentyFourHrVolume)),
    fee: m.feeBasePercent ?? null,
    options: opts.slice(0, 12).map((o) => ({ title: String(o.label ?? o.title ?? ''), p: chance(o), yb: o.strongestQualifiedYesBid ?? null, nb: o.strongestQualifiedNoBid ?? null, mid: o.midpoint ?? null, liq: o.currentMidpointLiquidity ?? null })).filter((o) => o.title),
    p: !opts.length ? chance(m) || null : null,
    usdcDay: Math.round(usdc * 100) / 100,
    alphaDay: Math.round(alpha),
  };
}

export async function refreshAlpha(A, nowSec, key = process.env.ALPHA_API_KEY) {
  if (!key) return 'no key';
  if (A.at && A.v === 5 && A.shape && nowSec - A.at < EVERY && A.markets?.length) return `fresh${A.shape}`;
  const headers = { 'x-api-key': key };
  const out = [];
  let cursor;
  let shape = '';
  for (let page = 0; page < 20; page++) {
    const j = await getJSON(`${API}/get-live-markets-cached?limit=500${cursor ? `&lastEvaluatedKey=${encodeURIComponent(cursor)}` : ''}`, { headers });
    const list = Array.isArray(j) ? j : j?.markets;
    if (!Array.isArray(list)) throw new Error('unexpected market list');
    if (!shape && list[0]) shape = ` fields: ${Object.keys(list[0]).join(',')}${list.find((m) => Array.isArray(m.options) && m.options.length) ? ` | option fields: ${Object.keys(list.find((m) => Array.isArray(m.options) && m.options.length).options[0]).join(',')}` : ''}`;
    for (const m of list) { const c = compactMarket(m, nowSec); if (c) out.push(c); }
    cursor = !Array.isArray(j) && typeof j?.lastEvaluatedKey === 'string' ? j.lastEvaluatedKey : null;
    if (!cursor) break;
  }
  if (!out.length) throw new Error('no markets read');
  A.markets = out;
  const smp = out.find((m) => m.options.length > 1 && m.options.some((o) => o.yb != null)) ?? out[0];
  shape += ` | sample: ${JSON.stringify({ t: smp.title.slice(0, 40), vol: smp.vol, vol24: smp.vol24, fee: smp.fee, o: smp.options.slice(0, 3) })}`;
  A.shape = shape || ' ';
  A.v = 5;
  A.at = nowSec;
  return `${out.length} markets${shape}`;
}

// Markets that pay liquidity rewards, biggest USDC pool first, for Earn.
export function buildAlphaRewards(A, limit = 15, predictionRows = []) {
  const page = new Map(predictionRows.map((r) => [alphaKey(r.title), r.id]));
  const rows = (A?.markets ?? []).filter((m) => m.usdcDay > 0 || m.alphaDay > 0)
    .sort((a, b) => b.usdcDay - a.usdcDay || b.alphaDay - a.alphaDay).slice(0, limit).map((m) => ({ ...m, page: page.get(alphaKey(m.title)) ?? null }));
  return rows.length ? { asOf: A.at, rows } : null;
}
