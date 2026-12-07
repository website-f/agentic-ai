// Flow gaps 7, 8 and 9 (Fauzan, 28 Nov 2026 "All 9 gaps", batch 3). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, STAFF_PAY_BONUS, addDays, generateDataset, myt } from '../src';
import type { ArmsMovement } from '../src/types';

describe('flow gap 9: cancel an armed job before it starts', () => {
  const TODAY = '2026-10-28';
  const NOW = myt(TODAY, '10:00');
  async function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const cm = await svc.user('u-cm-sasa');
    const arms = await svc.arms(cm, 'co-sasa');
    const crew = arms.crewChoices.slice(-2).map((p) => p.id);
    const job = await svc.planArmedJob(cm, {
      companyId: 'co-sasa',
      kind: 'CIT' as const,
      client: 'Bank Ujian Berhad',
      detail: 'Branch run, synthetic',
      start: myt(addDays(TODAY, 2), '08:00'),
      end: myt(addDays(TODAY, 2), '12:00'),
      crew,
      vehicle: 'Armoured van TEST1',
      states: [arms.homeState ?? 'Selangor'],
      policeApproval: null,
    });
    return { ds, store, svc, cm, crew, job, sv: await svc.user('u-sv-sasa') };
  }

  it('the company cancels with a reason; the crew is free again and the job is out of the legal flags', async () => {
    const { store, svc, cm, sv, crew, job } = await setup();
    await expect(svc.cancelArmedJob(sv, job.id, 'Client called it off')).rejects.toThrow();
    await expect(svc.cancelArmedJob(cm, job.id, 'no')).rejects.toThrow(/Say why/);
    const c = await svc.cancelArmedJob(cm, job.id, 'Client called it off by letter');
    expect(c).toMatchObject({
      status: 'cancelled',
      firearmIds: [],
      cancelled: expect.objectContaining({ reason: 'Client called it off by letter' }),
    });
    await expect(svc.cancelArmedJob(cm, job.id, 'Client called it off again')).rejects.toThrow(/already cancelled/);
    await expect(svc.updateArmedJob(cm, job.id, 'in_progress', 'Left the base')).rejects.toThrow();
    // The same crew can be booked for the same hours again.
    const again = await svc.planArmedJob(cm, {
      companyId: 'co-sasa',
      kind: 'CIT' as const,
      client: 'Bank Lain Berhad',
      detail: 'Branch run, synthetic',
      start: job.start,
      end: job.end,
      crew,
      vehicle: 'Armoured van TEST2',
      states: job.states,
      policeApproval: null,
    });
    expect(again.status).toBe('scheduled');
    expect((await store.list('audit')).some((a) => a.action === 'arms.job.cancel' && a.entityId === job.id)).toBe(true);
  });

  it('refuses a job that has started or whose firearm is out of the vault', async () => {
    const { ds, store, svc, cm, job } = await setup();
    const gun = ds.firearms.find((f) => f.companyId === 'co-sasa')!;
    await store.update('armedJobs', job.id, { firearmIds: [gun.id] });
    await store.insert('armsMovements', {
      id: 'am-test-out',
      firearmId: gun.id,
      companyId: 'co-sasa',
      returnedAt: null,
    } as unknown as ArmsMovement);
    await expect(svc.cancelArmedJob(cm, job.id, 'Client called it off')).rejects.toThrow(/out of the vault/);
    await store.update('armedJobs', job.id, { firearmIds: [], start: myt('2026-10-28', '09:00') });
    await expect(svc.cancelArmedJob(cm, job.id, 'Client called it off')).rejects.toThrow(/has started/);
  });
});

