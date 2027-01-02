// One UTC day of blocks, counted the way the collector counts a backfilled day, and the makers of apps (so the
// projects an app belongs to can be worked out without a single lookup: reading oldest first, every app is seen being made).
import { gzipSync } from 'node:zlib';
import { openSync, readSync, closeSync } from 'node:fs';
import { addToPart, partTotals } from '../collect/tokens.mjs';
import { addToAppPart, appAddress } from '../collect/apps.mjs';
import { isFalcon } from '../collect/quantum.mjs';

const KEEP_ITEMS = 3000; // apps kept per day by most wallets; the collector keeps 1,000 in the year and 3,000 folded
const KEEP_ROWS = 5000; // projects kept per day; the rest add up in `rest`

// A fresh, compact copy of a string. An address built a letter at a time is held by Node as a chain of pieces of about
// 1.5 KB; with millions of apps that filled the reader's memory. The same goes for a slice that keeps its whole source.
const flat = (s) => Buffer.from(s, 'latin1').toString('latin1');

// Walks the app calls in a root and its inner transactions, as the collector's own walker does.
function walk(txn, fn, parent = null) {
  let here = parent;
  if (txn['tx-type'] === 'appl') {
    const a = txn['application-transaction'] ?? {};
    here = a['application-id'] || txn['created-application-index'] || null;
    if (here) fn(here, txn, parent);
  }
  for (const inner of txn['inner-txns'] ?? []) walk(inner, fn, here);
}

export class Makers {
  constructor() {
    this.maker = new Map(); // app id -> the account that made it
    this.at = new Map(); // an app's own account -> its id
    this.fresh = []; // made since the last checkpoint, for the log file
    this.accounts = new Map(); // one copy of each maker's address, shared by all its apps
  }
  // Reads the log of makers back, a piece at a time: the file is too big to hold as one string.
  load(file, chunk = 1 << 22) {
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(chunk);
    let held = 0;
    for (let got; (got = readSync(fd, buf, held, chunk - held, null)) > 0; ) {
      const end = held + got;
      let start = 0;
      for (let nl; (nl = buf.indexOf(10, start)) >= 0 && nl < end; start = nl + 1) {
        const tab = buf.indexOf(9, start);
        if (tab > start && tab < nl - 1) this.add(buf.toString('latin1', start, tab), buf.toString('latin1', tab + 1, nl), false);
      }
      held = end - start;
      buf.copy(buf, 0, start, end);
    }
    closeSync(fd);
  }
  add(id, maker, fresh = true) {
    id = String(id);
    if (this.maker.has(id)) return;
    let one = this.accounts.get(maker);
    if (one === undefined) this.accounts.set((one = flat(maker)), one);
    this.maker.set(id, one);
    this.at.set(flat(appAddress(id)), id);
    if (fresh) this.fresh.push(`${id}\t${one}`);
  }
  // Apps made in a root. One made and deleted inside the same transaction was a throwaway helper: not kept.
  record(root) {
    if (root['tx-type'] !== 'appl') return;
    const made = new Map();
    const deleted = new Set();
    walk(root, (id, txn) => {
      const a = txn['application-transaction'] ?? {};
      if (!a['application-id']) made.set(String(id), txn.sender);
      if (a['on-completion'] === 'delete') deleted.add(String(id));
    });
    for (const [id, maker] of made) if (!deleted.has(id)) this.add(id, maker);
  }
  // The project an app belongs to: its maker, following makers that are apps back to an account (as the collector does,
  // without the registry's names, which are applied when a day is imported).
  projectOf(id) {
    id = String(id);
    let maker = this.maker.get(id) ?? null;
    const visited = new Set([id]);
    while (maker && this.at.has(maker) && !visited.has(this.at.get(maker))) {
      const app = this.at.get(maker);
      visited.add(app);
      if (!this.maker.get(app)) break;
      maker = this.maker.get(app);
    }
    return maker ?? `app:${id}`;
  }
}

export class DayPart {
  constructor(day) {
    Object.assign(this, { day, first: null, last: null, blocks: 0, tok: { count: {}, wallets: {} }, app: { count: {}, wallets: {} }, falcon: [] });
  }
  addBlock(round, roots, makers) {
    this.first ??= round;
    this.last = round;
    this.blocks++;
    for (const root of roots) {
      makers.record(root);
      addToPart(this.tok, root);
      addToAppPart(this.app, root);
      if (isFalcon(root)) this.falcon.push([root.sender, root['round-time']]);
    }
  }
  // The day's file: tokens as { id: [transfers, wallets] }; apps by most wallets; projects keyed by maker.
  finish(makers) {
    const items = [];
    const byProject = new Map();
    for (const [id, n] of Object.entries(this.app.count)) {
      const wallets = Object.keys(this.app.wallets[id]);
      items.push([id, n, wallets.length]);
      const p = byProject.get(makers.projectOf(id)) ?? { calls: 0, apps: 0, wallets: new Set() };
      byProject.set(makers.projectOf(id), p);
      p.calls += n;
      p.apps++;
      for (const w of wallets) p.wallets.add(w);
    }
    const mostWallets = (a, b) => b[2] - a[2] || b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
    items.sort(mostWallets);
    const rows = [...byProject].map(([key, p]) => [key, p.calls, p.wallets.size, p.apps]).sort(mostWallets);
    const rest = rows.slice(KEEP_ROWS).reduce((s, r) => [s[0] + r[1], s[1] + r[2], s[2] + r[3], s[3] + 1], [0, 0, 0, 0]);
    return {
      v: 1,
      day: this.day,
      first: this.first,
      last: this.last,
      blocks: this.blocks,
      tokens: partTotals(this.tok),
      apps: { total: [items.reduce((s, r) => s + r[1], 0), items.length, rows.length], items: items.slice(0, KEEP_ITEMS), rows: rows.slice(0, KEEP_ROWS), rest },
      falcon: this.falcon,
    };
  }
  toJSON() {
    return { day: this.day, first: this.first, last: this.last, blocks: this.blocks, tok: this.tok, app: this.app, falcon: this.falcon };
  }
  static from(j) {
    return Object.assign(new DayPart(j.day), j);
  }
}

export const packDay = (file) => gzipSync(JSON.stringify(file), { level: 9 });
