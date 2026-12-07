import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, PrimaService } from '../src';
const now = '2026-11-01T08:30:00Z';
function fresh() {
  const ds = generateDataset({ today: '2026-11-01', now });
  const row = ds.itOnboarding[0];
  row.ownerStaffId = 'u-it-ex1';
  row.steps.forEach((s) => {
    s.doneAt = null;
    s.by = null;
  });
  for (const o of ds.itOnboarding)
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
  const svc = new PrimaService(new MemoryStore(ds), () => now);
  return { ds, row, svc };
}
describe('onboarding evidence and exact step transitions', () => {
  it('requires evidence for recording; stores actor, timestamp, version and audit without independent approval claim', async () => {
    const { ds, row, svc } = fresh(),
      u = await svc.user('u-it-ex1'),
      key = row.steps[0].key;
    await expect(svc.setItOnboardingStep(u, row.id, key, undefined as any, 'Synthetic reason', 0)).rejects.toThrow(/explicitly/);
    for (const evidence of ['', '  ', 'ab'])
      await expect(svc.setItOnboardingStep(u, row.id, key, true, evidence, 0)).rejects.toThrow(/evidence/);
    const r = await svc.setItOnboardingStep(u, row.id, key, true, '  Synthetic return receipt  ', 0),
      s = r.steps[0];
    expect(s).toMatchObject({
      evidenceRef: 'Synthetic return receipt',
      byId: u.id,
      doneAt: now,
      changedById: u.id,
      changedAt: now,
      version: 1,
    });
    expect(ds.audit.at(-1)!.summary).toContain('not independently checked');
    expect(ds.audit.at(-1)!.summary).toContain('Synthetic return receipt');
  });
  it('denies wrong assignee and non-IT; Manager and Lead retain existing authority', async () => {
    const { row, svc } = fresh(),
      key = row.steps[0].key;
    await expect(svc.setItOnboardingStep(await svc.user('u-it-ex3'), row.id, key, true, 'Synthetic evidence', 0)).rejects.toThrow(
      /someone else/,
    );
    await expect(svc.setItOnboardingStep(await svc.user('u-cm-arsh'), row.id, key, true, 'Synthetic evidence', 0)).rejects.toThrow();
    await svc.setItOnboardingStep(await svc.user('u-it-lead'), row.id, key, true, 'Lead evidence', 0);
    await svc.setItOnboardingStep(await svc.user('u-it-mgr'), row.id, key, false, 'Manager reopening reason', 1);
  });
  it('reopening needs reason, clears current completion but retains previous evidence in audit; stale repeat cannot overwrite', async () => {
    const { ds, row, svc } = fresh(),
      u = await svc.user('u-it-ex1'),
      key = row.steps[0].key;
    await svc.setItOnboardingStep(u, row.id, key, true, 'Receipt A', 0);
    await expect(svc.setItOnboardingStep(u, row.id, key, false, '', 1)).rejects.toThrow(/reason/);
    await expect(svc.setItOnboardingStep(u, row.id, key, false, 'Reopen stale', 0)).rejects.toThrow(/changed/);
    const r = await svc.setItOnboardingStep(u, row.id, key, false, 'Receipt needs correction', 1);
    expect(r.steps[0]).toMatchObject({
      doneAt: null,
      by: null,
      byId: null,
      evidenceRef: null,
      reopenReason: 'Receipt needs correction',
      version: 2,
    });
    expect(ds.audit.at(-1)!.summary).toContain('previous evidence: Receipt A');
    await expect(svc.setItOnboardingStep(u, row.id, key, true, 'Late retry', 0)).rejects.toThrow(/changed/);
  });
  it('serializes same-step race and preserves different-step evidence', async () => {
    const { row, svc } = fresh(),
      u = await svc.user('u-it-ex1');
    const results = await Promise.allSettled(
      ['Evidence A', 'Evidence B'].map((e) => svc.setItOnboardingStep(u, row.id, row.steps[0].key, true, e, 0)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await svc.setItOnboardingStep(u, row.id, row.steps[1].key, true, 'Second step receipt', 0);
    const b = await svc.itBoard(u);
    const steps = b.onboarding.find((o) => o.item.id === row.id)!.item.steps;
    expect(steps[0].evidenceRef).toBeTruthy();
    expect(steps[1].evidenceRef).toBe('Second step receipt');
  });
});
