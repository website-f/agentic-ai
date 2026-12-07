import { describe, expect, it } from 'vitest';
import { BadRequest, FACE_DESCRIPTOR_LEN, MemoryStore, PrimaService, generateDataset, myt, tenantCompanyIds } from '../src';

const TODAY = '2026-10-26';
function fresh() {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '08:40') });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => myt(TODAY, '08:40')) };
}

// Staging, 1 Dec 2026: central HR pressed Approve on a guard's face from a company its post has no access to, and the
// server failed (the audit line is written to that company). Now it is refused with a clear reason instead.
describe('Face decisions stay inside the companies the post can write to', () => {
  it('central HR is told who decides a face outside its companies; the HR Director decides it', async () => {
    const { svc, ds } = fresh();
    const hr = await svc.user('u-pwvsb-hr');
    const other = ds.people.find((p) => p.status === 'active' && p.role === 'guard' && p.companyId !== 'pwvsb');
    expect(other).toBeTruthy();
    // As on staging: this HR post holds no access line for the guard's company.
    for (let i = ds.grants.length - 1; i >= 0; i--)
      if (ds.grants[i].userId === hr.id && ds.grants[i].companyId === other!.companyId) ds.grants.splice(i, 1);
    expect(tenantCompanyIds(hr, ds.grants, TODAY)).not.toContain(other!.companyId);
    ds.staffFaces.push({
      id: other!.id,
      personId: other!.id,
      userId: 'u-x',
      companyId: other!.companyId,
      status: 'pending',
      photo: 'data:image/jpeg;base64,AA',
      descriptor: Array(FACE_DESCRIPTOR_LEN).fill(0.1),
      submittedAt: '2026-12-01T11:12:50Z',
      decidedBy: null,
      decidedById: null,
      decidedAt: null,
      note: null,
    } as never);
    const list = await svc.faceReviews(hr);
    expect(list.pending.find((r) => r.personId === other!.id)?.canDecide).toBe(false);
    await expect(svc.decideFace(hr, other!.id, true, 'Looks right')).rejects.toBeInstanceOf(BadRequest);
    await expect(svc.decideFace(hr, other!.id, true, 'Looks right')).rejects.toThrow(/HR Director/);
    const cos = await svc.user('u-cos');
    if (tenantCompanyIds(cos, ds.grants, TODAY).includes(other!.companyId)) {
      await svc.decideFace(cos, other!.id, true, 'Checked the photo');
      expect(ds.staffFaces.find((f) => f.personId === other!.id)!.status).toBe('approved');
    }
  });
});
