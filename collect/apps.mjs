// App calls -> per-app activity (see activity.mjs): calls, and the wallets that signed for them, per
// app and per project. A project is everything one account deployed, directly or through apps it made.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { IDX, getJSON, spent, addDays, utcDay } from './lib.mjs';
import { nfdNames } from './sources.mjs';
import { WINDOWS, NEAR_WINDOWS, LONG_WINDOWS, GENESIS, foldDay, isFolded, monthOfDay, olderBounds, DAYS, BUCKET, CHUNK, walletKey, dayStartBucket, daysBack, emptyActivity, rootsIn, applyRoot as applyActivity, collectForward, pruneDays, checkDays, windowTotals, recentSeries } from './activity.mjs';

export const START_DAYS = Number(process.env.APP_START_DAYS || 7); // the first run reaches back this many days
export const KEEP = 1000; // apps and projects kept per day, most wallets first; day totals keep everything
const WEEK = 7 * 86_400;
// Published app IDs and the projects they belong to (registry/apps.json). Tests swap in their own.
let REGISTRY = JSON.parse(readFileSync(new URL('../registry/apps.json', import.meta.url), 'utf8'));
export const useRegistry = (registry) => (REGISTRY = registry);

export function emptyApps() {
  return { ...emptyActivity(), meta: {}, projectDays: {}, totals: {}, names: {} };
}

// An app's address: what it signs its own transactions with, and how apps it creates record their maker.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha = (bytes) => createHash('sha512-256').update(bytes).digest();
export function appAddress(id) {
  const seed = Buffer.alloc(13);
  seed.write('appID', 0, 'ascii');
  seed.writeBigUInt64BE(BigInt(id), 5);
  return encodeAddress(sha(seed));
}
// An address from its 32-byte public key: base32 of the key and a 4-byte checksum, without padding.
export function encodeAddress(key) {
  const bytes = Buffer.concat([key, sha(key).subarray(28)]);
  let out = '';
  let value = 0;
  let bits = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits ? out + B32[(value << (5 - bits)) & 31] : out;
}

// Walks a transaction's application calls, inner ones included: fn(appId, txn, parentAppId).
function walkCalls(txn, fn, parent = null) {
  let here = parent;
  if (txn['tx-type'] === 'appl') {
    const a = txn['application-transaction'] ?? {};
    here = a['application-id'] || txn['created-application-index'] || null;
    if (here) fn(here, txn, parent);
  }
  for (const inner of txn['inner-txns'] ?? []) walkCalls(inner, fn, here);
}

// Calls fn(appId, [signer]) for every application call in a transaction and its inner transactions,
// credited to the account that signed the outer one. An app created and deleted inside the same
// transaction is a throwaway helper, so its calls count for the app that made it.
export function eachCall(root, fn) {
  const made = new Map();
  const deleted = new Set();
  const ids = [];
  walkCalls(root, (id, txn, parent) => {
    const a = txn['application-transaction'] ?? {};
    if (!a['application-id']) made.set(id, parent);
    if (a['on-completion'] === 'delete') deleted.add(id);
    ids.push(id);
  });
  const signer = [root.sender];
  for (const id of ids) fn(made.has(id) && deleted.has(id) && made.get(id) ? made.get(id) : id, signer);
}

// The project an app belongs to: its maker, following makers that are apps back to an account. An
// account with an app in the registry takes that project's name, so a team's accounts count as one.
function projects(A) {
  const appAt = new Map();
  for (const id of Object.keys(A.meta)) appAt.set(appAddress(id), id);
  const deployer = (id) => {
    let maker = A.meta[id]?.c ?? null;
    const visited = new Set([String(id)]);
    while (maker && appAt.has(maker) && !visited.has(appAt.get(maker))) {
      const app = appAt.get(maker);
      visited.add(app);
      if (!A.meta[app]?.c) break;
      maker = A.meta[app].c;
    }
    return maker;
  };
  const named = new Map();
  for (const [id, r] of Object.entries(REGISTRY.apps ?? {})) {
    const d = A.meta[id] && deployer(id);
    if (d && r.project && !named.has(d)) named.set(d, `name:${r.project}`);
  }
  const cache = new Map();
  const of = (id) => {
    if (!cache.has(id)) {
      const d = deployer(id);
      cache.set(id, d ? (named.get(d) ?? d) : `app:${id}`);
    }
    return cache.get(id);
  };
  // The accounts behind a project: every deployer under a registry name, or the deployer itself.
  of.accounts = (key) => (key.startsWith('name:') ? [...named].filter(([, k]) => k === key).map(([d]) => d) : key.startsWith('app:') ? [] : [key]);
  of.named = named;
  return of;
}

