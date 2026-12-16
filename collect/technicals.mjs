// Technicals: plain readings of a coin's price history, not signals. Candles come from Binance's public market-data
// endpoint (the longest history, USDT treated as a dollar) or, for coins it doesn't list, Coinbase's public candles.
// Daily candles are kept (the full history, a few older pages each run); 5-minute and hourly candles are read each run
// and only their results kept. Everything here is arithmetic on those candles.
import { getJSON, outOfTime } from './lib.mjs';

const BN = 'https://data-api.binance.vision/api/v3';
const CB = 'https://api.exchange.coinbase.com';
const GATE = 'https://api.gateio.ws/api/v4/spot/candlesticks';
const DAY = 86400;
export const TECH_WINDOWS = ['1h', '24h', '7d', '30d', '60d', '90d', '1y', '2y', '3y', '5y', 'All'];
const DAILY_DAYS = { '30d': 30, '60d': 60, '90d': 90, '1y': 365, '2y': 730, '3y': 1095, '5y': 1825 };
export const emptyTech = () => ({ v: 1, coins: {} });

const ok = (x) => Number.isFinite(x) && x > 0;
const sig = (x) => (x == null || !Number.isFinite(x) ? null : Number(x.toPrecision(6)));

// Candles as [time in seconds, low, high, close], oldest first.
export async function candles(src, interval, { limit = 300, before = null, from = null } = {}) {
  const rows = [];
  if (src.kind === 'binance') {
    const i = { '5m': '5m', '1h': '1h', '1d': '1d' }[interval];
    const url = `${BN}/klines?symbol=${src.sym}&interval=${i}&limit=${Math.min(limit, 1000)}${before ? `&endTime=${before * 1000 - 1}` : ''}${from ? `&startTime=${from * 1000}` : ''}`;
    const got = await getJSON(url, { allow: [400, 404] });
    for (const r of Array.isArray(got) ? got : []) rows.push([Math.floor(r[0] / 1000), Number(r[3]), Number(r[2]), Number(r[4])]);
  } else {
    const g = { '5m': 300, '1h': 3600, '1d': DAY }[interval];
    const n = Math.min(limit, 300);
    const end = before ?? Math.floor(Date.now() / 1000) + g;
    const start = from ?? end - n * g;
    const iso = (s) => new Date(s * 1000).toISOString().slice(0, 19) + 'Z';
    const got = await getJSON(`${CB}/products/${src.sym}/candles?granularity=${g}&start=${iso(start)}&end=${iso(Math.min(end, start + n * g))}`, { allow: [400, 404] });
    for (const r of Array.isArray(got) ? got : []) rows.push([r[0], r[1], r[2], r[4]]);
    rows.sort((a, b) => a[0] - b[0]);
  }
  return rows.filter((r) => ok(r[1]) && ok(r[2]) && ok(r[3]));
}

// Daily candles live in arrays from the first day we have: t0 is that day's number.
function mergeDaily(d, rows) {
  const by = new Map();
  if (d) for (let i = 0; i < d.c.length; i++) if (d.c[i] != null) by.set(d.t0 + i, [d.l[i], d.h[i], d.c[i]]);
  for (const r of rows) by.set(Math.floor(r[0] / DAY), [r[1], r[2], r[3]]);
  if (!by.size) return d;
  const days = [...by.keys()];
  const t0 = Math.min(...days);
  const t1 = Math.max(...days);
  const out = { t0, l: [], h: [], c: [] };
  for (let t = t0; t <= t1; t++) {
    const v = by.get(t);
    out.l.push(v ? sig(v[0]) : null);
    out.h.push(v ? sig(v[1]) : null);
    out.c.push(v ? sig(v[2]) : null);
  }
  return out;
}

const hiLo = (rows) => (rows.length ? [Math.max(...rows.map((r) => r[2])), Math.min(...rows.map((r) => r[1]))] : null);

// Gate.io's daily candles ([time, quote volume, close, high, low, open, …]) as [time, low, high, close], oldest first.
export const gateRows = (got) => (Array.isArray(got) ? got : []).map((r) => [Number(r[0]), Number(r[4]), Number(r[3]), Number(r[2])]).filter((r) => ok(r[1]) && ok(r[2]) && ok(r[3])).sort((a, b) => a[0] - b[0]);

