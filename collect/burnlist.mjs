// Every token the Bonfire burn address holds. Tokens sent there never leave, so the list only grows: names and
// decimals are read once per token and kept, and the amounts are re-read from the indexer every day.
import { spent, getJSON, IDX } from './lib.mjs';
import { BURN } from './tokens.mjs';

export const emptyBurnList = () => ({ at: 0, assets: {}, amounts: {} });
const REFRESH_SEC = 20 * 3600;
const NAMES_PER_RUN = 400;

export async function refreshBurnList(L, nowSec, reserveMs) {
  if (nowSec - L.at < REFRESH_SEC && Object.keys(L.assets).length >= Object.keys(L.amounts).length) return { skipped: true };
  if (nowSec - L.at >= REFRESH_SEC) {
    const amounts = {};
    let next = '';
    for (let page = 0; page < 60; page++) {
      if (spent(reserveMs)) return { partial: true };
      const j = await getJSON(`${IDX}/v2/accounts/${BURN}/assets?limit=1000${next ? `&next=${next}` : ''}`);
      for (const h of j.assets ?? []) if (h.amount > 0) amounts[h['asset-id']] = h.amount;
      next = j['next-token'] ?? '';
      if (!next) {
        L.amounts = amounts;
        L.at = nowSec;
        break;
      }
    }
  }
  // Names for tokens not read yet, a few hundred a run until the backlog is gone.
  let read = 0;
  for (const id of Object.keys(L.amounts)) {
    if (L.assets[id] || read >= NAMES_PER_RUN || spent(reserveMs)) continue;
    const j = await getJSON(`${IDX}/v2/assets/${id}?include-all=true`, { allow: [404] });
    const p = j?.asset?.params;
    L.assets[id] = p ? [p.name ?? '', p['unit-name'] ?? '', p.decimals ?? 0] : ['', '', 0];
    read++;
  }
  return { tokens: Object.keys(L.amounts).length, named: Object.keys(L.assets).length, read };
}

export function buildBurnList(L) {
  const ids = Object.keys(L.amounts);
  if (!L.at || !ids.length) return null;
  const rows = ids.map((id) => {
    const [name, unit, decimals] = L.assets[id] ?? ['', '', 0];
    return [Number(id), name, unit, decimals, L.amounts[id] / 10 ** decimals, L.assets[id] ? 1 : 0];
  });
  rows.sort((a, b) => b[4] - a[4] || a[0] - b[0]);
  return { asOf: L.at, count: rows.length, named: rows.filter((r) => r[5]).length, columns: ['id', 'name', 'unit', 'decimals', 'amount', 'named'], rows };
}
