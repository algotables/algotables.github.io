// A block from algod (GET /v2/blocks/{round}?format=json) -> the transaction shape the indexer gives and the
// collector's counting functions (eachTransfer, eachCall, isFalcon) already read. Only what they use is carried over.
// Block fields: snd sender, type, xaid/aamt/arcv/asnd/aclose (asset transfer), apid/apan (app call), and next to `txn`:
// aca (asset close amount), apid (the id an app creation made), pqsig, dt.itx (inner transactions).
const ZERO = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ';
const COMPLETION = ['noop', 'optin', 'closeout', 'clear', 'update', 'delete'];

function convert(entry, roundTime) {
  const t = entry.txn ?? {};
  const out = { sender: t.snd, 'tx-type': t.type };
  if (roundTime != null) out['round-time'] = roundTime;
  if (t.type === 'axfer') {
    const a = { 'asset-id': t.xaid, amount: t.aamt ?? 0, receiver: t.arcv ?? ZERO, 'close-amount': entry.aca ?? 0 };
    if (t.aclose) a['close-to'] = t.aclose;
    if (t.asnd) a.sender = t.asnd; // set when an asset's clawback moves it
    out['asset-transfer-transaction'] = a;
  } else if (t.type === 'appl') {
    out['application-transaction'] = { 'application-id': t.apid ?? 0, 'on-completion': COMPLETION[t.apan ?? 0] ?? 'noop' };
    if (!t.apid && entry.apid) out['created-application-index'] = entry.apid;
  }
  const inner = entry.dt?.itx;
  if (inner?.length) out['inner-txns'] = inner.map((e) => convert(e));
  if (entry.pqsig) out.signature = { pqsig: 1 };
  return out;
}

// Every root transaction of a block, with the block's time on it as the indexer does.
export const rootsOf = (block) => (block.txns ?? []).map((entry) => convert(entry, block.ts));
