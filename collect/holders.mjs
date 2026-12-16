// The biggest holders of a pool's liquidity token, for the pool pages: who provides most of the liquidity.
// A pool account creates its own liquidity token. Its supply minus what the pool itself still holds is what has been
// issued; holders of at least 1% of that come from one small indexer call a pool, a pool a day. The pool's own
// account and the burn address are not liquidity providers: the burn is shown as its own share.
import { getJSON, outOfTime, ALGOD, IDX } from './lib.mjs';
import { BURN } from './tokens.mjs';

const DAY = 86400;
const FLOOR = 500; // dollars in the pool: every pool that has a page here, however small
const MIN_SHARE = 0.01;
const KEEP = 10;
export const emptyHolders = () => ({ by: {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// pools: [address, ..., ..., dollars] rows, as the Pact and Tinyman lists carry them.
export async function refreshHolders(Hs, pools, nowSec, maxPools = 12, gap = 1000) {
  if (Hs.v !== 2) { Hs.by = {}; Hs.v = 2; } // v1 could not find Tinyman's liquidity token
  const due = pools.filter((p) => p[3] >= FLOOR && !(Hs.by[p[0]]?.at > nowSec - DAY))
    .sort((a, b) => (Hs.by[a[0]]?.at ?? 0) - (Hs.by[b[0]]?.at ?? 0) || b[3] - a[3]);
  let read = 0;
  for (const [addr] of due) {
    if (read >= maxPools || outOfTime(60_000)) break;
    if (read) await sleep(gap);
    read++;
    const acc = await getJSON(`${ALGOD}/v2/accounts/${addr}`, { allow: [404] });
    // Pact's pool account creates its liquidity token; a Tinyman V2 pool holds nearly all of its (made elsewhere), so its holding above 9e18 marks it.
    let made = acc?.['created-assets']?.[0];
    let lp = made?.index;
    if (!lp) {
      lp = acc?.assets?.find((a) => BigInt(a.amount) > 9_000_000_000_000_000_000n)?.['asset-id'];
      const info = lp ? await getJSON(`${ALGOD}/v2/assets/${lp}`, { allow: [404] }) : null;
      made = info?.params ? { index: lp, params: info.params } : null;
    }
    if (!lp || !made?.params?.total) { Hs.by[addr] = { lp: 0, rows: [], at: nowSec }; continue; }
    const total = BigInt(made.params.total);
    const held = BigInt(acc.assets?.find((a) => a['asset-id'] === lp)?.amount ?? 0);
    const issued = total - held;
    if (issued <= 0n) { Hs.by[addr] = { lp, rows: [], at: nowSec }; continue; }
    const j = await getJSON(`${IDX}/v2/assets/${lp}/balances?currency-greater-than=${(issued / 100n) - 1n}&limit=100`, { allow: [404] });
    const rows = (j?.balances ?? [])
      .filter((b) => b.address !== addr && BigInt(b.amount) > 0n)
      .map((b) => [b.address, Math.min(1, Number(b.amount) / Number(issued))])
      .filter((r) => r[1] >= MIN_SHARE)
      .sort((a, b) => b[1] - a[1])
      .slice(0, KEEP)
      .map(([a, s]) => [a, Math.round(s * 10000) / 10000, a === BURN ? 1 : 0]);
    Hs.by[addr] = { lp, rows, at: nowSec };
  }
  return `${read} pools read, ${Math.max(0, due.length - read)} waiting`;
}

// `lps` maps each liquidity token to its pool's account, for every pool read (account pages use it to link a pool an account is in).
export function buildHolders(Hs) {
  const by = {};
  const lps = {};
  for (const [addr, e] of Object.entries(Hs?.by ?? {})) {
    if (e.lp) lps[e.lp] = addr;
    if (e.rows?.length) by[addr] = { lp: e.lp, holders: e.rows.map(([address, share, burned]) => ({ address, share, burned: Boolean(burned) })) };
  }
  return Object.keys(by).length || Object.keys(lps).length ? { by, lps } : null;
}
