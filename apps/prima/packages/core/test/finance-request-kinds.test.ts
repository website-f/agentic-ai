import { describe, expect, it } from 'vitest';
import { FIN_REQUEST_KINDS, MemoryStore, PrimaService, addDays, generateDataset, myt, type TimeSlip } from '../src';

// Request types from HR's Teams Approvals templates (Fauzan, 28 Nov 2026: "Settle the gap"; rule FIN-REQUEST-KINDS,
// Unverified until HR's pages are checked). Synthetic mock data only.
const TODAY = '2026-10-31';
const NOW = myt(TODAY, '10:00');
const CO = 'co-09';
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const cm = ds.users.find((u) => u.id === 'u-cm-sasa')!;
  ds.users.push({ ...cm, id: 'u-cm-09', name: 'Company Manager 09 (mock)', companyIds: [CO] });
  // The ACT Director has turned the types on (Fauzan, 28 Nov 2026); the hold test below starts from off.
  ds.requestTypeSwitches.push({
    id: 'request-types',
    on: true,
    history: [{ on: true, by: 'ACT Director (mock)', byId: 'u-act-lead', at: NOW, reason: 'Checked against the Teams forms (mock).' }],
  });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
};
const who = (svc: PrimaService, ...ids: string[]) => Promise.all(ids.map((id) => svc.user(id)));
const base = {
  title: 'Mock request',
  purpose: 'A request for the test (mock data).',
  amount: 1200,
  payee: 'Mock payee Sdn Bhd',
  dueOn: '2026-11-10',
  calc: 'Quote Q-1 (mock)',
  evidence: ['quote.pdf'],
};

