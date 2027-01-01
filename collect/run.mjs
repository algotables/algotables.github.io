// One collector run: pick up new blocks, sample the network, refresh accounts and names,
// spend what's left on history, check everything, then render the site.
// Usage: node collect/run.mjs <output dir>   (state lives in <dir>/state, the site in <dir>/site)
import { windowTotals } from './activity.mjs';
import { importOwnDays } from './own.mjs';
import { checkNode } from './nodecheck.mjs';
import { readFile, rm, appendFile } from 'node:fs/promises';
import { ALGOD, budget, getJSON, readState, writeOut, utcDay, addDays, runAllowance, dailyNodelyBytes, backfillCeiling, loadCooldowns, cooldownsNow, loadUsage, usageNow, usageRows } from './lib.mjs';
import { emptyChain, ingestForward, ingestBackfill, pruneTracking, proposersSince, sampleNetwork, thinSamples, TRACK_DAYS } from './chain.mjs';
import { refreshAccounts, refreshNames, refreshPrice, backfillPrices, fillOlderDays, emptyBalances, refreshBalances } from './sources.mjs';
import { buildSecurityBudget, buildStake } from './build.mjs';
import { emptyTokens, tokensForward, tokensBackfill, pruneTokenDays, refreshTokenMeta, refreshTokenPages, refreshDailyPages, verifyTokens, buildTokens, leaderboardIds, tokenDaysMissing, tokenArchiveDone } from './tokens.mjs';
import { emptyApps, appsForward, appsBackfill, appDaysMissing, appArchiveDone, refreshAppNames, pruneApps, verifyApps, buildApps, projectKeys, appAccounts } from './apps.mjs';
import { renderSite, cardList, CARD_NAMES } from './render.mjs';
import { makeCards } from './cards.mjs';
import { buildLargest } from './accounts.mjs';
import { emptyReti, refreshReti, buildReti, retiPools } from './reti.mjs';
import { emptyCross, refreshCross, buildCross } from './crosscheck.mjs';
import { buildYield } from './yield.mjs';
import { emptyLofty, refreshLofty, buildLofty, loftyUnlisted } from './lofty.mjs';
import { emptyZillo, refreshZillo } from './zillo.mjs';
import { emptyAlpha, refreshAlpha, buildAlphaRewards } from './alpha.mjs';
import { emptyHayMarkets, refreshHayMarkets, buildHayMarkets } from './haymarkets.mjs';
import { emptyDefi, refreshDefi, defiStale, refreshHaystackPages, buildDefi, recordDefiDay, poolIndex, buildPredictions } from './defi.mjs';
import { emptyBuilders, refreshBuilders, buildBuilders } from './builders.mjs';
import { emptyCompare, refreshCompare, buildCompare } from './compare.mjs';
import { emptyStaking, refreshStaking, buildStaking, USDC } from './staking.mjs';
import { emptyFlows, refreshFlows, buildFlows, flowWho, FLOW_DAYS } from './flows.mjs';
import { emptyTokenFlows, refreshTokenFlows, tokenFlowAccounts, buildTokenFlows } from './tokenflows.mjs';
import { emptyPositions, refreshPositions } from './positions.mjs';
import { emptyHayAssets, refreshHayAssets, buildHayAssets } from './hayassets.mjs';
import { emptyHayLinks, refreshHayLinks, buildHayLinks, hayBudget } from './haylinks.mjs';
import { emptyHolders, refreshHolders, buildHolders } from './holders.mjs';
import { emptyGovernance, refreshGovernance, recentVoters, buildGovernance } from './governance.mjs';
import { emptyHayStake, refreshHayStake, buildHayStake, emptyAlphaStakers, refreshAlphaStakers, buildAlphaStakers } from './haystake.mjs';
import { emptyMarkets, refreshMarkets, buildMarkets } from './markets.mjs';
import { emptyTech, refreshTech, refreshDeriv, refreshDepth, buildTech } from './technicals.mjs';
import { emptyBurnPools, refreshBurnPools, buildBurnPools } from './burnpools.mjs';
import { emptyDexPrices, refreshDexPrices, mergedPrices, portfolioData } from './dexprices.mjs';
import { emptyBurnList, refreshBurnList, buildBurnList, recordBurnDay, poolsComplete } from './burnlist.mjs';
import { emptyQuantum, refreshQuantum, buildQuantum, PQ_START_ROUND } from './quantum.mjs';
import { emptyLending, refreshLending, refreshStables, buildLending, refreshAssetNames, lockedInLending } from './lending.mjs';
import { verify } from './verify.mjs';

const OUT = process.argv[2] || 'out';
const STATE = `${OUT}/state`;
const nowSec = Math.floor(Date.now() / 1000);
const today = utcDay(nowSec);
const trackFrom = addDays(today, -(TRACK_DAYS - 1));
const errors = [];
const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

