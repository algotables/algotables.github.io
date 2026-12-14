// The Earn page: the ways to earn that Haystack can do, with each rate measured here rather than quoted.
// Lending is the Folks Finance pool's own on-chain rate; a Pact pool is the fees it earned over 7 days as a yearly rate.
// Staking ways stay on the Stake page: Haystack doesn't offer them.
const FLOOR = 10_000; // dollars in it: a tiny pool's rate isn't a way to earn
const HEADLINE_FLOOR = 100_000;
export const HAY = { yield: 'https://hay.app/yield', pools: 'https://hay.app/pools' };

export function buildYield({ lending, pact }) {
  const lend = [];
  for (const r of lending?.rows ?? []) {
    if (r.depreciated || !(r.depositRate > 0) || !(r.depositsUsd >= FLOOR)) continue;
    lend.push({ kind: 'Lending', name: r.unit ?? `Asset ${r.id}`, provider: 'Folks Finance', how: 'on-chain deposit rate', rate: r.depositRate, usd: r.depositsUsd, url: HAY.yield });
  }
  const pools = [];
  for (const p of pact?.fees ?? []) {
    if (p.type === 'CLAMM') continue; // a concentrated pool's fees over its TVL isn't what a depositor earns: that depends on the range chosen
    const rate = (p.fees7 * 365) / 7 / p.usd;
    if (rate > 0 && p.usd >= FLOOR) pools.push({ kind: 'Pool', name: p.name, provider: 'Pact', how: '7-day fees, yearly', rate, usd: p.usd, url: HAY.pools });
  }
  const byRate = (a, b) => b.rate - a.rate;
  lend.sort(byRate);
  pools.sort(byRate);
  const rows = [...lend, ...pools].sort(byRate);
  if (!rows.length) return null;
  const best = rows.find((r) => r.usd >= HEADLINE_FLOOR) ?? rows[0];
  return {
    asOf: lending?.asOf ?? null,
    rows,
    lending: lend,
    pools,
    ways: rows.length,
    best: { name: best.name, provider: best.provider, rate: best.rate },
    usd: rows.reduce((t, r) => t + r.usd, 0),
  };
}
