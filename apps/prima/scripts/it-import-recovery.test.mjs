import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/api/it-import-review-recovery.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { ReviewCreateRecovery, restorePendingReview } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const id = '11111111-1111-4111-8111-111111111111',
  owner = 'u-fauzan',
  marker = { schema: 1, ownerId: owner, requestId: id };
const payload = () => ({
  kind: 'jobs',
  parts: [{ extractionId: 'synthetic', source: { canonicalText: 'Synthetic data' }, rows: [{ fields: { title: 'Synthetic' } }] }],
});
test('request ID must be lowercase UUIDv4 and bound to exact CEO', () => {
  for (const m of [
    { ...marker, requestId: '11111111-1111-1111-1111-111111111111' },
    { ...marker, ownerId: 'other' },
    { ...marker, token: 'secret' },
  ])
    assert.throws(() => restorePendingReview(m, owner));
  assert.throws(() => restorePendingReview(marker, 'other'));
  assert(Object.isFrozen(restorePendingReview(marker, owner)));
});
test('create cannot be obtained before successful durable-marker confirmation', () => {
  const s = new ReviewCreateRecovery(marker, payload());
  assert.throws(() => s.takeCreate(owner));
  assert.throws(() => s.confirmMarkerSaved({ ...marker, requestId: '22222222-2222-4222-8222-222222222222' }, owner));
  assert.equal(s.status, 'prepared');
});
test('queued payload copied once, same request ID, one transport command only', () => {
  const p = payload(),
    s = new ReviewCreateRecovery(marker, p);
  p.parts[0].rows[0].fields.title = 'changed';
  s.confirmMarkerSaved(marker, owner);
  const command = s.takeCreate(owner);
  assert.equal(JSON.parse(command.body).parts[0].rows[0].fields.title, 'Synthetic');
  assert.equal(JSON.parse(command.body).requestId, id);
  assert.throws(() => s.takeCreate(owner));
  assert.equal(s.status, 'sending');
});
test('lost create is GET-only by same ID, no blind retry or new batch', () => {
  const s = new ReviewCreateRecovery(marker, payload());
  s.confirmMarkerSaved(marker, owner);
  s.takeCreate(owner);
  s.lostResponse();
  assert.deepEqual(s.recoveryRead(owner), { method: 'GET', path: `/api/arisha/it-import/reviews/${id}` });
  assert.throws(() => s.takeCreate(owner));
  assert.throws(() => s.recoveryRead('other'));
  assert.equal(s.status, 'uncertain');
});
test('reload needs only safe marker, restores uncertain without source or request resend', () => {
  const s = new ReviewCreateRecovery(restorePendingReview(JSON.parse(JSON.stringify(marker)), owner));
  assert.equal(s.status, 'uncertain');
  assert.equal(s.recoveryRead(owner).method, 'GET');
  assert.throws(() => s.takeCreate(owner));
  assert.deepEqual(Object.keys(s.marker).sort(), ['ownerId', 'requestId', 'schema']);
});
test('wrong response cannot unlock; network/404 leaves unresolved', () => {
  const s = new ReviewCreateRecovery(marker);
  for (const r of [
    { id: 'other', canWrite: false },
    { id, canWrite: true },
  ])
    assert.throws(() => s.acceptDecodedReview(r, owner));
  s.recoveryRead(owner);
  assert.equal(s.status, 'uncertain');
  s.acceptDecodedReview({ id, canWrite: false }, owner);
  assert.equal(s.status, 'resolved');
  assert.throws(() => s.takeCreate(owner));
  assert.throws(() => s.recoveryRead(owner));
});
test('AI request preparation refuses multi-source and over20 proposals', () => {
  for (const parts of [[], [...payload().parts, ...payload().parts], [{ rows: Array(21).fill({}) }]])
    assert.throws(() => new ReviewCreateRecovery(marker, { kind: 'jobs', parts }));
});
