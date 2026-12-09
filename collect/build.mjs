// Turns collected state into the published tables.
import { ALGO, utcDay, addDays } from './lib.mjs';
import { stakingRates } from './staking.mjs';

const JAN_2028_END = Date.parse('2028-01-31T23:59:59Z') / 1000; // rewards are committed "through January 2028"
const BONUS_DECAY = 0.99; // the bonus drops 1% every million blocks
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);

export function dailyRows(S, today, price = {}) {
  const days = Object.keys(S.days).sort();
  const oldest = days[0];
  return days.map((day, i) => {
    const D = S.days[day];
    const prev = i > 0 ? S.days[days[i - 1]] : null;
    const chained = prev && prev.last + 1 === D.first && prev.tc1 != null && D.tc1 != null;
    return {
      date: day,
      partial: day === today || day === oldest,
      firstRound: D.first,
      lastRound: D.last,
      blocks: D.blocks,
      paidBlocks: D.paid,
      payout: D.payout / ALGO,
      fees: D.fees / ALGO,
      // In dollars at that day's ALGO price (a day before the price history, or without one, has none).
      price: price.days?.[day] ?? (day === today ? price.usd ?? null : null),
      txns: chained ? D.tc1 - prev.tc1 : (D.tc1 ?? 0) - (D.tc0 ?? 0),
      bonus: D.bonus / ALGO,
      suspensions: D.absent,
    };
  });
}

export function monthlyRows(daily) {
  const priced = (d) => (d.price != null ? d.price : null);
  const byMonth = new Map();
  for (const d of daily) {
    const key = d.date.slice(0, 7);
    const M = byMonth.get(key) ?? { month: key, days: 0, blocks: 0, paidBlocks: 0, payout: 0, fees: 0, txns: 0, bonusEnd: 0, partial: false, pricedDays: 0, payoutUsd: 0, feesUsd: 0 };
    M.days += 1;
    M.blocks += d.blocks;
    M.paidBlocks += d.paidBlocks;
    M.payout += d.payout;
    M.fees += d.fees;
    M.txns += d.txns;
    if (priced(d) != null) {
      M.pricedDays += 1;
      M.payoutUsd += d.payout * d.price;
      M.feesUsd += d.fees * d.price;
    }
    M.bonusEnd = d.bonus;
    M.partial ||= d.partial;
    byMonth.set(key, M);
  }
  const rows = [...byMonth.values()].filter((M) => M.payout > 0);
  for (const M of rows) {
    const daysInMonth = new Date(Date.UTC(Number(M.month.slice(0, 4)), Number(M.month.slice(5, 7)), 0)).getUTCDate();
    if (M.days < daysInMonth) M.partial = true;
    // Dollars only for a month whose every day has a price: a partly priced month would understate.
    if (M.pricedDays < M.days) (M.payoutUsd = null), (M.feesUsd = null);
    M.paidShare = M.blocks ? M.paidBlocks / M.blocks : null;
    M.feeShare = M.payout ? M.fees / M.payout : null;
    M.feePerTxn = M.txns ? M.fees / M.txns : null;
    M.neededFeePerTxn = M.txns ? (2 * M.payout) / M.txns : null; // proposers get 50% of fees
  }
  return rows;
}

// Our totals next to the figures the Foundation (and Blockworks) published, once our data covers the period.
function checks(reported, daily, S) {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const oldest = daily[0]?.date;
  return reported.map((r) => {
    let ours = 0;
    let covered = true;
    for (let day = r.from; day <= r.to; day = addDays(day, 1)) {
      const d = byDate.get(day);
      const beforeRewards = day < '2025-01-23';
      if (!d) {
        if (!beforeRewards) covered = false;
        continue;
      }
      // The oldest day is cut off at the floor round, which is before rewards began, so it still counts once history is complete.
      if (d.partial && !(day === oldest && S.back <= S.floor)) covered = false;
      ours += d.payout;
    }
    return { ...r, ours: covered ? ours : null, diff: covered ? (ours - r.algo) / r.algo : null };
  });
}