// What each step last did, kept across runs for the status page: when it last worked and how it last failed.
const Hs = (await readState(`${STATE}/health.json`, null)) ?? { steps: {} };
async function step(name, fn) {
  const before = budget.bytes;
  const readBefore = budget.nodely;
  const rec = (Hs.steps[name] ??= {});
  try {
    const result = await fn();
    log(`${name}:`, result ?? 'done', `[${Math.round((budget.bytes - before) / 1e6)} MB]`);
    Object.assign(rec, { ok: nowSec, error: null, note: typeof result === 'string' ? result.slice(0, 200) : null });
    if (budget.nodely > readBefore) rec.read = nowSec; // it read from Nodely this run, as opposed to having nothing due
    return result;
  } catch (error) {
    errors.push({ step: name, error: error.message });
    log(`${name} FAILED:`, error.message);
    Object.assign(rec, { failed: nowSec, error: String(error.message).split('\n')[0].slice(0, 160) });
    return null;
  }
}

const S = (await readState(`${STATE}/chain.json.gz`, null)) ?? emptyChain();
// When the headers began keeping each proposer's newest block: an account algod last read before then may have
// proposed since without the headers having seen it.
S.last ??= {};
S.lastSince ??= nowSec;
const before = { fwd: S.fwd, back: S.back, days: Object.keys(S.days).length };
const samples = await readState(`${STATE}/samples.json.gz`, []);
const accounts = await readState(`${STATE}/accounts.json.gz`, {});
const names = await readState(`${STATE}/names.json.gz`, {});
const price = await readState(`${STATE}/price.json`, {});
let T = (await readState(`${STATE}/tokens.json.gz`, null)) ?? emptyTokens();
const tokensBefore = { fwd: T.fwd, missing: tokenDaysMissing(T, today), part: T.part ? `${T.part.day}:${T.part.next}` : null };
let A = (await readState(`${STATE}/apps.json.gz`, null)) ?? emptyApps();
const appsBefore = { fwd: A.fwd, missing: appDaysMissing(A, today), part: A.part ? `${A.part.day}:${A.part.next}` : null };
const B = (await readState(`${STATE}/balances.json.gz`, null)) ?? emptyBalances();
const R = (await readState(`${STATE}/reti.json.gz`, null)) ?? emptyReti();
const St = (await readState(`${STATE}/staking.json.gz`, null)) ?? emptyStaking();
const F = (await readState(`${STATE}/flows.json.gz`, null)) ?? emptyFlows();
const Tf = (await readState(`${STATE}/tokenflows.json.gz`, null)) ?? emptyTokenFlows();
const Lg = (await readState(`${STATE}/lending.json.gz`, null)) ?? emptyLending();
// Asset names carried over from the retired liquidations state, then kept up to date on their own.
const AnSaved = await readState(`${STATE}/asset-names.json.gz`, null);
const An = AnSaved ?? { names: (await readState(`${STATE}/liquidations.json.gz`, null))?.names ?? {} };
if (AnSaved) {
  // The names have their own file now, so the retired liquidations state and the health records of its steps can go.
  await rm(`${STATE}/liquidations.json.gz`, { force: true });
  for (const retired of ['loans near liquidation', 'liquidations', 'falcon balances', 'probe', 'haystack holders']) delete Hs.steps[retired];
}
const Mk = (await readState(`${STATE}/markets.json.gz`, null)) ?? emptyMarkets();
// Nodely's daily quota: what this UTC day has used, so a run takes an even share of what is left and a day that has
// run out is skipped instead of failing step by step.
const U = await readState(`${STATE}/usage.json`, { day: '', bytes: 0, out: false });
if (U.day !== today) Object.assign(U, { day: today, bytes: 0, out: false });
if (U.out) budget.quotaOut = true;
budget.maxBytes = Math.min(budget.maxBytes, runAllowance(U, today, nowSec));
console.log(`Nodely today: ${(U.bytes / 1e6).toFixed(0)} MB used${U.out ? ', quota used up' : ''}; this run may read ${(budget.maxBytes / 1e6).toFixed(0)} MB`);
const Tk = (await readState(`${STATE}/technicals.json.gz`, null)) ?? emptyTech();
const Qm = (await readState(`${STATE}/quantum.json.gz`, null)) ?? emptyQuantum();
delete Qm.bal; // balances are no longer read; drop what an earlier run saved
const Bl = (await readState(`${STATE}/burnlist.json.gz`, null)) ?? emptyBurnList();
const Bp = (await readState(`${STATE}/burnpools.json.gz`, null)) ?? emptyBurnPools();
const Dp = (await readState(`${STATE}/dexprices.json.gz`, null)) ?? emptyDexPrices();
const Pn = (await readState(`${STATE}/positions.json.gz`, null)) ?? emptyPositions();
const Ha = (await readState(`${STATE}/hayassets.json.gz`, null)) ?? emptyHayAssets();
const Hl = (await readState(`${STATE}/haylinks.json.gz`, null)) ?? emptyHayLinks();
loadCooldowns(await readState(`${STATE}/cooldowns.json.gz`, {}));
loadUsage(await readState(`${STATE}/hostuse.json.gz`, null));
const hayBud = hayBudget(Hl, () => budget.hosts['api.hay.app'] ?? 0, nowSec); // markets, pages, assets and links share one daily allowance
const Hp = (await readState(`${STATE}/poolholders.json.gz`, null)) ?? emptyHolders();
const Hk = (await readState(`${STATE}/haystake.json.gz`, null)) ?? emptyHayStake();
const As = (await readState(`${STATE}/alphastakers.json.gz`, null)) ?? emptyAlphaStakers();
const Gv = (await readState(`${STATE}/governance.json.gz`, null)) ?? emptyGovernance();
const Cx = (await readState(`${STATE}/crosscheck.json.gz`, null)) ?? emptyCross();
const Bu = (await readState(`${STATE}/builders.json.gz`, null)) ?? emptyBuilders();
const Cp = (await readState(`${STATE}/compare.json.gz`, null)) ?? emptyCompare();
const Df = (await readState(`${STATE}/defi.json.gz`, null)) ?? emptyDefi();
const Lo = (await readState(`${STATE}/lofty.json.gz`, null)) ?? emptyLofty();
const Al = (await readState(`${STATE}/alpha.json.gz`, null)) ?? emptyAlpha();
const Zi = (await readState(`${STATE}/zillow.json.gz`, null)) ?? emptyZillo();
const Hm = (await readState(`${STATE}/haymarkets.json.gz`, null)) ?? emptyHayMarkets();
const foundation = JSON.parse(await readFile(new URL('../registry/foundation.json', import.meta.url), 'utf8'));