describe('flow gap 8: company status', () => {
  const TODAY = '2026-11-28';
  const NOW = myt(TODAY, '10:00');
  function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    return { ds, store, svc: new PrimaService(store, () => NOW) };
  }

  it('the CEO pauses a company with a reason, and it takes no new quotation until live again', async () => {
    const { svc } = setup();
    const ceo = await svc.user('u-fauzan');
    const cos = await svc.user('u-cos');
    const ae = await svc.user('u-ae-arsh');
    const quote = () =>
      svc.createQuotation(ae, 'co-arsh', {
        client: 'Synthetic JMB',
        siteName: 'Tower A',
        tenderId: null,
        guards: 4,
        hoursPerDay: 12,
        ratePerGuard: 3200,
        validDays: 30,
      });
    await expect(
      svc.companyStatusAct(cos, 'co-arsh', 'set', { status: 'paused', reason: 'Licence renewal pending at KDN' }),
    ).rejects.toThrow();
    await expect(svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'paused', reason: 'short' })).rejects.toThrow(/Say why/);
    await expect(
      svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'closed', reason: 'Licence renewal pending at KDN' }),
    ).rejects.toThrow(/Closing/);
    const c = await svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'paused', reason: 'Licence renewal pending at KDN' });
    expect(c.status).toBe('paused');
    await expect(quote()).rejects.toThrow(/takes no new/);
    const board = await svc.companyStatuses(cos);
    expect(board.rows.find((r) => r.id === 'co-arsh')).toMatchObject({ status: 'paused', canSet: false });
    expect(board.counts.paused).toBe(1);
    await expect(svc.companyStatuses(ae)).rejects.toThrow();
    await svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'live', reason: 'Licence renewed, letter on file' });
    expect((await quote()).status).toBeDefined();
  });

  it('a closing company is closed only when its checklist is done', async () => {
    const { ds, store, svc } = setup();
    const ceo = await svc.user('u-fauzan');
    const cos = await svc.user('u-cos');
    await svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'closing', reason: 'Dormant; the board resolved to strike it off' });
    const row = (await svc.companyStatuses(ceo)).rows.find((r) => r.id === 'co-arsh')!;
    expect(row.checklist!.map((i) => i.key)).toEqual(['contracts', 'staff', 'arms', 'licence', 'bank', 'ssm']);
    expect(row.canClose).toBe(false);
    await expect(svc.companyStatusAct(ceo, 'co-arsh', 'close', { reason: 'Done' })).rejects.toThrow(/Not ready/);
    // Clear the company's records (synthetic), then the people confirm the outside steps.
    for (const x of ds.contracts.filter((c) => c.companyId === 'co-arsh')) await store.update('contracts', x.id, { state: 'terminated' });
    for (const p of ds.people.filter((p) => p.companyId === 'co-arsh')) await store.update('people', p.id, { status: 'left' });
    for (const f of ds.firearms.filter((f) => f.companyId === 'co-arsh')) await store.update('firearms', f.id, { status: 'OFF_REGISTER' });
    await expect(svc.companyStatusAct(cos, 'co-arsh', 'tick', { tick: 'licence', ref: 'x' })).rejects.toThrow(/reference/);
    await svc.companyStatusAct(cos, 'co-arsh', 'tick', { tick: 'licence', ref: 'KDN letter TEST-1' });
    await svc.companyStatusAct(ceo, 'co-arsh', 'tick', { tick: 'bank', ref: 'Bank letter TEST-2' });
    await svc.companyStatusAct(cos, 'co-arsh', 'tick', { tick: 'ssm', ref: 'SSM lodgement TEST-3' });
    await expect(svc.companyStatusAct(cos, 'co-arsh', 'close', { reason: 'All done' })).rejects.toThrow();
    const closed = await svc.companyStatusAct(ceo, 'co-arsh', 'close', { reason: 'All steps confirmed' });
    expect(closed.status).toBe('closed');
    await expect(svc.companyStatusAct(ceo, 'co-arsh', 'set', { status: 'live', reason: 'Reopen the company please' })).rejects.toThrow(
      /closed/,
    );
  });
});