// Days closed before a registry entry was added keep the deployer's own key; it joins its project
// here. When it joins a project that already had that day, wallets that used both count twice.
function projectDaysNow(A, projectOf) {
  const out = {};
  for (const [day, rows] of Object.entries(A.projectDays)) {
    const d = (out[day] = {});
    for (const [key, r] of Object.entries(rows)) {
      const k = projectOf.named.get(key) ?? key;
      d[k] = d[k] ? d[k].map((v, i) => v + r[i]) : r;
    }
  }
  return out;
}

// Which app owns each app account, and that app's project, for every app seen or named.
export { projects as projectOfApp };
export function appAccounts(A) {
  const of = projects(A);
  const owners = new Map();
  for (const id of new Set([...Object.keys(A.meta), ...Object.keys(REGISTRY.apps ?? {})])) owners.set(appAddress(id), { id: Number(id), project: of(id) });
  return owners;
}

// A project's address on the site: its registry name, its deployer's address, or its one app.
export function projectSlug(key) {
  if (key.startsWith('app:')) return `app-${key.slice(4)}`;
  if (!key.startsWith('name:')) return key;
  return key.slice(5).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
}
export const PAGE_TOP = 100; // a project in the top 100 of any window gets a page, as does every named one

// Records the makers of apps created in a chunk, and looks up the others before the chunk is applied,
// so every day's projects are complete. Returns false (stop for this run) when lookups run out.
// Apps deleted in the chunk are marked, since they can't be called again (see pruneApps).
// Every maker is stamped with the day of its call, so the prune keeps it even when the run ends before the
// chunk is applied: a chunk needing more lookups than one run can make then finishes over several runs,
// instead of looking up the same apps again every run.
export async function prepare(A, roots, budget) {
  const needed = new Map();
  const gone = new Set();
  for (const root of roots) {
    const day = utcDay(root['round-time']);
    const made = new Map();
    const deleted = new Set();
    const called = [];
    walkCalls(root, (id, txn) => {
      const a = txn['application-transaction'] ?? {};
      if (!a['application-id']) made.set(String(id), txn.sender);
      if (a['on-completion'] === 'delete') deleted.add(String(id));
      called.push(String(id));
    });
    for (const [id, maker] of made) if (!deleted.has(id) && !A.meta[id]) A.meta[id] = { c: maker, d: day };
    for (const id of called) if (!made.has(id) && !A.meta[id]) needed.set(id, day);
    for (const id of deleted) if (!made.has(id)) gone.add(id);
  }
  for (const [id, day] of needed) {
    if (A.meta[id]) continue;
    if (budget.lookups <= 0 || spent(budget.reserveMs)) return false;
    const j = await getJSON(`${IDX}/v2/applications/${id}?include-all=true`, { allow: [404] });
    A.meta[id] = { c: j?.application?.params?.creator ?? null, d: day };
    budget.lookups--;
  }
  for (const id of gone) A.meta[id].x = 1;
  return true;
}

