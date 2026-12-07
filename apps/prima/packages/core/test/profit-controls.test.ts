import { describe, expect, it } from 'vitest';
import { AccessDenied, DEFAULT_STATUTORY, MemoryStore, PrimaService, addDays, generateDataset, myt, type Contract } from '../src';
import {
  agedInvoices,
  contractCostRow,
  extraHoursRow,
  fixExitDue,
  rosterOverOrder,
  sitePlanResult,
  type SitePlan,
} from '../src/profit-controls';

// Profit controls (Fauzan, 28 Nov 2026: "1. Ok 2. Ok 3. Ok 4. Ok but add also make sure staff dont put extra hours than
// what client wanted to be billed", "5. Yes"). Synthetic data only.
const TODAY = '2026-11-12';
const NOW = myt(TODAY, '10:00');
const RATES = { uniform: 50, equipment: 20, hostel_foreign: 150, transport_foreign: 80 };
const doc = (n: string) => ({
  kind: 'document' as const,
  name: `${n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${n}`).toString('base64')}`,
});

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const fd = await svc.user('u-fd');
  await svc.setSiteCostRates(fd, { rates: RATES, reason: 'Synthetic rates for the test' });
  return { ds, store, svc, fd, ceo: await svc.user('u-fauzan'), cm: await svc.user('u-cm-sasa'), coo: await svc.user('u-coo') };
}

const contract = (posts: Contract['versions'][number]['posts'], over: Partial<Contract['versions'][number]> = {}): Contract =>
  ({
    id: 'ct-x',
    companyId: 'co-x',
    clientAccountId: null,
    clientName: 'Synthetic client',
    siteIds: ['st-x'],
    ref: 'SYN-1',
    state: 'active',
    startOn: '2026-01-01',
    endOn: '2027-12-31',
    versions: [
      {
        version: 1,
        effectiveFrom: '2026-01-01',
        billingMethod: 'M1',
        posts,
        fixedFee: null,
        sla: { replaceAbsentMinutes: 60, incidentReportHours: 24, monthlyReportByDay: 7 },
        penalties: '',
        signedRef: 'S',
        reason: 'r',
        by: 'b',
        at: NOW,
        ...over,
      },
    ],
    mobilisation: [],
    rtoCert: null,
    reviews: [],
    history: [],
  }) as Contract;

describe('1. live contract cost check', () => {
  it('works the cost of a 24-hour post from two 12-hour shifts, and the price rise that reaches the floor', () => {
    const post = { postId: null, label: 'Gate', guards: 1, hoursPerDay: 24, armed: false, rate: 10 };
    const low = contractCostRow(contract([post]), TODAY, RATES, DEFAULT_STATUTORY);
    // 24 hours x 30.4 days x RM10 billed; 2 shifts x 30.4 / 26 guards on the books.
    expect(low.monthlyPrice).toBe(7300);
    expect(low.below).toBe('cost');
    expect(low.suggestedPct).toBeGreaterThan(20);
    // At the suggested rise the contract clears the floor.
    const fixed = contractCostRow(contract([{ ...post, rate: 10 * (1 + low.suggestedPct! / 100) }]), TODAY, RATES, DEFAULT_STATUTORY);
    expect(fixed.below).toBeNull();
    expect(fixed.marginPct).toBeGreaterThanOrEqual(20);
    // A rate not set is never zero: the check says so instead of a margin.
    const unset = contractCostRow(contract([post]), TODAY, { uniform: 50 }, DEFAULT_STATUTORY);
    expect(unset.monthlyCost).toBeNull();
    expect(unset.reasons[0]).toMatch(/Rate not set/);
    // No posts, no check.
    expect(contractCostRow(contract([]), TODAY, RATES, DEFAULT_STATUTORY).reasons[0]).toMatch(/no posts/);
  });

  it('lists the contract to reprice; the company manager proposes, only the CEO approves, never their own', async () => {
    const { svc, cm, ceo, coo, fd } = await setup();
    const row = (await svc.profitControls(fd)).reprice.find((x) => x.contractId === 'ct-cl-st-sasa-004')!;
    expect(row.below).toBe('cost');
    expect(row.canPropose).toBe(false);
    await expect(
      svc.profitControlAct(coo, 'proposeReprice', { contractId: 'ct-cl-st-sasa-004', pct: 10, reason: 'Below cost after the check' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(cm, 'proposeReprice', {
      contractId: 'ct-cl-st-sasa-004',
      pct: row.suggestedPct,
      reason: 'Below cost after the check',
    });
    await expect(
      svc.profitControlAct(cm, 'proposeReprice', { contractId: 'ct-cl-st-sasa-004', pct: 5, reason: 'Below cost after the check' }),
    ).rejects.toThrow(/already waiting/);
    await expect(
      svc.profitControlAct(cm, 'decideReprice', { contractId: 'ct-cl-st-sasa-004', approve: true, reason: 'Agreed with the client' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    expect((await svc.profitControls(ceo)).reprice.find((x) => x.contractId === 'ct-cl-st-sasa-004')!.canDecide).toBe(true);
    await svc.profitControlAct(ceo, 'decideReprice', {
      contractId: 'ct-cl-st-sasa-004',
      approve: true,
      reason: 'Agreed: send the variation',
    });
    const after = (await svc.profitControls(fd)).reprice.find((x) => x.contractId === 'ct-cl-st-sasa-004')!;
    expect(after.reprice!.decision).toMatchObject({ approve: true, by: ceo.name });
    // The CEO cannot approve a reprice they proposed themselves.
    await svc.profitControlAct(ceo, 'proposeReprice', { contractId: 'ct-cl-st-sasa-005', pct: 30, reason: 'Below cost after the check' });
    await expect(
      svc.profitControlAct(ceo, 'decideReprice', { contractId: 'ct-cl-st-sasa-005', reason: 'Approve my own one' }),
    ).rejects.toBeInstanceOf(AccessDenied);
  });
});

describe('2. renewal pricing', () => {
  it('needs the CEO before the offer goes when the renewal is priced below the suggestion', async () => {
    const { svc, store, cm, ceo } = await setup();
    await store.update('clientAccounts', 'cl-st-sasa-004', {
      stage: 'active',
      contractEndsOn: addDays(TODAY, 50),
      renewal: null,
      renewals: [],
    });
    await svc.decideClientRenewal(cm, 'cl-st-sasa-004', { choice: 'renew', pricePct: 0, reason: 'Good client' });
    const r = (await svc.profitControls(ceo)).renewals.find((x) => x.accountId === 'cl-st-sasa-004')!;
    expect(r.waitingCeo).toBe(true);
    expect(r.suggestedPct).toBeGreaterThan(0);
    await expect(svc.sendClientRenewalOffer(cm, 'cl-st-sasa-004', [doc('offer')])).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(ceo, 'renewalPrice', {
      accountId: 'cl-st-sasa-004',
      approve: true,
      reason: 'Strategic client, keep the price',
    });
    await svc.sendClientRenewalOffer(cm, 'cl-st-sasa-004', [doc('offer')]);
    // Renewing at the suggested rise needs no CEO.
    await store.update('clientAccounts', 'cl-st-sasa-004', { renewal: null });
    const pct = r.suggestedPct!;
    await svc.decideClientRenewal(cm, 'cl-st-sasa-004', { choice: 'renew_new_price', pricePct: pct, reason: 'Cost check rise' });
    expect((await svc.profitControls(ceo)).renewals.find((x) => x.accountId === 'cl-st-sasa-004')!.waitingCeo).toBe(false);
  });
});

describe('3. fix or exit', () => {
  it('needs a plan after 3 closed months under target, and reads the result 3 months on', () => {
    const h = [
      { month: '2026-07', marginPct: 12 },
      { month: '2026-08', marginPct: 6 },
      { month: '2026-09', marginPct: 4 },
      { month: '2026-10', marginPct: 8 },
    ];
    expect(fixExitDue(h, 10)).toEqual({ months: ['2026-08', '2026-09', '2026-10'], marginPcts: [6, 4, 8] });
    expect(fixExitDue(h, 7)).toBeNull();
    // A gap in the closed months is not 3 running.
    expect(
      fixExitDue(
        [h[0], h[1], h[3]].map((x) => ({ ...x, marginPct: 1 })),
        10,
      ),
    ).toBeNull();
    const plan = { marginPcts: [6, 4, 8], targetPct: 10, reviewFrom: '2026-11' } as SitePlan;
    expect(sitePlanResult(plan, h).ready).toBe(false);
    const later = [...h, { month: '2026-11', marginPct: 11 }, { month: '2026-12', marginPct: 12 }, { month: '2027-01', marginPct: 13 }];
    expect(sitePlanResult(plan, later)).toEqual({ ready: true, before: 6, now: 12, fixed: true });
  });

  it('the company manager makes the plan; exit waits for the CEO', async () => {
    const { svc, store, cm, ceo, fd } = await setup();
    for (const [i, m] of ['2026-08', '2026-09', '2026-10'].entries())
      await store.insert('sitePnlCloses', {
        id: `spc-syn-${i}`,
        companyId: 'co-sasa',
        month: m,
        seq: 1,
        state: 'closed',
        reason: 'Synthetic close for the test',
        sign: { by: 'FD', byId: 'u-fd', at: NOW },
        sites: [{ siteId: 'st-sasa-004', marginPct: 3 }],
      } as never);
    const row = (await svc.profitControls(fd)).plans.find((x) => x.siteId === 'st-sasa-004')!;
    expect(row).toMatchObject({ needsPlan: true, targetPct: 10 });
    await expect(
      svc.profitControlAct(cm, 'openPlan', {
        siteId: 'st-sasa-004',
        actions: ['exit'],
        what: 'short',
        owner: 'CM',
        dueOn: addDays(TODAY, 30),
      }),
    ).rejects.toThrow(/at least 20/);
    await svc.profitControlAct(cm, 'openPlan', {
      siteId: 'st-sasa-004',
      actions: ['reprice', 'exit'],
      what: 'Ask the client for 25% or leave at the end of the term',
      owner: 'Company Manager',
      dueOn: addDays(TODAY, 30),
    });
    const open = (await svc.profitControls(ceo)).plans.find((x) => x.siteId === 'st-sasa-004')!;
    expect(open).toMatchObject({ needsPlan: false, waitingCeo: true, canDecide: true });
    await expect(
      svc.profitControlAct(cm, 'decidePlan', { siteId: 'st-sasa-004', approve: true, reason: 'Approve it myself' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(ceo, 'decidePlan', { siteId: 'st-sasa-004', approve: false, reason: 'Try the reprice first, no exit yet' });
    // A returned plan is no plan: the site needs a new one.
    expect((await svc.profitControls(fd)).plans.find((x) => x.siteId === 'st-sasa-004')!.needsPlan).toBe(true);
  });
});

describe('4. extra hours only on the client order', () => {
  it('bills ordered extra hours and flags hours the client did not order', () => {
    const o = (id: string, hours: number, rate: number, at: string) => ({
      id,
      siteId: 's',
      month: '2026-10',
      hours,
      rate,
      signer: 'x',
      docId: 'd',
      note: '',
      by: 'b',
      byId: 'u',
      at,
      invoice: null,
      cancelled: null,
      set: { hours, reason: 'r', by: 'od', byId: 'u-od', at },
    });
    const r = extraHoursRow({ contracted: 300, worked: 380, orders: [o('a', 50, 12, '1'), o('b', 50, 11, '2')] });
    expect(r).toMatchObject({ over: 80, ordered: 100, billable: 80, unordered: 0 });
    expect(r.toBill).toEqual([
      { orderId: 'a', hours: 50, amount: 600, invoiced: null },
      { orderId: 'b', hours: 30, amount: 330, invoiced: null },
    ]);
    expect(extraHoursRow({ contracted: 300, worked: 340, orders: [] })).toMatchObject({ unordered: 40, billable: 0 });
    // An order the OD or OGM has not set counts for nothing; a set below the signed hours counts the set hours.
    expect(extraHoursRow({ contracted: 300, worked: 380, orders: [{ ...o('a', 50, 12, '1'), set: null }] })).toMatchObject({
      ordered: 0,
      unordered: 80,
    });
    expect(
      extraHoursRow({
        contracted: 300,
        worked: 380,
        orders: [{ ...o('a', 50, 12, '1'), set: { hours: 20, reason: 'r', by: 'od', byId: 'u-od', at: '1' } }],
      }),
    ).toMatchObject({ ordered: 20, unordered: 60 });
    expect(rosterOverOrder({ contracted: 300, ordered: 0, rostered: 360 })).toEqual({ allowed: 300, rostered: 360, over: 60 });
    expect(rosterOverOrder({ contracted: 300, ordered: 60, rostered: 360 })).toBeNull();
    expect(rosterOverOrder({ contracted: 0, ordered: 0, rostered: 360 })).toBeNull();
  });

  it('refuses a roster above the contract until the client signs an extra work order; Finance invoices it', async () => {
    const { svc, store, ds, fd } = await setup();
    const om = await svc.user('u-om-klang');
    const c = ds.contracts.find((x) => x.siteIds.includes('st-inas-001'))!;
    await store.update('contracts', c.id, {
      versions: [
        {
          ...c.versions.at(-1)!,
          effectiveFrom: c.startOn,
          posts: [{ postId: null, label: 'Gate', guards: 1, hoursPerDay: 10, armed: false, rate: 10 }],
        },
      ],
    });
    const nov = ds.shifts.filter((s) => s.siteId === 'st-inas-001' && s.date.startsWith('2026-11'));
    const rostered = nov.reduce((n, s) => n + (Date.parse(s.end) - Date.parse(s.start)) / 3_600_000, 0);
    expect(rostered).toBeGreaterThan(300);
    await expect(svc.publishRoster(om, 'st-inas-001', '2026-11-01', '2026-11-30')).rejects.toThrow(/client ordered 300/);
    const acct = ds.clientAccounts.find((a) => a.siteIds.includes('st-inas-001'))!;
    // Fauzan, 28 Nov 2026: the company manager does client confirmation; the OD or OGM sets the extra hours.
    const cm = await svc.user('u-cm-inas');
    const input = {
      accountId: acct.id,
      siteId: 'st-inas-001',
      month: '2026-11',
      hours: rostered - 300,
      rate: 12,
      signer: 'Synthetic facility manager',
      proof: [doc('order')],
    };
    await expect(svc.profitControlAct(om, 'addOrder', input)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.profitControlAct(cm, 'addOrder', { ...input, proof: [] })).rejects.toThrow(/signed order/);
    await svc.profitControlAct(cm, 'addOrder', input);
    // Recorded but not set: no roster room yet.
    await expect(svc.publishRoster(om, 'st-inas-001', '2026-11-01', '2026-11-30')).rejects.toThrow(/client ordered 300/);
    const orderId = (await store.get('clientAccounts', acct.id))!.extraOrders![0].id;
    const gov = (await store.get('sites', 'st-inas-001'))!.sector === 'government';
    const right = await svc.user(gov ? 'u-ogm' : 'u-opsdir');
    const wrong = await svc.user(gov ? 'u-opsdir' : 'u-ogm');
    const set = { accountId: acct.id, orderId, hours: rostered - 300, reason: 'Client asked for event cover' };
    await expect(svc.profitControlAct(wrong, 'setOrderHours', set)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.profitControlAct(cm, 'setOrderHours', set)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.profitControlAct(right, 'setOrderHours', { ...set, hours: rostered - 299 })).rejects.toThrow(/signed for/);
    await svc.profitControlAct(right, 'setOrderHours', set);
    expect((await svc.publishRoster(om, 'st-inas-001', '2026-11-01', '2026-11-30')).published).toBeGreaterThan(0);
    // Finance records the invoice for the ordered hours; Operations cannot.
    await expect(
      svc.profitControlAct(om, 'invoiceOrder', { accountId: acct.id, orderId, invoiceNo: 'INV-SYN-X', amount: 100 }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(fd, 'invoiceOrder', { accountId: acct.id, orderId, invoiceNo: 'INV-SYN-X', amount: 100 });
    expect((await store.get('clientAccounts', acct.id))!.extraOrders![0].invoice).toMatchObject({ no: 'INV-SYN-X', amount: 100 });
  });
});

describe('5. collections for private clients', () => {
  it('ages unpaid invoices, takes the steps, and puts a client 90 days overdue to the CEO', async () => {
    const { svc, store, fd, ceo, cm } = await setup();
    await store.update('sites', 'st-sasa-003', { sector: 'private' });
    const line = (no: string, date: string, amount: number) => ({
      id: `bill-${no}`,
      contractId: 'ct-cl-st-sasa-003',
      contractRef: 'SASA/CT/0003',
      client: 'Synthetic',
      period: date.slice(0, 7),
      expected: null,
      invoice: { no, date, amount, note: '', by: 'FD', byId: 'u-fd', at: NOW },
      none: null,
      history: [],
    });
    const f = (await store.get('finStatus', 'fin-co-sasa'))!;
    await store.update('finStatus', 'fin-co-sasa', {
      billing: [line('INV-SYN-1', '2026-08-01', 5000), line('INV-SYN-2', '2026-07-01', 4000), line('INV-SYN-3', '2026-07-01', 3000)],
      statements: [
        ...(f.statements ?? []),
        {
          id: 'st-syn',
          bankId: 'b',
          from: '2026-08-01',
          to: '2026-08-31',
          lines: [
            {
              id: 'l1',
              date: '2026-08-15',
              description: 'Synthetic',
              ref: 'x',
              amount: 3000,
              match: {
                kind: 'allocated',
                to: 'invoice',
                ref: 'INV-SYN-3',
                payer: 'Client',
                note: '',
                by: 'A',
                byId: 'u-a',
                at: NOW,
                checked: { by: 'B', byId: 'u-b', at: NOW, comment: 'ok' },
              },
            },
          ],
        },
      ] as never,
    });
    const v = await svc.profitControls(fd);
    const mine = v.aged.filter((x) => x.invoiceNo.startsWith('INV-SYN'));
    // The paid one is gone; the others are aged from the due date (invoice date + 30 days).
    expect(mine.map((x) => [x.invoiceNo, x.bucket, x.stepDue, x.stepDone])).toEqual([
      ['INV-SYN-2', '90+', 'ceo', false],
      ['INV-SYN-1', '61-90', 'final', false],
    ]);
    expect(v.collect.find((c) => c.companyId === 'co-sasa')!.daysToCollect).toBe(45);
    await expect(
      svc.profitControlAct(cm, 'collectionStep', {
        accountId: 'cl-st-sasa-003',
        invoiceNo: 'INV-SYN-1',
        step: 'final',
        note: 'Final letter by email',
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(fd, 'collectionStep', {
      accountId: 'cl-st-sasa-003',
      invoiceNo: 'INV-SYN-1',
      step: 'final',
      note: 'Final letter by email',
    });
    await expect(
      svc.profitControlAct(fd, 'decideOverdue', { accountId: 'cl-st-sasa-003', choice: 'stop_service', reason: 'Over 90 days unpaid' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.profitControlAct(ceo, 'decideOverdue', { accountId: 'cl-st-sasa-003', choice: 'continue', reason: 'Paying next week, promised' }),
    ).rejects.toThrow(/until a date/);
    await svc.profitControlAct(ceo, 'decideOverdue', {
      accountId: 'cl-st-sasa-003',
      choice: 'continue',
      until: addDays(TODAY, 14),
      reason: 'Paying next week, promised',
    });
    const after = (await svc.profitControls(fd)).aged.filter((x) => x.invoiceNo.startsWith('INV-SYN'));
    expect(after.map((x) => x.stepDone)).toEqual([true, true]);
    // Government contracts are followed up as claims, not here.
    const fs = (await store.get('finStatus', 'fin-co-sasa'))!;
    const contracts = await store.list('contracts', { companyId: 'co-sasa' });
    expect(agedInvoices(fs, contracts, [], () => false, TODAY)).toEqual([]);
    await store.update('sites', 'st-sasa-003', { sector: 'government' });
    expect((await svc.profitControls(fd)).aged.filter((x) => x.invoiceNo.startsWith('INV-SYN'))).toEqual([]);
  });
});

describe('7. cover at normal rate before overtime', () => {
  it('lists guards who can take a shift at normal rate first, and prices the overtime of the others', async () => {
    const { svc, store, ds } = await setup();
    const shift = ds.shifts.find(
      (s) => s.companyId === 'co-sasa' && s.date === addDays(TODAY, 2) && (Date.parse(s.end) - Date.parse(s.start)) / 3_600_000 >= 8,
    )!;
    ds.users.find((x) => x.id === 'u-sv-sasa')!.siteIds.push(shift.siteId);
    const sv = await svc.user('u-sv-sasa');
    const first = await svc.candidates(sv, shift.id);
    const free = first.candidates.filter((c) => !c.blocked);
    expect(free.length).toBeGreaterThan(1);
    // Fill one free guard's week with 45 hours elsewhere: this shift's normal part goes to overtime.
    const busy = free.find((c) => c.extraOt === 0 && c.person.id !== shift.personId)!;
    const dow = (new Date(`${shift.date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const monday = addDays(shift.date, -dow);
    for (let i = 0; i < 5; i++) {
      const day = addDays(monday, i) === shift.date ? addDays(monday, 6) : addDays(monday, i);
      await store.insert('shifts', {
        ...shift,
        id: `sh-syn-busy-${i}`,
        personId: busy.person.id,
        date: day,
        start: `${day}T00:00:00.000Z`,
        end: `${day}T09:00:00.000Z`,
      });
    }
    const again = await svc.candidates(sv, shift.id, busy.person.staffNo);
    const c = again.candidates.find((x) => x.person.id === busy.person.id)!;
    expect(c.weekHours).toBeGreaterThanOrEqual(45);
    expect(c.extraOt).toBeGreaterThan(0);
    if (busy.person.basicPay) expect(c.extraOtCost).toBeCloseTo(c.extraOt * (busy.person.basicPay / 26 / 8) * 1.5, 1);
    // Unblocked guards at normal rate come before those on overtime.
    const all = (await svc.candidates(sv, shift.id)).candidates.filter((x) => !x.blocked);
    const firstOt = all.findIndex((x) => x.extraOt > 0);
    if (firstOt >= 0) expect(all.slice(firstOt).every((x) => x.extraOt > 0)).toBe(true);
    expect((await svc.candidates(sv, shift.id)).cover.normalRate).toBe(all.filter((x) => x.extraOt === 0).length);
  });
});

