// Deployment proposal carried to the quotation, the contract and the site posts (Fauzan, 3 Dec 2026: "Yes carry
// through"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, generateDataset, myt, sitePostFromDeployment } from '../src';

const TODAY = '2026-11-28';
const NOW = myt(TODAY, '10:00');
const plan = {
  title: 'Synthetic warehouse',
  clientName: 'Gudang Sintetik',
  posts: [
    { name: 'Plan gate', guardsPerShift: 2 },
    { name: 'Plan lobby', guardsPerShift: 1, shifts: ['Day'] },
  ],
  shifts: [
    { name: 'Day', start: '08:00', end: '20:00' },
    { name: 'Night', start: '20:00', end: '08:00' },
  ],
  daysPerWeek: 7,
  ratePerGuardHour: 10,
  costPerGuardMonth: null,
  minCheckpoints: null,
  siteCheckpoints: null,
  officerVisitDays: null,
  dailyReportBy: null,
  coverHoursPerDay: 24,
};
const doc = {
  kind: 'document' as const,
  name: 'signed.pdf',
  data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 signed').toString('base64')}`,
};

describe('deployment proposal carried through', () => {
  it('quotation keeps the plan, the contract takes a line per post and shift, and the contract makes the site posts', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const cm = await svc.user('u-cm-sasa');
    // The numbers typed on screen are worked out again from the plan.
    const q = await svc.createQuotation(cm, 'co-sasa', {
      client: '',
      siteName: 'Gudang A',
      tenderId: null,
      guards: 1,
      hoursPerDay: 8,
      ratePerGuard: 1,
      validDays: 30,
      deployment: plan,
    });
    expect(q.client).toBe('Gudang Sintetik');
    expect(q.deployment?.posts.map((p) => p.name)).toEqual(['Plan gate', 'Plan lobby']);
    expect(q.guards).toBe(q.deployment!.headcount);
    expect(q.hoursPerDay).toBe(12);
    expect(q.monthlyTotal).toBeCloseTo(q.deployment!.monthlyPrice!, 0);
    await store.update('quotations', q.id, {
      status: 'accepted',
      decided: { status: 'accepted', userId: 'u-synthetic', by: 'Synthetic', at: NOW },
    });

    const opt = (await svc.contracts(cm)).canAdd.find((c) => c.companyId === 'co-sasa')!;
    expect(opt.wins.find((w) => w.id === q.id)?.planPosts).toBe(2);
    const site = opt.sites[0];
    const c = await svc.addContract(cm, {
      companyId: 'co-sasa',
      clientAccountId: null,
      clientName: 'Gudang Sintetik',
      siteIds: [site.id],
      startOn: addDays(TODAY, 1),
      endOn: addDays(TODAY, 366),
      billingMethod: 'M1',
      rate: 0,
      fixedFee: null,
      signedRef: 'SASA/CT/PLAN1',
      proof: [doc],
      from: { kind: 'quotation', id: q.id },
    });
    const lines = c.versions[0].posts;
    expect(lines.map((l) => l.label)).toEqual(['Plan gate (Day)', 'Plan gate (Night)', 'Plan lobby']);
    expect(lines.map((l) => [l.guards, l.hoursPerDay, l.rate])).toEqual([
      [2, 12, 10],
      [2, 12, 10],
      [1, 12, 10],
    ]);
    expect(lines.every((l) => l.postId === null)).toBe(true);

    const row = (await svc.contracts(cm)).rows.find((r) => r.contract.id === c.id)!;
    expect(row.planSites).toEqual([site.id]);
    // Only the company manager makes them.
    await expect(svc.sitePostsFromContract(await svc.user('u-coo'), c.id, site.id)).rejects.toThrow();
    const res = await svc.sitePostsFromContract(cm, c.id, site.id);
    expect(res.made).toEqual(['Plan gate', 'Plan lobby']);
    const posts = await store.list('posts', { siteId: site.id });
    expect(posts.find((p) => p.name === 'Plan gate')).toMatchObject({ shiftStructure: 'A', guardsPerShift: 2 });
    expect(posts.find((p) => p.name === 'Plan lobby')).toMatchObject({ guardsPerShift: 1 });
    const linked = (await store.get('contracts', c.id))!.versions.at(-1)!.posts;
    expect(linked.every((l) => l.postId)).toBe(true);
    // A second press makes nothing new.
    expect((await svc.sitePostsFromContract(cm, c.id, site.id)).made).toEqual([]);
    expect((await svc.contracts(cm)).rows.find((r) => r.contract.id === c.id)!.planSites).toEqual([]);
  });

  it('a post pattern follows its shifts', () => {
    const s = (start: string, end: string, hours: number) => ({ name: 'x', start, end, hours, guards: 1 });
    expect(
      sitePostFromDeployment({ name: 'a', shifts: [s('07:00', '15:00', 8), s('15:00', '23:00', 8), s('23:00', '07:00', 8)] })
        .shiftStructure,
    ).toBe('B');
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('20:00', '08:00', 12)] }).shiftStructure).toBe('D');
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('08:30', '17:30', 9)] }).shiftStructure).toBe('E');
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('07:00', '19:00', 12)] }).shiftStructure).toBe('C');
    // Other lengths keep their own hours (3 Dec 2026): 11, 16 and 19 hours, and two 8-hour shifts.
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('07:00', '18:00', 11)] })).toMatchObject({
      shiftStructure: 'X',
      shiftHours: 11,
      shiftsPerDay: 1,
      firstStart: '07:00',
    });
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('06:00', '01:00', 19)] })).toMatchObject({ shiftStructure: 'X', shiftHours: 19 });
    expect(sitePostFromDeployment({ name: 'a', shifts: [s('07:00', '15:00', 8), s('15:00', '23:00', 8)] })).toMatchObject({
      shiftStructure: 'X',
      shiftHours: 8,
      shiftsPerDay: 2,
    });
  });
});
