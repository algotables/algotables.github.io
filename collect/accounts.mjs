// Every account the site links to gets a page: what each table knows about it, in one place.
// Proposers come from Stake, the largest holders and the addresses in a token's settings from Tokens,
// and the accounts behind projects from Apps. An account that belongs to an app is named as such.

const ROLES = ['creator', 'manager', 'reserve', 'freeze', 'clawback'];

export function buildAccountPages({ stake, tokens, apps, appIds = new Map() }) {
  const pages = new Map();
  const get = (address, name) => {
    let a = pages.get(address);
    if (!a) pages.set(address, (a = { address, name: null, proposer: null, app: null, holdings: [], roles: [], projects: [] }));
    if (name && !a.name) a.name = name;
    return a;
  };

  for (const p of stake?.pages ?? []) get(p.address, p.name).proposer = p;

  for (const t of tokens?.pages ?? []) {
    const i = t.info;
    if (!i || i.deleted) continue;
    const token = { id: t.id, name: t.name ?? null, unit: t.unit ?? null };
    i.holders.forEach((h, k) => {
      get(h.address, h.name).holdings.push({ ...token, amount: h.amount / 10 ** (i.decimals ?? 0), share: i.circulating > 0 ? h.amount / i.circulating : null, rank: k + 1 });
    });
    for (const role of ROLES) {
      const address = i[role];
      if (!address) continue;
      const a = get(address, i.names?.[address]);
      const held = a.roles.find((r) => r.id === t.id);
      if (held) held.roles.push(role);
      else a.roles.push({ ...token, roles: [role] });
    }
  }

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
