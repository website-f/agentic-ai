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
const { createHrSession, decodeHrBoard } = await import(
  url(
    compile('hr-it/client.ts')
      .replace("'./contract'", JSON.stringify(url(compile('hr-it/contract.ts'))))
      .replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))),
  )
);
const now = '2026-11-01T04:00:00Z',
  tenant = '11111111-1111-4111-8111-111111111111',
  oid = '22222222-2222-4222-8222-222222222222';
let n = 80000;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
function fixture() {
  const ds = core.generateDataset({ today: '2026-11-01', now }),
    company = ds.companies[0].id,
    template = ds.users.find((u) => u.role === 'pwvsb_officer');
  const make = (id, p) => {
    const u = {
      ...template,
      id,
      name: 'Synthetic ' + id,
      role: 'pwvsb_officer',
      companyIds: [company],
      department: 'ops',
      itRole: undefined,
      leadership: undefined,
      opsTier: undefined,
      personId: undefined,
      entraOid: undefined,
      integration: undefined,
      accessClosed: undefined,
      accessClosedFrom: undefined,
      ...p,
    };
    ds.users.push(u);
    return u;
  };
  const hr = make('syn-hr', { department: 'hr' }),
    staff = make('syn-staff', {}),
    cos = make('syn-cos', { leadership: 'cos' }),
    head = make('syn-head', { role: 'company_manager' }),
    admin = make('syn-admin', { department: 'hr' }),
    lead = make('syn-lead', { department: 'it', itRole: 'lead' }),
    manager = make('syn-manager', { department: 'it', itRole: 'manager' }),
    exec = make('syn-exec', { department: 'it', itRole: 'executive' }),
    other = make('syn-other', {});
  ds.hrItAuthorityMappings.push(
    {
      id: 'map-head',
      kind: 'company_head',
      companyId: company,
      userId: head.id,
      version: 1,
      active: true,
      validFrom: '2026-01-01',
      validUntil: null,
      provenance: 'Synthetic fixture',
    },
    {
      id: 'map-admin',
      kind: 'hr_administrator',
      companyId: company,
      userId: admin.id,
      version: 1,
      active: true,
      validFrom: '2026-01-01',
      validUntil: null,
      provenance: 'Synthetic fixture',
    },
  );
  const store = new core.MemoryStore(ds);
  store.hrItTrustedTenant = () => tenant;
  return { ds, company, store, svc: new core.PrimaService(store, () => now), hr, staff, cos, head, admin, lead, manager, exec, other };
}
function session(f, u, lose = false) {
  let pending = null;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  return createHrSession(
    u.id,
    async (a, i) => {
      const result = await f.svc.itAct(u, a, i);
      if (lose && a === 'hrItCreate') throw Error('Lost after commit');
      return result;
    },
    () => {},
    marker,
    uuid,
  );
}
const ref = (f) => ({ id: f.ds.hrItRequests[0].id, expectedVersion: f.ds.hrItRequests[0].version });
const create = (f) => ({
  workflow: 'onboard',
  subject: { kind: 'existing_user', id: f.staff.id },
  companyId: f.company,
  proposedRole: 'guard',
  startOn: '2026-11-02',
  reason: 'Synthetic intake',
});
async function save(f, u, kind, p) {
  const s = session(f, u);
  await s.save(kind, p);
  assert.equal(s.snapshot().phase, 'done', s.snapshot().message);
  return s.snapshot().receipt;
}
async function prepared(f) {
  await save(f, f.hr, 'request', create(f));
  await save(f, f.lead, 'technical', {
    ...ref(f),
    tenantId: tenant,
    oid,
    upnLabel: 'synthetic@example.invalid',
    evidenceRef: 'Synthetic immutable identity proposal',
    delegationId: null,
  });
  await save(f, f.hr, 'submit', ref(f));
}
test('actual core board decodes ordinary own view, mapped reviewers and pending configuration without inferred binding', async () => {
  const f = fixture();
  const b = decodeHrBoard(await f.svc.itAct(f.other, 'hrItBoard', {}), f.other.id);
  assert.deepEqual(b.requests, []);
  assert.deepEqual(b.subjects, []);
  assert.equal(b.bindingEnabled, false);
  await save(f, f.hr, 'request', create(f));
  const staff = decodeHrBoard(await f.svc.itAct(f.staff, 'hrItBoard', {}), f.staff.id);
  assert.equal(staff.requests.length, 1);
  assert.equal(staff.requests[0].can.selfDetails, true);
  assert.equal(staff.capabilities.canCreate, false);
});
test('HR→Lead→distinct CoS/head→mapped HR review agrees with frontend receipt and stays pending verification, users/grants unchanged', async () => {
  const f = fixture(),
    before = JSON.stringify({ users: f.ds.users, grants: f.ds.grants });
  await prepared(f);
  await save(f, f.cos, 'scope_review', { ...ref(f), approvalKind: 'cos', decision: 'approve', note: 'Synthetic CoS exact scope review' });
  await save(f, f.head, 'scope_review', {
    ...ref(f),
    approvalKind: 'company_head',
    decision: 'approve',
    note: 'Synthetic head exact scope review',
  });
  await save(f, f.admin, 'hr_review', { ...ref(f), note: 'Synthetic HR handoff review' });
  const b = decodeHrBoard(await f.svc.itAct(f.admin, 'hrItBoard', {}), f.admin.id);
  assert.equal(b.requests[0].derivedState, 'pending_directory_verification');
  assert.equal(b.requests[0].approvals.dual, true);
  assert.equal(b.requests[0].technicalVerification, 'unverified');
  assert.equal(JSON.stringify({ users: f.ds.users, grants: f.ds.grants }), before);
});
test('lost creation response recovers exactly once and invalid/stale review becomes durable rejected, not silent overwrite', async () => {
  const f = fixture(),
    s = session(f, f.hr, true);
  await s.save('request', create(f));
  assert.equal(s.snapshot().phase, 'uncertain');
  await s.recover();
  assert.equal(s.snapshot().phase, 'done');
  assert.equal(f.ds.hrItRequests.length, 1);
  const old = ref(f);
  await save(f, f.staff, 'self_details', { ...old, upnLabel: 'staff@example.invalid', evidenceRef: 'Synthetic own label' });
  const stale = session(f, f.hr);
  await stale.save('edit', { ...old, proposedRole: 'guard', startOn: '2026-11-02', reason: 'Old version' });
  assert.equal(stale.snapshot().phase, 'editing');
  assert.equal(stale.snapshot().receipt.terminal, 'rejected');
});
test('Manager-approved collection delegation is task-bound and cannot prepare object identity', async () => {
  const f = fixture();
  await save(f, f.hr, 'request', create(f));
  const d = await save(f, f.lead, 'delegation_request', {
    ...ref(f),
    delegateId: f.exec.id,
    task: 'collect_identity_details',
    expiresAt: '2026-11-02T04:00:00Z',
    reason: 'Synthetic bounded collection',
  });
  await save(f, f.manager, 'delegation_decision', {
    delegationId: d.recordId,
    expectedVersion: 1,
    decision: 'approve',
    note: 'Synthetic Manager review',
  });
  const b = decodeHrBoard(await f.svc.itAct(f.exec, 'hrItBoard', {}), f.exec.id);
  assert.equal(b.requests[0].can.collectDetails, true);
  assert.equal(b.requests[0].can.technical, false);
  await save(f, f.exec, 'collection', {
    ...ref(f),
    upnLabel: 'collected@example.invalid',
    evidenceRef: 'Synthetic collected label',
    delegationId: d.recordId,
  });
  assert.equal(f.ds.hrItRequests[0].technical.oid, null);
  const wrong = session(f, f.exec);
  await wrong.save('technical', {
    ...ref(f),
    tenantId: tenant,
    oid,
    upnLabel: 'collected@example.invalid',
    evidenceRef: 'Synthetic proposal',
    delegationId: d.recordId,
  });
  assert.equal(wrong.snapshot().phase, 'editing');
  assert.equal(wrong.snapshot().receipt.terminal, 'rejected');
});
test('safe abandoned unknown operation cannot later create request; current commit is never falsely cancelled', async () => {
  const f = fixture();
  let pending = null,
    delayed;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  const call = async (a, i) => {
    if (a === 'hrItCreate') {
      delayed = i;
      throw Error('Not sent');
    }
    return f.svc.itAct(f.hr, a, i);
  };
  const s = createHrSession(f.hr.id, call, () => {}, marker, uuid);
  await s.save('request', create(f));
  await s.cancelPending();
  assert.equal(s.snapshot().phase, 'editing');
  await assert.rejects(f.svc.itAct(f.hr, 'hrItCreate', delayed), /permanently bound/);
  assert.equal(f.ds.hrItRequests.length, 0);
});
test('actual authorized multi-company subject lookup preserves secondary-company intake without widening another actor', async () => {
  const f = fixture(),
    second = f.ds.companies.find((c) => c.id !== f.company).id;
  f.hr.companyIds.push(second);
  f.staff.companyIds.push(second);
  const b = decodeHrBoard(await f.svc.itAct(f.hr, 'hrItBoard', {}), f.hr.id);
  assert.ok(b.subjects.some((s) => s.id === f.staff.id && s.companyId === second));
  await save(f, f.hr, 'request', { ...create(f), companyId: second });
  assert.equal(f.ds.hrItRequests[0].companyId, second);
  const foreign = decodeHrBoard(await f.svc.itAct(f.other, 'hrItBoard', {}), f.other.id);
  assert.equal(foreign.subjects.length, 0);
  assert.equal(foreign.requests.length, 0);
});
