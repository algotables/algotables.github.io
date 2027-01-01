// Compare: what it costs to send money on Algorand next to Bitcoin, Ethereum and Solana, and what banks and transfer
// apps charge to send dollars abroad. Bitcoin's fee rate comes from mempool.space, Ethereum's gas price from a public
// node, the bank and app quotes from Wise's public comparison data. Fee rates are read every run, quotes about hourly.
// Each part is read on its own, so one that fails doesn't hide the others.
import { getJSON } from './lib.mjs';

const QUOTES_EVERY = 3300;
const SEND = 500; // dollars, in the bank and app quotes
export const CORRIDORS = [['USD', 'EUR', 'euros'], ['USD', 'MXN', 'Mexican pesos'], ['USD', 'PHP', 'Philippine pesos'], ['USD', 'INR', 'Indian rupees']];

// Typical sizes of a plain payment: a Bitcoin transfer with one input and two outputs weighs about 141 virtual bytes,
// an Ethereum transfer uses 21,000 gas, a Solana transfer pays its 5,000 lamport signature fee, an Algorand payment
// pays the 0.001 ALGO minimum fee, or 0.003 ALGO when it is signed with a post-quantum Falcon signature.
export const SIZES = { btcVbytes: 141, ethGas: 21_000, solLamports: 5000, algoFee: 0.001, falconFee: 0.003 };
// How long until the payment can't be reversed: Bitcoin's usual six confirmations, Ethereum's two epochs, Solana's
// finalised commitment (about 0.2 seconds since Alpenglow went live in October 2026; measured by stake.fish on Dec 8,
// blog.stake.fish/solana-after-alpenglow-data). Algorand's comes from the live block time, each block being final.
export const FINAL_SECONDS = { bitcoin: 3600, ethereum: 768, solana: 0.2 };

// Whether anyone can tell who makes the next block before it appears. Checked by hand against each chain's docs:
// Algorand's private VRF draw (dev.algorand.co/concepts/protocol/overview), Bitcoin's mining, Ethereum's proposer
// lookahead of at least one epoch (EIP-7917, EIP-8449), Solana's leader schedule (docs.anza.xyz/consensus/leader-rotation).
export const NEXT_MAKER = { algorand: 'Secret until it proposes', bitcoin: 'Unknown until mined', ethereum: 'Known 6+ minutes ahead', solana: 'Published ahead of time' };

export const emptyCompare = () => ({ at: null, btc: null, eth: null, quotes: null, quotesAt: null });

// Post-quantum readiness, piece by piece. Checked by hand, not collected: change `checked` with any cell. Dates are targets.
// Each cell is [state, note], in the order of `chains`.
export const PQ = {
  checked: '2027-01-01',
  chains: ['Algorand', 'Bitcoin', 'Ethereum', 'Solana'],
  pieces: [
    ['Accounts', ['Live', 'Falcon'], ['Proposal'], ['Planned', 'Q1–Q2 2027'], ['Planned', 'Feb 2027']],
    ['Crypto agility', ['Live'], ['No'], ['Planned'], ['Planned']],
    ['History proofs', ['Live', 'since 2022'], ['None found'], ['None found'], ['None found']],
    ['Block votes', ['Planned', 'by end 2027'], ['Not needed', 'mining'], ['Planned', '2027'], ['Planned', 'Feb 2027']],
    ['Choosing who makes blocks', ['Planned', 'by end 2027'], ['Not needed', 'mining'], ['Proposal'], ['None found']],
  ],
  sources: [
    ['Algorand', 'https://algorand.co/blog/algorand-foundation-announces-post-quantum-security-roadmap-targets-broad-quantum-resilience-by-2027'],
    ['Bitcoin', 'https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki'],
    ['Ethereum', 'https://pq.ethereum.org/plan/'],
    ['Solana', 'https://solana.com/news/solana-accelerates-post-quantum-roadmap-to-february-including-consensus'],
  ],
};
// How many pieces each chain has live on its main network.
export const piecesLive = (pq = PQ) => pq.chains.map((name, i) => ({ name, live: pq.pieces.filter((row) => row[i + 1][0] === 'Live').length, of: pq.pieces.length }));

async function ethGasPrice() {
  const res = await getJSON('https://ethereum-rpc.publicnode.com', { tries: 2, timeout: 30_000, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }) });
  const wei = Number(BigInt(res.result));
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
  const chains = [{ id: 'algorand', name: 'Algorand', fee: SIZES.falconFee, unit: 'ALGO', feeUsd: SIZES.falconFee * algo, finalSeconds: blockTime > 0 ? blockTime : null }];
  const btc = price('bitcoin');
  if (C.btc && btc > 0) chains.push({ id: 'bitcoin', name: 'Bitcoin', fee: (C.btc.satPerVb * SIZES.btcVbytes) / 1e8, unit: 'BTC', feeUsd: ((C.btc.satPerVb * SIZES.btcVbytes) / 1e8) * btc, finalSeconds: FINAL_SECONDS.bitcoin });
  const eth = price('ethereum');
  if (C.eth && eth > 0) chains.push({ id: 'ethereum', name: 'Ethereum', fee: (C.eth.gasWei * SIZES.ethGas) / 1e18, unit: 'ETH', feeUsd: ((C.eth.gasWei * SIZES.ethGas) / 1e18) * eth, finalSeconds: FINAL_SECONDS.ethereum });
  const sol = price('solana');
  if (sol > 0) chains.push({ id: 'solana', name: 'Solana', fee: SIZES.solLamports / 1e9, unit: 'SOL', feeUsd: (SIZES.solLamports / 1e9) * sol, finalSeconds: FINAL_SECONDS.solana });
  for (const x of chains) x.nextMaker = NEXT_MAKER[x.id];
  const corridors = CORRIDORS.filter(([f, t]) => C.quotes?.[`${f}-${t}`]).map(([f, t, word]) => {
    const rows = C.quotes[`${f}-${t}`];
    return { pair: `${f}-${t}`, word, send: SEND, providers: rows.length, low: rows[0].cost, high: rows[rows.length - 1].cost };
  });
  return { asOf: C.at, quotesAsOf: C.quotesAt, sources: ['https://mempool.space', 'https://ethereum-rpc.publicnode.com', 'https://api.wise.com/v4/comparisons/'], sizes: SIZES, chains, corridors, algoPriceUsd: algo, postQuantum: PQ };
}
