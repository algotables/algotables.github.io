// History from our own node. The block reader (reader/) writes one small file per finished UTC day: the token, app and
// Falcon numbers for that day, counted from the blocks themselves. This folds those files into the collector's state,
// the same way a day read from Nodely would be, so the longer windows fill without Nodely's download allowance.
// A day is only taken where the collector doesn't already have it, and never over one it holds.
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { IDX, getJSON, addDays } from './lib.mjs';
import { GENESIS, foldDay, isFolded } from './activity.mjs';
import { TOKEN_DAYS } from './tokens.mjs';
import { DAYS } from './activity.mjs';
import { foldAppDay, projectOfApp, KEEP } from './apps.mjs';
import { addTxns } from './quantum.mjs';

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json\.gz$/;

// The files that are there, newest day first.
export function dayFiles(dir) {
  try {
    return readdirSync(dir).map((name) => DAY_FILE.exec(name)?.[1]).filter(Boolean).sort().reverse();
  } catch {
    return [];
  }
}

function readDay(dir, day) {
  try {
    const f = JSON.parse(gunzipSync(readFileSync(`${dir}/${day}.json.gz`)).toString());
    const whole = f?.v === 1 && f.day === day && Number.isInteger(f.first) && Number.isInteger(f.last) && f.blocks === f.last - f.first + 1 && f.tokens && f.apps && Array.isArray(f.falcon);
    return whole ? f : null;
  } catch {
    return null;
  }
}

// Does the file's day line up with the days the collector measured from block headers? (null where it has none.)
const agrees = (chainDays, f) => {
  const D = chainDays?.[f.day];
  return !D || (D.first === f.first && D.last === f.last);
};

// A day's apps, the way a closed day is kept in the last year: every app and project's calls and wallets, most wallets first.
function closeAppDay(A, f) {
  const projectOf = projectOfApp(A);
  const rows = new Map();
  for (const [key, calls, wallets, apps] of f.apps.rows) {
    const k = projectOf.named?.get(key) ?? key; // a maker the registry has named since: its own project now
    const r = rows.get(k) ?? [0, 0, 0];
    rows.set(k, [r[0] + calls, r[1] + wallets, r[2] + apps]);
  }
  const mostWallets = (a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0];
  A.totals[f.day] = [f.apps.total[0], f.apps.total[1], f.apps.total[2]];
  A.projectDays[f.day] = Object.fromEntries([...rows].sort(mostWallets).slice(0, KEEP));
  A.days[f.day] = Object.fromEntries(f.apps.items.slice(0, KEEP).map(([id, n, w]) => [id, [n, w]]));
}

// A day from before the year goes straight into its month. The projects past the file's list join the month's remainder.
function foldAppFile(A, f) {
  const projectOf = projectOfApp(A);
  const rows = {};
  for (const [key, calls, wallets, apps] of f.apps.rows) {
    const k = projectOf.named?.get(key) ?? key;
    rows[k] = rows[k] ? [rows[k][0] + calls, rows[k][1] + wallets, rows[k][2] + apps] : [calls, wallets, apps];
  }
  const items = Object.fromEntries(f.apps.items.slice(0, 3_000).map(([id, n, w]) => [id, [n, w]]));
  foldAppDay(A, f.day, items, rows, f.apps.total[0]);
  const rest = f.apps.rest;
  if (rest?.[3] > 0) {
    const M = A.arch.months[f.day.slice(0, 7)];
    M.po ??= [0, 0, 0];
    for (let i = 0; i < 3; i++) M.po[i] += rest[i];
  }
}

// Falcon transactions of the days below where the backwards read has got to. The day holding that round is cut at the
// time of the block there, so nothing is counted twice; every day below it is taken whole.
async function importFalcon(Q, dir, files, startRound) {
  if (!Q || Q.v !== 2 || Q.back == null || Q.cur || !startRound) return { days: 0, txns: 0 };
  let days = 0;
  let txns = 0;
  for (const day of files) {
    if (Q.back <= startRound) break;
    const f = readDay(dir, day);
    if (f && f.first >= Q.back) continue; // above where the backwards read has got to
    if (!f || f.last < Q.back - 1) break; // a day missing between this one and the frontier: leave it to the backwards read
    let part = f.falcon;
    if (f.last >= Q.back) {
      // The frontier is inside this day: count only what is older than the block there.
      const cut = (await getJSON(`${IDX}/v2/blocks/${Q.back}`, { allow: [404] }))?.timestamp;
      if (cut == null) break;
      part = part.filter(([, time]) => time < cut);
    }
    addTxns(Q, part.map(([sender, time]) => ({ sender, 'round-time': time, signature: { pqsig: 1 } })));
    txns += part.length;
    Q.back = Math.max(startRound, f.first);
    days++;
  }
  return { days, txns };
}

// One run's import. `limit` caps the files read, so a long backlog is taken over several runs.
export async function importOwnDays({ T, A, Q, chainDays, today, dir, startRound, limit = 400 }) {
  if (!dir) return 'no folder set';
  const files = dayFiles(dir);
  if (!files.length) return 'no day files yet';
  const yearStart = addDays(today, -TOKEN_DAYS);
  const appYearStart = addDays(today, -DAYS);
  let tokens = 0;
  let apps = 0;
  let mismatched = 0;
  let read = 0;
  for (const day of files) {
    if (day >= today || day < GENESIS || read >= limit) continue;
    const needTokens = T?.start != null && day < T.start && (day >= yearStart ? !T.days[day] : !isFolded(T, day));
    const needApps = A?.start != null && day < A.start && (day >= appYearStart ? !A.totals[day] : !isFolded(A, day));
    if (!needTokens && !needApps) continue;
    const f = readDay(dir, day);
    read++;
    if (!f || !agrees(chainDays, f)) {
      mismatched++;
      continue;
    }
    if (needTokens) {
      if (day >= yearStart) T.days[day] = f.tokens;
      else foldDay(T, day, f.tokens);
      if (T.part?.day === day) T.part = null;
      tokens++;
    }
    if (needApps) {
      if (day >= appYearStart) closeAppDay(A, f);
      else foldAppFile(A, f);
      if (A.part?.day === day) A.part = null;
      apps++;
    }
  }
  const falcon = await importFalcon(Q, dir, files, startRound);
  return `${files.length} day files: ${tokens} token days, ${apps} app days, ${falcon.days} Falcon days (${falcon.txns} transactions) taken${mismatched ? `, ${mismatched} not taken (not whole, or not the same rounds as the headers)` : ''}`;
}
