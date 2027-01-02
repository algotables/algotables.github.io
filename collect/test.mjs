// Offline smoke test: synthetic blocks through the real build, verify and render code.
// Usage: node collect/test.mjs   (writes to a temp dir, needs no network)
import { checkNode, judgeNode } from './nodecheck.mjs';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { buildLargest, useLabels, buildAccountPages } from './accounts.mjs';
import { tmpdir } from 'node:os';
import { emptyChain, addBlock, thinSamples, proposersSince, pruneTracking } from './chain.mjs';
import { buildSecurityBudget, buildStake } from './build.mjs';
import { backfillCeiling } from './lib.mjs';
import { renderSite, table, barChart, dayRanges, accountHref, stepStatus } from './render.mjs';
import { verify } from './verify.mjs';
import { emptyTokens, applyRoot, addToPart, partTotals, verifyTokens, buildTokens, summarizeHolders, burnedOver, BURN, refreshDailyPages } from './tokens.mjs';
import { emptyApps, eachCall, applyAppRoot, addToAppPart, closeAppPart, appDaysMissing, prepare, appAddress, appAccounts, verifyApps, buildApps, pruneApps, useRegistry, encodeAddress } from './apps.mjs';
import { decodeValidator, buildReti, retiPools } from './reti.mjs';
import { buildStaking, stakingRates, USDC, TARDLY_POOL } from './staking.mjs';
import { buildFlows, flowWho, FLOW_ASSETS, foldMove, pruneMoves, findHole } from './flows.mjs';
import { utcDay, addDays, runAllowance, getJSON, budget, takeSlot } from './lib.mjs';
import { DATA_FILES } from './render.mjs';
import { refreshZillo, emptyZillo } from './zillo.mjs';
import { valueLoan, dropToLiquidation, refreshPositions, emptyPositions, aggregatePositions, LOAN_APPS } from './positions.mjs';
import { readPool, buildLending, buildStables } from './lending.mjs';
import { buildCross } from './crosscheck.mjs';
import { refreshLofty, buildLofty, loftyYields, tokenValue, loftyUnlisted } from './lofty.mjs';
import { compactMarket, refreshAlpha, buildAlphaRewards, alphaKey } from './alpha.mjs';
import { groupMarkets, buildPredictions, alphaSplit } from './defi.mjs';
import { emptyTokenFlows, refreshTokenFlows, buildTokenFlows, flowTokens } from './tokenflows.mjs';
import { emptyGovernance, refreshGovernance, buildGovernance, farmSchedule, EVENT, FARM_APP, PROPOSAL_APP } from './governance.mjs';
import { emptyHolders, refreshHolders, buildHolders } from './holders.mjs';
import { withStakes, buildHayStake, HAY_STAKING_ADDRESS } from './haystake.mjs';
import { emptyHayLinks, refreshHayLinks, buildHayLinks, cleanLink, hayBudget } from './haylinks.mjs';
import { emptyHayAssets, refreshHayAssets, buildHayAssets, compactHayAsset } from './hayassets.mjs';
import { emptyHayMarkets, refreshHayMarkets, buildHayMarkets, compactHayMarket } from './haymarkets.mjs';
import { buildDefi, refreshHaystackPages, tallyFeesIn } from './defi.mjs';
import { buildYield } from './yield.mjs';
import { tallyTransfers } from './tokens.mjs';
import { buildBuilders } from './builders.mjs';
import { buildCompare, totalCost, piecesLive } from './compare.mjs';
import { isFalcon, addTxns, buildQuantum, emptyQuantum } from './quantum.mjs';
import { readerChecks, ownChecks } from '../reader/test.mjs';
import { emptyBurnList, buildBurnList, recordBurnDay, poolsComplete } from './burnlist.mjs';
import { isAlgoPool, readPoolState, buildBurnPools, VALIDATOR } from './burnpools.mjs';
import { cardHtml, cardSlug, makeCards, DEFAULT_CARD } from './cards.mjs';
import { cardList, CARD_NAMES } from './render.mjs';
import { pactPrices, tinymanPrices, mergedPrices } from './dexprices.mjs';
import { recordDay, mergeHistory, fillOlderDays } from './sources.mjs';
import { exchangeFlow } from './accounts.mjs';
import { pastReads, heldFor, trendLevels, depthWithin, readTf, readActivity, weekly, lined, rsi, sma, indicators, buildTech, emptyTech, gateRows, macd, atr, bollinger, refreshDeriv, derivRow } from './technicals.mjs';
import { pickCoins, buildMarkets, changeFromDays, isCopy, emptyMarkets, refreshLongMore } from './markets.mjs';

const assert = (cond, message) => {
  if (!cond) throw new Error(`test failed: ${message}`);
};
const nowSec = Math.floor(Date.now() / 1000);
const today = utcDay(nowSec);
const S = emptyChain();
const proposers = Array.from({ length: 40 }, (_, i) => `ADDR${String(i).padStart(2, '0')}${'X'.repeat(52)}`);
proposers[5] = appAddress(9001); // a Réti pool, below
const startDay = addDays(today, -120);
let round = S.floor;
let tc = 3_000_000_000;
S.back = round;
for (let d = 0; d <= 120; d++) {
  const dayStart = Date.parse(`${addDays(startDay, d)}T00:00:00Z`) / 1000;
  const perDay = d === 120 ? 100 : 300;
  for (let k = 0; k < perDay; k++) {
    // proposers[38] goes quiet for the last two days, like a node that's down.
    const pick = proposers[(round * 7) % proposers.length];
    const p = d >= 119 && pick === proposers[38] ? proposers[39] : pick;
    const eligible = !p.startsWith('ADDR0');
    const fees = 40_000;
    const bonus = 8_000_000;
    tc += 35;
    S.flow += addBlock(S, {
      round,
      timestamp: dayStart + k * 288,
      proposer: p,
      'proposer-payout': eligible ? bonus + fees / 2 : 0,
      'fees-collected': fees,
      bonus,
      'txn-counter': tc,
      rewards: { 'fee-sink': 'SINK' },
      'participation-updates': k === 5 && d % 10 === 0 ? { 'absent-participation-accounts': [proposers[3]] } : undefined,
    }, addDays(today, -90));
    round++;
  }
}
S.fwd = round - 1;
const before = { fwd: null, back: null, days: 0 };
verify({ S, before, budget: { requests: 0 } });
{
  const now = 1_800_000_000, day = 86400;
  const markets = [
    [1, now + 5 * day, 'open, read an hour ago', 0, now - 3600],
    [2, now + 5 * day, 'open, read yesterday', 0, now - day],
    [3, now - 10 * day, 'old, never read'],
    [4, now - 10 * day, 'old with money, read yesterday', 7, now - 25 * 3600],
    [5, now - 10 * day, 'old and empty, read yesterday', 0, now - 25 * 3600],
    [6, now - 10 * day, 'old and empty, read last week', 0, now - 7 * day],
  ];
  const { due, kept } = alphaSplit(markets, now);
  assert(due.map((m) => m[0]).join() === '3,6,4,2' && kept.map((m) => m[0]).join() === '1,5', 'Alpha markets: unread first, then the longest waiting; open and funded daily, empty ended ones weekly');
  assert(alphaSplit(markets, now, 2).due.map((m) => m[0]).join() === '3,6' && alphaSplit(markets, now, 2).kept.length === 4, 'Alpha markets are read a slice a run');
}
{
  const from = Date.now();
  await Promise.all([takeSlot('pace.test'), takeSlot('pace.test'), takeSlot('pace.test')]);
  assert(Date.now() - from >= 430, 'requests made side by side still go one gap apart');
}
{
  const tries = (b) => { try { verify({ S, before, budget: b }); return true; } catch { return false; } };
  assert(tries({ requests: 21_075, hosts: { 'nodely.dev': 20_900, 'data-api.binance.vision': 175 } }), 'a run with many Nodely requests (Alpha Arcade market checks) is allowed');
  assert(!tries({ requests: 6_000, hosts: { 'nodely.dev': 100, 'api.coingecko.com': 5_900 } }), 'thousands of requests to other services fail the run');
  assert(!tries({ requests: 90_000, hosts: { 'nodely.dev': 90_000 } }), 'a runaway number of Nodely requests fails the run');
}

const samples = thinSamples([
  { t: nowSec - 1800, round: S.fwd - 600, online: 2_028_000_000e6, total: 9_822_000_000e6, sink: 8_900_000e6, flow: 0, fwd: S.fwd - 600 },
  { t: nowSec, round: S.fwd, online: 2_028_000_000e6, total: 9_822_000_000e6, sink: 8_700_000e6, flow: -200_000e6, fwd: S.fwd },
], nowSec);
const accounts = Object.fromEntries(proposers.map((a, i) => [a, { at: nowSec, amount: (30_000 + i * 1_000_000) * 1e6, status: i === 7 ? 'Offline' : 'Online', eligible: !a.startsWith('ADDR0'), lastProposed: S.fwd - i * 10 }]));
const names = { [proposers[1]]: { at: nowSec, name: 'test<script>.algo' } };
// The registry's published periods age out of the 120 days of test data as the calendar moves on, so the
// checks also get one period inside it, which our data always covers.
const foundation = JSON.parse(await readFile(new URL('../registry/foundation.json', import.meta.url), 'utf8'));
foundation.reported.push({ label: 'Test month', from: addDays(today, -40), to: addDays(today, -11), algo: 1_000_000, by: 'Test', source: 'https://example.com/' });
const priceDays = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [addDays(today, -i), 0.1]));
const sb = buildSecurityBudget({ S, samples, price: { usd: 0.08, at: nowSec, days: priceDays }, foundation, nowSec });
const stake = buildStake({ S, accounts, names, samples, nowSec, blockTime: sb.headline.blockTime });
assert(sb.monthly.length >= 4, 'monthly rows');
assert(Math.abs(sb.headline.feeShare30 - (40_000 * 300 * 30) / 1e6 / sb.headline.payout30) < 1e-9, 'fee share matches the inputs');
assert(sb.headline.neededFeePerTxn > sb.headline.feePerTxn, 'needed fee is above the actual fee');
{
  const m = sb.monthly.find((r) => !r.partial);
  assert(Math.abs(m.payoutUsd - m.payout * 0.1) < 1e-6 && Math.abs(sb.headline.payoutUsd30 - sb.headline.payout30 * 0.1) < 1e-6, 'payouts are valued at each day\'s price');
  const gap = { ...priceDays };
  delete gap[sb.daily[10].date];
  const g = buildSecurityBudget({ S, samples, price: { usd: 0.08, at: nowSec, days: gap }, foundation, nowSec });
  assert(g.monthly.find((r) => r.month === sb.daily[10].date.slice(0, 7)).payoutUsd === null, 'a month with an unpriced day has no dollar total');
}
assert(stake.rows.length === 40 && proposersSince(S, addDays(today, -89)).length === 40, 'every proposer is in the stake table');
assert(stake.rows.find((r) => r.address === proposers[3]).suspensions90 > 0, 'suspensions are counted');
// Last block: the newer of algod's, read every 6 hours, and the block headers'.
const pageOf = (st, a) => st.pages.find((x) => x.address === a);
assert(S.last[proposers[30]] > S.fwd - 300 && pageOf(stake, proposers[30]).lastProposed === S.last[proposers[30]], 'the last block comes from the headers when algod is behind');
S.last.GONE = 1;
pruneTracking(S, addDays(today, -90));
assert(!('GONE' in S.last) && S.last[proposers[30]], 'last blocks are kept only for proposers in the window');
// Quiet nodes: two days without a block is unlikely at proposers[38]'s stake; a node that just went online isn't quiet.
const quiet = pageOf(stake, proposers[38]).quiet;
assert(quiet?.chance < 0.001 && quiet.rounds >= 380 && quiet.seconds > 0 && pageOf(stake, proposers[30]).quiet.chance > 0.01, `a node quiet for two days is flagged: ${JSON.stringify(quiet)}`);
const woke = buildStake({ S, accounts: { ...accounts, [proposers[38]]: { ...accounts[proposers[38]], lastHeartbeat: S.fwd + 320 } }, names, samples, nowSec, blockTime: sb.headline.blockTime });
assert(pageOf(woke, proposers[38]).quiet === null, 'a node that just went online is not quiet');
// Not yet known: the headers haven't seen it propose, and algod last read it before they began keeping last blocks.
const unsure = buildStake({ S: { ...S, last: { ...S.last, [proposers[38]]: undefined }, lastSince: nowSec + 1 }, accounts, names, samples, nowSec, blockTime: sb.headline.blockTime });
assert(pageOf(unsure, proposers[38]).quiet === null && pageOf(unsure, proposers[30]).quiet !== null, 'a gap is only judged once the last block is known');
// Pay as a yearly rate: what the window paid over the stake, scaled to a year's rounds; none for accounts not taking rewards.
const rates = stakingRates(stake, sb.headline.blockTime);
const p20 = pageOf(stake, proposers[20]);
assert(Math.abs(p20.windows['30d'].yearly - (p20.windows['30d'].payout / p20.stake) * (rates.yearRounds / stake.summary.rounds30)) < 1e-12 && pageOf(stake, proposers[2]).windows['30d'].yearly === null, 'account pages give pay as a yearly rate');
assert(stake.summary.yearly === rates.base && p20.averageYearly === rates.base && Math.abs(p20.every - (sb.headline.blockTime * 2_028_000_000) / p20.stake) < 1e-6, 'the average rate and the expected time between blocks');
assert(sb.checks.filter((c) => c.from < startDay).every((c) => c.ours === null), 'periods before the data are not compared');
assert(sb.checks.some((c) => c.ours !== null), 'covered periods are compared');

// Tokens: transfers by hand, through forward collection, a backfilled day and the leaderboards.
const T = emptyTokens();
const yesterday = addDays(today, -1);
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00Z`) / 1000;
const axfer = (time, asset, sender, receiver, amount, extra = {}) => ({ 'tx-type': 'axfer', 'round-time': time, sender, 'asset-transfer-transaction': { 'asset-id': asset, receiver, amount, ...extra } });
const pad = (s) => s.padEnd(58, 'Q');
const [A, B, C, D, E, F, G, H, X, Y, POOL, CLAW] = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH', 'XXX', 'YYY', 'POOL', 'CLAW'].map(pad);
T.start = yesterday;
for (const root of [
  axfer(at(yesterday, '10:00'), 100, A, B, 5),
  axfer(at(yesterday, '10:05'), 100, C, C, 0), // opt-in: not a transfer
  { 'tx-type': 'appl', 'round-time': at(yesterday, '12:00'), sender: D, 'inner-txns': [axfer(at(yesterday, '12:00'), 200, POOL, D, 10), { 'tx-type': 'pay', sender: POOL }] },
  axfer(at(yesterday, '23:59'), 100, CLAW, F, 1, { sender: E }), // clawback moves E's tokens
  axfer(at(today, '00:01'), 100, G, G, 0, { 'close-amount': 7, 'close-to': H }), // close-out
  axfer(at(today, '00:30'), 300, X, Y, 1), // a one-of-one NFT
  axfer(at(today, '00:40'), 100, A, B, 2),
]) applyRoot(T, root);
assert(JSON.stringify(T.days[yesterday]) === JSON.stringify({ 100: [2, 4], 200: [1, 2] }), `yesterday closes with transfers and wallets: ${JSON.stringify(T.days[yesterday])}`);
const P = { count: {}, wallets: {} };
addToPart(P, axfer(at(addDays(today, -2), '08:00'), 100, A, pad('ZZZ'), 3));
T.days[addDays(today, -2)] = partTotals(P);
T.meta = { 100: { n: 'Test <b>Coin</b>', u: 'TST', t: 1e9 }, 200: { n: null, u: 'TWO', t: 5 }, 300: { n: 'NFT', u: 'N', t: 1 } };
// Holders: the reserve and anything at or under a thousandth of the circulating supply are left out.
const RES = pad('RES');
const held = summarizeHolders(
  [{ address: C, amount: 99_000 }, { address: RES, amount: 400_000 }, { address: A, amount: 300_000 }, { address: D, amount: 600 }, { address: B, amount: 200_000 }],
  { total: 1_000_000, reserve: RES, reserveAmount: 400_000 },
);
assert(held.circ === 600_000 && held.above === 3 && held.aboveSum === 599_000 && JSON.stringify(held.top.map(([a]) => a)) === JSON.stringify([A, B, C]), `holders summary: ${JSON.stringify(held)}`);
const burned = summarizeHolders([{ address: BURN, amount: 100_000 }, { address: A, amount: 500_000 }, { address: B, amount: 400 }], { total: 1_000_000, reserve: RES, reserveAmount: 0, burnAmount: 100_000 });
{
  const bh = [[1000, 100], [1000 + 7 * 86_400, 160], [1000 + 14 * 86_400, 250]];
  assert(burnedOver(bh, 0, 7) === 90 && burnedOver(bh, 0, 14) === 150 && burnedOver(bh, 0, 30) === null && burnedOver([], 0, 7) === null && burnedOver([[1000, 5]], 0, 7) === null, 'burned over a window compares readings a window apart');
}
assert(burned.circ === 900_000 && burned.above === 1, `burned tokens are out of circulation: ${JSON.stringify(burned)}`);
const pool = summarizeHolders([{ address: RES, amount: 18446744073709537000 }, { address: A, amount: 14_858 }], { total: 18446744073709552000, reserve: RES, reserveAmount: 18446744073709537000, burnAmount: 0 });
assert(pool.circ === 14_858 && pool.above === 1 && pool.aboveSum <= pool.circ, `a supply past 2^53 is what the others hold: ${JSON.stringify(pool)}`);
T.pages = { 100: { at: nowSec, d: 2, t: 1_000_000, c: A, m: A, r: RES, f: null, k: appAddress(600), df: false, cr: 1234, gone: false, names: { [B]: 'bob<i>.algo' }, res: 400_000, burn: 50_000, bh: [[nowSec - 8 * 86_400, 10_000], [nowSec, 50_000]], ...held } };
T.pages[100].act = { at: nowSec, days: 7, rows: { [A]: [3, 20_000, 5_000], [B]: [1, 0, 400] } };
T.pages[100].deep = [[A, 500_000], [B, 400], ...Array.from({ length: 10 }, (_, i) => [pad(`HOLD${i}`), 300 - i])];
verifyTokens(T, { fwd: null }, S.days);
const tokens = buildTokens(T, today);
{
  const { windowTotals } = await import('./activity.mjs');
  assert(JSON.stringify(buildTokens(T, today, { totals: windowTotals(T, today) })) === JSON.stringify(tokens), 'totals added up once give the same leaderboards');
}
const row = (w, id) => tokens.windows[w].rows.find((r) => r.id === id);
assert(row('1h', 100).transfers === 3 && row('1h', 100).wallets === 6, `1h counts: ${JSON.stringify(row('1h', 100))}`);
assert(row('24h', 100).transfers === 4 && row('24h', 100).wallets === 6 && row('24h', 200).transfers === 1, '24h counts');
assert(!row('24h', 300) && tokens.windows['24h'].total === 6, 'NFTs are left out of the rows but not the total');
assert(row('7d', 100).transfers === 3 && row('7d', 100).wallets === 3 && tokens.windows['7d'].coverage.days === 2, `7d averages wallets per covered day: ${JSON.stringify(row('7d', 100))}`);
assert(!tokens.windows['7d'].coverage.complete && tokens.windows['24h'].coverage.complete, 'coverage flags');
const tokenPageData = (id) => tokens.pages.find((p) => p.id === id);
assert(JSON.stringify(tokens.pages.map((p) => p.id).sort()) === JSON.stringify([100, 200]), 'pages for tokens on the leaderboards, not NFTs');
// Every token on the leaderboards gets a page; only those near the top give their holders pages as well.
{
  const narrow = buildTokens(T, today, { holderTop: 1 });
  const flags = Object.fromEntries(narrow.pages.map((p) => [p.id, p.holderPages]));
  assert(narrow.pages.length === 2 && Object.values(flags).filter(Boolean).length === 1 && tokens.pages.every((p) => p.holderPages), `holder pages for the top tokens only: ${JSON.stringify(flags)}`);
  const tok = (id, holderPages, holder) => ({ id, name: `T${id}`, unit: null, holderPages, info: { decimals: 0, circulating: 100, holders: [{ address: holder, amount: 10, name: null }], creator: holder, names: {} } });
  const made = new Map(buildAccountPages({ stake: { pages: [{ address: 'KEPT', name: null }] }, tokens: { pages: [tok(1, true, 'TOP'), tok(2, false, 'LOW'), tok(3, false, 'KEPT')] } }).map((a) => [a.address, a]));
  assert(made.has('TOP') && !made.has('LOW') && made.get('KEPT').holdings[0]?.id === 3 && made.get('KEPT').roles[0]?.roles.join() === 'creator', 'a token outside the top adds to pages its holders already have, without making new ones');
}
const daily100 = tokenPageData(100).daily;
assert(daily100.length === 366 && daily100.at(-1).partial && daily100.at(-1).transfers === 2 && daily100.at(-1).wallets === 4, `today is partial: ${JSON.stringify(daily100.at(-1))}`);
assert(JSON.stringify(daily100.at(-2)) === JSON.stringify({ day: yesterday, transfers: 2, wallets: 4 }) && daily100.at(-3).transfers === 1 && daily100[0].transfers === null, 'whole days, and gaps where nothing was collected');
assert(tokenPageData(100).windows['24h'].rank === 1 && tokenPageData(200).info === null, 'page ranks and missing info');
assert(tokenPageData(100).info.holders[1].name === 'bob<i>.algo' && tokenPageData(100).info.circulating === 600_000, 'holders carry names and circulating supply');

// Apps: calls credited to the outer signer, throwaway apps to their maker, projects by deployer.
useRegistry({ apps: { 600: { name: 'Test Pool', project: 'Test <DEX>' } } });
const AP = emptyApps();
AP.start = addDays(today, -7);
const appl = (time, sender, app, inner = [], extra = {}) => ({ 'tx-type': 'appl', 'round-time': time, sender, 'application-transaction': { 'application-id': app, 'on-completion': 'noop', ...extra }, 'inner-txns': inner });
const create = (sender, id) => ({ 'tx-type': 'appl', sender, 'created-application-index': id, 'application-transaction': { 'application-id': 0, 'on-completion': 'noop' } });
const [D1, D2] = [pad('DEPLOYERONE'), pad('DEPLOYERTWO')];
const factoryRoot = appl(at(yesterday, '12:00'), C, 700, [create(appAddress(700), 800), create(appAddress(700), 900), { ...appl(0, appAddress(700), 900, [], { 'on-completion': 'delete' }) }]);
const credited = [];
eachCall(factoryRoot, (id, signers) => credited.push(`${id}:${signers[0].slice(0, 3)}`));
assert(JSON.stringify(credited) === JSON.stringify(['700:CCC', '800:CCC', '700:CCC', '700:CCC']), `throwaway calls go to their maker: ${credited}`);
AP.meta = { 500: { c: D1 }, 600: { c: D1 }, 700: { c: D2 }, 800: { c: appAddress(700) } };
const yesterdayCalls = [appl(at(yesterday, '10:00'), pad('AAA'), 500, [appl(0, appAddress(500), 600)]), appl(at(yesterday, '11:00'), B, 600), factoryRoot];
for (const root of [...yesterdayCalls, appl(at(today, '00:10'), pad('AAA'), 800)]) applyAppRoot(AP, root);
assert(JSON.stringify(AP.days[yesterday]) === JSON.stringify({ 500: [1, 1], 600: [2, 2], 700: [3, 1], 800: [1, 1] }), `app days: ${JSON.stringify(AP.days[yesterday])}`);
assert(JSON.stringify(AP.projectDays[yesterday]) === JSON.stringify({ 'name:Test <DEX>': [3, 2, 2], [D2]: [4, 1, 2] }), `projects follow factories to their deployer, named from the registry: ${JSON.stringify(AP.projectDays[yesterday])}`);
assert(JSON.stringify(AP.totals[yesterday]) === JSON.stringify([7, 4, 2]), 'day totals');
pruneApps(AP, today);
verifyApps(AP, { fwd: null }, S.days);
const apps = buildApps(AP, today);
const p24 = apps.windows['24h'].projectRows;
assert(p24[0].key === D2 && p24[0].calls === 5 && p24[0].wallets === 2 && p24[1].key === 'name:Test <DEX>' && p24[1].wallets === 2, `24h projects: ${JSON.stringify(p24)}`);
assert(apps.names['name:Test <DEX>'] === 'Test <DEX>' && apps.appNames[600] === 'Test Pool', 'naming an app names its project');
assert(apps.windows['7d'].coverage.days === 1 && apps.windows['7d'].total === 7, '7d covers the one closed day');
const shareFixture = buildApps({ ...structuredClone(AP), arch: { months: Object.fromEntries(['2025-01', '2025-02', '2025-03'].map((m) => [m, { m: 0, c: {}, o: [0, 0], t: 200_000, p: { 'name:Test <DEX>': [50_000, 1, 1] } }])) } }, today).shares;
const shareAll = shareFixture.ranges.find((x) => x.label === 'All');
assert(shareAll.unit === 'month' && shareAll.rows[0].at === '2025-01' && shareAll.rows[0].total === 200_000 && shareAll.rows[0].calls[shareAll.keys.indexOf('name:Test <DEX>')] === 50_000, `monthly shares: ${JSON.stringify(shareFixture)}`);
const AQ = structuredClone(AP);
const twoDaysAgo = addDays(today, -2);
Object.assign(AQ.days, { [twoDaysAgo]: { 500: [5, 3] } });
Object.assign(AQ.projectDays, { [twoDaysAgo]: { [D1]: [5, 3, 1] } });
Object.assign(AQ.totals, { [twoDaysAgo]: [5, 1, 1] });
const q7 = buildApps(AQ, today).windows['7d'].projectRows;
assert(q7.find((r) => r.key === 'name:Test <DEX>')?.calls === 8 && !q7.some((r) => r.key === D1), `a deployer named after its days closed joins its project: ${JSON.stringify(q7)}`);
// Backfill: a day collected out of order counts exactly what forward collection counted.
{
  const same = emptyApps();
  same.meta = structuredClone(AP.meta);
  const part = { day: yesterday, count: {}, wallets: {} };
  for (const root of yesterdayCalls) addToAppPart(part, root);
  closeAppPart(same, part);
  for (const key of ['days', 'projectDays', 'totals']) assert(JSON.stringify(same[key][yesterday]) === JSON.stringify(AP[key][yesterday]), `a backfilled day's ${key} match forward collection: ${JSON.stringify(same[key][yesterday])}`);
  const AB = structuredClone(AP);
  assert(appDaysMissing(AB, today) === 358, `the days before forward collection began are missing: ${appDaysMissing(AB, today)}`);
  const older = addDays(AB.start, -1);
  const back = { day: older, count: {}, wallets: {} };
  for (const root of [appl(at(older, '09:00'), pad('OLD'), 600), appl(at(older, '09:30'), pad('OLD'), 4242)]) addToAppPart(back, root);
  AB.meta[4242] = { c: D1 };
  closeAppPart(AB, back);
  AB.part = { day: addDays(older, -1), next: 10, last: 20, count: { 4343: 1 }, wallets: { 4343: { OLDWALLET1: 1 } } };
  AB.meta[4343] = { c: D2 };
  pruneApps(AB, today);
  verifyApps(AB, { fwd: AP.fwd }, S.days);
  assert(appDaysMissing(AB, today) === 357 && AB.meta[4343]?.c === D2, 'a finished day counts, and makers of apps in the day still being collected are kept');
  const built = buildApps(AB, today);
  const dex = built.projectPages.find((p) => p.key === 'name:Test <DEX>');
  assert(built.from === older && built.windows['30d'].coverage.days === 2 && built.windows['30d'].coverage.from === older, `windows reach back to the backfilled day: ${JSON.stringify(built.windows['30d'].coverage)}`);
  assert(JSON.stringify(built.windows['30d'].coverage.ranges) === JSON.stringify([[older, older], [yesterday, yesterday]]), `coverage lists the runs of days collected: ${JSON.stringify(built.windows['30d'].coverage.ranges)}`);
  assert(dex.daily[0].day === older && dex.daily[0].wallets === 1 && dex.daily[0].calls === 2 && dex.daily[1].calls === null, `project charts start at the oldest day: ${JSON.stringify(dex.daily.slice(0, 2))}`);
}
// Makers stay for 90 days after an app's last call, so the backfill needn't look them up again, but a
// deleted app's maker goes once its days are closed.
{
  const AM = emptyApps();
  AM.meta = { 7001: { c: D1 }, 7002: { c: D1 } };
  const roots = [appl(at(yesterday, '08:00'), pad('MMM'), 7001), appl(at(yesterday, '09:00'), pad('MMM'), 7002, [], { 'on-completion': 'delete' })];
  assert((await prepare(AM, roots, { lookups: 0, reserveMs: 0 })) && AM.meta[7002].x === 1 && !AM.meta[7001].x, `a deleted app is marked, with no lookups for known apps: ${JSON.stringify(AM.meta)}`);
  // A maker found for a chunk is stamped with the day of its call, so the prune keeps it if the run ends
  // before the chunk is applied (one chunk can need more lookups than a run can make).
  const early = emptyApps();
  const made = { ...appl(at(yesterday, '07:00'), pad('MMM'), 0), 'created-application-index': 7101 };
  assert(await prepare(early, [made], { lookups: 0, reserveMs: 0 }), 'a chunk whose apps are all made in it needs no lookups');
  pruneApps(early, today);
  assert(early.meta[7101]?.c === pad('MMM') && early.meta[7101].d === yesterday, `a maker found before its chunk is applied survives the prune: ${JSON.stringify(early.meta)}`);
  const part = { day: yesterday, count: {}, wallets: {} };
  for (const root of roots) addToAppPart(part, root);
  closeAppPart(AM, part);
  AM.days[yesterday] = {}; // as if neither made the day's 1,000 most used
  pruneApps(AM, today);
  assert(AM.meta[7001]?.d === yesterday && !AM.meta[7002], `makers kept and dropped: ${JSON.stringify(AM.meta)}`);
}

