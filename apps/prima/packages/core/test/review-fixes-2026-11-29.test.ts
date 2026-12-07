// Review findings (Fauzan, 29 Nov 2026) on PRs #191 and #192. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, staffPayRole, STAFF_PAY_ARREARS } from '../src';
import type { Case } from '../src/types';

const TODAY = '2026-11-07',
  NOW = '2026-11-07T02:00:00.000Z';

async function paidOctober() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  for (const person of ds.people.filter((p) => p.companyId === 'co-sasa' && p.role === 'office')) {
    person.bank = { bank: 'Synthetic bank', accountMasked: '****1234' };
    person.hiredOn = '2020-01-01';
    person.leaving = undefined;
  }
  let tick = Date.parse(NOW);
  const store = new MemoryStore(ds),
    svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
  const hr = await svc.user('u-pwvsb-hr'),
    cos = await svc.user('u-cos'),
    fd = await svc.user('u-fd');
  const finance2 = ds.users.find((u) => staffPayRole(u) === 'finance' && u.id !== fd.id && !u.integration)!;
  for (const id of ['sp-co-sasa-2026-10', 'sp-co-sasa-2026-11'])
    if (await store.get('staffPayRuns', id)) await store.update('staffPayRuns', id, { stage: 'draft' });
  const oct = await svc.prepareStaffPay(hr, 'co-sasa', '2026-10');
  const step = { by: 'Synthetic', byId: 'u-synthetic', at: NOW, note: 'Synthetic' };
  await store.update('staffPayRuns', oct.id, {
    stage: 'paid',
    paid: { ...step, bankRef: 'TEST-ONLY', paidOn: '2026-10-31', pcbChecked: true },
  });
  return { ds, store, svc, hr, cos, fd, finance2: await svc.user(finance2.id), oct };
}

const arrearsOf = (run: { lines: { personId: string; allowanceLines: { typeId?: string }[] }[] }, personId: string) =>
  run.lines.find((l) => l.personId === personId)?.allowanceLines.filter((a) => a.typeId === STAFF_PAY_ARREARS) ?? [];

describe('pay after payday: underpayment arrears and a bank-rejected salary are separate cases', () => {
  it('case 1, underpayment: arrears go into the next month only, and Finance cannot pay them on their own', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    let run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'arrears', {
      personId: line.personId,
      amount: 200,
      reason: 'Allowance missed in October',
    });
    const fx = run.afterPay![0];
    run = await f.svc.staffPayFixAct(f.cos, f.oct.id, 'approve', { fixId: fx.id, note: 'Checked against the offer letter' });
    const view = await f.svc.staffPayRun(f.fd, f.oct.id);
    expect(view.afterPay[0]).toMatchObject({ outsideRunDue: false, can: { pay: false } });
    await expect(f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-A' })).rejects.toThrow(
      /next payroll month/,
    );
    const nov = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    expect(arrearsOf(nov, line.personId)).toEqual([expect.objectContaining({ amount: 200 })]);
  });

  it('case 2, bank-rejected salary: paid again by Finance with a bank reference, and never added to the next month', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    let run = await f.svc.staffPayFixAct(f.fd, f.oct.id, 'repay', {
      personId: line.personId,
      amount: line.net,
      reason: 'Account closed (bank reject code)',
    });
    const fx = run.afterPay![0];
    // Recorded but not confirmed: it cannot be paid, and the next month has no extra line for it.
    await expect(f.svc.staffPayFixAct(f.finance2, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-R' })).rejects.toThrow();
    const before = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    const novLine = before.lines.find((l) => l.personId === line.personId)!;
    expect(arrearsOf(before, line.personId)).toHaveLength(0);
    run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'approve', { fixId: fx.id, note: 'New account checked with the staff member' });
    run = await f.svc.staffPayFixAct(f.finance2, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-R', paidOn: TODAY });
    expect(run.afterPay![0]).toMatchObject({ kind: 'repay', status: 'paid' });
    expect(run.afterPay![0].outsideRun).toBeUndefined();
    const after = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    expect(after.lines.find((l) => l.personId === line.personId)!.gross).toBe(novLine.gross);
    expect(after.arrearsIds ?? []).toEqual([]);
  });

  it('both on the same person stay separate: the arrears go to November, the rejected salary is paid again', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    await f.svc.staffPayFixAct(f.hr, f.oct.id, 'arrears', { personId: line.personId, amount: 80, reason: 'Overtime left out' });
    await f.svc.staffPayFixAct(f.fd, f.oct.id, 'repay', { personId: line.personId, amount: line.net, reason: 'Bank returned the payment' });
    const [ar, rp] = (await f.store.get('staffPayRuns', f.oct.id))!.afterPay!;
    await f.svc.staffPayFixAct(f.cos, f.oct.id, 'approve', { fixId: ar.id, note: 'Overtime sheet checked' });
    await f.svc.staffPayFixAct(f.hr, f.oct.id, 'approve', { fixId: rp.id, note: 'Account fixed' });
    const nov = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    expect(arrearsOf(nov, line.personId)).toEqual([expect.objectContaining({ amount: 80 })]);
    expect(nov.arrearsIds).toEqual([ar.id]);
    const run = await f.svc.staffPayFixAct(f.finance2, f.oct.id, 'paid', { fixId: rp.id, bankRef: 'TEST-ONLY-B', paidOn: TODAY });
    expect(run.afterPay!.map((x) => [x.kind, x.status])).toEqual([
      ['arrears', 'in_run'],
      ['repay', 'paid'],
    ]);
  });
});

