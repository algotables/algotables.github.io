// Builders: how much is being built on Algorand in the open, from GitHub's public search of repositories tagged
// "algorand". Read about every six hours. Each count is read on its own, so one that fails doesn't hide the others.
import { getJSON } from './lib.mjs';

const EVERY = 6 * 3600;
const DAY = 86400;
const SEARCH = 'https://api.github.com/search/repositories';
export const MIN_STARS = 20; // a repository is named only once it has this many stars

export const emptyBuilders = () => ({ at: null, total: null, updated30: null, new30: null, new365: null, top: null });

const dayBefore = (nowSec, n) => new Date((nowSec - n * DAY) * 1000).toISOString().slice(0, 10);

export async function refreshBuilders(B, nowSec) {
  if (B.at && nowSec - B.at < EVERY) return 'fresh';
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
  try {
    const j = await getJSON(`${SEARCH}?q=${encodeURIComponent(`topic:algorand pushed:>${dayBefore(nowSec, 30)} stars:>=${MIN_STARS}`)}&sort=stars&order=desc&per_page=20`);
    const rows = (j.items ?? []).filter((x) => !x.archived && !x.fork).map((x) => ({
      name: String(x.full_name), url: String(x.html_url), stars: Number(x.stargazers_count) || 0,
      pushed: String(x.pushed_at).slice(0, 10), description: x.description ? String(x.description).slice(0, 140) : null,
    }));
    if (rows.length) { B.top = rows.slice(0, 15); got.push(`${rows.length} busy repositories`); }
  } catch (e) { got.push(`busy repositories failed: ${e.message}`); }
  if (!got.some((g) => !g.includes('failed'))) throw new Error(got.join('; ') || 'nothing read');
  B.at = nowSec;
  return got.join('; ');
}

export function buildBuilders(B) {
  if (!B?.at || !(B.updated30 > 0)) return null;
  return {
    asOf: B.at, source: 'https://github.com/topics/algorand',
    total: B.total, updated30: B.updated30, new30: B.new30, new365: B.new365,
    top: (B.top ?? []).filter((x) => x.stars >= MIN_STARS),
  };
}
