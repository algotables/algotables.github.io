// Folks Finance loans and how close each is to liquidation. A loan is an account (the escrow) opted into one of
// the loan apps, and its local state holds 15 collateral slots and 15 borrow slots:
//   u owner, c collateral pool app IDs, cb collateral balances (in f-tokens), b borrow pool app IDs,
//   bb borrow balances when last updated, l the borrow interest index then, r the stable rate and t when it
//   last changed (t above 0 means a stable-rate borrow); each list is 15 uint64s.
// What each is worth comes from three apps' global state: the loan app (each pool's asset and its collateral and
// borrow factors, 4 decimals), the pool manager (each pool's interest rates and indexes, 14 decimals) and the
// price oracle (each asset's price, 10 decimals per base unit, so a value has 4 decimals of a dollar).
// Health is the loans's collateral times collateral factors over its borrows times borrow factors: below 1 it can be liquidated.
import { IDX, getJSON, spent } from './lib.mjs';
import { encodeAddress } from './apps.mjs';

// Folks Finance's six loan apps (v2).
export const LOAN_APPS = {
  971388781: 'General',
  971388977: 'Stablecoin Efficiency',
  971389489: 'ALGO Efficiency',
  1202382736: 'Ultraswap Up',
  1202382829: 'Ultraswap Down',
  3184333108: 'Algorand Ecosystem',
};

// Assets priced off ALGO, which move with it when ALGO's price does: ALGO, xALGO, tALGO and gALGO.
export const ALGO_LINKED = new Set([0, 1134696561, 2537013734, 793124631]);
export const POOL_MANAGER = 971350278;
export const ORACLE = 1040271396;
const YEAR = 31_536_000;
const SLOTS = 15;
export const MIN_BORROW = 10; // dollars: smaller loans aren't worth liquidating
export const SHOW_BELOW = 1.25; // health: the loans listed
export const KEEP_ROWS = 300;

const hexOf = (b64) => Buffer.from(b64, 'base64').toString('hex');
const u64 = (hex, i) => (hex.length >= (i + 1) * 16 ? BigInt(`0x${hex.slice(i * 16, i * 16 + 16)}`) : 0n);

// An app's global state as { key hex: value hex } (uint values as their number).
export async function globalState(app) {
  const j = await getJSON(`${IDX}/v2/applications/${app}`);
  const out = {};
  for (const { key, value } of j.application?.params?.['global-state'] ?? []) out[hexOf(key)] = value.type === 1 ? hexOf(value.bytes) : value.uint;
  return out;
}

// The pool records the loan app and the pool manager keep in keys 0 to 62, three of 42 bytes each.
function poolRecords(state, idHex) {
  const out = {};
  for (let i = 0; i < 63; i++) {
    const hex = state[i.toString(16).padStart(2, '0')];
    if (typeof hex !== 'string') continue;
    for (let j = 0; j < 3; j++) {
      const r = hex.slice(j * 84, j * 84 + 84);
      if (r.length < 84) continue;
      const id = Number(BigInt(`0x${r.slice(0, idHex)}`));
      if (id) out[id] = r;
    }
  }
  return out;
}
export const loanPools = (state) =>
  Object.fromEntries(Object.entries(poolRecords(state, 16)).map(([id, r]) => [id, { asset: Number(BigInt(`0x${r.slice(16, 32)}`)), cf: parseInt(r.slice(64, 68), 16) / 1e4, bf: parseInt(r.slice(68, 72), 16) / 1e4 }]));
export const poolIndexes = (state) =>
  Object.fromEntries(
    Object.entries(poolRecords(state, 12)).map(([id, r]) => [id, { vbir: Number(BigInt(`0x${r.slice(12, 28)}`)), vbii: Number(BigInt(`0x${r.slice(28, 44)}`)), dir: Number(BigInt(`0x${r.slice(44, 60)}`)), dii: Number(BigInt(`0x${r.slice(60, 76)}`)), lu: parseInt(r.slice(76, 84), 16) }]),
  );
// Prices by asset ID: a key of 8 bytes holding the asset's ID, the price in its first 8 bytes.
export function oraclePrices(state) {
  const out = {};
  for (const [key, hex] of Object.entries(state)) if (key.length === 16 && typeof hex === 'string' && hex.length >= 16) out[Number(BigInt(`0x${key}`))] = Number(BigInt(`0x${hex.slice(0, 16)}`));
  return out;
}

