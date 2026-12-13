// The Yield page: every way to earn on Algorand whose rate can be measured, ranked by what it really pays.
// Nothing quoted: staking is what the accounts were paid over 30 days (the Stake page's measure), lending is the pool's own
// on-chain rate, and a Pact pool is the fees it earned over 7 days as a yearly rate on what it holds.
const FLOOR = 10_000; // dollars in it: a tiny pool's rate isn't a way to earn
const HEADLINE_FLOOR = 100_000;

export function buildYield({ ways, lending, pact, algoUsd }) {
  const rows = [];
  for (const w of ways?.rows ?? []) {
    if (['node', 'tardly', 'pact'].includes(w.key)) continue; // solo staking has no pool, Tardly is a lottery, Pact's pools are rows below
    if (!(w.net > 0) || !(w.staked > 0) || !(algoUsd > 0)) continue;
    const usd = w.staked * algoUsd;
    if (usd >= FLOOR) rows.push({ group: 'Staking', measure: 'paid over the last 30 days, as a yearly rate, after fees', name: w.name, provider: w.provider, url: w.url, rate: w.net, usd });
  }
  for (const r of lending?.rows ?? []) {
    if (r.depreciated || !(r.depositRate > 0) || !(r.depositsUsd >= FLOOR)) continue;
    rows.push({ group: 'Lending', measure: "the pool's own deposit rate on the chain right now", name: `${r.unit ?? `Asset ${r.id}`} lending`, provider: 'Folks Finance', url: 'https://folks.finance', rate: r.depositRate, usd: r.depositsUsd });
  }
  for (const p of pact?.fees ?? []) {
    const rate = (p.fees7 * 365) / 7 / p.usd;
    if (rate > 0 && p.usd >= FLOOR) rows.push({ group: 'Liquidity pool', measure: 'fees the pool earned over 7 days, as a yearly rate', name: `${p.name} pool`, provider: 'Pact', url: 'https://pact.fi', rate, usd: p.usd });
  }
  if (!rows.length) return null;
  rows.sort((a, b) => b.rate - a.rate);
  const best = rows.find((r) => r.usd >= HEADLINE_FLOOR) ?? rows[0];
  return {
    asOf: lending?.asOf ?? null,
    rows,
    ways: rows.length,
    best: { name: best.name, provider: best.provider, rate: best.rate },
    usd: rows.reduce((t, r) => t + r.usd, 0),
  };
}
