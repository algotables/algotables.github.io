// Movers: what's busier or quieter than usual. Each token and project's active wallets over the last 24 hours
// against its average day over the last 30 (both are measured as distinct wallets, so they compare). Only the
// ones with enough traffic to mean something are listed.
export const MIN_BUSY = 50; // wallets in the last 24 hours before a rise counts
export const MIN_USUAL = 100; // wallets on an average day before a fall counts
export const SHOWN = 25;

// rows: [{ ...item, now: wallets in the last 24 hours, usual: wallets on an average day over 30 }]
export function movers(rows) {
  const up = rows
    .filter((r) => r.now >= MIN_BUSY && r.now >= 2 * Math.max(r.usual, 1))
    .map((r) => ({ ...r, change: r.now - r.usual, ratio: r.usual >= 1 ? r.now / r.usual : null }))
    .sort((a, b) => b.change - a.change)
    .slice(0, SHOWN);
  const down = rows
    .filter((r) => r.usual >= MIN_USUAL && r.now <= 0.5 * r.usual)
    .map((r) => ({ ...r, change: r.now - r.usual, ratio: r.now / r.usual }))
    .sort((a, b) => a.change - b.change)
    .slice(0, SHOWN);
  return { up, down };
}

// From the built tokens and apps: the leaderboards' 24-hour and 30-day columns side by side.
export function buildMovers(tokens, apps) {
  if (!tokens || !apps) return null;
  const tokenRows = tokens.table.map((t) => ({ id: t.id, name: t.name, unit: t.unit, now: t.wallets_24h, usual: t.wallets_30d, transfers: t.transfers_24h }));
  const usual = new Map(apps.windows['30d'].projectRows.map((p) => [p.key, p.wallets]));
  const keys = new Set([...apps.windows['24h'].projectRows.map((p) => p.key), ...usual.keys()]);
  const today = new Map(apps.windows['24h'].projectRows.map((p) => [p.key, p]));
  const projectRows = [...keys].map((key) => ({ key, apps: today.get(key)?.apps ?? null, calls: today.get(key)?.calls ?? 0, now: today.get(key)?.wallets ?? 0, usual: usual.get(key) ?? 0 }));
  return { asOf: Math.min(tokens.asOf, apps.asOf), tokens: movers(tokenRows), projects: movers(projectRows) };
}