// A loan's local state ({ key: hex }) valued, or null when an asset in it has no price here (an LP token, say).
export function valueLoan(kv, pools, indexes, prices, now) {
  let coll = 0;
  let borrow = 0;
  let eColl = 0;
  let eBorrow = 0;
  const colAssets = [];
  const borAssets = [];
  const fx = { collAlgo: 0, collOther: 0, borAlgo: 0, borOther: 0 }; // effective values, by what moves them
  for (let i = 0; i < SLOTS; i++) {
    const cp = Number(u64(kv.c ?? '', i));
    const cb = u64(kv.cb ?? '', i);
    if (cp && cb) {
      const pool = pools[cp];
      const ix = indexes[cp];
      const price = pool && prices[pool.asset];
      if (!pool || !ix || price == null) return null;
      const dt = Math.max(0, now - ix.lu);
      const value = ((Number(cb) * ix.dii * (1 + (ix.dir / 1e16) * (dt / YEAR))) / 1e14) * price / 1e10 / 1e4;
      coll += value;
      eColl += value * pool.cf;
      fx[ALGO_LINKED.has(pool.asset) ? 'collAlgo' : 'collOther'] += value * pool.cf;
      colAssets.push([pool.asset, value, Math.round((Number(cb) * ix.dii * (1 + (ix.dir / 1e16) * (dt / YEAR))) / 1e14)]);
    }
    const bp = Number(u64(kv.b ?? '', i));
    const bb = u64(kv.bb ?? '', i);
    if (bp && bb) {
      const pool = pools[bp];
      const ix = indexes[bp];
      const price = pool && prices[pool.asset];
      const last = Number(u64(kv.l ?? '', i));
      if (!pool || !ix || price == null || !last) return null;
      const stableSince = Number(u64(kv.t ?? '', i));
      const index = stableSince > 0 ? last * (1 + Number(u64(kv.r ?? '', i)) / 1e16 / YEAR) ** Math.max(0, now - stableSince) : ix.vbii * (1 + ix.vbir / 1e16 / YEAR) ** Math.max(0, now - ix.lu);
      const value = ((Number(bb) * index) / last) * price / 1e10 / 1e4;
      borrow += value;
      eBorrow += value * pool.bf;
      fx[ALGO_LINKED.has(pool.asset) ? 'borAlgo' : 'borOther'] += value * pool.bf;
      borAssets.push([pool.asset, value, Math.round((Number(bb) * index) / last)]);
    }
  }
  return { coll, borrow, health: eBorrow > 0 ? eColl / eBorrow : null, colAssets, borAssets, fx };
}

// How far ALGO's price (and what's priced off it) can fall before this loan can be liquidated, as a fraction, with
// everything else held flat: 0 for a loan that can be now, null when a fall in ALGO doesn't bring it nearer
// (it borrows ALGO against ALGO-priced collateral, or has no ALGO-priced collateral).
export function dropToLiquidation(v) {
  if (v.health == null) return null;
  if (v.health < 1) return 0;
  const { collAlgo, collOther, borAlgo, borOther } = v.fx;
  const slope = collAlgo - borAlgo;
  if (slope <= 0) return null;
  const left = (borOther - collOther) / slope; // the share of ALGO's price that's left when health reaches 1
  return left > 0.01 && left < 1 ? 1 - left : null;
}

export const LADDER = [0.05, 0.1, 0.2, 0.3, 0.5];
export const emptyPositions = () => ({ at: null, apps: {}, rows: [], ladder: [], top: [], debt: 0, owners: {}, byApp: {}, run: null });
export const MIN_OWNED = 1; // dollars of collateral plus borrows before a loan is kept for its owner's account page

// The scan is split by loan app and carried across runs: a run starts with the app read longest ago, or the one it
// was part-way through (its next-page token is kept), reads until its Nodely allowance is used, and saves where it
// got to. Before this, every run began with the same app and the last one was never reached. Each finished app is
// kept whole in `byApp`; the totals the site shows add those up, once every app has been read at least once.
const MIN_GAP = 6 * 3600; // an app read less than this long ago waits, so the allowance goes to other work (a pass is about 100 MB)
const freshRun = (app) => ({
  app: Number(app),
  next: null,
  A: { loans: 0, borrowers: 0, unpriced: 0, borrowed: 0, collateral: 0, below1: 0, below105: 0, below11: 0 },
  ladder: LADDER.map((drop) => ({ drop, loans: 0, debt: 0 })),
  top: [],
  rows: [],
  owners: {},
});

// The totals over every app's last finished read. Until all six have one, the earlier totals stay as they were.
export function aggregatePositions(P) {
  const by = Object.entries(P.byApp ?? {});
  if (by.length < Object.keys(LOAN_APPS).length) return false;
  const merged = {};
  for (const [, r] of by) for (const [who, list] of Object.entries(r.owners ?? {})) (merged[who] ??= []).push(...list);
  P.apps = Object.fromEntries(by.map(([app, r]) => [app, r.A]));
  P.ladder = LADDER.map((drop, i) => ({ drop, loans: by.reduce((t, [, r]) => t + (r.ladder[i]?.loans ?? 0), 0), debt: by.reduce((t, [, r]) => t + (r.ladder[i]?.debt ?? 0), 0) }));
  P.debt = by.reduce((t, [, r]) => t + r.A.borrowed, 0);
  P.top = by.flatMap(([, r]) => r.top).sort((a, b) => b.borrowed - a.borrowed).slice(0, 10);
  P.rows = by.flatMap(([, r]) => r.rows).sort((a, b) => a.health - b.health).slice(0, KEEP_ROWS);
  P.at = Math.min(...by.map(([, r]) => r.at));
  // Owners are rebuilt from the per-app reads every run, so they are not saved a second time.
  Object.defineProperty(P, 'owners', { value: merged, enumerable: false, writable: true, configurable: true });
  return true;
}

