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

// Candles as [time in seconds, low, high, close, dollars traded], oldest first.
export async function candles(src, interval, { limit = 300, before = null, from = null } = {}) {
  const rows = [];
  if (src.kind === 'binance') {
    const i = { '5m': '5m', '1h': '1h', '1d': '1d' }[interval];
    const url = `${BN}/klines?symbol=${src.sym}&interval=${i}&limit=${Math.min(limit, 1000)}${before ? `&endTime=${before * 1000 - 1}` : ''}${from ? `&startTime=${from * 1000}` : ''}`;
    const got = await getJSON(url, { allow: [400, 404] });
    for (const r of Array.isArray(got) ? got : []) rows.push([Math.floor(r[0] / 1000), Number(r[3]), Number(r[2]), Number(r[4]), Number(r[7])]);
  } else {
    const g = { '5m': 300, '1h': 3600, '1d': DAY }[interval];
    const n = Math.min(limit, 300);
    const end = before ?? Math.floor(Date.now() / 1000) + g;
    const start = from ?? end - n * g;
    const iso = (s) => new Date(s * 1000).toISOString().slice(0, 19) + 'Z';
    const got = await getJSON(`${CB}/products/${src.sym}/candles?granularity=${g}&start=${iso(start)}&end=${iso(Math.min(end, start + n * g))}`, { allow: [400, 404] });
    for (const r of Array.isArray(got) ? got : []) rows.push([r[0], r[1], r[2], r[4], Number(r[5]) * Number(r[4])]);
    rows.sort((a, b) => a[0] - b[0]);
  }
  return rows.filter((r) => ok(r[1]) && ok(r[2]) && ok(r[3]));
}

// Daily candles live in arrays from the first day we have: t0 is that day's number. v is dollars traded that day (null
// where the candle came without it, which includes days read before volume was kept).
function mergeDaily(d, rows) {
  const by = new Map();
  if (d) for (let i = 0; i < d.c.length; i++) if (d.c[i] != null) by.set(d.t0 + i, [d.l[i], d.h[i], d.c[i], d.v?.[i] ?? null]);
  for (const r of rows) {
    const t = Math.floor(r[0] / DAY);
    by.set(t, [r[1], r[2], r[3], ok(r[4]) ? r[4] : by.get(t)?.[3] ?? null]);
  }
  if (!by.size) return d;
  const days = [...by.keys()];
  const t0 = Math.min(...days);
  const t1 = Math.max(...days);
  const out = { t0, l: [], h: [], c: [], v: [] };
  for (let t = t0; t <= t1; t++) {
    const v = by.get(t);
    out.l.push(v ? sig(v[0]) : null);
    out.h.push(v ? sig(v[1]) : null);
    out.c.push(v ? sig(v[2]) : null);
    out.v.push(v && v[3] != null ? sig(v[3]) : null);
  }
  return out;
}

const hiLo = (rows) => (rows.length ? [Math.max(...rows.map((r) => r[2])), Math.min(...rows.map((r) => r[1]))] : null);

// Gate.io's daily candles ([time, quote volume, close, high, low, open, …]) as [time, low, high, close, dollars traded], oldest first.
export const gateRows = (got) => (Array.isArray(got) ? got : []).map((r) => [Number(r[0]), Number(r[4]), Number(r[3]), Number(r[2]), Number(r[1])]).filter((r) => ok(r[1]) && ok(r[2]) && ok(r[3])).sort((a, b) => a[0] - b[0]);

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
        e.keep = { w7: h1.length >= 168 ? hiLo(h1.slice(-168)) : null, h: h1.length >= 30 ? { ...indicators(h1.map((r) => r[3])), ...extras(h1.map((r) => r[1]), h1.map((r) => r[2]), h1.map((r) => r[3])), ...(c.id === 'algorand' ? { last: h1.at(-1)[3], past: pastReads(h1.map((r) => r[1]), h1.map((r) => r[2]), h1.map((r) => r[3])) } : {}) } : null };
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
        // Dollars traded in the last 24 hours (288 five-minute candles); kept from the last read when this one is short.
        vol: m5.length >= 280 ? sig(m5.slice(-288).reduce((a, r) => a + (r[4] > 0 ? r[4] : 0), 0)) : (e.intra?.vol ?? null),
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