describe('flow gap 7: the yearly pay review', () => {
  const TODAY = '2026-12-01';
  const NOW = '2026-12-01T02:00:00.000Z';
  async function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    for (const person of ds.people.filter((p) => p.companyId === 'co-sasa' && p.role === 'office')) {
      person.bank = { bank: 'Synthetic bank', accountMasked: '****1234' };
      person.hiredOn = '2020-01-01';
      person.leaving = undefined;
      person.basicPay = person.basicPay ?? 3000;
    }
    let tick = Date.parse(NOW);
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
    if (await store.get('staffPayRuns', 'sp-co-sasa-2026-12')) await store.update('staffPayRuns', 'sp-co-sasa-2026-12', { stage: 'draft' });
    return {
      ds,
      store,
      svc,
      hr: await svc.user('u-pwvsb-hr'),
      cos: await svc.user('u-cos'),
      dcos: await svc.user('u-dcos'),
      cm: await svc.user('u-cm-sasa'),
    };
  }

  it('HR sets increments and bonus, the HR Director approves, consent is recorded, the increments apply and the bonus is paid', async () => {
    const { store, svc, hr, cos, dcos, cm } = await setup();
    await expect(svc.payReview(cm, 'co-sasa', '2026')).rejects.toThrow();
    await expect(
      svc.payReviewAct(cos, 'co-sasa', '2026', 'open', { effectivePeriod: '2026-12', budgetIncrement: 500, budgetBonus: 5000 }),
    ).rejects.toThrow();
    let r = await svc.payReviewAct(hr, 'co-sasa', '2026', 'open', { effectivePeriod: '2026-12', budgetIncrement: 500, budgetBonus: 5000 });
    expect(r.status).toBe('draft');
    expect(r.lines.length).toBeGreaterThan(1);
    const [a, b] = r.lines.filter((l) => l.personId !== hr.personId && l.personId !== cos.personId && l.personId !== dcos.personId);
    await expect(
      svc.payReviewAct(hr, 'co-sasa', '2026', 'line', { personId: a.personId, increment: a.basic + 1, bonus: 0 }),
    ).rejects.toThrow(/promotion/);
    await svc.payReviewAct(hr, 'co-sasa', '2026', 'line', { personId: a.personId, increment: 300, bonus: 4000, note: 'Rated 4' });
    r = await svc.payReviewAct(hr, 'co-sasa', '2026', 'line', { personId: b.personId, increment: 250, bonus: 2000, note: 'Rated 4' });
    // Over both budgets: a reason is needed to send it.
    await expect(svc.payReviewAct(hr, 'co-sasa', '2026', 'submit', {})).rejects.toThrow(/over the budget/);
    await svc.payReviewAct(hr, 'co-sasa', '2026', 'submit', { overBudgetReason: 'Two key staff retained after market check' });
    // The HR Director approves with a comment; sending back returns it to HR.
    await expect(svc.payReviewAct(cos, 'co-sasa', '2026', 'approve', { note: '' })).rejects.toThrow();
    r = await svc.payReviewAct(cos, 'co-sasa', '2026', 'return', { note: 'Check the second increment against the band' });
    expect(r.status).toBe('draft');
    await svc.payReviewAct(hr, 'co-sasa', '2026', 'submit', { overBudgetReason: 'Two key staff retained after market check' });
    r = await svc.payReviewAct(cos, 'co-sasa', '2026', 'approve', { note: 'Checked against the bands and appraisals' });
    expect(r.status).toBe('approved');
    // The approver does not record the consent; another recorder does.
    await expect(
      svc.payReviewAct(cos, 'co-sasa', '2026', 'consent', { how: 'meeting', givenOn: TODAY, note: 'Agreed at the board' }),
    ).rejects.toThrow();
    await expect(
      svc.payReviewAct(dcos, 'co-sasa', '2026', 'consent', { how: 'meeting', givenOn: '2027-01-01', note: 'Agreed at the board' }),
    ).rejects.toThrow(/up to today/);
    r = await svc.payReviewAct(dcos, 'co-sasa', '2026', 'consent', { how: 'meeting', givenOn: TODAY, note: 'Agreed at the board' });
    expect(r.status).toBe('consented');
    // The bonus goes into the effective month's payroll as its own line: EPF and PCB, not SOCSO or HRD.
    const run = await svc.prepareStaffPay(hr, 'co-sasa', '2026-12');
    const line = run.lines.find((l) => l.personId === a.personId)!;
    expect(line.allowanceLines.filter((x) => x.typeId === STAFF_PAY_BONUS)).toEqual([
      expect.objectContaining({ label: 'Bonus 2026', amount: 4000, epf: true, socso: false, pcb: true, hrd: false }),
    ]);
    // Apply: basic pay rises from the start month, with a verified pay change kept for each person.
    const before = (await store.get('people', a.personId))!.basicPay!;
    r = await svc.payReviewAct(hr, 'co-sasa', '2026', 'apply', {});
    expect(r.status).toBe('applied');
    expect((await store.get('people', a.personId))!.basicPay).toBe(before + 300);
    const pc = await store.get('payChanges', `pc-prv-co-sasa-2026-${a.personId}`);
    expect(pc).toMatchObject({ status: 'verified', to: before + 300, vcConsent: expect.anything() });
    expect((await store.list('audit')).filter((x) => x.action.startsWith('pay_review.')).length).toBeGreaterThanOrEqual(8);
  });

  it('nobody sets or decides their own pay in the review', async () => {
    const { svc, hr } = await setup();
    await svc.payReviewAct(hr, 'co-sasa', '2026', 'open', { effectivePeriod: '2026-12', budgetIncrement: 500, budgetBonus: 5000 });
    // Give the HR user a staff record on this employer's review (synthetic) and try to set it.
    const view = await svc.payReview(hr, 'co-sasa', '2026');
    const someone = view.review!.lines[0];
    const self = { ...hr, personId: someone.personId };
    await expect(
      svc.payReviewAct(self, 'co-sasa', '2026', 'line', { personId: someone.personId, increment: 100, bonus: 0 }),
    ).rejects.toThrow(/own increment/);
  });
});
