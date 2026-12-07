import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, ItManualService, ItCleanupService, cleanupHash, PrimaService, liveItRows } from '../src';
const now = '2026-11-01T14:00:00Z';
let number = 0;
const uuid = () => `11111111-1111-4111-8111-${String(++number).padStart(12, '0')}`;
async function fresh(kind: 'asset' | 'system' | 'intake' = 'asset') {
  const ds = generateDataset({ today: '2026-11-01', now }),
    store = new MemoryStore(ds),
    exec = ds.users.find((u) => u.id === 'u-it-ex1')!,
    lead = ds.users.find((u) => u.itRole === 'lead')!,
    manager = ds.users.find((u) => u.id === 'u-it-mgr')!;
  const company = ds.companies[0].id;
  for (const u of [exec, lead, manager]) u.companyIds = [company];
  const manual = new ItManualService(store, () => now),
    requestId = uuid();
  const payload =
    kind === 'asset'
      ? {
          tag: `DEMO-${requestId}`,
          serial: `SER-${requestId}`,
          kind: 'LAPTOP',
          model: 'Synthetic laptop',
          location: 'Synthetic lab',
          boughtOn: null,
          warrantyTo: null,
        }
      : kind === 'system'
        ? { name: 'Synthetic sandbox', kind: 'other', note: 'Demo sandbox only' }
        : {
            kind: 'join',
            personUserId: null,
            personName: 'Synthetic person',
            jobTitle: 'Synthetic test role',
            on: '2026-11-02',
            ownerStaffId: exec.id,
          };
  const result = await manual.create(exec, kind, { requestId, companyId: company, unitLabel: '', ...payload });
  expect(result.terminal).toBe('committed');
  const table = kind === 'asset' ? 'itAssets' : kind === 'system' ? 'itAccounts' : 'itOnboarding';
  const row = await store.get(table, result.recordId!)!;
  return { ds, store, exec, lead, manager, company, row: row!, kind, s: new ItCleanupService(store, () => now) };
}
const nomination = (f: Awaited<ReturnType<typeof fresh>>) => ({
  requestId: uuid(),
  kind: f.kind,
  recordId: f.row.id,
  expectedHash: cleanupHash(f.row),
  originSummary: 'Synthetic training record created only for this test',
  originProof: 'Synthetic training fixture document TEST-001',
});
async function nominate(f: Awaited<ReturnType<typeof fresh>>) {
  const r = await f.s.save(f.exec, 'nominate', nomination(f));
  expect(r.terminal).toBe('committed');
  return f.ds.itCleanupNominations.find((n) => n.id === r.recordId)!;
}
const decide = (n: any, over = {}) => ({
  requestId: uuid(),
  nominationId: n.id,
  expectedVersion: n.version,
  classification: 'verified_demo',
  decision: 'archive',
  reason: 'Compared original training evidence; this is only a demo record.',
  evidenceReviewed: true,
  ...over,
});
async function archive(f: Awaited<ReturnType<typeof fresh>>) {
  const n = await nominate(f),
    r = await f.s.save(f.lead, 'decide', decide(n));
  expect(r.terminal).toBe('committed');
  return f.ds.itCleanupNominations.find((x) => x.id === n.id)!;
}
describe('controlled recoverable demo cleanup', () => {
  for (const kind of ['asset', 'system', 'intake'] as const)
    it(`archives and restores same ${kind} ID without deleting receipts/history`, async () => {
      const f = await fresh(kind),
        original = JSON.stringify(f.row),
        receipts = JSON.stringify(f.ds.itManualReceipts),
        n = await archive(f);
      expect(await f.store.itCleanupArchived(kind, f.row.id)).toBe(true);
      expect(
        JSON.stringify(await f.store.get(kind === 'asset' ? 'itAssets' : kind === 'system' ? 'itAccounts' : 'itOnboarding', f.row.id)),
      ).toBe(original);
      expect(JSON.stringify(f.ds.itManualReceipts)).toBe(receipts);
      const a = f.ds.itCleanupArchives[0];
      const r = await f.s.save(f.lead, 'restore', {
        requestId: uuid(),
        nominationId: n.id,
        expectedVersion: n.version,
        expectedArchiveVersion: a.version,
        expectedHash: a.recordHash,
        reason: 'Restore the reviewed same-ID training record.',
      });
      expect(r.terminal).toBe('committed');
      expect(await f.store.itCleanupArchived(kind, f.row.id)).toBe(false);
      expect(f.ds.itCleanupArchives[0].history).toHaveLength(2);
    });
  it('Manager, nominator, creator, revoked-company and stale version cannot archive', async () => {
    const f = await fresh(),
      n = await nominate(f);
    for (const u of [f.manager, f.exec]) expect((await f.s.save(u, 'decide', decide(n))).terminal).toBe('rejected');
    expect((await f.s.save(f.lead, 'decide', decide(n, { expectedVersion: 99 }))).terminal).toBe('rejected');
    f.lead.companyIds = [];
    expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
    expect(f.ds.itCleanupArchives).toHaveLength(0);
  });
  it('requires explicit reviewed demo classification; real/mixed cannot be promoted', async () => {
    const f = await fresh(),
      n = await nominate(f);
    expect((await f.s.save(f.lead, 'decide', decide(n, { evidenceReviewed: false }))).terminal).toBe('rejected');
    const held = await f.s.save(f.lead, 'decide', decide(n, { classification: 'real', decision: 'hold' }));
    expect(held.terminal).toBe('committed');
    const current = f.ds.itCleanupNominations[0];
    expect((await f.s.save(f.lead, 'decide', decide(current))).terminal).toBe('rejected');
    expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
  });
  it('never infers demo from legacy/manual labels, unknown creator or unlinked company', async () => {
    const f = await fresh();
    f.row.manual!.createdById = 'missing-person';
    expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
    f.row.manual!.createdById = f.exec.id;
    f.row.manual!.companyId = null;
    (f.row as any).ownerId = 'unlinked';
    expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
  });
  it('keeps dependent financial records held and exposes hold vs archive separately', async () => {
    const f = await fresh();
    f.ds.itRentalBills.push({ ...f.ds.itRentalBills[0], id: 'synthetic-dependency', assetSnapshot: [{ id: f.row.id }] } as any);
    const n = await nominate(f),
      b = await f.s.board(f.lead);
    expect(b.nominations[0].canDecide).toBe(true);
    expect(b.nominations[0].canArchive).toBe(false);
    expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
  });
  it('protects actual new procurement and replacement snapshots', async () => {
    for (const table of ['itProcurementPackets', 'itRentalCorrectionRequests', 'itRentalReplacements'] as const) {
      const f = await fresh();
      (f.ds[table] as unknown[]).push({
        id: 'synthetic-dependent',
        receipts: [{ assetIds: [f.row.id] }],
        proposedBill: { assetSnapshot: [{ id: f.row.id }] },
      });
      const n = await nominate(f);
      expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
    }
  });
  it('blocks root edits/new reference writes but retains serial reservations and original lookup', async () => {
    const f = await fresh();
    await archive(f);
    expect(await liveItRows(f.store, 'itAssets')).not.toContainEqual(f.row);
    await expect(f.store.update('itAssets', f.row.id, { location: 'Changed' })).rejects.toThrow(/Archived/);
    await expect(f.store.insert('itAssetInspections', { id: 'bad', assetId: f.row.id } as any)).rejects.toThrow(/archived/);
    expect(await f.store.get('itAssets', f.row.id)).toBeDefined();
    const manual = new ItManualService(f.store, () => now);
    expect(
      (
        await manual.create(f.exec, 'asset', {
          requestId: uuid(),
          companyId: f.company,
          unitLabel: '',
          tag: (f.row as any).tag,
          serial: 'NEW-SERIAL',
          kind: 'LAPTOP',
          model: 'Synthetic',
          location: 'Lab',
          boughtOn: null,
          warrantyTo: null,
        })
      ).terminal,
    ).toBe('rejected');
  });
  it('replays exact UUID, rejects changed payload and abandon prevents late original', async () => {
    const f = await fresh(),
      i = nomination(f),
      a = await f.s.save(f.exec, 'nominate', i);
    expect((await f.s.save(f.exec, 'nominate', i)).recordId).toBe(a.recordId);
    await expect(f.s.save(f.exec, 'nominate', { ...i, originProof: 'Different documentary reference' })).rejects.toThrow(/permanently/);
    const next = { ...nomination(f), requestId: uuid() };
    expect((await f.s.abandon(f.exec, { requestId: next.requestId, kind: 'nominate' })).terminal).toBe('rejected');
    expect((await f.s.save(f.exec, 'nominate', next)).terminal).toBe('rejected');
    expect(f.ds.itCleanupNominations).toHaveLength(1);
  });
  it('receipt recovery remains available to active owner after IT entitlement removal', async () => {
    const f = await fresh(),
      i = nomination(f);
    const r = await f.s.save(f.exec, 'nominate', i);
    f.exec.department = 'hr';
    expect((await f.s.receipt(f.exec, { requestId: i.requestId, kind: 'nominate' })).recordId).toBe(r.recordId);
    expect((await f.s.abandon(f.exec, { requestId: uuid(), kind: 'restore' })).terminal).toBe('rejected');
  });
  it('fails closed missing readiness/dependency capability and malformed enum arrays', async () => {
    const f = await fresh();
    expect((await f.s.save(f.exec, 'nominate', { ...nomination(f), kind: ['asset'] })).terminal).toBe('rejected');
    const n = await nominate(f);
    expect((await f.s.save(f.lead, 'decide', decide(n, { classification: ['verified_demo'] }))).terminal).toBe('rejected');
    f.store.itCleanupProblems = undefined as any;
    expect((await f.s.board(f.exec)).configuration).toBe('setup_required');
    await expect(f.s.save(f.exec, 'nominate', nomination(f))).rejects.toThrow(/setup/);
  });
  it('binds new group jobs to current nonarchived inventory while legacy group jobs hold', async () => {
    const f = await fresh();
    await archive(f);
    const svc = new PrimaService(f.store, () => now);
    const job = await svc.giveItJob(f.manager, {
      kind: 'check',
      title: 'Synthetic scoped inspection',
      detail: 'Check the remaining live inventory.',
      priority: 'P3',
      technical: true,
      assigneeId: f.exec.id,
      dueOn: '2026-11-02',
      planKey: `inspection:${f.company}:2026-11`,
    });
    expect(job.planAssetRefs!.assets.length).toBeGreaterThan(0);
    expect(job.planAssetRefs!.assets.some((a) => a.id === f.row.id)).toBe(false);
    await expect(f.store.update('itJobs', job.id, { planAssetRefs: { asOf: '2026-11-01', assets: [] } })).rejects.toThrow(
      /cannot be rewritten/,
    );
  });
  it('hash serialization uses lexical numeric keys rather than JavaScript object-key reordering', () => {
    expect(cleanupHash({ '2': 'b', '10': 'a' })).not.toBe(cleanupHash(['a', 'b']));
  });
});
it('restored marker is not rewritten by a later held nomination', async () => {
  const f = await fresh(),
    n = await archive(f),
    a = f.ds.itCleanupArchives[0];
  await f.s.save(f.lead, 'restore', {
    requestId: uuid(),
    nominationId: n.id,
    expectedVersion: n.version,
    expectedArchiveVersion: a.version,
    expectedHash: a.recordHash,
    reason: 'Restore original training row.',
  });
  const frozen = JSON.stringify(f.ds.itCleanupArchives[0]);
  const next = await nominate(f);
  const update = f.store.update.bind(f.store);
  f.store.update = async (table, id, patch) => {
    if (table === 'itCleanupArchives') throw Error('Unexpected marker rewrite');
    return update(table, id, patch);
  };
  expect((await f.s.save(f.lead, 'decide', decide(next, { classification: 'unknown', decision: 'hold' }))).terminal).toBe('committed');
  expect(JSON.stringify(f.ds.itCleanupArchives[0])).toBe(frozen);
});
it('real and mixed held classification never offers archive capability', async () => {
  const f = await fresh(),
    n = await nominate(f);
  await f.s.save(f.lead, 'decide', decide(n, { classification: 'mixed', decision: 'hold' }));
  expect((await f.s.board(f.lead)).nominations[0]).toMatchObject({ canDecide: true, canArchive: false, canRestore: false });
});
it('old group jobs remain protected while new inventory scope can exclude a different archived row', async () => {
  const f = await fresh();
  f.ds.itJobs.push({ ...f.ds.itJobs[0], id: 'legacy-group', planKey: `inspection:${f.company}:2026-12`, planAssetRefs: undefined });
  const n = await nominate(f);
  expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
});
it('malformed or unadmitted refs never bypass legacy group protection', async () => {
  for (const refs of [{}, { asOf: '2026-11-01', assets: [{ id: 'unrelated', hash: 'a'.repeat(64) }] }]) {
    const f = await fresh();
    f.ds.itJobs.push({ ...f.ds.itJobs[0], id: 'forged-legacy', planKey: `inspection:${f.company}:2026-12`, planAssetRefs: refs as any });
    const n = await nominate(f);
    expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
  }
});
it('existing non-group jobs cannot convert plan identity and scope is immutable', async () => {
  const f = await fresh(),
    j = f.ds.itJobs[0];
  await expect(f.store.update('itJobs', j.id, { planKey: `inspection:${f.company}:2026-12` })).rejects.toThrow(/cannot be converted/);
});
it('protective inventory dates use MYT business day at UTC midnight boundary', async () => {
  const f = await fresh(),
    svc = new PrimaService(f.store, () => '2026-11-01T20:00:00Z');
  const job = await svc.giveItJob(f.manager, {
    kind: 'check',
    title: 'Synthetic next-day inspection',
    detail: 'Actual protective inventory scope.',
    priority: 'P3',
    technical: true,
    assigneeId: f.exec.id,
    dueOn: '2026-11-03',
    planKey: `inspection:${f.company}:2026-11`,
  });
  expect(job.planAssetRefs!.asOf).toBe('2026-11-02');
  expect(f.ds.itCleanupPlanBindings.some((b) => b.jobId === job.id)).toBe(true);
});
it('storage/audit failure rolls back synthetic cleanup domain writes and leaves no false terminal receipt', async () => {
  const f = await fresh(),
    n = await nominate(f),
    before = JSON.stringify(f.ds.itCleanupNominations),
    i = decide(n);
  f.store.audit = async () => {
    throw Error('Synthetic storage failure');
  };
  await expect(f.s.save(f.lead, 'decide', i)).rejects.toThrow(/outcome unavailable/);
  expect(f.ds.itCleanupArchives).toHaveLength(0);
  expect(JSON.stringify(f.ds.itCleanupNominations)).toBe(before);
  expect(f.ds.itCleanupReceipts.some((r) => r.requestId === i.requestId)).toBe(false);
});
it('concurrent decisions serialize one archive winner and changed record hash is rejected', async () => {
  const f = await fresh(),
    n = await nominate(f),
    results = await Promise.all([f.s.save(f.lead, 'decide', decide(n)), f.s.save(f.lead, 'decide', decide(n))]);
  expect(results.filter((r) => r.terminal === 'committed')).toHaveLength(1);
  expect(f.ds.itCleanupArchives).toHaveLength(1);
  const g = await fresh(),
    m = await nominate(g);
  await g.store.update('itAssets', g.row.id, { location: 'Updated physical location' });
  expect((await g.s.save(g.lead, 'decide', decide(m))).terminal).toBe('rejected');
});
it('revoked company scope during asynchronous review never commits an archive', async () => {
  const f = await fresh(),
    n = await nominate(f),
    old = f.store.itCleanupDependencies.bind(f.store);
  f.store.itCleanupDependencies = async (...args) => {
    const r = await old(...args);
    f.lead.companyIds = [];
    return r;
  };
  expect((await f.s.save(f.lead, 'decide', decide(n))).terminal).toBe('rejected');
  expect(f.ds.itCleanupArchives).toHaveLength(0);
});
it('connected or mismatched-company manual records never advertise archive clearance', async () => {
  const f = await fresh();
  f.row.manual!.connection = 'connected' as any;
  expect((await f.s.board(f.exec)).records.find((r) => r.id === f.row.id)?.canNominate).toBe(false);
  expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
  f.row.manual!.connection = 'not_connected';
  f.row.manual!.companyId = f.ds.companies[1].id;
  expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
});
it('a restored then corrected source cannot overwrite the immutable original archive snapshot', async () => {
  const f = await fresh(),
    n = await archive(f),
    a = f.ds.itCleanupArchives[0];
  await f.s.save(f.lead, 'restore', {
    requestId: uuid(),
    nominationId: n.id,
    expectedVersion: n.version,
    expectedArchiveVersion: a.version,
    expectedHash: a.recordHash,
    reason: 'Restore same-ID test record.',
  });
  await f.store.update('itAssets', f.row.id, { location: 'Changed after restore' });
  f.row = (await f.store.get('itAssets', f.row.id))!;
  expect((await f.s.board(f.exec)).records.find((r) => r.id === f.row.id)?.blockedReasons).toContain('archive_snapshot_changed');
  expect((await f.s.save(f.exec, 'nominate', nomination(f))).terminal).toBe('rejected');
});
it('an older held nomination cannot bypass a newer pending nomination', async () => {
  const f = await fresh(),
    n = await nominate(f);
  await f.s.save(f.lead, 'decide', decide(n, { classification: 'unknown', decision: 'hold' }));
  const old = f.ds.itCleanupNominations[0];
  await nominate(f);
  expect((await f.s.board(f.lead)).nominations.find((x) => x.id === old.id)?.canArchive).toBe(false);
  expect((await f.s.save(f.lead, 'decide', decide(old))).terminal).toBe('rejected');
});