// Exponential average of a series, seeded with its first value.
const ema = (xs, n) => {
  const k = 2 / (n + 1);
  const out = [xs[0]];
  for (let i = 1; i < xs.length; i++) out.push(xs[i] * k + out[i - 1] * (1 - k));
  return out;
};
// MACD (12, 26, 9): the 12 and 26 close averages' gap, its 9-step average, and the difference between the two.
export function macd(closes) {
  if (closes.length < 35) return null;
  const e12 = ema(closes, 12);
  const e26 = ema(closes, 26);
  const line = e12.map((v, i) => v - e26[i]);
  const signal = ema(line, 9);
  const i = line.length - 1;
  return { line: sig(line[i]), signal: sig(signal[i]), hist: sig(line[i] - signal[i]) };
}
// Average true range (14, Wilder): the typical size of one candle's travel, in price units.
export function atr(lows, highs, closes, n = 14) {
  if (closes.length < n + 1) return null;
  const tr = [];
  for (let i = 1; i < closes.length; i++) tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n;
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return sig(a);
}
// Bollinger bands (20 closes, 2 standard deviations).
export function bollinger(closes, n = 20, k = 2) {
  if (closes.length < n) return null;
  const xs = closes.slice(-n);
  const mid = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mid) ** 2, 0) / n);
  return { mid: sig(mid), up: sig(mid + k * sd), lo: sig(mid - k * sd) };
}
// Weekly candles from the daily ones: 7-day blocks ending today, so the newest week is the one still open.
export function weekly(c, l, h) {
  const out = { c: [], l: [], h: [] };
  for (let end = c.length; end > 0; end -= 7) {
    let lo = Infinity;
    let hi = -Infinity;
    let close = null;
    for (let i = Math.max(0, end - 7); i < end; i++) {
      if (c[i] == null) continue;
      close = c[i];
      lo = Math.min(lo, l[i]);
      hi = Math.max(hi, h[i]);
    }
    if (close == null) continue;
    out.c.unshift(close);
    out.l.unshift(lo);
    out.h.unshift(hi);
  }
  return out;
}
export const extras = (lows, highs, closes) => ({ macd: macd(closes), atr: atr(lows, highs, closes), bb: bollinger(closes) });

// What the page shows: per coin, the high and low over each window and the indicators on hourly and daily candles.
// Plain-word readings of one timeframe's indicators (conditions, not advice). Trend: price against its 50 and 200 averages.
// Momentum: MACD against its signal line, flat when the gap is under a tenth of a typical candle's travel. Stretch: RSI at
// 70 or more (or price above the upper band) or 30 or less (or below the lower band).
export function readTf(ind, price) {
  if (!ind || !(price > 0)) return null;
  const a50 = ind.sma?.[50];
  const a200 = ind.sma?.[200];
  const trend = a50 > 0 && a200 > 0 ? (price > a50 && price > a200 ? 'Up' : price < a50 && price < a200 ? 'Down' : 'Mixed') : null;
  const m = ind.macd;
  const mom = m ? (ind.atr > 0 && Math.abs(m.hist) < 0.1 * ind.atr ? 'Flat' : m.hist > 0 ? 'Rising' : 'Falling') : null;
  const r = ind.rsi;
  const b = ind.bb;
  const stretch = r == null ? null : r >= 70 || (b && price > b.up) ? 'Overbought' : r <= 30 || (b && price < b.lo) ? 'Oversold' : 'Neutral';
  return { trend, mom, stretch };
}
// Whether the timeframes agree: every one with a reading has trend Up and momentum Rising ('Up'), or Down and Falling ('Down');
// anything else is 'Split'. Needs at least two timeframes.
export function lined(read) {
  const tfs = ['h', 'd', 'w'].map((k) => read?.[k]).filter((r) => r?.trend && r?.mom);
  if (tfs.length < 2) return null;
  return tfs.every((r) => r.trend === 'Up' && r.mom === 'Rising') ? 'Up' : tfs.every((r) => r.trend === 'Down' && r.mom === 'Falling') ? 'Down' : 'Split';
}
// The plain words as they stood 1, 2, 3… candles ago (each from only the candles up to then), newest first. It stops
// where there is no longer enough history for every word, so a count that reaches the end is "at least".
export function pastReads(lows, highs, closes, max = 200) {
  const out = [];
  for (let n = closes.length - 1; n >= 35 && out.length < max; n--) {
    const c = closes.slice(0, n);
    const r = readTf({ ...indicators(c), ...extras(lows.slice(0, n), highs.slice(0, n), c) }, c[n - 1]);
    if (!r?.trend) break;
    out.push([r.trend, r.mom, r.stretch]);
  }
  return out;
}
// How many candles in a row (counting the current one) each word has held. `more`: it held as far back as we can see.
export function heldFor(now, past) {
  if (!now || !past?.length) return null;
  return Object.fromEntries(['trend', 'mom', 'stretch'].map((k, i) => {
    if (now[k] == null) return [k, null];
    let n = 0;
    while (n < past.length && past[n][i] === now[k]) n++;
    return [k, { n: n + 1, more: n === past.length }];
  }));
}
// The prices where the price crosses its 50 and 200 averages, low then high: with the newest candle being the price
// itself, price > average exactly when price > the mean of the candles before it.
export function trendLevels(ind, last) {
  const lv = [50, 200].map((n) => (ind?.sma?.[n] > 0 && last > 0 ? (ind.sma[n] * n - last) / (n - 1) : null));
  return lv.every((x) => x > 0) ? [sig(Math.min(...lv)), sig(Math.max(...lv))] : null;
}
export const readActivity = (ratio) => (ratio == null ? null : ratio >= 1.5 ? 'Busy' : ratio <= 0.6 ? 'Quiet' : 'Normal');

