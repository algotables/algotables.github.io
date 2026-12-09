// Liquidations on Folks Finance (v2), the largest lender on Algorand. A liquidation is a call to one of its
// loan apps with the ABI method
//   liquidate(appl,txn,account,account,asset,asset,uint64,bool,application,application,application,application)void
// whose 4-byte selector is 4a5e7f23. The arguments name the loan's escrow account (the borrower's
// position), the borrowed asset and the collateral's f-token; the transaction just before the call in
// the group is the liquidator's repayment, and the call's inner transactions pay the collateral
// seized (an f-token) to the liquidator, and a protocol fee to the reserve.
import { IDX, getJSON, spent } from './lib.mjs';

export const SELECTOR = 'Sl5/Iw=='; // 4a5e7f23, base64
export const LOAN_APPS = {
  971388781: 'General',
  971388977: 'Stablecoin Efficiency',
  971389489: 'ALGO Efficiency',
  1202382736: 'Ultraswap Up',
  1202382829: 'Ultraswap Down',
  3184333108: 'Algorand Ecosystem',
};
export const KEEP_DAYS = 365;
const CHUNK = 400_000; // rounds a query span while walking history
const ROUND_SEC = 2.85;
const MAX_EVENTS = 50_000;
const DAY = 86_400;

export const emptyLiquidations = () => ({ fwd: null, back: null, events: [], names: {}, checked: 0 });

// An event is [round, time, loan app, liquidator, escrow, repaid asset, repaid, collateral f-token, collateral, fee, tx id].
// Asset 0 is ALGO.
const argIndex = (b64) => {
  const buf = Buffer.from(b64, 'base64');
  return buf.length ? buf[buf.length - 1] : 0;
};

// One liquidate call (from the indexer) and the transaction before it in its group (or null) as an event,
// or null when the call isn't one that completed as expected.
export function decodeLiquidation(t, pre) {
  const call = t['application-transaction'];
  const args = call?.['application-args'];
  if (!args || args[0] !== SELECTOR || args.length < 6) return null;
  const idx = (i) => argIndex(args[i]);
  const accounts = call.accounts ?? [];
  const assets = call['foreign-assets'] ?? [];
  const escrowAt = idx(1);
  const escrow = escrowAt === 0 ? t.sender : accounts[escrowAt - 1];
  const borrowed = assets[idx(3)];
  const fToken = assets[idx(4)];
  if (!escrow || borrowed == null || fToken == null) return null;
  let repaid = null;
  if (pre?.['tx-type'] === 'pay' && borrowed === 0) repaid = pre['payment-transaction'].amount;
  else if (pre?.['tx-type'] === 'axfer' && pre['asset-transfer-transaction']['asset-id'] === borrowed) repaid = pre['asset-transfer-transaction'].amount;
  if (repaid == null) return null;
  let seized = 0;
  let fee = 0;
  for (const i of t['inner-txns'] ?? []) {
    const a = i['asset-transfer-transaction'];
    if (i['tx-type'] !== 'axfer' || a?.['asset-id'] !== fToken) continue;
    if (a.receiver === t.sender) seized += a.amount;
    else fee += a.amount;
  }
  return [t['confirmed-round'], t['round-time'], call['application-id'], t.sender, escrow, borrowed, repaid, fToken, seized, fee, t.id];
}

