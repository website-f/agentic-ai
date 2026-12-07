import { describe, it, expect } from 'vitest';
import {
  generateDataset,
  MemoryStore,
  ItCorrectionService,
  ItManualService,
  itCorrectionHash,
  assetBillingVersion,
  PrimaService,
} from '../src';
const now = '2026-11-01T09:45:00Z';
let n = 0;
const uuid = () => `11111111-1111-4111-8111-${String(++n).padStart(12, '0')}`;
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now }),
    store = new MemoryStore(ds),
    u = ds.users.find((u) => u.id === 'u-it-mgr')!,
    ex = ds.users.find((u) => u.id === 'u-it-ex1')!;
  u.companyIds = [ds.companies[0].id];
  ex.companyIds = [ds.companies[0].id];
  const a = ds.itAssets[0];
  a.ownerId = u.companyIds[0];
  a.status = 'spare';
  a.serial = 'SYN-SERIAL';
  return { ds, store, u, ex, a, s: new ItCorrectionService(store, () => now), manual: new ItManualService(store, () => now) };
};
const input = (a: any) => ({
  requestId: uuid(),
  id: a.id,
  expectedHash: itCorrectionHash(a),
  reason: 'Verified inventory label',
  serial: a.serial,
  model: 'Verified model',
  location: a.location,
  warrantyTo: null,
});
async function intake(f: ReturnType<typeof fresh>) {
  const r = await f.manual.create(f.u, 'intake', {
    requestId: uuid(),
    kind: 'join',
    personUserId: null,
    personName: 'Synthetic person',
    jobTitle: 'Synthetic title',
    companyId: null,
    unitLabel: '',
    on: '2026-11-02',
    ownerStaffId: f.ex.id,
  });
  return f.ds.itOnboarding.find((x) => x.id === r.recordId)!;
}
async function system(f: ReturnType<typeof fresh>) {
  const r = await f.manual.create(f.ex, 'system', {
    requestId: uuid(),
    name: 'Synthetic system',
    kind: 'other',
    companyId: null,
    unitLabel: '',
    note: 'Pending setup',
  });
  return f.ds.itAccounts.find((x) => x.id === r.recordId)!;
}
describe('bounded IT descriptive corrections', () => {
  it('updates only allowed fields with audit, revision, receipt and unchanged historical snapshot', async () => {
    const f = fresh(),
      oldVersion = assetBillingVersion(f.a),
      bills = JSON.stringify(f.ds.itRentalBills);
    const p = input(f.a),
      r = await f.s.save(f.ex, 'asset', p);
    expect(r.terminal).toBe('committed');
    const a = f.ds.itAssets.find((x) => x.id === f.a.id)!;
    expect(a.model).toBe('Verified model');
    expect(a.correction).toMatchObject({ version: 1, byId: f.ex.id, previousHash: p.expectedHash });
    expect(assetBillingVersion(a)).not.toBe(oldVersion);
    expect(JSON.stringify(f.ds.itRentalBills)).toBe(bills);
    expect(f.ds.audit.some((x) => x.action === 'it.correction.asset')).toBe(true);
  });
  it('explicit unknown values stay blank/null without guessed defaults', async () => {
    const f = fresh();
    expect((await f.s.save(f.u, 'asset', { ...input(f.a), serial: '', model: '', location: '', warrantyTo: null })).terminal).toBe(
      'committed',
    );
    expect(f.ds.itAssets[0]).toMatchObject({ serial: '', model: '', location: '', warrantyTo: null });
  });
  it('same UUID replays; changed payload and abandoned attempts cannot commit', async () => {
    const f = fresh(),
      p = input(f.a);
    await f.s.save(f.u, 'asset', p);
    expect(await f.s.save(f.u, 'asset', p)).toMatchObject({ terminal: 'committed', replayed: true });
    await expect(f.s.save(f.u, 'asset', { ...p, model: 'Changed' })).rejects.toThrow(/permanently/);
    const q = { ...input(f.ds.itAssets[0]), model: 'Another model' };
    await f.manual.abandon(f.u, { requestId: q.requestId, kind: 'asset' });
    await expect(f.s.save(f.u, 'asset', q)).rejects.toThrow(/permanently/);
  });
  it('concurrent stale edits have one winner', async () => {
    const f = fresh(),
      a = input(f.a),
      b = { ...a, requestId: uuid(), model: 'Second edit' };
    const rs = await Promise.all([f.s.save(f.u, 'asset', a), f.s.save(f.ex, 'asset', b)]);
    expect(rs.map((r) => r.terminal).sort()).toEqual(['committed', 'rejected']);
  });
  it('rejects immutable injection, missing reason/hash and bad calendar dates terminally', async () => {
    for (const change of [
      { ownerId: 'other' },
      { reason: '' },
      { expectedHash: 'bad' },
      { warrantyTo: '2026-02-30' },
      { serial: 'ß111' },
    ]) {
      const f = fresh(),
        before = JSON.stringify(f.a);
      expect((await f.s.save(f.u, 'asset', { ...input(f.a), ...change })).terminal).toBe('rejected');
      expect(JSON.stringify(f.a)).toBe(before);
    }
  });
  it('rejects normalized duplicate serial including fullwidth and spaces', async () => {
    const f = fresh();
    f.ds.itAssets[1].serial = 'AB-123';
    expect((await f.s.save(f.u, 'asset', { ...input(f.a), serial: 'ＡＢ -１２３' })).terminal).toBe('rejected');
  });
  it('legacy nonASCII identifiers hold new known serials but do not block descriptive or unknown corrections', async () => {
    const f = fresh();
    f.ds.itAssets[1].serial = 'ß111';
    expect((await f.s.save(f.u, 'asset', { ...input(f.a), serial: 'NEW-123' })).terminal).toBe('rejected');
    expect((await f.s.save(f.u, 'asset', input(f.a))).terminal).toBe('committed');
    const a = f.ds.itAssets[0];
    expect((await f.s.save(f.u, 'asset', { ...input(a), serial: '' })).terminal).toBe('committed');
  });
  it('does not expose or correct another company even in MemoryStore', async () => {
    const f = fresh();
    f.u.companyIds = [];
    expect((await f.s.board(f.u)).rows.some((x) => x.id === f.a.id)).toBe(false);
    expect((await f.s.save(f.u, 'asset', input(f.a))).terminal).toBe('rejected');
  });
  it('honors explicitly scoped authoritative central-employer assets without adding grants', async () => {
    const f = fresh();
    f.a.ownerId = 'pwvsb';
    f.u.companyIds = ['pwvsb'];
    expect((await f.s.board(f.u)).rows.some((r) => r.id === f.a.id)).toBe(true);
    expect((await f.s.save(f.u, 'asset', input(f.a))).terminal).toBe('committed');
    expect(f.ds.audit.find((x) => x.action === 'it.correction.asset')?.companyId).toBe(null);
    f.u.companyIds = [];
    expect((await f.s.board(f.u)).rows.some((r) => r.id === f.a.id)).toBe(false);
  });
  it('normalizes production MYT offset to the UTC correction audit instant', async () => {
    const f = fresh(),
      s = new ItCorrectionService(f.store, () => '2026-11-01T17:45:00+08:00');
    expect((await s.save(f.u, 'asset', input(f.a))).terminal).toBe('committed');
    expect(f.ds.itAssets[0].correction?.at).toBe('2026-11-01T09:45:00.000Z');
  });
  it('rejects inactive, integration and nonIT actors', async () => {
    for (const change of [{ integration: { name: 'synthetic' } }, { department: 'finance' }, { role: 'director' }]) {
      const f = fresh();
      Object.assign(f.u, change);
      await expect(f.s.board(f.u)).rejects.toThrow();
      await expect(f.s.save(f.u, 'asset', input(f.a))).rejects.toThrow();
    }
  });
  it('intake assigned executive can correct date; completed evidence blocks further correction', async () => {
    const f = fresh(),
      a = await intake(f),
      p = {
        requestId: uuid(),
        id: a.id,
        expectedHash: itCorrectionHash(a),
        reason: 'Verified start date',
        on: '2026-11-03',
        personName: a.personName,
        jobTitle: a.jobTitle,
      };
    expect((await f.s.save(f.ex, 'intake', p)).terminal).toBe('committed');
    const row = f.ds.itOnboarding.find((x) => x.id === a.id)!;
    row.steps[0].doneAt = now;
    expect(
      (await f.s.save(f.ex, 'intake', { ...p, requestId: uuid(), expectedHash: itCorrectionHash(row), on: '2026-11-04' })).terminal,
    ).toBe('rejected');
    expect((await f.s.board(f.ex)).rows.find((x) => x.id === row.id)).toMatchObject({
      canEdit: false,
      blockedReason: 'completed_evidence_requires_reopen_review',
    });
  });
  it('unassigned executive and linked identity rename are denied', async () => {
    const f = fresh(),
      a = await intake(f),
      other = f.ds.users.find((x) => x.id === 'u-it-ex2')!;
    const p = {
      requestId: uuid(),
      id: a.id,
      expectedHash: itCorrectionHash(a),
      reason: 'Verified details',
      on: '2026-11-03',
      personName: 'Changed person',
      jobTitle: a.jobTitle,
    };
    expect((await f.s.save(other, 'intake', p)).terminal).toBe('rejected');
    a.manual!.personUserId = other.id;
    expect((await f.s.save(f.ex, 'intake', { ...p, requestId: uuid(), expectedHash: itCorrectionHash(a) })).terminal).toBe('rejected');
  });
  it('system creator can correct note but cannot rename reviewed/access-bearing system', async () => {
    const f = fresh(),
      a = await system(f);
    a.reviewedOn = '2026-10-01';
    const p = {
      requestId: uuid(),
      id: a.id,
      expectedHash: itCorrectionHash(a),
      reason: 'Clarify operational note',
      name: a.name,
      note: 'Updated non-secret note',
    };
    expect((await f.s.save(f.ex, 'system', p)).terminal).toBe('committed');
    const row = f.ds.itAccounts.find((x) => x.id === a.id)!;
    expect((await f.s.board(f.ex)).rows.find((x) => x.id === a.id)?.editableFields).toEqual(['note']);
    expect(
      (await f.s.save(f.ex, 'system', { ...p, requestId: uuid(), expectedHash: itCorrectionHash(row), name: 'Renamed' })).terminal,
    ).toBe('rejected');
    expect(row.reviewedOn).toBe('2026-10-01');
  });
  it('cleanup is unknown provenance, never an archive permission or protected identity payload', async () => {
    const f = fresh(),
      b = await f.s.board(f.u),
      row = b.rows.find((x) => x.id === f.a.id)!;
    expect(row.cleanup).toMatchObject({ provenance: 'unknown', archiveEligible: false, dependencyCompleteness: 'unknown' });
    expect(JSON.stringify(b)).not.toContain('passwordHash');
    expect(b.rows.every((r) => ['asset', 'system', 'intake'].includes(r.kind))).toBe(true);
  });
  it('storage-stage typed failures remain uncertain, never terminal rejected', async () => {
    const f = fresh();
    f.store.audit = async () => {
      throw new Error('private provider detail');
    };
    await expect(f.s.save(f.u, 'asset', input(f.a))).rejects.toThrow('Correction outcome unavailable');
    expect(f.ds.itManualReceipts).toHaveLength(0);
  });
  it('missing schema blocks every correction and exposes setup capability', async () => {
    const f = fresh();
    f.store.itManualProblems = async () => ['IT_MANUAL_FUNCTION_BOUNDARY'];
    expect((await f.s.board(f.u)).rows.every((x) => !x.canEdit)).toBe(true);
    await expect(f.s.save(f.u, 'asset', input(f.a))).rejects.toThrow(/not configured/);
  });
  it('existing itAct dispatch reaches exact action with current identity', async () => {
    const f = fresh(),
      s = new PrimaService(f.store, () => now);
    expect(await s.itAct(f.u, 'correctAsset', input(f.a))).toMatchObject({ terminal: 'committed' });
  });
});