// Dollars traded in the last 24 hours, and against the average of the 30 full days before today (null without 10 of them).
function volumeRow(e, day) {
  const v = (e.d.v ?? []).slice(-31, -1).filter((x) => x != null);
  const avg = v.length >= 10 ? v.reduce((a, b) => a + b, 0) / v.length : null;
  return { day: day ?? null, ratio: day > 0 && avg ? sig(day / avg) : null };
}
// The weekly readings need about 35 weeks (MACD) of candles; the averages show only once there are enough weeks.
function wk(e, price) {
  const c = e.d.c.slice();
  c[c.length - 1] = price;
  const w = weekly(c, e.d.l, e.d.h);
  return w.c.length >= 35 ? { ...indicators(w.c), ...extras(w.l, w.h, w.c) } : null;
}
export function buildTech(T, M, nowSec) {
  if (!T?.coins || !M?.coins?.length) return null;
  const rows = [];
  for (const c of M.coins) {
    const e = T.coins[c.id];
    if (!e?.d || !e.intra) continue;
    const price = e.intra.price ?? e.d.c.findLast((x) => x != null);
    if (!(price > 0)) continue;
    const { t0, l, h } = e.d;
    const idx = e.d.c.map((x, i) => (x != null ? i : -1)).filter((i) => i >= 0);
    const closes = idx.map((i) => e.d.c[i]);
    const lows = idx.map((i) => e.d.l[i]);
    const highs = idx.map((i) => e.d.h[i]);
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
      since: new Date(t0 * DAY * 1000).toISOString().slice(0, 10), complete: Boolean(e.done), win, ind: { h: e.intra.h, d: closes.length >= 30 ? { ...indicators(closes), ...extras(lows, highs, closes) } : null, w: wk(e, price) }, vol: volumeRow(e, e.intra.vol), read: null,
    });
  }
  for (const r of rows) r.read = { h: readTf(r.ind.h, r.price), w: readTf(r.ind.w, r.price), d: readTf(r.ind.d, r.price), act: readActivity(r.vol?.ratio ?? null) };
  for (const r of rows) r.read.lined = lined(r.read);
  const algoRow = rows.find((r) => r.id === 'algorand');
  if (!algoRow) return null;
  // ALGO only: how long each word has held and where Trend would change, per timeframe.
  {
    const e = T.coins.algorand;
    const at = e.d.c.map((x, i) => (x != null ? i : -1)).filter((i) => i >= 0);
    const c = at.map((i) => e.d.c[i]);
    c[c.length - 1] = algoRow.price;
    const l = at.map((i) => e.d.l[i]);
    const h = at.map((i) => e.d.h[i]);
    const full = e.d.c.slice();
    full[full.length - 1] = algoRow.price;
    const w = weekly(full, e.d.l, e.d.h);
    const past = { h: e.intra.h?.past, d: pastReads(l, h, c), w: pastReads(w.l, w.h, w.c) };
    algoRow.held = Object.fromEntries(['h', 'd', 'w'].map((k) => [k, heldFor(algoRow.read[k], past[k])]));
    algoRow.levels = { h: trendLevels(algoRow.ind.h, e.intra.h?.last), d: trendLevels(algoRow.ind.d, algoRow.price), w: trendLevels(algoRow.ind.w, algoRow.price) };
    // The hourly history is working data, not something for the published file.
    if (algoRow.ind.h) { const { past: _p, last: _l, ...rest } = algoRow.ind.h; algoRow.ind.h = rest; }
  }
  // Daily closes for the charts: ALGO's whole history with its 50 and 200 day averages, and Bitcoin and Ethereum for comparison.
  const daily = (id) => {
    const e = T.coins[id];
    const row = rows.find((r) => r.id === id);
    if (!e?.d || !row) return null;
    const c = e.d.c.slice();
    c[c.length - 1] = row.price;
    return { t0: e.d.t0, c };
  };
  // ALGO against Bitcoin: each one's change over the same days, from daily closes (today's being the live price).
  const change = (d, n) => {
    if (!d) return null;
    const i = d.c.length - 1 - n;
    return i >= 0 && d.c[i] > 0 && d.c.at(-1) > 0 ? d.c.at(-1) / d.c[i] - 1 : null;
  };
  const algoD = daily('algorand');
  const btcD = daily('bitcoin');
  const versus = [7, 30, 90, 365].map((n) => {
    const a = change(algoD, n);
    const b = change(btcD, n);
    return a == null || b == null ? null : { days: n, algo: sig(a), btc: sig(b), rel: sig((1 + a) / (1 + b) - 1) };
  }).filter(Boolean);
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
  return { asOf: Math.max(...Object.values(T.coins).map((x) => x.at ?? 0)), windows: TECH_WINDOWS, rows, charts, versus, depth: depthRow(T, nowSec), deriv: derivRow(T, nowSec) };
}

