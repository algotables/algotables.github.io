// Checks for the reader, called from collect/test.mjs: blocks in algod's own format (as seen on mainnet) go through the
// adapter and the collector's counting functions, and come out as the numbers the indexer's shape would give.
import { gunzipSync } from 'node:zlib';
import { rootsOf } from './adapt.mjs';
import { DayPart, Makers, packDay } from './fold.mjs';
import { appAddress } from '../collect/apps.mjs';
import { isFalcon } from '../collect/quantum.mjs';

const A = (c) => c.repeat(58);
const TS = 1_790_000_000;
const block1 = {
  ts: TS,
  txns: [
    { hgi: true, sig: 'x', txn: { type: 'pay', snd: A('A'), rcv: A('B'), amt: 5, fee: 1000 } },
    { hgi: true, sig: 'x', txn: { type: 'axfer', snd: A('A'), arcv: A('B'), xaid: 31566704, aamt: 100 } },
    { sig: 'x', txn: { type: 'axfer', snd: A('C'), arcv: A('C'), xaid: 31566704 } }, // an opt-in: not a transfer
    { sig: 'x', txn: { type: 'appl', snd: A('D'), apid: 777 }, dt: { itx: [{ aca: 58, txn: { type: 'axfer', snd: A('E'), arcv: A('F'), aclose: A('F'), xaid: 31566704 } }, { apid: 888, txn: { type: 'appl', snd: A('E'), apan: 5, apap: 'BoEB' } }] } },
    { sig: 'x', apid: 999, txn: { type: 'appl', snd: A('G'), apap: 'BoEB' } },
    { pqsig: { pk: 'k', sch: 'ZjE=', sig: 's', slt: 1 }, sgnr: A('H'), txn: { type: 'axfer', snd: A('I'), arcv: A('J'), xaid: 5, aamt: 1 } },
  ],
};
const block2 = { ts: TS + 3, txns: [{ sig: 'x', txn: { type: 'appl', snd: A('H'), apid: 999 }, dt: { itx: [{ apid: 1000, txn: { type: 'appl', snd: appAddress(999), apap: 'BoEB' } }] } }] };

export function readerChecks(assert) {
  const roots = rootsOf(block1);
  assert(roots.length === 6 && roots[1]['asset-transfer-transaction']['asset-id'] === 31566704 && roots[1]['round-time'] === TS, 'the reader turns a block\'s transactions into the indexer shape, with the block time');
  assert(roots[3]['inner-txns'][0]['asset-transfer-transaction']['close-amount'] === 58 && roots[3]['inner-txns'][0]['asset-transfer-transaction']['close-to'] === A('F'), 'an inner asset close carries its amount and receiver');
  assert(roots[4]['created-application-index'] === 999 && roots[4]['application-transaction']['application-id'] === 0 && roots[3]['inner-txns'][1]['application-transaction']['on-completion'] === 'delete', 'an app creation carries the id it made, and a delete says so');
  assert(roots.filter(isFalcon).length === 1 && isFalcon(roots[5]) && roots[5].sender === A('I'), 'a post-quantum signature is recognised and credited to the sender, not the signing account');

  const makers = new Makers();
  const day = new DayPart('2026-12-16');
  day.addBlock(100, roots, makers);
  day.addBlock(101, rootsOf(block2), makers);
  const file = day.finish(makers);
  assert(file.first === 100 && file.last === 101 && file.blocks === 2, 'a day file says which rounds it covers');
  assert(JSON.stringify(file.tokens['31566704']) === '[2,4]' && JSON.stringify(file.tokens['5']) === '[1,2]' && Object.keys(file.tokens).length === 2, 'tokens: transfers and wallets per token, opt-ins left out, a close counted');
  const apps = Object.fromEntries(file.apps.items.map(([id, n, w]) => [id, [n, w]]));
  assert(JSON.stringify(apps['777']) === '[2,1]' && !apps['888'] && JSON.stringify(apps['999']) === '[2,2]' && JSON.stringify(apps['1000']) === '[1,1]', 'apps: a helper made and deleted in one transaction counts for its maker; wallets are the outer signers');
  assert(makers.maker.get('999') === A('G') && !makers.maker.has('888') && makers.projectOf(1000) === A('G') && makers.projectOf(777) === 'app:777', 'makers come from creations in the blocks, a throwaway helper is not kept, and a project follows makers back to an account');
  const project = file.apps.rows.find((r) => r[0] === A('G'));
  assert(project && project[1] === 3 && project[2] === 2 && project[3] === 2 && file.apps.total.join() === '5,3,2', 'projects: calls, wallets and apps used under one maker, and the day\'s totals');
  assert(file.falcon.length === 1 && file.falcon[0][0] === A('I') && file.falcon[0][1] === TS, 'Falcon: sender and time of each post-quantum transaction');
  const back = DayPart.from(JSON.parse(JSON.stringify(day)));
  assert(JSON.stringify(back.finish(makers)) === JSON.stringify(file), 'a day saved part way and loaded again finishes the same');
  assert(JSON.parse(gunzipSync(packDay(file)).toString()).day === '2026-12-16', 'a day file is gzipped JSON');
}