describe('a former employee’s wage correction still has a way to be paid', () => {
  it('approved arrears for someone who left are paid by Finance on their own, with the statutory note', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    let run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'arrears', {
      personId: line.personId,
      amount: 120,
      reason: 'Last month allowance missed',
    });
    const fx = run.afterPay![0];
    // The person's last day was 31 October, so November and later pay them nothing.
    await f.store.update('people', line.personId, {
      status: 'left',
      leaving: { kind: 'resigned', noticeOn: '2026-10-01', lastDayOn: '2026-10-31', reason: 'Synthetic', by: 'Synthetic', at: NOW },
    } as never);
    await expect(f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-L' })).rejects.toThrow();
    await f.svc.staffPayFixAct(f.cos, f.oct.id, 'approve', { fixId: fx.id, note: 'Checked against the final pay' });
    const nov = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    expect(nov.lines.some((l) => l.personId === line.personId)).toBe(false);
    expect((await f.store.get('staffPayRuns', f.oct.id))!.afterPay![0].status).toBe('approved');
    const fdView = await f.svc.staffPayRun(f.fd, f.oct.id);
    expect(fdView.afterPay[0]).toMatchObject({ outsideRunDue: true, can: { pay: true } });
    expect((await f.svc.staffPayRun(f.hr, f.oct.id)).afterPay[0].can.pay).toBe(false);
    await expect(f.svc.staffPayFixAct(f.hr, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-L' })).rejects.toThrow();
    run = await f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-L', paidOn: TODAY });
    expect(run.afterPay![0]).toMatchObject({ status: 'paid', outsideRun: true, paid: expect.objectContaining({ bankRef: 'TEST-ONLY-L' }) });
    const audit = (await f.store.list('audit')).find((a) => a.action === 'payroll.after_pay.paid')!;
    expect(audit.summary).toMatch(/EPF, SOCSO, EIS and PCB/);
  });

  it('refuses to pay a former employee with no usable salary account', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    const run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'arrears', {
      personId: line.personId,
      amount: 50,
      reason: 'Last month allowance missed',
    });
    const fx = run.afterPay![0];
    await f.svc.staffPayFixAct(f.cos, f.oct.id, 'approve', { fixId: fx.id, note: 'Checked' });
    await f.store.update('people', line.personId, {
      status: 'left',
      bank: null,
      leaving: { kind: 'resigned', noticeOn: '2026-10-01', lastDayOn: '2026-10-31', reason: 'Synthetic', by: 'Synthetic', at: NOW },
    } as never);
    await expect(f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-N' })).rejects.toThrow(/staff record/);
  });
});

describe('an unresolved serious incident stays visible to Insurance after day 30', () => {
  const DAY = '2026-11-28';
  async function setup(status: Case['status']) {
    const ds = generateDataset({ today: DAY, now: myt(DAY, '10:30') });
    // Opened 40 days before: past the 30-day window and past the insurer notice.
    const k: Case = {
      ...ds.cases.find((c) => c.companyId === 'co-sasa')!,
      id: 'case-old-1',
      ref: 'CS-OLD-1',
      type: 'INCIDENT',
      severity: 'P1',
      status,
      title: 'Old break-in (synthetic)',
      openedAt: myt('2026-10-19', '22:00'),
      insurance: null,
      clientClaim: null,
    };
    ds.cases.push(k);
    const svc = new PrimaService(new MemoryStore(ds), () => myt(DAY, '10:30'));
    return { svc, k, desk: await svc.user('u-bm-sasa-1') };
  }

  it('still listed, with the notice shown as late, while the case is open', async () => {
    const { svc, k, desk } = await setup('open');
    const row = (await svc.insurance(desk)).casesToCheck.find((r) => r.caseId === k.id);
    expect(row).toMatchObject({ unresolved: true });
    expect(row!.noticeLeft).toBeLessThan(0);
  });

  it('a resolved or closed case drops off after the window', async () => {
    for (const s of ['resolved', 'closed'] as const) {
      const { svc, k, desk } = await setup(s);
      expect((await svc.insurance(desk)).casesToCheck.some((r) => r.caseId === k.id)).toBe(false);
    }
  });
});