// A coin its exchange lists only recently has a short history there. Gate.io (public, no key) has the older days, so they are
// added once, if its prices agree with the ones already read (a symbol can belong to two coins). Returns the days added.
async function deepen(e, symbol) {
  const mine = new Map();
  for (let i = 0; i < e.d.c.length; i++) if (e.d.c[i] != null) mine.set(e.d.t0 + i, e.d.c[i]);
  let older = [];
  let to = null;
  for (let page = 0; page < 4; page++) {
    const rows = gateRows(await getJSON(`${GATE}?currency_pair=${encodeURIComponent(symbol)}_USDT&interval=1d&limit=1000${to ? `&to=${to}` : ''}`, { allow: [400, 404] }));
    if (!rows.length) { if (page === 0) console.log(`  ${symbol} older candles: Gate.io sent none`); break; }
    if (page === 0) {
      const ratios = rows.map((r) => (mine.has(Math.floor(r[0] / DAY)) ? r[3] / mine.get(Math.floor(r[0] / DAY)) : null)).filter((x) => x != null).sort((a, b) => a - b);
      const mid = ratios[Math.floor(ratios.length / 2)];
      if (ratios.length < 10 || !(mid > 0.9 && mid < 1.1)) { console.log(`  ${symbol} older candles: Gate.io prices don't match (${ratios.length} days compared, middle ratio ${mid?.toFixed(3)})`); return 0; }
    }
    older = rows.filter((r) => Math.floor(r[0] / DAY) < e.d.t0).concat(older);
    if (rows.length < 1000) break;
    to = rows[0][0] - 1;
  }
  if (!older.length) return 0;
  e.d = mergeDaily(e.d, older);
  return older.length;
}

export async function refreshTech(T, M, nowSec, reserveMs) {
  if (!M?.coins?.length) return 'no coins yet';
  let bn = null;
  try {
    const all = await getJSON(`${BN}/ticker/price`);
    bn = new Set(Array.isArray(all) ? all.map((x) => x.symbol) : []);
  } catch (error) {
    console.log(`  Binance: ${error.message}`);
  }
  const cb = new Set(M.cb?.bases ?? []);
  const ids = new Set(M.coins.map((c) => c.id));
  for (const id of Object.keys(T.coins)) if (!ids.has(id)) delete T.coins[id];
  let served = 0;
  let failed = 0;
  let pages = 0;
  const choose = (c) => {
    const s = c.symbol.toUpperCase();
    const list = [];
    if (bn?.has(`${s}USDT`)) list.push({ kind: 'binance', sym: `${s}USDT` });
    if (cb.has(s)) list.push({ kind: 'coinbase', sym: `${s}-USD` });
    return list;
  };
  for (const c of M.coins) {
    if (outOfTime(reserveMs)) break;
    const e = (T.coins[c.id] ??= { at: 0 });
    try {
      if (!e.src) {
        // The first source whose last daily close is near CoinGecko's price (a symbol can belong to two coins).
        for (const src of choose(c)) {
          const rows = await candles(src, '1d', { limit: src.kind === 'binance' ? 1000 : 300 });
          const last = rows.at(-1)?.[3];
          if (rows.length >= 20 && last / c.price > 0.8 && last / c.price < 1.25) {
            e.src = src;
            e.d = mergeDaily(null, rows);
            e.done = rows.length < (src.kind === 'binance' ? 1000 : 300);
            pages++;
            break;
          }
        }
        if (!e.src) { e.none = true; e.at = nowSec; continue; }
      }
      const src = e.src;
      // The hourly and daily candles only change once an hour, so they are read about hourly; the 5-minute ones, which
      // carry the live ranges, are read every run. That is one request a coin a run instead of three.
      const slow = !e.keep || nowSec - (e.slowAt ?? 0) >= 3300;
      if (slow) e.d = mergeDaily(e.d, await candles(src, '1d', { limit: 30 })); // the newest days (the last few can still change)
      if (!e.done && !outOfTime(reserveMs)) {
        const size = src.kind === 'binance' ? 1000 : 300;
        const rows = await candles(src, '1d', { limit: size, before: e.d.t0 * DAY });
        pages++;
        if (rows.length) e.d = mergeDaily(e.d, rows);
        if (rows.length < size) e.done = true;
      }
      // Once per coin: older days from Gate.io for a coin whose exchange listed it only recently (retried weekly if none were found).
      if (e.done && e.d.c.length < 1800 && (!e.deep || e.deepV !== 4 || (e.deepNone && nowSec - e.deep > 7 * DAY)) && !outOfTime(reserveMs)) {
        let added = 0;
        try { added = await deepen(e, c.symbol.toUpperCase()); } catch (error) { console.log(`  ${c.id} older candles: ${error.message}`); }
        console.log(`  ${c.id}: ${added} older days added, history now starts day ${e.d.t0}`);
        e.deep = nowSec;
        e.deepV = 4;
        e.deepNone = added === 0;
        pages++;
      }
      const m5 = await candles(src, '5m', { limit: 300 });
      const h1 = slow ? await candles(src, '1h', { limit: 300 }) : null;
      if (h1) {
        e.keep = { w7: h1.length >= 168 ? hiLo(h1.slice(-168)) : null, h: h1.length >= 30 ? indicators(h1.map((r) => r[3])) : null };
        e.slowAt = nowSec;
      }
      const last = m5.at(-1)?.[3] ?? h1?.at(-1)?.[3] ?? e.intra?.price;
      const recent = hiLo(m5.slice(-288));
      const w7 = e.keep.w7 && recent ? [Math.max(e.keep.w7[0], recent[0]), Math.min(e.keep.w7[1], recent[1])] : e.keep.w7;
      e.intra = {
        at: nowSec,
        price: sig(last),
        w: { '1h': hiLo(m5.slice(-12))?.map(sig) ?? null, '24h': recent?.map(sig) ?? null, '7d': w7?.map(sig) ?? null },
        h: e.keep.h,
      };
      e.at = nowSec;
      served++;
    } catch (error) {
      failed++;
      console.log(`  ${c.id} candles: ${error.message}`);
    }
  }
  const have = Object.values(T.coins).filter((x) => x.d).length;
  return `${have} coins with candles (${served} read now, ${pages} daily pages, ${failed} failed; Binance ${bn ? 'reachable' : 'not reachable'})`;
}

