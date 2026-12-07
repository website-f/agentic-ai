import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, HrItIntakeService, PrimaService, type User } from '../src';
const now = '2026-11-01T04:00:00Z',
  tenant = '11111111-1111-4111-8111-111111111111',
  oid = '22222222-2222-4222-8222-222222222222';
let n = 50000;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
function fresh() {
  const ds = generateDataset({ today: '2026-11-01', now }),
    company = ds.companies[0].id;
  const template = ds.users.find((u) => u.role === 'pwvsb_officer')!;
  const make = (id: string, props: Partial<User>) => {
    const u: User = {
      ...template,
      id,
      name: `Synthetic ${id}`,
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
      ...props,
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
    mgr = make('syn-manager', { department: 'it', itRole: 'manager' }),
    ex = make('syn-ex', { department: 'it', itRole: 'executive' }),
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
  const store = new MemoryStore(ds);
  store.hrItTrustedTenant = () => tenant;
  const s = new HrItIntakeService(store, () => now);
  return { ds, company, store, s, hr, staff, cos, head, admin, lead, mgr, ex, other };
}
type F = ReturnType<typeof fresh>;
const create = (f: F) => ({
  operationId: uuid(),
  workflow: 'onboard',
  subject: { kind: 'existing_user', id: f.staff.id },
  companyId: f.company,
  proposedRole: 'guard',
  startOn: '2026-11-02',
  reason: 'Synthetic onboarding request',
});
const ref = (f: F) => ({ id: f.ds.hrItRequests[0].id, expectedVersion: f.ds.hrItRequests[0].version });
const technical = (f: F) => ({
  operationId: uuid(),
  ...ref(f),
  tenantId: tenant,
  oid,
  upnLabel: 'synthetic@example.invalid',
  evidenceRef: 'Synthetic unverified evidence reference',
  delegationId: null as string | null,
});
async function submitted(f: F) {
  expect((await f.s.save(f.hr, 'request', create(f))).terminal).toBe('committed');
  expect((await f.s.save(f.lead, 'technical', technical(f))).terminal).toBe('committed');
  expect((await f.s.save(f.hr, 'submit', { operationId: uuid(), ...ref(f) })).terminal).toBe('committed');
}
const approve = (f: F, kind: 'cos' | 'company_head') => ({
  operationId: uuid(),
  ...ref(f),
  approvalKind: kind,
  decision: 'approve',
  note: 'Synthetic exact scope review',
});
describe('staged HR IT intake has no account binding capability', () => {
  it('only scoped HR creates; ordinary staff cannot propose access', async () => {
    const f = fresh();
    expect((await f.s.save(f.staff, 'request', create(f))).terminal).toBe('rejected');
    f.hr.companyIds = [];
    expect((await f.s.save(f.hr, 'request', create(f))).terminal).toBe('rejected');
    expect(f.ds.hrItRequests).toHaveLength(0);
  });
  it('two independent current approvals precede HR handoff, which stays pending directory proof', async () => {
    const f = fresh(),
      users = JSON.stringify(f.ds.users),
      grants = JSON.stringify(f.ds.grants);
    await submitted(f);
    expect((await f.s.save(f.admin, 'hr_review', { operationId: uuid(), ...ref(f), note: 'Synthetic review' })).terminal).toBe('rejected');
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    expect((await f.s.save(f.admin, 'hr_review', { operationId: uuid(), ...ref(f), note: 'Synthetic handoff review' })).terminal).toBe(
      'committed',
    );
    const b = await f.s.board(f.admin);
    expect(b.requests[0]).toMatchObject({
      derivedState: 'pending_directory_verification',
      technicalVerification: 'unverified',
      approvals: { dual: true, hrReview: true },
    });
    expect(b.bindingEnabled).toBe(false);
    expect(b.directoryVerificationConfigured).toBe(false);
    expect(JSON.stringify(f.ds.users)).toBe(users);
    expect(JSON.stringify(f.ds.grants)).toBe(grants);
  });
  it('missing head/admin maps and tenant are visible pending setup, never inferred from company head name', async () => {
    const f = fresh();
    f.ds.hrItAuthorityMappings = [];
    f.store.hrItTrustedTenant = () => null;
    f.ds.companies[0].headOfCompany = f.head.name;
    await f.s.save(f.hr, 'request', create(f));
    const b = await f.s.board(f.hr);
    expect(b.requests[0].derivedState).toBe('pending_setup');
    expect(b.requests[0].setupProblems).toContain('company_head_mapping_required');
    expect((await f.s.save(f.lead, 'technical', technical(f))).terminal).toBe('rejected');
  });
  it('scope_review cannot impersonate hr_review action', async () => {
    const f = fresh();
    await submitted(f);
    expect((await f.s.save(f.admin, 'scope_review', { ...approve(f, 'cos'), approvalKind: 'hr_review' })).terminal).toBe('rejected');
  });
  it('same human holding CoS and head cannot supply both approvals', async () => {
    const f = fresh();
    f.ds.hrItAuthorityMappings[0].userId = f.cos.id;
    await submitted(f);
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    expect((await f.s.save(f.cos, 'scope_review', approve(f, 'company_head'))).terminal).toBe('rejected');
  });
  it('request author and target cannot approve even if mapped', async () => {
    const f = fresh();
    await submitted(f);
    f.ds.hrItAuthorityMappings[0].userId = f.hr.id;
    expect((await f.s.save(f.hr, 'scope_review', approve(f, 'company_head'))).terminal).toBe('rejected');
    f.ds.hrItAuthorityMappings[0].userId = f.staff.id;
    expect((await f.s.save(f.staff, 'scope_review', approve(f, 'company_head'))).terminal).toBe('rejected');
  });
  it('ambiguous duplicate authoritative mappings fail closed', async () => {
    const f = fresh();
    await submitted(f);
    f.ds.hrItAuthorityMappings.push({ ...f.ds.hrItAuthorityMappings[0], id: 'duplicate-map' });
    expect((await f.s.save(f.head, 'scope_review', approve(f, 'company_head'))).terminal).toBe('rejected');
    expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'existing_user', id: f.head.id } })).terminal).toBe(
      'rejected',
    );
  });
  it('wrong-company head and unmapped HR cannot take approval/handoff roles', async () => {
    const f = fresh();
    await submitted(f);
    f.ds.hrItAuthorityMappings[0].companyId = f.ds.companies[1].id;
    expect((await f.s.save(f.head, 'scope_review', approve(f, 'company_head'))).terminal).toBe('rejected');
    f.ds.hrItAuthorityMappings[0].companyId = f.company;
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    expect((await f.s.save(f.hr, 'hr_review', { operationId: uuid(), ...ref(f), note: 'No administrator mapping' })).terminal).toBe(
      'rejected',
    );
  });
  it('an old HR handoff never revives after a returned scope is reapproved', async () => {
    const f = fresh();
    await submitted(f);
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    await f.s.save(f.admin, 'hr_review', { operationId: uuid(), ...ref(f), note: 'Initial handoff' });
    await f.s.save(f.head, 'scope_review', { ...approve(f, 'company_head'), decision: 'return' });
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    expect((await f.s.board(f.admin)).requests[0].approvals).toMatchObject({ dual: true, hrReview: false });
  });
  it('collection delegation cannot write immutable OID/tenant preparation', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const d = await f.s.save(f.lead, 'delegation_request', {
      operationId: uuid(),
      ...ref(f),
      delegateId: f.ex.id,
      task: 'collect_identity_details',
      expiresAt: '2026-11-02T04:00:00Z',
      reason: 'Collect label and evidence only',
    });
    await f.s.save(f.mgr, 'delegation_decision', {
      operationId: uuid(),
      delegationId: d.recordId,
      expectedVersion: 1,
      decision: 'approve',
      note: 'Collection permission only',
    });
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('rejected');
    expect(
      (
        await f.s.save(f.ex, 'collection', {
          operationId: uuid(),
          ...ref(f),
          upnLabel: 'collect@example.invalid',
          evidenceRef: 'Unverified collected reference',
          delegationId: d.recordId,
        })
      ).terminal,
    ).toBe('committed');
    expect(f.ds.hrItRequests[0].technical.oid).toBe(null);
    expect(f.ds.hrItRequests[0].collectedDetails?.byId).toBe(f.ex.id);
    const b = await f.s.board(f.ex);
    expect(b.requests[0].can).toMatchObject({ collectDetails: true, technical: false });
  });
  it('mapped HR Administrator and Company Head targets require separate governance even without leadership tags', async () => {
    const f = fresh();
    for (const u of [f.admin, f.head])
      expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'existing_user', id: u.id } })).terminal).toBe('rejected');
  });
  it('role/technical changes invalidate previous approvals', async () => {
    const f = fresh();
    await submitted(f);
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    await f.s.save(f.hr, 'edit', {
      operationId: uuid(),
      ...ref(f),
      proposedRole: 'supervisor',
      startOn: '2026-11-02',
      reason: 'Changed exact proposed scope',
    });
    expect((await f.s.board(f.admin)).requests[0].approvals.dual).toBe(false);
    expect(f.ds.hrItApprovals).toHaveLength(2);
    expect(f.ds.hrItRequests[0].history).toHaveLength(4);
  });
  it('revoked/version-changed authority mapping invalidates old approval', async () => {
    const f = fresh();
    await submitted(f);
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    f.ds.hrItAuthorityMappings[0].version++;
    expect((await f.s.board(f.admin)).requests[0].approvals.dual).toBe(false);
    expect((await f.s.save(f.admin, 'hr_review', { operationId: uuid(), ...ref(f), note: 'Cannot use stale authority' })).terminal).toBe(
      'rejected',
    );
  });
  it('stale concurrent edits serialize with only one accepted revision', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const p = { ...ref(f), proposedRole: 'guard', startOn: '2026-11-03', reason: 'Synthetic edited scope' };
    const rr = await Promise.all([
      f.s.save(f.hr, 'edit', { operationId: uuid(), ...p }),
      f.s.save(f.hr, 'edit', { operationId: uuid(), ...p }),
    ]);
    expect(rr.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
  });
  it('only Manager approves exact Lead-requested Executive delegation; revocation blocks further writes', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const d = await f.s.save(f.lead, 'delegation_request', {
      operationId: uuid(),
      ...ref(f),
      delegateId: f.ex.id,
      task: 'prepare_link_request',
      expiresAt: '2026-11-02T04:00:00Z',
      reason: 'Synthetic assigned technical preparation',
    });
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('rejected');
    const decision = { delegationId: d.recordId, expectedVersion: 1, decision: 'approve', note: 'Synthetic bounded approval' };
    expect((await f.s.save(f.lead, 'delegation_decision', { operationId: uuid(), ...decision })).terminal).toBe('rejected');
    expect((await f.s.save(f.mgr, 'delegation_decision', { operationId: uuid(), ...decision })).terminal).toBe('committed');
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('committed');
    await f.s.save(f.mgr, 'delegation_decision', {
      operationId: uuid(),
      delegationId: d.recordId,
      expectedVersion: 2,
      decision: 'revoke',
      note: 'Synthetic revoked task',
    });
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('rejected');
  });
  it('delegation approval invalidates previous scope approvals, no inherited scope authority', async () => {
    const f = fresh();
    await submitted(f);
    await f.s.save(f.cos, 'scope_review', approve(f, 'cos'));
    await f.s.save(f.head, 'scope_review', approve(f, 'company_head'));
    await f.s.save(f.lead, 'delegation_request', {
      operationId: uuid(),
      ...ref(f),
      delegateId: f.ex.id,
      task: 'collect_identity_details',
      expiresAt: '2026-11-02T04:00:00Z',
      reason: 'Synthetic collection',
    });
    expect((await f.s.board(f.admin)).requests[0].approvals.dual).toBe(false);
    expect((await f.s.save(f.ex, 'scope_review', approve(f, 'cos'))).terminal).toBe('rejected');
  });
  it('expiry and loss of approving Manager authority invalidate technical delegation', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const d = await f.s.save(f.lead, 'delegation_request', {
      operationId: uuid(),
      ...ref(f),
      delegateId: f.ex.id,
      task: 'prepare_link_request',
      expiresAt: '2026-11-02T04:00:00Z',
      reason: 'Synthetic task',
    });
    await f.s.save(f.mgr, 'delegation_decision', {
      operationId: uuid(),
      delegationId: d.recordId,
      expectedVersion: 1,
      decision: 'approve',
      note: 'Synthetic approval',
    });
    f.mgr.itRole = 'executive';
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('rejected');
    f.mgr.itRole = 'manager';
    f.ds.hrItDelegations[0].expiresAt = now;
    expect((await f.s.save(f.ex, 'technical', { ...technical(f), delegationId: d.recordId })).terminal).toBe('rejected');
  });
  it('staff self-details are unverified and never change another subject', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const p = { operationId: uuid(), ...ref(f), upnLabel: 'self@example.invalid', evidenceRef: 'Self entered unverified reference' };
    expect((await f.s.save(f.other, 'self_details', p)).terminal).toBe('rejected');
    expect((await f.s.save(f.staff, 'self_details', { ...p, operationId: uuid() })).terminal).toBe('committed');
    expect(f.ds.hrItRequests[0].technical.oid).toBe(null);
  });
  it('wrong tenant, duplicate OID and existing OID replacement all reject', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    expect((await f.s.save(f.lead, 'technical', { ...technical(f), tenantId: oid })).terminal).toBe('rejected');
    f.other.entraOid = oid;
    expect((await f.s.save(f.lead, 'technical', technical(f))).terminal).toBe('rejected');
    f.other.entraOid = undefined;
    f.staff.entraOid = '33333333-3333-4333-8333-333333333333';
    expect((await f.s.save(f.lead, 'technical', technical(f))).terminal).toBe('rejected');
  });
  it('new HR person requires no existing app account; never creates one', async () => {
    const f = fresh(),
      p = f.ds.people.find((p) => p.companyId === f.company)!;
    f.ds.users = f.ds.users.filter((u) => u.personId !== p.id);
    const count = f.ds.users.length;
    expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'hr_person', id: p.id } })).terminal).toBe('committed');
    expect(f.ds.hrItRequests[0].targetUserId).toBe(null);
    expect(f.ds.users).toHaveLength(count);
  });
  it('ambiguous Person mapping and privileged targets fail closed', async () => {
    const f = fresh(),
      p = f.ds.people.find((p) => p.companyId === f.company)!;
    f.staff.personId = p.id;
    f.other.personId = p.id;
    expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'hr_person', id: p.id } })).terminal).toBe('rejected');
    expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'existing_user', id: f.mgr.id } })).terminal).toBe('rejected');
  });
  it('Person association cannot bypass an existing account company boundary', async () => {
    const f = fresh(),
      p = f.ds.people.find((p) => p.companyId === f.company)!;
    f.ds.users = f.ds.users.filter((u) => u.personId !== p.id);
    f.staff.personId = p.id;
    f.staff.companyIds = [f.ds.companies[1].id];
    expect((await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'hr_person', id: p.id } })).terminal).toBe('rejected');
  });
  it('new subject mapping after request creation cannot silently carry old approvals', async () => {
    const f = fresh(),
      p = f.ds.people.find((p) => p.companyId === f.company)!;
    f.ds.users = f.ds.users.filter((u) => u.personId !== p.id);
    await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'hr_person', id: p.id } });
    f.staff.personId = p.id;
    expect((await f.s.save(f.lead, 'technical', technical(f))).terminal).toBe('rejected');
    expect((await f.s.board(f.hr)).requests[0].setupProblems).toContain('subject_mapping_changed');
  });
  it('HR may cancel stale subject mapping so a new request can be reviewed', async () => {
    const f = fresh(),
      p = f.ds.people.find((p) => p.companyId === f.company)!;
    f.ds.users = f.ds.users.filter((u) => u.personId !== p.id);
    await f.s.save(f.hr, 'request', { ...create(f), subject: { kind: 'hr_person', id: p.id } });
    f.staff.personId = p.id;
    expect(
      (await f.s.save(f.hr, 'cancel', { operationId: uuid(), ...ref(f), reason: 'Authoritative subject mapping changed' })).terminal,
    ).toBe('committed');
    expect(f.ds.hrItRequests[0].status).toBe('cancelled');
  });
  it('HR can select every already-authorized company for a multi-company ordinary user', async () => {
    const f = fresh(),
      second = f.ds.companies[1].id;
    f.hr.companyIds.push(second);
    f.staff.companyIds.push(second, second);
    const options = (await f.s.board(f.hr)).subjects.filter((s) => s.kind === 'existing_user' && s.id === f.staff.id);
    expect(options.map((x) => x.companyId).sort()).toEqual([f.company, second].sort());
    expect((await f.s.save(f.hr, 'request', { ...create(f), companyId: second })).terminal).toBe('committed');
  });
  it('ordinary outsiders see no requests or HR person options', async () => {
    const f = fresh();
    await f.s.save(f.hr, 'request', create(f));
    const b = await f.s.board(f.other);
    expect(b.requests).toEqual([]);
    expect(b.subjects).toEqual([]);
    expect(b.executives).toEqual([]);
    expect((await f.s.board(f.ex)).requests).toEqual([]);
    expect((await f.s.board(f.staff)).requests).toHaveLength(1);
  });
  it('closed/integration principals cannot act or read receipts', async () => {
    const f = fresh();
    f.hr.integration = 'synthetic' as any;
    await expect(f.s.board(f.hr)).rejects.toThrow();
    f.hr.integration = undefined;
    f.hr.accessClosedFrom = '2026-10-01';
    await expect(f.s.save(f.hr, 'request', create(f))).rejects.toThrow();
  });
  it('idempotent concurrent retry creates one request; immutable receipt binds owner/kind/hash', async () => {
    const f = fresh(),
      p = create(f);
    const a = await Promise.all([f.s.save(f.hr, 'request', p), f.s.save(f.hr, 'request', p)]);
    expect(a[0].recordId).toBe(a[1].recordId);
    expect(f.ds.hrItRequests).toHaveLength(1);
    expect(f.ds.hrItReceipts).toHaveLength(1);
    expect((await f.s.receipt(f.other, { operationId: p.operationId, kind: 'request' })).found).toBe(false);
    await expect(f.s.save(f.hr, 'request', { ...p, reason: 'Changed attempt' })).rejects.toThrow();
  });
  it('terminal validation rejection is recoverable and cannot later commit', async () => {
    const f = fresh(),
      p = { ...create(f), startOn: '2026-02-30' };
    expect((await f.s.save(f.hr, 'request', p)).terminal).toBe('rejected');
    expect(await f.s.receipt(f.hr, { operationId: p.operationId, kind: 'request' })).toMatchObject({ found: true, terminal: 'rejected' });
    await expect(f.s.save(f.hr, 'request', { ...p, startOn: '2026-11-01' })).rejects.toThrow();
  });
  it('explicit safe abandon tombstone prevents delayed original create', async () => {
    const f = fresh(),
      p = create(f);
    expect((await f.s.receipt(f.hr, { operationId: p.operationId, kind: 'request' })).found).toBe(false);
    expect((await f.s.abandon(f.hr, { operationId: p.operationId, kind: 'request' })).terminal).toBe('rejected');
    await expect(f.s.save(f.hr, 'request', p)).rejects.toThrow();
    expect(f.ds.hrItRequests).toHaveLength(0);
  });
  it('safe abandon returns committed receipt instead of cancelling accepted work', async () => {
    const f = fresh(),
      p = create(f);
    await f.s.save(f.hr, 'request', p);
    expect((await f.s.abandon(f.hr, { operationId: p.operationId, kind: 'request' })).terminal).toBe('committed');
  });
  it('storage-phase failure never emits misleading terminal rejection', async () => {
    const f = fresh(),
      audit = f.store.audit.bind(f.store);
    f.store.audit = async () => {
      throw new Error('Synthetic unavailable');
    };
    await expect(f.s.save(f.hr, 'request', create(f))).rejects.toThrow();
    f.store.audit = audit; /* MemoryStore has no rollback; PostgreSQL transaction is the release gate. */
  });
  it('missing schema fails closed and board reveals setup state only', async () => {
    const f = fresh();
    f.store.hrItProblems = async () => ['schema_required'];
    expect(await f.s.board(f.hr)).toMatchObject({ configuration: 'setup_required', requests: [], subjects: [] });
    await expect(f.s.save(f.hr, 'request', create(f))).rejects.toThrow(/setup/);
  });
  it('no passwords or arbitrary extra authority fields are accepted', async () => {
    const f = fresh();
    expect((await f.s.save(f.hr, 'request', { ...create(f), itRole: 'manager' })).terminal).toBe('rejected');
    expect((await f.s.save(f.hr, 'request', { ...create(f), reason: 'password=synthetic' })).terminal).toBe('rejected');
  });
  it('existing gateway exposes coordination without permitting legacy account mutation', async () => {
    const f = fresh(),
      svc = new PrimaService(f.store, () => now);
    expect(await svc.itAct(f.hr, 'hrItBoard', {})).toMatchObject({ serviceId: 'hr-it-intake', bindingEnabled: false });
  });
});
