// Every account the site links to gets a page: what each table knows about it, in one place.
import { readFileSync } from 'node:fs';
// Proposers come from Stake, the largest holders and the addresses in a token's settings from Tokens,
// and the accounts behind projects from Apps. An account that belongs to an app is named as such.

const ROLES = ['creator', 'manager', 'reserve', 'freeze', 'clawback'];
export const REWARDS_POOL = '737777777777777777777777777777777777777777777777777UFEJ2CI';

// Exchanges and Algorand, which the chain can't name: each label cites its source.
let LABELS = JSON.parse(readFileSync(new URL('../registry/labels.json', import.meta.url), 'utf8')).accounts;
export const useLabels = (labels) => (LABELS = labels);
export const labelOf = (address) => LABELS[address] ?? null;

// What the chain itself says an account is: a protocol account, or an app's own account.
function whatItIs(address, { feeSink, appIds, apps }) {
  if (address === feeSink) return { kind: 'protocol', label: 'FeeSink' };
  if (address === REWARDS_POOL) return { kind: 'protocol', label: 'Rewards pool' };
  const named = labelOf(address);
  if (named) return { kind: 'label', label: named.label, of: named.kind, from: named.from, source: named.source };
  const owner = appIds.get(address);
  if (!owner) return null;
  const key = owner.project ?? null;
  return { kind: 'app', id: owner.id, name: apps?.appNames?.[owner.id] ?? null, project: key, projectName: key ? apps?.names?.[key] ?? null : null, projectSlug: key ? apps?.projectSlugs?.[key] ?? null : null };
}

// The Accounts table: every account over the threshold, largest first, as a share of all ALGO.
export function buildLargest({ B, total, feeSink = null, appIds = new Map(), apps = null }) {
  if (!B?.at || !B.rows.length) return null;
  const rows = [...B.rows]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([address, amount, status, eligible, auth], i) => ({
      rank: i + 1,
      address,
      name: B.names[address]?.name ?? null,
      algo: amount / 1e6,
      share: total ? amount / total : null,
      status,
      eligible,
      rekeyed: Boolean(auth),
      what: whatItIs(address, { feeSink, appIds, apps }),
    }));
  const sum = (list) => list.reduce((s, r) => s + r.algo, 0);
  const online = rows.filter((r) => r.status === 'Online');
  const labelled = (kind) => {
    const list = rows.filter((r) => r.what?.kind === 'label' && r.what.of === kind);
    return { accounts: list.length, algo: sum(list) };
  };
  return {
    asOf: B.at,
    round: B.round,
    min: B.min / 1e6,
    total: total ? total / 1e6 : null,
    summary: { accounts: rows.length, held: sum(rows), top10: sum(rows.slice(0, 10)), top100: sum(rows.slice(0, 100)), online: online.length, onlineAlgo: sum(online), eligible: rows.filter((r) => r.eligible).length, rekeyed: rows.filter((r) => r.rekeyed).length, exchanges: labelled('exchange'), foundation: labelled('foundation') },
    rows,
    changes: buildChanges(B, rows),
    exchangeFlow: exchangeFlow(B, rows),
  };
}

// What changed in the largest accounts over a day, week and month: today's balances against the newest daily
// snapshot at least that old. Accounts not in that snapshot had crossed the threshold since, so they're counted, not ranked.
// Net ALGO into (or out of) the labelled exchange accounts: today's balances against the newest daily snapshot at least
// 1, 7 and 30 days old, counting only accounts present in both so one crossing the size threshold doesn't look like a flow.
// Moves between the labelled accounts cancel out in the sum.
export function exchangeFlow(B, rows) {
  const ex = rows.filter((r) => r.what?.kind === 'label' && r.what.of === 'exchange');
  const days = Object.keys(B?.history ?? {}).sort();
  if (!B?.at || !days.length || !ex.length) return null;
  const dayOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
  const today = dayOf(B.at);
  const out = [];
  for (const [window, n] of CHANGE_WINDOWS) {
    const from = [...days].reverse().find((d) => d <= dayOf(B.at - n * 86400) && d < today);
    if (!from) continue;
    const then = B.history[from];
    const both = ex.filter((r) => r.address in then);
    if (both.length < Math.ceil(ex.length * 0.8)) continue;
    out.push({ window, from, accounts: both.length, of: ex.length, change: both.reduce((a, r) => a + (r.algo - then[r.address]), 0), held: both.reduce((a, r) => a + r.algo, 0) });
  }
  return out.length ? out : null;
}
export const CHANGE_WINDOWS = [['24h', 1], ['7d', 7], ['30d', 30]];
export const MIN_CHANGE = 1000; // ALGO
export function buildChanges(B, rows, shown = 10) {
  const days = Object.keys(B?.history ?? {}).sort();
  if (!B?.at || !days.length) return null;
  const dayOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
  const today = dayOf(B.at);
  const out = [];
  for (const [window, n] of CHANGE_WINDOWS) {
    const limit = dayOf(B.at - n * 86400);
    const from = [...days].reverse().find((d) => d <= limit && d < today);
    if (!from) continue;
    const then = B.history[from];
    const moves = [];
    let crossed = 0;
    for (const r of rows) {
      if (!(r.address in then)) crossed++;
      else if (Math.abs(r.algo - then[r.address]) >= MIN_CHANGE) moves.push({ ...r, was: then[r.address], change: r.algo - then[r.address] });
    }
    const pick = (list) => list.slice(0, shown).map(({ rank, address, name, algo, was, change, what }) => ({ rank, address, name, algo, was, change, what }));
    out.push({ window, from, crossed, up: pick(moves.filter((m) => m.change > 0).sort((a, b) => b.change - a.change)), down: pick(moves.filter((m) => m.change < 0).sort((a, b) => a.change - b.change)) });
  }
  return out.length ? out : null;
}