// RSI (Wilder's, 14) and simple averages of the last n closes.
export function rsi(closes, n = 14) {
  if (closes.length < n + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
}
export function sma(closes, n) {
  return closes.length >= n ? closes.slice(-n).reduce((a, b) => a + b, 0) / n : null;
}
export function indicators(closes) {
  return { rsi: sig(rsi(closes)), sma: Object.fromEntries([20, 50, 100, 200].map((n) => [n, sig(sma(closes, n))])) };
}

// What the page shows: per coin, the high and low over each window and the indicators on hourly and daily candles.
export function buildTech(T, M, nowSec) {
  if (!T?.coins || !M?.coins?.length) return null;
  const rows = [];
  for (const c of M.coins) {
    const e = T.coins[c.id];
    if (!e?.d || !e.intra) continue;
    const price = e.intra.price ?? e.d.c.findLast((x) => x != null);
    if (!(price > 0)) continue;
    const { t0, l, h } = e.d;
    const closes = e.d.c.filter((x) => x != null);
    closes[closes.length - 1] = price; // today's candle is still open: its last price is the current one
    const today = Math.floor(nowSec / DAY);
    const win = { ...e.intra.w };
    for (const [w, n] of Object.entries(DAILY_DAYS)) {
      if (t0 > today - n + 1) { win[w] = null; continue; } // not that old yet
      let hi = -Infinity;
      let lo = Infinity;
      for (let t = Math.max(t0, today - n + 1); t <= today; t++) {
        const i = t - t0;
        if (h[i] != null) hi = Math.max(hi, h[i]);
        if (l[i] != null) lo = Math.min(lo, l[i]);
      }
      win[w] = hi > 0 && lo < Infinity ? [hi, lo] : null;
    }
    const all = [Math.max(...h.filter((x) => x != null)), Math.min(...l.filter((x) => x != null))];
    win.All = all;
    for (const k of Object.keys(win)) if (win[k]) win[k] = [Math.max(win[k][0], price), Math.min(win[k][1], price)].map(sig);
    rows.push({
      id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, rank: c.rank, price: sig(price), source: e.src.kind === 'binance' ? 'Binance' : 'Coinbase',
      since: new Date(t0 * DAY * 1000).toISOString().slice(0, 10), complete: Boolean(e.done), win, ind: { h: e.intra.h, d: closes.length >= 30 ? indicators(closes) : null },
    });
  }
  if (!rows.some((r) => r.id === 'algorand')) return null;
  // Daily closes for the charts: ALGO's whole history with its 50 and 200 day averages, and Bitcoin and Ethereum for comparison.
  const daily = (id) => {
    const e = T.coins[id];
    const row = rows.find((r) => r.id === id);
    if (!e?.d || !row) return null;
    const c = e.d.c.slice();
    c[c.length - 1] = row.price;
    return { t0: e.d.t0, c };
  };
  const algoD = daily('algorand');
  const avg = (c, n) => c.map((_, i) => {
    if (i < n - 1) return null;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) {
      if (c[k] == null) return null;
      s += c[k];
    }
    return sig(s / n);
  });
  const charts = { algo: { ...algoD, sma50: avg(algoD.c, 50), sma200: avg(algoD.c, 200) }, peers: Object.fromEntries(['bitcoin', 'ethereum', 'solana'].map((id) => [id, daily(id)]).filter(([, v]) => v)) };
  return { asOf: Math.max(...Object.values(T.coins).map((x) => x.at ?? 0)), windows: TECH_WINDOWS, rows, charts };
}
