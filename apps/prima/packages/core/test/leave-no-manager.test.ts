// Fauzan, 29 Nov 2026: "If no manager. It escalate directly to hr." Synthetic data only.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, myt } from '../src';
import type { Dataset } from '../src';

// These tests cover the Vice Chairman's consent on all staff leave and the guard leave ladder up to the CEO, which stay
// available. Fauzan, 2 Dec 2026, set the defaults to unpaid leave only and to stop at the company head (rules
// LEAVE-VC-SCOPE and LEAVE-ESCALATE-TOP); the tests pin the earlier values.
import { RULES as PINNED_RULES } from '../src';
(PINNED_RULES.staffLeaveVcScope as { value: string }).value = 'all';
(PINNED_RULES.leaveEscalateTop as { value: string }).value = 'CEO';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');

function officeRequest(ds: Dataset) {
  return ds.leaveRequests.find(
    (q) =>
      q.status === 'pending' &&
      ds.people.find((p) => p.id === q.personId)?.role === 'office' &&
      ds.users.some((u) => u.role === 'company_manager' && u.companyIds.includes(q.companyId) && u.personId !== q.personId),
  )!;
}

describe('office leave in a company with no Company Manager', () => {
  it('goes straight to HR and says so', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const q = officeRequest(ds);
    ds.users = ds.users.filter((u) => !(u.role === 'company_manager' && u.companyIds.includes(q.companyId)));
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const hr = await svc.user('u-pwvsb-hr');
    const row = (await svc.leaveRequests(hr)).rows.find((r) => r.request.id === q.id)!;
    expect(row.managerStage).toBe(false);
    expect(row.noManager).toBe(true);
    expect(row.canDecide).toBe(true);
    const after = await svc.decideLeave(hr, q.id, true, 'Cover arranged with the team');
    expect(after.status).toBe('pending');
    expect(after.hrApproval?.byId).toBe(hr.id);
    expect((await svc.decideLeave(await svc.user('u-vchair'), q.id, true, 'Consent')).status).toBe('approved');
  });

  it('counts a Company Manager whose access is closed as no manager', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const q = officeRequest(ds);
    for (const u of ds.users) if (u.role === 'company_manager' && u.companyIds.includes(q.companyId)) u.accessClosedFrom = '2026-10-01';
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const row = (await svc.leaveRequests(await svc.user('u-pwvsb-hr'))).rows.find((r) => r.request.id === q.id)!;
    expect(row.managerStage).toBe(false);
    expect(row.noManager).toBe(true);
  });

  it('still waits for the Company Manager when the company has one', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const q = officeRequest(ds);
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const hr = await svc.user('u-pwvsb-hr');
    const row = (await svc.leaveRequests(hr)).rows.find((r) => r.request.id === q.id)!;
    expect(row.managerStage).toBe(true);
    expect(row.noManager).toBe(false);
    await expect(svc.decideLeave(hr, q.id, true, 'Cover arranged')).rejects.toBeInstanceOf(AccessDenied);
  });
});
