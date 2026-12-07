import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, PrimaService, ItManualService, realCalendarDate } from '../src';
const now = '2026-11-01T02:00:00Z';
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now });
  /* Part Q20: the joiner M365 step needs the register row with MFA yes. */ for (const o of ds.itOnboarding)
    (ds as any).itPolicyRecs.push({
      id: `itp-m365-${o.id}`,
      kind: 'm365',
      ref: `M365-${o.id}`,
      status: 'active',
      at: now,
      byId: 'u-it-ex1',
      by: 'IT (mock)',
      version: 1,
      d: { type: 'licensed', email: `${o.id}@example.test`, ownerName: 'Owner (mock)', mfa: 'yes', onboardingId: o.id },
      history: [],
    });
  const store = new MemoryStore(ds);
  return {
    ds,
    store,
    s: new ItManualService(store, () => now),
    svc: new PrimaService(store, () => now),
    u: ds.users.find((x) => x.id === 'u-it-mgr')!,
    ex: ds.users.find((x) => x.id === 'u-it-ex1')!,
  };
};
const intake = (owner = 'u-it-ex1') => ({
  requestId: uuid(),
  kind: 'join',
  personUserId: null,
  personName: 'Synthetic Person',
  jobTitle: 'Synthetic role',
  companyId: null,
  unitLabel: 'Pending unit',
  on: '2026-11-02',
  ownerStaffId: owner,
});
const asset = () => ({
  requestId: uuid(),
  tag: 'SYN-NEW',
  serial: 'SER-NEW',
  kind: 'LAPTOP',
  model: 'Synthetic model',
  companyId: null,
  unitLabel: 'Pending unit',
  location: 'Test storage',
  boughtOn: null,
  warrantyTo: null,
});
const guidance = () => ({
  requestId: uuid(),
  name: 'Synthetic SharePoint guidance',
  companyId: null,
  unitLabel: 'Pending unit',
  siteOwnerUserId: null,
  itResponsibleId: 'u-it-ex1',
  url: null,
  nextReviewOn: null,
  jobId: null,
  note: '',
});
describe('manual IT records, never external provisioning', () => {
  it('retired legacy receive cannot overwrite a manually reserved tag', async () => {
    const f = fresh(),
      p = f.ds.itPurchases[0];
    p.status = 'paid';
    const reserved = `IT-${String(f.ds.itAssets.length + 2).padStart(5, '0')}`;
    expect((await f.s.create(f.u, 'asset', { ...asset(), tag: reserved })).terminal).toBe('committed');
    const count = f.ds.itAssets.length;
    await expect(f.svc.itBuyStep(f.u, p.id, 'receive', { ref: 'SYN-DO', qty: [1], proof: [] })).rejects.toThrow(/purchase packet/);
    expect(f.ds.itAssets).toHaveLength(count);
  });
  it('manual and procurement receipt admissions serialize without duplicate tags', async () => {
    const f = fresh(),
      p = f.ds.itPurchases[0],
      req = f.ds.purRequests[0];
    p.status = 'procurement';
    p.purRequestId = req.id;
    p.items = [{ ...p.items[0], qty: 1 }];
    req.status = 'received';
    req.grn = { ...(req.grn ?? {}), qty: [1] } as any;
    const reserved = `IT-${String(f.ds.itAssets.length + 2).padStart(5, '0')}`;
    const result = await Promise.all([f.s.create(f.u, 'asset', { ...asset(), tag: reserved }), f.svc.itPurchaseStep(f.u, p.id, 'receive')]);
    expect(result[0]).toMatchObject({ terminal: 'committed' });
    const tags = f.ds.itAssets.map((a) => a.tag.trim().toUpperCase());
    expect(new Set(tags).size).toBe(tags.length);
  });

  it('explicit abandonment prevents a delayed original save and allows safe recovery', async () => {
    const f = fresh(),
      p = intake(),
      before = f.ds.itOnboarding.length;
    expect(await f.s.receipt(f.u, { requestId: p.requestId, kind: 'intake' })).toMatchObject({ found: false });
    expect(await f.s.abandon(f.u, { requestId: p.requestId, kind: 'intake' })).toMatchObject({ terminal: 'rejected', found: true });
    await expect(f.s.create(f.u, 'intake', p)).rejects.toThrow(/permanently bound/);
    expect(f.ds.itOnboarding).toHaveLength(before);
    expect(await f.s.abandon(f.u, { requestId: p.requestId, kind: 'intake' })).toMatchObject({ terminal: 'rejected', replayed: true });
  });
  it('abandon racing an accepted save returns accepted receipt and never deletes work', async () => {
    const f = fresh(),
      p = intake();
    const [saved, cancel] = await Promise.all([f.s.create(f.u, 'intake', p), f.s.abandon(f.u, { requestId: p.requestId, kind: 'intake' })]);
    expect(cancel).toMatchObject({ terminal: 'committed', recordId: saved.recordId });
    expect(f.ds.itOnboarding.some((x) => x.id === saved.recordId)).toBe(true);
  });
  it('IT Lead cannot replace the Manager as independent guidance checker', async () => {
    const f = fresh();
    const r = await f.s.create(f.u, 'guidance', guidance()),
      edit = {
        id: r.recordId,
        expectedVersion: 1,
        requestId: uuid(),
        state: 'guidance_given',
        evidence: 'Synthetic evidence',
        note: 'Recorded note',
        nextReviewOn: null,
      };
    await f.s.updateGuidance(f.ex, edit);
    const lead = f.ds.users.find((x) => x.department === 'it' && x.itRole === 'lead')!;
    expect((await f.s.board(lead)).canCheck).toBe(false);
    expect((await f.s.updateGuidance(lead, { ...edit, requestId: uuid(), expectedVersion: 2, state: 'manually_checked' })).terminal).toBe(
      'rejected',
    );
  });

  it('fails closed before writing when storage protections are absent', async () => {
    const f = fresh();
    f.store.itManualProblems = async () => ['manual_storage_not_ready'];
    const p = intake(),
      before = f.ds.itOnboarding.length;
    expect(await f.s.board(f.u)).toMatchObject({
      configuration: 'setup_required',
      canCreate: false,
      canCheck: false,
      canCreateAsset: false,
    });
    await expect(f.s.create(f.u, 'intake', p)).rejects.toThrow(/not configured/);
    expect(f.ds.itOnboarding).toHaveLength(before);
    expect(f.ds.itManualReceipts).toHaveLength(0);
    expect(await f.s.receipt(f.u, { requestId: p.requestId, kind: 'intake' })).toMatchObject({
      found: false,
      configuration: 'setup_required',
    });
  });
  it('never labels a generic storage failure as terminal rejection', async () => {
    const f = fresh();
    f.store.audit = async () => {
      throw new Error('synthetic database failure');
    };
    await expect(f.s.create(f.u, 'intake', intake())).rejects.toThrow(/synthetic database failure/);
    expect(f.ds.itManualReceipts).toHaveLength(0);
  });

  it('does not disclose onboarding or register records to HR', async () => {
    const f = fresh();
    const b = await f.s.board(f.ds.users.find((x) => x.id === 'u-pwvsb-hr')!);
    expect(b.onboarding).toEqual([]);
    expect(b.accounts).toEqual([]);
    expect(b.assets).toEqual([]);
  });
  it('permits blank optional organization label and initializes guidance checker fields', async () => {
    const f = fresh();
    const r = await f.s.create(f.u, 'guidance', { ...guidance(), unitLabel: '' });
    expect(r.terminal).toBe('committed');
    expect(f.ds.itAccounts.find((x) => x.id === r.recordId)!.manual).toMatchObject({
      guidanceById: null,
      checkedById: null,
      updatedAt: now,
    });
  });
  it('server-like stores refuse rental billing/payment and hide simulated amounts', async () => {
    const f = fresh();
    f.store.rentalSimulation = () => false;
    f.store.itOperationsProblems = async () => ['IT_OPERATIONS_SCHEMA_UNAVAILABLE'];
    const fd = f.ds.users.find((x) => x.leadership === 'finance_director')!;
    await expect(f.svc.itRentBill(fd, 'synthetic', '2026-11', 'SYN123')).rejects.toThrow(/legacy simulation route/);
    await expect(f.svc.itRentPaid(fd, 'synthetic', 'SYN123')).rejects.toThrow(/setup/);
    const board = await f.svc.itBoard(fd);
    expect(board.rental).toMatchObject({ billingMode: 'setup_required', canBill: false, unpaid: null });
    expect(board.rental.rows.every((r) => r.total === null)).toBe(true);
  });
  it('only the in-memory demo labels simulated rental rates as simulation', async () => {
    const f = fresh();
    const board = await f.svc.itBoard(f.u);
    expect(board.rental).toMatchObject({ billingMode: 'demo_simulation', canBill: true });
  });

  it('creates disconnected intake with authoritative person and no fabricated owner', async () => {
    const f = fresh(),
      p = intake();
    p.personUserId = 'u-it-ex2' as any;
    const r = await f.s.create(f.u, 'intake', p);
    expect(r.terminal).toBe('committed');
    const row = f.ds.itOnboarding.find((x) => x.id === r.recordId)!;
    expect(row.personName).toBe(f.ds.users.find((x) => x.id === 'u-it-ex2')!.name);
    expect(row.ownerId).toBe('unlinked');
    expect(row.manual?.connection).toBe('not_connected');
  });
  it('executive records own intake but cannot assign another IT person', async () => {
    const f = fresh();
    expect((await f.s.create(f.ex, 'intake', intake())).terminal).toBe('committed');
    expect((await f.s.create(f.ex, 'intake', intake('u-it-ex2'))).terminal).toBe('rejected');
  });
  it('serializes duplicate request IDs with one write and owner-bound recovery', async () => {
    const f = fresh(),
      p = intake(),
      before = f.ds.itOnboarding.length;
    const rr = await Promise.all([f.s.create(f.u, 'intake', p), f.s.create(f.u, 'intake', p)]);
    expect(rr[0].recordId).toBe(rr[1].recordId);
    expect(f.ds.itOnboarding).toHaveLength(before + 1);
    expect((await f.s.receipt(f.ex, { requestId: p.requestId, kind: 'intake' })).found).toBe(false);
    expect((await f.s.receipt(f.u, { requestId: p.requestId, kind: 'asset' })).found).toBe(false);
    expect((await f.s.receipt(f.u, { requestId: p.requestId, kind: 'intake' })).found).toBe(true);
  });
  it('durably rejects invalid input and never allows same UUID to become accepted', async () => {
    const f = fresh(),
      p = { ...intake(), on: '2026-02-30' };
    const r = await f.s.create(f.u, 'intake', p);
    expect(r.terminal).toBe('rejected');
    expect((await f.s.receipt(f.u, { requestId: p.requestId, kind: 'intake' })) as any).toMatchObject({
      terminal: 'rejected',
      recordId: null,
      version: null,
    });
    await expect(f.s.create(f.u, 'intake', { ...p, on: '2026-03-01' })).rejects.toThrow(/permanently bound/);
    expect((await f.s.create(f.u, 'intake', p)).terminal).toBe('rejected');
    expect((await f.s.create(f.u, 'intake', { ...p, requestId: uuid(), on: '2026-03-01' })).terminal).toBe('committed');
  });
  it('rejects unknown references, arbitrary URLs, extra fields and credential notes', async () => {
    const f = fresh();
    for (const p of [
      { ...guidance(), url: 'https://evil.example/path' },
      { ...guidance(), itResponsibleId: 'unknown' },
      { ...guidance(), jobId: 'unknown' },
      { ...guidance(), note: 'password=abc' },
      { ...guidance(), extra: true },
    ])
      expect((await f.s.create(f.u, 'guidance', p)).terminal).toBe('rejected');
  });
  it('registers systems without granting access or MFA claims', async () => {
    const f = fresh();
    const r = await f.s.create(f.u, 'system', {
      requestId: uuid(),
      name: 'Synthetic service',
      kind: 'm365',
      companyId: null,
      unitLabel: 'Pending unit',
      note: '',
    });
    expect(r.terminal).toBe('committed');
    expect(f.ds.itAccounts.find((x) => x.id === r.recordId)).toMatchObject({ access: [], mfa: null, reviewedOn: null, masterKeptAt: '' });
  });
  it('creates existing stock and serializes normalized duplicates', async () => {
    const f = fresh(),
      p = asset();
    const rr = await Promise.all([
      f.s.create(f.u, 'asset', p),
      f.s.create(f.u, 'asset', { ...p, requestId: uuid(), tag: ' syn-new ', serial: 'different' }),
    ]);
    expect(rr.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
    expect(f.ds.itAssets.find((x) => x.id === rr[0].recordId)).toMatchObject({
      ownerId: 'unlinked',
      purchaseId: null,
      assignedTo: null,
      boughtOn: '',
      manual: { provenance: 'existing_stock', purchaseDateUnknown: true },
    });
    expect((await f.s.create(f.ex, 'asset', { ...asset(), requestId: uuid() })).terminal).toBe('rejected');
  });
  it('enforces guidance stale guards and independent manual checking', async () => {
    const f = fresh();
    const r = await f.s.create(f.u, 'guidance', guidance());
    const edit = {
      id: r.recordId,
      expectedVersion: 1,
      requestId: uuid(),
      state: 'guidance_given',
      evidence: 'Synthetic evidence reference',
      note: 'Guidance recorded',
      nextReviewOn: null,
    };
    expect((await f.s.updateGuidance(f.ex, edit)).terminal).toBe('committed');
    expect((await f.s.updateGuidance(f.u, { ...edit, requestId: uuid() })).terminal).toBe('rejected');
    expect((await f.s.updateGuidance(f.ex, { ...edit, requestId: uuid(), expectedVersion: 2, state: 'manually_checked' })).terminal).toBe(
      'rejected',
    );
    expect((await f.s.updateGuidance(f.u, { ...edit, requestId: uuid(), expectedVersion: 2, state: 'manually_checked' })).terminal).toBe(
      'committed',
    );
  });
  it('rejects ordinary users, closed users and forged elevated actor snapshots', async () => {
    const f = fresh(),
      staff = f.ds.users.find((x) => x.role === 'company_staff')!;
    await expect(f.s.board(staff)).rejects.toThrow();
    await expect(
      f.s.create({ ...staff, department: 'it', itRole: 'manager', role: 'pwvsb_officer' }, 'intake', intake()),
    ).rejects.toThrow();
    f.u.accessClosedFrom = '2026-11-01';
    await expect(f.s.create(f.u, 'intake', intake())).rejects.toThrow();
  });
  it('keeps payload out of receipt/audit and validates calendar dates', async () => {
    const f = fresh(),
      p = intake();
    await f.s.create(f.u, 'intake', p);
    expect(JSON.stringify(f.ds.itManualReceipts)).not.toContain(p.personName);
    expect(JSON.stringify(f.ds.audit.filter((x) => x.action.startsWith('it.manual')))).not.toContain(p.personName);
    expect(realCalendarDate('2026-02-30')).toBe(false);
    expect(realCalendarDate('2028-02-29')).toBe(true);
  });
  it('preserves two concurrent onboarding ticks', async () => {
    const f = fresh(),
      row = f.ds.itOnboarding[0];
    row.steps.forEach((s) => {
      s.doneAt = null;
      s.by = null;
    });
    await Promise.all(row.steps.slice(0, 2).map((s) => f.svc.setItOnboardingStep(f.u, row.id, s.key, true, 'Synthetic evidence', 0)));
    expect(
      f.ds.itOnboarding
        .find((x) => x.id === row.id)!
        .steps.slice(0, 2)
        .every((s) => s.doneAt),
    ).toBe(true);
  });
  it('preserves two concurrent CEO access grants', async () => {
    const f = fresh(),
      a = f.ds.itAccounts[0];
    a.access = [];
    const requests = await Promise.all(
      ['u-it-ex1', 'u-it-ex2'].map((userId) =>
        f.svc.askItAccess(f.u, { accountId: a.id, action: 'grant', userId, level: 'operator', reason: 'Synthetic concurrency' }),
      ),
    );
    const ceo = f.ds.users.find((x) => x.id === 'u-fauzan')!;
    await Promise.all(requests.map((r) => f.svc.decideItAccess(ceo, r.id, true, 'ok')));
    expect(f.ds.itAccounts.find((x) => x.id === a.id)!.access).toHaveLength(2);
  });
  it('refuses impossible away calendar dates', async () => {
    const f = fresh();
    await expect(f.svc.setItAway(f.u, '2026-02-30', '2026-03-01')).rejects.toThrow();
    await expect(f.svc.setItAway(f.u, '2026-99-01', '2026-99-02')).rejects.toThrow();
  });
});
