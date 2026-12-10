// What the liquidity tokens burned at the address hold, like AsaStats counts it: ALGO is its own balance plus the ALGO
// inside the burned liquidity tokens paired with ALGO, and every other token adds what its shares of burned pools hold.
// Tinyman V2 pools are read from chain (below); Pact's come from its pool list (dexprices.mjs). A V2 pool's account holds the unissued share of its liquidity token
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
    .filter((id) => L.assets[id]?.[1] === 'TMPOOL2')
    // never read first, then the stalest; the ones with ALGO in them (which feed the ALGO row) before the rest
    .sort((a, b) => (P.pools[a]?.at ?? 0) - (P.pools[b]?.at ?? 0) || Number(isAlgoPool(L.assets[b][0], 'TMPOOL2')) - Number(isAlgoPool(L.assets[a][0], 'TMPOOL2')));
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

// What the burned liquidity tokens hold: { balanceAlgo, inPools, lps: [{ id, src, share, algo, sides }] }, where sides
// is [[assetId, rawAmount]] for both sides of the pool at the burned share, and algo is the ALGO among them.
// pactLps: { lpId: [issued, tvlUsd, idA, priceA, decA, idB, priceB, decB] } from Pact's list. A Pact pool's two sides
// are taken as half its value each (exact for its constant-product pools, close for the others).
export function buildBurnPools(P, L, pactLps = null) {
  if (!P?.algo) return null;
  const lps = [];
  for (const [id, s] of Object.entries(P.pools)) {
    if (!(s.issued > 0) || !L.amounts[id]) continue;
    const share = Math.min(1, L.amounts[id] / s.issued);
    lps.push({ id: Number(id), src: 'tinyman', share, sides: [[s.a1, share * s.r1], [s.a2, share * s.r2]] });
  }
  for (const [id, [issued, tvl, idA, priceA, decA, idB, priceB, decB]] of Object.entries(pactLps ?? {})) {
    if (!(issued > 0) || !(tvl > 0) || !L.amounts[id]) continue;
    const share = Math.min(1, L.amounts[id] / issued);
    const half = (share * tvl) / 2;
    const sides = [[idA, priceA > 0 ? (half / priceA) * 10 ** decA : 0], [idB, priceB > 0 ? (half / priceB) * 10 ** decB : 0]];
    lps.push({ id: Number(id), src: 'pact', share, sides });
  }
  for (const x of lps) x.algo = x.sides.filter(([a]) => a === 0).reduce((t, [, raw]) => t + raw, 0) / 1e6;
  const inPools = lps.reduce((t, x) => t + x.algo, 0);
  return { balanceAlgo: P.algo.micro / 1e6, inPools, lps };
}