export function buildSecurityBudget({ S, samples, price, foundation, nowSec }) {
  const today = utcDay(nowSec);
  const daily = dailyRows(S, today, price);
  const monthly = monthlyRows(daily);
  const complete = daily.filter((d) => !d.partial);
  const w30 = complete.slice(-30);
  const w7 = complete.slice(-7);
  const blocks30 = sum(w30, 'blocks');
  const payout30 = sum(w30, 'payout');
  const fees30 = sum(w30, 'fees');
  const txns30 = sum(w30, 'txns');
  const blockTime = blocks30 ? (w30.length * 86_400) / blocks30 : null;
  const sample = samples.at(-1);
  const sink = sample?.sink != null ? sample.sink / ALGO : null;
  const drain = w7.length ? (sum(w7, 'payout') - sum(w7, 'fees')) / w7.length : null; // ALGO a day leaving the FeeSink
  const bonusNow = daily.at(-1)?.bonus ?? null;
  const blocksToEnd = blockTime ? Math.max(0, (JAN_2028_END - nowSec) / blockTime) : null;
  const feePerTxn = txns30 ? fees30 / txns30 : null;
  const neededFeePerTxn = txns30 ? (2 * payout30) / txns30 : null;
  const headline = {
    windowDays: w30.length,
    payout30,
    fees30,
    txns30,
    paidShare30: blocks30 ? sum(w30, 'paidBlocks') / blocks30 : null,
    feeShare30: payout30 ? fees30 / payout30 : null,
    feePerTxn,
    neededFeePerTxn,
    feeMultiple: feePerTxn ? neededFeePerTxn / feePerTxn : null,
    bonusNow,
    bonusAtEnd: bonusNow != null && blocksToEnd != null ? bonusNow * BONUS_DECAY ** (blocksToEnd / 1e6) : null,
    daysToEnd: Math.max(0, (JAN_2028_END - nowSec) / 86_400),
    blockTime,
    feeSink: sink,
    drainPerDay: drain,
    runwayDays: sink != null && drain > 0 ? sink / drain : null,
    onlineStake: sample ? sample.online / ALGO : null,
    payoutUsd30: w30.length && w30.every((d) => d.price != null) ? w30.reduce((t, d) => t + d.payout * d.price, 0) : null,
    priceUsd: price.usd ?? null,
    priceAt: price.at ?? null,
  };
  const holdings = foundation.holdings.map((h, i, all) => ({
    ...h,
    change: i > 0 && all[i - 1].algo != null && h.algo != null ? h.algo - all[i - 1].algo : null,
  }));
  return {
    headline,
    monthly,
    daily,
    topups: S.topups.map((t) => ({ date: utcDay(t.t), round: t.round, sinceRound: t.sinceRound, algo: t.algo })),
    holdings,
    checks: checks(foundation.reported, daily, S),
  };
}