// A long table shows its first 100 rows with a button for the rest, every row still on the page; a short one has no button.
{
  const columns = [{ key: 'a', label: 'A', num: true }];
  const rowsOf = (n) => Array.from({ length: n }, (_, i) => ({ a: i }));
  const long = table('long', columns, rowsOf(1501));
  const short = table('short', columns, rowsOf(150));
  assert(long.includes('<table id="long" class="sortable collapsed">') && long.endsWith('</table></div><button type="button" class="show-all" data-for="long" data-n="1,501" aria-expanded="false">Show all 1,501</button>') && (long.match(/<tr>/g) ?? []).length === 1502, 'a long table collapses, with every row kept');
  assert(short.includes('<table id="short" class="sortable">') && !short.includes('show-all') && !table('fixed', columns, rowsOf(151), { sortable: false }).includes('<table id="fixed" class="sortable'), 'a short table shows every row');
}
// A sortable table's headers carry their column keys, for links that open it sorted (?sort=table.column.desc).
assert(table('k', [{ key: 'net', label: 'Net', num: true }], [{ net: 1 }]).includes(' data-key="net"><span class="sort">Net</span></th>') && !table('k', [{ key: 'net', label: 'Net' }], [{ net: 1 }], { sortable: false }).includes('data-key'), 'sortable headers carry their column keys');
// Columns carry no floating value labels (the axis and hover give the numbers).
{
  const svg = barChart({ rows: [{ v: 3 }, { v: 9 }, { v: 1, partial: true }], value: (r) => r.v, xLabel: () => '', tip: () => '', aria: 'a', caption: 'c' });
  assert(!svg.includes('class="label"') && !svg.includes('class="leader"'), 'bar charts draw no value label or line');
  {
    // Range buttons appear only once there are more days than the range covers; "All" is always there with them.
    const mk = (n) => Array.from({ length: n }, (_, k) => ({ v: k + 1 }));
    const draw = (rows) => barChart({ rows, value: (r) => r.v, xLabel: () => '', tip: () => '', aria: `a${rows.length}`, caption: 'c' });
    const r5 = dayRanges(mk(5), draw, 'g');
    const r8 = dayRanges(mk(8), draw, 'g');
    const r40 = dayRanges(mk(40), draw, 'g');
    assert(!r5.includes('range-tabs') && r5.includes('aria-label="a5"'), 'five days of readings: just the chart, no range buttons');
    assert(r8.includes('data-r="7d"') && r8.includes('data-r="All"') && !r8.includes('data-r="30d"') && r8.includes('aria-label="a7"') && r8.includes('aria-label="a8"'), 'eight days: 7d and All');
    assert(r40.includes('data-r="30d"') && !r40.includes('data-r="60d"') && /data-r="All" aria-pressed="true"/.test(r40) && /data-r="7d" hidden/.test(r40), '40 days: 7d, 30d and All, All showing');
  }
}

const dir = `${tmpdir()}/algotables-test`;
await rm(dir, { recursive: true, force: true });
// The largest balances: a protocol account, an app's own account, a proposer and an unknown whale.
const WHALE = pad('WHALE');
const BAL = {
  at: nowSec,
  min: 1_000_000e6,
  round: S.fwd,
  rows: [
    [proposers[1], 3_000_000e6, 'Online', true, null],
    ['SINK', 5_000_000e6, 'Offline', false, null],
    [WHALE, 9_000_000e6, 'Offline', false, pad('SIGNER')],
    [appAddress(600), 2_000_000e6, 'NotParticipating', false, null],
  ],
  names: { [WHALE]: { at: nowSec, name: 'whale<b>.algo' } },
  history: {
    [new Date((nowSec - 86400) * 1000).toISOString().slice(0, 10)]: { [WHALE]: 8_900_000, SINK: 5_000_000, [proposers[1]]: 3_000_400 },
    [new Date((nowSec - 8 * 86400) * 1000).toISOString().slice(0, 10)]: { [WHALE]: 9_500_000, SINK: 5_000_000 },
  },
};
useLabels({ [WHALE]: { label: 'Ex<change>', kind: 'exchange', from: 'Testsource', source: "Testsource's list" }, [proposers[2]]: { label: 'Algorand', kind: 'foundation', from: 'Testsource', source: "Testsource's list" } });
const largest = buildLargest({ B: BAL, total: 100_000_000e6, feeSink: S.feeSink, appIds: appAccounts(AP), apps });
assert(largest.rows.map((r) => r.address).join() === [WHALE, 'SINK', proposers[1], appAddress(600)].join() && largest.rows[0].share === 0.09 && largest.rows[1].what.label === 'FeeSink' && largest.rows[3].what.projectSlug === 'test-dex', `largest accounts: ${JSON.stringify(largest.rows.map((r) => [r.rank, r.address.slice(0, 5), r.what]))}`);
{
  const c = largest.changes;
  assert(c.map((w) => w.window).join() === '24h,7d' && c[0].up.length === 1 && c[0].up[0].address === WHALE && c[0].up[0].change === 100_000 && c[0].down.length === 0 && c[0].crossed === 1 && c[1].down[0].change === -500_000 && c[1].crossed === 2, `balance changes: ${JSON.stringify(c.map((w) => [w.window, w.up.length, w.down.length, w.crossed]))}`);
}
assert(largest.summary.top10 === 19_000_000 && largest.summary.onlineAlgo === 3_000_000 && largest.summary.rekeyed === 1 && largest.summary.exchanges.algo === 9_000_000 && largest.rows[0].what.kind === 'label', 'largest accounts summary, labels included');
process.env.GITHUB_SHA ??= '0123456789abcdef0123456789abcdef01234567'; // the commit pages are stamped with
// Réti: a validator record packed as the registry stores it decodes back; pools are named and measured.
{
  const key = (n) => Buffer.alloc(32, n);
  const parts = [];
  const u = (bytes, v) => { const b = Buffer.alloc(bytes); if (bytes === 8) b.writeBigUInt64BE(BigInt(v)); else if (bytes === 4) b.writeUInt32BE(v); else if (bytes === 2) b.writeUInt16BE(v); else b[0] = v; parts.push(b); };
  u(8, 7); parts.push(key(1), key(2)); u(8, 77); u(1, 2); parts.push(key(3), Buffer.alloc(32)); u(8, 0); u(8, 31566704); u(8, 0); u(4, 30_000); u(4, 50_000); parts.push(key(4)); u(8, 100e6); u(8, 0); u(1, 3); u(8, 0); u(8, 0);
  u(2, 2); u(8, 12); u(8, 6_000_000e6); u(8, 0);
  for (let i = 0; i < 24; i++) { u(8, i < 2 ? 9001 + i : 0); u(2, i < 2 ? 6 : 0); u(8, i < 2 ? 3_000_000e6 : 0); }
  parts.push(Buffer.alloc(392));
  const v = decodeValidator(Buffer.concat(parts));
  assert(Buffer.concat(parts).length === 1092 && v.id === 7 && v.owner === encodeAddress(key(1)) && v.manager === encodeAddress(key(2)) && v.nfd === 77 && v.gate === 2 && v.rewardToken === 31566704 && v.epoch === 30_000 && v.commission === 0.05 && v.commissionTo === encodeAddress(key(4)) && v.minEntry === 100e6 && v.stakers === 12 && v.staked === 6_000_000e6 && v.pools.length === 2 && v.pools[1].join() === '9002,6,3000000000000', `Réti validator record decodes: ${JSON.stringify(v)}`);
}
const OWNER2 = `OWNER2${'Q'.repeat(52)}`;
const R = {
  numV: 3,
  checked: nowSec,
  validators: {
    1: { id: 1, at: nowSec, owner: proposers[1], manager: proposers[9], nfd: 77, gate: 0, rewardToken: 0, epoch: 30_000, commission: 0.05, commissionTo: proposers[9], minEntry: 100e6, maxPerPool: 0, sunsetOn: 0, sunsetTo: 0, numPools: 2, stakers: 12, staked: 6_000_000e6, pools: [[9001, 10, 5_000_000e6], [9002, 2, 1_000_000e6]] },
    2: { id: 2, at: nowSec, owner: OWNER2, manager: OWNER2, nfd: 0, gate: 2, rewardToken: 31566704, epoch: 300, commission: 1, commissionTo: OWNER2, minEntry: 1e6, maxPerPool: 70_000_000e6, sunsetOn: nowSec + 30 * 86_400, sunsetTo: 1, numPools: 1, stakers: 1, staked: 20_000e6, pools: [[9003, 1, 20_000e6]] },
    3: { id: 3, at: nowSec, staked: 0, pools: [] },
  },
  nfd: { 77: { at: nowSec, name: 'pool<x>.algo' } },
};
// online stake small enough that the fixture's blocks are within what its validators' stake could propose
const reti = buildReti({ R, stake: { ...stake, summary: { ...stake.summary, onlineStake: 1e8 } }, blockTime: sb.headline.blockTime });
const v1 = reti.rows[0];
assert(reti.rows.length === 2 && v1.id === 1 && v1.name === 'pool<x>.algo' && v1.nameFrom === 'nfd' && reti.rows[1].name === 'Validator 2' && v1.blocks30 > 0 && v1.payout30 > 0 && Math.abs(v1.net - v1.gross * 0.95) < 1e-12 && reti.rows[1].net === 0, `Réti validators measured: ${JSON.stringify(reti.rows.map((r) => [r.id, r.name, r.blocks30, r.payout30, r.gross, r.net]))}`);
assert(reti.base.yearly > 0 && reti.summary.staked === 6_020_000 && reti.summary.validators === 2 && reti.summary.pools === 3 && reti.summary.commonCommission === 0.05, `Réti summary: ${JSON.stringify(reti.summary)} ${JSON.stringify(reti.base)}`);
// Stake that left: blocks from a much bigger balance give no rate, not a many-times-too-high one.
{
  const shrunk = { ...R, validators: { 1: { ...R.validators[1], staked: 1000e6, pools: [[9001, 10, 1000e6], [9002, 2, 0]] } } };
  const busy = { ...stake, summary: { ...stake.summary, onlineStake: 1e9, paidBlocks30: 900_000 }, rows: stake.rows.map((r) => (r.address === appAddress(9001) ? { ...r, blocks30: 500, payout30: 4000 } : r)) };
  const [row] = buildReti({ R: shrunk, stake: busy, blockTime: sb.headline.blockTime }).rows;
  assert(row.stakeLeft && row.gross === null && row.net === null && row.payout30 >= 4000, `no rate once stake has left: ${JSON.stringify([row.blocks30, row.stakeLeft, row.net])}`);
  assert(!v1.stakeLeft && v1.net > 0, 'a steady validator keeps its rate');
}
// Ways to stake: liquid staking, Valar and Pact measured from their accounts' blocks, with each one's fee.
const St = {
  xalgo: { at: nowSec, fee: 0.1, accounts: [proposers[10], proposers[11]] },
  talgo: { at: nowSec, fee: 0.08, accounts: [proposers[12], 'EMPTY' + 'Q'.repeat(53)] },
  dual: { checked: nowSec, apps: { 9101: { at: nowSec, dual: true, fee: 0.065, asa: 1 }, 9103: { at: nowSec, dual: true, fee: 0.07, asa: 2 }, 9102: { at: nowSec, dual: false } } },
  valar: { checked: nowSec, ads: { 9200: { at: nowSec, owner: OWNER2, dels: [9201, 9202] } }, dels: { 9201: { at: nowSec, account: proposers[13], live: true, perRound: 1000, asset: 0 }, 9202: { at: nowSec, account: proposers[14], live: true, perRound: 1000, asset: USDC } } },
};
const ways = buildStaking({ St, stake, reti, appIds: new Map([[proposers[15], { id: 9300, project: 'name:Pact' }]]), price: { usd: 0.25 }, blockTime: sb.headline.blockTime });
const way = Object.fromEntries(ways.rows.map((w) => [w.key, w]));
const { yearRounds } = stakingRates(stake, sb.headline.blockTime);
const valarFees = (1000 * yearRounds) / 1e6 + (1000 * yearRounds) / 1e6 / 0.25;
assert(ways.rows[0].key === 'node' && ways.rows[0].net === stakingRates(stake, sb.headline.blockTime).base && way.xalgo.accounts === 2 && Math.abs(way.xalgo.net - way.xalgo.gross * 0.9) < 1e-12 && way.talgo.accounts === 1 && Math.abs(way.talgo.net - way.talgo.gross * 0.92) < 1e-12 && way.dualstake.staked === 0 && way.dualstake.fee === '6.5% to 7% of rewards' && way.dualstake.feeNote === 'by contract' && way.pact.accounts === 1 && way.pact.net === null, `ways measured: ${JSON.stringify(ways.rows.map((w) => [w.key, w.accounts, w.staked, w.gross, w.net]))}`);
assert(way.valar.delegators === 2 && way.valar.nodeRunners === 1 && Math.abs(way.valar.feeYear - valarFees) < 1e-6 && Math.abs(way.valar.net - (way.valar.gross - valarFees / way.valar.staked)) < 1e-12 && !ways.named[proposers[13]] && ways.named[proposers[10]].note === 'Folks Finance proposer 1', `Valar measured, its delegators unnamed: ${JSON.stringify(way.valar)}`);
assert(Math.abs(way.reti.net - v1.net) < 1e-12 && ways.rows.slice(1).every((w, k, list) => k === 0 || (list[k - 1].staked ?? 0) >= (w.staked ?? 0)), 'Réti joins the ways at its median; ways are ordered by stake');
// Tardly stakes in one Réti pool: its own row, measured from that pool, and left out of the staked total.
{
  const withTardly = buildStaking({ St: { ...St, tardly: { at: nowSec, algo: 4_000, depositors: 7 } }, stake: { ...stake, rows: [...stake.rows, { ...stake.rows.find((r) => r.stake > 0), address: TARDLY_POOL }] }, reti, appIds: new Map(), price: { usd: 0.25 }, blockTime: sb.headline.blockTime });
  const t = withTardly.rows.find((r) => r.key === 'tardly');
  assert(!ways.rows.some((r) => r.key === 'tardly') && t && t.within === 'reti' && t.staked === 4_000 && t.delegators === 7 && t.minimum === '100 ALGO' && t.feeRate === 0.3 && Math.abs(t.net - t.gross * 0.7) < 1e-12 && withTardly.summary.staked === withTardly.rows.filter((r) => r.staked > 0 && !r.within).reduce((a, r) => a + r.staked, 0), `Tardly joins the ways without adding to the staked total: ${JSON.stringify(t)}`);
}
// Flows: large payments with each side named; payments between accounts with the same label left out.
const OTHER = `OTHER${'Z'.repeat(53)}`;
const EX2 = `EXTWO${'Q'.repeat(53)}`;
useLabels({ [WHALE]: { label: 'Ex<change>', kind: 'exchange', from: 'Testsource', source: "Testsource's list" }, [EX2]: { label: 'Ex<change>', kind: 'exchange', from: 'Testsource', source: "Testsource's list" }, [proposers[2]]: { label: 'Algorand', kind: 'foundation', from: 'Testsource', source: "Testsource's list" } });
const RESERVE = `RESERVE${'Q'.repeat(51)}`;
const FL = { fwd: S.fwd, back: 100, floor: 100, names: { [OTHER]: { at: nowSec, name: 'other<i>.algo' } }, moves: [
  [S.fwd - 90, nowSec - 20 * 86_400, WHALE, EX2, 1_000_000e6],
  [S.fwd - 30, nowSec - 3 * 86_400, OTHER, proposers[10], 150_000e6],
  [S.fwd - 20, nowSec - 1200, proposers[2], WHALE, 300_000e6],
  [S.fwd - 10, nowSec - 600, WHALE, OTHER, 2_500_000e6],
], usdc: { fwd: S.fwd, back: 500, moves: [
  [S.fwd - 40, nowSec - 2 * 86_400, RESERVE, WHALE, 2_000_000e6],
  [S.fwd - 15, nowSec - 900, OTHER, EX2, 150_000e6],
] } };
// A move from 200 days ago: in the 1y window only; not on account pages, in the CSV or earning an account a page.
const OLD = `OLDOLD${'K'.repeat(52)}`;
FL.moves.unshift([S.fwd - 5_000, nowSec - 200 * 86_400, OLD, EX2, 5_000_000e6]);
// The monthly archive: moves older than the year, folded in by month. 2y, 3y, 5y and All add them to the year's moves.
const [A1, A2, A3, A4] = ['AARC', 'CARC', 'EARC', 'GARC'].map((x) => `${x}${'W'.repeat(54)}`);
const [B1, B2, B3, B4] = ['BARC', 'DARC', 'FARC', 'HARC'].map((x) => `${x}${'W'.repeat(54)}`);
FL.archive = { back: 1, from: null, months: {} };
for (const [days, from, to, amount] of [[500, A1, B1, 1_000_000], [1000, A2, B2, 2_000_000], [1500, A3, B3, 3_000_000], [2300, A4, B4, 4_000_000]]) foldMove(FL.archive, [1, nowSec - days * 86_400, from, to, amount * 1e6], FLOW_ASSETS.algo);
const holed = [[10, 0], [20, 3600], [900, 9 * 86400], [910, 9 * 86400 + 60]];
assert(JSON.stringify(findHole(holed)) === '{"next":21,"end":900}' && findHole(holed.slice(0, 2)) === null, 'a hole of days in the moves is found, by the rounds on each side');
const flows = buildFlows({ F: FL, nowSec, who: flowWho({ feeSink: S.feeSink, appIds: appAccounts(AP), apps, retiPools: retiPools(R), named: ways.named, reserves: { [RESERVE]: 'USDC reserve' } }) });
const fa = flows.algo;
const exLabel = fa.windows['30d'].labelled.find((x) => x.name === 'Ex<change>');
assert(fa.complete && fa.windows['24h'].moves === 2 && fa.windows['24h'].amount === 2_800_000 && fa.windows['24h'].largest.to === OTHER && fa.windows['24h'].latest[0].to === OTHER && exLabel.sent === 2_500_000 && exLabel.received === 300_000 && exLabel.moves === 2, `flows measured: ${JSON.stringify({ w: fa.windows['24h'].moves, labelled: fa.windows['30d'].labelled })}`);
// Who sent the most: every account in the window's moves, by what it sent, with what it received.
const acc24 = fa.windows['24h'].accounts;
assert(acc24.map((a) => a.address).join() === [WHALE, proposers[2], OTHER].join() && acc24[0].sent === 2_500_000 && acc24[0].received === 300_000 && acc24[0].net === -2_200_000 && acc24[0].out === 1 && acc24[0].in === 1 && acc24[2].sent === 0 && acc24[2].rank === 3 && fa.windows['1h'].moves === 2 && fa.windows['90d'].accountCount === 5 && fa.windows['90d'].pairs.length > 0, `accounts by what they sent: ${JSON.stringify(acc24.map((a) => [a.address.slice(0, 6), a.sent, a.received]))}`);
assert(fa.windows['30d'].pairs.find((x) => x.from === 'other' && x.to === 'staking').amount === 150_000 && flows.pageAccounts.includes(OTHER) && !flows.pageAccounts.includes(proposers[10]) && fa.csvRows.length === 4 && fa.csvRows[3].to_name === 'other<i>.algo', 'flows group totals, pages for big movers and downloads');
assert(fa.windows['1y'].moves === 5 && fa.windows['90d'].moves === 4 && fa.windows['1y'].accounts.some((a) => a.address === OLD) && !fa.windows['90d'].accounts.some((a) => a.address === OLD) && !flows.pageAccounts.includes(OLD) && fa.movesOf(OLD).length === 0 && fa.csvRows.length === 4 && !fa.completeYear, `the 1y window keeps old moves that account pages, the CSV and page-making ignore: ${fa.windows['1y'].moves}`);
{
  const w = fa.windows;
  assert([w['1y'].moves, w['2y'].moves, w['3y'].moves, w['5y'].moves, w.all.moves].join() === '5,6,7,8,9' && w.all.accounts.some((a) => a.address === A4) && !w['5y'].accounts.some((a) => a.address === A4) && w['3y'].accounts.some((a) => a.address === A2) && !w['2y'].accounts.some((a) => a.address === A2) && w.all.largest.amount === 5_000_000 && w.all.top.some((m) => m.amount === 4_000_000) && w.all.partial && w.all.monthly.length >= 5 && w.all.monthly.reduce((t, r) => t + r.moves, 0) === 9 && w.all.amount === w['1y'].amount + 10_000_000 && w.all.latest.length === 5, `long windows: ${JSON.stringify([w['1y'].moves, w.all.accounts.some((a) => a.address === A4), !w['5y'].accounts.some((a) => a.address === A4), w['3y'].accounts.some((a) => a.address === A2), !w['2y'].accounts.some((a) => a.address === A2), w.all.largest.amount, w.all.monthly.length, w.all.monthly.reduce((t, r) => t + r.moves, 0), w.all.amount, w['1y'].amount, w.all.latest.length])}`);
  // A long window says history is missing only when it is: the archive has to have read past its first month.
  const cover = (from, back = 500) => { const x = buildFlows({ F: { ...FL, archive: { ...FL.archive, from, back } }, nowSec, who: flowWho({ feeSink: S.feeSink, appIds: appAccounts(AP), apps, retiPools: retiPools(R), named: ways.named, reserves: {} }) }).algo.windows; return ['2y', '3y', '5y', 'all'].map((k) => Number(x[k].covered)).join(''); };
  assert(cover(nowSec - 2.5 * 365 * 86_400) === '1000' && cover(nowSec) === '0000' && cover(nowSec, 1) === '1111', `which long windows are whole: ${cover(nowSec - 2.5 * 365 * 86_400)}`);
  // A month that grows past 3,000 accounts keeps its 1,500 busiest, and its totals stay whole.
  const big = { months: {} };
  for (let i = 0; i < 3_500; i++) foldMove(big, [i, 1_700_000_000, `X${i}`, 'SINK', (i + 1) * 1e6], FLOW_ASSETS.algo);
  const M = Object.values(big.months)[0];
  const kept = Object.values(M.acc).reduce((t, e) => t + e[0], 0) + M.o[0];
  assert(Object.keys(M.acc).length <= 3_000 && M.n === 3_500 && Math.abs(kept - M.amount) < 1e-6 && M.top.length <= 40 && M.acc.SINK[3] === 3_500, 'an overgrown archive month is trimmed without losing totals');
  // Moves leaving the year go into the archive once; the others stay.
  const store = { archive: { months: {} }, moves: [[5, nowSec - 400 * 86_400, 'P', 'Q', 200_000e6], [6, nowSec - 10, 'P', 'Q', 300_000e6]] };
  pruneMoves(store, FLOW_ASSETS.algo, nowSec - 365 * 86_400);
  assert(store.moves.length === 1 && store.moves[0][0] === 6 && Object.values(store.archive.months).reduce((t, m) => t + m.n, 0) === 1, 'a move past the year is folded into the archive, not kept');
}
// USDC: its own cursors (history not complete yet here), the reserve named from the token's settings.
const fu = flows.usdc;
assert(fu.unit === 'USDC' && !fu.complete && fu.windows['7d'].moves === 2 && fu.windows['7d'].amount === 2_150_000 && fu.windows['30d'].pairs.find((x) => x.from === 'issuer' && x.to === 'exchange').amount === 2_000_000 && flows.pageAccounts.includes(RESERVE) && fu.csvRows[0].usdc === 2_000_000, `USDC flows: ${JSON.stringify(fu.windows['30d'].pairs)}`);
{
  const got = [];
  const axfer2 = (asset, amount, extra = {}, sender = 'S') => ({ 'tx-type': 'axfer', sender, 'asset-transfer-transaction': { 'asset-id': asset, receiver: 'R', amount, ...extra } });
  for (const t of [axfer2(USDC, 200_000e6), axfer2(USDC, 99_999e6), axfer2(312769, 500_000e6), axfer2(USDC, 300_000e6, { sender: 'CLAWED' }), axfer2(USDC, 0, { 'close-amount': 150_000e6, 'close-to': 'C' }), { 'tx-type': 'pay', sender: 'S', 'payment-transaction': { amount: 500_000e6, receiver: 'R' } }]) FLOW_ASSETS.usdc.each(t, 100_000e6, (from, to, amount) => got.push(`${from}>${to}:${amount / 1e6}`));
  assert(got.join() === 'S>R:200000,CLAWED>R:300000,S>C:150000', `USDC transfers read from transactions: ${got}`);
}