const tip = await step('chain tip', async () => (await getJSON(`${ALGOD}/v2/status`))['last-round']);
// One small request every 6 hours, so it goes before the forward reads: they can use a whole run's allowance, which starved it.
await step('largest accounts', () => refreshBalances(B, nowSec, 1_000_000 * 1e6, 60_000));
await step('defi', () => refreshDefi(Df, nowSec, 60_000, Dp)); // Dp: Pact prices, if Tinyman's can't be had // before the forward reads, so Tinyman's daily 15 MB scan has allowance left
await step('lofty', () => refreshLofty(Lo, nowSec));
await step('alpha', () => refreshAlpha(Al, nowSec));
await step('haystack markets', () => refreshHayMarkets(Hm, nowSec));
await step('zillow', async () => refreshZillo(Zi, nowSec, Lo.props, JSON.parse(await readFile(new URL('../registry/zillow-zpids.json', import.meta.url), 'utf8').catch(() => '{}')), JSON.parse(await readFile(new URL('../registry/zillow-checked.json', import.meta.url), 'utf8').catch(() => '{}')), JSON.parse(await readFile(new URL('../registry/zillow-readings.json', import.meta.url), 'utf8').catch(() => '{}'))));
if (tip) await step('new blocks', () => ingestForward(S, tip, trackFrom, 60_000));
if (S.fwd != null) await step('token transfers', () => tokensForward(T, S.days, S.fwd, today, Number(process.env.TOKENS_FWD_MB || 900) * 1e6, 60_000));
// Falcon forward first (cheap, keeps the 1-hour and 24-hour numbers current); the backfill further down takes what is left.
if (tip) await step('falcon transactions', () => refreshQuantum(Qm, tip, null, today, 60_000, Date.now() + 120_000));
// New app calls come right after the other forward reads, so the loan scan can't starve them: they were two days behind.
if (S.fwd != null) await step('app calls', () => appsForward(A, S.days, S.fwd, today, Number(process.env.APPS_FWD_MB || 1000) * 1e6, 90_000, Number(process.env.APP_LOOKUPS || 2500)));
await step('network sample', async () => {
  const s = await sampleNetwork(S, samples, nowSec);
  return `online stake ${Math.round(s.online / 1e6)} ALGO, FeeSink ${s.sink != null ? Math.round(s.sink / 1e6) : 'unknown'} ALGO`;
});
await step('price', async () => {
  await refreshPrice(price, nowSec);
  return `$${price.usd}`;
});
await step('price history', async () => `${await backfillPrices(price)}; ${Object.keys(price.days ?? {}).length} days kept`);
const recent = proposersSince(S, addDays(today, -89));
await step('accounts', () => refreshAccounts(accounts, recent, nowSec, 2500, 4 * 60_000));
await step('names', async () => {
  await refreshNames(names, recent, nowSec, 125, 4 * 60_000);
  return `${Object.values(names).filter((n) => n.name).length} named`;
});
await step('reti', () => refreshReti(R, nowSec, 60_000));
await step('ways to stake', () => refreshStaking(St, nowSec, 60_000));
await step('flows', () => refreshFlows(F, S.fwd, S.days[addDays(today, -(FLOW_DAYS - 1))]?.first ?? null, nowSec, 60_000));
// The small reads that Earn and Burn depend on come before the loan scan: it takes the whole Nodely allowance, and these were left 33 hours stale.
await step('lending pools', () => refreshLending(Lg, nowSec, 60_000));
await step('stablecoins', () => refreshStables(Lg, nowSec, 60_000));
await step('dex prices', () => refreshDexPrices(Dp, nowSec, 30_000, new Set(Object.keys(Bl.amounts))));
await step('token flows', () => refreshTokenFlows(Tf, portfolioData(Dp)?.tokens, S.fwd, S.days[addDays(today, -(FLOW_DAYS - 1))]?.first ?? null, nowSec, 60_000, T.meta));
await step('token flow names', () => refreshNames(Tf.names, tokenFlowAccounts(Tf), nowSec, 5, 60_000));
await step('burn address tokens', () => refreshBurnList(Bl, nowSec, 45_000));
await step('burn address pools', () => refreshBurnPools(Bp, Bl, nowSec, 45_000));
await step('daily holder lists', () => refreshDailyPages(T, nowSec, 60_000));
await step('governance', () => refreshGovernance(Gv, nowSec, 60_000));
await step('voter names', () => refreshNames(Gv.names, recentVoters(Gv), nowSec, 10, 60_000));
await step('folks loans', () => refreshPositions(Pn, nowSec, 60_000));
await step('asset names', () => refreshAssetNames(An, [...Pn.rows.flatMap((r) => [...r.colAssets, ...r.borAssets]), ...Object.values(Lg.pools).map((p) => p.asset)], 60, 45_000));
await step('cross-checks', () => refreshCross(Cx, nowSec));
await step('compare', () => refreshCompare(Cp, nowSec));
await step('builders', () => refreshBuilders(Bu, nowSec));
await step('markets', () => refreshMarkets(Mk, nowSec, 60_000));
await step('older prices', async () => `${fillOlderDays(price, Mk.long?.algorand?.days)} older days added; ${Object.keys(price.days ?? {}).length} days kept`);
await step('technicals', () => refreshTech(Tk, Mk, nowSec, 60_000));
await step('futures readings', () => refreshDeriv(Tk, nowSec));
await step('order book depth', () => refreshDepth(Tk, nowSec));
const quantumStart = PQ_START_ROUND;
// From here on it is history filling: it stops at 80% of the day's quota, which keeps the last fifth for the live reads above.
budget.maxBytes = backfillCeiling(U, today, budget.nodely, budget.maxBytes);
// Block and token history come before the Falcon backfill: it can use the whole download allowance, which left them nothing.
// Days our own node has counted (OWN_DAYS, a folder of the reader's day files) come in first, so what they hold is not read from Nodely.
await step('own history', () => importOwnDays({ T, A, Q: Qm, chainDays: S.days, today, dir: process.env.OWN_DAYS, startRound: quantumStart, limit: Number(process.env.OWN_DAYS_PER_RUN || 400) }));
await step('history', () => ingestBackfill(S, trackFrom, 90_000));
// The Falcon backfill takes a small, fixed slice of every run, ahead of the token days: after them it never got any, and its
// rounds-to-go stayed put for days. QUANTUM_BACK_MB can raise it once Nodely's unlimited tier is in.
await step('falcon transactions', () => refreshQuantum(Qm, tip, quantumStart, today, 60_000, Date.now() + 90_000, Number(process.env.QUANTUM_BACK_MB || 5)));
// The last year's app days come before token days older than a year: those took the run's whole allowance, and app days fell
// further behind than the year moved on. Once the app year is whole, token days go first again.
const appHistory = () => step('app history', () => appsBackfill(A, S.days, today, 90_000, Number(process.env.APP_BACK_LOOKUPS || 6000)));
const makersBefore = Object.keys(A.meta).length;
const appsFirst = !tokenDaysMissing(T, today) && appDaysMissing(A, today) > 0;
if (appsFirst) await appHistory();
// Token days stop after four minutes or 500 MB, so the Falcon backfill and app days get the rest of the run.
await step('token history', () => tokensBackfill(T, S.days, today, 90_000, Date.now() + 240_000, budget.bytes + 500e6));
// The window totals are the slow part, and nothing from here on changes what they add up: add them once, after old days are folded away.
pruneTokenDays(T, today);
const totals = T.last == null ? null : windowTotals(T, today);
const board = buildTokens(T, today, { totals });
await step('token names', () => refreshTokenMeta(T, leaderboardIds(board), nowSec, 150, 45_000));
await step('token pages', () => refreshTokenPages(T, (board?.pages ?? []).map((p) => String(p.id)), nowSec, Number(process.env.TOKEN_PAGES_MAX || 40), 45_000, new Set((board?.pages ?? []).filter((p) => p.holderPages).map((p) => String(p.id)))));
// App calls come after the cheap steps: catching up on its first days can take a whole run.
await step('app names', () => refreshAppNames(A, projectKeys(buildApps(A, today)), nowSec, 25, 45_000));
// Last, so it gets whatever time is left: old days of app calls, and the makers of apps not seen lately.
if (!appsFirst) await appHistory();
const makersFound = Object.keys(A.meta).length > makersBefore;
pruneTracking(S, trackFrom);
// A failed token check throws away this run's token changes; everything else still publishes.
const tokensChecked = await step('token checks', () => {
  verifyTokens(T, tokensBefore, S.days);
  return 'ok';
});
if (!tokensChecked) T = (await readState(`${STATE}/tokens.json.gz`, null)) ?? emptyTokens();
// A reload after a failed check is different data, so it gets added up afresh.
const tokens = buildTokens(T, today, { totals: tokensChecked ? totals : null });
if (tokens) await step('haystack pages', () => hayBud.room() < 6 ? 'Haystack pages: waiting for room in today\'s allowance' : refreshHaystackPages(Df, tokens.pages.map((p) => p.id), nowSec));
if (tokens) await step('haystack assets', () => refreshHayAssets(Ha, [...new Set([...tokens.pages.map((p) => p.id), ...Object.values(tokens.windows).flatMap((W) => W.rows.slice(0, 500).map((t) => t.id))])], nowSec, undefined, Math.min(15, Math.floor(hayBud.room() / 2))));
if (tokens) await step('haystack links', () => refreshHayLinks(Hl, tokens.pages.map((p) => p.id), nowSec, undefined, Math.min(10, hayBud.room())));
hayBud.close();
await step('haystack stakers', () => refreshHayStake(Hk, nowSec));
await step('alpha stakers', () => refreshAlphaStakers(As, nowSec));
await step('pool holders', () => refreshHolders(Hp, [...(Df.pact?.list ?? []), ...(Df.tiny?.list ?? [])], nowSec));
pruneApps(A, today);
const appsChecked = await step('app checks', () => {
  verifyApps(A, appsBefore, S.days);
  return 'ok';
});
if (!appsChecked) A = (await readState(`${STATE}/apps.json.gz`, null)) ?? emptyApps();
const apps = buildApps(A, today);

