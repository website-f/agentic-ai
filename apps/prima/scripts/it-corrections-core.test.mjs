import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
const core = createRequire(import.meta.url)(process.env.PRIMA_REVIEWED_CORE_MODULE || path.resolve('packages/core/dist/index.js'));
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeCorrectionBoard, createCorrectionSession } = await import(
  url(compile('it-corrections/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
const now = '2026-11-01T09:50:00Z';
let n = 60000;
const uuid = () => `11111111-1111-4111-8111-${String(++n).padStart(12, '0')}`;
function fresh() {
  const ds = core.generateDataset({ today: '2026-11-01', now }),
    u = ds.users.find((x) => x.id === 'u-it-ex1'),
    mgr = ds.users.find((x) => x.id === 'u-it-mgr');
  u.companyIds = [ds.companies[0].id];
  mgr.companyIds = [...u.companyIds];
  ds.itAssets[0].ownerId = u.companyIds[0];
  ds.itAssets[0].status = 'spare';
  const store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now);
  return { ds, u, mgr, store, svc };
}
async function board(f, u = f.u) {
  return decodeCorrectionBoard(await f.svc.itAct(u, 'correctionBoard', {}), u.id);
}
function session(f, u = f.u, lose = false) {
  let pending = null;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  return createCorrectionSession(
    u.id,
    async (a, i) => {
      const r = await f.svc.itAct(u, a, i);
      if (lose && a.startsWith('correct')) throw Error('Lost response');
      return r;
    },
    () => {},
    marker,
    uuid,
  );
}
test('actual asset correction preserves owner/tag/historical billing and recovers lost response once', async () => {
  const f = fresh(),
    r = (await board(f)).rows.find((x) => x.kind === 'asset'),
    old = f.ds.itAssets.find((x) => x.id === r.id),
    owner = old.ownerId,
    tag = old.tag,
    bills = JSON.stringify(f.ds.itRentalBills),
    s = session(f, f.u, true);
  await s.save('asset', {
    id: r.id,
    expectedHash: r.expectedHash,
    ...r.fields,
    model: 'Corrected actual model',
    reason: 'Synthetic record verification',
  });
  assert.equal(s.snapshot().phase, 'uncertain');
  await s.recover();
  assert.equal(s.snapshot().phase, 'done');
  const a = f.ds.itAssets.find((x) => x.id === r.id);
  assert.equal(a.model, 'Corrected actual model');
  assert.equal(a.ownerId, owner);
  assert.equal(a.tag, tag);
  assert.equal(JSON.stringify(f.ds.itRentalBills), bills);
  assert.equal(a.correction.version, 1);
});
test('actual reviewed system allows note only; exact unchanged name passes and attempted rename is rejected', async () => {
  const f = fresh(),
    created = await f.svc.itAct(f.u, 'createSystem', {
      requestId: uuid(),
      name: 'Synthetic system',
      kind: 'other',
      companyId: null,
      unitLabel: '',
      note: 'Old note',
    }),
    a = f.ds.itAccounts.find((x) => x.id === created.recordId);
  a.reviewedOn = '2026-10-01';
  const r = (await board(f)).rows.find((x) => x.id === a.id);
  assert.deepEqual(r.editableFields, ['note']);
  const s = session(f);
  await s.save('system', {
    id: r.id,
    expectedHash: r.expectedHash,
    ...r.fields,
    note: 'Corrected descriptive note',
    reason: 'Clarification',
  });
  assert.equal(s.snapshot().phase, 'done');
  assert.equal(f.ds.itAccounts.find((x) => x.id === a.id).name, 'Synthetic system');
  const current = (await board(f)).rows.find((x) => x.id === a.id),
    bad = session(f);
  await bad.save('system', {
    id: a.id,
    expectedHash: current.expectedHash,
    ...current.fields,
    name: 'Forbidden rename',
    reason: 'Synthetic attempt',
  });
  assert.equal(bad.snapshot().receipt.terminal, 'rejected');
});
test('actual linked intake keeps person readonly and completed checklist blocks corrections', async () => {
  const f = fresh(),
    created = await f.svc.itAct(f.mgr, 'createIntake', {
      requestId: uuid(),
      kind: 'join',
      personUserId: f.u.id,
      personName: f.u.name,
      jobTitle: f.u.title,
      companyId: null,
      unitLabel: '',
      on: '2026-11-02',
      ownerStaffId: f.u.id,
    });
  const a = f.ds.itOnboarding.find((x) => x.id === created.recordId);
  assert.ok(a);
  const r = (await board(f)).rows.find((x) => x.id === a.id);
  assert.equal(r.editableFields.includes('personName'), false);
  const s = session(f);
  await s.save('intake', { id: r.id, expectedHash: r.expectedHash, ...r.fields, on: '2026-11-03', reason: 'Agreed start date' });
  assert.equal(s.snapshot().phase, 'done');
  const current = f.ds.itOnboarding.find((x) => x.id === a.id);
  await f.svc.setItOnboardingStep(f.u, a.id, current.steps[0].key, true, 'Synthetic evidence', 0);
  const locked = (await board(f)).rows.find((x) => x.id === a.id);
  assert.equal(locked.canEdit, false);
  assert.match(locked.blockedReason, /completed/);
});
test('actual stale record returns durable rejection and off-scope company rows are not exposed', async () => {
  const f = fresh(),
    r = (await board(f)).rows.find((x) => x.kind === 'asset'),
    s = session(f);
  await s.save('asset', { id: r.id, expectedHash: r.expectedHash, ...r.fields, model: 'First correction', reason: 'Verified' });
  const stale = session(f);
  await stale.save('asset', { id: r.id, expectedHash: r.expectedHash, ...r.fields, model: 'Stale overwrite', reason: 'Old version' });
  assert.equal(stale.snapshot().receipt.terminal, 'rejected');
  f.u.companyIds = [];
  assert.equal(
    (await board(f)).rows.some((x) => x.id === r.id),
    false,
  );
});
