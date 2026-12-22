// Markets: how ALGO's price has moved against the other large coins over a day, week, month, 90 days, 180 days and a year.
// The list is the largest coins by market cap on CoinGecko, minus stablecoins, tokenised funds and wrapped or staked
// copies of other coins, plus a fixed list of coins always shown (WANTED), with ALGO always included. 24h, 7d, 30d and 1y come from CoinGecko's markets list in one request; 90d and
// 180d from each coin's daily prices, a few coins per run so the free limits are kept. 2y, 3y and 5y come from Coinbase's
// public daily candles (the day's opening price), with the days it lacks from Binance's and then KuCoin's; a coin
// younger than a window shows a dash.
import { getJSON, sleep, outOfTime } from './lib.mjs';

export const COUNT = 0; // coins taken from the top by market cap, before the chosen list (none: the list is chosen by hand)
export const WINDOWS = [
  ['1h', 1 / 24],
  ['24h', 1],
  ['7d', 7],
  ['30d', 30],
  ['90d', 90],
  ['180d', 180],
  ['1y', 365],
  ['2y', 730],
  ['3y', 1095],
  ['5y', 1825],
];
const LONG = new Set(['2y', '3y', '5y']); // from Coinbase's daily candles, for the coins it trades
const FROM_LIST = { '1h': 'price_change_percentage_1h_in_currency', '24h': 'price_change_percentage_24h_in_currency', '7d': 'price_change_percentage_7d_in_currency', '30d': 'price_change_percentage_30d_in_currency', '1y': 'price_change_percentage_1y_in_currency' };
export const HISTORY_PER_RUN = 4;
export const MIN_RANKED = 20; // coins with a figure before ALGO's place in a window is shown
const HISTORY_GAP_MS = 10_000; // CoinGecko's keyless limit is a few requests a minute and answered 429 at 7 s apart on Dec 19; the host gap in lib.mjs is the same 10 s
const FRESH_SEC = 20 * 3600; // a coin's daily prices are read again after this

// A coin that is a copy of another's price rather than its own: a stablecoin, or a wrapped, staked or bridged coin.
const COPY = /\b(wrapped|staked|bridged|restaked|liquid staking|peg(ged)?)\b|^w(bt?c|eth|steth|eeth)$|^(wbtc|weth|steth|wsteth|weeth|cbbtc|cbeth|reth|usde|susde)$/i;
export function isCopy(c) {
  const price = c.current_price;
  const stable = price >= 0.95 && price <= 1.05 && Math.abs(c.price_change_percentage_30d_in_currency ?? 0) < 2 && Math.abs(c.price_change_percentage_1y_in_currency ?? 0) < 6;
  return stable || COPY.test(c.name ?? '') || COPY.test(c.symbol ?? '') || COPY.test(c.id ?? '');
}

// Tokenised funds and other dollar-yield or gold wrappers that sit among the big coins without being coins.
const FUND = /treasury|yield|overnight|money market|tokenized|tokenised|\bfund\b/i;
export const isFund = (c) => FUND.test(c.name ?? '') || FUND.test(c.id ?? '') || ['hashnote-usyc', 'ondo-us-dollar-yield'].includes(c.id);

// The coins shown: blockchains that compete with Algorand or serve as benchmarks, chosen by hand ([symbol, a word of the
// name]; the largest coin that matches both is used), plus ALGO. Meme coins, exchange tokens, gold and tokenised funds are
// left out on purpose.
export const WANTED = [
  ['btc', 'bitcoin'], ['eth', 'ethereum'], ['bnb', 'bnb'], ['sol', 'solana'], ['xrp', 'xrp'], ['trx', 'tron'], ['ada', 'cardano'],
  ['avax', 'avalanche'], ['sui', 'sui'], ['xlm', 'stellar'], ['hbar', 'hedera'], ['near', 'near'], ['dot', 'polkadot'], ['atom', 'cosmos'],
  ['xtz', 'tezos'], ['icp', 'internet computer'], ['vet', 'vechain'], ['flr', 'flare'], ['kas', 'kaspa'], ['sei', 'sei'], ['zec', 'zcash'],
  ['xmr', 'monero'], ['ltc', 'litecoin'], ['bch', 'bitcoin cash'], ['etc', 'ethereum classic'], ['cro', 'cronos'], ['kcs', 'kucoin'],
  ['hype', 'hyperliquid'], ['wld', 'worldcoin'], ['pol', ''], ['doge', 'dogecoin'], ['cc', 'canton'], ['gram', 'gram'], ['night', 'midnight'],
  ['mon', 'monad'], ['apt', 'aptos'], ['egld', 'multiversx'], ['flow', 'flow'], ['inj', 'injective'], ['s', 'sonic'], ['mnt', 'mantle'],
];
// Coins that can sit below CoinGecko's top 250, asked for by id.
const EXTRA_IDS = ['elrond-erd-2', 'multiversx', 'flow'];
const wantedCoins = (own) => WANTED.map(([symbol, word]) => own.find((c) => c.symbol?.toLowerCase() === symbol && (c.name ?? '').toLowerCase().includes(word))).filter(Boolean);