describe('payment request types (FIN-REQUEST-KINDS)', () => {
  it('lists every type with its fields, and older requests read as Other payment', async () => {
    const { svc } = fresh();
    const [cm] = await who(svc, 'u-cm-09');
    const list = await svc.financeRequests.list(cm);
    expect(list.kinds.map((k) => k.id)).toEqual(FIN_REQUEST_KINDS.map((k) => k.id));
    expect(list.kinds.filter((k) => k.ceoOnly).map((k) => k.id)).toEqual(['jv_expense']);
    expect(list.kindsRule.label).toBe('Policy');
    const r = await svc.financeRequests.create(cm, CO, { ...base, subject: 'finance' });
    expect(r.kind).toBe('general');
    expect((await svc.financeRequests.list(cm)).requests[0].kindLabel).toBe('Other payment');
  });

  it('checks the type, its department and its own fields', async () => {
    const { svc } = fresh();
    const [cm] = await who(svc, 'u-cm-09');
    const R = svc.financeRequests;
    await expect(R.create(cm, CO, { ...base, subject: 'finance', kind: 'made_up' })).rejects.toThrow(/request type/);
    // Cleaner pay is filed under Goodwill Empire only.
    await expect(
      R.create(cm, CO, {
        ...base,
        subject: 'finance',
        kind: 'cleaner_pay',
        details: { month: '2026-10', headcount: '12', sites: 'KPM Kedah' },
      }),
    ).rejects.toThrow(/Goodwill/);
    await expect(
      R.create(cm, CO, {
        ...base,
        subject: 'goodwill',
        kind: 'cleaner_pay',
        details: { month: '10/2026', headcount: '12', sites: 'KPM Kedah' },
      }),
    ).rejects.toThrow(/YYYY-MM/);
    await expect(
      R.create(cm, CO, {
        ...base,
        subject: 'goodwill',
        kind: 'cleaner_pay',
        details: { month: '2026-10', headcount: '0', sites: 'KPM Kedah' },
      }),
    ).rejects.toThrow(/whole number/);
    await expect(
      R.create(cm, CO, {
        ...base,
        subject: 'fwm',
        kind: 'hostel_transit',
        details: { hostel: 'Transit lodge (mock)', from: '2026-10-20', to: '2026-10-18', workers: '6' },
      }),
    ).rejects.toThrow(/Last night/);
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'goodwill',
      kind: 'cleaner_pay',
      details: { month: '2026-10', headcount: '12', sites: 'KPM Kedah' },
    });
    expect(r.details).toEqual([
      { key: 'month', label: 'Pay month', value: '2026-10' },
      { key: 'headcount', label: 'Number of cleaners', value: '12' },
      { key: 'sites', label: 'Sites or contract', value: 'KPM Kedah' },
    ]);
    expect(r.status).toBe('head_review');
  });

  it('hostel transit runs FWM Manager, the Operations Director, Finance, then the COO (Fauzan, 28 Nov and 2 Dec 2026)', async () => {
    const { svc } = fresh();
    const [cm, fwm, od, lead, fd, coo, ceo] = await who(
      svc,
      'u-cm-09',
      'u-fwm-mgr',
      'u-opsdir',
      'u-fin-t1-lead',
      'u-fd',
      'u-coo',
      'u-fauzan',
    );
    const R = svc.financeRequests;
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'fwm',
      kind: 'hostel_transit',
      details: { hostel: 'Transit lodge (mock)', from: '2026-10-18', to: '2026-10-20', workers: '6' },
    });
    await expect(R.step(od, CO, r.id, 'od', { comment: 'ok' })).rejects.toThrow();
    expect((await R.step(fwm, CO, r.id, 'head', { comment: 'Workers were in transit.' })).status).toBe('od_review');
    await expect(R.step(lead, CO, r.id, 'verify', { comment: 'too early' })).rejects.toThrow();
    await expect(R.step(fwm, CO, r.id, 'od', { comment: 'twice' })).rejects.toThrow();
    const listed = (await R.list(cm)).requests.find((x) => x.id === r.id);
    expect([listed?.odName, listed?.finalName]).toEqual(['Operations Director', 'COO or CEO']);
    expect((await R.step(od, CO, r.id, 'od', { comment: 'Transit dates agree with the arrival list.' })).status).toBe('finance_verify');
    await R.step(lead, CO, r.id, 'verify', { comment: 'Receipt agrees.' });
    await expect(R.step(fd, CO, r.id, 'approve', { comment: 'ok' })).rejects.toThrow();
    void ceo;
    const done = await R.step(coo, CO, r.id, 'approve', { comment: 'Approved.' });
    expect([done.status, done.steps.map((s) => s.step)]).toEqual(['approved', ['head_approved', 'od_approved', 'verified', 'approved']]);
  });

  it('other types skip the Operations Director step', async () => {
    const { svc } = fresh();
    const [cm, ogm] = await who(svc, 'u-cm-09', 'u-ogm');
    const R = svc.financeRequests;
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'goodwill',
      kind: 'cleaner_pay',
      details: { month: '2026-10', headcount: '12', sites: 'KPM Kedah' },
    });
    expect((await R.step(ogm, CO, r.id, 'head', { comment: 'ok' })).status).toBe('finance_verify');
    expect((await R.list(cm)).requests.find((x) => x.id === r.id)?.odName).toBeNull();
  });

  it('loan disbursements get the final approval from the COO (Fauzan, 2 Dec 2026), never the Finance Director', async () => {
    const { svc } = fresh();
    const [cm, lead, fd, coo] = await who(svc, 'u-cm-09', 'u-fin-t1-lead', 'u-fd', 'u-coo');
    const R = svc.financeRequests;
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'finance',
      kind: 'loan_disbursement',
      details: { borrower: 'Mock Security Sdn Bhd', agreement: 'LA-2026-01 (mock)' },
    });
    await R.step(lead, CO, r.id, 'verify', { comment: 'Calculation agrees.' });
    await expect(R.step(fd, CO, r.id, 'approve', { comment: 'ok' })).rejects.toThrow(/Not allowed/);
    expect((await R.list(cm)).requests.find((x) => x.id === r.id)?.finalName).toBe('COO or CEO');
    expect((await R.step(coo, CO, r.id, 'approve', { comment: 'Approved.' })).status).toBe('approved');
  });

  it('JV expenses are approved by the CEO alone, never the Finance Director or the COO', async () => {
    const { svc } = fresh();
    const [cm, lead, fd, coo, ceo] = await who(svc, 'u-cm-09', 'u-fin-t1-lead', 'u-fd', 'u-coo', 'u-fauzan');
    const R = svc.financeRequests;
    for (const [kind, details] of [['jv_expense', { project: 'JV guard post, Kedah (mock)' }]] as const) {
      const r = await R.create(cm, CO, { ...base, subject: 'finance', kind, details });
      expect(r.status).toBe('finance_verify');
      await R.step(lead, CO, r.id, 'verify', { comment: 'Calculation agrees.' });
      await expect(R.step(fd, CO, r.id, 'approve', { comment: 'ok' })).rejects.toThrow(/Not allowed/);
      await expect(R.step(coo, CO, r.id, 'approve', { comment: 'ok' })).rejects.toThrow();
      expect((await R.list(cm)).requests.find((x) => x.id === r.id)?.finalName).toBe('CEO');
      expect((await R.step(ceo, CO, r.id, 'approve', { comment: 'Approved.' })).status).toBe('approved');
    }
  });

  it('a resubmission keeps the type and records changed details', async () => {
    const { svc } = fresh();
    const [cm, ogm, lead] = await who(svc, 'u-cm-09', 'u-ogm', 'u-fin-t1-lead');
    const R = svc.financeRequests;
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'goodwill',
      kind: 'guard_pay',
      details: { month: '2026-10', headcount: '40', source: 'JA payroll run (mock)' },
    });
    await R.step(ogm, CO, r.id, 'head', { comment: 'ok' });
    await R.step(lead, CO, r.id, 'return', { comment: 'Headcount does not agree with the roster.' });
    const again = await R.step(cm, CO, r.id, 'resubmit', {
      details: { month: '2026-10', headcount: '38', source: 'JA payroll run (mock)' },
      comment: 'Fixed headcount.',
    });
    expect(again.kind).toBe('guard_pay');
    expect(again.details?.find((d) => d.key === 'headcount')?.value).toBe('38');
    expect(again.steps.at(-1)?.comment).toMatch(/Number of guards 38/);
  });
});

