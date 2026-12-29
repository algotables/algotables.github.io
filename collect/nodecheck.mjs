// A daily-life check of our own node, made over the same SSH link that copies its day files. Read-only: it asks
// whether the services are running, when the reader last saved, how often it restarted and how full the disks are.
// What it finds goes into data/health.json, which is public: problems are named in plain words, never with addresses.
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { promisify } from 'node:util';

export const NODE_LIMITS = { savedAgo: 30 * 60, restarts: 3, disk: 85 };

const ASK = [
  'echo algorand=$(systemctl is-active algorand)',
  'echo reader=$(systemctl is-active reader)',
  'echo restarts=$(systemctl show reader -p NRestarts --value)',
  'echo saved=$(stat -c %Y reader-out/state.json)',
  'echo now=$(date +%s)',
  'echo day=$(ls reader-out/days | tail -1 | cut -c1-10)',
  'echo disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)',
  'echo flash=$(mountpoint -q /mnt/backup && df --output=pcent /mnt/backup | tail -1 | tr -dc 0-9)',
  'echo flashjob=$(systemctl is-failed reader-backup.service)',
].join('; ');

const ssh = async (host) => (await promisify(execFile)('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, ASK], { timeout: 30_000 })).stdout;

// What the answers mean. `samples` are earlier [time, restarts] readings from the last day.
export function judgeNode(text, samples, nowSec) {
  const v = Object.fromEntries(String(text).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  const problems = [];
  const n = (k) => (v[k] ? Number(v[k]) : NaN);
  if (v.algorand !== 'active') problems.push('the Algorand node is not running');
  if (v.reader !== 'active') problems.push('the block reader is not running');
  const ago = n('now') - n('saved');
  if (!(ago <= NODE_LIMITS.savedAgo)) problems.push(Number.isFinite(ago) ? `the block reader has not saved progress for ${Math.round(ago / 60)} minutes` : 'the block reader has no saved progress');
  const restarts = n('restarts');
  const kept = samples.filter(([t]) => nowSec - t < 86400);
  if (Number.isFinite(restarts)) {
    const rose = restarts - Math.min(restarts, ...kept.map(([, r]) => r));
    if (rose >= NODE_LIMITS.restarts) problems.push(`the block reader restarted ${rose} times in the last day`);
    kept.push([nowSec, restarts]);
  }
  if (!(n('disk') < NODE_LIMITS.disk)) problems.push(`the node's disk is ${v.disk || '?'}% full`);
  if (!v.flash) problems.push('the backup flash drive is not mounted');
  else if (!(n('flash') < NODE_LIMITS.disk)) problems.push(`the backup flash drive is ${v.flash}% full`);
  if (v.flashjob === 'failed') problems.push('the flash drive backup failed');
  return { problems, newestDay: v.day || null, samples: kept };
}

const fullness = async (path) => { const s = await statfs(path); return Math.round((1 - s.bavail / s.blocks) * 100); };

// `from` is OWN_DAYS_FROM (user@host:folder/). Without it there is no node to check.
export async function checkNode({ from, kept, nowSec, ask = ssh, disk = () => fullness('/') }) {
  const host = /^([\w.-]+@[\w.-]+):/.exec(from ?? '')?.[1];
  if (!host) return null;
  let found;
  try {
    found = judgeNode(await ask(host), kept.samples ?? [], nowSec);
    kept.samples = found.samples;
  } catch {
    found = { problems: ['could not reach the node laptop'], newestDay: null };
  }
  try {
    const used = await disk();
    if (used >= NODE_LIMITS.disk) found.problems.push(`the collector's disk is ${used}% full`);
  } catch { /* nothing to report */ }
  return { checkedAt: new Date(nowSec * 1000).toISOString(), ok: !found.problems.length, problems: found.problems, newestDay: found.newestDay };
}
