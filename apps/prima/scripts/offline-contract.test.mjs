import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
function uri(path) {
  let code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  if (code.includes("'./outbox'")) code = code.replaceAll("'./outbox'", JSON.stringify(uri('../apps/web/src/offline/outbox.ts')));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
const { decodeServerLease, bindSubmission, receiptLookup, decodeOfflineReceipt } = await import(uri('../apps/web/src/offline/contract.ts'));
const owner = { tenantId: 'synthetic-tenant', userId: 'synthetic-staff' },
  id = '11111111-1111-4111-8111-111111111111';
const rawLease = {
  id: '22222222-2222-4222-8222-222222222222',
  userId: owner.userId,
  deviceLabel: 'Synthetic fixture',
  issuedAt: '2026-10-31T10:00:00Z',
  expiresAt: '2026-11-03T10:00:00Z',
};
const op = () => ({
  id,
  owner,
  schemaVersion: 1,
  payload: { kind: 'jobNote', targetId: 'synthetic-job', baseVersion: 0, fields: { note: 'Synthetic note' } },
  attempt: 0,
  state: 'queued',
});
test('server lease exact72h shape and same authenticated user only', () => {
  assert.equal(decodeServerLease(rawLease, owner).id, rawLease.id);
  for (const x of [
    { ...rawLease, userId: 'other' },
    { ...rawLease, expiresAt: '2026-11-04T10:00:00Z' },
    { ...rawLease, issuedAt: 'invalid' },
    { ...rawLease, token: 'secret' },
  ])
    assert.throws(() => decodeServerLease(x, owner));
});
test('wire envelope omits local schema/owner and accepts zero job log version,500char note', () => {
  const o = op();
  o.payload.fields.note = 'x'.repeat(500);
  const bound = bindSubmission(o, decodeServerLease(rawLease, owner), '2026-10-31T11:00:00Z');
  const body = JSON.parse(bound.body);
  assert.deepEqual(Object.keys(body).sort(), ['leaseId', 'ops']);
  assert.deepEqual(Object.keys(body.ops[0]).sort(), ['createdAt', 'kind', 'opId', 'payload']);
  assert.deepEqual(Object.keys(body.ops[0].payload).sort(), ['baseVersion', 'note', 'targetId']);
  assert.equal(body.ops[0].payload.baseVersion, 0);
  o.payload.fields.note = 'changed';
  assert.equal(JSON.parse(bound.body).ops[0].payload.note.length, 500);
  assert(Object.isFrozen(bound));
});
test('wire rejects nonUUIDoperation,501char note,negativeversion and expired capture', () => {
  for (const change of [
    (o) => (o.id = 'local-prototype-id'),
    (o) => (o.payload.fields.note = 'x'.repeat(501)),
    (o) => (o.payload.baseVersion = -1),
  ]) {
    const o = op();
    change(o);
    assert.throws(() => bindSubmission(o, decodeServerLease(rawLease, owner), '2026-10-31T11:00:00Z'));
  }
  assert.throws(() => bindSubmission(op(), decodeServerLease(rawLease, owner), rawLease.expiresAt));
});
test('original lease is immutable in bound body; receipt GET has no payload', () => {
  const bound = bindSubmission(op(), decodeServerLease(rawLease, owner), '2026-10-31T11:00:00Z');
  assert.equal(JSON.parse(bound.body).leaseId, rawLease.id);
  assert.equal(receiptLookup(bound, owner), `/api/offline/ops?opIds=${id}`);
  assert.throws(() => receiptLookup(bound, { ...owner, userId: 'other' }));
});
test('receipt decoding preserves held/error statuses rather than reporting sync success', () => {
  for (const status of ['applied', 'needs_review', 'rejected', 'discarded', 'conflict', 'error']) {
    const r = decodeOfflineReceipt(
      {
        opId: id,
        status,
        reason: status === 'error' ? 'try_again' : null,
        resultId: null,
        replayed: false,
        serverAt: '2026-10-31T11:00:00Z',
      },
      id,
    );
    assert.equal(r.status, status);
  }
  assert.throws(() => decodeOfflineReceipt([], id));
});
