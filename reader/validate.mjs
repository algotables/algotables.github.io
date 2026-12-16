#!/usr/bin/env node
// Checks the reader against the indexer over a stretch of recent blocks: the same rounds are counted from our node's
// blocks and from Nodely's indexer, through the collector's own counting functions, and the two must match exactly.
//   node reader/validate.mjs [first last]     (default: the node's last 900 rounds, ending 50 before its tip)
// Takes a few MB from Nodely's free indexer. Same settings as run.mjs for reaching the node.
import { readFileSync } from 'node:fs';
import { rootsOf } from './adapt.mjs';
import { addToPart, partTotals } from '../collect/tokens.mjs';
import { addToAppPart } from '../collect/apps.mjs';
import { isFalcon } from '../collect/quantum.mjs';
import { rootsIn } from '../collect/activity.mjs';
import { getJSON, IDX } from '../collect/lib.mjs';

const DATA = process.env.READER_DATA || '/var/lib/algorand';
const tryRead = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return null; } };
const NET = process.env.READER_NODE || (tryRead(`${DATA}/algod.net`) ? `http://${tryRead(`${DATA}/algod.net`).split('\n')[0]}` : 'http://127.0.0.1:8080');
const TOKEN = process.env.READER_TOKEN || tryRead(`${DATA}/algod.admin.token`) || tryRead(`${DATA}/algod.token`) || '';
const algod = async (path) => {
  const res = await fetch(`${NET}${path}`, { headers: { 'X-Algo-API-Token': TOKEN } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
};

const tip = (await algod('/v2/status'))['last-round'];
const last = Number(process.argv[3] ?? tip - 50);
const first = Number(process.argv[2] ?? last - 899);
console.log(`rounds ${first} to ${last} (${last - first + 1}), node tip ${tip}`);

// Our side: the blocks.
const tok = { count: {}, wallets: {} };
const app = { count: {}, wallets: {} };
const falconA = [];
let txns = 0;
for (let r = first; r <= last; r += 8) {
  const rounds = Array.from({ length: Math.min(8, last - r + 1) }, (_, i) => r + i);
  for (const b of await Promise.all(rounds.map(async (n) => (await algod(`/v2/blocks/${n}?format=json`)).block))) {
    for (const root of rootsOf(b)) {
      txns++;
      addToPart(tok, root);
      addToAppPart(app, root);
      if (isFalcon(root)) falconA.push(`${root.sender}@${root['round-time']}`);
    }
  }
}
console.log(`node: ${txns} transactions`);

// Nodely's side: the indexer's roots for the same rounds.
const tokB = { count: {}, wallets: {} };
const appB = { count: {}, wallets: {} };
for (const root of await rootsIn('axfer', first, last)) addToPart(tokB, root);
for (const root of await rootsIn('appl', first, last)) addToAppPart(appB, root);
const falconB = [];
for (let next = null; ; ) {
  const j = await getJSON(`${IDX}/v2/transactions?sig-type=pqsig&min-round=${first}&max-round=${last}&limit=1000${next ? `&next=${encodeURIComponent(next)}` : ''}`);
  for (const t of j?.transactions ?? []) falconB.push(`${t.sender}@${t['round-time']}`);
  if ((j?.transactions ?? []).length < 1000 || !j['next-token']) break;
  next = j['next-token'];
}

function compare(name, a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diffs = [];
  for (const k of keys) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diffs.push(`${k}: node ${JSON.stringify(a[k])} vs indexer ${JSON.stringify(b[k])}`);
  console.log(`${name}: ${keys.size} items, ${diffs.length ? `${diffs.length} DIFFERENT` : 'all match'}`);
  for (const d of diffs.slice(0, 8)) console.log(`  ${d}`);
  return diffs.length === 0;
}
const wallets = (P) => Object.fromEntries(Object.entries(P.count).map(([id, n]) => [id, [n, Object.keys(P.wallets[id]).length]]));
const ok = [
  compare('tokens (transfers, wallets)', partTotals(tok), partTotals(tokB)),
  compare('apps (calls, wallets)', wallets(app), wallets(appB)),
  compare('Falcon transactions', Object.fromEntries(falconA.sort().map((x) => [x, 1])), Object.fromEntries(falconB.sort().map((x) => [x, 1]))),
].every(Boolean);
console.log(ok ? 'ALL MATCH' : 'MISMATCH: send this output back');
process.exit(ok ? 0 : 1);
