import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeCorrectionBoard, createCorrectionSession, correctionFingerprint, correctionVisible } = await import(
  url(compile('it-corrections/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
const row = () => ({
  kind: 'asset',
  id: 'a1',
  label: 'Synthetic asset',
  expectedHash: 'a'.repeat(64),
  version: 0,
  canEdit: true,
  blockedReason: null,
  editableFields: ['serial', 'model', 'location', 'warrantyTo'],
  fields: { serial: 'S1', model: 'Model', location: 'Store', warrantyTo: null },
  cleanup: { entryOrigin: 'manual', provenance: 'unknown', archiveEligible: false, reasons: [], dependencyCompleteness: 'unknown' },
});
const board = () => ({
  serviceId: 'it-manual',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  scopeNotice: 'Existing company scope only',
  rows: [row()],
});
const id = '12345678-1234-4123-8123-123456789abc';
test('decoder rejects wrong owner, invented fields, malformed capability and archive readiness', () => {
  assert.equal(decodeCorrectionBoard(board(), 'u1').rows.length, 1);
  assert.throws(() => decodeCorrectionBoard({ ...board(), userId: 'u2' }, 'u1'));
  for (const patch of [
    { canEdit: 'true' },
    { editableFields: ['companyId'] },
    { fields: { companyId: 'other' } },
    { expectedHash: 'bad' },
    { cleanup: { ...row().cleanup, archiveEligible: true } },
  ])
    assert.throws(() => decodeCorrectionBoard({ ...board(), rows: [{ ...row(), ...patch }] }, 'u1'));
  assert.throws(() => decodeCorrectionBoard({ ...board(), configuration: 'setup_required' }, 'u1'));
});
test('only current ordinary IT staff sees correction surface, not observer/finance/integration roles', () => {
  for (const itRole of ['manager', 'lead', 'executive'])
    assert.equal(correctionVisible({ role: 'pwvsb_officer', department: 'it', itRole }), true);
  for (const u of [
    { role: 'director', department: 'it', itRole: 'manager' },
    { role: 'pwvsb_officer', department: 'audit' },
    { role: 'pwvsb_officer', department: 'it', itRole: 'lead', integration: {} },
  ])
    assert.equal(correctionVisible(u), false);
});
function fixture(call) {
  let pending = null;
  const calls = [],
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  const transport = async (a, i) => {
    calls.push({ a, i });
    return call
      ? call(a, i)
      : {
          serviceId: 'it-manual',
          userId: 'u1',
          requestId: i.requestId,
          kind: a === 'correctAsset' ? 'asset' : i.kind,
          terminal: 'committed',
          recordId: 'a1',
          version: 1,
        };
  };
  return {
    marker,
    calls,
    transport,
    session: createCorrectionSession(
      'u1',
      transport,
      () => {},
      marker,
      () => id,
    ),
  };
}
test('correction sends expected hash and fields only to exact correction action; receipt retires minimal marker', async () => {
  const f = fixture();
  await f.session.save('asset', { id: 'a1', expectedHash: row().expectedHash, reason: 'Correction', ...row().fields });
  assert.equal(f.calls[0].a, 'correctAsset');
  assert.equal(f.calls[0].i.expectedHash, row().expectedHash);
  assert.equal('payload' in f.calls[0].i, false);
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'done');
});
test('lost correction survives reopening and never creates a fresh operation while receipt is unknown', async () => {
  const f = fixture(async (a, i) => {
    if (a === 'correctAsset') throw Error('Lost');
    return { serviceId: 'it-manual', userId: 'u1', requestId: i.requestId, kind: 'asset', found: false };
  });
  await f.session.save('asset', {});
  await f.session.save('asset', {});
  assert.equal(f.calls.length, 1);
  f.session.dispose();
  const s = createCorrectionSession(
    'u1',
    f.transport,
    () => {},
    f.marker,
    () => id,
  );
  await s.recover();
  assert.equal(s.snapshot().phase, 'uncertain');
  assert.ok(f.marker.read());
});
test('wrong-owner receipt cannot clear marker; durable rejected correction permits corrected new attempt', async () => {
  for (const wrong of [true, false]) {
    const f = fixture(async (a, i) => ({
      serviceId: 'it-manual',
      userId: wrong ? 'other' : 'u1',
      requestId: i.requestId,
      kind: 'asset',
      terminal: 'rejected',
      recordId: null,
      version: null,
      message: 'Stale version',
    }));
    await f.session.save('asset', {});
    assert.equal(f.session.snapshot().phase, wrong ? 'uncertain' : 'editing');
    assert.equal(!!f.marker.read(), wrong);
  }
});
test('shared create marker can be reconciled or explicitly safely closed, no automatic abandon', async () => {
  const f = fixture(async (a, i) => ({
    serviceId: 'it-manual',
    userId: 'u1',
    requestId: i.requestId,
    kind: i.kind,
    terminal: 'rejected',
    recordId: null,
    version: null,
  }));
  f.marker.write({ requestId: id, kind: 'intake' });
  f.session.start();
  await f.session.save('asset', {});
  assert.equal(f.calls.length, 0);
  await f.session.cancelPending();
  assert.equal(f.calls[0].a, 'manualAbandon');
  assert.equal(f.calls[0].i.kind, 'intake');
  assert.equal(f.marker.read(), null);
});
test('changed expected hash, editable fields or owner invalidates editor admission', () => {
  const b = board(),
    r = row(),
    hash = correctionFingerprint(b, r);
  assert.notEqual(hash, correctionFingerprint(b, { ...r, expectedHash: 'b'.repeat(64) }));
  assert.notEqual(hash, correctionFingerprint(b, { ...r, editableFields: [] }));
  assert.notEqual(hash, correctionFingerprint({ ...b, userId: 'other' }, r));
});

test('cleanup decoder rejects invented provenance and untrusted dependency payloads', () => {
  for (const change of [
    { entryOrigin: 'verified_demo' },
    { provenance: 'real' },
    { reasons: ['private unexpected payload'] },
    { dependencyCompleteness: 'complete' },
  ]) {
    const b = board();
    b.rows[0].cleanup = { ...b.rows[0].cleanup, ...change };
    assert.throws(() => decodeCorrectionBoard(b, 'u1'));
  }
});
