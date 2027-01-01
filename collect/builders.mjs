// Builders: how much is being built on Algorand in the open, from GitHub's public search of repositories tagged
// "algorand". Read about every six hours. Each count is read on its own, so one that fails doesn't hide the others.
import { getJSON } from './lib.mjs';

const EVERY = 6 * 3600;
const DAY = 86400;
const SEARCH = 'https://api.github.com/search/repositories';
// The teams whose repositories are listed: all their public, non-archived, non-forked projects.
export const ORGS = [['algorand', 'Algorand'], ['algorandfoundation', 'Algorand (core repos)'], ['TxnLab', 'TxnLab'], ['algonode', 'Nodely'], ['perawallet', 'Pera Wallet'], ['akita-protocol', 'Akita Labs'], ['GalaxyPay', 'Galaxy Pay'], ['Folks-Finance', 'Folks Finance'], ['GoPlausible', 'GoPlausible'], ['tinymanorg', 'Tinyman'], ['algotables', 'ALGO Tables']];
// Personal accounts among them: GitHub serves these under /users/, not /orgs/.
const USERS = new Set(['algotables']);

export const emptyBuilders = () => ({ at: null, total: null, updated30: null, new30: null, new365: null, orgs: null });

const dayBefore = (nowSec, n) => new Date((nowSec - n * DAY) * 1000).toISOString().slice(0, 10);

export async function refreshBuilders(B, nowSec) {
  if (B.at && ORGS.every(([login]) => B.orgs?.[login]) && nowSec - B.at < EVERY) return 'fresh';
  const got = [];
  const count = async (key, q, label) => {
    try {
      const j = await getJSON(`${SEARCH}?q=${encodeURIComponent(q)}&per_page=1`);
      if (Number.isFinite(j.total_count)) { B[key] = j.total_count; got.push(label); }
    } catch (e) { got.push(`${label} failed: ${e.message}`); }
  };
  await count('total', 'topic:algorand', 'repositories');
  await count('updated30', `topic:algorand pushed:>${dayBefore(nowSec, 30)}`, 'updated in 30 days');
  await count('new30', `topic:algorand created:>${dayBefore(nowSec, 30)}`, 'new in 30 days');
  await count('new365', `topic:algorand created:>${dayBefore(nowSec, 365)}`, 'new in a year');
  B.orgs = B.orgs ?? {};
  for (const [login] of ORGS) {
    try {
      const base = `https://api.github.com/${USERS.has(login) ? 'users' : 'orgs'}/${login}`;
      const info = await getJSON(base);
      const list = await getJSON(`${base}/repos?type=${USERS.has(login) ? 'owner' : 'public'}&sort=pushed&direction=desc&per_page=100`);
      const repos = (Array.isArray(list) ? list : []).filter((x) => !x.fork && !x.archived).map((x) => ({
        name: String(x.full_name), url: String(x.html_url), stars: Number(x.stargazers_count) || 0, pushed: String(x.pushed_at).slice(0, 10),
        description: x.description ? String(x.description).slice(0, 140) : null,
      }));
      B.orgs[login] = { total: Number(info.public_repos) || repos.length, repos };
      got.push(`${login}: ${repos.length} repositories`);
    } catch (e) { got.push(`${login} failed: ${e.message}`); }
  }
  if (!got.some((g) => !g.includes('failed'))) throw new Error(got.join('; ') || 'nothing read');
  B.at = nowSec;
  return got.join('; ');
}

export function buildBuilders(B) {
  if (!B?.at || !(B.updated30 > 0)) return null;
  const since = new Date((B.at - 30 * DAY) * 1000).toISOString().slice(0, 10);
  const teams = ORGS.filter(([login]) => B.orgs?.[login]).map(([login, name]) => {
    const o = B.orgs[login];
    const recent = o.repos.filter((r) => r.pushed >= since);
    return { login, name, url: `https://github.com/${login}`, updated30: recent.length, total: o.total, recent };
  });
  const top = teams.flatMap((t) => t.recent).sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name)).slice(0, 15);
  return {
    asOf: B.at, source: 'https://github.com/topics/algorand',
    total: B.total, updated30: B.updated30, new30: B.new30, new365: B.new365,
    teams: teams.map(({ recent, ...t }) => t), top,
  };
}
