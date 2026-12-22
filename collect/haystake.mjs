// Who has HAY staked in Haystack. Staked HAY leaves the wallet for the staking app, so without this the token's
// holder list shows one huge "holder" (the app) and leaves the stakers out. Each staker has a box in the app,
// named by their public key, whose first 8 bytes are the HAY staked. The box list is one request; boxes are read
// a few at a time: new stakers and recent callers first, then whichever were read longest ago (each about daily).
import { getJSON, outOfTime, ALGOD, IDX } from './lib.mjs';
import { encodeAddress } from './apps.mjs';

export const HAY_ID = 3160000000;
export const HAY_STAKING_APP = 3321763884;
export const HAY_STAKING_ADDRESS = 'OLSICPA5V6IPWORUVWQKCJTSFKLP7P5JORZBICKU6CH7W7EVMDALLWD7SQ';
const DAY = 86400;
export const emptyHayStake = () => ({ by: {}, since: null, ready: false });

export async function refreshHayStake(S, nowSec, maxReads = 200) {
  const list = await getJSON(`${ALGOD}/v2/applications/${HAY_STAKING_APP}/boxes?max=20000`);
  const names = new Map();
  for (const b of list.boxes ?? []) {
    const key = Buffer.from(b.name, 'base64');
    if (key.length === 32) names.set(encodeAddress(key), b.name);
  }
  if (!names.size) return 'no stakers listed';
  for (const a of Object.keys(S.by)) if (!names.has(a)) delete S.by[a];
  // Whoever called the app since last time may have staked or unstaked.
  if (S.since) {
    const after = new Date((S.since - 120) * 1000).toISOString();
    const j = await getJSON(`${IDX}/v2/transactions?application-id=${HAY_STAKING_APP}&after-time=${after}&limit=1000`);
    for (const t of j.transactions ?? []) if (S.by[t.sender]) S.by[t.sender][1] = 0;
  }
  S.since = nowSec;
  const due = [...names.keys()].filter((a) => !(S.by[a]?.[1] > nowSec - DAY)).sort((a, b) => (S.by[a]?.[1] ?? 0) - (S.by[b]?.[1] ?? 0));
  let read = 0;
  for (const a of due) {
    if (read >= maxReads || outOfTime(60_000)) break;
    const box = await getJSON(`${ALGOD}/v2/applications/${HAY_STAKING_APP}/box?name=${encodeURIComponent(`b64:${names.get(a)}`)}`, { allow: [404] });
    read++;
    const bytes = Buffer.from(box?.value ?? '', 'base64');
    if (bytes.length >= 8) S.by[a] = [Number(bytes.readBigUInt64BE(0)), nowSec];
  }
  if (Object.keys(S.by).length >= names.size) S.ready = true; // shown only once every staker has been read
  return `${names.size} stakers, ${read} read, ${Math.max(0, due.length - read)} waiting`;
}

// ALPHA staked on Alpha Arcade: the same problem, but each staker's amount is in their local state of the staking
// app, so the indexer lists them all a thousand a request. Read hourly.
export const ALPHA_ID = 2726252423;
export const ALPHA_STAKING_APP = 3626756314;
export const ALPHA_STAKING_ADDRESS = 'X7YSJCJBNHXR3WHOCZ7JLAOIUICU343QR23FC5BSGNXTB5ESXYQBRHN5SA';
export const emptyAlphaStakers = () => ({ at: 0, by: {} });
const STAKED_KEY = Buffer.from('staked').toString('base64');

export async function refreshAlphaStakers(S, nowSec, maxPages = 20) {
  if (nowSec - S.at < 3600) return `${Object.keys(S.by).length} stakers, read within the hour`;
  const by = {};
  let next = '';
  for (let page = 0; page < maxPages; page++) {
    const j = await getJSON(`${IDX}/v2/accounts?application-id=${ALPHA_STAKING_APP}&limit=1000&exclude=assets,created-assets,created-apps${next}`);
    for (const a of j.accounts ?? []) {
      const kv = a['apps-local-state']?.find((x) => x.id === ALPHA_STAKING_APP)?.['key-value'];
      const v = kv?.find((k) => k.key === STAKED_KEY)?.value?.uint;
      if (v > 0) by[a.address] = v;
    }
    if (!j['next-token'] || !j.accounts?.length) {
      S.by = by; S.at = nowSec;
      return `${Object.keys(by).length} stakers`;
    }
    next = `&next=${encodeURIComponent(j['next-token'])}`;
  }
  return 'list too long to read whole, keeping the last one';
}
export const buildAlphaStakers = (S) => (S?.at ? S.by : null);

// { address: raw HAY staked }, or null until every staker has been read once.
export const buildHayStake = (S) => (S?.ready ? Object.fromEntries(Object.entries(S.by).filter(([, v]) => v[0] > 0).map(([a, v]) => [a, v[0]])) : null);

// The holder list with each account's staked HAY counted as theirs. The staking app keeps only what isn't
// anyone's stake (rewards and the like), so nothing is counted twice.
export function withStakes(info, stakes, stakingAddress = HAY_STAKING_ADDRESS) {
  if (!stakes || !info?.holders?.length) return info;
  const left = { ...stakes };
  let staked = 0;
  for (const v of Object.values(left)) staked += v;
  const holders = [];
  for (const h of info.holders) {
    if (h.address === stakingAddress) {
      const rest = h.amount - staked;
      if (rest > 0) holders.push({ ...h, amount: rest, stakingApp: true });
      continue;
    }
    holders.push(left[h.address] ? { ...h, amount: h.amount + left[h.address], staked: left[h.address] } : h);
    delete left[h.address];
  }
  // Stakers whose wallet is too small for the list: what they have staked (their wallet's dust aside).
  const floor = info.holders[info.holders.length - 1].amount;
  for (const [address, v] of Object.entries(left)) if (v > floor) holders.push({ address, amount: v, staked: v });
  holders.sort((a, b) => b.amount - a.amount);
  const big = holders.filter((h) => h.amount > info.circulating / 1000);
  return { ...info, holders: holders.slice(0, info.holders.length), accountsOverTenthPercent: big.length, amountOverTenthPercent: big.reduce((s, h) => s + h.amount, 0) };
}