// A closed day, forward or backfilled: every app's and project's calls and distinct wallets, and the
// totals; then only the apps and projects with the most wallets stay in the per-day maps.
// walletsOf(id) lists the wallets that called an app that day.
function closeWith(A, day, counts, walletsOf) {
  const projectOf = projects(A);
  const P = {};
  const appRows = [];
  for (const [id, n] of Object.entries(counts)) {
    const wallets = walletsOf(id);
    appRows.push([id, [n, wallets.length]]);
    const p = (P[projectOf(id)] ??= { calls: 0, apps: 0, wallets: new Set() });
    p.calls += n;
    p.apps++;
    for (const w of wallets) p.wallets.add(w);
  }
  // Makers are kept for every app used in the last year, so the backfill doesn't look them up again.
  for (const id of Object.keys(counts)) if (A.meta[id] && !(A.meta[id].d >= day)) A.meta[id].d = day;
  const rows = Object.entries(P).map(([key, p]) => [key, [p.calls, p.wallets.size, p.apps]]);
  A.totals[day] = [rows.reduce((s, [, r]) => s + r[0], 0), appRows.length, rows.length];
  const mostWallets = (a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0];
  A.projectDays[day] = Object.fromEntries(rows.sort(mostWallets).slice(0, KEEP));
  A.days[day] = Object.fromEntries(appRows.sort(mostWallets).slice(0, KEEP));
}

// Forward collection: the wallets last seen inside the day, while the recent buckets still hold it.
function closeProjects(A, day) {
  const from = dayStartBucket(day);
  closeWith(A, day, A.curCount, (id) => Object.entries(A.seen[id] ?? {}).filter(([, b]) => b >= from).map(([w]) => w));
}

// Rounds since the last run. The first run starts START_DAYS ago, so the 24-hour and 7-day windows
// are whole from the start; the backfill below fills in the longer ones.
export async function appsForward(A, chainDays, to, today, capBytes, reserveMs, maxLookups) {
  const budget = { lookups: maxLookups, reserveMs };
  // Registry apps first, so their projects are named from the first day.
  for (const id of Object.keys(REGISTRY.apps ?? {})) {
    if (A.meta[id] || spent(reserveMs)) continue;
    const j = await getJSON(`${IDX}/v2/applications/${id}?include-all=true`, { allow: [404] });
    A.meta[id] = { c: j?.application?.params?.creator ?? null };
  }
  let blocked = false;
  const kind = {
    type: 'appl',
    each: eachCall,
    prepare: async (roots) => {
      const ok = await prepare(A, roots, budget);
      if (!ok) blocked = true;
      return ok;
    },
    onClose: closeProjects,
  };
  const result = await collectForward(A, kind, { chainDays, to, startDay: addDays(today, -START_DAYS), capBytes, reserveMs });
  return `${result}, ${maxLookups - budget.lookups} makers looked up${blocked && budget.lookups <= 0 ? ', paused for more lookups' : ''}`;
}

export const applyAppRoot = (A, root) => applyActivity(A, root, { each: eachCall, onClose: closeProjects });

// A day collected out of order (backfill): calls and the set of wallets per app.
export function addToAppPart(P, root) {
  eachCall(root, (id, [signer]) => {
    P.count[id] = (P.count[id] ?? 0) + 1;
    (P.wallets[id] ??= {})[walletKey(signer)] = 1;
  });
}
export const closeAppPart = (A, P) => closeWith(A, P.day, P.count, (id) => Object.keys(P.wallets[id]));

// Days older than the year live on as months (see activity.mjs): the apps are folded there; the projects
// (calls, wallet-days and apps used) and the month's total calls are kept alongside. A month keeps its 3,000
// busiest projects, the rest adding up in `po`.
export function foldAppDay(A, day, items, projectRows, total) {
  if (isFolded(A, day)) return;
  const M = ((A.arch ??= { months: {} }).months[monthOfDay(day)] ??= { m: 0, c: {}, o: [0, 0] });
  M.t = (M.t ?? 0) + total;
  const P = (M.p ??= {});
  for (const [key, r] of Object.entries(projectRows)) P[key] = P[key] ? P[key].map((v, i) => v + r[i]) : [...r];
  const keys = Object.keys(P);
  if (keys.length > 4_500) {
    M.po ??= [0, 0, 0];
    for (const key of keys.sort((a, b) => P[b][0] - P[a][0] || (a < b ? -1 : 1)).slice(3_000)) {
      for (let i = 0; i < 3; i++) M.po[i] += P[key][i];
      delete P[key];
    }
  }
  foldDay(A, day, items);
}

