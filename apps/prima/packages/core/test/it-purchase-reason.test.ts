import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, PrimaService } from '../src';
const now = '2026-11-01T03:00:00Z';
function fresh() {
  const ds = generateDataset({ today: '2026-11-01', now }),
    store = new MemoryStore(ds),
    svc = new PrimaService(store, () => now),
    manager = ds.users.find((u) => u.id === 'u-it-mgr')!,
    staff = ds.users.find((u) => u.id === 'u-it-ex1')!,
    coo = ds.users.find((u) => u.id === 'u-coo')!;
  const p = {
    ...structuredClone(ds.itPurchases[0]),
    id: 'reason-probe',
    requestedById: staff.id,
    requestedBy: staff.name,
    status: 'submitted' as const,
    managerStep: null,
    cooStep: null,
  };
  ds.itPurchases.push(p);
  return { ds, store, svc, manager, staff, coo, p };
}
describe('purchase approval/rejection reasons', () => {
  for (const action of ['approve', 'reject'] as const)
    for (const note of [undefined, '', ' \n ', 'a', 'ab', 42, [], {}, 'x'.repeat(301)])
      it(`${action} rejects invalid reason ${JSON.stringify(note)} without domain/audit writes`, async () => {
        const f = fresh(),
          before = structuredClone(f.p),
          audit = f.ds.audit.length;
        await expect(f.svc.itPurchaseStep(f.manager, f.p.id, action, { note: note as any })).rejects.toThrow(/reason/i);
        expect(await f.store.get('itPurchases', f.p.id)).toEqual(before);
        expect(f.ds.audit.length).toBe(audit);
      });
  for (const action of ['approve', 'reject'] as const)
    it(`${action} stores trimmed substantive reason and audit`, async () => {
      const f = fresh(),
        r = await f.svc.itPurchaseStep(f.manager, f.p.id, action, { note: '  Verified site need  ' });
      expect(r.status).toBe(action === 'approve' ? 'procurement' : 'rejected');
      expect(r.managerStep?.note).toBe('Verified site need');
      expect(f.ds.audit.at(-1)?.summary).toContain('Verified site need');
    });
  it('COO approving Manager own need must also provide reason; authority remains unchanged', async () => {
    const f = fresh();
    f.p.requestedById = f.manager.id;
    f.p.requestedBy = f.manager.name;
    await expect(f.svc.itPurchaseStep(f.coo, f.p.id, 'approve')).rejects.toThrow(/reason/i);
    await expect(f.svc.itPurchaseStep(f.manager, f.p.id, 'approve', { note: 'Valid reason' })).rejects.toThrow(/Someone else/);
    const r = await f.svc.itPurchaseStep(f.coo, f.p.id, 'approve', { note: 'Independent need review' });
    expect(r.cooStep?.note).toBe('Independent need review');
  });
  it('staff cannot approve even with a substantive reason', async () => {
    const f = fresh();
    await expect(f.svc.itPurchaseStep(f.staff, f.p.id, 'approve', { note: 'Valid reason' })).rejects.toThrow(/cannot approve/);
    expect(f.p.status).toBe('submitted');
  });
});
