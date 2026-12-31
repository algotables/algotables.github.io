#!/usr/bin/env node
// Reads blocks from a local algod node, oldest first, and writes one small result file per UTC day:
// out/days/YYYY-MM-DD.json.gz. The blocks themselves are never kept.
//   node reader/run.mjs
// Settings (environment):
//   READER_NODE   the node's address (default: from <data dir>/algod.net, else http://127.0.0.1:8080)
//   READER_TOKEN  the node's admin token (default: read from <data dir>/algod.admin.token)
//   READER_DATA   the node's data directory (default /var/lib/algorand)
//   READER_OUT    where results go (default ./out)
//   READER_FROM   first round when starting fresh (default 1)
//   READER_TO     stop after this round (default: keep following the chain)
//   READER_FOLLOW 0 for an archival node, which has no sync round to move
// Safe to stop and start: progress is saved every few thousand blocks and at the end of each day.
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, appendFileSync, unlinkSync, readFileSync as read } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { rootsOf } from './adapt.mjs';
import { DayPart, Makers, packDay } from './fold.mjs';

const DATA = process.env.READER_DATA || '/var/lib/algorand';
const OUT = process.env.READER_OUT || './out';
const FOLLOW = process.env.READER_FOLLOW !== '0';
const TO = process.env.READER_TO ? Number(process.env.READER_TO) : Infinity;
const CHECKPOINT_EVERY = 5000; // blocks
const PARALLEL = 8;
const utcDay = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tryRead = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return null; } };
const NET = process.env.READER_NODE || (tryRead(`${DATA}/algod.net`) ? `http://${tryRead(`${DATA}/algod.net`).split('\n')[0]}` : 'http://127.0.0.1:8080');
const TOKEN = process.env.READER_TOKEN || tryRead(`${DATA}/algod.admin.token`) || tryRead(`${DATA}/algod.token`) || '';

async function algod(path, init = {}) {
  // The node now and then closes a connection as it is being used again: ask once more rather than stop the reader.
  let res;
  let text;
  for (let tries = 0; ; tries++) {
    try {
      res = await fetch(`${NET}${path}`, { ...init, headers: { 'X-Algo-API-Token': TOKEN, ...(init.headers ?? {}) } });
      text = await res.text();
      break;
    } catch (e) {
      if (tries >= 5) throw e;
      await sleep(500 * (tries + 1));
    }
  }
  if (!res.ok) throw Object.assign(new Error(`${path}: ${res.status} ${text.slice(0, 200)}`), { status: res.status });
  return text ? JSON.parse(text) : {}; // setting the sync round answers with nothing
}

mkdirSync(`${OUT}/days`, { recursive: true });
const STATE = `${OUT}/state.json`;
const PARTIAL = `${OUT}/partial.json.gz`;
const MAKERS = `${OUT}/makers.tsv`;
const atomic = (file, data) => { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); };

const makers = new Makers();
if (existsSync(MAKERS)) for (const line of read(MAKERS, 'utf8').split('\n')) { const [id, maker] = line.split('\t'); if (maker) makers.add(id, maker); }
makers.fresh = [];
let next = existsSync(STATE) ? JSON.parse(read(STATE, 'utf8')).next : Number(process.env.READER_FROM || 1);
let part = existsSync(PARTIAL) ? DayPart.from(JSON.parse(gunzipSync(read(PARTIAL)).toString())) : null;
if (part && part.last != null && part.last + 1 !== next) throw new Error(`saved day ends at round ${part.last} but the reader was to continue at ${next}`);

function checkpoint() {
  if (makers.fresh.length) appendFileSync(MAKERS, `${makers.fresh.join('\n')}\n`);
  makers.fresh = [];
  if (part) atomic(PARTIAL, gzipSync(JSON.stringify(part)));
  else if (existsSync(PARTIAL)) unlinkSync(PARTIAL);
  atomic(STATE, JSON.stringify({ next, at: new Date().toISOString() }));
}
const setSync = (round) => (FOLLOW ? algod(`/v2/ledger/sync/${round}`, { method: 'POST' }).catch((e) => console.log(`sync round not set: ${e.message}`)) : null);

function finishDay() {
  const file = packDay(part.finish(makers));
  atomic(`${OUT}/days/${part.day}.json.gz`, file);
  console.log(`${part.day}: rounds ${part.first} to ${part.last}, ${part.blocks} blocks, ${(file.length / 1e3).toFixed(0)} KB`);
  part = null;
}

async function block(round) {
  for (let tries = 0; ; tries++) {
    try {
      return (await algod(`/v2/blocks/${round}?format=json`)).block;
    } catch (e) {
      if (tries >= 20) throw e;
      await sleep(500 * Math.min(tries + 1, 10)); // not there yet, or the node is busy
    }
  }
}

let stop = false;
process.on('SIGINT', () => (stop = true));
process.on('SIGTERM', () => (stop = true));
console.log(`reading from round ${next} at ${NET}${FOLLOW ? '' : ' (archival)'}; results in ${OUT}`);
let since = Date.now();
let counted = 0;
while (!stop && next <= TO) {
  const tip = (await algod('/v2/status'))['last-round'];
  if (next > tip) { await sleep(tip < 60_000_000 ? 200 : 2000); continue; }
  const end = Math.min(tip, TO, next + CHECKPOINT_EVERY - 1);
  for (let from = next; from <= end && !stop; from += PARALLEL) {
    const rounds = Array.from({ length: Math.min(PARALLEL, end - from + 1) }, (_, i) => from + i);
    const blocks = await Promise.all(rounds.map(block));
    for (const [i, b] of blocks.entries()) {
      const day = utcDay(b.ts);
      if (part && day > part.day) finishDay(); // a block that is earlier than the day being counted stays in it
      part ??= new DayPart(day);
      part.addBlock(rounds[i], rootsOf(b), makers);
      next = rounds[i] + 1;
      counted++;
    }
  }
  checkpoint();
  await setSync(next);
  const secs = (Date.now() - since) / 1000;
  console.log(`round ${next - 1} (${part?.day ?? 'between days'}), tip ${tip}, ${(counted / secs).toFixed(0)} blocks/s, ${makers.maker.size} apps seen`);
  since = Date.now();
  counted = 0;
}
checkpoint();
console.log(stop ? 'stopped; progress saved' : `done at round ${next - 1}`);