// A day collected out of order from before the year: no makers are looked up, so an app whose maker isn't known
// counts as a project of its own.
export function foldAppPart(A, P) {
  const projectOf = projects(A);
  const items = {};
  const byProject = {};
  let total = 0;
  for (const [id, n] of Object.entries(P.count)) {
    const wallets = Object.keys(P.wallets[id]);
    items[id] = [n, wallets.length];
    total += n;
    const p = (byProject[projectOf(id)] ??= { calls: 0, apps: 0, wallets: new Set() });
    p.calls += n;
    p.apps++;
    for (const w of wallets) p.wallets.add(w);
  }
  const rows = Object.fromEntries(Object.entries(byProject).map(([key, p]) => [key, [p.calls, p.wallets.size, p.apps]]));
  foldAppDay(A, P.day, Object.fromEntries(Object.entries(items).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]).slice(0, 3_000)), rows, total);
}

// True once every day from the first block to a year ago is folded.
export function appArchiveDone(A, today) {
  for (let day = addDays(today, -DAYS - 1); day >= GENESIS; day = addDays(day, -1)) if (!isFolded(A, day)) return false;
  return true;
}

// The whole days from DAYS days ago up to where forward collection began, so the longer windows don't
// wait for days to pass. Oldest first, like forward collection: an app made on one day and called on a
// later one is known from its creation, so only apps made before the window need their maker looked up.
// A day can take several runs; its progress is kept in A.part.
export async function appsBackfill(A, chainDays, today, reserveMs, maxLookups) {
  if (A.start == null) return 'waiting for forward collection to start';
  const budget = { lookups: maxLookups, reserveMs };
  let finished = 0;
  let blocked = false;
  while (!spent(reserveMs)) {
    if (!A.part) {
      let day = addDays(today, -DAYS);
      while (day < A.start && A.totals[day]) day = addDays(day, 1);
      if (day >= A.start) {
        // The year is whole: carry on below it, newest first.
        day = addDays(today, -DAYS - 1);
        while (day >= GENESIS && isFolded(A, day)) day = addDays(day, -1);
        if (day < GENESIS) break;
        const [first, last] = await olderBounds(A, chainDays, day);
        A.part = { day, next: first, last, count: {}, wallets: {} };
      } else {
        const D = chainDays[day];
        if (!D || D.last - D.first + 1 !== D.blocks) throw new Error(`no complete header data for ${day}`);
        A.part = { day, next: D.first, last: D.last, count: {}, wallets: {} };
      }
    }
    const P = A.part;
    const end = Math.min(P.last, P.next + CHUNK - 1);
    const batch = await rootsIn('appl', P.next, end);
    if (P.day >= addDays(today, -DAYS) && !(await prepare(A, batch, budget))) {
      blocked = true;
      break;
    }
    for (const root of batch) addToAppPart(P, root);
    P.next = end + 1;
    if (P.next > P.last) {
      if (P.day < addDays(today, -DAYS)) foldAppPart(A, P);
      else closeAppPart(A, P);
      A.part = null;
      finished++;
    }
  }
  const pending = A.part ? `, ${A.part.day} in progress` : '';
  return `${finished} days finished${pending}, ${maxLookups - budget.lookups} makers looked up${blocked && budget.lookups <= 0 ? ', paused for more lookups' : ''}, ${appDaysMissing(A, today)} to go`;
}

// Whole days still to backfill (forward collection covers its start day onward).
export function appDaysMissing(A, today) {
  if (A.start == null) return DAYS;
  let missing = 0;
  for (let day = addDays(A.start, -1); day >= addDays(today, -DAYS); day = addDays(day, -1)) if (!A.totals[day]) missing++;
  return missing;
}

