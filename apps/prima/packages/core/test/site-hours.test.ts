import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  attendanceHours,
  generateDataset,
  myt,
  postCover,
  postHoursProblem,
  postShiftTimes,
  siteAllowedHours,
  siteHoursCheck,
  type User,
} from '../src';

// Site man-hours (Fauzan, 6 Nov 2026). Synthetic data only.
const TODAY = '2026-11-06';
const NOW = myt(TODAY, '10:00');
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};
const user = (ds: ReturnType<typeof generateDataset>, id: string) => ds.users.find((u) => u.id === id) as User;
const post = (shiftStructure: 'A' | 'B' | 'C' | 'D' | 'E', guardsPerShift: number) => ({
  id: `p-${shiftStructure}`,
  name: 'Post',
  shiftStructure,
  guardsPerShift,
});

describe('site man-hours (rule SITE-HOURS)', () => {
  it('a post with its own hours (3 Dec 2026: 8, 11, 13, 14, 16, 19 hours) counts its own length', () => {
    const own = (shiftHours: number, shiftsPerDay = 1, restHours = 0) => ({
      id: `p-${shiftHours}`,
      name: 'Post',
      shiftStructure: 'X' as const,
      guardsPerShift: 1,
      shiftHours,
      shiftsPerDay,
      restHours,
    });
    for (const h of [8, 11, 13, 14, 16, 19])
      expect(siteAllowedHours([own(h)], '2026-11')).toMatchObject({ people: 1, allowedHours: h * 30 });
    expect(siteAllowedHours([own(8, 3)], '2026-11')).toMatchObject({ people: 3, allowedHours: 720 });
    expect(postCover(own(16, 1, 2)).label).toBe('16 h, 2 h rest');
    expect(postShiftTimes({ ...own(8, 3), firstStart: '06:00' })).toEqual([
      ['06:00', '14:00'],
      ['14:00', '22:00'],
      ['22:00', '06:00'],
    ]);
    expect(postShiftTimes({ ...own(19), firstStart: '06:00' })).toEqual([['06:00', '01:00']]);
    expect(postHoursProblem(own(24))).toBeNull();
    expect(postHoursProblem(own(25))).toMatch(/1 to 24/);
    expect(postHoursProblem(own(13, 2))).toMatch(/more than 24/);
    expect(postHoursProblem(own(12, 1, 4))).toMatch(/rest/);
  });

  it('the post form takes own hours and refuses a shift over 24 hours', async () => {
    const { ds, svc } = fresh();
    const cm = await svc.user('u-cm-sasa');
    const C = 'co-sasa';
    const site = ds.sites.find((s) => s.companyId === C)!;
    const base = {
      siteId: site.id,
      name: 'Gate 19h (mock)',
      shiftStructure: 'X',
      guardsPerShift: 1,
      creditReason: 'UAT synthetic post for the hours check',
    };
    await expect(svc.saveRecord(cm, 'post', null, C, { ...base, shiftHours: 25 })).rejects.toThrow(/24/);
    await expect(svc.saveRecord(cm, 'post', null, C, base)).rejects.toThrow(/shift length/);
    await svc.saveRecord(cm, 'post', null, C, { ...base, shiftHours: 19, restHours: 2 });
    const saved = ds.posts.find((p) => p.name === 'Gate 19h (mock)')!;
    expect(saved).toMatchObject({ shiftStructure: 'X', shiftHours: 19, restHours: 2 });
  });

  it("Fauzan's example: 2 guards per 12-hour shift, 30-day month = 4 people, 1,440 hours", () => {
    const a = siteAllowedHours([post('A', 2)], '2026-11');
    expect(a.days).toBe(30);
    expect(a.people).toBe(4);
    expect(a.allowedHours).toBe(1440);
    // A 31-day month allows 1,488; posts add up; office hours count 9 h a day.
    expect(siteAllowedHours([post('A', 2)], '2026-12').allowedHours).toBe(1488);
    expect(siteAllowedHours([post('A', 2), post('E', 1)], '2026-11')).toMatchObject({ people: 5, allowedHours: 1440 + 270 });
    expect(siteAllowedHours([post('B', 1)], '2026-11')).toMatchObject({ people: 3, allowedHours: 720 });
  });

  it('flags hours over the total; an OD/OGM approval raises the ceiling', () => {
    const base = {
      allowedHours: 1440,
      hoursPerDay: 48,
      month: '2026-10',
      now: myt('2026-11-06', '10:00'),
      rosteredHours: 1440,
      approvals: [] as { extraHours: number }[],
    };
    expect(siteHoursCheck({ ...base, workedHours: 1440 }).status).toBe('within');
    const over = siteHoursCheck({ ...base, workedHours: 1476 });
    expect(over).toMatchObject({ status: 'over', overBy: 36, needsApproval: 36 });
    const ok = siteHoursCheck({ ...base, workedHours: 1476, approvals: [{ extraHours: 24 }, { extraHours: 12 }] });
    expect(ok).toMatchObject({ status: 'approved', ceiling: 1476, overBy: 0 });
    // The roster going over is flagged before the hours are worked.
    expect(siteHoursCheck({ ...base, workedHours: 600, rosteredHours: 1500 })).toMatchObject({ status: 'roster_over', rosterOverBy: 60 });
  });

  it('a month still running is checked against the hours allowed so far', () => {
    // 5 Nov 2026 at 00:00 Malaysia time: 4 full days so far, 48 h a day = 192 h allowed so far.
    const base = {
      allowedHours: 1440,
      hoursPerDay: 48,
      month: '2026-11',
      now: myt('2026-11-05', '00:00'),
      rosteredHours: 1000,
      approvals: [] as { extraHours: number }[],
    };
    expect(siteHoursCheck({ ...base, workedHours: 190 })).toMatchObject({ status: 'within', allowedSoFar: 192 });
    expect(siteHoursCheck({ ...base, workedHours: 216 })).toMatchObject({ status: 'pace', paceOverBy: 24, needsApproval: 24 });
    expect(siteHoursCheck({ ...base, workedHours: 216, approvals: [{ extraHours: 24 }] }).status).toBe('approved');
  });

  it('counts clocked time inside the shift; unrostered time counts in full', () => {
    const shift = { start: myt(TODAY, '07:00'), end: myt(TODAY, '19:00') };
    expect(attendanceHours({ clockIn: myt(TODAY, '06:40'), clockOut: myt(TODAY, '19:10') }, shift, NOW)).toBe(12);
    expect(attendanceHours({ clockIn: myt(TODAY, '07:30'), clockOut: myt(TODAY, '18:00') }, shift, NOW)).toBe(10.5);
    expect(attendanceHours({ clockIn: myt(TODAY, '07:00'), clockOut: null }, shift, NOW)).toBe(3);
    expect(attendanceHours({ clockIn: myt(TODAY, '06:00'), clockOut: myt(TODAY, '19:00') }, null, NOW)).toBe(13);
  });

  it('the board flags the demo site with on-the-job training hours; the approved one is not flagged', async () => {
    const { ds, svc } = fresh();
    const board = await svc.siteHoursBoard(user(ds, 'u-opsdir'), { companyId: 'co-sasa' });
    expect(board.month).toBe('2026-11');
    const ojt = ds.attendance.filter((a) => a.id.startsWith('at-ojt-a-'));
    expect(ojt.length).toBeGreaterThan(0);
    const flagged = board.rows.find((r) => r.siteId === ojt[0].siteId)!;
    expect(flagged.notRosteredHours).toBe(ojt.length * 12);
    expect(flagged.check.status).toBe('pace');
    expect(flagged.canApprove).toBe(true);
    const approvedSite = board.rows.find((r) => r.approvals.length)!;
    expect(['approved', 'within']).toContain(approvedSite.check.status);
    expect(board.totals.allowedHours).toBeGreaterThan(0);
  });

  it('only the OD approves a private site, only the OGM a government site, always with a reason', async () => {
    const { ds, svc } = fresh();
    const site = ds.sites.find((s) => s.companyId === 'co-sasa' && s.sector !== 'government')!;
    const input = {
      siteId: site.id,
      month: '2026-11',
      extraHours: 36,
      cause: 'annual_leave' as const,
      reason: 'Relief for two guards on annual leave',
    };
    await expect(svc.approveSiteHours(user(ds, 'u-ogm'), input)).rejects.toThrow(/Operations Director/);
    // The COO covers the OD (Fauzan, 23 Nov 2026), with a reason like the OD.
    await expect(svc.approveSiteHours(user(ds, 'u-coo'), { ...input, reason: '' })).rejects.toThrow(/reason/);
    await expect(svc.approveSiteHours(user(ds, 'u-opsdir'), { ...input, reason: '' })).rejects.toThrow(/reason/);
    await expect(svc.approveSiteHours(user(ds, 'u-opsdir'), { ...input, extraHours: 0 })).rejects.toThrow(/extra hours/);
    await expect(svc.approveSiteHours(user(ds, 'u-opsdir'), { ...input, month: '2027-03' })).rejects.toThrow(/month/);
    const row = await svc.approveSiteHours(user(ds, 'u-opsdir'), input);
    expect(row).toMatchObject({ approverTier: 'ops_director', extraHours: 36, cause: 'annual_leave' });
    expect(ds.audit.some((a) => a.action === 'ops.site_hours.approve' && a.entityId === row.id)).toBe(true);
    const again = await svc.approveSiteHours(user(ds, 'u-opsdir'), { ...input, extraHours: 12 });
    expect(again.id).not.toBe(row.id);
    const board = await svc.siteHoursBoard(user(ds, 'u-opsdir'), { companyId: 'co-sasa' });
    expect(board.rows.find((r) => r.siteId === site.id)!.check.approvedExtra).toBe(48);

    const gov = ds.sites.find((s) => s.sector === 'government');
    if (gov) {
      const g = { ...input, siteId: gov.id };
      await expect(svc.approveSiteHours(user(ds, 'u-opsdir'), g)).rejects.toThrow(/OGM/);
      await expect(svc.approveSiteHours(user(ds, 'u-ogm'), g)).resolves.toMatchObject({ approverTier: 'ogm' });
    }
  });

  it('to-dos (audit fix 3, OPS-8): OD or OGM for a site heading over or over without approval; the COO from 3 days before pay', async () => {
    const { ds, svc } = fresh();
    const ojt = ds.attendance.find((a) => a.id.startsWith('at-ojt-a-'))!;
    const site = ds.sites.find((s) => s.id === ojt.siteId)!;
    const head = user(ds, site.sector === 'government' ? 'u-ogm' : 'u-opsdir');
    const other = user(ds, site.sector === 'government' ? 'u-opsdir' : 'u-ogm');
    const items = await svc.siteHoursHome(head);
    const mine = items.filter((t) => t.go.siteId === site.id && t.title.includes('2026-11'));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ tag: 'Site hours', tone: 'warn' });
    expect((await svc.siteHoursHome(other)).some((t) => t.go.siteId === site.id)).toBe(false);
    // The COO gets last month's sites still over (today is the 6th, pay is due by the 7th), not this month's pace.
    const coo = await svc.siteHoursHome(user(ds, 'u-coo'));
    expect(coo.every((t) => t.title.includes('2026-10') && t.tone === 'crit')).toBe(true);
    // Make a private site 100 hours over in October with no approval: the OD and the COO both see it.
    const priv = ds.sites.find((s) => s.companyId === 'co-sasa' && s.sector !== 'government' && ds.posts.some((p) => p.siteId === s.id))!;
    const guard = ds.people.find((p) => p.companyId === 'co-sasa')!;
    const allowed = siteAllowedHours(
      ds.posts.filter((p) => p.siteId === priv.id),
      '2026-10',
    ).allowedHours;
    expect(allowed).toBeGreaterThan(0);
    // Long unrostered clock-ins push the site over its October total.
    const need = Math.ceil((allowed + 100) / 23);
    for (let i = 0; i < need; i++)
      ds.attendance.push({
        ...ojt,
        id: `at-over-x-${i}`,
        siteId: priv.id,
        personId: guard.id,
        shiftId: null,
        clockIn: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`,
        clockOut: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T23:00:00.000Z`,
      } as never);
    const svc2 = new PrimaService(new MemoryStore(ds), () => NOW);
    expect(
      (await svc2.siteHoursHome(user(ds, 'u-opsdir'))).some(
        (t) => t.go.siteId === priv.id && t.tone === 'crit' && t.title.includes('2026-10'),
      ),
    ).toBe(true);
    expect((await svc2.siteHoursHome(user(ds, 'u-coo'))).some((t) => t.go.siteId === priv.id)).toBe(true);
    expect((await svc2.home(user(ds, 'u-coo'))).todo.some((t) => t.tag === 'Site hours' && t.go.siteId === priv.id)).toBe(true);
    // Once approved with a reason, it is off both lists.
    const over = (await svc2.siteHoursBoard(user(ds, 'u-opsdir'), { companyId: 'co-sasa', month: '2026-10' })).rows.find(
      (r) => r.siteId === priv.id,
    )!.check.overBy;
    await svc2.approveSiteHours(user(ds, 'u-opsdir'), {
      siteId: priv.id,
      month: '2026-10',
      extraHours: over,
      cause: 'on_job_training',
      reason: 'Synthetic test: training hours',
    });
    expect((await svc2.siteHoursHome(user(ds, 'u-coo'))).some((t) => t.go.siteId === priv.id)).toBe(false);
    // Not the COO before the 4th.
    const early = new PrimaService(new MemoryStore(ds), () => myt('2026-11-03', '10:00'));
    expect(await early.siteHoursHome(user(ds, 'u-coo'))).toEqual([]);
  });

  it('guards and site devices do not see the board; HR and ACT can, without approving', async () => {
    const { ds, svc } = fresh();
    const guard = ds.users.find((u) => u.role === 'guard');
    if (guard) await expect(svc.siteHoursBoard(guard)).rejects.toThrow(/Not allowed/);
    const device = ds.users.find((u) => u.role === 'site_device');
    if (device) await expect(svc.siteHoursBoard(device)).rejects.toThrow(/Not allowed/);
    for (const id of ['u-audit']) {
      const u = ds.users.find((x) => x.id === id);
      if (!u) continue;
      const b = await svc.siteHoursBoard(u, { companyId: 'co-sasa' });
      expect(b.rows.every((r) => !r.canApprove)).toBe(true);
    }
    const hr = ds.users.find((u) => u.role === 'pwvsb_officer' && u.department === 'hr');
    if (hr) await expect(svc.siteHoursBoard(hr, { companyId: 'co-sasa' })).resolves.toBeTruthy();
  });
});