// Forget accounts that haven't proposed in 90 days.
const active = new Set(proposersSince(S, addDays(today, -89)));
for (const store of [accounts, names]) for (const address of Object.keys(store)) if (!active.has(address)) delete store[address];
const keptSamples = thinSamples(samples, nowSec);

verify({ S, before, budget }); // throws on any inconsistency, so nothing gets published

const sb = buildSecurityBudget({ S, samples: keptSamples, price, foundation, nowSec });
const stake = buildStake({ S, accounts, names, samples: keptSamples, nowSec, blockTime: sb.headline.blockTime });
const days = Object.keys(S.days).sort();
const meta = {
  generatedAt: new Date(nowSec * 1000).toISOString(),
  now: nowSec,
  round: S.fwd,
  lastTime: S.lastTime ?? null,
  oldestDay: days[0] ?? today,
  historyDone: S.back != null && S.back <= S.floor,
  historyProgress: S.fwd != null && S.fwd > S.floor ? (S.fwd - S.back + 1) / (S.fwd - S.floor + 1) : 0,
  firstSample: keptSamples[0] ? utcDay(keptSamples[0].t) : null,
};
const appIds = apps ? appAccounts(A) : new Map();
const largest = buildLargest({ B, total: keptSamples.at(-1)?.total ?? null, feeSink: S.feeSink, appIds, apps });
const reti = buildReti({ R, stake, blockTime: sb.headline.blockTime });
const ways = buildStaking({ St, stake, reti, appIds, price, blockTime: sb.headline.blockTime });
const pools = retiPools(R);
// A token's reserve, from its settings on the token pages: USDC leaving its reserve enters circulation,
// and USDC sent back leaves it.
const usdcReserve = T.pages?.[USDC]?.r;
const reserves = usdcReserve ? { [usdcReserve]: 'USDC reserve' } : {};
const flows = buildFlows({ F, nowSec, who: flowWho({ feeSink: S.feeSink, appIds, apps, retiPools: pools, named: ways.named, reserves }) });
const tokenFlows = buildTokenFlows(Tf, { port: portfolioData(Dp)?.tokens, meta: T.meta, who: flowWho({ feeSink: S.feeSink, appIds, apps, retiPools: pools, named: ways.named, reserves }), nowSec });
const markets = buildMarkets(Mk, nowSec);
const technicals = buildTech(Tk, Mk, nowSec);
if (technicals) technicals.exchangeFlow = largest?.exchangeFlow ?? null;
const builders = buildBuilders(Bu);
const compare = buildCompare(Cp, markets, sb.headline.blockTime);
const quantum = buildQuantum(Qm, today, nowSec, quantumStart, Object.fromEntries(sb.daily.map((d) => [d.date, d.txns])));
const burnList = buildBurnList(Bl, mergedPrices(Dp), buildBurnPools(Bp, Bl, Dp.pact?.lps), samples.at(-1)?.total > 0 ? samples.at(-1).total / 1e6 : null);
recordBurnDay(Bl, burnList, today, poolsComplete(Bp, Bl));
if (burnList) burnList.history = Bl.history ?? [];
const lending = buildLending(Lg, Pn, An.names);
const cross = buildCross(Cx, {
  stable: lending?.stables?.total ?? null,
  reti: reti?.summary?.staked && price.usd ? reti.summary.staked * price.usd : null,
  xalgo: ways.rows.find((r) => r.key === 'xalgo')?.staked && price.usd ? ways.rows.find((r) => r.key === 'xalgo').staked * price.usd : null,
  folks: lending?.totals ? lending.totals.deposits - lending.totals.borrowed : null,
});
const lofty = buildLofty(Lo, Zi, JSON.parse(await readFile(new URL('../registry/lofty-yields.json', import.meta.url), 'utf8').catch(() => 'null')), JSON.parse(await readFile(new URL('../registry/lofty-cashflow.json', import.meta.url), 'utf8').catch(() => 'null')));
if (lofty) lofty.unlisted = loftyUnlisted(JSON.parse(await readFile(new URL('../registry/lofty-onchain.json', import.meta.url), 'utf8').catch(() => 'null')), lofty.rows);
const defi = buildDefi(Df, Mk, {
  lofty: lofty?.invested ?? null,
  reti: reti?.summary?.staked && price.usd ? reti.summary.staked * price.usd : null,
  xalgo: ways.rows.find((r) => r.key === 'xalgo')?.staked && price.usd ? ways.rows.find((r) => r.key === 'xalgo').staked * price.usd : null,
  talgo: ways.rows.find((r) => r.key === 'talgo')?.staked && price.usd ? ways.rows.find((r) => r.key === 'talgo').staked * price.usd : null,
  // xALGO and tALGO lent out on Folks Finance are already in the staked figures above, so they aren't counted again.
  folks: lockedInLending(lending, [ways.rows.find((r) => r.key === 'xalgo')?.staked && 1134696561, ways.rows.find((r) => r.key === 'talgo')?.staked && 2537013734].filter(Boolean)),
  usdc: lending?.stables?.total ?? null,
  algoUsd: price.usd ?? null,
});
recordDefiDay(Df, defi, today);
if (defi) defi.tvlSeries = Df.history;
const manifest = {
  generatedAt: meta.generatedAt,
  chain: {
    fromRound: S.back,
    toRound: S.fwd,
    fromDay: meta.oldestDay,
    toDay: days.at(-1) ?? null,
    newestBlock: S.lastTime ? new Date(S.lastTime * 1000).toISOString() : null,
    historyComplete: meta.historyDone,
    historyProgress: Number(meta.historyProgress.toFixed(4)),
  },
  datasets: {
    'validation': { months: sb.monthly.length, days: sb.daily.length, files: ['validation.json', 'validation-monthly.csv', 'validation-daily.csv'] },
    stake: { accounts: stake.rows.length, files: ['stake.json', 'stake.csv'] },
    tokens: tokens
      ? {
          asOf: new Date(tokens.asOf * 1000).toISOString(),
          windows: Object.fromEntries(Object.entries(tokens.windows).map(([w, W]) => [w, { tokens: W.tokens, transfers: W.total, ...W.coverage }])),
          pages: tokens.pages.length,
          pagesWithHolders: tokens.pages.filter((p) => p.info?.circulating != null).length,
          files: ['tokens.json', 'tokens.csv', 'token/<asset id>.json'],
        }
      : { status: 'collecting' },
    apps: apps
      ? {
          asOf: new Date(apps.asOf * 1000).toISOString(),
          collectedFrom: apps.from,
          daysToBackfill: appDaysMissing(A, today),
          windows: Object.fromEntries(Object.entries(apps.windows).map(([w, W]) => [w, { projects: W.projects, apps: W.apps, calls: W.total, ...W.coverage }])),
          files: ['apps.json', 'apps.csv', 'app-projects.csv'],
        }
      : { status: 'collecting' },
    accounts: largest
      ? { asOf: new Date(largest.asOf * 1000).toISOString(), overAlgo: largest.min, accounts: largest.rows.length, files: ['accounts.json', 'accounts.csv'] }
      : { status: 'collecting' },
    reti: reti
      ? { asOf: reti.asOf ? new Date(reti.asOf * 1000).toISOString() : null, validators: reti.rows.length, registered: reti.summary.registered, files: ['reti.json', 'reti.csv'] }
      : { status: 'collecting' },
    staking: { asOf: ways.asOf ? new Date(ways.asOf * 1000).toISOString() : null, ways: ways.rows.length, files: ['staking.json', 'staking.csv'] },
    flows: flows
      ? {
          asOf: flows.algo.asOf ? new Date(flows.algo.asOf * 1000).toISOString() : null,
          moves: flows.algo.windows['90d'].moves,
          historyComplete: flows.algo.complete,
          usdc: flows.usdc ? { transfers: flows.usdc.windows['90d'].moves, historyComplete: flows.usdc.complete } : { status: 'collecting' },
          files: ['flows.json', 'flows.csv', 'flows-usdc.json', 'flows-usdc.csv'],
        }
      : { status: 'collecting' },
  },
  sources: { price: price.at ? new Date(price.at * 1000).toISOString() : null, accountsKnown: Object.keys(accounts).length, namesKnown: Object.keys(names).length },
  run: { requests: budget.requests, hosts: budget.hosts, megabytes: Number((budget.bytes / 1e6).toFixed(1)), seconds: Math.round((Date.now() - budget.started) / 1000) },
  errors,
};