export function buildStake({ S, accounts, names, samples, nowSec, blockTime }) {
  const today = utcDay(nowSec);
  const sample = samples.at(-1);
  const online = sample?.online ?? null;
  const span = (n) => {
    const days = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = addDays(today, -i);
      if (S.days[day]) days.push(day);
    }
    return { days, rounds: days.reduce((total, day) => total + S.days[day].blocks, 0) };
  };
  const W7 = span(7);
  const W30 = span(30);
  const W90 = span(90);
  const tally = (days) => {
    const map = new Map();
    for (const day of days) {
      for (const [address, [count, pay]] of Object.entries(S.prop[day] ?? {})) {
        const entry = map.get(address) ?? [0, 0];
        entry[0] += count;
        entry[1] += pay;
        map.set(address, entry);
      }
    }
    return map;
  };
  const t7 = tally(W7.days);
  const t30 = tally(W30.days);
  const t90 = tally(W90.days);
  const suspensions = new Map();
  for (const day of W90.days) {
    for (const [address, n] of Object.entries(S.absent[day] ?? {})) suspensions.set(address, (suspensions.get(address) ?? 0) + n);
  }
  const blocks30 = W30.rounds;
  const rows = [...t90.keys()].map((address) => {
    const acct = accounts[address];
    const stake = acct ? (acct.status === 'Online' ? acct.amount : 0) : null;
    const expected30 = stake && online ? (blocks30 * stake) / online : null;
    const b30 = t30.get(address)?.[0] ?? 0;
    // algod's last-proposed is from its account check every 6 hours; the block headers are at most a run old.
    const lastProposed = Math.max(acct?.lastProposed ?? 0, S.last?.[address] ?? 0) || null;
    return {
      address,
      name: names[address]?.name ?? null,
      stake: stake != null ? stake / ALGO : null,
      status: acct?.status ?? null,
      eligible: acct ? acct.eligible : null,
      blocks7: t7.get(address)?.[0] ?? 0,
      blocks30: b30,
      blocks90: t90.get(address)?.[0] ?? 0,
      expected30,
      ratio30: expected30 != null && expected30 >= 5 ? b30 / expected30 : null,
      payout30: (t30.get(address)?.[1] ?? 0) / ALGO,
      lastProposed,
      hoursSinceProposal: lastProposed != null && blockTime ? ((S.fwd - lastProposed) * blockTime) / 3600 : null,
      suspensions90: suspensions.get(address) ?? 0,
    };
  });
  rows.sort((a, b) => (b.stake ?? -1) - (a.stake ?? -1) || b.blocks90 - a.blocks90);
  const onlineStakes = rows.filter((r) => r.stake > 0).map((r) => r.stake * ALGO).sort((a, b) => b - a);
  let running = 0;
  let thirdCount = null;
  for (let i = 0; i < onlineStakes.length; i++) {
    running += onlineStakes[i];
    if (online && running >= online / 3) {
      thirdCount = i + 1;
      break;
    }
  }
  const paid30 = W30.days.reduce((total, day) => total + S.days[day].paid, 0);

  const summary = {
    windowDays: { d7: W7.days.length, d30: W30.days.length, d90: W90.days.length },
    onlineStake: online != null ? online / ALGO : null,
    knownOnlineStake: onlineStakes.reduce((a, b) => a + b, 0) / ALGO,
    proposers90: rows.length,
    proposers30: rows.filter((r) => r.blocks30 > 0).length,
    eligibleOnline: rows.filter((r) => r.stake > 0 && r.eligible).length,
    online: rows.filter((r) => r.stake > 0).length,
    thirdCount,
    unpaidShare30: blocks30 ? 1 - paid30 / blocks30 : null,
    rounds30: blocks30,
    paidBlocks30: paid30,
    payout30: W30.days.reduce((total, day) => total + S.days[day].payout, 0) / ALGO,
    suspensions90: [...suspensions.values()].reduce((a, b) => a + b, 0),
    accountsRefreshed: rows.filter((r) => r.status != null).length,
  };
  // What an account taking rewards earned on average over the 30 days, as a yearly rate.
  const { yearRounds, base } = stakingRates({ summary }, blockTime);
  summary.yearly = base;

  // A page for every account in the table: its days, its windows, and what algod says about it now.
  // Rounds become times at the recent average block time, so future rounds (key expiry) are estimates.
  const roundTime = (round) => (round && blockTime ? Math.round(S.lastTime + (round - S.fwd) * blockTime) : null);
  const spans = { '7d': [W7, t7], '30d': [W30, t30], '90d': [W90, t90] };
  const pages = rows.map((r, i) => {
    const acct = accounts[r.address];
    const micro = r.stake > 0 ? r.stake * ALGO : null;
    // How long its node has been quiet, and the chance a working node with its stake would be: (1 - share)^rounds.
    // The protocol counts a heartbeat like a block when it judges an account absent, so the gap runs from the
    // later of the two. Going online sets the heartbeat a little ahead, so a node that just came online isn't quiet.
    const seen = Math.max(r.lastProposed ?? 0, acct?.lastHeartbeat ?? 0);
    // An account the headers haven't seen propose, and algod last read before they began keeping last blocks,
    // may have proposed since: its gap isn't known yet.
    const known = S.last?.[r.address] != null || (acct?.at ?? 0) >= (S.lastSince ?? 0);
    const quiet = known && micro && online && r.status === 'Online' && seen && S.fwd > seen
      ? { rounds: S.fwd - seen, seconds: blockTime ? (S.fwd - seen) * blockTime : null, chance: Math.exp((S.fwd - seen) * Math.log1p(-micro / online)) }
      : null;
    const windows = Object.fromEntries(Object.entries(spans).map(([w, [W, t]]) => {
      const expected = micro && online ? (W.rounds * micro) / online : null;
      const blocks = t.get(r.address)?.[0] ?? 0;
      const payout = (t.get(r.address)?.[1] ?? 0) / ALGO;
      return [w, {
        days: W.days.length,
        blocks,
        expected,
        ratio: expected != null && expected >= 5 ? blocks / expected : null,
        payout,
        // Pay as a yearly rate on its stake now, scaled from the window's rounds to a year's, as on Stake.
        yearly: r.eligible !== false && micro && yearRounds && W.rounds ? (payout / r.stake) * (yearRounds / W.rounds) : null,
        suspensions: W.days.reduce((n, day) => n + (S.absent[day]?.[r.address] ?? 0), 0),
      }];
    }));
    return {
      address: r.address,
      name: r.name,
      rank: micro ? i + 1 : null,
      stake: r.stake,
      share: micro && online ? micro / online : null,
      status: r.status,
      eligible: r.eligible,
      checkedAt: acct?.at ?? null,
      lastProposed: r.lastProposed,
      lastProposedAt: roundTime(r.lastProposed),
      lastHeartbeat: acct?.lastHeartbeat || null,
      lastHeartbeatAt: roundTime(acct?.lastHeartbeat),
      keyLast: acct?.voteLast || null,
      keyLastAt: roundTime(acct?.voteLast),
      // Its stake predicts a block every online ÷ stake rounds.
      every: micro && online && blockTime ? (blockTime * online) / micro : null,
      quiet,
      averageYearly: summary.yearly,
      windows,
      daily: W90.days.map((day) => {
        const [blocks, pay] = S.prop[day]?.[r.address] ?? [0, 0];
        return { day, blocks, payout: pay / ALGO, suspensions: S.absent[day]?.[r.address] ?? 0, ...(day === today ? { partial: true } : {}) };
      }),
    };
  });
  return { summary, rows, round: S.fwd, pages };
}
