import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, filingChecklist, type StaffClock, type User } from '../src';

// My HR (Fitri, 1 Dec 2026): each staff member's own payslips, contributions and clock-in records, HR's record of the
// submissions to KWSP, PERKESO and LHDN, and the notice when a payslip is ready. Synthetic names and references only.
const TODAY = '2026-11-07', NOW = '2026-11-07T02:00:00.000Z';

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  for (const person of ds.people.filter((p) => p.companyId === 'co-sasa' && p.role === 'office')) {
    person.bank = { bank: 'Synthetic bank', accountMasked: '****1234' };
    person.hiredOn = '2020-01-01';
    person.leaving = undefined;
  }
  const staffPeople = ds.people.filter((p) => p.companyId === 'co-sasa' && p.role === 'office' && !ds.users.some((u) => u.personId === p.id));
  const me = staffPeople[0];
  const other = staffPeople[1];
  // The staff member's sign-in, linked to their own record.
  const base = ds.users.find((u) => u.id === 'u-pwvsb-hr')!;
  const staff: User = { ...base, id: 'u-test-staff', name: 'Test Staff One', role: 'pwvsb_officer', department: 'operations', personId: me.id, companyIds: ['co-sasa'], leadership: undefined, opsTier: undefined } as User;
  ds.users.push(staff);
  // An earlier employment in another group company: the transfer left the old record pointing to the new one.
  const otherCo = ds.companies.find((c) => c.id !== 'co-sasa')!;
  ds.people.push({ ...me, id: 'p-test-old', companyId: otherCo.id, status: 'left', movedTo: { movementId: 'mv-test', personId: me.id, companyId: 'co-sasa' } });
  let tick = Date.parse(NOW);
  const store = new MemoryStore(ds), svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
  const hr = await svc.user('u-pwvsb-hr'), cos = await svc.user('u-cos');
  for (const id of ['sp-co-sasa-2026-10', 'sp-co-sasa-2026-11']) if (await store.get('staffPayRuns', id)) await store.update('staffPayRuns', id, { stage: 'draft' });
  const oct = await svc.prepareStaffPay(hr, 'co-sasa', '2026-10');
  const step = { by: 'Synthetic', byId: 'u-synthetic', at: NOW, note: 'Synthetic' };
  const paid = { ...step, bankRef: 'TEST-ONLY', paidOn: '2026-10-31', pcbChecked: true as const };
  // September, paid by the earlier employer: one line is this person's old record, one is someone else's.
  const mine = oct.lines.find((l) => l.personId === me.id)!;
  await store.insert('staffPayRuns', {
    ...oct,
    id: `sp-${otherCo.id}-2026-09`,
    companyId: otherCo.id,
    period: '2026-09',
    stage: 'paid',
    paid: { ...paid, paidOn: '2026-09-29' },
    lines: [{ ...mine, personId: 'p-test-old', net: 1111 }, { ...mine, personId: 'p-test-nobody', name: 'Someone Else', net: 2222 }],
  });
  return { ds, store, svc, hr, cos, staff: await svc.user(staff.id), me, other, oct, paid, otherCo };
}

