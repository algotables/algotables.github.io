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
import { LOAN_APPS } from './liquidations.mjs';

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
async function globalState(app) {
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
      colAssets.push([pool.asset, value]);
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
      borAssets.push([pool.asset, value]);
    }
  }
  return { coll, borrow, health: eBorrow > 0 ? eColl / eBorrow : null, colAssets, borAssets };
}

export const emptyPositions = () => ({ at: null, apps: {}, rows: [] });

// Every loan of every loan app, valued now: about twenty requests. The loans worth listing (borrowing at
// least $10, with health under 1.25) are kept, closest to liquidation first.
export async function refreshPositions(P, nowSec, reserveMs) {
  const [oracle, manager] = await Promise.all([globalState(ORACLE), globalState(POOL_MANAGER)]);
  const prices = oraclePrices(oracle);
  const indexes = poolIndexes(manager);
  const rows = [];
  const apps = {};
  for (const app of Object.keys(LOAN_APPS)) {
    if (spent(reserveMs)) return `stopped before app ${app}`;
    const pools = loanPools(await globalState(app));
    const A = (apps[app] = { loans: 0, borrowers: 0, unpriced: 0, borrowed: 0, collateral: 0, below1: 0, below105: 0, below11: 0 });
    let next = null;
    do {
      const j = await getJSON(`${IDX}/v2/accounts?application-id=${app}&exclude=assets,created-assets,created-apps&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
      for (const a of j.accounts ?? []) {
        const s = (a['apps-local-state'] ?? []).find((l) => l.id === Number(app));
        if (!s) continue;
        const kv = {};
        for (const k of s['key-value'] ?? []) kv[Buffer.from(k.key, 'base64').toString('latin1')] = k.value.bytes ? hexOf(k.value.bytes) : k.value.uint;
        if (!kv.bb || /^0*$/.test(kv.bb)) continue;
        A.borrowers++;
        const v = valueLoan(kv, pools, indexes, prices, nowSec);
        if (!v) {
          A.unpriced++;
          continue;
        }
        if (v.borrow < MIN_BORROW || v.health == null) continue;
        A.loans++;
        A.borrowed += v.borrow;
        A.collateral += v.coll;
        if (v.health < 1) A.below1++;
        if (v.health < 1.05) A.below105++;
        if (v.health < 1.1) A.below11++;
        if (v.health < SHOW_BELOW) rows.push({ app: Number(app), escrow: a.address, owner: typeof kv.u === 'string' && kv.u.length === 64 ? encodeAddress(Buffer.from(kv.u, 'hex')) : null, collateral: v.coll, borrowed: v.borrow, health: v.health, colAssets: v.colAssets.map(([id]) => id), borAssets: v.borAssets.map(([id]) => id), stable: Number(u64(kv.t ?? '', 0)) > 0 });
      }
      next = (j.accounts ?? []).length === 1000 ? j['next-token'] : null;
    } while (next && !spent(reserveMs));
  }
  P.at = nowSec;
  P.apps = apps;
  P.rows = rows.sort((a, b) => a.health - b.health).slice(0, KEEP_ROWS);
  return `${Object.values(apps).reduce((s, a) => s + a.loans, 0)} loans valued, ${P.rows.length} listed`;
}