{
  // A real loan (ALGO Efficiency, a stable-rate ALGO borrow against an LST): $148.9 of collateral at an 85% factor
  // against about $122 owed once the stable rate has run since it last changed, so health is just over 1.
  const u = (n) => BigInt(n).toString(16).padStart(16, '0');
  const slots = (...v) => v.map(u).join('') + u(0).repeat(15 - v.length);
  const kv = { c: slots(2611131944), cb: slots(1285690917), b: slots(971368268), bb: slots(1263932626), l: slots(100794680404005), r: slots(849887584437180), t: slots(1783770881) };
  const pools = { 2611131944: { asset: 1134696561, cf: 0.85, bf: 1 }, 971368268: { asset: 0, cf: 0.85, bf: 1 } };
  const indexes = { 2611131944: { dii: 100049632038640, dir: 0, vbii: 1e14, vbir: 0, lu: 1796800000 }, 971368268: { dii: 116857864255783, dir: 0, vbii: 130775644010369, vbir: 0, lu: 1796800000 } };
  const prices = { 1134696561: 11573477, 0: 9343358 };
  const loan = valueLoan(kv, pools, indexes, prices, 1796800000);
  assert(Math.abs(loan.coll - 148.9) < 0.3 && loan.borrow > 120 && loan.borrow < 125 && loan.health > 1.02 && loan.health < 1.05, `a stable-rate loan is valued: ${JSON.stringify(loan)}`);
  assert(dropToLiquidation(loan) === null, 'ALGO borrowed against an ALGO-priced token is no nearer liquidation when ALGO falls');
  {
    // $100 of ALGO at an 80% factor against $50 of USDC: health 1.6, and liquidatable once ALGO is down 37.5%.
    const k2 = { c: slots(971368268), cb: slots(100_000_000), b: slots(777), bb: slots(50_000_000), l: slots(1e14), r: slots(0), t: slots(0) };
    const v2 = valueLoan(k2, { 971368268: { asset: 0, cf: 0.8, bf: 1 }, 777: { asset: 31566704, cf: 0, bf: 1 } }, { 971368268: { dii: 1e14, dir: 0, lu: 0 }, 777: { vbii: 1e14, vbir: 0, lu: 0 } }, { 0: 1e8, 31566704: 1e8 }, 0);
    assert(Math.abs(v2.health - 1.6) < 0.001 && Math.abs(dropToLiquidation(v2) - 0.375) < 0.001, `the fall to liquidation: ${JSON.stringify([v2.health, dropToLiquidation(v2)])}`);
  }
  assert(valueLoan(kv, pools, indexes, { 0: 9343358 }, 1796800000) === null, 'a loan with an unpriced asset is skipped');
  globalThis.__pos = { at: nowSec, apps: { 971389489: { loans: 3, borrowers: 4, unpriced: 1, borrowed: 500, collateral: 700, below1: 1, below105: 2, below11: 3 } }, ladder: [{ drop: 0.1, loans: 2, debt: 300 }, { drop: 0.2, loans: 5, debt: 900 }], rows: [{ drop: 0.12, app: 971389489, escrow: 'ESCROWBBBB', owner: 'OWNERCCCC', collateral: 148.9, borrowed: 122.3, health: loan.health, colAssets: [1134696561], borAssets: [0], stable: true }] };
}
{
  const pr = {};
  recordDay(pr, 0.11, Date.parse('2026-12-08T10:00:00Z') / 1000);
  recordDay(pr, 0.12, Date.parse('2026-12-08T23:00:00Z') / 1000);
  { const q = { days: { '2026-01-02': 0.5 } }; assert(fillOlderDays(q, { '2026-01-02': 9, '2025-01-02': 0.3, '2025-01-03': 0 }) === 1 && q.days['2026-01-02'] === 0.5 && q.days['2025-01-02'] === 0.3, 'older days are filled in without replacing a price'); }
  const added = mergeHistory(pr, [[Date.parse('2026-12-07T00:00:00Z'), 0.1], [Date.parse('2026-12-08T00:00:00Z'), 0.09], [0, -1]]);
  assert(pr.days['2026-12-08'] === 0.12 && pr.days['2026-12-07'] === 0.1 && added === 1 && Object.keys(pr.days).length === 2, `price days: ${JSON.stringify(pr.days)}`);
}
{
  // The ALGO pool as read live: 119.25M deposited, 69.4M variable and 1.46M stable borrowed.
  const h = (...n) => n.map((x) => BigInt(x).toString(16).padStart(16, '0')).join('');
  const state = {
    '69': h(2000000000000000, 10000000000000, 9000000000000000, 119251357804901, 146713261468892, 116858474865196, 1796802828),
    '76': h(0, 450000000000000, 5000000000000000, 69448611125135, 297314986514956, 130777029165776),
    '73': h(0, 0, 0, 0, 0, 0, 0, 0, 1461820550174, 823657493257477),
    '636f': '70',
  };
  const p = readPool(state);
  assert(p.deposits === 119251357804901 && p.variableBorrows === 69448611125135 && p.stableBorrows === 1461820550174 && Math.abs(p.variableRate - 0.0297314986514956) < 1e-12 && Math.abs(p.depositRate - 0.0146713261468892) < 1e-12 && p.depreciated === false, `readPool: ${JSON.stringify(p)}`);
  const G = { at: nowSec, pools: { 971368268: { asset: 0, price: 1.2e7, ...p }, 555: { asset: 2611138444, price: null, deposits: 5e6, variableBorrows: 0, stableBorrows: 0, variableRate: 0.01, depositRate: 0, stableRate: 0 } } };
  const g = buildLending(G, { at: nowSec, debt: 1000, top: [{ app: 971388489, escrow: 'E', owner: 'O', borrowed: 250, health: 1.4 }], apps: { 971389489: { loans: 7 } } }, { 2611138444: { u: 'fX', n: 'Folks X', d: 6 } });
  const algo = g.rows.find((r) => r.id === 0);
  assert(Math.abs(algo.deposits - 119251357.804901) < 1e-6 && Math.abs(algo.depositsUsd - 119251357.804901 * 0.12) < 1 && Math.abs(algo.utilisation - (69448611125135 + 1461820550174) / 119251357804901) < 1e-9, `lending ALGO row: ${JSON.stringify(algo)}`);
  assert(g.rows[0].id === 0 && g.rows[1].unit === 'fX' && g.rows[1].depositsUsd == null && g.totals.unpriced === 1 && g.loans === 7, 'lending rows rank by value, name assets and leave unpriced pools unvalued');
  assert(g.history.length === 1 && g.history[0].borrowed > 0 && g.history[0].loans === 7, `lending snapshot: ${JSON.stringify(g.history)}`);
  {
    const day = (n) => new Date((nowSec - n * 86_400) * 1000).toISOString().slice(0, 10);
    const SG = { stables: { at: nowSec, now: { 31566704: 110e6, 312769: 40e6 }, days: { [day(31)]: { 31566704: 100e6 }, [day(8)]: { 31566704: 105e6, 312769: 40e6 }, [day(0)]: { 31566704: 110e6, 312769: 40e6 } } } };
    const sb = buildStables(SG, [{ id: 31566704, deposits: 11e6 }]);
    const usdc = sb.coins.find((c) => c.unit === 'USDC');
    assert(sb.total === 110e6 && Math.abs(usdc.change7d - (110 / 105 - 1)) < 1e-9 && Math.abs(usdc.change30d - 0.1) < 1e-9 && Math.abs(usdc.share - 0.1) < 1e-9 && sb.history.length === 3, `stablecoin supply: ${JSON.stringify(sb)}`);
    assert(buildStables({ stables: { at: null, now: {}, days: {} } }) === null, 'no stablecoin readings, no section');
    G.stables = SG.stables;
  }
  for (let i = 1; i <= 4; i++) G.history[new Date((nowSec - i * 86400) * 1000).toISOString().slice(0, 10)] = { deposits: 1e6, borrowed: 4e5 + i * 1e4, loans: 5, debt: 3e5, under105: 1, fall10: 1e4, fall20: 5e4 + i * 1e3 };
  globalThis.__lend = buildLending(G, { debt: 1000, top: [{ app: 971388489, escrow: 'E', owner: 'O', borrowed: 250, health: 1.4 }], apps: { 971389489: { loans: 7 } }, at: nowSec, ladder: [{ drop: 0.1, loans: 1, debt: 100 }, { drop: 0.2, loans: 2, debt: 300 }] }, { 2611138444: { u: 'fX', n: 'Folks X', d: 6 } });
}
{
  const coin = (id, name, symbol, price, cap, c24, c1y, rank) => ({ id, name, symbol, current_price: price, market_cap: cap, market_cap_rank: rank, price_change_percentage_24h_in_currency: c24, price_change_percentage_7d_in_currency: 1, price_change_percentage_30d_in_currency: c1y === 0 ? 0.01 : 5, price_change_percentage_1y_in_currency: c1y });
  const list = [coin('bitcoin', 'Bitcoin', 'btc', 90000, 1e12, 1, 10, 1), coin('tether', 'Tether', 'usdt', 1, 9e11, 0, 0, 2), coin('wrapped-bitcoin', 'Wrapped Bitcoin', 'wbtc', 90000, 8e11, 1, -40, 3), coin('ethereum', 'Ethereum', 'eth', 1400, 5e11, 0, -50, 4)];
  for (let i = 0; i < 40; i++) list.push(coin(`c${i}`, `Coin ${i}`, `c${i}`, 10 + i, 1e10 - i * 1e7, 0, -20 - i, 5 + i));
  list.push(coin('algorand', 'Algorand', 'algo', 0.094, 8e8, -11.6, -14.6, 55));
  list.push(coin('hashnote-usyc', 'Circle USYC', 'usyc', 1.12, 7.9e11, 0, 5, 2));
  list.push(coin('cosmos', 'Cosmos', 'atom', 2.5, 1e5, 0, -30, 90));
  const picked = pickCoins(list);
  assert(!picked.some((c) => c.id === 'hashnote-usyc') && picked.some((c) => c.id === 'cosmos') && picked.map((c) => c.id).join() === 'bitcoin,ethereum,algorand,cosmos' && !picked.some((c) => c.id === 'tether' || c.id === 'wrapped-bitcoin' || c.id.startsWith('c0')), `pickCoins: ${picked.map((c) => c.id).join()}`);
  assert(isCopy({ id: 'usd-coin', name: 'USDC', symbol: 'usdc', current_price: 1.0, price_change_percentage_30d_in_currency: 0.01, price_change_percentage_1y_in_currency: 0.1 }) && !isCopy({ id: 'cosmos', name: 'Cosmos', symbol: 'atom', current_price: 1.0, price_change_percentage_30d_in_currency: -23, price_change_percentage_1y_in_currency: -47 }), 'a coin that merely costs about $1 is not a stablecoin');
  {
    const d = (n) => new Date((nowSec - n * 86400) * 1000).toISOString().slice(0, 10);
    const at = (n) => Math.floor(nowSec / 86400) * 86400 - n * 86400;
    const L = { coins: [{ id: 'monero', symbol: 'xmr' }, { id: 'young', symbol: 'new' }], series: { monero: { days: { [d(360)]: 100 } }, young: { days: { [d(30)]: 1 } } }, cb: { bases: [] } };
    const asked = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      asked.push(url);
      const kucoin = url.includes('kucoin');
      const body = kucoin ? { data: [[String(at(360)), '101'], [String(at(730)), '50'], [String(at(1825)), '20']] } : [[at(360) * 1000, '900']]; // Binance's is another coin with the same symbol
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    };
    await refreshLongMore(L, nowSec, 0);
    const first = asked.length;
    await refreshLongMore(L, nowSec, 0);
    let refused = 0;
    globalThis.fetch = async () => { refused++; return { ok: false, status: 403, headers: { get: () => null }, json: async () => ({}), text: async () => 'no' }; };
    const R2 = { coins: [L.coins[0]], series: L.series, cb: { bases: [] } };
    await refreshLongMore(R2, nowSec, 0);
    const once = refused;
    await refreshLongMore(R2, nowSec + 900, 0);
    assert(once > 0 && refused === once, `an exchange that refuses is left alone for a day: ${once} then ${refused}`);
    globalThis.fetch = realFetch;
    assert(L.long.monero.days[d(730)] === 50 && L.long.monero.days[d(360)] === 101 && !L.long.young && asked.length === first && asked.some((u) => u.includes('XMR-USDT')), `older days from another exchange, only where the price agrees: ${JSON.stringify(L.long)}`);
  }
  const M = emptyMarkets();
  M.at = nowSec;
  M.coins = picked.map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, price: c.current_price, cap: c.market_cap, rank: c.market_cap_rank, change: { '24h': c.price_change_percentage_24h_in_currency / 100, '7d': 0.01, '30d': 0.05, '1y': c.price_change_percentage_1y_in_currency / 100 } }));
  const day = (n) => new Date((nowSec - n * 86400) * 1000).toISOString().slice(0, 10);
  M.series.algorand = { at: nowSec, days: { [day(90)]: 0.1, [day(180)]: 0.08 } };
  M.series.bitcoin = { at: nowSec, days: { [day(90)]: 100000, [day(180)]: 60000 } };
  const mk = buildMarkets(M, nowSec);
  assert(mk.standing['90d'] === null, 'a window with too few coins gives no place');
  const algo = mk.rows.find((r) => r.id === 'algorand');
  assert(Math.abs(algo.usd['90d'] - (0.094 / 0.1 - 1)) < 1e-9 && Math.abs(algo.usd['180d'] - (0.094 / 0.08 - 1)) < 1e-9 && algo.usd['1y'] === -0.146 && mk.rows[3].usd['90d'] == null, `market changes: ${JSON.stringify(algo.usd)}`);
  assert(mk.standing['1y'] === null && Math.abs(algo.btc['1y'] - ((1 - 0.146) / (1 + 0.1) - 1)) < 1e-9, `ALGO's place: ${JSON.stringify(mk.standing['1y'])}`);
  assert(buildMarkets({ at: nowSec, coins: [{ id: 'algorand', symbol: 'algo', name: 'Algorand', price: 3, cap: 1, rank: 1, change: {} }], series: {}, long: { algorand: { at: nowSec, days: { [day(730)]: 1.5 } } } }, nowSec).rows[0].usd['2y'] === 1 && changeFromDays({ [day(7)]: 2 }, 3, 7, nowSec) === 0.5 && changeFromDays({}, 3, 7, nowSec) === null, 'change from daily prices');
  // The headline quotes the one-year change next to the one-year place, not the longest window's.
  mk.standing['1y'] = { rank: 9, of: 42, beaten: 33 };
  algo.usd['5y'] = -0.935;
  globalThis.__mk = mk;
}
{
  // Nodely's daily quota: an even share of what is left, nothing once it is gone.
  const noon = Date.parse('2026-12-10T12:00:00Z') / 1000;
  const fresh = runAllowance({ day: '2026-12-10', bytes: 0 }, '2026-12-10', noon);
  assert(fresh > 30e6 && fresh < 400e6, `an even share: ${fresh}`);
  assert(runAllowance({ day: '2026-12-10', bytes: 4.19e9 }, '2026-12-10', noon) === 0 || runAllowance({ day: '2026-12-10', bytes: 4.19e9 }, '2026-12-10', noon) <= 10e6, 'almost used up');
  // Ahead of an even pace (extra runs from deploys): runs read little until the day catches up, and never nothing while quota is left.
  const six = Date.parse('2026-12-10T06:00:00Z') / 1000;
  assert(runAllowance({ day: '2026-12-10', bytes: 3e9 }, '2026-12-10', six) === 1.5e6, 'ahead of pace reads the minimum');
  const onPace = runAllowance({ day: '2026-12-10', bytes: 1.05e9 }, '2026-12-10', six);
  assert(onPace > 30e6, `on pace reads its share: ${onPace}`);
  assert(backfillCeiling({ day: '2026-12-10', bytes: 3.4e9 }, '2026-12-10', 2e6, 40e6) === 2e6 && backfillCeiling({ day: '2026-12-10', bytes: 1e9 }, '2026-12-10', 2e6, 40e6) === 40e6 && backfillCeiling({ day: '2026-12-10', bytes: 3.35e9 }, '2026-12-10', 1e6, 40e6) === 1e7, 'history filling stops at 80% of the day, live reads keep going');
  assert(runAllowance({ day: '2026-12-09', bytes: 9e9 }, '2026-12-10', noon) === fresh && runAllowance({ day: '2026-12-10', bytes: 5e9 }, '2026-12-10', noon) === 0, 'a new day starts over; a spent one gives nothing');
}
{
  // The status page: a step that failed after working a while ago is failing; one that worked this hour is retrying.
  const nowH = Math.floor(Date.now() / 1000);
  assert(stepStatus({ ok: nowH - 60 }, nowH) === 'Working' && stepStatus({ ok: nowH - 600, failed: nowH - 60, error: 'x' }, nowH) === 'Retrying' && stepStatus({ ok: nowH - 7200, failed: nowH - 60 }, nowH) === 'Failing' && stepStatus({ failed: nowH }, nowH) === 'Failing' && stepStatus(undefined, nowH) === 'Waiting' && stepStatus({ ok: nowH - 10, failed: nowH - 900 }, nowH) === 'Working', 'step statuses');
  globalThis.__health = { generatedAt: new Date().toISOString(), steps: { markets: { ok: nowH - 60 }, price: { ok: nowH - 20000 }, 'new blocks': { ok: nowH - 9000, failed: nowH - 30, error: 'HTTP 403 Daily free API quota exceeded.' } }, nodely: { usedBytes: 4.3e9, capBytes: 4.2e9, out: true, resetsAt: (Math.floor(nowH / 86400) + 1) * 86400, runBytes: 0 }, chain: { round: 100, tip: 160, lastTime: nowH - 7200 }, progress: { historyProgress: 0.4, historyDone: false, tokenDaysMissing: 12, appDaysMissing: 3, tokenArchiveDone: false, appArchiveDone: false, liquidationsDone: true, quantumRoundsToGo: 5000 } };
}
{
  // Technicals: indicators and ranges from candles.
  assert(rsi(Array.from({ length: 30 }, (_, i) => i + 1)) === 100 && Math.abs(rsi([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]) - 50) < 8 && rsi([1, 2]) === null, 'RSI');
  assert(sma([1, 2, 3, 4], 2) === 3.5 && sma([1], 2) === null && indicators(Array.from({ length: 250 }, (_, i) => i + 1)).sma[200] === 150.5, 'average of closes');
  const nowT = Math.floor(Date.now() / 1000);
  const todayN = Math.floor(nowT / 86400);
  const n = 800;
  const d = { t0: todayN - n + 1, l: [], h: [], c: [], v: [] };
  for (let i = 0; i < n; i++) { const p = 1 + i * 0.01; d.l.push(p * 0.95); d.h.push(p * 1.05); d.c.push(p); d.v.push(1000); }
  d.h[100] = 50; // an old peak
  const T = { v: 1, coins: { algorand: { at: nowT, src: { kind: 'binance', sym: 'ALGOUSDT' }, done: true, d, intra: { at: nowT, price: 8, w: { '1h': [8.1, 7.9], '24h': [8.5, 7.5], '7d': null }, h: indicators(Array.from({ length: 300 }, (_, i) => 7 + i * 0.001)) } } } };
  const clone = (price) => ({ at: nowT, src: { kind: 'binance', sym: 'X' }, done: true, d: { ...d, c: d.c.map((v) => v * price / 8), l: d.l.map((v) => v * price / 8), h: d.h.map((v) => v * price / 8) }, intra: { at: nowT, price, w: { '1h': [price, price * 0.99], '24h': [price * 1.02, price * 0.97], '7d': null }, h: null } });
  T.coins.bitcoin = clone(9);
  T.coins.ethereum = clone(7);
  const M2 = { coins: [{ id: 'algorand', symbol: 'algo', name: 'Algorand', price: 8, rank: 1 }, { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', price: 9, rank: 2 }, { id: 'ethereum', symbol: 'eth', name: 'Ethereum', price: 7, rank: 3 }] };
  const tk = buildTech(T, M2, nowT);
  const ta = tk?.rows[0];
  assert(tk.rows.length === 3 && tk.charts.algo.c.at(-1) === 8 && tk.charts.algo.sma200.at(-1) > 0 && tk.charts.algo.sma50[10] === null && Object.keys(tk.charts.peers).length === 2 && ta.price === 8 && ta.win['1h'][0] === 8.1 && ta.win['7d'] === null && ta.win['5y'] === null && ta.win.All[0] === 50 && ta.win['1y'][1] < 8 && ta.win['30d'][0] >= 8, `technicals windows: ${JSON.stringify(ta?.win)}`);
  assert(ta.ind.d.sma[200] > 0 && ta.ind.d.rsi > 0 && ta.ind.d.rsi < 100 && ta.ind.h.rsi != null && buildTech(emptyTech(), M2, nowT) === null, 'technicals indicators');
  const tad = ta.ind.d;
  assert(tad.macd && tad.macd.hist > -1 && tad.atr > 0 && tad.bb.up > tad.bb.mid && tad.bb.mid > tad.bb.lo && ta.vol.ratio === null && tk.versus.length === 4 && tk.versus[0].days === 7 && Math.abs(tk.versus[0].rel - ((1 + tk.versus[0].algo) / (1 + tk.versus[0].btc) - 1)) < 1e-4, 'technicals: MACD, ATR, Bollinger, ALGO against Bitcoin');
  assert(macd([1, 2, 3]) === null && atr([1], [2], [1.5]) === null && bollinger([1, 2]) === null && Math.abs(atr([9, 9, 9], [11, 11, 11], [10, 10, 10], 2) - 2) < 1e-9 && bollinger(Array(20).fill(5)).up === 5, 'technicals: short series give nothing, flat series give flat bands');
  const rt = readTf({ sma: { 50: 5, 200: 4 }, macd: { hist: 1 }, atr: 2, rsi: 75 }, 6);
  assert(rt.trend === 'Up' && rt.mom === 'Rising' && rt.stretch === 'Overbought' && readTf({ sma: { 50: 5, 200: 7 }, macd: { hist: 0.1 }, atr: 2, rsi: 20 }, 6).trend === 'Mixed' && readTf({ sma: { 50: 5, 200: 7 }, macd: { hist: 0.1 }, atr: 2, rsi: 20 }, 6).mom === 'Flat' && readTf({ sma: { 50: 5, 200: 7 }, macd: { hist: -1 }, atr: 2, rsi: 20 }, 4).trend === 'Down' && readActivity(2) === 'Busy' && readActivity(0.5) === 'Quiet' && readActivity(1) === 'Normal' && readActivity(null) === null && readTf(null, 1) === null && ta.read.d.trend && ta.read.d.mom, 'technicals: plain-word readings');
  const wkc = weekly([1, 2, 3, 4, 5, 6, 7, 8, null, 10], [0.5, 1, 2, 3, 4, 5, 6, 7, null, 9], [1.5, 2, 3, 4, 5, 6, 7, 8, null, 11]);
  assert(JSON.stringify(wkc.c) === '[3,10]' && JSON.stringify(wkc.l) === '[0.5,3]' && JSON.stringify(wkc.h) === '[3,11]' && ta.ind.w.macd && ta.ind.w.sma[50] > 0 && ta.ind.w.sma[200] == null && ta.read.w.trend === null && ta.read.w.mom, 'technicals: weekly candles end today');
  const U = { trend: 'Up', mom: 'Rising' };
  const Dn = { trend: 'Down', mom: 'Falling' };
  assert(lined({ h: U, d: U, w: U }) === 'Up' && lined({ h: Dn, d: Dn, w: null }) === 'Down' && lined({ h: U, d: Dn, w: U }) === 'Split' && lined({ h: U, d: { trend: 'Up', mom: 'Flat' } }) === 'Split' && lined({ d: U }) === null && lined(null) === null, 'technicals: lined up');
  {
    const lab = (a, kind) => ({ address: a, algo: 0, what: { kind: 'label', of: kind } });
    const rows = [{ ...lab('E1', 'exchange'), algo: 150 }, { ...lab('E2', 'exchange'), algo: 50 }, { ...lab('F1', 'foundation'), algo: 999 }];
    const B = { at: 1_700_000_000 + 86400 * 8, history: { '2023-11-14': { E1: 100, E2: 80, F1: 1 }, '2023-11-21': { E1: 120, E2: 10, F1: 1 } } };
    const fl = exchangeFlow(B, rows);
    assert(fl.length === 2 && fl[0].window === '24h' && fl[0].change === 70 && fl[1].window === '7d' && fl[1].change === 20 && exchangeFlow({ at: 1, history: {} }, rows) === null, 'technicals: exchange flow sums labeled exchanges only');
  }
  const dp = depthWithin([['0.99', '100'], ['0.985', '200'], ['0.97', '1000']], [['1.01', '100'], ['1.015', '50'], ['1.03', '1000']]);
  assert(dp['1'].bid === 99 && dp['1'].ask === 101 && dp['2'].bid === Math.round(99 + 0.985 * 200) && dp['2'].ask === Math.round(101 + 1.015 * 50) && depthWithin([['1', '1']], [['1.001', '1']])['1'] === null && depthWithin([], []) === null, 'technicals: order book depth');
  {
    const up = Array.from({ length: 260 }, (_, i) => 1 + i * 0.01);
    const past = pastReads(up.map((p) => p * 0.99), up.map((p) => p * 1.01), up);
    const held = heldFor({ trend: 'Up', mom: 'Falling', stretch: null }, past);
    assert(past.length === 60 && held.trend.n === 61 && held.trend.more && held.mom.n === 1 && !held.mom.more && held.stretch === null && heldFor(null, past) === null && heldFor({ trend: 'Up' }, []) === null, 'technicals: how long each word has held');
    const lv = trendLevels({ sma: { 50: 10, 200: 8 } }, 12);
    assert(Math.abs(lv[1] - (10 * 50 - 12) / 49) < 1e-4 && Math.abs(lv[0] - (8 * 200 - 12) / 199) < 1e-4 && trendLevels({ sma: { 50: 10 } }, 12) === null, 'technicals: where trend changes');
    assert(ta.held.d.trend.n >= 1 && ta.levels.d.length === 2, 'technicals: held and levels on the ALGO row');
  }
  const dT = { deriv: { at: nowT, rate: 0.0001, next: null, oiUsd: 2e6, oiAlgo: 1e7, hist: [[nowT - 86400, 1e6], [nowT - 60, 1.9e6]], liq: [[nowT - 100, 'l', 500, 500], [nowT - 90, 's', 200, 200], [nowT - 80, 'l', 50, 50]], liqFrom: nowT - 5 * 3600 - 10, ls: 1.5 } };
  const dr = derivRow(dT, nowT);
  assert(dr.liqLong === 550 && dr.liqShort === 200 && dr.liqHours === 5 && dr.ls === 1.5 && dr.oiChange === 1 && Math.abs(dr.yearly - 0.1095) < 1e-6 && derivRow(dT, nowT + 7 * 3600) === null && derivRow({}, nowT) === null && (await refreshDeriv(dT, nowT)) === 'fresh', 'technicals: futures readings');
  globalThis.__tk = tk;
}
{
  // Native Falcon-1024 accounts: the transaction carries a pqsig in place of a signature.
  const falcon = (sender, time) => ({ sender, 'round-time': time, 'tx-type': 'pay', signature: { pqsig: { scheme: 'f1' } } });
  const plain = { sender: 'P', 'round-time': nowSec, signature: { sig: 'x' } };
  const lsig = { sender: 'B', 'round-time': nowSec, signature: { logicsig: { logic: 'AA==' } } };
  assert(isFalcon(falcon('F', nowSec)) && !isFalcon(plain) && !isFalcon(lsig) && !isFalcon({ signature: {} }) && !isFalcon({}), 'a Falcon transaction is one with a pqsig');
  const Qq = emptyQuantum();
  Qq.fwd = 100;
  Qq.back = 30;
  assert(addTxns(Qq, [falcon('F1', nowSec), falcon('F1', nowSec - 60), falcon('F2', nowSec - 2 * 86_400), plain, lsig]) === 3, 'only Falcon transactions are counted');
  const qm = buildQuantum(Qq, today, nowSec, 40);
  assert(qm.windows['7d'].transactions === 3 && qm.windows['7d'].accounts === 2 && qm.accountsSeen === 2 && qm.accounts[0].address === 'F1' && qm.accounts[0].transactions === 2 && qm.complete === true && qm.series.length === 60 && qm.series.at(-1).transactions === 2, `quantum totals: ${JSON.stringify(qm.windows)} ${JSON.stringify(qm.accounts)}`);
  assert(qm.windows['1h'].transactions === 2 && qm.windows['24h'].transactions === 2 && qm.windows['1h'].accounts === 1 && qm.windows.all.transactions === 3 && qm.windows.all.accounts === 2 && qm.windowList[0].w === '1h' && qm.windowList.at(-1).w === 'all' && !qm.windows['5y'], `quantum windows: ${JSON.stringify(qm.windowList)}`);
  assert(buildQuantum(emptyQuantum(), today, nowSec) === null && buildQuantum(Qq, today, nowSec, 10).complete === false, 'no quantum numbers until the first run; incomplete until history is read');
  {
    const day = (n) => new Date((nowSec - n * 86_400) * 1000).toISOString().slice(0, 10);
    const net = buildQuantum(Qq, today, nowSec, 40, { [day(2)]: 1000, [day(1)]: 1000 });
    const f2 = net.adoption.find((d) => d.day === day(2));
    assert(f2 && f2.newAccounts === 1 && f2.accounts === 1 && Math.abs(f2.share - 0.001) < 1e-9 && net.adoption.at(-1).accounts === 2 && net.adoption.every((d, i, a) => i === 0 || d.accounts >= a[i - 1].accounts) && net.adoptionStats.oneTime === 0.5, `adoption: ${JSON.stringify(net.adoption.slice(-3))} ${JSON.stringify(net.adoptionStats)}`);
  }
  globalThis.__qm = qm;
}
const DEFI_SERIES = (start, step) => Array.from({ length: 400 }, (_, i) => ({ day: new Date(Date.UTC(2025, 10, 1) + i * 86400000).toISOString().slice(0, 10), value: Math.round(start + i * step) }));
const buildersFixture = buildBuilders({ at: nowSec, total: 640, updated30: 85, new30: 16, new365: 210, orgs: { algorand: { total: 120, repos: [{ name: 'algorand/js-algorand-sdk', url: 'https://github.com/algorand/js-algorand-sdk', stars: 296, pushed: utcDay(nowSec), description: 'SDK <b>' }, { name: 'algorand/old', url: 'https://github.com/algorand/old', stars: 900, pushed: '2020-01-01', description: null }] }, TxnLab: { total: 30, repos: [{ name: 'TxnLab/use-wallet', url: 'https://github.com/TxnLab/use-wallet', stars: 101, pushed: utcDay(nowSec), description: null }] } } });
assert(buildersFixture.top.length === 2 && buildersFixture.teams.length === 2 && buildersFixture.teams[0].updated30 === 1 && buildBuilders({ at: nowSec, updated30: 0 }) === null, 'builders counts only projects updated in the last 30 days');
const PQ_HTML = (chains) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { chains } } })}</script></html>`;
const pqChain = (slug, live, plan, rotation) => ({ slug, plan: { value: plan, stage: 'x' }, usableToday: { level: live }, keyRotation: { level: rotation, value: 'note' } });
assert(piecesLive().length === 4 && piecesLive()[0].name === 'Algorand' && piecesLive()[0].live === 3 && piecesLive().slice(1).every((x) => x.live === 0 && x.of === 5), 'the post-quantum pieces live are counted');
const compareFixture = buildCompare({ at: nowSec, quotesAt: nowSec, btc: { satPerVb: 2 }, eth: { gasWei: 50_000_000 }, quotes: { 'USD-EUR': [{ name: 'A', cost: 3 }, { name: 'B', cost: 9.5 }, { name: 'C', cost: 28 }], 'USD-INR': [{ name: 'A', cost: 2.5 }, { name: 'B', cost: 7 }, { name: 'C', cost: 12 }] } }, { rows: [{ id: 'algorand', price: 0.1 }, { id: 'bitcoin', price: 100000 }, { id: 'ethereum', price: 3000 }, { id: 'solana', price: 150 }] }, 2.8);
assert(compareFixture.chains.length === 4 && Math.abs(compareFixture.chains[0].feeUsd - 0.0003) < 1e-12 && Math.abs(compareFixture.chains[1].feeUsd - 0.282) < 1e-9 && compareFixture.postQuantum.chains.length === 4 && compareFixture.corridors[0].low === 3 && compareFixture.corridors[0].high === 28, 'the comparison prices each chain');
assert(totalCost({ receivedAmount: 450 }, 0.9) === 0 && Math.abs(totalCost({ receivedAmount: 440 }, 0.9) - 11.111111) < 1e-5 && buildCompare({ at: nowSec }, { rows: [] }, 2.8) === null, 'the comparison measures what is lost against the mid-market rate and needs a price');
const defiFixture = buildDefi({ at: nowSec, alpha: { usd: 170000 }, tiny: { usd: 4e6, top: [{ id: 3196439049, name: 'TinymanPool2.0 HAY-ALGO', usd: 123456 }] }, tardly: { algo: 700000 }, pact: { usd: 9e6, top: [{ id: 1073557313, name: 'ALGO/USDC PACT LP Token', usd: 48555 }] }, hay: { staked: 21e6, price: 0.01 }, myth: { algo: 600000 }, counting: 2, history: DEFI_SERIES(50e6, 1e5) }, { coins: [{ id: 'algorand', price: 0.1, cap: 1e9, rank: 90 }] }, { reti: 70e6, xalgo: 22e6, talgo: 3e6, folks: 21e6, usdc: 99e6 });
{
  assert(appAddress(1002541853) === 'XSKED5VKZZCSYNDWXZJI65JM2HP7HZFJWCOBIMOONKHTK5UVKENBNVDEYM' && defiFixture.protocols.length === 10 && defiFixture.protocolCount === 9 && defiFixture.tvl === 70e6 + 22e6 + 3e6 + 21e6 + 9e6 + 4e6 + 170000 + 210000 + 60000 && defiFixture.protocols.find((x) => x.name === 'Tardly').tvl === 70000 && defiFixture.protocols.find((x) => x.name === 'Haystack Staking').tvl === 210000, 'the DeFi total is the sum of rows each read from the protocol itself');
  const partial = buildDefi({ at: nowSec, pact: null, hay: null, myth: null, history: [] }, { coins: [] }, { reti: 5e6, xalgo: null, folks: null });
  assert(partial.protocols.length === 1 && partial.tvl === 5e6 && buildDefi({ at: nowSec }, null, {}) === null, 'a protocol that cannot be read is left out, and nothing is shown with nothing counted');
}
const yieldFixture = buildYield({ algoUsd: 0.1, hay: { staked: 1e6, price: 0.01 }, hayFees: { fees30: 10, d: 30 }, alphaStake: { rate: 0.07, usd: 50_000 }, lofty: { rows: [{ addr: '5604 Brownfield', poolId: 9000000002190001, apyUsd: 0.39, usdSide: 700, pool: 2400 }] }, ways: { rows: [{ key: 'xalgo', staked: 2e8, net: 0.043 }, { key: 'reti', staked: 7e8, net: 0.04 }, { key: 'talgo', staked: 1000, net: 0.044 }] }, lending: { asOf: nowSec, rows: [{ unit: 'USDC', id: 31566704, depositRate: 0.032, depositsUsd: 9e6 }, { unit: 'USDC', id: 31566704, depositRate: 0.04, depositsUsd: 20_000 }, { unit: 'DUST', id: 5, depositRate: 0.5, depositsUsd: 500 }, { unit: 'OLD', id: 6, depositRate: 0.1, depositsUsd: 9e6, depreciated: true }] }, pact: { farms: { 77: 0.0113 }, fees: [{ name: 'ALGO/USDC', addr: 'PACTADDR', pid: '77', usd: 100000, fees7: 234 }, { name: 'X/Y', usd: 50000, fees7: 0 }, { name: 'C/L', usd: 60000, fees7: 700, type: 'CLAMM' }] } });
assert(yieldFixture.stake.some((r) => r.name === 'HAY' && r.url === 'https://hay.app/stake') && yieldFixture.stake.some((r) => r.name === 'ALPHA') && yieldFixture.rows.some((r) => r.provider === 'Lofty' && r.cta === 'Earn on Lofty' && r.url === 'https://amm.lofty.ai/deposit/9000000002190001'), 'HAY and ALPHA staking and Lofty pools are in Earn');
  assert(yieldFixture.stake.filter((r) => r.name === 'ALGO').length === 1, 'earn rows exist: xALGO staking (not Réti, not the tiny tALGO), two USDC lending pools and a pool');
  assert(yieldFixture.lending.find((r) => r.usd === 9e6).provider === 'Folks Finance lending' && yieldFixture.lending.find((r) => r.usd === 20_000).provider === 'Folks Finance lending (isolated)' && yieldFixture.rows.find((r) => r.provider === 'Pact').url === 'https://hay.app/pools/pact/PACTADDR' && yieldFixture.rows.find((r) => r.provider.startsWith('Folks Finance liquid staking')).url === 'https://hay.app/asset/0' && yieldFixture.lending.every((r) => r.url === 'https://hay.app/asset/31566704'), 'the bigger of two Folks pools for an asset is main, the other isolated; each row links to its own Haystack page');
await (async () => {
  const props = [{ id: 'p1', addr: '1 Main St', city: 'Austin', state: 'TX', zip: '78701' }, { id: 'p2', addr: '2 Oak' }];
  const Z = { by: { p1: { zpid: 77, zest: 60000, rentZ: 450, chk: 2, url: 'https://www.zillow.com/homedetails/77_zpid/', at: 1 } } };
  const merged = buildLofty({ at: 5, props: [{ id: 'p1', invested: 1 }], pools: [] }, Z);
  assert(merged.rows[0].zest === 60000 && merged.rows[0].zrent === 450 && merged.rows[0].zurl.startsWith('https://www.zillow.com/'), 'Zillow estimates join the property rows');
  const unchecked = buildLofty({ at: 5, props: [{ id: 'p1', invested: 1 }], pools: [] }, { by: { p1: { zpid: 1, zest: 5, at: 1 } } });
  const multi = buildLofty({ at: 5, props: [{ id: 'p1', invested: 1 }], pools: [] }, { by: { p1: { zpid: 1, zest: 5, chk: 2, type: 'MULTI_FAMILY', at: 1 } } });
  const wrongHome = buildLofty({ at: 5, props: [{ id: 'p1', invested: 1 }], pools: [] }, { by: { p1: { bad: true, zpid: 1, at: 1 } } });
  assert(unchecked.rows[0].zest == null && wrongHome.rows[0].zest == null && multi.rows[0].zest == null && multi.rows[0].zmulti === true, 'unchecked, mismatched and multi-family records show no Zillow estimate');
  const sp = [{ id: 'a', slug: 'sa', addr: '1 Main St', city: 'X', state: 'TX', zip: '78701' }, { id: 'b', slug: 'sb', addr: '2 Main St', city: 'X', state: 'TX', zip: '78701' }, { id: 'c', slug: 'sc', addr: '3 Main St', city: 'X', state: 'TX', zip: '78701' }];
  const Z3 = { by: { a: { zpid: 11, zest: 5, at: 1 }, b: { zpid: 12, zest: 5, chk: 2, at: 1 }, c: { zpid: 13, zest: 5, chk: 2, at: 1 } } };
  refreshZillo(Z3, 5000, sp, { sa: 11, sb: 12, sc: 13 }, { sa: { zpid: 11, as: 'ok' }, sb: { zpid: 12, as: 'hide' }, sc: { zpid: 13, as: 'multi' } });
  assert(Z3.by.a.chk === 2 && !Z3.by.b && Z3.by.c.type === 'MULTI_FAMILY', 'IDs checked by hand: confirmed ones are accepted, hidden ones dropped, multi-family ones marked');
  const Z4 = { by: {} };
  refreshZillo(Z4, 9e9, sp, { sa: 11, sb: 12 }, { sa: { zpid: 11, as: 'ok' }, sb: { zpid: 12, as: 'hide' } }, { readOn: '2026-12-14', rows: { sa: { zpid: 11, zest: 7, rent: 3 }, sb: { zpid: 12, zest: 9, rent: 4 } } });
  assert(Z4.by.a?.zest === 7 && Z4.by.a.chk === 2 && !Z4.by.b, 'figures read by hand are used for checked properties and never for hidden ones');
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('Zillow code must not make requests'); };
  refreshZillo({ by: {} }, 5000, sp, { sa: 11 }, { sa: { zpid: 11, as: 'ok' } }, { readOn: '2026-12-14', rows: { sa: { zpid: 11, zest: 7, rent: 3 } } });
  globalThis.fetch = realFetch;
  assert(requests === 0, 'applying Zillow figures makes no requests');
  const Z2 = structuredClone(Z);
  refreshZillo(Z2, 3000, props, { [props[0].slug]: null });
  assert(!Z2.by.p1, 'a property marked null in the ID list loses its Zillow figures');
})();
const loftyFixture = await (async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push([String(url), init?.headers?.Authorization]);
    const u = String(url);
    const json = u.includes('/amm/pools') ? { pools: [{ poolId: 9000000000000001, propertyId: 'p1', active: true, liquidity: { baseUSD: 300e6, quoteUSD: 200e6 }, apy30d: { quote: 0.39 }, apy7d: { quote: 0.1 }}] } : { result: { properties: [{ id: 'p1', beds: 3, baths: 2.5, sqft: 1218, year_built: 2005, slug: '1-Main-St_Austin-TX-78701', address_line1: '1 <b>Main</b> St', city: 'Austin', state: 'TX', property_type: 'single family', tokens: 1000, num_sold: 900, total_investment: 50000, monthly_rent: 400, projected_rental_yield: 9.6, assetId: 5 }, { id: 'p2', address_line1: '2 Oak', tokens: 10, total_investment: 20000, monthly_rent: 100, projected_rental_yield: 6 }], meta: { next: null } } };
    return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json), headers: { get: () => null } };
  };
  const L = { at: null, props: [], pools: [] };
  assert(await refreshLofty(L, 1000, undefined) === 'no key' && L.props.length === 0, 'without the key Lofty is left alone');
  await refreshLofty(L, 1000, 'k');
  globalThis.fetch = realFetch;
  assert(seen.length === 2 && seen.every(([u, a]) => u.startsWith('https://api.lofty.ai/public/v1/') && a === 'Bearer k') && !seen.some(([u]) => /account|wallet/.test(u)), "only Lofty's public property and pool listings are read, never an account");
  const b = buildLofty(L);
  assert(b.properties === 2 && b.invested === 70000 && b.monthlyRent === 500 && b.poolUsd === 500 && b.rows[0].pool === 500 && b.rows[1].pool === null, 'Lofty totals and the pool joined to its property');
  assert(Math.abs(b.rows[0].gross - 9.6) < 0.01 && b.rows[1].gross === null || Math.abs(b.rows[1].gross - 6) < 0.01, 'gross rent yield is a year of rent over the total investment');
  const y = buildLofty(L, null, { readOn: '2026-12-19', rows: { [L.props[0].slug]: { avg: 8.06, cur: 0 }, [L.props[1].slug]: { avg: 3.54, cur: 154.41 } } });
  assert(y.rows[0].avgYield === 8.06 && y.rows[0].curYield === 0 && y.rows[1].curYield === 154.41 && y.rows[1].avgYield === 3.54 && y.yieldReadOn === '2026-12-19' && y.medianAvgYield > 0, "Lofty's average and current yield are applied by slug, exactly as Lofty shows them");
  const u = loftyUnlisted({ readOn: '2026-12-31', rows: [{ name: '2 oak', asset: 9 }, { name: '3 Elm', asset: 5 }, { name: '4 Ash', asset: 8 }] }, b.rows.map((r) => ({ ...r, addr: r.id === 'p2' ? '2 Oak' : r.addr })));
  assert(u.rows.length === 1 && u.rows[0].name === '4 Ash' && loftyUnlisted(null, b.rows) === null, 'on-chain Lofty tokens already in the feed are left out of the unlisted table');
  assert(buildLofty(L).rows[0].avgYield === null && loftyYields(undefined).curYield === null, 'without readings the yield columns stay empty');
  const tv = tokenValue({ tokens: 1000, invested: 100000, loan: 60000, ask: 20, askTok: 50 }, 80000, { pay: 500, notPaying: false });
  assert(tv.price === 20 && Math.abs(tv.sharePct - 0.1) < 1e-9 && tv.valLofty === 100 && tv.valZillow === 80 && tv.backLofty === 5 && tv.backZillow === 4 && Math.abs(tv.yieldAtPrice - 30) < 1e-9 && tv.payMo === 500 && tv.notPaying === false, 'token value: home value per token against the price, and yield at the price from what Lofty pays now');
  const tn = tokenValue({ tokens: 1000, invested: 100000, ask: 0 }, null);
  assert(tn.yieldAtPrice === null && tokenValue({ tokens: 1000, ask: 20 }, null, { pay: 0, notPaying: true }).yieldAtPrice === 0 && tn.price === null && tn.backLofty === null && tn.backZillow === null && tn.yieldAtPrice === null, 'no price gives no value figure');
  return b;
})();
assert(groupMarkets([{ id: 1, end: 9, title: 'Who wins? : A', usd: 5 }, { id: 2, end: 7, title: 'Who wins? : B', usd: 3.5 }, { id: 3, end: 8, title: 'Binary?', usd: 0.2 }]).length === 1 && groupMarkets([{ id: 1, end: 9, title: 'Who wins? : A', usd: 5 }, { id: 2, end: 7, title: 'Who wins? : B', usd: 3.5 }])[0].usd === 8.5, 'multi-choice markets are listed once, with their money added up and tiny markets left out');
assert(compactMarket({ title: 'Which?', slug: 'which', endTs: 4_000_000_000_000, options: [{ label: 'A', volume: 4614.24 }, { label: 'B', volume: 1671.77 }] }, 1000).vol === 6286, 'alpha: a market with no total of its own sums its options');
const alphaApi = { at: 5, markets: [compactMarket({ title: 'Will it rain?', slug: 'will-it-rain', endTs: 4_000_000_000_000, volume: 900.4, options: [{ label: 'Yes', percentage: 62, yesProb: 620000, totalRewards: 25_000_000, alphaLpRewards: { dailyMicro: 3_000_000_000 } }, { label: 'No', yesProb: 380000, totalRewards: 5_000_000 }] }, 1000)] };
assert(alphaApi.markets[0].slug === 'will-it-rain' && alphaApi.markets[0].usdcDay === 30 && alphaApi.markets[0].alphaDay === 3000 && alphaApi.markets[0].options[0].p === 0.62 && alphaApi.markets[0].end === 4_000_000_000 && alphaKey("Will it rain?") === alphaKey('will  it RAIN'), 'Alpha markets are compacted: slug, odds as fractions, reward pools in dollars and ALPHA');
assert(compactMarket({ title: 'Old', slug: 'old', endTs: 5 }, 1000) === null && compactMarket({ title: 'No slug', endTs: 4e9 }, 1000) === null, 'ended markets and markets without a link are dropped');
assert((await refreshAlpha({}, 1000, '')) === 'no key', 'no Alpha key, nothing read');
// The Folks loan scan carries on across runs and takes the app read longest ago first.
{
  const rf = globalThis.fetch; const seen = []; const saved = budget.maxBytes;
  const reply = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body, headers: { get: () => null } });
  globalThis.fetch = async (u) => {
    u = String(u); seen.push(u);
    if (/\/v2\/applications\//.test(u)) return reply({ application: { params: { 'global-state': [] } } });
    if (u.includes('next=')) return reply({ accounts: [] });
    budget.maxBytes = 0; // the allowance is gone after this page
    return reply({ accounts: Array.from({ length: 1000 }, (_, i) => ({ address: `A${i}`, 'apps-local-state': [] })), 'next-token': 'page2' });
  };
  const P = emptyPositions(); const first = Object.keys(LOAN_APPS)[0]; const second = Object.keys(LOAN_APPS)[1];
  await refreshPositions(P, 1_000_000, 0);
  assert(P.run?.app === Number(first) && P.run.next === 'page2' && !P.byApp[first], 'a scan that runs out of allowance keeps where it got to');
  budget.maxBytes = saved; seen.length = 0;
  await refreshPositions(P, 1_000_900, 0);
  assert(seen.some((x) => x.includes(`application-id=${first}`) && x.includes('next=page2')), 'the next run carries on from the saved page');
  assert(P.byApp[first]?.at === 1_000_900 && P.run?.app === Number(second), 'a finished app is kept, and the scan moves on to the one read longest ago');
  budget.maxBytes = saved; seen.length = 0;
  await refreshPositions(P, 1_001_000, 0);
  assert(!seen.some((x) => x.includes(`application-id=${first}`) && !x.includes('/v2/applications/')), 'an app read moments ago is left alone');
  globalThis.fetch = rf; budget.maxBytes = saved;
  const Q = emptyPositions(); const row = (b) => ({ at: 50, A: { loans: 1, borrowers: 1, unpriced: 0, borrowed: b, collateral: 2 * b, below1: 0, below105: 0, below11: 0 }, ladder: [0.05, 0.1, 0.2, 0.3, 0.5].map((drop) => ({ drop, loans: 1, debt: b })), top: [{ borrowed: b, health: 1.5 }], rows: [], owners: { W: [[1, [], []]] } });
  Q.byApp = { 1: row(10) }; assert(!aggregatePositions(Q) && Q.debt === 0, 'totals wait until every loan app has been read');
  Q.byApp = Object.fromEntries(Object.keys(LOAN_APPS).map((a, i) => [a, row(10 + i)]));
  assert(aggregatePositions(Q) && Q.debt === 75 && Q.ladder[0].loans === 6 && Q.top[0].borrowed === 15 && Q.owners.W.length === 6 && !Object.keys(Q).includes('owners') && Q.at === 50, 'totals add up every app, and owners are not saved twice');
}
{
  const { isPoolToken } = await import('./render.mjs');
  assert(isPoolToken({ name: 'Alpha Market 3563689417 No', unit: 'ALPHA-N' }) && isPoolToken({ name: 'Alpha Market 1 Yes', unit: 'ALPHA-Y' }) && !isPoolToken({ name: 'Alpha Arcade', unit: 'ALPHA' }) && isPoolToken({ name: 'TinymanPool2.0 ALGO/USDC', unit: 'TMPOOL2' }), 'Alpha Arcade market shares are left off the Tokens table, Alpha itself is not');
}
// Haystack's token badges: a tier, a trading warning that expires, ten tokens a request, a token read once a day.
{
  const rf = globalThis.fetch; const urls = []; const keys = [];
  globalThis.fetch = async (u, init) => { urls.push(String(u)); keys.push(init?.headers?.['X-API-Key']); const ids = [...String(u).matchAll(/asset=(\d+)/g)].map((m) => m[1]); const body = { assets: ids.filter((id) => id !== '3').map((id) => ({ id: Number(id), verified: id === '1' ? 'verified' : id === '2' ? 'suspicious' : undefined, marketSignals: id === '4' ? { level: 'warning', expiresAt: 5000 } : undefined })) }; return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body, headers: { get: () => null } }; };
  const H = emptyHayAssets();
  assert(await refreshHayAssets(H, ['1', '2'], 1000, undefined) === 'no key' && !urls.length, 'badges need a key');
  const many = Array.from({ length: 25 }, (_, i) => String(i + 1));
  await refreshHayAssets(H, many, 1000, 'k');
  assert(urls.length === 3 && urls[0].includes('limit=10') && keys[0] === 'k', 'ten tokens a request, key in the header');
  assert(H.by['1'].v === 'verified' && H.by['2'].v === 'suspicious' && H.by['3'].v === null && H.by['5'].v === null, 'tiers kept, tokens without one kept as none');
  const before = urls.length; await refreshHayAssets(H, many, 1500, 'k');
  assert(urls.length === before, 'a token read today is not read again');
  assert(buildHayAssets(H, 2000).by['4']?.s === 'warning' && !buildHayAssets(H, 6000).by['4'] && buildHayAssets(H, 6000).by['1'].v === 'verified' && !buildHayAssets(H, 2000).by['3'], 'a warning shows until it expires, and tokens with nothing are left out');
  assert(compactHayAsset({ verified: 'bogus' }).v === null, 'only the three tiers count');
  globalThis.fetch = rf;
}
// Pool holders: the pool's own account and dust are left out, the burn address is flagged, shares are of what was issued.
{
  const rf = globalThis.fetch; const urls = [];
  const BURNA = 'BNFIREKGRXEHCFOEQLTX3PU5SUCMRKDU7WHNBGZA4SXPW42OAHZBP7BPHY';
  globalThis.fetch = async (u) => {
    urls.push(String(u));
    if (/\/v2\/accounts\/POOLA/.test(String(u))) return new Response(JSON.stringify({ 'created-assets': [{ index: 77, params: { total: 1000000 } }], assets: [{ 'asset-id': 77, amount: 400000 }] }));
    return new Response(JSON.stringify({ balances: [{ address: 'POOLA', amount: 400000 }, { address: 'WHALE', amount: 300000 }, { address: BURNA, amount: 200000 }, { address: 'FISH', amount: 5000 }, { address: 'MID', amount: 95000 }] }));
  };
  const Hs = emptyHolders();
  const msg = await refreshHolders(Hs, [['POOLA', 1, 2, 50_000], ['SMALL', 1, 2, 400]], 1000, 5, 0);
  const rows = Hs.by.POOLA.rows;
  assert(/1 pools read/.test(msg) && rows.length === 3 && rows[0][0] === 'WHALE' && Math.abs(rows[0][1] - 0.5) < 1e-9 && rows.some((r) => r[0] === BURNA && r[2] === 1) && !rows.some((r) => r[0] === 'POOLA' || r[0] === 'FISH'), 'pool holders: shares of what was issued, the pool itself and under-1% accounts left out, the burn flagged');
  globalThis.fetch = async (u) => {
    if (/\/v2\/accounts\/TINYA/.test(String(u))) return new Response(JSON.stringify({ 'created-assets': [], assets: [{ 'asset-id': 5, amount: 1 }, { 'asset-id': 88, amount: '18446744073709000000' }] }));
    if (/\/v2\/assets\/88$/.test(String(u))) return new Response(JSON.stringify({ params: { total: '18446744073709551615' } }));
    return new Response(JSON.stringify({ balances: [{ address: 'TINYA', amount: '18446744073709000000' }, { address: 'LP1', amount: '300000' }] }));
  };
  await refreshHolders(Hs, [['TINYA', 1, 2, 50_000]], 1000, 5, 0);
  assert(Hs.by.TINYA.lp === 88 && Hs.by.TINYA.rows.length === 1 && Hs.by.TINYA.rows[0][0] === 'LP1', 'a Tinyman pool is found by the liquidity token it holds nearly all of');
  globalThis.fetch = async (u) => { urls.push(String(u)); return new Response('{}'); };
  const before = urls.length; await refreshHolders(Hs, [['POOLA', 1, 2, 50_000]], 1500, 5, 0);
  assert(urls.length === before && buildHolders(Hs).by.POOLA.holders[0].address === 'WHALE', 'a pool read today is not read again');
  assert(Object.keys(buildHolders(Hs).lps).length >= 1 && Object.values(buildHolders(Hs).lps).includes('POOLA'), 'every pool read is mapped from its liquidity token');
  globalThis.fetch = rf;
}
// Haystack's token links: one token a request, plain https links on the right hosts, a week before a token is read again.
{
  const rf = globalThis.fetch; const urls = [];
  globalThis.fetch = async (u) => { urls.push(String(u)); const id = String(u).match(/asset=(\d+)/)[1]; if (id === '9') return new Response('{}', { status: 404 }); return new Response(JSON.stringify({ Url: `https://site${id}.example/`, twitterUrl: id === '2' ? 'javascript:alert(1)' : 'https://x.com/tok' + id, telegramUrl: 'https://evil.example/t', discordUrl: 'https://discord.gg/abc' }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const H = emptyHayLinks();
  { const Hb = emptyHayLinks(); let n = 0; const noon = Date.UTC(2026, 11, 17, 12) / 1000; const b = hayBudget(Hb, () => n, noon);
    assert(b.perRun === Math.floor(700 / 48) && b.room() === b.perRun, 'Haystack: the daily allowance is spread over the runs left in the day');
    n = 5; assert(b.room() === b.perRun - 5, 'Haystack: requests this run use up its share'); b.close(); assert(Hb.use.n === 5, 'Haystack: the day count keeps this run');
    const b2 = hayBudget(Hb, () => n, noon + 900); assert(b2.perRun < 700 / 47, 'Haystack: the next run plans from what is left'); n = 700; b2.close();
    const b3 = hayBudget(Hb, () => n, noon + 1800); assert(b3.perRun === 0 && b3.room() === 0, 'Haystack: an used-up allowance leaves no room');
    assert(hayBudget(Hb, () => 0, noon + 86400).perRun > 0, 'Haystack: a new day starts a fresh count'); }
  assert(await refreshHayLinks(H, ['1'], 1000, undefined) === 'no key' && !urls.length, 'links need a key');
  const msg = await refreshHayLinks(H, ['1', '2', '9', '4', '5'], 1000, 'k', 3, 0);
  assert(urls.length === 3 && /asset=\d+$/.test(urls[0]) && /3 tokens read, 2 waiting/.test(msg), 'one token a request, a few a run');
  assert(H.by['1'].w === 'https://site1.example/' && H.by['1'].x === 'https://x.com/tok1' && H.by['1'].d === 'https://discord.gg/abc' && !H.by['1'].t && !H.by['2'].x && Object.keys(H.by['9']).join() === 'at', 'links kept only on plain https and the right host; a 404 is remembered as none');
  const before = urls.length; await refreshHayLinks(H, ['1', '2', '9'], 2000, 'k', 3, 0);
  assert(urls.length === before, 'a token read this week is not read again');
  assert(cleanLink('w', 'http://a.example/') === null && cleanLink('w', 'https://user:pw@a.example/') === null && cleanLink('w', 'https://1.2.3.4/') === null && cleanLink('x', '@tok') === 'https://x.com/tok', 'no http, logins or bare addresses; a bare X handle becomes a link');
  const B = buildHayLinks(H, { by: { 1: { v: 'suspicious', s: null } } });
  assert(!B.by['1'] && B.by['2'].w && !B.by['9'], 'none for a suspicious token or one without links');
  globalThis.fetch = rf;
}
// Haystack's price markets: a key is needed, a market is read once and kept half an hour, finished ones are dropped.
{
  const rf = globalThis.fetch; const urls = []; const keys = [];
  const item = (id, end, over = {}) => ({ marketId: String(id), status: 'active', outcome: 'unresolved', startTime: end - 3600, endTime: end, startPrice: '250000', oraclePrice: '260000', yesPool: '3000000', noPool: '1000000', totalVolume: '4000000', predictionCount: '12', feedName: 'ALGO', feedCategory: 'asa', currency: 'USD', decimals: '6', ...over });
  globalThis.fetch = async (u, init) => { urls.push(String(u)); keys.push(init?.headers?.['X-API-Key'] ?? init?.headers?.['x-api-key']); const body = { markets: [item(1, 2000), item(2, 500), item(3, 3000, { status: 'resolved' })], cachedAt: 1 }; return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body, headers: { get: () => null } }; };
  const H = emptyHayMarkets();
  assert(await refreshHayMarkets(H, 1000, undefined) === 'no key' && !urls.length, 'without a key Haystack markets are left alone');
  await refreshHayMarkets(H, 1000, 'k');
  assert(urls.length === 1 && urls[0] === 'https://api.hay.app/markets/list?status=active' && keys[0] === 'k', 'one read of the public market list, key in the header');
  assert(H.markets.length === 1 && H.markets[0].id === '1' && H.markets[0].startPrice === 0.25 && H.markets[0].yesShare === 0.75, 'open markets kept, prices scaled by decimals, the pool split worked out');
  assert(await refreshHayMarkets(H, 1500, 'k') === 'fresh' && urls.length === 1, 'a list read within half an hour is not read again');
  globalThis.fetch = rf;
  assert(buildHayMarkets(H, 1500).rows[0].usd === 4 && buildHayMarkets(H, 1500).usd === 4, 'Haystack pools are USDC in six decimals');
  assert(buildHayMarkets(H, 3000) === null && buildHayMarkets(H, 1500).count === 1 && compactHayMarket({ marketId: '9', endTime: String(2_000_000_000_000) }, 5)?.end === 2_000_000_000, 'finished markets drop out; millisecond times are read');
  const pg = buildPredictions({ alpha: { at: 5, open: [] } }, 1000, null);
  globalThis.__hay = buildHayMarkets(H, 1500);
  assert(pg === null, 'no Alpha markets means no Alpha rows');
  const pp = buildPredictions({ alpha: { at: 5, open: [{ title: 'PARLAY POOL', id: 9, end: 4_000_000_000, usd: 8000, options: 5401 }, { title: 'Huge', id: 8, end: 4_000_000_000, usd: 5, options: 2000 }, { title: 'Real one', id: 7, end: 4_000_000_000, usd: 50, options: 2 }] } }, 1000, null);
  assert(buildPredictions({ alpha: { at: 5, open: [{ title: 'Many', id: 1, end: 4_000_000_000, usd: 5, options: 3 }] } }, 1000, { markets: [{ title: 'Many', options: [{}, {}, {}, {}] }] }).rows[0].options === 4, 'the option count matches the options listed');
  const half = buildPredictions({ alpha: { at: 5, open: [{ title: 'Half', id: 1, end: 4_000_000_000, usd: 5, options: 3 }] } }, 1000, { markets: [{ title: 'Half', options: [{ p: 0.5, yb: null, nb: 959_040 }, { p: 0.5, yb: 480_000, nb: 480_000 }, { p: 0.5, yb: null, nb: null }, { p: 0.5, yb: 768_000, nb: null }, { p: 0.5, yb: 124_800, nb: 825_600 }] }] }).rows[0].choices.map((o) => o.p);
  assert(half.join() === '0,0.5,0.5,0,0', 'a 50% that the bids rule out is not shown');
  const off = buildPredictions({ alpha: { at: 5, open: [{ title: 'Off', id: 1, end: 4_000_000_000, usd: 5, options: 3 }] } }, 1000, { markets: [{ title: 'Off', options: [{ p: 0.5, yb: 105_600, nb: 86_400, mid: 176_750 }, { p: 0.50245, yb: null, nb: 959_040, mid: 5_504 }, { p: 0.5, yb: 469_440, nb: 488_640, mid: 295_000 }, { p: 0.5, yb: null, nb: null, mid: 500_282 }] }] }).rows[0].choices.map((o) => o.p);
  assert(off.join() === '0,0,0.5,0.5', 'a filler 50% far from the order book is not shown');
  assert(pp.rows.length === 1 && pp.rows[0].id === 7 && pp.usd === 50, 'the parlay pool and markets with thousands of options are left out');
}
const predictionsFixture = buildPredictions({ alpha: { at: 5, open: [{ title: 'Will it rain?', id: 1, end: 4_000_000_000, usd: 1234.5, options: 1 }, { title: 'Unlisted', id: 2, end: 4_000_000_000, usd: 10, options: 1 }] } }, 1000, alphaApi);
assert(predictionsFixture.count === 2 && predictionsFixture.rows[0].slug === 'will-it-rain' && !predictionsFixture.rows[1].slug, 'predictions counts open markets');
// Governance: ballots come from the cast_vote log, tallies add up pool by pool, and a finished vote is read once.
let govFixture;
{
  const now = Math.floor(Date.now() / 1000);
  const u = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
  const id = (c) => `bafkrei${c.repeat(52)}`;
  const box = (...nums) => (flags) => Buffer.concat([...nums.map(u), Buffer.from(flags)]).toString('base64');
  const farmBox = (idx, start, end, count) => box(idx, start - 100, start, end, 300e6, count)([0]);
  const propBox = Buffer.concat([...[0, now - 9000, now - 8000, now - 4000, 100e6, 1, 2e6, 0, 5e6, 0].map(u), Buffer.from([128, 0, 0, 128]), Buffer.alloc(98)]).toString('base64');
  const key = Buffer.alloc(32, 7);
  const voter = encodeAddress(key);
  const ev = (name, ...parts) => Buffer.concat([Buffer.from(EVENT[name], 'hex'), ...parts]).toString('base64');
  const farmTx = (pid, time, lp) => ({ 'round-time': time, 'application-transaction': { 'application-id': FARM_APP }, logs: [ev('farmPool', u(lp), u(3e6), u(75)), ev('farmPool', u(9002), u(1e6), u(25)), ev('farmPool', u(18446744071570905000n), u(0), u(0)), ev('farmCast', key, Buffer.from(pid), u(4e6))] });
  const boxes = { [id('a')]: farmBox(0, now - 30000, now - 20000, 1), [id('b')]: farmBox(1, now - 10000, now + 10000, 1), [id('c')]: propBox };
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const at = new URL(url);
    seen.push(url);
    let body = {};
    if (/\/boxes$/.test(at.pathname)) body = { boxes: (at.pathname.includes(String(FARM_APP)) ? ['a', 'b'] : ['c']).map((c) => ({ name: Buffer.from(`p${id(c)}`).toString('base64') })) };
    else if (/\/box$/.test(at.pathname)) body = { value: boxes[Buffer.from(at.searchParams.get('name').slice(4), 'base64').toString().slice(1)] };
    else if (at.pathname.includes('/assets/')) body = { index: 1, params: { name: at.pathname.endsWith('9001') ? 'TinymanPool2.0 TOK-ALGO' : 'TinymanPool2.0 TWO-ALGO', creator: 'THEAPP', reserve: at.pathname.endsWith('9001') ? A : 'ZZZ' } }; // the shape the node answers with
    else if (at.searchParams.get('application-id') === String(FARM_APP)) body = { transactions: [farmTx(id('a'), now - 25000, 9002), farmTx(id('b'), now - 5000, 9001)] };
    else body = { transactions: [{ 'round-time': now - 5000, 'application-transaction': { 'application-id': PROPOSAL_APP }, logs: [ev('propCast', key, Buffer.from(id('c')), u(1), u(5e6))] }] };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const G = emptyGovernance();
  await refreshGovernance(G, now, 0);
  const first = seen.length;
  await refreshGovernance(G, now + 60, 0);
  globalThis.fetch = realFetch;
  assert(G.farm[id('a')].done && G.proposals[id('c')].done && !G.farm[id('b')].done && seen.length - first === 2, `finished votes are read once: ${seen.length - first} reads on the second run`);
  const at = (y, m, d) => Date.UTC(y, m, d) / 1000;
  const cycles = [0, 1, 2, 3, 4, 5].map((i) => ({ idx: i, start: at(2026, i, 19), end: at(2026, i, 26) }));
  const next = farmSchedule(cycles, at(2026, 5, 22));
  assert(next.map((r) => `${r.cycle} ${r.state}`).join() === '6 Open,7 Expected' && next[1].start === at(2026, 6, 20) && farmSchedule(cycles, at(2026, 8, 1)).length === 0, `farm vote schedule: ${JSON.stringify(next)}`);
  assert(next[0].rewardsFrom === at(2026, 6, 1) && next[0].rewardsTo === at(2026, 7, 1) && next[1].rewardsFrom === at(2026, 7, 1), 'a farm vote sets the rewards for the following month');
  assert(farmSchedule([...cycles, { idx: 6, start: at(2026, 6, 20), end: at(2026, 6, 27) }], at(2026, 6, 18)).map((r) => r.state).join() === 'Scheduled', 'a cycle created on chain is scheduled, not expected');
  govFixture = buildGovernance(G, now, { pools: { [A]: ['Pact', 100, 0, 5000] }, titles: { [id('c')]: 'A <title>' } });
  const [open, old] = govFixture.farm;
  const stale = buildGovernance({ ...G, proposals: { [id('z')]: { votes: {}, idx: 0, start: 0 }, [id('c')]: { ...G.proposals[id('c')], idx: 1 }, [id('y')]: { votes: {}, idx: 2, start: 0 } } }, now).proposals;
  assert(stale.map((x) => x.state).join() === 'Awaiting approval,Passed,Never voted', `an unapproved proposal passed over is not shown as waiting: ${stale.map((x) => x.state)}`);
  assert(!seen.some((x) => x.includes('/assets/1844')) && G.lps[9001] && G.lps[9002], 'a junk pool id on a ballot is not looked up and does not stop the other names');
  assert(open.rows[0].voters === 1 && open.rows[0].top === 1 && open.rows[0].who[0][0] === voter && !('who' in old.rows[0]), 'voters are counted per pool and listed for the latest cycle');
  assert(open.cycle === 2 && open.open && !old.open && open.rows[0].name === 'TOK / ALGO' && open.rows[0].share === 0.75 && open.rows[0].usd === 5000 && open.total === 4, `farm cycle tallies: ${JSON.stringify(open)}`);
  assert(govFixture.proposals[0].state === 'Passed' && govFixture.proposals[0].for === 5 && govFixture.voters[voter].proposals[0][3] === 'For' && govFixture.voters[voter].farm.length === 2, 'proposal result and one account\'s ballots');
}

