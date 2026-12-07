import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, staffPayRole, STAFF_PAY_ARREARS } from '../src';

// Flow gap 2 (Fauzan, 28 Nov 2026 "All 9 gaps"): fixing pay after payday.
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

describe('flow gap 2: pay after payday', () => {
  it('arrears: HR records, the Chief of Staff approves, next month pays it as its own line once', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    await expect(
      f.svc.staffPayFixAct(f.cos, f.oct.id, 'arrears', { personId: line.personId, amount: 150, reason: 'Allowance missed in October' }),
    ).rejects.toThrow();
    let run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'arrears', {
      personId: line.personId,
      amount: 150,
      reason: 'Allowance missed in October',
    });
    const fx = run.afterPay![0];
    expect(fx).toMatchObject({ kind: 'arrears', status: 'waiting', amount: 150 });
    // HR raised it, so HR cannot approve it; the Chief of Staff approves with a reason.
    await expect(
      f.svc.staffPayFixAct(f.hr, f.oct.id, 'approve', { fixId: fx.id, note: 'Checked against the offer letter' }),
    ).rejects.toThrow();
    run = await f.svc.staffPayFixAct(f.cos, f.oct.id, 'approve', { fixId: fx.id, note: 'Checked against the offer letter' });
    expect(run.afterPay![0].status).toBe('approved');
    const nov = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    const novLine = nov.lines.find((l) => l.personId === line.personId)!;
    const arrears = novLine.allowanceLines.filter((a) => a.typeId === STAFF_PAY_ARREARS);
    expect(arrears).toEqual([expect.objectContaining({ label: 'Arrears for 2026-10', amount: 150, epf: true, socso: true, pcb: true })]);
    expect(nov.arrearsIds).toEqual([fx.id]);
    expect((await f.store.get('staffPayRuns', f.oct.id))!.afterPay![0]).toMatchObject({ status: 'in_run', inRunId: nov.id });
    // A recalculation keeps it once, not twice.
    const again = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    expect(
      again.lines.find((l) => l.personId === line.personId)!.allowanceLines.filter((a) => a.typeId === STAFF_PAY_ARREARS),
    ).toHaveLength(1);
  });

  it('repay: Finance records a salary the bank did not pay, HR confirms the account, another Finance person pays it again', async () => {
    const f = await paidOctober();
    const line = f.oct.lines[0];
    await expect(
      f.svc.staffPayFixAct(f.fd, f.oct.id, 'repay', {
        personId: line.personId,
        amount: line.net + 1,
        reason: 'Account closed (bank reject code)',
      }),
    ).rejects.toThrow('Only');
    let run = await f.svc.staffPayFixAct(f.fd, f.oct.id, 'repay', {
      personId: line.personId,
      amount: line.net,
      reason: 'Account closed (bank reject code)',
    });
    const fx = run.afterPay![0];
    await expect(f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-2' })).rejects.toThrow();
    run = await f.svc.staffPayFixAct(f.hr, f.oct.id, 'approve', { fixId: fx.id, note: 'New account checked with the staff member' });
    expect(run.afterPay![0].status).toBe('approved');
    await expect(f.svc.staffPayFixAct(f.fd, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-2' })).rejects.toThrow();
    run = await f.svc.staffPayFixAct(f.finance2, f.oct.id, 'paid', { fixId: fx.id, bankRef: 'TEST-ONLY-2', paidOn: TODAY });
    expect(run.afterPay![0]).toMatchObject({ status: 'paid', paid: expect.objectContaining({ bankRef: 'TEST-ONLY-2', paidOn: TODAY }) });
    expect((await f.store.list('audit')).filter((a) => a.action.startsWith('payroll.after_pay.')).length).toBe(3);
  });

  it('refuses fixes on a month that is not paid yet, and shows who may act', async () => {
    const f = await paidOctober();
    const nov = await f.svc.prepareStaffPay(f.hr, 'co-sasa', '2026-11');
    await expect(
      f.svc.staffPayFixAct(f.hr, nov.id, 'arrears', { personId: nov.lines[0].personId, amount: 10, reason: 'Synthetic reason' }),
    ).rejects.toThrow('paid');
    const view = await f.svc.staffPayRun(f.hr, f.oct.id);
    expect(view.can.raiseArrears).toBe(true);
    expect(view.can.raiseRepay).toBe(false);
    expect((await f.svc.staffPayRun(f.fd, f.oct.id)).can.raiseRepay).toBe(true);
  });
});