describe('request types are held off until the ACT Director turns them on (Fauzan, 28 Nov 2026)', () => {
  it('offers only Other payment while off; only the ACT Director switches, with a reason; a typed request keeps its type', async () => {
    const { ds, svc } = fresh();
    ds.requestTypeSwitches.length = 0;
    const act = ds.users.find((u) => u.role === 'pwvsb_officer' && u.department === 'audit' && u.actRole === 'lead')!;
    const [cm, ceo, fd, ogm, lead, actd] = await who(svc, 'u-cm-09', 'u-fauzan', 'u-fd', 'u-ogm', 'u-fin-t1-lead', act.id);
    const R = svc.financeRequests;
    const list = await R.list(cm);
    expect([list.typesOn, list.kinds.map((k) => k.id), list.typesSwitch.canSet]).toEqual([false, ['general'], false]);
    await expect(R.create(cm, CO, { ...base, subject: 'finance', kind: 'jv_expense', details: { project: 'JV (mock)' } })).rejects.toThrow(
      /switched off/,
    );
    expect((await R.create(cm, CO, { ...base, subject: 'finance' })).kind).toBe('general');
    // Nobody but the ACT Director switches it: not the CEO, the FD or the company head.
    for (const u of [ceo, fd, cm]) await expect(R.setTypesSwitch(u, true, 'Checked the forms.')).rejects.toThrow(/ACT Director/);
    expect((await R.list(actd)).typesSwitch.canSet).toBe(true);
    await expect(R.setTypesSwitch(actd, true, 'ok')).rejects.toThrow();
    await R.setTypesSwitch(actd, true, 'Checked all nine types against the Teams forms.');
    const r = await R.create(cm, CO, {
      ...base,
      subject: 'goodwill',
      kind: 'cleaner_pay',
      details: { month: '2026-10', headcount: '12', sites: 'KPM Kedah' },
    });
    // Turned off again: new typed requests stop, but a returned one keeps its type when corrected.
    await R.step(ogm, CO, r.id, 'head', { comment: 'ok' });
    await R.step(lead, CO, r.id, 'return', { comment: 'Attach the attendance summary please.' });
    const off = await R.setTypesSwitch(actd, false, 'HR found a missing field on the cleaner form.');
    expect(off.history.map((h) => h.on)).toEqual([true, false]);
    await expect(
      R.create(cm, CO, {
        ...base,
        subject: 'goodwill',
        kind: 'cleaner_pay',
        details: { month: '2026-11', headcount: '12', sites: 'KPM Kedah' },
      }),
    ).rejects.toThrow(/switched off/);
    expect((await R.step(cm, CO, r.id, 'resubmit', { evidence: ['attendance.pdf'], comment: 'Added the summary.' })).kind).toBe(
      'cleaner_pay',
    );
  });
});

describe('official time slips (HR-TIME-SLIP, 28 Nov 2026)', () => {
  const DAY = '2026-10-26';
  const at = myt(DAY, '10:30');
  it('needs a place, may run past 4 hours, and leaves nothing to work back', async () => {
    const svc = new PrimaService(new MemoryStore(generateDataset({ today: DAY, now: at })), () => at);
    const [ex, mgr] = await who(svc, 'u-it-ex3', 'u-it-mgr');
    await expect(svc.requestTimeSlip(ex, { date: DAY, from: '09:00', to: '15:00', reason: 'Bank signing' })).rejects.toThrow(
      /at most 4 hours/,
    );
    await expect(
      svc.requestTimeSlip(ex, { date: DAY, from: '09:00', to: '15:00', reason: 'Bank signing', purpose: 'official' }),
    ).rejects.toThrow(/where/);
    const s = await svc.requestTimeSlip(ex, {
      date: DAY,
      from: '09:00',
      to: '15:00',
      reason: 'Bank signing for the company',
      purpose: 'official',
      place: 'Bank branch (mock)',
    });
    expect([s.purpose, s.place, s.minutes]).toEqual(['official', 'Bank branch (mock)', 360]);
    const ok = (await svc.decideTimeSlip(mgr, s.id, true, 'Fine')) as TimeSlip;
    expect(ok.status).toBe('approved');
    expect(ok.makeUpBy).toBeNull();
    expect(ok.hrNotice?.to.length).toBeGreaterThan(0);
    // A personal slip still has its make-up date.
    const p = await svc.requestTimeSlip(ex, { date: addDays(DAY, 1), from: '14:00', to: '16:00', reason: 'Own matter' });
    expect(((await svc.decideTimeSlip(mgr, p.id, true, 'ok')) as TimeSlip).makeUpBy).toBe(addDays(addDays(DAY, 1), 30));
    expect((await svc.myTimeSlips(ex)).mine.find((x) => x.slip.id === s.id)?.makeUp).toBeNull();
  });
});

describe('Other payment covers every department', () => {
  it('matches FIN_SUBJECTS', async () => {
    const { FIN_SUBJECTS } = await import('../src');
    expect(FIN_REQUEST_KINDS[0].subjects).toEqual(FIN_SUBJECTS);
  });
});