export function buildAccountPages({ stake, tokens, apps, appIds = new Map(), largest = null, flows = null }) {
  const pages = new Map();
  const get = (address, name) => {
    let a = pages.get(address);
    if (!a) pages.set(address, (a = { address, name: null, label: labelOf(address), proposer: null, balance: null, app: null, holdings: [], roles: [], projects: [] }));
    if (name && !a.name) a.name = name;
    return a;
  };

  for (const p of stake?.pages ?? []) get(p.address, p.name).proposer = p;
  // Accounts in a large move get a page too (collect/flows.mjs).
  for (const address of flows?.pageAccounts ?? []) get(address, flows.names?.[address]?.name ?? null);
  for (const r of largest?.rows ?? []) {
    get(r.address, r.name).balance = { rank: r.rank, algo: r.algo, share: r.share, status: r.status, eligible: r.eligible, rekeyed: r.rekeyed, protocol: r.what?.kind === 'protocol' ? r.what.label : null, asOf: largest.asOf };
  }

  // A token's largest holders and settings addresses. A token in the top 100 of any window gives them a page;
  // any other token only adds to pages they already have, and they open the live lookup otherwise.
  const addToken = (t, open) => {
    const i = t.info;
    if (!i || i.deleted) return;
    const token = { id: t.id, name: t.name ?? null, unit: t.unit ?? null };
    i.holders.slice(0, 10).forEach((h, k) => {
      open(h.address, h.name)?.holdings.push({ ...token, amount: h.amount / 10 ** (i.decimals ?? 0), share: i.circulating > 0 ? h.amount / i.circulating : null, rank: k + 1 });
    });
    for (const role of ROLES) {
      const address = i[role];
      const a = address && open(address, i.names?.[address]);
      if (!a) continue;
      const held = a.roles.find((r) => r.id === t.id);
      if (held) held.roles.push(role);
      else a.roles.push({ ...token, roles: [role] });
    }
  };
  for (const t of tokens?.pages ?? []) if (t.holderPages !== false) addToken(t, get);

  if (apps) {
    const table = new Map((apps.projectTable ?? []).map((r) => [r.key, r]));
    const project = (key) => {
      const r = table.get(key);
      return { key, name: apps.names[key] ?? null, slug: apps.projectSlugs?.[key] ?? null, wallets_24h: r?.wallets_24h ?? 0, calls_24h: r?.calls_24h ?? 0, wallets_30d: r?.wallets_30d ?? 0, calls_30d: r?.calls_30d ?? 0 };
    };
    // The accounts behind every project with a page, and every listed project that is one account.
    for (const p of apps.projectPages ?? []) for (const d of p.accounts) get(d.address, d.name).projects.push(project(p.key));
    for (const key of table.keys()) {
      if (key.includes(':')) continue;
      const a = get(key, apps.names[key]);
      if (!a.projects.some((x) => x.key === key)) a.projects.push(project(key));
    }
  }

  for (const t of tokens?.pages ?? []) if (t.holderPages === false) addToken(t, (address) => pages.get(address));

  // Pools, vaults and escrows hold tokens in their app's own account.
  for (const a of pages.values()) {
    const owner = appIds.get(a.address);
    if (!owner) continue;
    const key = owner.project;
    a.app = { id: owner.id, name: apps?.appNames?.[owner.id] ?? null, project: key ?? null, projectName: key ? apps?.names?.[key] ?? null : null, projectSlug: key ? apps?.projectSlugs?.[key] ?? null : null };
  }

  for (const a of pages.values()) {
    a.holdings.sort((x, y) => (y.share ?? 0) - (x.share ?? 0) || x.id - y.id);
    a.roles.sort((x, y) => x.id - y.id);
    a.projects.sort((x, y) => y.wallets_24h - x.wallets_24h || y.calls_30d - x.calls_30d);
  }
  return [...pages.values()];
}