// Every loan of every loan app, valued now. The loans worth listing (borrowing at least $10, with health under
// 1.25) are kept, closest to liquidation first.
export async function refreshPositions(P, nowSec, reserveMs) {
  P.byApp ??= {};
  aggregatePositions(P);
  const [oracle, manager] = await Promise.all([globalState(ORACLE), globalState(POOL_MANAGER)]);
  const prices = oraclePrices(oracle);
  const indexes = poolIndexes(manager);
  const all = Object.keys(LOAN_APPS);
  const order = [...all].sort((a, b) => (P.byApp[a]?.at ?? 0) - (P.byApp[b]?.at ?? 0));
  if (P.run) order.unshift(...order.splice(order.indexOf(String(P.run.app)), 1));
  const log = [];
  for (const app of order) {
    if (spent(reserveMs)) break;
    if (P.run?.app !== Number(app) && P.byApp[app]?.at && nowSec - P.byApp[app].at < MIN_GAP) continue;
    const run = P.run?.app === Number(app) ? P.run : freshRun(app);
    const pools = loanPools(await globalState(app));
    const A = run.A;
    let next = run.next;
    let cut = false;
    let pages = 0;
    do {
      const j = await getJSON(`${IDX}/v2/accounts?application-id=${app}&exclude=assets,created-assets,created-apps&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
      pages++;
      for (const a of j.accounts ?? []) {
        const st = (a['apps-local-state'] ?? []).find((l) => l.id === Number(app));
        if (!st) continue;
        const kv = {};
        for (const k of st['key-value'] ?? []) kv[Buffer.from(k.key, 'base64').toString('latin1')] = k.value.bytes ? hexOf(k.value.bytes) : k.value.uint;
        const hasBorrow = kv.bb && !/^0*$/.test(kv.bb);
        const hasColl = kv.cb && !/^0*$/.test(kv.cb);
        if (!hasBorrow && !hasColl) continue;
        const v = valueLoan(kv, pools, indexes, prices, nowSec);
        const who = typeof kv.u === 'string' && kv.u.length === 64 ? encodeAddress(Buffer.from(kv.u, 'hex')) : null;
        // Every loan with something in it, collateral only or borrowing, is kept under its owner for the account pages.
        if (v && who && v.coll + v.borrow >= MIN_OWNED) (run.owners[who] ??= []).push([Number(app), v.colAssets.map(([id, , amount]) => [id, amount]), v.borAssets.map(([id, , amount]) => [id, amount])]);
        if (!hasBorrow) continue;
        A.borrowers++;
        if (!v) {
          A.unpriced++;
          continue;
        }
        if (v.borrow < MIN_BORROW || v.health == null) continue;
        A.loans++;
        run.top.push({ app: Number(app), escrow: a.address, owner: who, borrowed: v.borrow, health: v.health });
        A.borrowed += v.borrow;
        A.collateral += v.coll;
        if (v.health < 1) A.below1++;
        if (v.health < 1.05) A.below105++;
        if (v.health < 1.1) A.below11++;
        const drop = dropToLiquidation(v);
        if (drop != null) for (const step of run.ladder) if (drop <= step.drop) (step.loans++, (step.debt += v.borrow));
        if (v.health < SHOW_BELOW || (drop != null && drop < 0.2)) run.rows.push({ drop, app: Number(app), escrow: a.address, owner: who, collateral: v.coll, borrowed: v.borrow, health: v.health, colAssets: v.colAssets.map(([id]) => id), borAssets: v.borAssets.map(([id]) => id), stable: Number(u64(kv.t ?? '', 0)) > 0 });
      }
      run.top = run.top.sort((a, b) => b.borrowed - a.borrowed).slice(0, 10);
      run.rows = run.rows.sort((a, b) => a.health - b.health).slice(0, KEEP_ROWS);
      next = (j.accounts ?? []).length === 1000 ? j['next-token'] : null;
      run.next = next;
    } while (next && !(cut = spent(reserveMs)));
    if (next) {
      P.run = run; // part-way: the next run carries on from this page
      log.push(`${LOAN_APPS[app]} part-way (${pages} pages)`);
      break;
    }
    P.byApp[app] = { at: nowSec, A: run.A, ladder: run.ladder, top: run.top, rows: run.rows, owners: run.owners };
    if (P.run?.app === Number(app)) P.run = null;
    log.push(`${LOAN_APPS[app]} done (${pages} pages)`);
  }
  const whole = aggregatePositions(P);
  return `${log.join(', ') || 'nothing due'}${whole ? '' : '; totals wait for every app to be read once'}`;
}