it('duplicate job inserts and malformed group keys cannot create private admission bindings', async () => {
  const f = await fresh(),
    svc = new PrimaService(f.store, () => now);
  const job = await svc.giveItJob(f.manager, {
    kind: 'check',
    title: 'Synthetic valid inventory scope',
    detail: 'Protective test scope only.',
    priority: 'P3',
    technical: true,
    assigneeId: f.exec.id,
    dueOn: '2026-11-02',
    planKey: `inspection:${f.company}:2026-11`,
  });
  const before = JSON.stringify(f.ds.itCleanupPlanBindings);
  await expect(f.store.insert('itJobs', job)).rejects.toThrow(/Duplicate/);
  expect(JSON.stringify(f.ds.itCleanupPlanBindings)).toBe(before);
  for (const key of [`inspection:${f.company}:2026-99`, `service:${f.company}:2026-11:extra`]) {
    await expect(f.store.insert('itJobs', { ...job, id: uuid(), planKey: key })).rejects.toThrow(/invalid/);
    expect(JSON.stringify(f.ds.itCleanupPlanBindings)).toBe(before);
  }
});

it('job identity cannot move a trusted binding and tickets cannot borrow its proof', async () => {
  const f = await fresh();
  await archive(f);
  const svc = new PrimaService(f.store, () => now),
    job = await svc.giveItJob(f.manager, {
      kind: 'check',
      title: 'Synthetic scope proof',
      detail: 'Remaining inventory only.',
      priority: 'P3',
      technical: true,
      assigneeId: f.exec.id,
      dueOn: '2026-11-02',
      planKey: `inspection:${f.company}:2026-11`,
    });
  const bindings = JSON.stringify(f.ds.itCleanupPlanBindings);
  await expect(f.store.update('itJobs', job.id, { id: 'substituted-id' })).rejects.toThrow(/identity/);
  expect(JSON.stringify(f.ds.itCleanupPlanBindings)).toBe(bindings);
  for (const table of ['itTickets', 'itImportReviews'] as const)
    await expect(f.store.insert(table, { ...job } as any)).rejects.toThrow(/archived/);
});
