import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, deploymentProposal, generateDataset, model4bMonthOk, myt } from '../src';

// Fauzan's answers to the 14 preset numbers (2 Dec 2026, plan step 6). Synthetic data only.
const TODAY = '2026-12-02';
const NOW = myt(TODAY, '10:00');
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};
const base = {
  title: 'Synthetic',
  clientName: 'Client (test)',
  posts: [{ name: 'Gate', guardsPerShift: 1, shifts: ['Day', 'Night'] }],
  shifts: [
    { name: 'Day', start: '08:00', end: '20:00' },
    { name: 'Night', start: '20:00', end: '08:00' },
  ],
  daysPerWeek: 7,
};

describe('preset numbers, 2 Dec 2026', () => {
  it('rules answered are Policy with the decision', () => {
    for (const r of [
      RULES.financeRequestKinds,
      RULES.teamCommissionProposed,
      RULES.autoReportsWeekly,
      RULES.leaveMcCheck,
      RULES.upgradeCourses,
      RULES.deployProposal,
      RULES.deploySizing,
      RULES.siteDeviceLink,
    ])
      expect([r.id, r.label, r.source.includes('2 Dec 2026')]).toEqual([r.id, 'Policy', true]);
    expect(RULES.autoReportsWeekly.value.on).toBe(false);
    expect(RULES.armsMaint.value).toMatchObject({ inspectDays: 120, vaultInspectDays: 30, jacketInspectDays: 182 });
  });

  it("item 9: the OM sets a site's own limits, stricter than the law but never looser", () => {
    const usual = deploymentProposal(base);
    expect(usual.siteLimits).toBe(false);
    const site = deploymentProposal({ ...base, limits: { leaveReliefPct: 20, restDaysPerWeek: 2 } });
    expect(site.siteLimits).toBe(true);
    expect(site.limits).toMatchObject({ leaveReliefPct: 20, restDaysPerWeek: 2, normalHoursPerWeek: 45 });
    expect(site.headcount).toBeGreaterThan(usual.headcount);
    expect(() => deploymentProposal({ ...base, limits: { maxShiftHours: 14 } })).toThrow(/at most 12/);
    expect(() => deploymentProposal({ ...base, limits: { restDaysPerWeek: 0 } })).toThrow(/at least 1/);
  });

  it('item 3: team awards wait for the CEO each month; only the CEO approves, once, for a month that has ended', async () => {
    const { svc, ds } = fresh();
    const ceo = await svc.user('u-fauzan');
    await expect(svc.model4bMonthApprove(await svc.user('u-coo'), { month: '2026-11', reason: 'Synthetic approval' })).rejects.toThrow(
      /only the CEO/,
    );
    await expect(svc.model4bMonthApprove(ceo, { month: '2026-12', reason: 'Synthetic approval' })).rejects.toThrow(/ended/);
    await expect(svc.model4bMonthApprove(ceo, { month: '2026-11', reason: 'short' })).rejects.toThrow(/reason/);
    await svc.model4bMonthApprove(ceo, { month: '2026-11', reason: 'Synthetic approval of November' });
    await expect(svc.model4bMonthApprove(ceo, { month: '2026-11', reason: 'Synthetic approval again' })).rejects.toThrow(/already/);
    expect(model4bMonthOk(ds.siteTeamMarks, '2026-11')?.by).toBe(ceo.name);
    expect(model4bMonthOk(ds.siteTeamMarks, '2026-10')).toBeNull();
  });

  it("item 8: the upgrade list comes from the optional courses on HR's course list", async () => {
    const { svc, ds } = fresh();
    const guard = ds.people.find((p) => p.companyId === 'co-sasa' && p.role === 'guard' && p.status === 'active')!;
    const cm = await svc.user('u-cm-sasa');
    expect((await svc.guardProfile(cm, guard.id)).upgrades.every((u) => u.from === 'rule')).toBe(true);
    await svc.hrLists.set(await svc.user('u-pwvsb-hr'), 'guard_courses', {
      from: '2026-01-01',
      reason: 'Synthetic 2026 course list',
      items: [
        { name: 'CSG', needed: 'required', byWhen: 'within 1 year' },
        { name: 'First aid and CPR', needed: 'optional', byWhen: 'any time' },
        { name: 'Drone operator (test)', needed: 'optional', byWhen: 'any time' },
      ],
    });
    const ups = (await svc.guardProfile(cm, guard.id)).upgrades;
    expect(ups.map((u) => [u.name, u.from])).toEqual([
      ['First aid and CPR', 'hr'],
      ['Drone operator (test)', 'hr'],
    ]);
    expect(ups[0].why).toBe('Open to every guard');
    expect(ups[1].why).toBe('Open: ask HR');
  });
});