// Every liquidate call of one loan app in a span of rounds, decoded. The repayment is looked up in the
// liquidator's own transactions of that round: the one just before the call in the same group.
async function eventsIn(app, minRound, maxRound) {
  const out = [];
  let next = null;
  do {
    const j = await getJSON(`${IDX}/v2/transactions?application-id=${app}&tx-type=appl&min-round=${minRound}&max-round=${maxRound}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    const txns = j.transactions ?? [];
    for (const t of txns) {
      if (t['application-transaction']?.['application-args']?.[0] !== SELECTOR) continue;
      const round = t['confirmed-round'];
      const near = await getJSON(`${IDX}/v2/transactions?address=${t.sender}&min-round=${round}&max-round=${round}&limit=100`);
      const want = t['intra-round-offset'] - 1;
      const pre = (near.transactions ?? []).find((x) => x.group === t.group && x['intra-round-offset'] === want) ?? null;
      const event = decodeLiquidation(t, pre);
      if (event) out.push(event);
    }
    next = txns.length === 1000 ? j['next-token'] : null;
  } while (next);
  return out;
}

const add = (L, events) => {
  const seen = new Set(L.events.map((e) => e[10]));
  for (const e of events) if (!seen.has(e[10])) L.events.push(e);
};

// New rounds each run, then history back to about a year before the tip, a few hundred thousand rounds at a
// time, newest first.
export async function refreshLiquidations(L, tip, nowSec, reserveMs, until = Infinity) {
  const floor = Math.max(1, tip - Math.round((KEEP_DAYS * DAY) / ROUND_SEC));
  if (L.fwd == null) {
    L.fwd = tip;
    L.back = tip + 1;
  }
  const before = L.events.length;
  while (L.fwd < tip && !spent(reserveMs)) {
    const to = Math.min(tip, L.fwd + CHUNK);
    for (const app of Object.keys(LOAN_APPS)) add(L, await eventsIn(app, L.fwd + 1, to));
    L.fwd = to;
  }
  while (L.back > floor && !spent(reserveMs) && Date.now() < until) {
    const from = Math.max(floor, L.back - CHUNK);
    for (const app of Object.keys(LOAN_APPS)) add(L, await eventsIn(app, from, L.back - 1));
    L.back = from;
  }
  const cutoff = nowSec - KEEP_DAYS * DAY;
  L.events = L.events.filter((e) => e[1] >= cutoff).sort((a, b) => a[0] - b[0]).slice(-MAX_EVENTS);
  return `${L.events.length} liquidations (${L.events.length - before} new), history ${L.back <= floor ? 'complete' : `back to round ${L.back}`}`;
}

export const liquidationsDone = (L, tip) => L.back != null && L.back <= Math.max(1, tip - Math.round((KEEP_DAYS * DAY) / ROUND_SEC));

// Names and decimals of the assets involved (ALGO is 0, 6 decimals), looked up once each.
export async function refreshLiquidationAssets(L, nowSec, max, reserveMs, extra = []) {
  L.names ??= {};
  const ids = new Set();
  for (const e of L.events) {
    ids.add(e[5]);
    ids.add(e[7]);
  }
  for (const id of extra) ids.add(id);
  let looked = 0;
  for (const id of ids) {
    if (id === 0 || L.names[id] || spent(reserveMs) || looked >= max) continue;
    const j = await getJSON(`${IDX}/v2/assets/${id}`, { allow: [404] });
    looked++;
    const p = j?.asset?.params;
    L.names[id] = { u: p?.['unit-name'] ?? null, n: p?.name ?? null, d: p?.decimals ?? null };
  }
  return `${looked} assets named`;
}

const WINDOWS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY, '1y': 365 * DAY };
export const LIQ_WINDOWS = Object.keys(WINDOWS);

export function buildLiquidations(L, nowSec, price = {}, P = null) {
  if (!L || L.fwd == null) return null;
  const nameOf = (id) => (id === 0 ? 'ALGO' : L.names?.[id]?.u ?? L.names?.[id]?.n ?? `asset ${id}`);
  const amountOf = (id, base) => base / 10 ** (id === 0 ? 6 : L.names?.[id]?.d ?? 6);
  // ALGO and USDC have a dollar price; the rest are counted but not valued.
  const usd = (id, amount) => (id === 0 ? (price.usd ? amount * price.usd : null) : id === 31566704 ? amount : null);
  const rows = L.events
    .slice()
    .sort((a, b) => b[0] - a[0])
    .map(([round, time, app, liquidator, escrow, asset, repaid, fToken, seized, fee, id]) => {
      const amount = amountOf(asset, repaid);
      return { round, time, lender: LOAN_APPS[app] ?? `app ${app}`, app: Number(app), liquidator, escrow, asset, assetName: nameOf(asset), assetUnit: L.names?.[asset]?.u ?? null, assetFull: L.names?.[asset]?.n ?? null, repaid: amount, usd: usd(asset, amount), collateral: fToken, collateralName: nameOf(fToken), collateralUnit: L.names?.[fToken]?.u ?? null, collateralFull: L.names?.[fToken]?.n ?? null, seized: amountOf(fToken, seized), fee: amountOf(fToken, fee), tx: id };
    });
  const windows = {};
  for (const [w, span] of Object.entries(WINDOWS)) {
    const inside = rows.filter((r) => r.time >= nowSec - span);
    const byLender = {};
    const byAsset = {};
    const byLiquidator = {};
    for (const r of inside) {
      const b = (byLiquidator[r.liquidator] ??= { liquidator: r.liquidator, count: 0, escrows: new Set(), usd: 0, valued: true });
      b.count++;
      b.escrows.add(r.escrow);
      if (r.usd == null) b.valued = false;
      else b.usd += r.usd;
      byLender[r.app] = (byLender[r.app] ?? 0) + 1;
      const a = (byAsset[r.assetName] ??= { asset: r.assetName, id: r.asset, unit: r.assetUnit, name: r.assetFull, count: 0, repaid: 0, usd: 0, valued: true });
      a.count++;
      a.repaid += r.repaid;
      if (r.usd == null) a.valued = false;
      else a.usd += r.usd;
    }
    windows[w] = {
      count: inside.length,
      escrows: new Set(inside.map((r) => r.escrow)).size,
      liquidators: new Set(inside.map((r) => r.liquidator)).size,
      top: Object.values(byLiquidator).sort((a, b) => b.count - a.count || b.usd - a.usd).slice(0, 20).map((b) => ({ liquidator: b.liquidator, count: b.count, escrows: b.escrows.size, usd: b.usd, valued: b.valued, share: inside.length ? b.count / inside.length : 0 })),
      topShare: inside.length ? Object.values(byLiquidator).sort((a, b) => b.count - a.count).slice(0, 3).reduce((t, b) => t + b.count, 0) / inside.length : 0,
      lenders: Object.entries(byLender).map(([app, count]) => ({ app: Number(app), lender: LOAN_APPS[app] ?? `app ${app}`, count })).sort((a, b) => b.count - a.count),
      assets: Object.values(byAsset).sort((a, b) => b.count - a.count),
      usd: inside.reduce((s, r) => s + (r.usd ?? 0), 0),
      valued: inside.filter((r) => r.usd != null).length,
    };
  }
  const dayOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
  const perDay = {};
  for (const r of rows) perDay[dayOf(r.time)] = (perDay[dayOf(r.time)] ?? 0) + 1;
  const daily = Object.entries(perDay).sort().map(([day, count]) => ({ day, count, algo: price?.days?.[day] ?? null }));
  // Every UTC day of the last year (empty days too), for the chart against ALGO's price.
  const series = [];
  for (let t = nowSec - 364 * 86400; t <= nowSec; t += 86400) {
    const day = dayOf(t);
    series.push({ day, count: perDay[day] ?? 0, algo: price?.days?.[day] ?? (day === dayOf(nowSec) ? price?.usd ?? null : null), partial: day === dayOf(nowSec) });
  }
  // Loans close to liquidation, from positions.mjs: each one with its assets named.
  const positions = P?.at
    ? {
        asOf: P.at,
        ladder: P.ladder ?? [],
        algo: price.usd ?? null,
        apps: Object.entries(P.apps).map(([app, a]) => ({ app: Number(app), lender: LOAN_APPS[app] ?? `app ${app}`, ...a })),
        rows: P.rows.map((r) => ({
          ...r,
          lender: LOAN_APPS[r.app] ?? `app ${r.app}`,
          colList: r.colAssets.map((id) => ({ id, name: L.names?.[id]?.n ?? null, unit: id === 0 ? 'ALGO' : L.names?.[id]?.u ?? null })),
          borList: r.borAssets.map((id) => ({ id, name: L.names?.[id]?.n ?? null, unit: id === 0 ? 'ALGO' : L.names?.[id]?.u ?? null })),
        })),
      }
    : null;
  return { asOf: nowSec, rows, windows, daily, series, from: rows.at(-1)?.time ?? null, positions };
}
