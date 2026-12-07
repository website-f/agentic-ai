import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, isOwnerAdmin, myt, tenantCompanyIds } from '../src';

// Who submits payment requests, HQ templates included (Fauzan, 29 Nov 2026: "Company leader or the person needed").
// Synthetic mock data only.
const TODAY = '2026-10-31';
const NOW = myt(TODAY, '10:00');
const base = {
  title: 'Mock HQ insurance',
  purpose: 'Yearly bond renewal (mock data).',
  amount: 1500,
  payee: 'Mock insurer Bhd',
  dueOn: '2026-11-10',
  calc: 'Quote Q-9 (mock)',
  evidence: ['quote.pdf'],
  subject: 'finance',
};

async function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  const cm = await svc.user('u-cm-sasa');
  const CO = cm.companyIds[0];
  // Office P78: the owner (isOwnerAdmin, the CEO record) may create a request for any company, so it is not a plain staff member here.
  const staff = ds.users.find(
    (u) =>
      u.id !== cm.id &&
      !u.integration &&
      !isOwnerAdmin(u) &&
      u.role !== 'company_manager' &&
      tenantCompanyIds(u, ds.grants, TODAY).includes(CO),
  )!;
  const outsider = ds.users.find(
    (u) => u.id !== cm.id && !u.integration && u.role !== 'company_manager' && !tenantCompanyIds(u, ds.grants, TODAY).includes(CO),
  )!;
  return { ds, svc, cm, CO, staff: await svc.user(staff.id), outsider: await svc.user(outsider.id) };
}

describe('payment request submitters', () => {
  it('the company head names a person, who can then submit; removing them stops it', async () => {
    const { svc, cm, CO, staff } = await fresh();
    await expect(svc.financeRequests.create(staff, CO, base)).rejects.toThrow(/company head/);
    expect((await svc.financeRequests.list(staff)).canCreate).not.toContain(CO);
    const headView = await svc.financeRequests.list(cm);
    expect(headView.submitters.find((s) => s.companyId === CO)!.candidates.some((c) => c.id === staff.id)).toBe(true);
    await expect(svc.financeRequests.setSubmitter(cm, CO, { userId: staff.id, on: true, reason: 'short' })).rejects.toThrow(/Say why/);
    await svc.financeRequests.setSubmitter(cm, CO, { userId: staff.id, on: true, reason: 'Keeps the HQ insurance and bond papers' });
    await expect(
      svc.financeRequests.setSubmitter(cm, CO, { userId: staff.id, on: true, reason: 'Keeps the HQ insurance and bond papers' }),
    ).rejects.toThrow(/already/);
    expect((await svc.financeRequests.list(staff)).canCreate).toContain(CO);
    const r = await svc.financeRequests.create(staff, CO, base);
    expect(r.created.byId).toBe(staff.id);
    expect((await svc.financeRequests.list(staff)).requests.some((x) => x.id === r.id)).toBe(true);
    // The company head still sees it, and the usual chain follows.
    expect((await svc.financeRequests.list(cm)).requests.some((x) => x.id === r.id)).toBe(true);
    await svc.financeRequests.setSubmitter(cm, CO, { userId: staff.id, on: false, reason: 'Moved to another desk (mock)' });
    await expect(svc.financeRequests.create(staff, CO, base)).rejects.toThrow(/company head/);
  });

  it('only the company head names, never themselves, and only people who work for that company', async () => {
    const { svc, cm, CO, staff, outsider } = await fresh();
    await expect(
      svc.financeRequests.setSubmitter(staff, CO, { userId: staff.id, on: true, reason: 'Naming myself (mock)' }),
    ).rejects.toThrow(/company head/);
    await expect(svc.financeRequests.setSubmitter(cm, CO, { userId: cm.id, on: true, reason: 'Naming myself (mock)' })).rejects.toThrow(
      /already submit/,
    );
    await expect(
      svc.financeRequests.setSubmitter(cm, CO, { userId: outsider.id, on: true, reason: 'Someone from elsewhere (mock)' }),
    ).rejects.toThrow(/no access/);
    await expect(svc.financeRequests.create(outsider, CO, base)).rejects.toThrow();
  });
});
