import { describe, it, expect } from 'vitest';
import {
  generateDataset,
  MemoryStore,
  PrimaService,
  ItOperationsService,
  ItManualService,
  BadRequest,
  sixCalendarMonths,
  assetBillingVersion,
} from '../src';
const now = '2026-11-01T03:00:00Z';
let n = 10000;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now });
  ds.itRentalBills = [];
  const store = new MemoryStore(ds),
    s = new ItOperationsService(store, () => now),
    svc = new PrimaService(store, () => now);
  const mgr = ds.users.find((u) => u.id === 'u-it-mgr')!,
    ex = ds.users.find((u) => u.id === 'u-it-ex1')!,
    fd = ds.users.find((u) => u.leadership === 'finance_director')!;
  const a = ds.itAssets[0];
  a.ownerId = ds.companies[0].id;
  a.status = 'in_use';
  ds.itJobs.push({
    ...ds.itJobs[0],
    id: 'synthetic-inspection-job',
    assigneeId: ex.id,
    assignee: ex.name,
    status: 'doing',
    log: [],
    proof: [],
    acceptedAt: null,
    acceptedBy: null,
  });
  return { ds, store, s, svc, mgr, ex, fd, a };
};
const rate = (version = 0) => ({
  requestId: uuid(),
  expectedVersion: version,
  effectiveOn: '2026-11-01',
  currency: 'MYR',
  monthly: { LAPTOP: 100, DESKTOP: 110, PHONE: 20, TABLET: 30, PRINTER: 40, NETWORK: 50, CCTV: 60, OTHER: 10 },
  evidence: 'Synthetic approved schedule',
  note: 'Actual entered monthly rates',
});
const inspect = (id: string, version = 0, on = '2026-11-01') => ({
  requestId: uuid(),
  assetId: id,
  jobId: 'synthetic-inspection-job',
  expectedVersion: version,
  inspectedOn: on,
  condition: 'healthy',
  findings: 'Synthetic observed condition',
  evidence: 'Synthetic inspection reference',
  followUp: '',
});
const bill = (f: ReturnType<typeof fresh>, rateId: string) => ({
  requestId: uuid(),
  companyId: f.a.ownerId,
  period: '2026-11',
  invoiceRef: 'SYN-INV-001',
  rateId,
  assetRefs: [{ id: f.a.id, version: assetBillingVersion(f.a) }],
  evidence: 'Synthetic rental assignment reference',
});
describe('actual staff IT rental records and six-month inspections', () => {
  it('disposed unknown-history stock cannot mark a live current inspection group overdue', async () => {
    const f = fresh();
    f.ds.itAssets.splice(1);
    f.ds.itAssets.push({ ...f.a, id: 'disposed-synthetic', tag: 'DISPOSED', status: 'disposed' });
    await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id, 0, '2026-05-01'));
    const p = await f.svc.itPlan(f.mgr, 'month', '2026-11-01');
    const checks = p.dues.filter((d) => d.what === 'check');
    expect(checks).toHaveLength(1);
    expect(checks[0].overdue).toBe(false);
  });

  it('existing Plan and asset KPI use inspection ledger rather than yearly inventory dates', async () => {
    const f = fresh();
    f.ds.itAssets.splice(1);
    f.a.lastCheckedOn = '2026-11-01';
    let plan = await f.svc.itPlan(f.mgr, 'month', '2026-11-01');
    expect(plan.dues.some((d) => d.what === 'check' && d.key.startsWith('inspection:'))).toBe(true);
    expect((await f.svc.itBoard(f.mgr)).assets[0].checkLate).toBe(true);
    await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id, 0, '2026-08-31'));
    plan = await f.svc.itPlan(f.mgr, 'month', '2026-11-01');
    expect(plan.dues.filter((d) => d.what === 'check')).toHaveLength(0);
    expect((await f.svc.itBoard(f.mgr)).assets[0]).toMatchObject({
      checkLate: false,
      lastInspectionOn: '2026-08-31',
      nextInspectionOn: '2027-02-28',
    });
  });

  it('typed job-log storage failure after insertion is never mislabeled terminal rejection', async () => {
    const f = fresh();
    const update = f.store.update.bind(f.store);
    f.store.update = (async (table: string, id: string, patch: any) => {
      if (table === 'itJobs') throw new BadRequest('Synthetic update failure');
      return update(table as any, id, patch);
    }) as any;
    await expect(f.s.save(f.ex, 'asset_inspection', inspect(f.a.id))).rejects.toThrow(/could not confirm completion/);
    expect(f.ds.itOperationalReceipts).toHaveLength(0);
  });

  it('adds the immutable inspection reference/evidence to the existing checker packet before submission', async () => {
    const f = fresh(),
      p = inspect(f.a.id);
    const r = await f.s.save(f.ex, 'asset_inspection', p);
    const j = f.ds.itJobs.find((j) => j.id === p.jobId)!;
    expect(j.log[j.log.length - 1]).toMatchObject({ what: 'note', byId: f.ex.id });
    expect(j.log[j.log.length - 1].note).toContain(r.recordId!);
    expect(j.log[j.log.length - 1].note).toContain(p.evidence);
    expect(j.log[j.log.length - 1].note).toContain(p.findings);
    expect(j.status).toBe('doing');
    expect(j.acceptedAt).toBe(null);
  });

  it('name-only legacy acceptance is not independent evidence and offset timestamps compare by instant', async () => {
    const f = fresh(),
      p = inspect(f.a.id);
    await f.s.save(f.ex, 'asset_inspection', p);
    const j = f.ds.itJobs.find((j) => j.id === p.jobId)!;
    j.status = 'accepted';
    j.acceptedAt = '2026-11-01T02:30:00-01:00';
    j.log = [{ what: 'accept', at: j.acceptedAt, by: 'Legacy name', note: 'Legacy note' } as any];
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('recorded_unreviewed');
    j.log[0].byId = f.mgr.id;
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('linked_job_accepted');
    j.acceptedAt = '2026-11-01T03:30:00+01:00';
    j.log[0].at = j.acceptedAt;
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('recorded_unreviewed');
  });

  it('inspection links to existing independent job review, never self-certifies', async () => {
    const f = fresh();
    const p = inspect(f.a.id);
    expect((await f.s.save(f.ex, 'asset_inspection', p)).terminal).toBe('committed');
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('recorded_unreviewed');
    const job = f.ds.itJobs.find((j) => j.id === p.jobId)!;
    job.status = 'accepted';
    job.acceptedAt = now;
    job.log.push({ at: now, by: f.ex.name, byId: f.ex.id, what: 'accept', note: 'Forged selfcheck' });
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('recorded_unreviewed');
    job.log.push({ at: now, by: f.mgr.name, byId: f.mgr.id, what: 'accept', note: 'Existing job accepted by Manager' });
    expect((await f.s.board(f.ex)).inspections[0].reviewStatus).toBe('linked_job_accepted');
    expect((await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id, 1))).terminal).toBe('rejected');
  });
  it('rejects another person’s or already completed inspection job', async () => {
    const f = fresh(),
      j = f.ds.itJobs.find((j) => j.id === 'synthetic-inspection-job')!;
    j.assigneeId = f.mgr.id;
    expect((await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id))).terminal).toBe('rejected');
    j.assigneeId = f.ex.id;
    j.status = 'accepted';
    expect((await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id))).terminal).toBe('rejected');
  });
  it('legacy bill projection preserves recorded facts without invented currency or rates', async () => {
    const f = fresh();
    f.ds.itRentalBills.push({
      id: 'legacy',
      companyId: f.a.ownerId,
      period: '2025-01',
      lines: [],
      total: 123,
      invoiceRef: 'OLD',
      issuedBy: 'Recorded name',
      issuedAt: now,
      paid: null,
    });
    const b = (await f.s.board(f.ex)).bills[0];
    expect(b).toMatchObject({
      source: 'legacy_unverified',
      currency: null,
      rateId: null,
      rateVersion: null,
      assetSnapshot: [],
      total: 123,
      paid: null,
    });
  });
  it('mixed asset kinds produce canonical SQL-compatible line order', async () => {
    const f = fresh(),
      other = f.ds.itAssets[1];
    f.a.kind = 'LAPTOP';
    other.kind = 'DESKTOP';
    other.ownerId = f.a.ownerId;
    other.status = 'in_use';
    const r = await f.s.save(f.mgr, 'rental_rates', rate()),
      p = bill(f, r.recordId!);
    p.assetRefs.push({ id: other.id, version: assetBillingVersion(other) });
    expect((await f.s.save(f.ex, 'rental_bill', p)).terminal).toBe('committed');
    expect(f.ds.itRentalBills[0].lines.map((l) => l.kind)).toEqual(['DESKTOP', 'LAPTOP']);
  });
  it('asset status transition serialized first invalidates billing selection', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate()),
      p = bill(f, r.recordId!);
    const [, saved] = await Promise.all([f.svc.setItAsset(f.ex, f.a.id, 'spare', null), f.s.save(f.ex, 'rental_bill', p)]);
    expect(saved.terminal).toBe('rejected');
    expect(f.ds.itRentalBills).toHaveLength(0);
  });

  it('starts with no assumed rates or health', async () => {
    const f = fresh();
    const b = await f.s.board(f.ex);
    expect(b.rateVersions).toEqual([]);
    expect(b.assets.find((a) => a.id === f.a.id)).toMatchObject({
      lastCondition: null,
      lastInspectionOn: null,
      nextInspectionOn: null,
      inspectionState: 'initial_check_needed',
    });
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, 'missing'))).terminal).toBe('rejected');
  });
  it('only Manager sets rates; exact zero differs from missing', async () => {
    const f = fresh();
    expect((await f.s.save(f.ex, 'rental_rates', rate())).terminal).toBe('rejected');
    const r = await f.s.save(f.mgr, 'rental_rates', { ...rate(), monthly: { [f.a.kind]: 0 } });
    expect(r.terminal).toBe('committed');
    const b = await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!));
    expect(b.terminal).toBe('committed');
    expect(f.ds.itRentalBills[0].total).toBe(0);
  });
  it('staff prepares bill with immutable actual snapshot and no assumed payment', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate());
    const result = await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!));
    expect(result.terminal).toBe('committed');
    const before = JSON.stringify(f.ds.itRentalBills[0]);
    expect(f.ds.itRentalBills[0]).toMatchObject({
      paid: null,
      source: 'configured_rates',
      rateId: r.recordId,
      currency: 'MYR',
      rateVersion: 1,
      rateEffectiveOn: '2026-11-01',
    });
    await f.s.save(f.mgr, 'rental_rates', { ...rate(1), monthly: { [f.a.kind]: 999 } });
    expect(JSON.stringify(f.ds.itRentalBills[0])).toBe(before);
  });
  it('stale rates, malformed amounts and midmonth effectiveness reject without writes', async () => {
    const f = fresh();
    for (const p of [
      { ...rate(), monthly: { LAPTOP: -1 } },
      { ...rate(), monthly: { LAPTOP: 1.234 } },
      { ...rate(), monthly: { LAPTOP: '100' } },
      { ...rate(), monthly: {} },
      { ...rate(), effectiveOn: '2026-11-02' },
      { ...rate(), currency: 'USD' },
    ])
      expect((await f.s.save(f.mgr, 'rental_rates', p)).terminal).toBe('rejected');
    expect(f.ds.itRentalRates).toHaveLength(0);
    await f.s.save(f.mgr, 'rental_rates', rate());
    expect((await f.s.save(f.mgr, 'rental_rates', rate())).terminal).toBe('rejected');
  });
  it('future-only or missing kind rate never falls back to demo rates', async () => {
    const f = fresh();
    const r = await f.s.save(f.mgr, 'rental_rates', { ...rate(), effectiveOn: '2026-12-01' });
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!))).terminal).toBe('rejected');
    const r2 = await f.s.save(f.mgr, 'rental_rates', { ...rate(1), monthly: { [f.a.kind === 'PHONE' ? 'LAPTOP' : 'PHONE']: 1 } });
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, r2.recordId!))).terminal).toBe('rejected');
  });
  it('rejects stale asset versions, unlinked stock, duplicates and future periods', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate()),
      p = bill(f, r.recordId!);
    f.a.assignedTo = 'Changed holder';
    expect((await f.s.save(f.ex, 'rental_bill', p)).terminal).toBe('rejected');
    const p2 = bill(f, r.recordId!);
    expect((await f.s.save(f.ex, 'rental_bill', { ...p2, assetRefs: [...p2.assetRefs, ...p2.assetRefs] })).terminal).toBe('rejected');
    expect((await f.s.save(f.ex, 'rental_bill', { ...bill(f, r.recordId!), period: '2026-12' })).terminal).toBe('rejected');
    f.a.ownerId = 'unlinked';
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!))).terminal).toBe('rejected');
  });
  it('different IDs racing same period create only one bill', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate());
    const rr = await Promise.all([
      f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!)),
      f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!)),
    ]);
    expect(rr.map((r) => r.terminal)).toEqual(['committed', 'rejected']);
    expect(f.ds.itRentalBills).toHaveLength(1);
  });
  it('an asset transfer cannot bill the same asset twice in one month', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate());
    await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!));
    f.a.ownerId = f.ds.companies[1].id;
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!))).terminal).toBe('rejected');
  });
  it('records actual historical amount without fabricating rates or payment', async () => {
    const f = fresh();
    const r = await f.s.save(f.ex, 'rental_history', {
      requestId: uuid(),
      companyId: f.a.ownerId,
      period: '2026-10',
      invoiceRef: 'OLD-001',
      amount: 123.45,
      currency: 'MYR',
      evidence: 'Existing invoice reference',
      note: 'Transcribed existing record',
    });
    expect(r.terminal).toBe('committed');
    expect(f.ds.itRentalBills[0]).toMatchObject({
      total: 123.45,
      source: 'historical_record',
      paid: null,
      lines: [],
      assetSnapshot: [],
      rateId: null,
      rateVersion: null,
    });
  });
  it('staff cannot mark paid; Finance retains payment record authority, never execution', async () => {
    const f = fresh(),
      r = await f.s.save(f.mgr, 'rental_rates', rate()),
      b = await f.s.save(f.ex, 'rental_bill', bill(f, r.recordId!));
    await expect(f.svc.itRentPaid(f.ex, b.recordId!, 'BANK-REF')).rejects.toThrow();
    await expect(f.svc.itRentPaid(f.fd, b.recordId!, 'BANK-REF')).rejects.toThrow(/scoped/);
    f.fd.companyIds = [f.a.ownerId];
    await f.svc.itRentPaid(f.fd, b.recordId!, 'BANK-REF');
    expect(f.ds.itRentalBills[0].paid?.ref).toBe('BANK-REF');
  });
  it('all calendar-month calculations clamp month end and preserve leap rules', () => {
    expect(sixCalendarMonths('2026-08-31')).toBe('2027-02-28');
    expect(sixCalendarMonths('2023-08-31')).toBe('2024-02-29');
    expect(sixCalendarMonths('2024-02-29')).toBe('2024-08-29');
    expect(sixCalendarMonths('2026-01-31')).toBe('2026-07-31');
    expect(() => sixCalendarMonths('2026-02-30')).toThrow();
  });
  it('every asset kind requires a real recorded inspection, not old check/service dates', async () => {
    const f = fresh();
    for (const a of f.ds.itAssets) {
      a.lastCheckedOn = '2026-10-31';
      a.nextServiceOn = '2027-12-31';
    }
    const b = await f.s.board(f.ex);
    expect(b.assets.every((a) => a.inspectionState === 'initial_check_needed')).toBe(true);
    const r = await f.s.save(f.ex, 'asset_inspection', inspect(f.a.id, 0, '2026-08-31'));
    expect(r.terminal).toBe('committed');
    expect(f.ds.itAssetInspections[0].nextDueOn).toBe('2027-02-28');
    expect(f.a.lastCheckedOn).toBe('2026-10-31');
  });
  it('unsafe or attention conditions require follow-up and never imply healthy', async () => {
    const f = fresh();
    expect((await f.s.save(f.ex, 'asset_inspection', { ...inspect(f.a.id), condition: 'unsafe' })).terminal).toBe('rejected');
    expect(
      (await f.s.save(f.ex, 'asset_inspection', { ...inspect(f.a.id), condition: 'unsafe', followUp: 'Isolate device and investigate' }))
        .terminal,
    ).toBe('committed');
    expect((await f.s.board(f.ex)).assets.find((a) => a.id === f.a.id)?.lastCondition).toBe('unsafe');
    expect(f.a.status).toBe('in_use');
  });
  it('stale/concurrent inspections preserve one winner and reject fake dates/empty evidence', async () => {
    const f = fresh();
    const rr = await Promise.all([
      f.s.save(f.ex, 'asset_inspection', inspect(f.a.id)),
      f.s.save(f.ex, 'asset_inspection', inspect(f.a.id)),
    ]);
    expect(rr.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
    for (const p of [
      { ...inspect(f.a.id, 1), inspectedOn: '2026-12-01' },
      { ...inspect(f.a.id, 1), inspectedOn: '2026-02-30' },
      { ...inspect(f.a.id, 1), evidence: '' },
      { ...inspect(f.a.id, 1), inspectedOn: '2026-10-31' },
    ])
      expect((await f.s.save(f.ex, 'asset_inspection', p)).terminal).toBe('rejected');
  });
  it('same-ID retry recovers once, abandoned delayed saves cannot later commit', async () => {
    const f = fresh(),
      p = rate();
    const rr = await Promise.all([f.s.save(f.mgr, 'rental_rates', p), f.s.save(f.mgr, 'rental_rates', p)]);
    expect(rr[0].recordId).toBe(rr[1].recordId);
    expect(f.ds.itRentalRates).toHaveLength(1);
    const q = inspect(f.a.id);
    expect(await f.s.abandon(f.ex, { requestId: q.requestId, kind: 'asset_inspection' })).toMatchObject({ terminal: 'rejected' });
    await expect(f.s.save(f.ex, 'asset_inspection', q)).rejects.toThrow(/permanently bound/);
  });
  it('owner-bound lookup, terminal validation rejection and no raw sensitive audit payload', async () => {
    const f = fresh(),
      p = { ...rate(), monthly: { LAPTOP: -10 } };
    await f.s.save(f.mgr, 'rental_rates', p);
    expect(await f.s.receipt(f.mgr, { requestId: p.requestId, kind: 'rental_rates' })).toMatchObject({ found: true, terminal: 'rejected' });
    expect(await f.s.receipt(f.ex, { requestId: p.requestId, kind: 'rental_rates' })).toMatchObject({ found: false });
    expect(JSON.stringify(f.ds.itOperationalReceipts)).not.toContain(p.evidence);
  });
  it('read-only leaders/auditor/Finance cannot edit and HR/ordinary user cannot see registers', async () => {
    const f = fresh();
    for (const u of f.ds.users.filter((u) => u.id === 'u-fauzan' || u.opsTier === 'coo' || u.department === 'audit' || u.id === f.fd.id)) {
      expect((await f.s.board(u)).canSetRates).toBe(false);
      await expect(f.s.save(u, 'rental_rates', rate())).rejects.toThrow();
    }
    await expect(f.s.board(f.ds.users.find((u) => u.id === 'u-pwvsb-hr')!)).rejects.toThrow();
  });
  it('missing protected schema blocks both billing and Finance payment recording', async () => {
    const f = fresh();
    f.store.itOperationsProblems = async () => ['IT_OPERATIONS_SCHEMA_UNAVAILABLE'];
    expect(await f.s.board(f.ex)).toMatchObject({ configuration: 'setup_required', canPrepareBill: false, canInspect: false });
    await expect(f.s.save(f.mgr, 'rental_rates', rate())).rejects.toThrow(/setup/);
    await expect(f.svc.itRentPaid(f.fd, 'missing', 'REF')).rejects.toThrow(/setup/);
  });
  it('current IT staff can manually migrate existing stock without guessed purchase values', async () => {
    const f = fresh();
    const s = new ItManualService(f.store, () => now);
    const r = await s.create(f.ex, 'asset', {
      requestId: uuid(),
      tag: 'STAFF-MIG-1',
      serial: 'ACTUAL-SERIAL-1',
      kind: 'LAPTOP',
      model: 'Existing model',
      companyId: null,
      unitLabel: '',
      location: 'Recorded location',
      boughtOn: null,
      warrantyTo: null,
    });
    expect(r.terminal).toBe('committed');
    expect(f.ds.itAssets.find((a) => a.id === r.recordId)).toMatchObject({ ownerId: 'unlinked', boughtOn: '', purchaseId: null });
  });
});