// Weekly NFD names for the accounts behind the busiest projects.
export async function refreshAppNames(A, keys, nowSec, maxBatches, reserveMs) {
  const due = keys.filter((k) => !k.includes(':') && (!A.names[k] || nowSec - A.names[k].at > WEEK)).slice(0, maxBatches * 20);
  for (const [address, name] of Object.entries(await nfdNames(due, reserveMs))) A.names[address] = { at: nowSec, name };
  return `${due.length} checked, ${Object.values(A.names).filter((n) => n.name).length} named`;
}

// Old days go; makers and names are kept only for apps used in the last year and their projects.
// A deleted app's maker goes once the days it was called on are closed, unless a day's list still has it.
export function pruneApps(A, today) {
  for (const day of Object.keys(A.days)) {
    if (day < addDays(today, -DAYS)) foldAppDay(A, day, A.days[day], A.projectDays[day] ?? {}, A.totals[day]?.[0] ?? 0);
  }
  pruneDays(A, today);
  const oldest = addDays(today, -DAYS);
  for (const map of [A.projectDays, A.totals]) for (const day of Object.keys(map)) if (day < oldest) delete map[day];
  const used = new Set([...Object.keys(A.curCount), ...Object.keys(A.seen), ...Object.keys(A.part?.count ?? {}), ...Object.values(A.days).flatMap((d) => Object.keys(d))]);
  for (const [id, m] of Object.entries(A.meta)) if (m.d >= oldest && !m.x) used.add(id);
  const projectOf = projects(A);
  const makers = new Set([...used].map((id) => A.meta[id]?.c).filter(Boolean));
  for (const id of Object.keys(A.meta)) if (!used.has(id) && !makers.has(appAddress(id)) && !REGISTRY.apps?.[id]) delete A.meta[id];
  const keys = new Set([...used].map(projectOf));
  for (const d of Object.values(A.projectDays)) for (const k of Object.keys(d)) keys.add(k);
  for (const k of Object.keys(A.names)) if (!keys.has(k)) delete A.names[k];
}

export function verifyApps(A, before, chainDays) {
  const fail = (message) => {
    throw new Error(`apps: ${message}`);
  };
  checkDays(A, before, chainDays, fail);
  if (A.part && A.part.next > A.part.last + 1) fail('the backfill cursor ran past its day');
  if (A.part && A.start && A.part.day >= A.start) fail(`backfilling ${A.part.day}, which forward collection covers`);
  for (const [day, rows] of Object.entries(A.projectDays)) {
    for (const [key, [calls, wallets, apps]] of Object.entries(rows)) {
      if (!(calls >= 1 && wallets >= 1 && wallets <= calls && apps >= 1 && apps <= calls)) fail(`${day} project ${key} has ${calls} calls, ${wallets} wallets and ${apps} apps`);
    }
    const t = A.totals[day];
    if (!t || t[0] < Object.values(rows).reduce((s, r) => s + r[0], 0)) fail(`${day} totals don't cover its projects`);
  }
}