describe('9. budget against actual per company', () => {
  it("shows each company's profit against budget; the company manager explains a gap and the FD accepts it", async () => {
    const { svc, store, fd } = await setup();
    const cm = await svc.user('u-cm-sasa');
    const month = '2026-10';
    const twelve = (n: number) => Array.from({ length: 12 }, () => n);
    const actual = (n: number) => Array.from({ length: 12 }, (_, i) => (i === 9 ? n : null));
    const f = (await store.get('finStatus', 'fin-co-sasa'))!;
    const sign = { by: 'Synthetic FD', byId: 'u-fd', at: NOW, comment: 'Synthetic budget' };
    const plan = {
      year: 2026,
      budget: {
        months: { revenue: twelve(1_000_000), guard_cost: twelve(800_000), other_opex: twelve(100_000) },
        assumptions: 'Synthetic',
        status: 'approved' as const,
        prepared: sign,
        approved: sign,
        returned: null,
      },
      actuals: { revenue: actual(1_000_000), guard_cost: actual(850_000), other_opex: actual(100_000) },
      forecasts: [],
      variances: [],
    };
    await store.update('finStatus', f.id, { plans: [...(f.plans ?? []).filter((p) => p.year !== 2026), plan] });
    const row = (await svc.profitControls(cm, month)).budget.find((b) => b.companyId === 'co-sasa')!;
    expect(row).toMatchObject({ budget: 100_000, actual: 50_000, gap: -50_000, gapPct: -50, off: true, canExplain: true, explained: null });
    await expect(svc.profitControlAct(cm, 'explainGap', { companyId: 'co-sasa', month, reason: 'Too short' })).rejects.toThrow(
      /20 characters/,
    );
    await svc.profitControlAct(cm, 'explainGap', {
      companyId: 'co-sasa',
      month,
      reason: 'Overtime at two sites while relief guards were on leave',
    });
    await expect(
      svc.profitControlAct(cm, 'acceptGap', { companyId: 'co-sasa', month, reason: 'Accept my own reason' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.profitControlAct(fd, 'acceptGap', { companyId: 'co-sasa', month, reason: 'Checked against the roster' });
    const after = (await svc.profitControls(fd, month)).budget.find((b) => b.companyId === 'co-sasa')!;
    expect(after.explained?.text).toMatch(/relief guards/);
    expect(after.accepted?.by).toBe(fd.name);
  });
});
