import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url),
  core = require(process.env.PRIMA_REVIEWED_CORE_MODULE || path.resolve('packages/core/dist/index.js'));
const code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/it-manual/session.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { ManualSession } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const now = core.myt('2026-11-01', '10:00');
let counter = 0;
const uuid = () => `${String(++counter).padStart(8, '0')}-1234-4123-8123-123456789abc`;
async function fixture(actor = 'u-it-mgr') {
  const ds = core.generateDataset({ today: '2026-11-01', now }),
    store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now),
    u = await svc.user(actor);
  let pending = null;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: async (fn) => fn() };
  const transport = {
    save: async (e) =>
      svc.itAct(
        u,
        e.id
          ? 'updateGuidance'
          : { intake: 'createIntake', system: 'createSystem', guidance: 'createGuidance', asset: 'createAsset' }[e.kind],
        { ...e.payload, requestId: e.requestId, ...(e.id ? { id: e.id, expectedVersion: e.expectedVersion } : {}) },
      ),
    receipt: (requestId, kind) => svc.itAct(u, 'manualReceipt', { requestId, kind }),
    abandon: (requestId, kind) => svc.itAct(u, 'manualAbandon', { requestId, kind }),
  };
  return { ds, store, svc, u, marker, transport, session: new ManualSession(transport, marker, () => {}, uuid) };
}
test('real core pending-URL guidance and frontend committed receipt agree', async () => {
  const f = await fixture('u-it-ex1');
  const b = await f.svc.itAct(f.u, 'manualBoard', {});
  assert.equal(b.configuration, 'ready');
  assert.equal(b.canCreate, true);
  assert.equal(b.canCreateAsset, true);
  await f.session.save('guidance', {
    name: 'Synthetic pending SharePoint',
    companyId: null,
    unitLabel: '',
    siteOwnerUserId: null,
    itResponsibleId: f.u.id,
    url: null,
    nextReviewOn: null,
    jobId: null,
    note: 'Pending owner site link',
  });
  const s = f.session.snapshot();
  assert.equal(s.phase, 'done');
  assert.equal(f.marker.read(), null);
  const row = await f.store.get('itAccounts', s.receipt.recordId);
  assert.equal(row.manual.siteUrl, null);
  assert.equal(row.manual.connection, 'not_connected');
  assert.equal(row.manual.guidanceById, null);
  assert.equal(row.manual.checkedById, null);
});
test('real core intake is unlinked administrative work, not a provisioned account', async () => {
  const f = await fixture();
  await f.session.save('intake', {
    kind: 'join',
    personUserId: null,
    personName: 'Synthetic unlinked joiner',
    jobTitle: 'Synthetic role',
    companyId: null,
    unitLabel: '',
    on: '2026-11-02',
    ownerStaffId: 'u-it-ex1',
  });
  assert.equal(f.session.snapshot().phase, 'done');
  const row = await f.store.get('itOnboarding', f.session.snapshot().receipt.recordId);
  assert.equal(row.manual.personUserId, null);
  assert.equal(row.ownerId, 'unlinked');
  assert.ok(row.steps.every((s) => s.doneAt === null));
});
test('real core duplicate asset rejection is recoverable and does not invent financial records', async () => {
  const f = await fixture();
  const input = {
    tag: 'SYN-NEW-123',
    serial: 'SYN-SERIAL-123',
    kind: 'LAPTOP',
    model: 'Synthetic model',
    companyId: null,
    unitLabel: '',
    location: 'IT store',
    boughtOn: null,
    warrantyTo: null,
  };
  await f.session.save('asset', input);
  assert.equal(f.session.snapshot().phase, 'done');
  const row = await f.store.get('itAssets', f.session.snapshot().receipt.recordId);
  assert.equal(row.assignedTo, null);
  assert.equal(row.purchaseId, null);
  assert.equal(row.manual.provenance, 'existing_stock');
  const next = new ManualSession(f.transport, f.marker, () => {}, uuid);
  await next.save('asset', input);
  assert.equal(next.snapshot().phase, 'editing');
  assert.equal(next.snapshot().receipt.terminal, 'rejected');
  assert.equal(f.marker.read(), null);
  await next.save('asset', { ...input, tag: 'SYN-NEW-456', serial: 'SYN-SERIAL-456' });
  assert.equal(next.snapshot().phase, 'done');
});
test('real core evidence update returns matching versioned receipt and stale input rejects safely', async () => {
  const f = await fixture();
  await f.session.save('guidance', {
    name: 'Synthetic evidence workflow',
    companyId: null,
    unitLabel: '',
    siteOwnerUserId: null,
    itResponsibleId: 'u-it-ex1',
    url: null,
    nextReviewOn: null,
    jobId: null,
    note: 'Manual setup guidance',
  });
  const id = f.session.snapshot().receipt.recordId;
  const update = new ManualSession(f.transport, f.marker, () => {}, uuid);
  await update.save(
    'guidance',
    {
      state: 'guidance_given',
      evidence: 'Synthetic meeting reference',
      note: 'Guidance recorded, not connection test',
      nextReviewOn: null,
    },
    id,
    1,
  );
  assert.equal(update.snapshot().phase, 'done');
  assert.equal(update.snapshot().receipt.version, 2);
  const stale = new ManualSession(f.transport, f.marker, () => {}, uuid);
  await stale.save(
    'guidance',
    { state: 'guidance_given', evidence: 'Stale synthetic evidence', note: 'Stale update', nextReviewOn: null },
    id,
    1,
  );
  assert.equal(stale.snapshot().phase, 'editing');
  assert.equal(stale.snapshot().receipt.terminal, 'rejected');
  assert.match(stale.snapshot().message, /Reload/);
});

test('real core safe abandon prevents a dropped original request committing later', async () => {
  const f = await fixture();
  const original = f.transport.save;
  let delayed;
  f.transport.save = async (e) => {
    delayed = e;
    throw Error('Dropped before server');
  };
  await f.session.save('system', {
    name: 'Synthetic dropped system',
    kind: 'other',
    companyId: null,
    unitLabel: '',
    note: 'Manual record',
  });
  assert.equal(f.session.snapshot().phase, 'uncertain');
  await f.session.cancelPending();
  assert.equal(f.session.snapshot().phase, 'editing');
  await assert.rejects(original(delayed), /permanently bound/);
  const result = await f.transport.receipt(delayed.requestId, 'system');
  assert.equal(result.terminal, 'rejected');
  assert.equal(result.recordId, null);
  assert.equal(
    f.ds.itAccounts.some((x) => x.name === 'Synthetic dropped system'),
    false,
  );
});
test('safe abandon returns a real committed record rather than claiming it was cancelled', async () => {
  const f = await fixture();
  const original = f.transport.save;
  f.transport.save = async (e) => {
    await original(e);
    throw Error('Lost response after commit');
  };
  await f.session.save('system', {
    name: 'Synthetic committed system',
    kind: 'other',
    companyId: null,
    unitLabel: '',
    note: 'Manual record',
  });
  await f.session.cancelPending();
  assert.equal(f.session.snapshot().phase, 'done');
  assert.equal(f.session.snapshot().receipt.terminal, 'committed');
  assert.equal(f.ds.itAccounts.filter((x) => x.name === 'Synthetic committed system').length, 1);
});