// The leaderboards: projects and apps for each window, most wallets first. 1h and 24h run up to the
// newest block collected; the others are whole UTC days up to yesterday, with wallets as a daily average.
// Names come from the registry (naming an app names its project), then the deployer's NFD.
// The share chart: for each window, its own four busiest projects beside all app calls. Up to 180 days it has a column a
// day (whole days only); a year and longer, a column a month, starting with the first that had a real amount of app use.
// A project keeps its colour from window to window, and no two projects in one window share one.
function appShares(A, projectOf, projectDays, today) {
  const days = {};
  const months = {};
  const add = (into, at, total, rows) => {
    const c = (into[at] ??= { at, total: 0, by: {} });
    c.total += total;
    for (const [key, r] of rows) c.by[key] = (c.by[key] ?? 0) + r[0];
  };
  for (const [month, M] of Object.entries(A.arch?.months ?? {})) add(months, month, M.t ?? 0, Object.entries(M.p ?? {}).map(([key, r]) => [projectOf.named.get(key) ?? key, r]));
  for (const [day, [calls]] of Object.entries(A.totals)) {
    const rows = Object.entries(projectDays[day] ?? {});
    add(months, monthOfDay(day), calls, rows);
    if (day < today) add(days, day, calls, rows);
  }
  const inOrder = (o) => Object.values(o).sort((a, b) => (a.at < b.at ? -1 : 1));
  const byDay = inOrder(days);
  let byMonth = inOrder(months);
  byMonth = byMonth.slice(Math.max(0, byMonth.findIndex((m) => m.total >= 100_000)));
  const range = (label, unit, cols) => {
    const sum = {};
    for (const c of cols) for (const [key, n] of Object.entries(c.by)) sum[key] = (sum[key] ?? 0) + n;
    const keys = Object.entries(sum).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 4).map(([key]) => key);
    return { label, unit, keys, rows: cols.map((c) => ({ at: c.at, total: c.total, calls: keys.map((key) => c.by[key] ?? 0) })) };
  };
  const ranges = [
    ...[7, 30, 60, 90, 180].filter((n) => byDay.length > n).map((n) => range(`${n}d`, 'day', byDay.slice(-n))),
    ...[['1y', 12], ['3y', 36]].filter(([, n]) => byMonth.length > n).map(([label, n]) => range(label, 'month', byMonth.slice(-n))),
  ];
  if (byMonth.length >= 3) ranges.push(range('All', 'month', byMonth));
  // Colours are dealt from the year's projects outwards, so the usual four keep the first four.
  const first = [...ranges].sort((a, b) => (b.label === '1y') - (a.label === '1y'));
  const colors = {};
  for (const key of first.flatMap((r) => r.keys)) {
    if (colors[key]) continue;
    const taken = new Set(ranges.filter((r) => r.keys.includes(key)).flatMap((r) => r.keys.map((k) => colors[k])));
    let c = 1;
    while (taken.has(c)) c++;
    colors[key] = c;
  }
  return { ranges, colors };
}