// The importer: day files in a folder come into the collector's token, app and Falcon history, only where it has nothing.
export async function ownChecks(assert) {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { emptyTokens } = await import('../collect/tokens.mjs');
  const { emptyApps } = await import('../collect/apps.mjs');
  const { emptyQuantum } = await import('../collect/quantum.mjs');
  const { isFolded } = await import('../collect/activity.mjs');
  const { importOwnDays } = await import('../collect/own.mjs');
  const dir = mkdtempSync(`${tmpdir()}/own-days-`);
  const makeDay = (day) => {
    const makers = new Makers();
    const part = new DayPart(day);
    part.addBlock(100, rootsOf(block1), makers);
    part.addBlock(101, rootsOf(block2), makers);
    const file = part.finish(makers);
    writeFileSync(`${dir}/${day}.json.gz`, packDay(file));
    return file;
  };
  // The log of makers is read back in pieces smaller than a line or two, and gives the same list.
  const ids = [999, 1000, 1001, 123456789012];
  const who = 'A'.repeat(58);
  writeFileSync(`${dir}/makers.tsv`, ids.map((id) => `${id}\t${id === 1001 ? appAddress(999) : who}\n`).join(''));
  const back = new Makers();
  back.load(`${dir}/makers.tsv`, 100);
  assert(back.maker.size === 4 && ids.every((id) => back.maker.has(String(id))) && back.projectOf(1001) === who && back.at.get(appAddress(1000)) === '1000' && back.fresh.length === 0, 'the reader reads its list of makers back in pieces');
  const recent = makeDay('2026-12-01');
  makeDay('2025-01-05'); // before the year
  makeDay('2026-12-02');
  writeFileSync(`${dir}/2024-06-01.json.gz`, 'not a day file');
  const T = Object.assign(emptyTokens(), { start: '2026-12-10' });
  const A = Object.assign(emptyApps(), { start: '2026-12-10' });
  T.days['2026-12-02'] = { 99: [1, 1] }; // the collector already holds this one
  const Q = Object.assign(emptyQuantum(), { fwd: 1000, back: 102 });
  const chainDays = { '2026-12-02': { first: 5, last: 6, blocks: 2 } }; // header data that disagrees with the file
  const msg = await importOwnDays({ T, A, Q, chainDays, today: '2026-12-17', dir, startRound: 90 });
  assert(JSON.stringify(T.days['2026-12-01']) === JSON.stringify(recent.tokens) && isFolded(T, '2025-01-05'), 'own history: a day inside the year is kept as it is, an older one is folded into its month');
  assert(A.totals['2026-12-01'].join() === '5,3,2' && A.days['2026-12-01']['999'].join() === '2,2' && A.arch?.months['2025-01']?.t === 5 && isFolded(A, '2025-01-05'), 'own history: apps close the same way a day read from Nodely does');
  assert(JSON.stringify(T.days['2026-12-02']) === '{"99":[1,1]}' && !A.totals['2026-12-02'] && /2 not taken/.test(msg), 'own history: a day the collector holds is not overwritten, and a file that is not whole or does not match the headers is not taken');
  assert(Q.back === 100 && Object.values(Q.days).reduce((n, d) => n + d.tx, 0) === 1 && /1 Falcon days/.test(msg), 'own history: Falcon days just below where the backwards read has got to are counted and move it down');
  const again = await importOwnDays({ T, A, Q, chainDays, today: '2026-12-17', dir, startRound: 90 });
  assert(/0 token days, 0 app days, 0 Falcon days/.test(again), 'own history: a second pass takes nothing twice');
}