// Our own node, looked at once a run (only where OWN_DAYS_FROM says where it is).
const nodeKept = (await readState(`${STATE}/nodecheck.json`, null)) ?? {};
const node = await checkNode({ from: process.env.OWN_DAYS_FROM, kept: nodeKept, nowSec });
if (node) { log('own node:', node.ok ? 'fine' : node.problems.join('; ')); await writeOut(`${STATE}/nodecheck.json`, nodeKept); }

await rm(`${OUT}/site`, { recursive: true, force: true });
const health = {
  ...(node ? { node } : {}),
  stale: defiStale(Df, nowSec),
  generatedAt: meta.generatedAt,
  steps: Hs.steps,
  nodely: { usedBytes: U.bytes + budget.nodely, capBytes: dailyNodelyBytes(today), out: budget.quotaOut || U.out, resetsAt: (Math.floor(nowSec / 86400) + 1) * 86400, runBytes: budget.maxBytes },
  hosts: usageRows(),
  chain: { round: S.fwd, tip: typeof tip === 'number' ? tip : null, lastTime: S.lastTime ?? null },
  progress: { historyProgress: meta.historyProgress, historyDone: meta.historyDone, tokenDaysMissing: tokenDaysMissing(T, today), appDaysMissing: appDaysMissing(A, today), tokenArchiveDone: tokenArchiveDone(T, today), appArchiveDone: appArchiveDone(A, today), quantumRoundsToGo: Qm.back != null && Qm.back > quantumStart ? Qm.back - quantumStart : 0 },
};
const predictionsAlpha = buildPredictions(Df, nowSec, Al);
const hayMarkets = buildHayMarkets(Hm, nowSec);
const predictions = hayMarkets ? { ...(predictionsAlpha ?? { asOf: Hm.at, count: 0, usd: 0, soon: 0, rows: [] }), hay: hayMarkets } : predictionsAlpha;
const yields = buildYield({ ways, lending, pact: Df.pact, tinyRates: Df.tinyRates, algoUsd: price.usd, hay: Df.hay, hayFees: Df.hayFees, alphaStake: Df.alphaStake, lofty, alphaRewards: buildAlphaRewards(Al, 15, predictions?.rows ?? []) });
const governance = buildGovernance(Gv, nowSec, { titles: JSON.parse(await readFile(new URL('../registry/governance-titles.json', import.meta.url), 'utf8')), pools: poolIndex(Df).pools, names: Gv.names });
const poolIdx = poolIndex(Df);
for (const [, a, b] of Object.values(poolIdx.pools)) for (const id of [a, b]) if (!poolIdx.units[id] && T.meta[id]) poolIdx.units[id] = T.meta[id].u || T.meta[id].n;
await renderSite(`${OUT}/site`, { tokenFlows, governance, hayAssets: buildHayAssets(Ha, nowSec), hayLinks: buildHayLinks(Hl, buildHayAssets(Ha, nowSec)), poolHolders: buildHolders(Hp), hayStakes: buildHayStake(Hk), alphaStakes: buildAlphaStakers(As), lofty, predictions, yields, poolIdx, builders, compare, defi, cross, health, sb, stake, tokens, apps, meta, manifest, appIds, largest, reti, retiPools: pools, ways, flows, lending, markets, technicals, quantum, burnList, portfolio: portfolioData(Dp), folks: { at: Pn.at, owners: Pn.owners ?? {} } });
log('pages rendered');
try { log('share cards:', makeCards(`${OUT}/site`, cardList(), { names: CARD_NAMES })); } catch (e) { log('share cards failed:', e.message); }
log('writing state');
await writeOut(`${STATE}/chain.json.gz`, S);
await writeOut(`${STATE}/samples.json.gz`, keptSamples);
await writeOut(`${STATE}/accounts.json.gz`, accounts);
await writeOut(`${STATE}/names.json.gz`, names);
await writeOut(`${STATE}/balances.json.gz`, B);
await writeOut(`${STATE}/reti.json.gz`, R);
await writeOut(`${STATE}/staking.json.gz`, St);
await writeOut(`${STATE}/flows.json.gz`, F);
await writeOut(`${STATE}/tokenflows.json.gz`, Tf);
await writeOut(`${STATE}/positions.json.gz`, Pn);
await writeOut(`${STATE}/hayassets.json.gz`, Ha);
await writeOut(`${STATE}/haylinks.json.gz`, Hl);
await writeOut(`${STATE}/cooldowns.json.gz`, cooldownsNow());
await writeOut(`${STATE}/hostuse.json.gz`, usageNow());
await writeOut(`${STATE}/poolholders.json.gz`, Hp);
await writeOut(`${STATE}/haystake.json.gz`, Hk);
await writeOut(`${STATE}/alphastakers.json.gz`, As);
await writeOut(`${STATE}/asset-names.json.gz`, An);
await writeOut(`${STATE}/crosscheck.json.gz`, Cx);
await writeOut(`${STATE}/governance.json.gz`, Gv);
await writeOut(`${STATE}/defi.json.gz`, Df);
await writeOut(`${STATE}/lofty.json.gz`, Lo);
await writeOut(`${STATE}/alpha.json.gz`, Al);
await writeOut(`${STATE}/zillow.json.gz`, Zi);
await writeOut(`${STATE}/haymarkets.json.gz`, Hm);
await writeOut(`${STATE}/compare.json.gz`, Cp);
await writeOut(`${STATE}/builders.json.gz`, Bu);
await writeOut(`${STATE}/lending.json.gz`, Lg);
await writeOut(`${STATE}/markets.json.gz`, Mk);
U.bytes += budget.nodely;
if (budget.quotaOut) { U.out = true; U.bytes = Math.max(U.bytes, budget.quotaGB * 1e9); }
await writeOut(`${STATE}/usage.json`, U);
await writeOut(`${STATE}/health.json`, Hs);
await writeOut(`${STATE}/technicals.json.gz`, Tk);
await writeOut(`${STATE}/quantum.json.gz`, Qm);
await writeOut(`${STATE}/burnlist.json.gz`, Bl);
await writeOut(`${STATE}/dexprices.json.gz`, Dp);
await writeOut(`${STATE}/burnpools.json.gz`, Bp);
await writeOut(`${STATE}/price.json`, price);
await writeOut(`${STATE}/tokens.json.gz`, T);
await writeOut(`${STATE}/apps.json.gz`, A);
// While history is still filling, ask for another run straight away (the workflow dispatches it): headers,
// token days, app calls catching up on new blocks, and app days before forward collection began. Each asks
// only when this run moved it on, so one that's stuck waits for the schedule instead of running back to back.
// New blocks arrive every run, so they say nothing about the backfills. Makers looked up for the app
// backfill count as moving it on, since one chunk can need several runs of them.
const missing = tokenDaysMissing(T, today);
const appsMissing = appDaysMissing(A, today);
const appsBehind = A.fwd == null || A.fwd < S.fwd - 100;
const more =
  (!meta.historyDone && S.back < (before.back ?? Infinity)) ||
  ((missing > 0 || !tokenArchiveDone(T, today)) && (missing < tokensBefore.missing || (T.part ? `${T.part.day}:${T.part.next}` : null) !== tokensBefore.part)) ||
  (appsBehind && A.fwd !== appsBefore.fwd) ||
  ((appsMissing > 0 || !appArchiveDone(A, today)) && (appsMissing < appsBefore.missing || (A.part ? `${A.part.day}:${A.part.next}` : null) !== appsBefore.part || makersFound));
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `more=${more && !budget.quotaOut}\n`);
log(`done: rounds ${S.back}-${S.fwd}, ${days.length} days, ${budget.requests} requests, ${(budget.bytes / 1e6).toFixed(0)} MB, ${errors.length} problems; tokens at round ${T.fwd}, ${Object.keys(T.days).length} days, ${missing} to backfill; apps at round ${A.fwd}, ${Object.keys(A.days).length} days, ${appsMissing} to backfill; another run: ${more}`);