// Futures readings for ALGO from OKX's public market data (no key): the funding rate and the open interest of its
// USDT perpetual. OKX limits these to 10 and 20 requests per 2 seconds per address; this makes 2 requests about every
// 15 minutes (under 200 a day, capped at 300 in lib.mjs, one second apart). The open interest is kept hourly for a
// day-on-day change. Readings, not signals; a failed read keeps the last one.
const OKX = 'https://www.okx.com/api/v5/public';
export async function refreshDeriv(T, nowSec) {
  const prev = T.deriv;
  if (prev && nowSec - prev.at < 14 * 60) return 'fresh';
  const inst = 'ALGO-USDT-SWAP';
  const f = await getJSON(`${OKX}/funding-rate?instId=${inst}`, { allow: [400, 404] });
  const o = await getJSON(`${OKX}/open-interest?instId=${inst}`, { allow: [400, 404] });
  const fr = f?.data?.[0];
  const oi = o?.data?.[0];
  const rate = Number(fr?.fundingRate);
  const usd = Number(oi?.oiUsd);
  if (!Number.isFinite(rate) || !ok(usd)) return 'OKX sent nothing usable';
  const hist = (prev?.hist ?? []).slice();
  if (!hist.length || nowSec - hist.at(-1)[0] >= 3600) hist.push([nowSec, sig(usd)]);
  // Liquidations: OKX lists only the latest forced closes, so each read is added to a rolling day (de-duplicated by time and size).
  // A contract is worth oiCcy / oi coins. A failed read of either extra leaves the other readings alone.
  const coinsPer = Number(oi.oiCcy) / Number(oi.oi);
  const liq = (prev?.liq ?? []).filter((x) => x[0] > nowSec - 86400);
  let liqFrom = prev?.liqFrom ?? nowSec;
  try {
    const got = await getJSON(`${OKX}/liquidation-orders?instType=SWAP&uly=ALGO-USDT&state=filled`, { allow: [400, 404] });
    const seen = new Set(liq.map((x) => `${x[0]}:${x[3]}`));
    for (const d of got?.data?.[0]?.details ?? []) {
      const t = Math.floor(Number(d.ts) / 1000);
      const usd = Number(d.sz) * coinsPer * Number(d.bkPx);
      if (!(t > nowSec - 86400) || !ok(usd) || seen.has(`${t}:${sig(usd)}`)) continue;
      const long = d.posSide === 'long' || (d.posSide === 'net' && d.side === 'sell');
      liq.push([t, long ? 'l' : 's', Math.round(usd), sig(usd)]);
      seen.add(`${t}:${sig(usd)}`);
    }
    if (!prev?.liq) liqFrom = nowSec;
  } catch (error) {
    console.log(`  OKX liquidations: ${error.message}`);
  }
  let ls = prev?.ls ?? null;
  try {
    const got = await getJSON(`https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=ALGO&period=1H`, { allow: [400, 404] });
    const r = Number(got?.data?.[0]?.[1]);
    if (ok(r)) ls = sig(r);
  } catch (error) {
    console.log(`  OKX long/short ratio: ${error.message}`);
  }
  T.deriv = { liq, liqFrom, ls, at: nowSec, rate: sig(rate), next: Number.isFinite(Number(fr.nextFundingRate)) && fr.nextFundingRate !== '' ? sig(Number(fr.nextFundingRate)) : null, oiUsd: sig(usd), oiAlgo: sig(Number(oi.oiCcy)), hist: hist.slice(-200) };
  return `funding ${(rate * 100).toFixed(4)}%, open interest $${Math.round(usd)}`;
}
// What the page shows: funding rate (per 8 hours, and yearly), open interest and its change over the last day.
export function derivRow(T, nowSec) {
  const d = T?.deriv;
  if (!d || nowSec - d.at > 6 * 3600) return null;
  const day = d.hist.filter((x) => x[0] <= nowSec - 23 * 3600).at(-1);
  return { rate: d.rate, yearly: sig(d.rate * 3 * 365), next: d.next, oiUsd: d.oiUsd, oiAlgo: d.oiAlgo, oiChange: day && day[1] > 0 ? sig(d.oiUsd / day[1] - 1) : null, at: d.at,
    // Longs and shorts liquidated in the day, with the hours the watch has covered (up to 24); long/short is the share of accounts long.
    liqLong: (d.liq ?? []).filter((x) => x[1] === 'l').reduce((a, x) => a + x[2], 0), liqShort: (d.liq ?? []).filter((x) => x[1] === 's').reduce((a, x) => a + x[2], 0), liqHours: Math.min(24, Math.floor((nowSec - (d.liqFrom ?? nowSec)) / 3600)),
    ls: d.ls ?? null };
}