let tfFixture;
{
  const now = Math.floor(Date.now() / 1000);
  const port = { 0: [1, 9e9, 6, 'ALGO'], 31566704: [10, 9e9, 6, 'USDC'], 500: [2, 200_000, 6, 'BIG'], 600: [2, 50, 6, 'THIN'], 700: [1, 1e6, 0, 'TMPOOL2'] };
  assert(flowTokens(port).map(([x]) => x).join() === '500' && !flowTokens(port, { 500: { n: 'Folks V2 Algo' } }).length, 'only tokens with real money in their pools count, and no deposit receipts');
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(url);
    const move = (amount) => ({ 'confirmed-round': 990, 'round-time': now - 100, sender: 'S'.repeat(58), 'asset-transfer-transaction': { 'asset-id': 500, amount, receiver: 'R'.repeat(58) } });
    const body = { transactions: [{ sender: 'APP', 'confirmed-round': 990, 'round-time': now - 100, 'inner-txns': [move(60_000e6)] }, move(30_000e6), move(20_000e6), move(5e13)] };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const Tf = emptyTokenFlows();
  await refreshTokenFlows(Tf, port, 1000, 100, now, 0);
  const first = asked.length;
  await refreshTokenFlows(Tf, port, 1000, 100, now + 60, 0);
  globalThis.fetch = realFetch;
  assert(asked.length === first && first === 1 && asked[0].includes('currency-greater-than=12499999999'), `one query a token, then nothing for an hour: ${asked}`);
  tfFixture = buildTokenFlows(Tf, { port, meta: { 500: { n: 'Big Token', u: 'BIG' } }, who: () => ({ group: 'other', name: null }), nowSec: now });
  const W = tfFixture.windows['24h'];
  assert(W.moves === 2 && W.worth === 180_000 && W.tokens[0].unit === 'BIG' && tfFixture.complete, `moves under the bar, or priced far past the pools, are left out: ${JSON.stringify(W.tokens)}`);
}
// Our own node's health check.
{
  const good = 'algorand=active\nreader=active\nrestarts=0\nsaved=1000\nnow=1060\nday=2025-08-15\ndisk=6\nflash=2\nflashjob=inactive\n';
  const kept = {};
  const ask = async () => good;
  const fine = await checkNode({ from: 'me@box:reader-out/days/', kept, nowSec: 5000, ask, disk: async () => 7 });
  assert(fine.ok && fine.newestDay === '2025-08-15' && kept.samples.length === 1, `a healthy node is fine: ${JSON.stringify(fine)}`);
  const bad = judgeNode(good.replace('reader=active', 'reader=activating').replace('restarts=0', 'restarts=40').replace('now=1060', 'now=9000').replace('disk=6', 'disk=91').replace('flash=2', 'flash='), kept.samples, 6000);
  assert(bad.problems.length === 5, `each fault is named: ${bad.problems.join('; ')}`);
  const gone = await checkNode({ from: 'me@box:days/', kept, nowSec: 7000, ask: async () => { throw new Error('ssh: connect to host 10.1.2.3'); }, disk: async () => 7 });
  assert(!gone.ok && !JSON.stringify(gone).includes('10.1.2.3'), 'an unreachable node is reported without its address');
  assert((await checkNode({ from: '', kept: {}, nowSec: 1, ask })) === null, 'no node configured, nothing checked');
}
await renderSite(`${dir}/site`, { tokenFlows: tfFixture, governance: govFixture, hayLinks: { by: { 100: { w: 'https://tok.example/', x: 'https://x.com/tok' } } }, hayAssets: { by: { 100: { v: 'verified', s: null }, 200: { v: 'suspicious', s: 'warning' } } }, lofty: loftyFixture, predictions: { ...predictionsFixture, hay: globalThis.__hay }, yields: { ...yieldFixture, rewards: buildAlphaRewards(alphaApi, 15, predictionsFixture.rows).rows }, poolIdx: { pools: { [A]: ['Pact', 100, 0, 5000], [B]: ['Tinyman', 100, 200, 0] }, units: { 100: 'TOK' }, hay: { 200: 0 } }, builders: buildersFixture, compare: compareFixture, defi: defiFixture, cross: buildCross({ at: nowSec, tvl: { reti: 70e6, xalgo: 22e6, folks: 21e6 }, stable: 99e6 }, { stable: 99.4e6, reti: 70.1e6, xalgo: null, folks: 21.5e6 }), portfolio: { asOf: nowSec, minDepthUsd: 1000, algoUsd: 0.1, tokens: { 5: [2, 1000, 2, "FV"] }, pact: {} }, burnList: { asOf: nowSec, count: 1, named: 1, columns: [], rows: [[5, "Five", "FV", 2, 3, 1]] }, sb, stake, apps, meta: { generatedAt: new Date().toISOString(), now: nowSec, round: S.fwd, lastTime: nowSec - 60, oldestDay: startDay, historyDone: false, historyProgress: 0.42, firstSample: today }, tokens, manifest: { ok: true }, appIds: appAccounts(AP), largest, reti, retiPools: retiPools(R), ways, flows, lending: globalThis.__lend, markets: globalThis.__mk, technicals: globalThis.__tk, health: globalThis.__health, quantum: globalThis.__qm, folks: { at: nowSec, owners: { AAAA: [[971388781, [[0, 5_000_000]], [[31566704, 2_000_000]]]] } } });
// An account with a page links to it; any other, like a small one on Flows, opens the live lookup rather than Lora.
assert(accountHref(OTHER, '../') === `../account/${OTHER}/index.html` && accountHref(pad('NOPAGE'), '../../') === `../../lookup/index.html?address=${pad('NOPAGE')}`, 'accounts without a page open the live lookup');
for (const file of ['index.html', 'validation/index.html', 'stake/index.html', 'tokens/index.html', 'tokens/1h/index.html', 'tokens/90d/index.html', 'token/100/index.html', 'token/200/index.html', 'apps/index.html', 'apps/7d/index.html', 'project/test-dex/index.html', `project/${D2}/index.html`, 'data/project/test-dex.json', 'data/apps.json', 'data/apps.csv', 'data/app-projects.csv', 'methodology/index.html', '404.html', 'data/stake.csv', 'data/tokens.csv', 'data/token/100.json', 'data/validation-monthly.csv', 'assets/app.js']) {
  const s = await stat(`${dir}/site/${file}`);
  console.log(`${file}: ${s.size} bytes`);
}
const stakeHtml = await readFile(`${dir}/site/stake/index.html`, 'utf8');
assert(!stakeHtml.includes('<script>.algo'), 'NFD names are escaped');
assert(stakeHtml.includes('test&lt;script&gt;.<wbr>algo'), 'escaped name is shown');
const accountHtml = await readFile(`${dir}/site/account/${proposers[1]}/index.html`, 'utf8');
assert(accountHtml.includes('<h1>test&lt;script&gt;.<wbr>algo</h1>') && !accountHtml.includes('<script>.algo') && accountHtml.includes(`href="https://lora.algokit.io/mainnet/account/${proposers[1]}"`), 'account pages escape the name and link out');
assert(stakeHtml.includes(`href="../account/${proposers[1]}/"`) && stake.pages.length === stake.rows.length, 'every account on the Stake table has a page');
// Phones: the name column (after the rank) is pinned, and a table with columns phones skip gets a button for them.
assert(stakeHtml.includes('<th scope="col" class="pin" data-key="address"><span class="sort">Account</span></th>') && stakeHtml.includes('<th scope="col" class="num" data-type="num" data-key="rank"><span class="sort">#</span></th>') && !stakeHtml.includes('all-cols') && !stakeHtml.includes('wide'), 'Stake pins the account column and shows every column at every width');
assert((await readFile(`${dir}/site/assets/app.js`, 'utf8')).includes("event.target.closest('.sort')"), 'only a heading name and arrow sort, not the whole cell');
const quietHtml = await readFile(`${dir}/site/account/${proposers[38]}/index.html`, 'utf8');
const p20Html = await readFile(`${dir}/site/account/${proposers[20]}/index.html`, 'utf8');
assert(quietHtml.includes('<p class="finding">No block or heartbeat in ') && quietHtml.includes('Its node may be down.</p>') && !p20Html.includes('may be down'), 'a quiet node gets a warning');
assert(p20Html.includes('a year on its stake, against ') && p20Html.includes('one expected about every') && p20Html.includes('>Paid a year</th>') && accountHtml.includes('opts in by paying a 2 ALGO fee'), 'account pages show the yearly rate, the expected gap and how to take rewards');
const accountJson = JSON.parse(await readFile(`${dir}/site/data/account/${proposers[3]}.json`, 'utf8'));
const stakeJson = JSON.parse(await readFile(`${dir}/site/data/stake.json`, 'utf8'));
assert(!('pages' in stakeJson) && accountJson.daily.day.length === accountJson.windows['90d'].days && accountJson.daily.suspensions.reduce((a, b) => a + b, 0) === accountJson.windows['90d'].suspensions && accountJson.windows['90d'].suspensions > 0, 'account data downloads, suspensions included');
const sbHtml = await readFile(`${dir}/site/validation/index.html`, 'utf8');
assert(sbHtml.includes('<svg viewBox'), 'chart rendered');
const tokensHtml = await readFile(`${dir}/site/tokens/index.html`, 'utf8');
assert(tokensHtml.includes('Test &lt;b&gt;Coin&lt;/b&gt;') && !tokensHtml.includes('<b>Coin'), 'token names are escaped');
assert(tokensHtml.includes('href="../tokens/7d/"') && (await readFile(`${dir}/site/tokens/7d/index.html`, 'utf8')).includes('href="../../tokens/"'), 'window links resolve from both depths');
const token100 = await readFile(`${dir}/site/token/100/index.html`, 'utf8');
const token200 = await readFile(`${dir}/site/token/200/index.html`, 'utf8');
assert(token100.includes('<h2>Liquidity pools</h2>') && token100.includes('TOK/ALGO') && token100.includes('Pact pool') && token100.includes('TOK/200') && token100.includes('id="holder-search"') && !token100.includes('aria-current="page">Tokens'), 'a token page lists its pools by pair, has a holder search, and does not light up Tokens in the menu');
assert(token100.includes('Project links, as its project gave them to Haystack: <a href="https://tok.example/" rel="nofollow noopener" target="_blank">Website</a> · <a href="https://x.com/tok"'), 'a token page shows its project links');
assert(token100.includes(`href="../../pool/${B}/"`), "a pool without an Earn row links to its own pool page");
const plainPool = await readFile(`${dir}/site/pool/${B}/index.html`, "utf8");
assert(plainPool.includes("TOK/200") && !plainPool.includes("Yearly rate") && plainPool.includes("hay.app/pools/tinyman/"), "a pool page for a pool with no measured rate shows its TVL and a Haystack link, without a rate tile");
assert(token100.includes('<h1>Test &lt;b&gt;Coin&lt;/b&gt;<span class="vbadge') && token100.includes('bob&lt;i&gt;.<wbr>algo') && !token100.includes('<i>.algo'), 'token page names are escaped');
assert(token100.includes('can move this token out of any account') && token100.includes("no one can freeze holders' balances") && token100.includes('<svg viewBox'), 'settings and chart on the page');
assert(token100.includes('<a class="buy" href="https://hay.app/asset/100?ref=y2VlOScUU4YPHlZAI6FQI"') && token100.includes('Buy or earn yield on Haystack'), 'a token in a pool gets a live Buy or earn yield on Haystack link');
assert(!token200.includes('class="buy"') && !token200.includes('No liquidity pools on Pact') && !token200.includes('hay.app/asset/200'), 'a token Haystack has no page for shows no button and no note');
{
  const ty = buildYield({ tinyRates: { pools: { TADDR: { name: 'ALGO/USDC', fees: 0.27, farm: 0.004, usd: 50_000 }, SMALL: { name: 'A/B', fees: 0.5, farm: 0, usd: 500 } } }, algoUsd: 0.1 });
  assert(ty?.rows.length === 1 && ty.rows[0].name === 'ALGO/USDC' && ty.rows[0].provider === 'Tinyman' && Math.abs(ty.rows[0].rate - 0.274) < 1e-9 && ty.rows[0].url === 'https://hay.app/pools/tinyman/TADDR', 'a Tinyman pool shows fees plus farm from Tinyman\'s own rates, linked to its own Haystack page; tiny pools stay out');
}
{
  const mk = (r, a, id = 31566704) => ({ 'asset-transfer-transaction': { 'asset-id': id, receiver: r, amount: a } });
  assert(tallyFeesIn([mk('S', 5e6), mk('X', 9e6), mk('S', 1e6, 7), { 'inner-txns': [mk('S', 2e6)] }], 'S') === 7, 'staking fees count USDC received by the pool, inner transfers included');
}
{
  const re = await readFile(`${dir}/site/properties/index.html`, 'utf8');
  assert(re.includes('id="property-search"') && re.includes('data-filter="properties"') && re.includes('data-w="h:p1"'), 'Properties has a Find a property box and a watchlist star on each row');
  assert(re.includes('Cash flow a month') && re.includes('Zillow estimate') && !re.includes('Zillow rent estimate</th>'), 'Properties shows cash flow and the Zillow estimate, and keeps the table short');
  const prop = await readFile(`${dir}/site/token/5/index.html`, 'utf8');
  const pr = await readFile(`${dir}/site/predictions/index.html`, 'utf8');
  const home0 = await readFile(`${dir}/site/index.html`, 'utf8');
  const pred = await readFile(`${dir}/site/prediction/1/index.html`, 'utf8');
  const pred2 = await readFile(`${dir}/site/prediction/2/index.html`, 'utf8');
  const hayPg = await readFile(`${dir}/site/prediction/haystack-1/index.html`, 'utf8');
  assert(hayPg.includes('https://hay.app/pvp/1') && hayPg.includes('Trade on Haystack') && hayPg.includes('$4.00') && hayPg.includes('not a probability'), 'each Haystack market has its own page');
  assert(token100.includes('vbadge-verified') && token200.includes('vbadge-suspicious') && token200.includes('Haystack warns') && token100.includes('Verification from Haystack'), 'token pages carry Haystack\'s badge and warning');
  const earnP = await readFile(`${dir}/site/earn/index.html`, 'utf8');
  assert(pr.includes('<h2>Haystack</h2>') && pr.includes('<h2>Alpha Arcade</h2>') && pr.includes('Trade on Haystack') && pr.includes('https://hay.app/pvp/1') && pr.includes('href="../prediction/haystack-1/"') && pr.includes('75%')  && pr.includes('not a probability'), 'the Predictions page lists Haystack price markets, with the pool split described honestly');
  assert(pr.includes('href="../prediction/1/"') && pred.includes('https://www.alphaarcade.com/market/will-it-rain') && pred.includes('Trade on Alpha Arcade') && pred.includes('Earn on Alpha Arcade') && pred.includes('62%') && pred.includes('$30 USDC a day') && pred2.includes('href="https://www.alphaarcade.com?r=EBEUT3AJ"') && !pred2.includes('Earn on Alpha Arcade'), 'each prediction has its page: trade link to its Alpha market, odds, and the reward pool');
  assert(earnP.includes('Market making') && earnP.includes('https://www.alphaarcade.com/market/will-it-rain') && earnP.includes('Earn on Alpha Arcade'), 'Earn lists Alpha reward pools');
  const poolRow = yieldFixture.pools.find((r) => r.addr);
  assert(poolRow, 'the Earn fixture has a pool with an address');
  {
    const poolPageHtml = await readFile(`${dir}/site/pool/${poolRow.addr}/index.html`, 'utf8');
    assert(earnP.includes('id="pool-search"') && earnP.includes('data-filter="earn-pools"') && earnP.includes(`href="../pool/${poolRow.addr}/"`) && earnP.includes('data-w="l:'), 'Earn pools have a search box, a watchlist star and a link to each pool page');
  assert(earnP.includes('How these rates are measured') && !earnP.includes('class="lede"'), 'Earn keeps its section explanations in one closed fold, not above each table');
    assert(poolPageHtml.includes('Earn on Haystack') && poolPageHtml.includes(`https://hay.app/pools/`) && poolPageHtml.includes('TVL') && poolPageHtml.includes('Yearly rate'), 'a pool page has its numbers and its Earn on Haystack button');
  }
  assert(!earnP.includes('class="tok" href="../token/undefined/') && earnP.includes('Earn on Lofty'), 'Lofty pool rows keep their own button');
  assert(earnP.includes('href="../prediction/1/"'), 'Market making rows link to their prediction page');
  const algo = await readFile(`${dir}/site/token/0/index.html`, 'utf8');
  assert(algo.includes('<h1>ALGO</h1>') && algo.includes('https://hay.app/asset/0') && algo.includes('href="../../markets/"') && algo.includes('href="../../earn/"'), 'ALGO has its own token page, linking the pages that hold its data');
  assert(re.includes('<h1>Properties</h1>') && re.includes('1 &lt;b&gt;Main&lt;/b&gt; St') && !re.includes('<b>Main') && re.includes('href="../token/5/"') && !/Real estate/i.test(re), 'the Properties page shows escaped Lofty properties, each linking to its own page');
  assert(prop.includes('3 beds · 2.5 baths · 1,218 sqft · built 2005'), 'a property page lists its beds, baths, size and year');
  assert(prop.includes('Buy on Lofty') && prop.includes('https://www.lofty.ai/property_deal/1-Main-St_Austin-TX-78701') && prop.includes('https://amm.lofty.ai/deposit/9000000000000001') && prop.includes('Earn on Lofty') && prop.includes('1 &lt;b&gt;Main&lt;/b&gt; St') && !prop.includes('<b>Main'), 'a property page has Buy on Lofty and its pool, both linking to Lofty');
  assert(pr.includes('<h1>Predictions</h1>') && pr.includes('Will it rain?') && pr.includes('Trade on Alpha Arcade'), 'the Predictions page lists open markets');
  assert(home0.includes('href="properties/"') && home0.includes('href="predictions/"') && re.includes('href="../predictions/"') && pr.includes('href="../properties/"'), 'home cards and the More menu reach both pages');
}
{
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => { const ids = JSON.parse(init.body).assetIds; asked.push(ids.length); return { ok: true, json: async () => ({ assets: Object.fromEntries(ids.map((id) => [id, Number(id) % 2 === 0])) }) }; };
  const D = { hayPages: undefined };
  const note = await refreshHaystackPages(D, Array.from({ length: 250 }, (_, k) => k + 1), 1000);
  assert(asked.join() === '100,100,50' && D.hayPages.ids[2] === 1 && D.hayPages.ids[3] === 0 && D.hayPages.at === 1000 && /250 tokens/.test(note), 'Haystack page check asks 100 at a time and records yes or no per token');
  await refreshHaystackPages(D, [1, 2, 3], 1100);
  assert(asked.length === 3, 'a fresh Haystack check is not repeated');
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  const E = { hayPages: undefined };
  let failed = false;
  try { await refreshHaystackPages(E, [1, 2], 1000); } catch { failed = true; }
  assert(failed && !E.hayPages.at, 'a refused Haystack check fails the step and stays due');
  globalThis.fetch = realFetch;
}
{
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: false, status: 429, headers: { get: () => '30' }, text: async () => 'slow down' }; };
  let first = '';
  let second = '';
  try { await getJSON('https://api.coingecko.com/api/v3/ping'); } catch (e) { first = e.message; }
  try { await getJSON('https://api.coingecko.com/api/v3/ping'); } catch (e) { second = e.message; }
  globalThis.fetch = realFetch;
  assert(calls === 1 && /429/.test(first) && /slow down/.test(second), 'a host that answers 429 is asked once and then left alone for the rest of the run');
}
assert(/<details class="more">/.test(token100) && token100.includes('<summary>More</summary>') && /<div class="more-panel"[^>]*>(<a [^>]*>[A-Za-z ]+<\/a>){8}<\/div>/.test(token100) && /Compare<\/a><a [^>]*>Watchlist<\/a>/.test(token100), 'Watchlist is third in the menu, and the More list holds the eight quieter pages');
{
  const gov = await readFile(`${dir}/site/governance/index.html`, 'utf8');
  assert(gov.includes('cycle 2') && gov.includes('TOK / ALGO') && gov.includes('75.00%') && gov.includes(`pool/${A}/`) && gov.includes('A &lt;title&gt;') && gov.includes('id="vote-search"') && gov.includes('id="schedule-table"') && gov.includes('No proposal is open or scheduled') && gov.includes('href="../governance/cycle/1/"'), 'the Governance page: farm table, proposals, search and earlier cycles');
  assert((await readFile(`${dir}/site/governance/cycle/1/index.html`, 'utf8')).includes('cycle 1') && (await readFile(`${dir}/site/index.html`, 'utf8')).includes('href="governance/"'), 'an earlier cycle has its page and the homepage its card');
  const one = await readFile(`${dir}/site/governance/proposal/1/index.html`, 'utf8');
  assert(gov.includes('href="../governance/proposal/1/"') && one.includes('A &lt;title&gt;') && one.includes('Who voted') && one.includes('100.00%') && one.includes('app.tinyman.org/governance/proposals/bafkreicc'), 'each proposal has its page with every ballot');
  const titles = JSON.parse(await readFile(new URL('../registry/governance-titles.json', import.meta.url), 'utf8'));
  assert(Object.keys(titles).every((k) => /^bafkrei[a-z2-7]{52}$/.test(k)), 'proposal titles are keyed by the 59-character id, without the box prefix');
}
assert(!(await readFile(`${dir}/site/tokens/index.html`, 'utf8')).includes('hay.app/asset'), 'the Tokens table has no Haystack buttons: they live on each token page');
assert(token100.includes('href="https://hay.app/pools/pact/') || token100.includes('href="https://hay.app/pools/tinyman/'), "a token page's liquidity pools link to each pool on Haystack");
{
  const txns = [{ 'tx-type': 'axfer', sender: A, 'asset-transfer-transaction': { 'asset-id': 100, amount: 7, receiver: B } }, { 'tx-type': 'appl', sender: B, 'inner-txns': [{ 'tx-type': 'axfer', sender: B, 'asset-transfer-transaction': { 'asset-id': 100, amount: 3, receiver: A } }, { 'tx-type': 'axfer', sender: B, 'asset-transfer-transaction': { 'asset-id': 999, amount: 50, receiver: A } }, { 'tx-type': 'axfer', sender: A, 'asset-transfer-transaction': { 'asset-id': 100, amount: 0, receiver: A } }] }];
  const t = tallyTransfers(txns, 100, A);
  assert(t.transfers === 2 && t.sent === 7 && t.received === 3, "a holder's week counts transfers of this token only, inner ones included, and ignores zero-amount opt-ins");
}
assert(/<th[^>]*>(<span class="sort">)?Transfers(<\/span>)?<\/th>/.test(token100) && token100.includes('Sent') && token100.includes('Received') && token100.includes('Net') && token100.includes('+4'), 'the holders table has Transfers, Sent, Received and Net columns');
assert(!(await readFile(`${dir}/site/tokens/index.html`, 'utf8')).includes('TinymanPool'), 'pool receipts are not listed as tokens on the Tokens page');
{
  const voted = await readFile(`${dir}/site/pool/${govFixture.farm[0].rows[0].pool}/index.html`, 'utf8');
  assert(voted.includes('Farm reward votes') && voted.includes('id="pool-voters"') && voted.includes('id="pool-cycles"'), 'a voted pool page shows its votes, voters and every cycle');
}
assert(!/<nav aria-label="Main">[^]*?<\/details>[^]*?>Method<\/a>[^]*?<\/header>/.test(token100) && /Status<\/a><a href="[^"]*methodology\/"[^>]*>Method<\/a><a href="https:\/\/github.com/.test(token100), 'Method moved out of the menu and sits in the footer between Status and GitHub');
assert(/<div class="nav-rail"><button type="button" class="nav-arrow prev"[^>]*hidden>‹<\/button><nav aria-label="Main">[^]*?<\/nav><button type="button" class="nav-arrow next"[^>]*hidden>›<\/button><\/div>/.test(token100), 'the menu has an arrow at each end for when it has to scroll');
assert(token100.includes('>Earn</a>') && token100.includes('href="../../earn/"') && !token100.includes('>Yield</a>'), 'the menu links to Earn when there is a Yield page');
{
  const yieldHtml = await readFile(`${dir}/site/earn/index.html`, 'utf8');
  {
    const tk = await readFile(`${dir}/site/tokens/index.html`, 'utf8');
    const st = await readFile(`${dir}/site/status/index.html`, 'utf8');
    assert(st.includes('Stale') && st.includes('Not updated for over 3 hours'), 'a part that should refresh every run but has not worked for 3 hours is flagged Stale');
    assert(tk.includes('<meta property="og:image" content="https://algotables.github.io/cards/tokens.png">') && tk.includes('name="twitter:card" content="summary_large_image"') && tk.includes('og:title') && st.includes('cards/default.png'), 'pages carry share-card tags: their own card for main pages, the default for the rest');
    const list = cardList();
    assert(list.some((c) => c.name === 'Tokens' && c.stat) && CARD_NAMES.every((n) => /^[A-Za-z ]+$/.test(n)), 'the home page cards feed the share cards');
    const html = cardHtml({ name: 'A<b>', stat: '1,205 <i>tokens</i> & more', blurb: 'x' });
    assert(!html.includes('<b>') && !html.includes('<i>') && html.includes('1,205 tokens &amp; more') && !/<script/i.test(html) && cardSlug('DeFi') === 'defi' && existsSync(DEFAULT_CARD), 'a share card escapes its text, has no script and the default image is kept');
    const miss = makeCards(`${dir}/cards-test`, [], { names: ['Tokens'], chrome: '/nonexistent/chrome' });
    assert(/0 drawn, 2 from the default/.test(miss) && existsSync(`${dir}/cards-test/cards/tokens.png`) && existsSync(`${dir}/cards-test/cards/default.png`), 'when Chrome is missing every card falls back to the default image');
  }
  { const js = await readFile(new URL('./assets/app.js', import.meta.url), 'utf8'); assert(js.includes('No exact match. Did you mean:') && js.includes('algotables.recent') && js.includes('nearestMatches'), 'search offers near matches for typos and the last results opened'); }
  { const js = await readFile(new URL('./assets/app.js', import.meta.url), 'utf8'); assert(js.includes('flashChanges(before') && js.includes('numbers changed') || js.includes("'numbers'"), 'a data swap flashes the numbers that changed and says how many'); }
  assert(yieldHtml.includes('class="mv" data-u=') && yieldHtml.includes('class="cur"') && /data-algo-usd="[\d.]+"/.test(yieldHtml), 'Earn marks its dollar values for the currency switch and carries the switch and the ALGO price');
  { const tk = await readFile(`${dir}/site/tokens/index.html`, 'utf8'); assert(tk.includes('>Price<') && tk.includes('>Pool depth<'), 'the Tokens table shows price and pool depth'); }
  assert(yieldHtml.includes('href="../token/0/"'), 'a Stake or Lend row links to its token page');
  const names = yieldFixture.rows.map((r) => r.name);
  assert(!names.includes('DUST') && !names.includes('OLD') && yieldFixture.rows.find((r) => r.name === 'X/Y')?.rate === 0 && yieldFixture.rows.every((r) => r.url.startsWith('https://hay.app/') || r.cta), 'earn lists every pool of $10K or more (a concentrated or fee-less one with no rate), not tiny or deprecated ones, each pointing at a Haystack page; only rated ones count as ways');
  assert(Math.abs(yieldFixture.rows.find((r) => r.provider === 'Pact').rate - ((234 * 365) / 7 / 100000 + 0.0113)) < 1e-9 && yieldFixture.rows.find((r) => r.provider === 'Pact').how.includes('farm 1.1%'), 'a Pact pool rate is its 7-day fees scaled to a year over what it holds');
  assert(yieldHtml.includes('<h1>Earn</h1>') && (yieldHtml.match(/Earn on Haystack/g) || []).length >= 2 && !/DefiLlama/.test(yieldHtml) && !/style="/.test(yieldHtml), 'the Earn page renders with Haystack buttons and no DefiLlama');
  assert((await readFile(`${dir}/site/index.html`, 'utf8')).includes('earn/'), 'the home page has an Earn card');
}
assert(token200.includes('Not collected yet'), 'a page without holders yet says so');
assert(tokensHtml.includes('href="../token/100/"') && (await readFile(`${dir}/site/tokens/7d/index.html`, 'utf8')).includes('href="../../token/100/"'), 'leaderboards link to token pages from every depth');
const tokenJson = JSON.parse(await readFile(`${dir}/site/data/token/100.json`, 'utf8'));
const boardJson = JSON.parse(await readFile(`${dir}/site/data/tokens.json`, 'utf8'));
assert(tokenJson.daily.day.length === 366 && tokenJson.daily.lastDayPartial && JSON.stringify(boardJson.pages.sort()) === JSON.stringify([100, 200]), 'page data downloads');
const holdersHtml = await readFile(`${dir}/site/token/100/index.html`, 'utf8');
assert(holdersHtml.indexOf('Burn address (Bonfire)') < holdersHtml.indexOf('HOLD3') && holdersHtml.includes('Burn address (Bonfire)') && holdersHtml.includes('of the total supply') && holdersHtml.includes('Burned: ') && holdersHtml.includes('The 12 largest holders are listed below') && holdersHtml.includes(`/${pad('HOLD3')}/`) || holdersHtml.includes(`lookup/?address=${pad('HOLD3')}`), 'a token page lists its deep holders, each linked to its account');
const appsHtml = await readFile(`${dir}/site/apps/index.html`, 'utf8');
assert(appsHtml.includes('Test &lt;DEX&gt;') && !appsHtml.includes('<DEX>') && appsHtml.includes(`lookup/?address=${appAddress(600)}"`) || appsHtml.includes(`/account/${appAddress(600)}/"`), 'app and project names are escaped, and an app links to its account page here');
assert((await readFile(`${dir}/site/apps/7d/index.html`, 'utf8')).includes('Collected so far: 1 of 7 days'), 'daily app windows say what they cover');
const projectHtml = await readFile(`${dir}/site/project/test-dex/index.html`, 'utf8');
assert(projectHtml.includes('<h1>Test &lt;DEX&gt;</h1>') && !projectHtml.includes('<DEX>') && projectHtml.includes('href="https://lora.algokit.io/mainnet/application/600"') && projectHtml.includes(`href="../../account/${D1}/"`), 'project pages escape the name and link apps and accounts');
assert(projectHtml.includes('the 2nd most of any project') && projectHtml.includes('Collected for 1 day so far'), 'project pages rank the project and say what is collected');
assert(appsHtml.includes('href="../project/test-dex/"') && appsHtml.includes(`href="../project/${D2}/"`), 'every listed project links to its page');
const appsJson = JSON.parse(await readFile(`${dir}/site/data/apps.json`, 'utf8'));
const projectJson = JSON.parse(await readFile(`${dir}/site/data/project/test-dex.json`, 'utf8'));
assert(!('projectPages' in appsJson) && appsJson.projectSlugs['name:Test <DEX>'] === 'test-dex' && projectJson.apps[0].id === 600 && projectJson.windows['24h'].wallets === 2 && projectJson.daily.at(-2).wallets === 2, 'project data downloads');
assert(!/style="/.test(sbHtml + stakeHtml + accountHtml + tokensHtml + token100 + token200 + appsHtml + projectHtml), 'no inline styles, so the CSP holds');
// The first hours of collection, before any whole day: nothing claims a window it doesn't have.
const AZ = emptyApps();
AZ.start = today;
AZ.meta = { 600: { c: D1 } };
applyAppRoot(AZ, appl(at(today, '00:10'), pad('AAA'), 600));
{
  const lendHtml = await readFile(`${dir}/site/earn/index.html`, 'utf8');
  const homeHtml = await readFile(`${dir}/site/index.html`, 'utf8');
  assert(/lending-days/.test(lendHtml) && lendHtml.includes('<h1>Earn</h1>') && /lending-pools/.test(lendHtml) && /lending-stables/.test(lendHtml) && lendHtml.includes('USDC on Algorand') && /class="tok"[^>]*>Folks X<\/a>/.test(lendHtml), 'the Lending page lists pools and stablecoins');
  assert(!homeHtml.includes('href="lending/"') && !(await stat(`${dir}/site/lending/index.html`).then(() => true, () => false)), 'Lending lives inside Earn: no page of its own and no link to one');
  assert(!/Who owes the most|lending-top/.test(lendHtml) && !/Health under 1\.05|At risk if ALGO/.test(lendHtml), 'the Lending page carries no liquidation-risk columns');
  const bonfireHtml = await readFile(`${dir}/site/bonfire/index.html`, 'utf8');
  assert(bonfireHtml.includes('id="bonfire-table"') && bonfireHtml.includes('aria-current="page">Bonfire') && (await readFile(`${dir}/site/index.html`, 'utf8')).includes('href="bonfire/"'), 'the Bonfire page, its nav entry and its home section are built');
  const quantumHtml = await readFile(`${dir}/site/quantum/index.html`, 'utf8');
  assert(quantumHtml.includes('<details class="fold how">') && !quantumHtml.includes('class="lede"') && !quantumHtml.includes('class="notice"'), 'Quantum leads with its numbers: the explaining text is in a closed fold, with no paragraph or notice above the tables');
  for (const pg of ['tokens', 'apps', 'validation', 'stake', 'stake/reti', 'stake/ways', 'flows', 'compare', 'defi', 'builders', 'properties', 'bonfire', 'technicals', 'quantum', 'markets', 'earn']) {
    const html = await readFile(`${dir}/site/${pg}/index.html`, 'utf8').catch(() => null);
    if (html) assert(!/class="(lede|finding|notice)"/.test(html) && html.includes('fold how'), `${pg} leads with its numbers: no paragraph or notice above the tables, the explaining text in one closed fold`);
  }
  { const js = await readFile(new URL('./assets/app.js', import.meta.url), 'utf8'); assert(js.includes("createElement('a');\n    box.className = 'ticker'") && js.includes("querySelector('a.ticker')?.setAttribute('href'") && js.includes('token/0/'), 'the price box at the top is a link to the ALGO page, kept right when pages swap'); }
  assert(quantumHtml.includes('<h1>Quantum</h1>') && /quantum-accounts/.test(quantumHtml) && quantumHtml.includes('Falcon transactions, last 24 hours') && /aria-label="Time window"/.test(quantumHtml) && /quantum-windows/.test(quantumHtml) && quantumHtml.includes('Last 24 hours') && quantumHtml.includes('Since launch') && homeHtml.includes('href="quantum/"'), 'the Quantum page and its home section render');
}
{
  const homeHtml = await readFile(`${dir}/site/index.html`, 'utf8');
  {
    const accHtml = await readFile(`${dir}/site/accounts/index.html`, 'utf8');
    assert(accHtml.includes('Biggest gains') && /ch-24h-up/.test(accHtml) && !/ch-7d-down/.test(accHtml), 'the Accounts page lists the biggest balance changes');
  }
  {
    const mkHtml = await readFile(`${dir}/site/markets/index.html`, 'utf8');
    assert(mkHtml.includes('<h1>Markets</h1>') && /markets-usd/.test(mkHtml) && /markets-btc/.test(mkHtml) && /class="mark"/.test(mkHtml) && /data-w="m:algorand"/.test(mkHtml) && /data-for="markets-btc"/.test(mkHtml) && mkHtml.includes('coingecko.com') && /href="markets\/"/.test(homeHtml), 'the Markets page, with ALGO marked and its place');
  }
  assert(!(await readFile(`${dir}/site/markets/index.html`, "utf8")).includes("class=\"finding\""), "Markets has no sentence repeating what its table already shows");
  {
    const sbHtml = await readFile(`${dir}/site/validation/index.html`, 'utf8');
    assert(sbHtml.includes('Paid to validators (<span class="cu">USD</span>)') && sbHtml.includes('Dollars paid to validators each month') && sbHtml.includes('at each day'), 'Security Budget shows payouts in dollars');
  }
  {
    const mh = await readFile(`${dir}/site/methodology/index.html`, 'utf8');
    const cj = JSON.parse(await readFile(`${dir}/site/data/cross-checks.json`, 'utf8'));
    assert(mh.includes('Cross-checks') && mh.includes('Stablecoins on Algorand') && mh.includes('▲ 0.4%') && mh.includes('▲ 2.4%') && cj.rows.length === 4 && cj.rows.find((r) => r.key === 'xalgo').diff === null, 'Method shows the cross-checks, with a blank where we have no number');
    assert(buildCross({ at: null }, {}) === null, 'no cross-checks until DefiLlama has been read');
    const bldHtml = await readFile(`${dir}/site/builders/index.html`, 'utf8');
    assert(bldHtml.includes('<h1>Builders</h1>') && bldHtml.includes('85') && bldHtml.includes('algorand/js-algorand-sdk') && bldHtml.includes('SDK &lt;b&gt;') && bldHtml.includes('TxnLab') && !bldHtml.includes('algorand/old'), 'the Builders page renders and escapes');
    const cmpHtml = await readFile(`${dir}/site/compare/index.html`, 'utf8');
    const cmpJson = JSON.parse(await readFile(`${dir}/site/data/compare.json`, 'utf8'));
    assert(cmpHtml.includes('<h1>Compare</h1>') && cmpHtml.includes('Bitcoin') && cmpHtml.includes('Solana') && cmpHtml.includes('$0.0003') && cmpHtml.includes('class="pq pq-live"') && cmpHtml.includes('Leading the way') && !cmpHtml.includes('3 of 5') && !/DefiLlama/.test(cmpHtml) && cmpHtml.includes('cheaper') && cmpHtml.includes('Sending $500 to') && cmpJson.chains.length === 4 && cmpJson.chains.every((x) => x.nextMaker) && cmpHtml.includes('Secret until it proposes') && cmpHtml.includes('harder to attack in advance') && cmpHtml.includes('href="../methodology/"'), 'the Compare page renders');
    assert(cmpHtml.includes('vs $2.5+') && !cmpHtml.includes('vs $3+'), 'the headline uses the cheapest row');
    assert(cmpHtml.includes('Post-quantum, piece by piece') && cmpHtml.includes("Connections between nodes aren't part of this table"), 'compare shows the post-quantum pieces and says what is left out');
    const dh = await readFile(`${dir}/site/defi/index.html`, 'utf8');
    const dj = JSON.parse(await readFile(`${dir}/site/data/defi.json`, 'utf8'));
    assert(dh.includes('<h1>DeFi</h1>') && dh.includes('Folks Finance Lending') && dh.includes('href="https://pact.fi"') && dh.includes('#90') && dh.includes('aria-current="page">DeFi') && dj.protocols.length === 10 && dj.tvl > 0 && !/DefiLlama/.test(dh) && defiFixture.pools[0].name === 'TinymanPool2.0 HAY-ALGO' && defiFixture.pools[1].dex === 'Pact' && dj.tvlGrowth.d30 > 0, 'the DeFi page lists protocols and the value locked, counted from the protocols');
    assert(buildDefi({ at: null }, null) === null, 'DeFi needs a reading');
  }
  {
    const written = (await readdir(`${dir}/site/data`, { withFileTypes: true })).filter((e) => e.isFile() && e.name !== 'index.html').map((e) => e.name).sort();
    const listed = DATA_FILES.flatMap((x) => x.files).sort();
    assert(written.join() === listed.join(), `the Data page lists every data file: written ${written.filter((f) => !listed.includes(f))} unlisted, ${listed.filter((f) => !written.includes(f))} missing`);
    const dataHtml = await readFile(`${dir}/site/data/index.html`, 'utf8');
    assert(dataHtml.includes('<h1>Data</h1>') && dataHtml.includes('data/lending.json') && (await readFile(`${dir}/site/index.html`, 'utf8')).includes('href="data/"'), 'the Data page renders and the footer links it');
  }
}
await renderSite(`${dir}/site-first-day`, { sb, stake, apps: buildApps(AZ, today), meta: { generatedAt: new Date().toISOString(), now: nowSec, round: S.fwd, lastTime: nowSec - 60, oldestDay: startDay, historyDone: false, historyProgress: 0.42, firstSample: today }, tokens, manifest: { ok: true } });
{
  const empty = JSON.parse(await readFile(`${dir}/site-first-day/data/folks-loans.json`, 'utf8'));
  assert(empty.asOf === null && Object.keys(empty.loans).length === 0, 'before the first loan scan the Data page still links a (empty) Folks loans file');
}
const first7d = await readFile(`${dir}/site-first-day/apps/7d/index.html`, 'utf8');
const firstProject = (await readFile(`${dir}/site-first-day/project/test-dex/index.html`, 'utf8')).replace(/<span class="nb">([^<]*)<\/span>/g, '$1');
assert(first7d.includes('No whole day of app calls has been collected yet') && !first7d.includes('project-table'), 'a daily window with no whole day says so');
assert(firstProject.includes(`from ${today} 00:00 to`) && firstProject.includes('no whole day collected yet') && !firstProject.includes('0 a day'), `the first day's project page claims no more than it has`);
// Every account the site lists has a page saying what the tables know about it.
const holderHtml = await readFile(`${dir}/site/account/${B}/index.html`, 'utf8');
const appAccountHtml = await readFile(`${dir}/site/account/${appAddress(600)}/index.html`, 'utf8');
const deployerHtml = await readFile(`${dir}/site/account/${D1}/index.html`, 'utf8');
assert(token100.includes(`href="../../account/${B}/"`) && token100.includes(`href="../../account/${appAddress(600)}/"`), "a token's holders and settings link to account pages");
assert(holderHtml.includes('<h1>bob&lt;i&gt;.<wbr>algo</h1>') && !holderHtml.includes('<i>.algo') && holderHtml.includes('the 2nd largest holder') && holderHtml.includes('href="../../token/100/"'), 'a holder page names its holdings');
assert(appAccountHtml.includes('This is the account of app') && appAccountHtml.includes('Test Pool') && appAccountHtml.includes('href="../../project/test-dex/"') && appAccountHtml.includes('clawback'), "an app's own account names its app, project and token roles");
assert(deployerHtml.includes('App deployer') && deployerHtml.includes('href="../../project/test-dex/"'), 'a deployer page links to its project');
assert(!/style="/.test(holderHtml + appAccountHtml + deployerHtml), 'account pages have no inline styles');
const accountsHtml = await readFile(`${dir}/site/accounts/index.html`, 'utf8');
assert(accountsHtml.includes('whale&lt;b&gt;.<wbr>algo') && !accountsHtml.includes('<b>.algo') && accountsHtml.includes('FeeSink') && accountsHtml.includes('href="../project/test-dex/"') && accountsHtml.includes(`href="../account/${WHALE}/"`), 'the Accounts table names, labels and links its accounts');
assert((accountsHtml.includes('accounts holding over') && accountsHtml.includes('online securing the chain')), 'the Accounts finding and the home page list');
const whaleHtml = await readFile(`${dir}/site/account/${WHALE}/index.html`, 'utf8');
assert(whaleHtml.includes('the largest balance on Algorand') && whaleHtml.includes('It has been rekeyed') && whaleHtml.includes('href="../../accounts/"') && whaleHtml.includes('Largest ALGO balance'), 'a whale gets a page with its balance');
assert((await readFile(`${dir}/site/account/${proposers[1]}/index.html`, 'utf8')).includes('<h2>ALGO balance</h2>') && (await readFile(`${dir}/site/account/SINK/index.html`, 'utf8')).includes('This is the FeeSink'), 'proposer and protocol pages show their balance');
assert(JSON.parse(await readFile(`${dir}/site/data/accounts.json`, 'utf8')).rows.length === 4 && (await readFile(`${dir}/site/data/accounts.csv`, 'utf8')).split('\n')[1].startsWith(`1,${WHALE}`), 'Accounts downloads');
assert(!/style="/.test(accountsHtml + whaleHtml), 'Accounts pages have no inline styles');
// Labels: shown with their source, escaped, and searchable.
assert(accountsHtml.includes('Exchange: Ex&lt;change&gt;<span class="muted sub">label from Testsource</span>') && !accountsHtml.includes('<change>'), 'a labelled account says where its label comes from');
// Réti pages: the list, a validator, its pool on Stake and on the pool's own page, downloads and search.
const retiHtml = await readFile(`${dir}/site/stake/reti/index.html`, 'utf8');
assert(retiHtml.includes('pool&lt;x&gt;.<wbr>algo') && !retiHtml.includes('<x>') && retiHtml.includes('href="1/"') && retiHtml.includes('Keeps all pay, Gated, Also pays a token, Closing, Pools under 30,000 ALGO') && retiHtml.includes('2 Réti validators hold'), 'the Réti list names, links and flags its validators');
const v1Html = await readFile(`${dir}/site/stake/reti/1/index.html`, 'utf8');
assert(v1Html.includes(`href="../../../account/${proposers[5]}/">Pool 1</a>`) && v1Html.includes('Commission goes to') && v1Html.includes('https://reti.nodely.io/validators/1') && v1Html.includes('5% commission') && !/style="/.test(v1Html + retiHtml), 'a validator page lists its pools and settings');
const v2Html = await readFile(`${dir}/site/stake/reti/2/index.html`, 'utf8');
assert(v2Html.includes('it keeps everything its pools are paid') && v2Html.includes('only stakers holding a set token') && v2Html.includes('href="../../../stake/reti/1/">validator 1</a>') && v2Html.includes("It hasn't set an NFD"), 'a validator page explains its commission, gate and closing');
const stakeHtmlReti = await readFile(`${dir}/site/stake/index.html`, 'utf8');
assert(stakeHtmlReti.includes('href="reti/">Réti&#39;s 2 validators</a>') || stakeHtmlReti.includes("href=\"reti/\">Réti's 2 validators</a>"), 'Stake points to the Réti validators');
assert(stakeHtmlReti.includes('>pool&lt;x&gt;.<wbr>algo</a><span class="addr muted sub">') && stakeHtmlReti.includes(' · Réti pool 1</span>'), 'a Réti pool is named for its validator on Stake');
const poolHtml = await readFile(`${dir}/site/account/${proposers[5]}/index.html`, 'utf8');
assert(poolHtml.includes('pool 1 of <a href="../../stake/reti/1/">pool&lt;x&gt;.algo</a>, a Réti validator that keeps 5%') && poolHtml.includes('<h1>pool&lt;x&gt;.algo, pool 1</h1>') && poolHtml.includes('Réti pool 1 · Block proposer'), "a pool's page names its validator");
const retiJson = JSON.parse(await readFile(`${dir}/site/data/reti.json`, 'utf8'));
const retiCsv = await readFile(`${dir}/site/data/reti.csv`, 'utf8');
assert(retiJson.rows.length === 2 && retiCsv.startsWith('rank,id,name,staked,stakers,pools,commission') && retiCsv.split('\n')[1].startsWith('1,1,pool<x>.algo,6000000,12,2,0.05'), `Réti downloads: ${retiCsv.split('\n')[1]}`);
const searchJson = JSON.parse(await readFile(`${dir}/site/data/search.json`, 'utf8'));
assert(JSON.stringify(searchJson.validators) === JSON.stringify([[1, 'pool<x>.algo'], [2, 'Validator 2']]) && searchJson.accounts.some(([a, n]) => a === proposers[5] && n === 'pool<x>.algo Réti pool 1'), 'search finds validators and their pools');
assert((await readFile(`${dir}/site/methodology/index.html`, 'utf8')).includes('<h2>Réti validators</h2>'), 'the method explains Réti');
const waysHtml = await readFile(`${dir}/site/stake/ways/index.html`, 'utf8');
assert(!waysHtml.includes('&lt;span') && /<span class="mv" data-a="[\d.]+"/.test(waysHtml), 'ways to stake shows its staked amounts, not their code');
assert(waysHtml.includes('<h1>Ways to stake</h1>') && waysHtml.includes('href="../reti/">Réti pools</a>') && waysHtml.includes('Not measured here') && waysHtml.includes('P2P.org') && waysHtml.includes("goes to Pact&#39;s rewards program") && !/style="/.test(waysHtml), 'the ways page compares every way and lists the ones not measured');
assert(stakeHtmlReti.includes('href="ways/">Compare the ways to stake</a>') && stakeHtmlReti.includes('>xALGO</a><span class="addr muted sub">') && stakeHtmlReti.includes(' · Folks Finance proposer 1</span>'), 'Stake names staking contracts');
const delegatorHtml = await readFile(`${dir}/site/account/${proposers[13]}/index.html`, 'utf8');
assert(delegatorHtml.includes('<h1 class="addr-title">') && !delegatorHtml.includes('Valar'), "a Valar delegator's own account isn't named");
const xalgoHtml = await readFile(`${dir}/site/account/${proposers[10]}/index.html`, 'utf8');
assert(xalgoHtml.includes('<h1>xALGO, Folks Finance proposer 1</h1>') && xalgoHtml.includes("one of the 2 accounts that stake xALGO holders&#39; ALGO for Folks Finance, which keeps 10% of their rewards"), "a liquid staking account's page says whose it is");
const stakingCsv = await readFile(`${dir}/site/data/staking.csv`, 'utf8');
assert(stakingCsv.startsWith('key,name,provider,kind') && stakingCsv.includes('\nvalar,Valar,') && !JSON.stringify(JSON.parse(await readFile(`${dir}/site/data/staking.json`, 'utf8'))).includes(proposers[13]), "staking downloads, without Valar delegators' accounts");
const flowsHtml = await readFile(`${dir}/site/flows/index.html`, 'utf8');
// Watchlists: a star beside each name on Stake, keyed to the account, a button above the table, and a quiet node flagged.
const quietRow = stakeHtml.slice(stakeHtml.indexOf(`data-w="a:${proposers[38]}"`), stakeHtml.indexOf('</tr>', stakeHtml.indexOf(`data-w="a:${proposers[38]}"`)));
assert(stakeHtml.includes('<button type="button" class="watch-filter" data-for="stake-table" aria-pressed="false">★ Watchlist</button>') && stakeHtml.includes(`<td class="pin"><button class="star" aria-label="Star" data-w="a:${proposers[1]}"></button>`) && quietRow.includes('class="warn"') && (stakeHtml.match(/class="warn"/g) ?? []).length === 1, 'Stake has stars, a watchlist button and one quiet node flagged');
assert(flowsHtml.includes('Ex&lt;change&gt; to other&lt;i&gt;.algo') && flowsHtml.includes('>other&lt;i&gt;.<wbr>algo</a>') && !flowsHtml.includes('<i>') && flowsHtml.includes('<h2>Labelled accounts, last 24 hours</h2>') && flowsHtml.includes('<h2>Who sent the most, last 24 hours</h2>') && flowsHtml.includes(`data-w="a:${WHALE}"`) && flowsHtml.includes('href="../flows/7d/">7d</a>') && flowsHtml.includes('aria-current="page">Flows</a>') && !/style="/.test(flowsHtml), 'the Flows page names each side and escapes names');
// Each window's chart covers that window: hourly for 24 hours, daily for 7 days, on Flows and on Tokens.
assert(flowsHtml.includes('each hour over the last 24 hours') && (await readFile(`${dir}/site/flows/7d/index.html`, 'utf8')).includes('each UTC day over the last 7 days; the faded column is today so far') && (await readFile(`${dir}/site/tokens/index.html`, 'utf8')).includes('Token transfers each hour over the last 24 hours'), 'window charts cover their window');
const otherHtml = await readFile(`${dir}/site/account/${OTHER}/index.html`, 'utf8');
assert(otherHtml.includes('<h1>other&lt;i&gt;.<wbr>algo</h1>') && otherHtml.includes('sent 150K ALGO and received 2.5M ALGO in payments of 100,000 ALGO or more') && otherHtml.includes('<h2>Large payments</h2>') && (await readFile(`${dir}/site/account/${WHALE}/index.html`, 'utf8')).includes('<h2>Large payments</h2>'), 'big movers get a page, and pages list large payments');
assert((await readFile(`${dir}/site/data/flows.csv`, 'utf8')).startsWith('time,round,algo,from,from_group') && JSON.parse(await readFile(`${dir}/site/data/flows.json`, 'utf8')).windows['24h'].moves === 2, 'flows downloads');
{
  const js = await readFile(new URL('./assets/app.js', import.meta.url), 'utf8');
  assert(js.includes('watchHead?.();') && js.includes("run(false, true);\n  applyCurrency();"), 'a swapped-in header is watched again and gets its currency switch');
  // A shared watchlist link is taken out of the address before Analytics is set up, and asks before adding.
  const ga = await readFile(new URL('./assets/ga.js', import.meta.url), 'utf8');
  assert(ga.indexOf('history.replaceState') > 0 && ga.indexOf('history.replaceState') < ga.indexOf("gtag('config'") && js.includes('Copy watchlist link') && js.includes('from this link to your watchlist?'), 'the watchlist link stays out of Analytics and asks before adding');
}
const usdcHtml = await readFile(`${dir}/site/flows/usdc/7d/index.html`, 'utf8');
{
  const other = await readFile(`${dir}/site/flows/other/7d/index.html`, 'utf8');
  assert(other.includes('aria-current="page">Other tokens</a>') && other.includes('id="flows-tokens"') && other.includes('BIG') && usdcHtml.includes('href="../../../flows/other/7d/">Other tokens</a>'), 'the other tokens page, and the switch to it');
  const at = ['<div class="tiles">', 'Who sent the most', '<h2>Largest,', '<h2>Latest,', '<h2>By token,', '<h2>Labelled accounts,', '<h2>Between groups,', '<summary>Day by day'].map((x) => other.indexOf(x));
  assert(at.every((i, k) => i > 0 && (!k || i > at[k - 1])) && other.includes('<figure class="chart">') && other.includes('id="flows-accounts"'), 'the other tokens page has the ALGO page\'s sections, in its order');
}
assert((await readFile(`${dir}/site/flows/usdc/index.html`, 'utf8')).includes('<h1>Flows</h1>') && (await readFile(`${dir}/site/flows/1h/index.html`, 'utf8')).includes('<h2>Who sent the most, last hour</h2>') && usdcHtml.includes('aria-current="page">USDC</a>') && usdcHtml.includes('href="../../../flows/7d/">ALGO</a>') && usdcHtml.includes('>Issuer</td>') && usdcHtml.includes('USDC reserve') && usdcHtml.includes('href="../../../data/flows-usdc.csv"') && flowsHtml.includes('aria-current="page">ALGO</a>'), 'the USDC page, with the reserve named and a switch between the two');
assert(otherHtml.includes('<h2>Large USDC transfers</h2>') && otherHtml.includes('large USDC transfer') && (await readFile(`${dir}/site/data/flows-usdc.csv`, 'utf8')).startsWith('time,round,usdc,from') && (await readFile(`${dir}/site/account/${RESERVE}/index.html`, 'utf8')).includes('sent 2M USDC in transfers of 100,000 USDC or more'), 'account pages list large USDC transfers; USDC downloads');
assert((await readFile(`${dir}/site/methodology/index.html`, 'utf8')).includes('<h2>Ways to stake</h2>') && (await readFile(`${dir}/site/methodology/index.html`, 'utf8')).includes('app (1134695678)'), 'the method explains the ways to stake');
// Links point at folders, not their index.html (GitHub Pages serves both); the home page links to itself as ./
for (const file of ['index.html', 'stake/index.html', 'flows/usdc/index.html', `account/${OTHER}/index.html`, '404.html', 'methodology/index.html']) {
  const html = await readFile(`${dir}/site/${file}`, 'utf8');
  assert(!/href="[^"]*index\.html/.test(html) && html.includes('aria-label="Main"><a href="'), `${file} links to folders`);
}
assert((await readFile(`${dir}/site/index.html`, 'utf8')).includes('<a class="brand" href="./"'), 'the home page links to itself');
{
  const home = await readFile(`${dir}/site/index.html`, 'utf8');
}
// Every page carries the commit it was built from, and data/version.json names it, for the update notice.
const build = process.env.GITHUB_SHA.slice(0, 12);
assert(new RegExp(`<body(?: data-algo-usd="[\\d.]+")? data-build="${build}" data-generated="[^"]+" data-root="">`).test(await readFile(`${dir}/site/index.html`, 'utf8')) && new RegExp(`<body(?: data-algo-usd="[\\d.]+")? data-build="${build}" data-generated="[^"]+" data-root="../">`).test(stakeHtmlReti) && v1Html.includes(`data-root="../../../"`), 'pages carry their build and their way to the site root');
assert(JSON.parse(await readFile(`${dir}/site/data/version.json`, 'utf8')).build === build && (await readFile(`${dir}/site/assets/app.js`, 'utf8')).includes('A new version of ALGO Tables is ready.'), 'the version file and the update notice');
assert(accountsHtml.includes('<span class="muted sub">app <a href="https://lora.algokit.io/mainnet/application/600">600</a>'), "an app's account links its project and the app itself");
const accountsCsv = await readFile(`${dir}/site/data/accounts.csv`, 'utf8');
assert(accountsCsv.includes('Exchange: Ex<change> (label from Testsource)') && accountsCsv.includes('app 600 (Test <DEX>)') && !accountsCsv.includes('undefined'), `the Accounts CSV says what each account is: ${accountsCsv.split('\n').slice(1, 5).join(' | ')}`);
assert(/Testsource labels this account as Ex&lt;change&gt; \(an exchange\)/.test(whaleHtml) && /Source: Testsource(&#39;|')s list/.test(whaleHtml), 'the account page explains its label and names the source');
const labelledHtml = await readFile(`${dir}/site/account/${proposers[2]}/index.html`, 'utf8');
assert(stakeHtml.includes(`>Algorand</a><span class="addr muted sub">${proposers[2].slice(0, 5)}`) && labelledHtml.includes('<h1>Algorand</h1>') && labelledHtml.includes('Algorand account, labelled by Testsource'), 'a labelled proposer shows its label on Stake and its page');
// Search: every page has the box, and the index lists everything with a page.
for (const w of ['2y', '3y', '5y', 'all']) assert(await readFile(`${dir}/site/flows/${w}/index.html`, 'utf8').then((h) => h.includes('Only kept for the last year.') && h.includes('class="windows"') && h.includes('Who sent the most')), `a Flows page exists for ${w}`);
assert(await readFile(`${dir}/site/flows/1y/index.html`, 'utf8').then((h) => h.includes('Who sent the most, last year') && h.includes('aria-current="page">1y</a>')), 'a Flows page exists for 1y');
assert(await readFile(`${dir}/site/flows/all/index.html`, "utf8").then((h) => /\d{4}\/\d\d\/\d\d \d\d:\d\d/.test(h)), "long Flows windows show the year");
assert(await readFile(`${dir}/site/flows/7d/index.html`, "utf8").then((h) => !/\d{4}\/\d\d\/\d\d \d\d:\d\d/.test(h)), "short Flows windows leave the year out");
const searchIndex = JSON.parse(await readFile(`${dir}/site/data/search.json`, 'utf8'));
assert(searchIndex.accounts.some(([a, n]) => a === proposers[1] && n === 'test<script>.algo') && searchIndex.accounts.some(([a, n]) => a === proposers[2] && n === 'Algorand') && searchIndex.accounts.some(([a]) => a === WHALE) && searchIndex.accounts.length === new Set(searchIndex.accounts.map(([a]) => a)).size, 'the search index lists every account page once');
assert(JSON.stringify(searchIndex.tokens.find(([id]) => id === 100)) === JSON.stringify([100, 'Test <b>Coin</b>', 'TST', 2]) && searchIndex.projects.some(([slug]) => slug === 'test-dex') && searchIndex.apps.some(([id, , slug]) => id === 600 && slug === 'test-dex'), `the search index lists tokens, projects and apps: ${JSON.stringify(searchIndex.tokens)}`);
assert(token100.includes('<div class="site-search" role="search" data-root="../../">') && (await readFile(`${dir}/site/index.html`, 'utf8')).includes('data-root=""') && (await readFile(`${dir}/site/lookup/index.html`, 'utf8')).includes('id="lookup"'), 'every page has the search box, and the lookup page exists');
{
  const L = emptyBurnList();
  assert(buildBurnList(L) === null, 'no burn list until a reading exists');
  L.at = 1000; L.amounts = { 5: 300, 6: 50 }; L.assets = { 5: ['Five', 'FV', 2] };
  const b = buildBurnList(L);
  const pact = pactPrices([{ tvl_usd: '500', primary_asset: { id: 0, price: '0.1' }, secondary_asset: { id: 5, price: '2' } }, { tvl_usd: '5', primary_asset: { id: 6, price: '9' }, secondary_asset: { id: 5, price: '3' } }, { tvl_usd: '900', primary_asset: { id: 7, price: '1', is_liquidity_token: true }, secondary_asset: { id: 8, price: '1' } }]);
  assert(pact[5][0] === 2 && pact[6] === undefined && pact[7] === undefined && pact[8][1] === 450, `Pact prices: ${JSON.stringify(pact)}`);
  const tiny = tinymanPrices({ 0: { price: 0.1 }, 5: { price: 3 }, 9: { price: 0 } });
  assert(tiny[5][0] === 3 && tiny[0][0] === 0.1 && tiny[9] === undefined, `Tinyman prices: ${JSON.stringify(tiny)}`);
  const merged = mergedPrices({ at: 7, pact: { at: 7, prices: { 0: [0.2, 500], 5: [2, 500], 6: [1, 50], 7: [1, 50] } }, tinyman: { at: 7, prices: { 0: [0.1, null], 5: [3, null], 7: [4, null] }, liq: { 5: [800, 1] } } });
  assert(merged.algoUsd === 0.1 && merged.prices[5][0] === 3 && merged.prices[5][1] === 1300 && merged.prices[6][0] === 1 && merged.prices[7][0] === 1 && merged.prices[0] === undefined, `merged prices: ${JSON.stringify(merged)}`);
  const down = mergedPrices({ at: 90_000, pact: { at: 90_000, prices: { 0: [0.2, 500], 5: [2, 500] } }, tinyman: { at: 7, prices: { 0: [0.1, null], 5: [3, null] }, liq: { 5: [800, 1] } } });
  assert(down.algoUsd === 0.2 && down.prices[5][0] === 2 && down.prices[5][1] === 500, `stale Tinyman prices give way to Pact: ${JSON.stringify(down)}`);
  {
    const kv = (o) => Object.entries(o).map(([k, v]) => ({ key: Buffer.from(k).toString('base64'), value: { type: 2, uint: v } }));
    const state = readPoolState({ 'apps-local-state': [{ id: VALIDATOR, 'key-value': kv({ asset_1_id: 9, asset_1_reserves: 4000, asset_2_id: 0, asset_2_reserves: 200_000_000, issued_pool_tokens: 1000 }) }] });
    assert(state.a2 === 0 && state.r2 === 200_000_000 && state.issued === 1000 && readPoolState({ 'apps-local-state': [] }) === null, 'a Tinyman V2 pool state is read');
    assert(isAlgoPool('TinymanPool2.0 TINA-ALGO', 'TMPOOL2') && isAlgoPool('TinymanPool2.0 ALGO-Fish', 'TMPOOL2') && !isAlgoPool('TinymanPool2.0 ICPALGO-LLAME', 'TMPOOL2') && !isAlgoPool('TinymanPool2.0 ALGO-X', 'TM1POOL'), 'ALGO-paired liquidity tokens are recognised');
    const L2 = { at: 1000, amounts: { 5: 100, 6: 50 }, assets: { 5: ['TinymanPool2.0 TINA-ALGO', 'TMPOOL2', 0], 6: ['Six', 'SIX', 0] } };
    const BP = buildBurnPools({ algo: { at: 1, micro: 7_000_000 }, pools: { 5: { at: 1, addr: 'A', a1: 9, r1: 4000, a2: 0, r2: 200_000_000, issued: 1000 } } }, L2);
    assert(BP.balanceAlgo === 7 && Math.abs(BP.inPools - 20) < 1e-9 && BP.lps[0].share === 0.1, `burn pools: ${JSON.stringify(BP)}`);
    // Pact: LP 8 (1000 issued, 400 burned, $200 in it): $80 share, half in ALGO at $0.1 = 400 ALGO and $40 of token 9 at $0.01 = 4000 (2 decimals)
    const BP2 = buildBurnPools({ algo: { at: 1, micro: 7_000_000 }, pools: {} }, { amounts: { 8: 400 } }, { 8: [1000, 200, 0, 0.1, 6, 9, 0.01, 2] });
    assert(Math.abs(BP2.inPools - 400) < 1e-9 && BP2.lps[0].sides[1][1] === 400_000 && BP2.lps[0].share === 0.4, `Pact burn pools: ${JSON.stringify(BP2)}`);
    const L3 = { at: 1000, amounts: { 9: 100_00, 8: 400 }, assets: { 9: ['Nine', 'NN', 2], 8: ['Pact LP', 'PLP', 6] } };
    const listP = buildBurnList(L3, null, BP2);
    const nine = listP.rows.find((r) => r[0] === 9);
    assert(Math.abs(nine[4] - 4100) < 1e-9 && nine[9].held === 100 && nine[9].pools === 4000 && listP.rows.find((r) => r[0] === 0)[4] === 407, `a token adds its share of burned pools: ${JSON.stringify(listP.rows)}`);
    const withAlgo = buildBurnList(L2, null, BP, 1000);
    const algoRow = withAlgo.rows.find((r) => r[0] === 0);
    assert(!withAlgo.rows.some((r) => r[0] === 5) && withAlgo.liquidityTokens === 1, 'a burned liquidity token has no row of its own, only a count');
    assert(algoRow[4] === 27 && algoRow[7] === 27 && withAlgo.valueAlgo === 27, `ALGO row counts its balance and the pools: ${JSON.stringify(withAlgo.rows)}`);
    assert(algoRow[10] === 1000 && listP.rows.every((r) => r.length >= 11 && r[10] === null || r[10] > 0), "each burn row carries the token total supply for the percent column, ALGO from the network total");
  }
  {
    // daily history: nothing until every Tinyman pool has been read, then one entry a day, replaced within the day
    const H = { amounts: { 5: 10 }, assets: { 5: ['LP', 'TMPOOL2', 6] } };
    assert(!poolsComplete({ pools: {} }, H) && poolsComplete({ pools: { 5: { at: 1 } } }, H), 'pools are complete once each Tinyman pool has a reading');
    const snap = { rows: [[0, 'Algorand', 'ALGO', 6, 1000.4]], valueAlgo: 1500.6, count: 3, priced: 2 };
    recordBurnDay(H, snap, '2026-12-10', false);
    assert(!H.history, 'no history before the pools are read');
    recordBurnDay(H, snap, '2026-12-10', true);
    recordBurnDay(H, { ...snap, valueAlgo: 1600 }, '2026-12-10', true);
    recordBurnDay(H, snap, '2026-12-11', true);
    assert(H.history.length === 2 && H.history[0].value === 1600 && H.history[0].algo === 1000, `burn history: ${JSON.stringify(H.history)}`);
  }
  const priced = buildBurnList(L, { algoUsd: 0.1, prices: { 5: [0.5, 1000], 6: [0.2, 1000] } });
  // token 6: price 2 ALGO, pool depth 10,000 ALGO, so 5,000 of the token on the other side; selling 50 yields 10000*50/5050.
  assert(priced.rows[0][0] === 5 || priced.rows[0][0] === 6, 'priced rows lead');
  const v6 = priced.rows.find((r) => r[0] === 6);
  assert(Math.abs(v6[6] - 2) < 1e-9 && Math.abs(v6[7] - (10000 * 50) / 5050) < 1e-6 && v6[8] === 10000 && priced.priced === 2, `burn list values: ${JSON.stringify(priced.rows)}`);
  assert(b.count === 2 && b.named === 1 && b.rows[0][0] === 6 && b.rows[1][4] === 3, 'burn list sorts by amount in units and counts names');
}
assert((await readFile(`${dir}/site/token/live/index.html`, 'utf8')).includes('id="tokenlive"'), 'the live token page exists');
assert(token100.includes('connect-src \'self\' https://mainnet-api.4160.nodely.io'), 'the CSP lets the lookup reach Nodely');
// Chain links go to Lora; no page links to other explorers or portfolio trackers.
const pages = (await readdir(`${dir}/site`, { recursive: true })).filter((f) => f.endsWith('.html'));
for (const f of pages) {
  const html = await readFile(`${dir}/site/${f}`, 'utf8');
  assert(!/allo\.info|explorer\.perawallet|asastats/i.test(html), `${f} links only to Lora for chain data`);
  assert(!/perawallet\.app/i.test(html) || /class="promo" href="https:\/\/perawallet\.app\//.test(html), `${f}: the Pera Wallet link is only the oval in the header bar`);
}
const windowTable = (html) => html.match(/<table id="windows"[\s\S]*?<\/table>/)[0];
assert(!windowTable(projectHtml).includes('<a ') && !windowTable(token100).includes('<a '), "a project's or token's window table doesn't link to the leaderboards");
const promos = JSON.parse(await readFile(new URL('../registry/promos.json', import.meta.url), 'utf8')).promos.filter((p) => p.show && p.url.startsWith('https://'));
assert((tokensHtml.match(/class="promo"/g) ?? []).length === promos.length, 'header shows exactly the promos switched on');
assert(/href="\.\.\/assets\/style\.css\?v=[0-9a-f]{10}"/.test(tokensHtml) && /assets\/app\.js\?v=[0-9a-f]{10}/.test(tokensHtml), 'asset URLs carry a content hash');
// Every kind of account page has the same live panel: a validator's, a large holder's, and the lookup's.
assert(whaleHtml.includes(`id="lookup" data-address="${WHALE}"`) && !whaleHtml.includes('data-proposer'), 'a tracked account page carries the live panel');
assert(labelledHtml.includes(`id="lookup" data-address="${proposers[2]}"`) && labelledHtml.includes('data-proposer="1"') && labelledHtml.includes('<h2>As a block proposer</h2>') && !labelledHtml.includes('<h2>The account now</h2>'), "a validator's page has the live panel before its proposer record, and no second 'account now'");
assert(/data-generated="\d{4}-/.test(tokensHtml), 'pages say when their data was made, for the countdown');
assert(token100.includes('rel="noopener sponsored"'), 'promo links are marked as sponsored');
{
  const llms = await readFile(`${dir}/site/llms.txt`, 'utf8');
  assert(llms.startsWith('# ALGO Tables'), 'llms.txt names the site first');
  assert(llms.includes('https://algotables.github.io/stake/'), 'llms.txt lists the pages');
  {
    const sm = await readFile(`${dir}/site/sitemap.xml`, 'utf8');
    const robots = await readFile(`${dir}/site/robots.txt`, 'utf8');
    assert(sm.includes('<loc>https://algotables.github.io/stake/</loc>') && !sm.includes('/watchlist/') && !sm.includes('404'), 'sitemap lists the pages worth finding and leaves out utility pages');
    assert(robots.includes('Sitemap: https://algotables.github.io/sitemap.xml'), 'robots.txt points to the sitemap');
    const stakeHtml = await readFile(`${dir}/site/stake/index.html`, 'utf8');
    assert(stakeHtml.includes('<link rel="canonical" href="https://algotables.github.io/stake/">'), 'pages name their own canonical address');
  }
  assert(llms.includes('https://algotables.github.io/data/'), 'llms.txt points at the data files');
  assert(!/undefined|NaN/.test(llms), 'llms.txt has no undefined or NaN');
}
{
  const pl = JSON.parse(await readFile(`${dir}/site/data/pool-lps.json`, 'utf8'));
  assert(pl.pools && typeof pl.pools === 'object', 'the pool-to-liquidity-token file is written');
  const { checkPage, internalLinks } = await import('./smoke.mjs');
  assert(checkPage('<h1>x</h1><table><tbody><tr><td>Infinity of Anarchy</td></tr></tbody></table>').length === 0, 'a token named Infinity is not a broken number');
  assert(checkPage('<h1>x</h1><p>$Infinity</p>').length === 1 && checkPage('<h1>x</h1><table><tbody><tr><td>Infinity</td></tr></tbody></table>').length === 1 && checkPage('<h1>x</h1><p>Infinity%</p>').length === 1, 'Infinity in a number position is flagged');
  assert(checkPage('<h1>x</h1><p>NaN</p>').length === 1 && checkPage('<h1>x</h1><script>var a = undefined</script>').length === 0 && checkPage('<h1>x</h1><table id="t"><tbody></tbody></table>')[0].includes('empty') && checkPage('<p>no heading</p>')[0].includes('heading'), 'the live smoke check spots NaN, empty tables and missing headings, and ignores scripts');
  assert(internalLinks('<a href="../a/">a</a><a href="https://example.com/">b</a><a href="/b/#x">c</a>', 'https://algotables.github.io/x/y/').join() === 'https://algotables.github.io/x/a/,https://algotables.github.io/b/', 'the smoke check follows only same-site links');
  // And it passes every page the test build wrote.
  const bad = [];
  for (const f of ['index.html', 'stake/index.html', 'earn/index.html', 'markets/index.html', 'watchlist/index.html', 'about/index.html']) {
    const html = await readFile(`${dir}/site/${f}`, 'utf8').catch(() => null);
    if (html) for (const p of checkPage(html)) bad.push(`${f} ${p}`);
  }
  assert(bad.length === 0, `built pages pass the smoke check: ${bad.join('; ')}`);
}
{
  const cmp = await readFile(`${dir}/site/tokens/compare/index.html`, 'utf8').catch(() => '');
  const tp = await readFile(`${dir}/site/token/100/index.html`, 'utf8');
  assert(tp.includes('<h3>Active wallets</h3>') && /aria-label="Active wallets each day, last \d+ days"/.test(tp), 'a token page charts active wallets under its transfers');
  assert(cmp.includes('id="tcompare"') && cmp.includes('Compare tokens') && tp.includes('tokens/compare/?a=100') && (await readFile(`${dir}/site/tokens/index.html`, 'utf8')).includes('tokens/compare/'), 'the token compare page exists and the Tokens page and token pages link to it');
}
assert(token100.includes('held at the burn address'), 'a token page says what is held at the burn address (and what is inside burned liquidity tokens, when there are any)');
assert(JSON.stringify(gateRows([['200', '9', '1.5', '2', '1', '1.2', '5', true], ['100', '9', '1.1', '1.3', '1.0', '1.0', '5', true], ['300', '9', '0', '0', '0', '0', '0', true]])) === JSON.stringify([[100, 1.0, 1.3, 1.1, 9], [200, 1, 2, 1.5, 9]]) && gateRows({ label: 'INVALID_CURRENCY_PAIR' }).length === 0, "Gate.io's daily candles become [time, low, high, close], oldest first, and an error body gives none");
readerChecks(assert);
await ownChecks(assert);
assert(table('b', [{ key: 'go', label: '' }], [{ go: 1 }]).includes('<th scope="col" class="pin"></th>'), 'a column with no title has no sort arrows');
{
  const { longWindow } = await import('./activity.mjs');
  const c = longWindow({ days: {}, arch: { months: { '2019-06': { m: (1 << 20) - 1, c: {}, o: [0, 0] } } } }, '2019-06-30', Infinity).coverage;
  assert(c.of === 20 && c.complete && c.from === '2019-06-11', 'All counts from the first block, so no days before it are reported missing');
}
console.log('all checks passed; output in', dir);

// Long windows for tokens: days past the year fold into months and the 2y, 3y, 5y and All windows add them to the year's.
{
  const { foldDay, isFolded, longWindow, monthlySeries } = await import('./activity.mjs');
  const { firstRoundOn, tokenArchiveDone, pruneTokenDays } = await import('./tokens.mjs');
  const TL = emptyTokens();
  const y = addDays(today, -1);
  const older = addDays(today, -400);
  const oldest = addDays(today, -1000);
  TL.days[y] = { 7: [10, 4] };
  TL.days[addDays(today, -366)] = { 7: [3, 2], 8: [1, 1] }; // just past the year: leaves the daily map on prune
  foldDay(TL, older, { 7: [100, 20], 9: [5, 5] });
  foldDay(TL, older, { 7: [999, 99] }); // a day folds once
  foldDay(TL, oldest, { 7: [1_000, 40] });
  assert(isFolded(TL, older) && !isFolded(TL, addDays(older, 1)), 'a folded day is remembered');
  pruneTokenDays(TL, today);
  assert(!TL.days[addDays(today, -366)] && isFolded(TL, addDays(today, -366)), 'a day leaving the year folds into its month');
  const long = longWindow(TL, y, 1826);
  assert(long.counts[7] === 10 + 3 + 100 + 1_000 && long.counts[9] === 5 && long.counts[8] === 1, `a long window adds the months to the year: ${JSON.stringify(long.counts)}`);
  assert(long.coverage.days === 1 + 1 + 1 + 1 && !long.coverage.complete, `its coverage counts the days it has: ${JSON.stringify(long.coverage)}`);
  const two = longWindow(TL, y, 730);
  assert(two.counts[7] === 10 + 3 + 100 && !('1000' in two.counts) && two.counts[7] < long.counts[7], `2y leaves out months before it: ${JSON.stringify(two.counts)}`);
  const months = monthlySeries(TL);
  assert(months.some((m) => m.month === older.slice(0, 7) && m.n >= 105), `the monthly series covers folded months: ${JSON.stringify(months)}`);
  // A month keeps its busiest items; the rest still count towards its total.
  const big = emptyTokens();
  const crowd = Object.fromEntries(Array.from({ length: 5_000 }, (_, i) => [i + 1, [5_000 - i, 1]]));
  foldDay(big, older, crowd);
  const kept = Object.keys(big.arch.months[older.slice(0, 7)].c).length;
  const total = Object.values(big.arch.months[older.slice(0, 7)].c).reduce((s, [n]) => s + n, big.arch.months[older.slice(0, 7)].o[0]);
  assert(kept === 3_000 && total === 5_000 * 5_001 / 2, `a month keeps 3,000 items and its whole total: ${kept} ${total}`);
  // The first round of a day, found from block times at 3 seconds a block.
  const t0 = 1_600_000_000;
  const timeOf = async (r) => t0 + r * 3;
  const day = utcDay(t0 + 1_000_000 * 3 + 50_000);
  const target = Date.parse(`${day}T00:00:00Z`) / 1000;
  const first = await firstRoundOn(day, Math.ceil((target + 86_400 - t0) / 3), timeOf);
  assert(t0 + first * 3 >= target && t0 + (first - 1) * 3 < target, `the first round of a day is found: ${first}`);
  assert(!tokenArchiveDone(TL, today), 'the archive is not done while days are missing');
}

// Long windows for apps: days past the year fold into months with their projects, and 2y, 3y, 5y and All add them.
{
  const { foldAppDay, foldAppPart, appArchiveDone, buildApps: build } = await import('./apps.mjs');
  const { isFolded } = await import('./activity.mjs');
  const AL = emptyApps();
  AL.start = addDays(today, -3);
  AL.last = Math.floor(Date.now() / 1000);
  AL.fwd = 1;
  const y = addDays(today, -1);
  AL.days[y] = { 500: [10, 4] };
  AL.projectDays[y] = { 'name:Year DEX': [10, 4, 1] };
  AL.totals[y] = [10, 1, 1];
  const older = addDays(today, -500);
  foldAppDay(AL, older, { 500: [40, 8], 777: [2, 1] }, { 'name:Year DEX': [40, 8, 1], [`app:777`]: [2, 1, 1] }, 42);
  foldAppDay(AL, older, { 500: [999, 99] }, { 'name:Year DEX': [999, 99, 1] }, 999); // a day folds once
  const part = { day: addDays(today, -900), count: { 500: 5, 888: 1 }, wallets: { 500: { WALLETAAAA: 1, WALLETBBBB: 1 }, 888: { WALLETAAAA: 1 } } };
  foldAppPart(AL, part);
  assert(isFolded(AL, older) && isFolded(AL, part.day) && !appArchiveDone(AL, today), 'folded app days are remembered');
  const built = build(AL, today);
  const two = built.windows['2y'];
  const all = built.windows.all;
  assert(two.total === 10 + 42 && all.total === 10 + 42 + 6, `a long window adds the months' totals: ${two.total} ${all.total}`);
  assert(all.appRows.find((r) => r.id === 500)?.calls === 10 + 40 + 5 && two.appRows.find((r) => r.id === 500)?.calls === 50, `an app's calls add up across the months: ${JSON.stringify(all.appRows)}`);
  assert(all.projects >= 2 && built.monthly.length >= 2 && all.coverage.days === 3 && !all.coverage.complete, `its projects, months and coverage: ${JSON.stringify([all.projects, built.monthly, all.coverage])}`);
}

{
  const home = await readFile(`${dir}/site/index.html`, 'utf8');
  assert(home.includes('Algorand today') && home.includes('class="explore"') && !home.includes('Done well elsewhere') && home.includes('foot-live') && home.includes('algotables.algo'), 'home: Explore grid, today band, new footer, no Done well elsewhere');
}

{
  const f = JSON.parse(await readFile(`${dir}/site/data/folks-loans.json`, 'utf8'));
  assert(f.loans.AAAA[0][0] === 971388781 && f.apps[971388781] === 'General', 'the Folks loans file is written by owner');
  const kv = { u: '00', c: '0'.repeat(16 * 14) + (1).toString(16).padStart(16, '0'), cb: '0'.repeat(16 * 14) + (1_000_000).toString(16).padStart(16, '0'), b: '0'.repeat(240), bb: '0'.repeat(240), l: '0'.repeat(240) };
  const pools = { 1: { asset: 0, cf: 0.8, bf: 1 } };
  const ix = { 1: { vbir: 0, vbii: 1e14, dir: 0, dii: 2e14, lu: 100 } };
  const v = valueLoan(kv, pools, ix, { 0: 1e10 }, 100);
  assert(v && v.colAssets[0][0] === 0 && v.colAssets[0][2] === 2_000_000 && v.borAssets.length === 0 && v.borrow === 0, 'a collateral-only loan is valued, with the amount of the underlying asset');
}
{
  // Every internal link and every #anchor in the built site must land on a real page and a real id, so a change can't quietly break navigation.
  const root = `${dir}/site`;
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith('.html'));
  const cache = new Map();
  const text = async (f) => (cache.has(f) ? cache.get(f) : cache.set(f, existsSync(`${root}/${f}`) ? await readFile(`${root}/${f}`, 'utf8') : null).get(f));
  const bad = [];
  let seen = 0;
  for (const f of files) {
    const html = await text(f);
    for (const m of html.matchAll(/<a [^>]*?href="([^"#?][^"]*|#[^"]+)"/g)) {
      const href = m[1].replace(/&amp;/g, '&');
      if (/^(https?:|mailto:|tel:|javascript:|\/\/|data:)/i.test(href)) continue;
      seen++;
      const [pathPart, hash] = [href.split('#')[0].split('?')[0], href.includes('#') ? href.slice(href.indexOf('#') + 1) : ''];
      const here = f.split('/').slice(0, -1);
      const parts = pathPart ? [...here, ...pathPart.split('/')] : [...here, f.split('/').pop()];
      const out = [];
      for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
      let target = out.join('/');
      if (!pathPart) target = f;
      else if (pathPart.endsWith('/') || !/\.[a-z0-9]+$/i.test(out[out.length - 1] ?? '')) target = `${target}/index.html`.replace(/^\//, '');
      if (!existsSync(`${root}/${target}`)) { bad.push(`${f} -> ${href}`); continue; }
      if (hash && target.endsWith('.html')) {
        const body = await text(target);
        if (!body.includes(`id="${hash}"`) && !body.includes(`name="${hash}"`)) bad.push(`${f} -> ${href} (no #${hash})`);
      }
    }
  }
  assert(seen > 200 && bad.length === 0, `every internal link and anchor resolves (${seen} checked); broken: ${[...new Set(bad)].slice(0, 8).join('; ')}`);
}
{
  const algo = await readFile(`${dir}/site/token/0/index.html`, 'utf8');
  const sj = JSON.parse(await readFile(`${dir}/site/data/search.json`, 'utf8'));
  const [slug, key] = Object.entries(sj.projectKeys)[0];
  const proj = await readFile(`${dir}/site/project/${slug}/index.html`, 'utf8');
  assert(algo.includes('class="star page-star" aria-label="Watchlist" data-w="m:algorand"') && proj.includes(`data-w="p:${key.replaceAll('&', '&amp;')}"`), 'pages of their own have a star beside the name, keyed like the tables\' stars');
}
{
  const { headlineProject } = await import('./render.mjs');
  const rows = [{ key: 'UNNAMED' }, { key: 'N' }];
  const long = headlineProject('5y', rows, { N: 'Named' });
  const short = headlineProject('30d', rows, { N: 'Named' });
  assert(long.row.key === 'N' && long.label === 'Most used named project' && short.row.key === 'UNNAMED' && short.label === 'Used by the most wallets', 'on the longest views the Apps headline shows the busiest named project when the top one has no name');
}
{
  const about = await readFile(`${dir}/site/about/index.html`, 'utf8');
  const wl = await readFile(`${dir}/site/watchlist/index.html`, 'utf8');
  assert(about.includes('Where the numbers come from') && about.includes('href="../methodology/"') && wl.includes('id="watchlist-out"') && wl.includes('id="watch-add"') && about.includes('href="../about/"'), 'the About and Watchlist pages exist and the footer links About');
}

// Phones: a table wider than the screen still keeps its headings in view.
{
  const [js, css] = await Promise.all(['app.js', 'style.css'].map((f) => readFile(new URL(`./assets/${f}`, import.meta.url), 'utf8')));
  assert(js.includes('window.headPinReady') && css.includes('.card:not(.fits):not(.scroll) { max-height: none; }'), 'wide tables pin their headings on phones');
}

// DeFi counts each ALGO once, and starts its daily series again when what is counted changes.
{
  const { lockedInLending } = await import('./lending.mjs');
  const { recordDefiDay, COUNTING } = await import('./defi.mjs');
  const L = { totals: {}, rows: [{ id: 0, depositsUsd: 100, borrowedUsd: 40 }, { id: 1134696561, depositsUsd: 50, borrowedUsd: 1 }] };
  assert(lockedInLending(L, [1134696561]) === 60 && lockedInLending(L) === 109 && lockedInLending(null) === null, 'a staking token lent out is not counted again');
  const D = { history: [{ day: '2026-01-01', value: 9 }] };
  recordDefiDay(D, { tvl: 7 }, '2026-01-02');
  assert(D.history.length === 1 && D.history[0].value === 7 && D.earlier.length === 1 && D.counting === COUNTING, 'old readings are set aside');
}

// Status lists every capped service, including ones not called since the count restarted.
{
  const { DAILY_CAP, loadUsage, usageRows } = await import('./lib.mjs');
  loadUsage({ day: new Date().toISOString().slice(0, 10), hosts: { 'api.wise.com': 4 } });
  const rows = usageRows();
  assert(rows.length === Object.keys(DAILY_CAP).length, 'status lists every capped service');
  assert(rows[0].host === 'api.wise.com' && rows[0].used === 4 && rows[1].used === 0, 'the called one leads and the rest show 0');
  loadUsage(null);
}

// Every outside host the collector calls must have a deliberate daily ceiling (DAILY_CAP in lib.mjs); a new host fails here until one is set.
{
  const { DAILY_CAP } = await import('./lib.mjs');
  const skip = new Set(['test.mjs', 'own.mjs', 'smoke.mjs', 'audit-currency.mjs', 'lib.mjs']);
  const missing = new Set();
  for (const f of (await readdir(new URL('.', import.meta.url))).filter((n) => n.endsWith('.mjs') && !skip.has(n))) {
    for (const line of (await readFile(new URL(f, import.meta.url), 'utf8')).split('\n')) {
      if (!/(getJSON|fetch)\(|^const [A-Z_0-9]+ = ['`]https:\/\//.test(line)) continue;
      for (const [, host] of line.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]+)/g)) {
        if (/nodely\.(io|dev)$|\.example$|example\.com$/.test(host) || ['github.com', 'hay.app', 'app.tinyman.org', 'lora.algokit.io', 'algorand.co'].includes(host)) continue; // only links people click
        if (!(host in DAILY_CAP)) missing.add(`${host} (${f})`);
      }
    }
  }
  assert(!missing.size, `every outside host has a daily ceiling; missing: ${[...missing].join(', ')}`);
}

// The repository is public and the collector may run on a self-hosted machine: the workflow must never start from a pull request or any event a stranger can trigger.
{
  const wf = await readFile(new URL('../.github/workflows/collect.yml', import.meta.url), 'utf8');
  const on = wf.slice(wf.indexOf('\non:'), wf.indexOf('\npermissions:'));
  assert(on.includes('schedule:') && on.includes('push:') && !/pull_request|issue_comment|issues:|fork:|watch:|workflow_run|repository_dispatch/.test(on), 'collect.yml starts only from the schedule, a push to our own branches and a manual run');
  assert(wf.includes('STATE_BACKUP') && wf.includes('Keep a daily copy of the state'), 'the workflow keeps a daily copy of the state when STATE_BACKUP is set');
}


// Staked HAY counts for its staker, and the staking app keeps only the rest.
{
  const info = { circulating: 1000, holders: [{ address: HAY_STAKING_ADDRESS, amount: 500 }, { address: 'B', amount: 200 }, { address: 'C', amount: 10 }] };
  const out = withStakes(info, { C: 300, D: 150, E: 1 });
  assert(out.holders.map((h) => `${h.address.slice(0, 2)}:${h.amount}`).join() === 'C:310,B:200,D:150', `staked HAY on the holder list: ${JSON.stringify(out.holders)}`);
  assert(withStakes(info, { C: 300 }).holders.find((h) => h.address === HAY_STAKING_ADDRESS).amount === 200 && withStakes(info, null) === info, 'the staking app keeps what is nobody\'s stake; nothing changes until stakers are read');
  assert(buildHayStake({ ready: false, by: { A: [1, 1] } }) === null, 'no stakes shown until every staker has been read');
}

// Pact's single-token farms are ways to earn too, from $1K.
{
  const y = buildYield({ pact: { single: [[5, 'POW', 0.2, 5000, 'POW'], [6, 'TINY', 0.9, 500, 'ALGO']] } });
  assert(y.stake.length === 1 && y.stake[0].name === 'POW' && y.stake[0].cta === 'Stake on Haystack' && y.stake[0].url === 'https://hay.app/asset/5', `Pact single farms: ${JSON.stringify(y.stake)}`);
}

// The same for another staking address (ALPHA on Alpha Arcade).
{
  const out = withStakes({ circulating: 100, holders: [{ address: 'ESCROW', amount: 90 }, { address: 'B', amount: 5 }] }, { B: 80 }, 'ESCROW');
  assert(out.holders.map((h) => `${h.address}:${h.amount}`).join() === 'B:85,ESCROW:10', `staked ALPHA on the holder list: ${JSON.stringify(out.holders)}`);
}

// Every hay.app, alphaarcade.com and lofty.ai link on every page carries its referral code, once.
for (const f of (await readdir(`${dir}/site`, { recursive: true })).filter((n) => n.endsWith('.html'))) {
  const html = await readFile(`${dir}/site/${f}`, 'utf8');
  for (const [host, key, code] of [['hay\\.app', 'ref', 'y2VlOScUU4YPHlZAI6FQI'], ['(?:www\\.)?alphaarcade\\.com', 'r', 'EBEUT3AJ'], ['(?:(?:www|amm)\\.)?lofty\\.ai', 'grsf', 'lfzyz6']]) {
    const bare = [...html.matchAll(new RegExp(`href="(https://${host}(?:[/?][^"]*)?)"`, 'g'))].map((m) => m[1]).filter((u) => (u.match(new RegExp(`[?&;]${key}=${code}`, 'g')) ?? []).length !== 1);
    assert(!bare.length, `${f}: links without the referral: ${bare.slice(0, 3)}`);
  }
}

// The daily reading takes only HAY and ALPHA, and drops no other page.
{
  const now = 1_800_000_000;
  const T = { pages: { 5: { at: now - 30 * 86400 }, 3160000000: { at: now, deep: [], act: {} } } };
  await refreshDailyPages(T, now, 0);
  assert(Object.keys(T.pages).length === 2 && T.pages[5].at === now - 30 * 86400, 'daily holder lists leave other pages alone');
}

// Every name under the share chart is a switch for a band that is drawn.
{
  const apps3 = buildApps({ ...structuredClone(AP), arch: { months: Object.fromEntries(['2025-01', '2025-02', '2025-03'].map((m) => [m, { m: 0, c: {}, o: [0, 0], t: 200_000, p: { 'name:Test <DEX>': [50_000, 1, 1] } }])) } }, today);
  const out = `${dir}/site-shares`;
  await renderSite(out, { sb, stake, apps: apps3, meta: { generatedAt: new Date().toISOString(), now: nowSec, round: S.fwd, lastTime: nowSec - 60, oldestDay: '2019-06-11' }, tokens, manifest: { ok: true } });
  const page = await readFile(`${out}/apps/index.html`, 'utf8');
  const legend = page.match(/<p class="legend" data-toggle="app-share">(.*?)<\/p>/s)[1];
  const shares = apps3.shares;
  assert(shares.ranges.every((x) => new Set(x.keys.map((k) => shares.colors[k])).size === x.keys.length), 'no two projects in a window share a colour');
  const switches = [...legend.matchAll(/<button type="button" class="item" data-s="(\d+)" data-name="[^"]+" aria-pressed="true">/g)].map((m) => m[1]);
  assert(switches.length >= 2, 'the share chart has a switch for each band');
  assert(switches.every((s) => page.includes(`data-s="${s}" data-p="`)), 'every switch has a band to hide');
  console.log('share chart switches ok');
}

// A missing DeFi part is retried hourly, not every run.
{
  const { defiSmallDue } = await import('./defi.mjs');
  const now = 1_800_000_000;
  const whole = { at: now - 7200, hay: {}, myth: { contracts: 1 }, pact: { fees: [], all: true, farms: null, single: [] }, tardly: {} };
  assert(!defiSmallDue(whole, now) && defiSmallDue(whole, now + 5 * 3600), 'whole DeFi reads wait six hours');
  assert(!defiSmallDue({ ...whole, hay: null, at: now - 900 }, now) && defiSmallDue({ ...whole, hay: null }, now), 'a missing part waits an hour');
  console.log('defi retry spacing ok');
}

// When Tinyman's prices can't be had, a recent Pact price with some depth stands in; old kept figures are listed.
{
  const { backupPrice, defiStale } = await import('./defi.mjs');
  const now = 1_800_000_000;
  const dex = { pact: { at: now - 3600, prices: { 7: [0.5, 5000], 8: [0.5, 10] } } };
  assert(backupPrice(dex, 7, now) === 0.5 && !backupPrice(dex, 8, now) && !backupPrice(dex, 7, now + 2 * 86400) && !backupPrice(null, 7, now), 'Pact price stands in only when recent and deep enough');
  const stale = defiStale({ hay: { at: now - 90000 }, pact: { at: now - 60 } }, now);
  assert(stale.length === 1 && stale[0] === 'Haystack Staking: last read 25 hours ago', 'figures over a day old are listed');
  console.log('defi backup price and stale list ok');
}

// Solana's time to final is the Alpenglow figure, not the old 13 seconds.
{
  const { FINAL_SECONDS } = await import('./compare.mjs');
  assert(FINAL_SECONDS.solana === 0.2, 'Solana time to final is the Alpenglow figure');
  console.log('Solana time to final ok');
}
