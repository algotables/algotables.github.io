// Compare: what it costs to send money on Algorand next to Bitcoin, Ethereum and Solana, and what banks and transfer
// apps charge to send dollars abroad. Bitcoin's fee rate comes from mempool.space, Ethereum's gas price from a public
// node, the bank and app quotes from Wise's public comparison data. Fee rates are read every run, quotes about hourly.
// Each part is read on its own, so one that fails doesn't hide the others.
import { readFileSync } from 'node:fs';
import { getJSON } from './lib.mjs';

const QUOTES_EVERY = 3300;
const SEND = 500; // dollars, in the bank and app quotes
export const CORRIDORS = [['USD', 'EUR', 'euros'], ['USD', 'MXN', 'Mexican pesos'], ['USD', 'PHP', 'Philippine pesos'], ['USD', 'INR', 'Indian rupees']];

// Typical sizes of a plain payment: a Bitcoin transfer with one input and two outputs weighs about 141 virtual bytes,
// an Ethereum transfer uses 21,000 gas, a Solana transfer pays its 5,000 lamport signature fee, an Algorand payment
// pays the 0.001 ALGO minimum fee, or 0.003 ALGO when it is signed with a post-quantum Falcon signature.
export const SIZES = { btcVbytes: 141, ethGas: 21_000, solLamports: 5000, algoFee: 0.001, falconFee: 0.003 };
// How long until the payment can't be reversed: Bitcoin's usual six confirmations, Ethereum's two epochs, Solana's
// finalised commitment. Algorand's comes from the live block time, each block being final.
export const FINAL_SECONDS = { bitcoin: 3600, ethereum: 768, solana: 13 };

export const emptyCompare = () => ({ at: null, btc: null, eth: null, quotes: null, quotesAt: null, pq: null, pqAt: null });

// Where each chain stands on post-quantum signatures, from DefiLlama's Quantum Readiness table. Its page carries the
// table as JSON; the four chains compared here are kept, with the short status line DefiLlama gives each.
const PQ_EVERY = 6 * 3600; // tried with the site's own plain request; the repo's copy covers a refusal
const PQ_CHAINS = ['algorand', 'bitcoin', 'ethereum', 'solana'];
export const PQ_SOURCE = 'https://defillama.com/quantum-readiness';
// The copy kept in the repo, used when the live table can't be read.
export const PQ_SNAPSHOT = JSON.parse(readFileSync(new URL('../registry/quantum-readiness.json', import.meta.url), 'utf8'));
export function parseReadiness(html) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('no data in the page');
  const chains = JSON.parse(m[1])?.props?.pageProps?.chains;
  if (!Array.isArray(chains)) throw new Error('no chain list');
  const out = {};
  for (const slug of PQ_CHAINS) {
    const x = chains.find((c) => c.slug === slug);
    if (!x?.plan?.value || !x.usableToday?.level || !x.keyRotation?.level) continue;
    out[slug] = { live: x.usableToday.level, plan: String(x.plan.value).slice(0, 120), stage: String(x.plan.stage), rotation: x.keyRotation.level, rotationNote: x.keyRotation.value ? String(x.keyRotation.value).slice(0, 140) : null };
  }
  if (!out.algorand) throw new Error('Algorand missing');
  return out;
}

async function ethGasPrice() {
  const res = await fetch('https://ethereum-rpc.publicnode.com', {
    method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'algotables' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }), signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const wei = Number(BigInt((await res.json()).result));
  if (!(wei > 0)) throw new Error('no gas price');
  return wei;
}

export const totalCost = (q, mid) => (mid > 0 && q.receivedAmount > 0 ? SEND - q.receivedAmount / mid : null);

