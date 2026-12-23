// Temporary: compares Haystack's top holders with the chain for a few tokens and prints the result to the build log.
import { getJSON, ALGOD } from './lib.mjs';
export async function probeHayHolders(T, key = process.env.HAYSTACK_API_KEY) {
  if (!key) return 'no key';
  const out = [];
  for (const id of [31566704, 3160000000, 2726252423]) {
    await new Promise((r) => setTimeout(r, 2500)); // their limit is 30 a minute
    const rows = await getJSON(`https://api.hay.app/api/assets/topHolders?asset=${id}`, { headers: { 'X-API-Key': key }, tries: 1 });
    const dec = (await getJSON(`${ALGOD}/v2/assets/${id}`)).params.decimals;
    const checks = [];
    for (const h of rows.slice(0, 8)) {
      const c = await getJSON(`${ALGOD}/v2/accounts/${h.address}/assets/${id}`, { allow: [404] });
      checks.push([h.address.slice(0, 6), h.type, h.amount, h.stakedAmount, (c?.['asset-holding']?.amount ?? 0) / 10 ** dec]);
    }
    const ours = (T.pages?.[id]?.top ?? []).slice(0, 8).map(([a, n]) => [a.slice(0, 6), n / 10 ** dec]);
    const line = { id, count: rows.length, types: [...new Set(rows.map((h) => h.type))], unissued: rows.filter((h) => h.unissued).length, hay: checks, ours, oursAt: T.pages?.[id]?.at };
    console.log(`PROBE ${JSON.stringify(line)}`);
    out.push(`${id}:${rows.length}`);
  }
  return out.join(' ');
}
