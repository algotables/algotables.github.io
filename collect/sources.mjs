// Off-header sources: proposer accounts (algod), names (NFD) and the ALGO price (CoinGecko).
import { ALGOD, IDX, getJSON, spent } from './lib.mjs';

// Current stake and status for proposers, oldest-refreshed first, each at most every 6 hours.
export async function refreshAccounts(accounts, addresses, nowSec, maxCount, reserveMs) {
  const due = addresses
    .filter((a) => !accounts[a] || nowSec - accounts[a].at > 6 * 3600)
    .sort((a, b) => (accounts[a]?.at ?? 0) - (accounts[b]?.at ?? 0))
    .slice(0, maxCount);
  let refreshed = 0;
  for (const address of due) {
    if (spent(reserveMs)) break;
    const j = await getJSON(`${ALGOD}/v2/accounts/${address}?exclude=all`, { allow: [404] });
    if (!j) continue;
    accounts[address] = {
      at: nowSec,
      amount: j.amount,
      status: j.status,
      eligible: Boolean(j['incentive-eligible']),
      lastProposed: j['last-proposed'] ?? null,
      lastHeartbeat: j['last-heartbeat'] ?? null,
      voteLast: j.participation?.['vote-last-valid'] ?? null,
    };
    refreshed++;
  }
  return refreshed;
}

// Verified NFD names, 20 addresses a request: { address: name or null } for every address looked up
// before the time reserve. A 404 means none of the batch has one.
export async function nfdNames(addresses, reserveMs) {
  const found = {};
  for (let i = 0; i < addresses.length; i += 20) {
    if (spent(reserveMs)) break;
    const batch = addresses.slice(i, i + 20);
    const query = batch.map((a) => `address=${a}`).join('&');
    const j = await getJSON(`https://api.nf.domains/nfd/lookup?${query}&view=tiny`, { allow: [404] });
    for (const address of batch) found[address] = j?.[address]?.name ?? null;
  }
  return found;
}

// Proposer names, refreshed weekly.
export async function refreshNames(names, addresses, nowSec, maxBatches, reserveMs) {
  const due = addresses.filter((a) => !names[a] || nowSec - names[a].at > 7 * 86_400).slice(0, maxBatches * 20);
  for (const [address, name] of Object.entries(await nfdNames(due, reserveMs))) names[address] = { at: nowSec, name };
}

// Same sanity gate as Eden Pods' price feed: a reading over 3x or under 1/3 of the recent average is rejected.
export async function refreshPrice(price, nowSec) {
  const j = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=algorand&vs_currencies=usd');
  const usd = j?.algorand?.usd;
  if (!(typeof usd === 'number' && usd > 0)) throw new Error('CoinGecko returned no ALGO price');
  const recent = price.recent ?? [];
  const average = recent.length ? recent.reduce((s, x) => s + x, 0) / recent.length : null;
  if (recent.length >= 2 && (usd > average * 3 || usd < average / 3)) {
    throw new Error(`price ${usd} rejected against a recent average of ${average.toFixed(4)}`);
  }
  recent.push(usd);
  while (recent.length > 24) recent.shift();
  Object.assign(price, { usd, at: nowSec, recent });
}

// Every account holding over `min` microalgos, from the indexer, every 6 hours: about 500 accounts
// over 1M ALGO, one request. NFD names for them are kept here too, refreshed weekly.
export function emptyBalances() {
  return { at: 0, min: null, round: null, rows: [], names: {} };
}
export async function refreshBalances(B, nowSec, min, reserveMs) {
  let note = `${B.rows.length} accounts, checked ${Math.round((nowSec - B.at) / 3600)} h ago`;
  if (!B.at || nowSec - B.at >= 6 * 3600 || B.min !== min) {
    const rows = [];
    let next = null;
    let round = null;
    do {
      if (spent(reserveMs)) throw new Error('ran out of time listing the largest accounts');
      const j = await getJSON(`${IDX}/v2/accounts?currency-greater-than=${min}&exclude=all&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
      round = j['current-round'] ?? round;
      for (const a of j.accounts) rows.push([a.address, a.amount, a.status ?? null, Boolean(a['incentive-eligible']), a['auth-addr'] ?? null]);
      next = j.accounts.length === 1000 ? j['next-token'] : null;
    } while (next);
    if (!rows.length) throw new Error('the indexer listed no accounts');
    Object.assign(B, { at: nowSec, min, round, rows });
    note = `${rows.length} accounts over ${min / 1e6} ALGO`;
  }
  const listed = new Set(B.rows.map(([address]) => address));
  for (const address of Object.keys(B.names)) if (!listed.has(address)) delete B.names[address];
  const due = [...listed].filter((a) => !B.names[a] || nowSec - B.names[a].at > 7 * 86_400);
  for (const [address, name] of Object.entries(await nfdNames(due, reserveMs))) B.names[address] = { at: nowSec, name };
  return `${note}, ${Object.values(B.names).filter((n) => n.name).length} named`;
}