describe('My HR: own payslips, contributions and clock records', () => {
  it('me/payslips: only the person own paid lines, including a previous employer, newest first', async () => {
    const f = await setup();
    // October is not paid yet: only September (the earlier employer) shows.
    let slips = await f.svc.myPayslips(f.staff);
    expect(slips.map((s) => [s.period, s.companyId, s.line.net])).toEqual([['2026-09', f.otherCo.id, 1111]]);
    await f.store.update('staffPayRuns', f.oct.id, { stage: 'paid', paid: f.paid });
    slips = await f.svc.myPayslips(f.staff);
    expect(slips.map((s) => s.period)).toEqual(['2026-10', '2026-09']);
    expect(slips.every((s) => [f.me.id, 'p-test-old'].includes(s.line.personId))).toBe(true);
    expect(slips.some((s) => s.line.name === 'Someone Else')).toBe(false);
    expect(slips[0].line.flags).toEqual([]);
    // Someone with no linked record gets a plain refusal, not someone else's pay.
    await expect(f.svc.myPayslips({ ...f.staff, personId: undefined } as User)).rejects.toThrow('linked');
    await expect(f.svc.myPayslips({ ...f.staff, personId: f.other.id, companyIds: ['co-not-theirs'] } as User)).rejects.toThrow();
  });

  it('a paid run tells each person on it that their payslip is ready; a draft does not', async () => {
    const f = await setup();
    const before = await f.svc.myAlerts(f.staff);
    expect(before.some((a) => a.title === 'Your payslip for October 2026 is ready')).toBe(false);
    await f.store.update('staffPayRuns', f.oct.id, { stage: 'paid', paid: f.paid });
    const after = await f.svc.myAlerts(f.staff);
    const notice = after.find((a) => a.title === 'Your payslip for October 2026 is ready');
    expect(notice).toMatchObject({ tag: 'Payslip', view: 'mine', tone: 'info' });
    // Pay figures never ride the notice (it can go by email or Teams).
    expect(notice!.detail).not.toMatch(/RM/);
    // September was paid more than 7 days ago: no notice for it.
    expect(after.some((a) => a.title.includes('September 2026'))).toBe(false);
  });

  it('filings: HR records a submission with the portal reference, checks it, corrects it with a reason, and staff see it', async () => {
    const f = await setup();
    // Not before the COO has approved.
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-1', date: TODAY })).rejects.toThrow('COO');
    await f.store.update('staffPayRuns', f.oct.id, { stage: 'paid', paid: f.paid });
    // Only whoever takes the files (HR or Finance), never the approvers.
    await expect(f.svc.staffPayFiled(f.cos, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-1', date: TODAY })).rejects.toThrow();
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: '  ', date: TODAY })).rejects.toThrow('reference');
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'x'.repeat(81), date: TODAY })).rejects.toThrow('80');
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-1', date: '2026-11-08' })).rejects.toThrow('after today');
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-1', date: '2026-09-30' })).rejects.toThrow('before');
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'kwsp', reference: 'KWSP-TEST-1', date: TODAY })).rejects.toThrow();
    let filings = await f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-1', date: '2026-11-05' });
    expect(filings.epf).toMatchObject({ reference: 'KWSP-TEST-1', date: '2026-11-05', by: f.hr.name });
    // A recorded one needs a reason to change; the earlier record is kept.
    await expect(f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-2', date: '2026-11-06' })).rejects.toThrow('why');
    filings = await f.svc.staffPayFiled(f.hr, f.oct.id, { body: 'epf', reference: 'KWSP-TEST-2', date: '2026-11-06', reason: 'Typed the wrong reference' });
    expect(filings.epf).toMatchObject({ reference: 'KWSP-TEST-2', earlier: [expect.objectContaining({ reference: 'KWSP-TEST-1', reason: 'Typed the wrong reference' })] });
    expect((await f.store.list('audit')).filter((a) => a.action === 'payroll.filed')).toHaveLength(2);
    // The run screen's checklist: released to every line, EPF recorded, the rest due by 15 November.
    const view = await f.svc.staffPayRun(f.hr, f.oct.id);
    expect(view.can.file).toBe(true);
    expect(view.filing.released).toBe(f.oct.lines.length);
    expect(view.filing.dueOn).toBe('2026-11-15');
    expect(view.filing.bodies.find((b) => b.body === 'epf')).toMatchObject({ filed: expect.objectContaining({ reference: 'KWSP-TEST-2', corrections: 1 }), late: false });
    expect(view.filing.bodies.find((b) => b.body === 'socso')).toMatchObject({ filed: null, late: false });
    // After the 15th with nothing recorded it shows late.
    expect(filingChecklist(view.run, '2026-11-16').bodies.find((b) => b.body === 'socso')!.late).toBe(true);
    // The staff member sees it in Contributions, with the year to date across both employers.
    const c = await f.svc.myContributions(f.staff, '2026');
    const octRow = c.months.find((m) => m.period === '2026-10')!;
    expect(octRow.submissions.find((s) => s.body === 'epf')).toMatchObject({ to: 'KWSP', reference: 'KWSP-TEST-2', date: '2026-11-06' });
    expect(octRow.submissions.find((s) => s.body === 'socso')).toMatchObject({ reference: null });
    expect(c.ytd.months).toBe(2);
    expect(c.ytd.epfEe).toBeCloseTo(c.months.reduce((n, m) => n + m.epfEe, 0), 2);
  });

  it('me/clock-records: the person own clock-ins for the month, by day, without photos', async () => {
    const f = await setup();
    const shot = (t: string) => ({ image: 'data:image/jpeg;base64,AAAA', sha256: t, capturedAt: t, receivedAt: t, lat: null, lng: null, accuracyM: null, distanceM: null, face: null });
    const clock = (id: string, userId: string, inAt: string, outAt: string | null, flags: string[] = []) =>
      ({ id, userId, userName: 'Synthetic', companyId: 'co-sasa', in: shot(inAt), out: outAt ? shot(outAt) : null, flags, lastPingAt: null, pings: 0 }) as unknown as StaffClock;
    await f.store.insert('staffClocks', clock('sc-t1', f.staff.id, '2026-11-03T09:00:00+08:00', '2026-11-03T18:30:00+08:00'));
    await f.store.insert('staffClocks', clock('sc-t2', f.staff.id, '2026-11-04T09:10:00+08:00', '2026-11-04T23:59:00+08:00', ['NO_SIGN_OUT']));
    await f.store.insert('staffClocks', clock('sc-t3', 'u-someone-else', '2026-11-03T08:00:00+08:00', '2026-11-03T17:00:00+08:00'));
    const r = await f.svc.myClockRecords(f.staff, '2026-11');
    expect(r.days.map((d) => d.date)).toEqual(['2026-11-04', '2026-11-03']);
    expect(r.days[1].sessions[0]).toMatchObject({ in: '09:00', out: '18:30', minutes: 570 });
    expect(r.totals).toMatchObject({ days: 2, noSignOut: 1 });
    expect(JSON.stringify(r)).not.toContain('base64');
    expect((await f.svc.myClockRecords(f.staff, '2026-10')).days).toEqual([]);
  });
});
