// Cross-checks: a few of our own totals set beside DefiLlama's for the same thing on Algorand, so a reader can see where
// two independent counts agree and where they don't. DefiLlama's numbers are read from its public API, at most every
// six hours; ours come from the chain tables on this site.
import { getJSON } from './lib.mjs';

const EVERY = 6 * 3600;
export const SLUGS = { reti: 'reti-pooling', xalgo: 'xalgo-liquid-staking', folks: 'folks-finance-lending' };

export const emptyCross = () => ({ at: null, tvl: {}, stable: null });

export async function refreshCross(C, nowSec) {
  if (C.at && nowSec - C.at < EVERY) return 'fresh';
  const protocols = await getJSON('https://api.llama.fi/protocols');
  const tvl = {};
  for (const [key, slug] of Object.entries(SLUGS)) tvl[key] = protocols.find((p) => p.slug === slug)?.chainTvls?.Algorand ?? null;
  const chains = await getJSON('https://stablecoins.llama.fi/stablecoinchains');
  const stable = chains.find((c) => c.name === 'Algorand')?.totalCirculatingUSD?.peggedUSD ?? null;
  Object.assign(C, { at: nowSec, tvl, stable });
  return `${Object.values(tvl).filter((v) => v != null).length} of ${Object.keys(SLUGS).length} protocols, stablecoins ${stable != null ? 'found' : 'missing'}`;
}

// One row per comparison: ours, theirs and how far apart. `ours` is in dollars (null when we don't have it yet).
export function buildCross(C, ours) {
  if (!C?.at) return null;
  const rows = [
    { key: 'stable', label: 'Stablecoins on Algorand', ours: ours.stable, theirs: C.stable, what: 'USDC and USDt supply here; every dollar stablecoin there.' },
    { key: 'reti', label: 'Réti staking pools', ours: ours.reti, theirs: C.tvl.reti, what: 'ALGO staked in Réti pools at the current price.' },
    { key: 'xalgo', label: 'xALGO liquid staking', ours: ours.xalgo, theirs: C.tvl.xalgo, what: "ALGO staked through Folks Finance's xALGO at the current price." },
    { key: 'folks', label: 'Folks Finance lending', ours: ours.folks, theirs: C.tvl.folks, what: 'Pool deposits less what is borrowed.' },
  ].map((r) => ({ ...r, diff: r.ours > 0 && r.theirs > 0 ? r.ours / r.theirs - 1 : null }));
  return { asOf: C.at, source: 'https://defillama.com/chain/algorand', rows };
}
