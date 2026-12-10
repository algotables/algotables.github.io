// ALGO in the burn address: its own balance plus the ALGO inside the Tinyman V2 liquidity tokens paired with ALGO
// that were sent there (like AsaStats counts it). A V2 pool's account holds the unissued share of its liquidity token
// and keeps the pool's state (both reserves, the issued liquidity tokens) in local state of Tinyman's validator app,
// so a liquidity token's share of the pool is what was burned divided by what was issued.
import { spent, getJSON, sleep, ALGOD, IDX } from './lib.mjs';
import { BURN } from './tokens.mjs';

export const VALIDATOR = 1002541853;
const PER_RUN = 20; // pools read per run, a second apart
const FRESH_SEC = 24 * 3600;
export const emptyBurnPools = () => ({ algo: null, pools: {} });

// A Tinyman V2 liquidity token with ALGO on one side: "TinymanPool2.0 ALGO-X" or "TinymanPool2.0 X-ALGO".
export const isAlgoPool = (name, unit) => unit === 'TMPOOL2' && /^TinymanPool2\.0 (ALGO-|.+-ALGO$)/.test(name ?? '');

// The pool's local state, decoded: { a1, a2, r1, r2, issued } from algod's key-value list.
export function readPoolState(account) {
  const kv = account?.['apps-local-state']?.find((a) => a.id === VALIDATOR)?.['key-value'];
  if (!kv) return null;
  const v = Object.fromEntries(kv.map((k) => [Buffer.from(k.key, 'base64').toString(), k.value.uint]));
  if (v.asset_1_reserves == null || v.issued_pool_tokens == null) return null;
  return { a1: v.asset_1_id, a2: v.asset_2_id, r1: v.asset_1_reserves, r2: v.asset_2_reserves, issued: v.issued_pool_tokens };
}

export async function refreshBurnPools(P, L, nowSec, reserveMs) {
  if (!P.algo || nowSec - P.algo.at > 50 * 60) {
    const acc = await getJSON(`${ALGOD}/v2/accounts/${BURN}?exclude=all`);
    P.algo = { at: nowSec, micro: acc.amount };
  }
  const due = Object.keys(L.amounts)
    .filter((id) => L.assets[id] && isAlgoPool(L.assets[id][0], L.assets[id][1]))
    .sort((a, b) => (P.pools[a]?.at ?? 0) - (P.pools[b]?.at ?? 0));
  let read = 0;
  for (const id of due) {
    if (read >= PER_RUN || spent(reserveMs) || nowSec - (P.pools[id]?.at ?? 0) < FRESH_SEC) break;
    if (read++) await sleep(1000);
    try {
      let addr = P.pools[id]?.addr;
      if (!addr) {
        // the pool's account holds almost all of its liquidity token
        const j = await getJSON(`${IDX}/v2/assets/${id}/balances?currency-greater-than=1000000000000000000&limit=1`);
        addr = j.balances?.[0]?.address;
      }
      if (!addr) { P.pools[id] = { at: nowSec, addr: null }; continue; }
      const state = readPoolState(await getJSON(`${ALGOD}/v2/accounts/${addr}`));
      P.pools[id] = state ? { at: nowSec, addr, ...state } : { at: nowSec, addr };
    } catch (error) {
      console.log(`  pool ${id}: ${error.message}`); // tried again next run
    }
  }
  return { pools: Object.keys(P.pools).length, due: due.length, read };
}

// What the burned liquidity tokens hold: { balanceAlgo, inPools, lps: [{ id, algo, pairRaw, pairId }] }, the ALGO
// side of each pool at its share (burned tokens over issued tokens).
export function buildBurnPools(P, L) {
  if (!P?.algo) return null;
  const lps = [];
  for (const [id, s] of Object.entries(P.pools)) {
    if (!(s.issued > 0) || !L.amounts[id]) continue;
    const algoSide = s.a1 === 0 ? { reserve: s.r1, other: s.a2, otherReserve: s.r2 } : s.a2 === 0 ? { reserve: s.r2, other: s.a1, otherReserve: s.r1 } : null;
    if (!algoSide) continue;
    const share = Math.min(1, L.amounts[id] / s.issued);
    lps.push({ id: Number(id), share, algo: (share * algoSide.reserve) / 1e6, pairId: algoSide.other, pairRaw: share * algoSide.otherReserve });
  }
  const inPools = lps.reduce((t, x) => t + x.algo, 0);
  return { balanceAlgo: P.algo.micro / 1e6, inPools, lps };
}