// Order book depth for ALGO: the dollars resting within 1% and 2% of the middle price, buy side and sell side, on Binance and
// on OKX (each one public request about every 30 minutes; Binance's depth call with 100 levels weighs 5 of its 6,000 a minute).
// Both books are measured, not modelled. A failed read keeps the last one.
export function depthWithin(bids, asks, pcts = [0.01, 0.02]) {
  const b = bids.map((r) => [Number(r[0]), Number(r[1])]).filter((r) => ok(r[0]) && ok(r[1]));
  const a = asks.map((r) => [Number(r[0]), Number(r[1])]).filter((r) => ok(r[0]) && ok(r[1]));
  if (!b.length || !a.length) return null;
  const mid = (Math.max(...b.map((r) => r[0])) + Math.min(...a.map((r) => r[0]))) / 2;
  const sum = (list, ok2) => Math.round(list.filter(ok2).reduce((x, r) => x + r[0] * r[1], 0));
  // The book must reach the widest band, or its total would be short.
  const reachB = Math.min(...b.map((r) => r[0]));
  const reachA = Math.max(...a.map((r) => r[0]));
  return Object.fromEntries(pcts.map((p) => [String(p * 100), reachB <= mid * (1 - p) && reachA >= mid * (1 + p) ? { bid: sum(b, (r) => r[0] >= mid * (1 - p)), ask: sum(a, (r) => r[0] <= mid * (1 + p)) } : null]));
}
export async function refreshDepth(T, nowSec) {
  const prev = T.depth;
  if (prev && nowSec - prev.at < 29 * 60) return 'fresh';
  const out = { at: nowSec, binance: prev?.binance ?? null, okx: prev?.okx ?? null };
  try {
    const got = await getJSON(`${BN}/depth?symbol=ALGOUSDT&limit=100`, { allow: [400, 404] });
    if (Array.isArray(got?.bids)) out.binance = depthWithin(got.bids, got.asks);
  } catch (error) {
    console.log(`  Binance depth: ${error.message}`);
  }
  try {
    const got = await getJSON('https://www.okx.com/api/v5/market/books?instId=ALGO-USDT&sz=100', { allow: [400, 404] });
    const bk = got?.data?.[0];
    if (Array.isArray(bk?.bids)) out.okx = depthWithin(bk.bids, bk.asks);
  } catch (error) {
    console.log(`  OKX depth: ${error.message}`);
  }
  T.depth = out;
  return `Binance ${out.binance?.['1'] ? `$${out.binance['1'].bid} bids / $${out.binance['1'].ask} asks within 1%` : 'none'}`;
}
export const depthRow = (T, nowSec) => (T?.depth && nowSec - T.depth.at < 6 * 3600 && (T.depth.binance || T.depth.okx) ? { binance: T.depth.binance, okx: T.depth.okx, at: T.depth.at } : null);
