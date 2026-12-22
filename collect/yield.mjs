// The Earn page: the ways to earn that Haystack offers, with each rate measured here rather than quoted.
// Staking is what the accounts were paid (the Stake page's measure), lending is the Folks Finance pool's own on-chain rate,
// and a Pact pool is the fees it earned over 7 days as a yearly rate. Each row links to its own page on Haystack.
const FLOOR = 10_000; // dollars in it: a tiny pool's rate isn't a way to earn
const POOL_FLOOR = 5_000; // pools are listed from here (stake and lending keep the higher line)
const HEADLINE_FLOOR = 100_000;
import { HAY_ID, ALPHA_ID } from './defi.mjs';
const HAY = 'https://hay.app';
// The staking Haystack lists under Yield: Folks Finance's xALGO and Tinyman's tALGO.
const STAKING = { xalgo: ['Folks Finance liquid staking (get xALGO)', 'Folks Finance'], talgo: ['Tinyman liquid staking (get tALGO)', 'Tinyman'] };

export function buildYield({ ways, lending, pact, tinyRates, algoUsd, hay, hayFees, alphaStake, lofty, alphaRewards = null }) {
  const stake = [];
  for (const w of ways?.rows ?? []) {
    const [name, provider] = STAKING[w.key] ?? [];
    if (!name || !(w.net > 0) || !(w.staked > 0) || !(algoUsd > 0)) continue;
    const usd = w.staked * algoUsd;
    if (usd >= FLOOR) stake.push({ kind: 'Stake', name: 'ALGO', provider: name, how: 'paid over 30 days, yearly, after fees', rate: w.net, usd, asset: 0, url: `${HAY}/asset/0`, cta: 'Stake on Haystack' });
  }
  // Other tokens that pay holders for staking them.
  if (hay?.staked > 0 && hay?.price > 0 && hayFees?.fees30 > 0) {
    const usd = hay.staked * hay.price;
    if (usd >= FLOOR) stake.push({ kind: 'Stake', name: 'HAY', provider: 'Haystack Staking', how: 'USDC fees paid over 30 days, yearly', rate: (hayFees.fees30 * 365) / 30 / usd, usd, asset: HAY_ID, url: `${HAY}/stake`, cta: 'Stake on Haystack' });
  }
  if (alphaStake?.rate > 0 && alphaStake.usd >= FLOOR) stake.push({ kind: 'Stake', name: 'ALPHA', provider: 'Alpha Arcade Staking', how: "stakers' 70% of USDC fees, 30 days, yearly", rate: alphaStake.rate, usd: alphaStake.usd, asset: ALPHA_ID, url: 'https://www.alphaarcade.com/stake', cta: 'Stake on Alpha Arcade' });
  // Pact's farms for a single token: Pact's own rate. Smaller than the rest, so listed from $1K.
  for (const [asset, unit, rate, usd, paidIn] of pact?.single ?? []) {
    if (usd >= 1000 && unit) stake.push({ kind: 'Stake', name: unit, provider: 'Pact farm', how: `paid in ${paidIn || unit} · Pact's published rate`, rate, usd, asset, url: `${HAY}/asset/${asset}`, cta: 'Stake on Haystack' });
  }
  // Folks Finance has a main pool and an isolated pool for some assets: the biggest pool of an asset is the main one.
  const lend = [];
  const byAsset = new Map();
  for (const r of lending?.rows ?? []) {
    if (r.depreciated || !(r.depositRate >= 0.0005) || !(r.depositsUsd >= FLOOR)) continue;
    byAsset.set(r.id, [...(byAsset.get(r.id) ?? []), r]);
  }
  for (const [id, pools] of byAsset) {
    pools.sort((a, b) => b.depositsUsd - a.depositsUsd);
    pools.forEach((r, k) => lend.push({ kind: 'Lend', name: r.unit ?? `Asset ${id}`, provider: k === 0 ? 'Folks Finance lending' : 'Folks Finance lending (isolated)', how: 'on-chain deposit rate', rate: r.depositRate, usd: r.depositsUsd, asset: Number(id), url: `${HAY}/asset/${id}` }));
  }
  const pools = [];
  for (const p of pact?.fees ?? []) {
    if (p.type === 'CLAMM') { // a concentrated pool's fees over its TVL isn't what a depositor earns: that depends on the range chosen
      if (p.usd >= POOL_FLOOR) pools.push({ kind: 'Pool', name: p.name, provider: 'Pact', how: 'concentrated: depends on the range chosen', fees: 0, farm: 0, rate: 0, usd: p.usd, addr: p.addr ?? null, url: p.addr ? `${HAY}/pools/pact/${p.addr}` : `${HAY}/pools` });
      continue;
    }
    const fees = (p.fees7 * 365) / 7 / p.usd;
    const farm = pact?.farms?.[p.pid] ?? 0; // Pact's own published farm rate, where the pool has a live farm
    const rate = fees + farm;
    if (p.usd >= POOL_FLOOR) pools.push({ kind: 'Pool', name: p.type === 'STBL' ? `${p.name} (stable)` : p.name, provider: 'Pact', how: rate <= 0 ? 'no fees earned this week' : farm > 0 ? `fees ${(fees * 100).toFixed(1)}% + farm ${(farm * 100).toFixed(1)}%` : '7-day fees, yearly', fees, farm, rate, usd: p.usd, addr: p.addr ?? null, url: p.addr ? `${HAY}/pools/pact/${p.addr}` : `${HAY}/pools` });
  }
  for (const [addr, t] of Object.entries(tinyRates?.pools ?? {})) {
    const rate = t.fees + t.farm;
    if (t.usd >= POOL_FLOOR) pools.push({ kind: 'Pool', name: t.name, provider: 'Tinyman', how: rate <= 0 ? 'no fees earned' : t.farm > 0 ? `fees ${(t.fees * 100).toFixed(1)}% + farm ${(t.farm * 100).toFixed(1)}%` : 'fees, yearly (Tinyman)', fees: t.fees, farm: t.farm, rate, usd: t.usd, addr, url: `${HAY}/pools/tinyman/${addr}` });
  }
  // Lofty's own pools: the USD side of each property's pool, at Lofty's 30-day rate. Small pools are listed with their size.
  for (const r of lofty?.rows ?? []) {
    if (r.poolId && r.apyUsd > 0 && r.usdSide >= 500) pools.push({ kind: 'Pool', name: `${r.addr ?? 'Property'} / USD`, provider: 'Lofty', how: '30-day rate, USD side', rate: r.apyUsd, usd: r.pool ?? r.usdSide, poolId: r.poolId, asset: r.asset ?? null, url: `https://amm.lofty.ai/deposit/${r.poolId}`, cta: 'Earn on Lofty' });
  }
  const byRate = (a, b) => b.rate - a.rate;
  stake.sort(byRate);
  lend.sort(byRate);
  pools.sort(byRate);
  const rows = [...stake, ...lend, ...pools].sort(byRate);
  if (!rows.length) return null;
  const best = rows.find((r) => r.rate > 0 && r.usd >= HEADLINE_FLOOR) ?? rows.find((r) => r.rate > 0) ?? rows[0];
  return {
    asOf: lending?.asOf ?? null,
    rows,
    stake,
    lending: lend,
    pools,
    ways: rows.filter((r) => r.rate > 0).length,
    best: { name: best.name, provider: best.provider, rate: best.rate },
    usd: rows.filter((r) => r.rate > 0).reduce((t, r) => t + r.usd, 0),
    rewards: alphaRewards?.rows ?? [],
  };
}