export function buildApps(A, today, { top = 500 } = {}) {
  if (A.last == null) return null;
  const projectOf = projects(A);
  const projectDays = projectDaysNow(A, projectOf);
  const apps = windowTotals(A, today);
  const yesterday = addDays(today, -1);
  const lastBucket = Math.floor(A.last / BUCKET);
  // Forward collection runs from A.start and the backfill fills in the days before it, oldest first,
  // so the days run from firstDay, with a gap while the backfill is under way.
  const firstDay = Object.keys(A.totals).sort()[0] ?? A.start;
  const out = { asOf: A.last, start: A.start, from: firstDay, windows: {} };
  const byWallets = (a, b) => b.wallets - a.wallets || b.calls - a.calls || String(a.key ?? a.id).localeCompare(String(b.key ?? b.id));
  const full = {};

  for (const w of WINDOWS) {
    const W = apps[w];
    let total = 0;
    let projectRows;
    if (w === '1h' || w === '24h') {
      const from = lastBucket - (w === '1h' ? 12 : 288) + 1;
      total = Object.values(W.counts).reduce((a, b) => a + b, 0);
      const P = {};
      for (const [id, calls] of Object.entries(W.counts)) {
        const p = (P[projectOf(id)] ??= { calls: 0, apps: 0, wallets: new Set() });
        p.calls += calls;
        p.apps++;
        for (const [wallet, b] of Object.entries(A.seen[id] ?? {})) if (b >= from) p.wallets.add(wallet);
      }
      projectRows = Object.entries(P).map(([key, p]) => ({ key, calls: p.calls, wallets: p.wallets.size, apps: p.apps }));
    } else {
      const days = W.days;
      total = days.reduce((s, d) => s + (A.totals[d]?.[0] ?? 0), 0);
      const P = {};
      for (const d of days) {
        for (const [key, [calls, wallets, n]] of Object.entries(projectDays[d] ?? {})) {
          const p = (P[key] ??= { calls: 0, walletDays: 0, appDays: 0 });
          p.calls += calls;
          p.walletDays += wallets;
          p.appDays += n;
        }
      }
      if (w in LONG_WINDOWS) {
        // Folded months from the one the window starts in; a project's key is as it was when the day was folded.
        const firstMonth = monthOfDay(w === 'all' ? GENESIS : addDays(yesterday, -(LONG_WINDOWS[w] - 1)));
        for (const [month, M] of Object.entries(A.arch?.months ?? {})) {
          if (month < firstMonth) continue;
          total += M.t ?? 0;
          for (const [key, [calls, wallets, n]] of Object.entries(M.p ?? {})) {
            const k = projectOf.named.get(key) ?? key;
            const p = (P[k] ??= { calls: 0, walletDays: 0, appDays: 0 });
            p.calls += calls;
            p.walletDays += wallets;
            p.appDays += n;
          }
        }
      }
      const span = Math.max(1, W.coverage.days);
      projectRows = Object.entries(P).map(([key, p]) => ({ key, calls: p.calls, wallets: p.walletDays / span, apps: p.appDays / span }));
    }
    projectRows.sort(byWallets);
    projectRows.forEach((r, i) => Object.assign(r, { rank: i + 1, share: total ? r.calls / total : 0 }));
    full[w] = { projects: new Map(projectRows.map((r) => [r.key, r])), apps: W };
    const appRows = Object.entries(W.counts)
      .map(([id, calls]) => ({ id: Number(id), project: projectOf(id), calls, wallets: W.wallets[id] ?? 0, share: total ? calls / total : 0 }))
      .sort(byWallets);
    appRows.forEach((r, i) => (r.rank = i + 1));
    out.windows[w] = { coverage: W.coverage, total, projects: projectRows.length, apps: appRows.length, projectRows: projectRows.slice(0, top), appRows: appRows.slice(0, top) };
  }
  out.shares = appShares(A, projectOf, projectDays, today);
  const keys = new Set([...Object.keys(out.shares.colors), ...WINDOWS.flatMap((w) => [...out.windows[w].projectRows.map((r) => r.key), ...out.windows[w].appRows.map((r) => r.project)])]);
  out.names = Object.fromEntries([...keys].map((k) => [k, k.startsWith('name:') ? k.slice(5) : A.names[k]?.name ?? null]).filter(([, n]) => n));
  out.appNames = Object.fromEntries(Object.entries(REGISTRY.apps ?? {}).map(([id, r]) => [id, r.name]));
  // Every window side by side, for each project and app on any leaderboard.
  const side = (get) => Object.fromEntries(WINDOWS.flatMap((w) => {
    const v = get(w);
    return [[`calls_${w}`, v?.calls ?? 0], [`wallets_${w}`, Number((v?.wallets ?? 0).toFixed(2))]];
  }));
  out.projectTable = [...new Set(WINDOWS.flatMap((w) => out.windows[w].projectRows.map((r) => r.key)))].map((key) => ({ key, name: out.names[key] ?? null, ...side((w) => full[w].projects.get(key)) }));
  out.appTable = [...new Set(WINDOWS.flatMap((w) => out.windows[w].appRows.map((r) => String(r.id))))].map((id) => ({
    id: Number(id),
    name: out.appNames[id] ?? null,
    project: projectOf(id),
    ...side((w) => ({ calls: full[w].apps.counts[id] ?? 0, wallets: full[w].apps.wallets[id] ?? 0 })),
  }));
  out.daily = daysBack(yesterday, DAYS).reverse().filter((d) => A.totals[d]).map((d) => ({ day: d, calls: A.totals[d][0], apps: A.totals[d][1], projects: A.totals[d][2] }));
  out.recent = recentSeries(A);
  // Calls each month, for the long windows' charts: the folded months and the year's days added up.
  const monthly = {};
  for (const [month, M] of Object.entries(A.arch?.months ?? {})) monthly[month] = M.t ?? 0;
  for (const [day, t] of Object.entries(A.totals)) monthly[monthOfDay(day)] = (monthly[monthOfDay(day)] ?? 0) + t[0];
  out.monthly = Object.entries(monthly).sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, n]) => ({ month, n }));

  // Project pages: every project in the top PAGE_TOP of any window, and every named one.
  const pageKeys = new Set();
  for (const w of NEAR_WINDOWS) {
    out.windows[w].projectRows.forEach((r, i) => {
      if (i < PAGE_TOP || r.key.startsWith('name:')) pageKeys.add(r.key);
    });
  }
  const slugs = new Map();
  const taken = new Set();
  for (const key of pageKeys) {
    let slug = projectSlug(key);
    for (let n = 2; taken.has(slug); n++) slug = `${projectSlug(key)}-${n}`;
    taken.add(slug);
    slugs.set(key, slug);
  }
  out.projectSlugs = Object.fromEntries(slugs);
  // Each page project's apps, with the last 24 hours and the last 30 days side by side.
  const appsOf = new Map();
  for (const w of ['24h', '30d']) {
    for (const [id, calls] of Object.entries(apps[w].counts)) {
      const key = projectOf(id);
      if (!pageKeys.has(key)) continue;
      if (!appsOf.has(key)) appsOf.set(key, new Map());
      const list = appsOf.get(key);
      if (!list.has(id)) list.set(id, { id: Number(id), name: out.appNames[id] ?? null });
      Object.assign(list.get(id), { [`calls_${w}`]: calls, [`wallets_${w}`]: apps[w].wallets[id] ?? 0 });
    }
  }
  // The day being collected, per project, so the newest column of a chart isn't missing.
  const current = {};
  if (A.cur) {
    const from = dayStartBucket(A.cur);
    for (const [id, n] of Object.entries(A.curCount)) {
      const key = projectOf(id);
      if (!pageKeys.has(key)) continue;
      const p = (current[key] ??= { calls: 0, apps: 0, wallets: new Set() });
      p.calls += n;
      p.apps++;
      for (const [wallet, b] of Object.entries(A.seen[id] ?? {})) if (b >= from) p.wallets.add(wallet);
    }
  }
  const series = daysBack(yesterday, DAYS).reverse().filter((d) => firstDay && d >= firstDay); // a project's page charts up to its last year
  if (A.cur && A.cur > (series.at(-1) ?? '')) series.push(A.cur);
  out.projectPages = [...pageKeys].map((key) => {
    const list = [...(appsOf.get(key)?.values() ?? [])].sort((a, b) => (b.wallets_24h ?? 0) - (a.wallets_24h ?? 0) || (b.wallets_30d ?? 0) - (a.wallets_30d ?? 0) || (b.calls_30d ?? 0) - (a.calls_30d ?? 0));
    return {
      key,
      slug: slugs.get(key),
      name: out.names[key] ?? null,
      accounts: projectOf.accounts(key).map((address) => ({ address, name: A.names[address]?.name ?? null })),
      windows: Object.fromEntries(WINDOWS.map((w) => {
        const r = full[w].projects.get(key);
        return [w, r ? { wallets: r.wallets, calls: r.calls, apps: r.apps, rank: r.rank, share: r.share } : { wallets: 0, calls: 0, apps: 0, rank: null, share: 0 }];
      })),
      daily: series.map((day) => {
        const v = projectDays[day]?.[key];
        if (projectDays[day]) return { day, calls: v?.[0] ?? 0, wallets: v?.[1] ?? 0, apps: v?.[2] ?? 0 };
        if (day === A.cur) return { day, calls: current[key]?.calls ?? 0, wallets: current[key]?.wallets.size ?? 0, apps: current[key]?.apps ?? 0, partial: true };
        return { day, calls: null, wallets: null, apps: null };
      }),
      apps: list.slice(0, 50),
      appsListed: list.length,
      sources: Object.entries(REGISTRY.apps ?? {}).filter(([, r]) => `name:${r.project}` === key).map(([id, r]) => ({ id: Number(id), name: r.name, source: r.source })),
    };
  });
  return out;
}

// Project keys worth naming: the top of every list first.
export function projectKeys(built) {
  const lists = Object.values(built?.windows ?? {}).map((w) => w.projectRows.map((r) => r.key));
  const keys = new Set();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) keys.add(l[i]);
  return [...keys];
}