// The first COUNT coins that are their own, in market cap order (funds dropped, not replaced), then the coins we always
// show that aren't among them, then ALGO if it isn't there yet.
export function pickCoins(list, count = COUNT) {
  const own = list.filter((c) => c.current_price > 0 && c.market_cap > 0 && !isCopy(c));
  const top = own.slice(0, count).filter((c) => !isFund(c));
  const picked = [...top, ...wantedCoins(own.filter((c) => !isFund(c))).filter((c) => !top.includes(c))];
  const algo = own.find((c) => c.id === 'algorand');
  const all = algo && !picked.includes(algo) ? [...picked, algo] : picked;
  return all.sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9));
}

export const emptyMarkets = () => ({ at: null, coins: [], series: {} });

const dayOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

export async function refreshMarkets(M, nowSec, reserveMs) {
  // The list is read about hourly; the daily prices a few coins every run until they are all fresh.
  if (!M.at || nowSec - M.at >= 50 * 60 || !M.coins.length || M.v !== 4) {
    M.v = 4; // the list of coins changed: read it again straight away
    const list = await getJSON('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=1h,24h,7d,30d,1y');
    const all = Array.isArray(list) ? [...list] : [];
    // A coin we show can sit below the top 250: ask for it by its CoinGecko id.
    try {
      const extra = await getJSON(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${EXTRA_IDS.join(',')}&price_change_percentage=1h,24h,7d,30d,1y`);
      if (Array.isArray(extra)) all.push(...extra.filter((c) => !all.some((x) => x.id === c.id)));
    } catch { /* the rest of the list is still good */ }
    const coins = pickCoins(all);
    if (coins.length < 20 || !coins.some((c) => c.id === 'algorand')) throw new Error(`CoinGecko's list gave ${coins.length} usable coins`);
    M.at = nowSec;
    M.coins = coins.map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, price: c.current_price, cap: c.market_cap, rank: c.market_cap_rank, change: Object.fromEntries(Object.entries(FROM_LIST).map(([w, k]) => [w, typeof c[k] === 'number' ? c[k] / 100 : null])) }));
  }
  // Daily prices for 90d and 180d: the stalest few coins each run.
  const ids = new Set(M.coins.map((c) => c.id));
  for (const id of Object.keys(M.series)) if (!ids.has(id)) delete M.series[id];
  for (const id of Object.keys(M.long ?? {})) if (!ids.has(id)) delete M.long[id];
  const due = M.coins.map((c) => c.id).filter((id) => !M.series[id] || nowSec - M.series[id].at > FRESH_SEC).sort((a, b) => (M.series[a]?.at ?? 0) - (M.series[b]?.at ?? 0));
  let read = 0;
  for (const id of due.slice(0, HISTORY_PER_RUN)) {
    if (outOfTime(reserveMs)) break;
    if (read++) await sleep(HISTORY_GAP_MS);
    try {
      const j = await getJSON(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=365&interval=daily`);
      const days = {};
      for (const [ms, p] of j?.prices ?? []) if (p > 0) days[dayOf(ms / 1000)] = p;
      if (Object.keys(days).length >= 300) M.series[id] = { at: nowSec, days };
    } catch (error) {
      if (!M.series[id]) M.series[id] = { at: nowSec - FRESH_SEC + 3600, days: {} }; // retry within the hour
      console.log(`  ${id}: ${error.message}`);
    }
  }
  const long = await refreshLong(M, nowSec, reserveMs);
  const more = await refreshLongMore(M, nowSec, reserveMs);
  keepLong(M, nowSec);
  return `${long}, ${more}; ${M.coins.length} coins listed, ${Object.values(M.series).filter((s) => Object.keys(s.days).length).length} with daily prices, ${read} read now`;
}

// Coinbase's daily candles for 2 to 5 years back, a few coins a run, once each (those days never change). A coin counts
// as the same one only if Coinbase's price a year ago is within a third of CoinGecko's, since symbols can collide.
const CB = 'https://api.exchange.coinbase.com';
export const LONG_PER_RUN = 8;
const LONG_FROM_DAYS = 1830; // a little past 5 years
const LONG_TO_DAYS = 360; // a little short of a year, to compare with CoinGecko's price a year ago
export async function refreshLong(M, nowSec, reserveMs) {
  M.long ??= {};
  if (!M.cb || nowSec - M.cb.at > 86400) {
    const products = await getJSON(`${CB}/products`);
    const bases = (Array.isArray(products) ? products : []).filter((x) => x.quote_currency === 'USD' && x.status === 'online' && !x.trading_disabled).map((x) => x.base_currency);
    if (bases.length < 50) throw new Error(`Coinbase listed ${bases.length} USD markets`);
    M.cb = { at: nowSec, bases };
  }
  const have = new Set(M.cb.bases);
  const ids = M.coins.filter((c) => have.has(c.symbol.toUpperCase()) ? !M.long[c.id] || (M.long[c.id].none && nowSec - M.long[c.id].at > 30 * 86400) : false);
  let read = 0;
  for (const c of ids.slice(0, LONG_PER_RUN)) {
    if (outOfTime(reserveMs)) break;
    read++;
    const days = {};
    try {
      for (let from = LONG_FROM_DAYS; from > LONG_TO_DAYS; from -= 299) {
        const start = new Date((nowSec - from * 86400) * 1000).toISOString().slice(0, 10);
        const end = new Date((nowSec - Math.max(LONG_TO_DAYS, from - 299) * 86400) * 1000).toISOString().slice(0, 10);
        const rows = await getJSON(`${CB}/products/${c.symbol.toUpperCase()}-USD/candles?granularity=86400&start=${start}T00:00:00Z&end=${end}T00:00:00Z`, { allow: [404] });
        for (const r of Array.isArray(rows) ? rows : []) if (r[3] > 0) days[dayOf(r[0])] = r[3];
        await sleep(200);
      }
    } catch (error) {
      console.log(`  ${c.id} on Coinbase: ${error.message}`);
      continue; // tried again next run
    }
    const check = M.series[c.id]?.days?.[dayOf(nowSec - 365 * 86400)];
    const there = days[dayOf(nowSec - 365 * 86400)];
    const same = !check || !there || (there / check > 0.75 && there / check < 1.33);
    M.long[c.id] = Object.keys(days).length && same ? { at: nowSec, days } : { at: nowSec, days: {}, none: true };
  }
  return `${Object.values(M.long).filter((x) => !x.none).length} coins with long history on Coinbase (${read} read now)`;
}

// Where Coinbase's history of a coin stops short, or it has none: the missing days from another exchange. Once a coin.
const BN = 'https://data-api.binance.vision/api/v3/klines';
const KC = 'https://api.kucoin.com/api/v1/market/candles';
export const MORE_PER_RUN = 6;
const ALIASES = { gram: ['GRAM', 'TON'] }; // renamed: its older days are under the old ticker
const dayStart = (sec) => Math.floor(sec / 86400) * 86400;
const SOURCES = [
  async (symbol, from, to) => {
    const days = {};
    for (let start = from; start < to; start += 1000 * 86400) {
      const rows = await getJSON(`${BN}?symbol=${symbol}USDT&interval=1d&startTime=${start * 1000}&endTime=${Math.min(to, start + 999 * 86400) * 1000}&limit=1000`, { allow: [400] });
      if (!Array.isArray(rows)) break; // no such market
      for (const r of rows) if (Number(r[1]) > 0) days[dayOf(r[0] / 1000)] = Number(r[1]);
    }
    return days;
  },
  async (symbol, from, to) => {
    const days = {};
    const j = await getJSON(`${KC}?type=1day&symbol=${symbol}-USDT&startAt=${from}&endAt=${to}`, { allow: [400, 404] });
    for (const r of j?.data ?? []) if (Number(r[1]) > 0) days[dayOf(Number(r[0]))] = Number(r[1]);
    return days;
  },
];
// Two coins can share a symbol: another exchange's days count only if they agree with CoinGecko's where the two overlap.
const agrees = (days, ref) => {
  const both = Object.keys(days).filter((d) => ref[d] > 0);
  return both.length > 0 && both.every((d) => days[d] / ref[d] > 0.75 && days[d] / ref[d] < 1.33);
};
export async function refreshLongMore(M, nowSec, reserveMs) {
  M.long ??= {};
  const onCoinbase = new Set(M.cb?.bases ?? []);
  const oldest = dayOf(nowSec - 1825 * 86400);
  // A coin without a price a year ago is younger than every window here, and one Coinbase hasn't been asked about waits.
  const due = M.coins.filter((c) => {
    const have = M.long[c.id];
    if (have?.more || have?.days?.[oldest]) return false;
    if (have?.failedAt > nowSec - 86400) return false; // an exchange that refused or failed isn't asked again for a day
    if (!have && onCoinbase.has(c.symbol.toUpperCase())) return false;
    return Object.keys(M.series[c.id]?.days ?? {}).some((d) => d <= dayOf(nowSec - 355 * 86400));
  });
  let read = 0;
  for (const c of due.slice(0, MORE_PER_RUN)) {
    if (outOfTime(reserveMs)) break;
    const entry = M.long[c.id] ?? { at: nowSec, days: {} };
    const ref = M.series[c.id].days;
    try {
      for (const source of SOURCES) {
        for (const symbol of ALIASES[c.symbol.toLowerCase()] ?? [c.symbol.toUpperCase()]) {
          if (entry.days[oldest]) break;
          const days = await source(symbol, dayStart(nowSec) - LONG_FROM_DAYS * 86400, dayStart(nowSec) - 345 * 86400);
          if (agrees(days, ref)) entry.days = { ...days, ...entry.days };
        }
      }
    } catch (error) {
      console.log(`  ${c.id}, older days: ${error.message}`);
      M.long[c.id] = { ...entry, failedAt: nowSec };
      continue;
    }
    read++;
    M.long[c.id] = { at: entry.at, days: entry.days, more: true, ...(Object.keys(entry.days).length ? {} : { none: true }) };
  }
  return `${read} filled from other exchanges, ${due.length - read} to go`;
}

// Days pass out of CoinGecko's year and into the long windows: they are added to what was read once.
export function keepLong(M, nowSec) {
  const edge = dayOf(nowSec - 345 * 86400);
  for (const [id, entry] of Object.entries(M.long ?? {})) {
    if (entry.none) continue;
    for (const [d, p] of Object.entries(M.series[id]?.days ?? {})) if (d <= edge) entry.days[d] ??= p;
  }
}

// A coin's change over `n` days from its daily prices: now against the price at the start of the day n days back.
export function changeFromDays(days, price, n, nowSec) {
  if (n < 1) return null; // an hour isn't in a daily series
  const then = days?.[dayOf(nowSec - n * 86400)];
  return then > 0 && price > 0 ? price / then - 1 : null;
}

// Rows in market cap order, each with its changes in USD and against BTC, and ALGO's rank in each window.
export function buildMarkets(M, nowSec) {
  if (!M?.at || !M.coins.length) return null;
  const btc = M.coins.find((c) => c.id === 'bitcoin');
  const rows = M.coins.map((c) => {
    const usd = {};
    for (const [w, n] of WINDOWS) usd[w] = c.change[w] ?? changeFromDays(LONG.has(w) ? M.long?.[c.id]?.days : M.series[c.id]?.days, c.price, n, nowSec);
    return { id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, price: c.price, cap: c.cap, rank: c.rank, usd };
  });
  const btcRow = rows.find((r) => r.id === 'bitcoin');
  for (const r of rows) {
    r.btc = {};
    for (const [w] of WINDOWS) r.btc[w] = r.usd[w] != null && btcRow?.usd[w] != null ? (1 + r.usd[w]) / (1 + btcRow.usd[w]) - 1 : null;
  }
  const algo = rows.find((r) => r.id === 'algorand');
  const standing = {};
  for (const [w] of WINDOWS) {
    const have = rows.filter((r) => r.usd[w] != null);
    const better = algo?.usd[w] != null && have.length >= MIN_RANKED ? have.filter((r) => r.usd[w] > algo.usd[w]).length : null;
    standing[w] = better == null ? null : { rank: better + 1, of: have.length, beaten: have.length - 1 - better };
  }
  return { asOf: M.at, windows: WINDOWS.map(([w]) => w), rows, standing, btc: Boolean(btc) };
}