export async function refreshCompare(C, nowSec) {
  const got = [];
  try {
    const j = await getJSON('https://mempool.space/api/v1/fees/recommended');
    if (j.fastestFee > 0) { C.btc = { satPerVb: Number(j.fastestFee), at: nowSec }; got.push('Bitcoin fee'); }
  } catch (e) { got.push(`Bitcoin fee failed: ${e.message}`); }
  try { C.eth = { gasWei: await ethGasPrice(), at: nowSec }; got.push('Ethereum gas'); } catch (e) { got.push(`Ethereum gas failed: ${e.message}`); }
  if (!C.quotesAt || nowSec - C.quotesAt >= QUOTES_EVERY) {
    const quotes = {};
    for (const [from, to] of CORRIDORS) {
      try {
        const j = await getJSON(`https://api.wise.com/v4/comparisons/?sourceCurrency=${from}&targetCurrency=${to}&sendAmount=${SEND}`);
        const list = (j.providers ?? []).map((p) => ({ name: String(p.name), type: p.type, q: p.quotes?.[0] })).filter((p) => p.q && p.q.receivedAmount > 0);
        const mid = list.find((p) => p.q.isConsideredMidMarketRate)?.q.rate;
        if (!(mid > 0)) throw new Error('no mid-market rate');
        const rows = list.map((p) => ({ name: p.name, cost: totalCost(p.q, mid) })).filter((r) => r.cost != null && r.cost > -1).map((r) => ({ ...r, cost: Math.max(0, r.cost) }));
        if (rows.length >= 3) quotes[`${from}-${to}`] = rows.sort((a, b) => a.cost - b.cost);
      } catch (e) { got.push(`${from}-${to} quotes failed: ${e.message}`); }
    }
    if (Object.keys(quotes).length) { C.quotes = quotes; C.quotesAt = nowSec; got.push(`${Object.keys(quotes).length} corridors`); }
  }
  if (!C.pqAt || nowSec - C.pqAt >= PQ_EVERY) {
    try {
      const res = await fetch(PQ_SOURCE, { headers: { 'user-agent': 'ALGO-Tables/2 (+https://algotables.github.io)' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      C.pq = parseReadiness(await res.text()); C.pqAt = nowSec; got.push('post-quantum status');
    } catch (e) { got.push(`post-quantum status failed: ${e.message}`); }
  }
  if (!got.some((g) => !g.includes('failed'))) throw new Error(got.join('; ') || 'nothing read');
  C.at = nowSec;
  return got.join('; ');
}

// Rows for the chains whose fee and price are known. Algorand always comes first in the data; the page sorts.
export function buildCompare(C, markets, blockTime) {
  if (!C?.at) return null;
  const price = (id) => markets?.rows?.find((x) => x.id === id)?.price ?? null;
  const algo = price('algorand');
  if (!(algo > 0)) return null;
  const pq = C.pq ?? PQ_SNAPSHOT.chains;
  const chains = [{ id: 'algorand', name: 'Algorand', fee: SIZES.falconFee, unit: 'ALGO', feeUsd: SIZES.falconFee * algo, finalSeconds: blockTime > 0 ? blockTime : null, pq: pq.algorand ?? null }];
  const btc = price('bitcoin');
  if (C.btc && btc > 0) chains.push({ id: 'bitcoin', name: 'Bitcoin', fee: (C.btc.satPerVb * SIZES.btcVbytes) / 1e8, unit: 'BTC', feeUsd: ((C.btc.satPerVb * SIZES.btcVbytes) / 1e8) * btc, finalSeconds: FINAL_SECONDS.bitcoin, pq: pq.bitcoin ?? null });
  const eth = price('ethereum');
  if (C.eth && eth > 0) chains.push({ id: 'ethereum', name: 'Ethereum', fee: (C.eth.gasWei * SIZES.ethGas) / 1e18, unit: 'ETH', feeUsd: ((C.eth.gasWei * SIZES.ethGas) / 1e18) * eth, finalSeconds: FINAL_SECONDS.ethereum, pq: pq.ethereum ?? null });
  const sol = price('solana');
  if (sol > 0) chains.push({ id: 'solana', name: 'Solana', fee: SIZES.solLamports / 1e9, unit: 'SOL', feeUsd: (SIZES.solLamports / 1e9) * sol, finalSeconds: FINAL_SECONDS.solana, pq: pq.solana ?? null });
  const corridors = CORRIDORS.filter(([f, t]) => C.quotes?.[`${f}-${t}`]).map(([f, t, word]) => {
    const rows = C.quotes[`${f}-${t}`];
    return { pair: `${f}-${t}`, word, send: SEND, providers: rows.length, low: rows[0].cost, high: rows[rows.length - 1].cost };
  });
  return { asOf: C.at, quotesAsOf: C.quotesAt, sources: [PQ_SOURCE, 'https://mempool.space', 'https://ethereum-rpc.publicnode.com', 'https://api.wise.com/v4/comparisons/'], sizes: SIZES, chains, corridors, algoPriceUsd: algo, pqAsOf: C.pq ? C.pqAt : Date.parse(`${PQ_SNAPSHOT.checked}T00:00:00Z`) / 1000 };
}
