import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  PrimaService,
  generateDataset,
  myt,
  sitePnlOmRollup,
  sitePnlStatement,
  type Contract,
  type SitePnlEntry,
  type SitePnlSource,
} from '../src';

// Site profit and loss and the Operations Manager roll-up (Fauzan, 27 Nov 2026: "A proper pnl for site. To calculate
// om elaunce"). Synthetic data only.
const TODAY = '2026-11-12';
const NOW = myt(TODAY, '10:00');
const M = '2026-10';

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const om = await svc.user('u-om-klang');
  const branches = new Map(ds.branches.map((b) => [b.id, b.state]));
  const site = ds.sites.find(
    (s) => s.sector === 'government' && ['Selangor', 'Kuala Lumpur'].includes(s.state ?? branches.get(s.branchId) ?? ''),
  )!;
  for (const c of ds.contracts.filter((c) => c.siteIds.includes(site.id)))
    await store.update('contracts', c.id, { siteIds: c.siteIds.filter((x) => x !== site.id) });
  for (const a of ds.clientAccounts.filter((a) => a.siteIds.includes(site.id)))
    await store.update('clientAccounts', a.id, { siteIds: a.siteIds.filter((x) => x !== site.id) });
  const base = ds.contracts[0];
  const contract: Contract = {
    ...base,
    id: 'ct-syn-pnl',
    companyId: site.companyId,
    clientAccountId: null,
    clientName: 'Synthetic ministry',
    siteIds: [site.id],
    ref: 'SYN-PNL',
    state: 'active',
    startOn: '2026-01-01',
    endOn: '2027-12-31',
    versions: [{ ...base.versions[0], version: 1, effectiveFrom: '2026-01-01', billingMethod: 'FIXED', fixedFee: 100_000, posts: [] }],
  };
  await store.insert('contracts', contract);
  for (const a of ds.attendance.filter((a) => a.siteId === site.id)) await store.update('attendance', a.id, { siteId: 'elsewhere' });
  const guard = ds.people.find((p) => p.companyId === site.companyId && p.role === 'guard' && p.status === 'active')!;
  await store.update('people', guard.id, { basicPay: 2080 });
  for (const a of ds.attendance.filter((a) => a.personId === guard.id)) await store.update('attendance', a.id, { personId: 'p-elsewhere' });
  for (const x of ds.shifts.filter((x) => x.personId === guard.id)) await store.update('shifts', x.id, { personId: null });
  for (let d = 1; d <= 27; d++) {
    const day = `${M}-${String(d).padStart(2, '0')}`;
    await store.insert('attendance', {
      id: `att-pnl-${d}`,
      companyId: site.companyId,
      siteId: site.id,
      shiftId: null,
      personId: guard.id,
      deviceId: 'synthetic',
      clockIn: myt(day, '07:00'),
      clockOut: myt(day, '19:00'),
      lat: null,
      lng: null,
      distanceM: null,
      photo: true,
      flags: [],
      locked: true,
    });
  }
  await store.update('finStatus', `fin-${site.companyId}`, {
    managementFees: { goodwill: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-1', by: 'Synthetic', at: NOW } },
  });
  for (const h of ds.hostelStays.filter((x) => x.personId === guard.id)) await store.update('hostelStays', h.id, { personId: 'elsewhere' });
  // An invoice for the month, so the site can be complete.
  await store.insert('clientAccounts', {
    ...ds.clientAccounts[0],
    id: 'ca-syn-pnl',
    companyId: site.companyId,
    name: 'Synthetic ministry',
    siteIds: [site.id],
    invoices: [{ period: M, amount: 100_000, at: myt('2026-11-01', '09:00'), by: 'Synthetic', hand: null, email: null, portal: null }],
  });
  const fd = await svc.user('u-fd');
  const ceo = await svc.user('u-fauzan');
  await svc.setSiteCostRates(fd, { rates: { uniform: 0, equipment: 0, transport_foreign: 0 }, reason: 'Synthetic rates for the test' });
  await svc.setSiteOverheadRates(fd, {
    rates: { hqAdminPct: 0, badDebtPct: 0, financingPct: 0 },
    reason: 'Synthetic overhead rates for the test',
  });
  return { ds, store, svc, om, fd, ceo, site, guard };
}

/** Another OM with the same company access as the Klang OM (grants from the same dates unless given). */
async function addOm(
  store: MemoryStore,
  ds: ReturnType<typeof generateDataset>,
  user: Awaited<ReturnType<PrimaService['user']>>,
  id: string,
  name: string,
  over: Record<string, unknown> = {},
  validFrom?: string,
  validTo?: string,
) {
  await store.insert('users', { ...user, id, name, ...over });
  for (const g of ds.grants.filter((g) => g.userId === 'u-om-klang'))
    await store.insert('grants', {
      ...g,
      id: `${g.id}-${id}`,
      userId: id,
      validFrom: validFrom ?? g.validFrom,
      validTo: validTo ?? g.validTo,
    });
}

import { teamPool, teamCommissionPolicy, teamKpiProposal } from '../src/team-commission';

// Review fixes and automatic amounts (Fauzan, 28 Nov 2026: "Make sure the system automatically calculate all the
// amount"; chose "Fix 1-5, rounding, automate"). Synthetic data only.
async function privateSite() {
  const x = await setup();
  await x.store.update('sites', x.site.id, { sector: 'private' });
  if (x.site.branchId) await x.store.update('branches', x.site.branchId, { agreements: [] });
  await x.store.update('finStatus', `fin-${x.site.companyId}`, {
    managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
  });
  return x;
}
const teamOf = async (svc: PrimaService, who: Awaited<ReturnType<PrimaService['user']>>, siteId: string) =>
  (await svc.sitePnl(who, M)).team.find((x) => x.siteId === siteId)!;
const siteOf = async (svc: PrimaService, who: Awaited<ReturnType<PrimaService['user']>>, siteId: string) =>
  (await svc.sitePnl(who, M)).sites.find((x) => x.siteId === siteId)!;

describe('site P&L review fixes (28 Nov 2026)', () => {
  it('gives a net margin of exactly 14% the 6% tier (whole-cent comparisons)', () => {
    const p = teamCommissionPolicy();
    expect(teamPool({ revenue: 100_000, grossProfit: 30_000, netProfit: 14_000, complete: true }, p).candidateRate).toBe(0.06);
    expect(teamPool({ revenue: 50_000, grossProfit: 15_000, netProfit: 7_000, complete: true }, p).candidateRate).toBe(0.06);
    // Still strict at the gates: exactly 10% net or 20% gross pays nothing.
    expect(teamPool({ revenue: 100_000, grossProfit: 30_000, netProfit: 10_000, complete: true }, p).pool).toBe(0);
    expect(teamPool({ revenue: 100_000, grossProfit: 20_000, netProfit: 15_000, complete: true }, p).pool).toBe(0);
    // The paper's example still comes out exactly.
    expect(teamPool({ revenue: 100_000, grossProfit: 25_000, netProfit: 15_000, complete: true }, p)).toMatchObject({
      rate: 0.06,
      pool: 900,
      employerCost: 135,
      retained: 13_965,
    });
  });

  it('keeps October with the OM who covered it when another takes over on 1 November, before Finance closes October', async () => {
    const { svc, store, fd, site, ds } = await privateSite();
    const klang = await svc.user('u-om-klang');
    await store.insert('users', { ...klang, id: 'u-om-syn-b', name: 'Synthetic OM B', siteIds: [site.id] });
    for (const g of ds.grants.filter((g) => g.userId === 'u-om-klang')) {
      await store.insert('grants', { ...g, id: `${g.id}-b`, userId: 'u-om-syn-b', validFrom: '2026-11-01' });
      await store.update('grants', g.id, { validTo: '2026-10-31' });
    }
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const om = (await teamOf(svc, fd, site.id)).allocation.allocations.find((a) => a.role === 'om')!;
    expect(om.people.map((p) => p.personId)).toEqual(['u-om-klang']);
  });

  it('shares the OM pool by the days each OM covered the site in the month', async () => {
    const { svc, store, fd, site, ds } = await privateSite();
    const klang = await svc.user('u-om-klang');
    await store.insert('users', { ...klang, id: 'u-om-syn-b', name: 'Synthetic OM B', siteIds: [site.id] });
    for (const g of ds.grants.filter((g) => g.userId === 'u-om-klang')) {
      await store.insert('grants', { ...g, id: `${g.id}-b`, userId: 'u-om-syn-b', validFrom: '2026-10-16' });
      await store.update('grants', g.id, { validTo: '2026-10-15' });
    }
    const t = await teamOf(svc, fd, site.id);
    const om = t.allocation.allocations.find((a) => a.role === 'om')!;
    const w = Object.fromEntries(om.people.map((p) => [p.personId, p.weight]));
    // Klang's access began 13 October (3 days to the 15th); B covered the 16th to the 31st (16 days).
    expect(w).toEqual({ 'u-om-klang': 3, 'u-om-syn-b': 16 });
    expect(t.notes.join(' ')).toMatch(/shared by the days each covered it/);
  });

  it('keeps the share of an OM who left before the month was closed', async () => {
    const { svc, store, fd, site } = await privateSite();
    await store.update('users', 'u-om-klang', { accessClosedFrom: '2026-11-01' });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const om = (await teamOf(svc, fd, site.id)).allocation.allocations.find((a) => a.role === 'om')!;
    expect(om.people.map((p) => p.personId)).toEqual(['u-om-klang']);
    expect(om.vacant).toBe(false);
  });

  it('works OM pay from Prima payroll, and leaves the site incomplete when the pay or an FD rate is unknown', async () => {
    const { svc, store, fd, site } = await privateSite();
    let s = await siteOf(svc, fd, site.id);
    expect(s.overhead.lines.find((l) => l.label === 'OM pay (allocated)')!.amount).toBeGreaterThan(0);
    expect(s.complete).toBe(true);
    // The OM not in Prima payroll (paid the old way): OM pay Unknown, the site incomplete, no award.
    await store.update('users', 'u-om-klang', { personId: null });
    s = await siteOf(svc, fd, site.id);
    expect(s.overhead.lines.find((l) => l.label === 'OM pay (allocated)')!.amount).toBeNull();
    expect(s.complete).toBe(false);
    expect(s.missing.join(' ')).toMatch(/OM pay not known/);
    expect((await teamOf(svc, fd, site.id)).pool.pool).toBe(0);
    // Finance enters it with the SQL Account reference: known again.
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'patrol',
      amount: 1200,
      ref: 'JV-OM-10',
      reason: 'OM pay paid outside Prima for October',
    });
    s = await siteOf(svc, fd, site.id);
    expect(s.overhead.lines.find((l) => l.label === 'OM pay (allocated)')!.amount).toBe(1200);
    expect(s.complete).toBe(true);
  });

  it('applies the FD overhead rates of the quarter and locks them once the quarter starts', async () => {
    const { svc, fd, site } = await privateSite();
    // Q4 2026 was set in the setup; a change now runs from Q1 2027, never back into the running quarter.
    await expect(
      svc.setSiteOverheadRates(fd, { rates: { hqAdminPct: 3 }, from: '2026-10', reason: 'Trying to change this quarter' }),
    ).rejects.toThrow(/locked/);
    const next = await svc.setSiteOverheadRates(fd, {
      rates: { hqAdminPct: 3, badDebtPct: 1, financingPct: 0.5 },
      reason: 'Group HQ budget 2027 shared by income',
    });
    expect(next.from).toBe('2027-01');
    const om = await svc.user('u-om-klang');
    await expect(svc.setSiteOverheadRates(om, { rates: { hqAdminPct: 0 }, reason: 'OM tries to lower HQ cost' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    const s = await siteOf(svc, fd, site.id);
    expect(s.overhead.lines.find((l) => l.label === 'HQ administration (allocated)')).toMatchObject({ amount: 0 });
  });

  it('is incomplete when the FD has set no overhead rates', async () => {
    const { svc, store, fd, site } = await privateSite();
    await store.update('finStatus', 'fin-pwvsb', { siteOverheadRates: { history: [] } });
    const s = await siteOf(svc, fd, site.id);
    expect(s.missing).toContain('HQ administration rate not set by the FD');
    expect(s.complete).toBe(false);
  });

  it('takes 8% SST out of a registered company invoice of any amount', async () => {
    const { svc, store, fd, site } = await privateSite();
    await store.update('finStatus', `fin-${site.companyId}`, {
      sst: { registered: true, sstNo: 'SYN-SST', cycleStartMonth: 1, last12Months: null, returns: [] },
    });
    const acct = await store.get('clientAccounts', 'ca-syn-pnl');
    await store.update('clientAccounts', 'ca-syn-pnl', { invoices: acct!.invoices!.map((i) => ({ ...i, amount: 108_000 })) });
    const s = await siteOf(svc, fd, site.id);
    expect(s.income.lines.find((l) => l.label === 'SST inside the invoice (8%)')!.amount).toBe(-8000);
    expect(s.income.total).toBe(100_000);
    await store.update('clientAccounts', 'ca-syn-pnl', { invoices: acct!.invoices!.map((i) => ({ ...i, amount: 54_000 })) });
    const t = await siteOf(svc, fd, site.id);
    expect(t.income.lines.find((l) => l.label === 'SST inside the invoice (8%)')!.amount).toBe(-4000);
    expect(t.income.total).toBe(50_000);
  });

  it('takes no SST out when the company is not SST-registered', async () => {
    const { svc, store, fd, site } = await privateSite();
    await store.update('finStatus', `fin-${site.companyId}`, {
      sst: { registered: false, sstNo: null, cycleStartMonth: 1, last12Months: null, returns: [] },
    });
    const acct = await store.get('clientAccounts', 'ca-syn-pnl');
    await store.update('clientAccounts', 'ca-syn-pnl', { invoices: acct!.invoices!.map((i) => ({ ...i, amount: 108_000 })) });
    const s = await siteOf(svc, fd, site.id);
    expect(s.income.lines.find((l) => l.label === 'SST inside the invoice (8%)')).toBeUndefined();
    expect(s.income.total).toBe(108_000);
  });

  it('counts supervisor and patrol officer pay as site overhead, not guard pay', async () => {
    const { svc, store, fd, site, ds } = await privateSite();
    const sup = ds.people.find((p) => p.companyId === site.companyId && p.role === 'supervisor')!;
    await store.update('people', sup.id, { basicPay: 2600 });
    for (const a of ds.attendance.filter((a) => a.personId === sup.id)) await store.update('attendance', a.id, { personId: 'p-elsewhere' });
    await store.insert('attendance', {
      id: 'att-pnl-sup8',
      companyId: site.companyId,
      siteId: site.id,
      shiftId: null,
      personId: sup.id,
      deviceId: 'synthetic',
      clockIn: myt(`${M}-06`, '08:00'),
      clockOut: myt(`${M}-06`, '16:00'),
      lat: null,
      lng: null,
      distanceM: null,
      photo: true,
      flags: [],
      locked: true,
    });
    const s = await siteOf(svc, fd, site.id);
    const line = s.overhead.lines.find((l) => l.label === 'Supervisor and patrol officer pay (at this site)')!;
    expect(line.amount).toBeCloseTo(100, 2); // 8 hours at RM2,600 / 26 / 8
    expect(s.directCosts.lines.find((l) => l.label === 'Guard pay')!.amount).toBe(3780);
  });

  it('works "invoice fully paid" from Finance money in, and a hand tick cannot override a part payment', async () => {
    const { svc, store, fd, site } = await privateSite();
    const f = (await store.get('finStatus', `fin-${site.companyId}`))!;
    const sign = { by: 'Synthetic', byId: 'u-syn', at: NOW, comment: 'Synthetic check' };
    const billing = [
      ...(f.billing ?? []),
      {
        id: `bill-ct-syn-pnl-${M}`,
        contractId: 'ct-syn-pnl',
        contractRef: 'SYN-PNL',
        client: 'Synthetic ministry',
        period: M,
        expected: 100_000,
        invoice: { no: 'IV-10001', date: '2026-11-01', amount: 100_000, note: '', by: 'Synthetic', byId: 'u-syn', at: NOW },
        none: null,
        history: [],
      },
    ];
    const line = (id: string, amount: number) => ({
      id,
      date: '2026-11-02',
      description: 'Synthetic ministry',
      ref: 'IBG',
      amount,
      match: {
        kind: 'allocated' as const,
        to: 'invoice' as const,
        ref: 'IV-10001',
        payer: 'Synthetic ministry',
        note: '',
        by: 'Synthetic',
        byId: 'u-syn',
        at: NOW,
        checked: sign,
      },
    });
    await store.update('finStatus', f.id, {
      billing,
      statements: [
        ...(f.statements ?? []),
        { id: 'st-syn-1', bankId: 'b1', from: '2026-11-01', to: '2026-11-02', lines: [line('l1', 60_000)] } as never,
      ],
    });
    let t = await teamOf(svc, fd, site.id);
    expect(t.collection).toMatchObject({ paid: false, auto: { state: 'part', invoiced: 100_000, received: 60_000 } });
    await svc.recordSiteTeamMark(fd, {
      siteId: site.id,
      kind: 'collection',
      month: M,
      reason: 'Finance says it is paid',
      paid: true,
      receiptRef: 'OR-1',
    });
    t = await teamOf(svc, fd, site.id);
    expect(t.held.join(' ')).toMatch(/part paid/);
    const g = (await store.get('finStatus', f.id))!;
    await store.update('finStatus', f.id, {
      statements: g.statements!.map((x) => (x.id === 'st-syn-1' ? { ...x, lines: [...x.lines, line('l2', 40_000)] } : x)),
    });
    t = await teamOf(svc, fd, site.id);
    expect(t.collection).toMatchObject({ paid: true, receiptRef: 'IV-10001' });
  });

  it('proposes the site KPI from Prima records; the COO enters patrols and confirms', async () => {
    const { svc, fd, site } = await privateSite();
    const coo = await svc.user('u-coo');
    const t = await teamOf(svc, fd, site.id);
    expect(t.kpiProposal!.missing).toContain('patrol');
    // No client slip for the month: client service scores 0 (review G5).
    expect(t.kpiProposal!.parts.client).toBe(0);
    expect(t.held.join(' ')).toMatch(/acknowledgement slip/);
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'October review: patrols missing',
        parts: {},
      }),
    ).rejects.toThrow(/Patrol/);
    const k = await svc.recordSiteTeamMark(coo, {
      siteId: site.id,
      kind: 'kpi',
      month: M,
      patrolRef: 'JA-PTL-1',
      reason: 'October review: patrols from JA 95%',
      parts: { patrol: 95, coverage: 100, cost: 100 },
    });
    expect(k.kpi!.parts.patrol).toBe(0.95);
    expect(k.kpi!.proposed).toBeTruthy();
    const unit = teamKpiProposal({
      clockedHours: 90,
      contractedHours: 100,
      complaints: [{ resolved: true }, { resolved: false }],
      contractEndsOn: '2026-12-31',
      renewalOpen: false,
      monthEnd: '2026-10-31',
      overdueDays: 60,
      clientAck: { outcome: 'satisfied' },
    });
    expect(unit.parts).toMatchObject({ coverage: 0.9, client: 0.5, retention: 0, collection: 0.5, cost: 1 });
    // Cost control is hours clocked over the contract: 6% over is halfway between full (2%) and none (10%).
    expect(
      teamKpiProposal({
        clockedHours: 106,
        contractedHours: 100,
        complaints: [],
        contractEndsOn: null,
        renewalOpen: false,
        monthEnd: '2026-10-31',
        overdueDays: 0,
        clientAck: { outcome: 'complaints' },
      }).parts,
    ).toMatchObject({ cost: 0.5, client: 0 });
    // Without the JA patrol report reference the score is refused.
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        reason: 'October review: no patrol ref',
        parts: { patrol: 95, coverage: 100, cost: 100 },
      }),
    ).rejects.toThrow(/patrol report reference/);
  });

  it('suggests the originator from the won sales lead and starts the credit at the first contract', async () => {
    const { svc, store, fd, site, ds } = await privateSite();
    const klang = await svc.user('u-om-klang');
    const lead = {
      ...ds.salesLeads[0],
      id: 'lead-syn-pnl',
      companyId: site.companyId,
      ref: 'L-SYN-9',
      owner: klang.name,
      stage: 'won' as const,
    };
    await store.insert('salesLeads', lead);
    await store.update('clientAccounts', 'ca-syn-pnl', { origin: { kind: 'lead', id: lead.id, ref: lead.ref } });
    const t = await teamOf(svc, fd, site.id);
    expect(t.creditSuggestion).toMatchObject({ startMonth: '2026-01', originators: [{ id: 'u-om-klang' }] });
    const om = await teamOf(svc, klang, site.id);
    expect(om.creditSuggestion).toBeNull();
  });
});

describe('every site cost captured (28 Nov 2026: "capture all cost of site ... claim, salary, om itself")', () => {
  const claim = (over: Record<string, unknown>) => ({
    id: `sc-syn-${Math.random().toString(36).slice(2, 8)}`,
    companyId: 'x',
    personId: 'x',
    personName: 'Synthetic',
    userId: 'x',
    kind: 'TRAVEL',
    date: `${M}-15`,
    amount: 0,
    allowed: 0,
    receiptIds: [],
    note: 'Synthetic claim',
    travel: null,
    status: 'approved',
    cosApproval: null,
    hrDecision: null,
    ...over,
  });

  it('adds approved staff claims and paid training of people who worked at the site, and the OM claims', async () => {
    const { svc, store, fd, site, guard } = await privateSite();
    await store.insert(
      'staffClaims',
      claim({ companyId: site.companyId, personId: guard.id, userId: 'none', kind: 'MEDICAL', amount: 300, allowed: 250 }) as never,
    );
    await store.insert(
      'staffClaims',
      claim({ companyId: site.companyId, personId: guard.id, userId: 'none', amount: 99, allowed: 99, status: 'submitted' }) as never,
    );
    await store.insert('staffTraining', {
      id: 'st-syn-1',
      companyId: site.companyId,
      personId: guard.id,
      name: guard.name,
      course: 'CSG',
      provider: 'Synthetic',
      from: `${M}-10`,
      to: `${M}-11`,
      hours: 16,
      cost: 400,
      hrdRef: null,
      certificateRef: null,
      by: 'x',
      byId: 'x',
      at: NOW,
    } as never);
    const omUser = await svc.user('u-om-klang');
    await store.insert(
      'staffClaims',
      claim({ companyId: 'pwvsb', personId: omUser.personId ?? 'p-om', userId: 'u-om-klang', allowed: 180 }) as never,
    );
    const s = await siteOf(svc, fd, site.id);
    const direct = (l: string) => s.directCosts.lines.find((x) => x.label.startsWith(l))?.amount;
    expect(direct('Staff claims of people who worked here')).toBe(250);
    expect(direct('Training paid by the company')).toBe(400);
    const omClaims = s.overhead.lines.find((l) => l.label.startsWith('OM claims'))!.amount!;
    expect(omClaims).toBeGreaterThan(0);
    expect(omClaims).toBeLessThanOrEqual(180);
  });

  it('charges uniforms the company store issued at unit cost instead of the FD flat rate', async () => {
    const { svc, store, fd, site, guard } = await privateSite();
    const before = await siteOf(svc, fd, site.id);
    expect(before.directCosts.lines.some((l) => l.label === 'Uniform')).toBe(true);
    await store.insert('stockItems', {
      id: 'si-syn-uni',
      companyId: site.companyId,
      sku: 'SYN-UNI',
      name: 'Synthetic shirt',
      kind: 'UNIFORM',
      size: 'M',
      onHand: 10,
      reorderAt: 2,
      unitCost: 45,
    } as never);
    await store.insert('stockIssues', {
      id: 'is-syn-uni',
      companyId: site.companyId,
      itemId: 'si-syn-uni',
      personId: guard.id,
      personName: guard.name,
      qty: 2,
      issuedAt: myt(`${M}-03`, '09:00'),
      issuedBy: 'Synthetic',
      acknowledged: true,
    } as never);
    const s = await siteOf(svc, fd, site.id);
    expect(s.directCosts.lines.some((l) => l.label === 'Uniform')).toBe(false);
    expect(s.directCosts.lines.find((l) => l.label === 'Uniform issued (store cost)')!.amount).toBe(90);
  });

  it('takes foreign worker costs, the levy and insurance premiums from the records where they are entered once', async () => {
    const { svc, store, fd, site, guard } = await privateSite();
    const line = (s: Awaited<ReturnType<typeof siteOf>>, l: string) => s.directCosts.lines.find((x) => x.label.startsWith(l));
    const statutory = (s: Awaited<ReturnType<typeof siteOf>>) =>
      s.directCosts.lines.find((x) => x.label.startsWith('Employer EPF'))!.amount!;
    await store.update('people', guard.id, { nationality: 'NP' });
    const before = await siteOf(svc, fd, site.id);
    expect(line(before, 'Foreign worker cost')).toBeUndefined();
    // FWM's monthly charge to the host company for this worker (approved), and the levy on the permit renewal.
    await store.insert('fwCostCharges', {
      id: 'fwc-syn',
      direction: 'host_pays_fwm',
      companyId: site.companyId,
      branchId: null,
      month: M,
      rate: 300,
      lines: [
        {
          personId: guard.id,
          staffNo: 'S1',
          name: guard.name,
          ownerCompanyId: site.companyId,
          hostCompanyId: site.companyId,
          hostBranchId: null,
          placementIds: [],
          share: 1,
          amount: 300,
        },
      ],
      total: 300,
      status: 'approved',
      draftedBy: 'x',
      draftedById: 'x',
      draftedAt: NOW,
      decidedBy: 'x',
      decidedById: 'x',
      decidedAt: NOW,
      decisionNote: null,
      invoiceRef: null,
      invoicedOn: null,
      billedBy: null,
      billedAt: null,
      paidRef: null,
      paidOn: null,
      paidDocIds: [],
      paidBy: null,
    } as never);
    await store.insert('fwCostCharges', {
      id: 'fwc-syn-draft',
      direction: 'host_pays_fwm',
      companyId: site.companyId,
      branchId: null,
      month: M,
      rate: 300,
      lines: [
        {
          personId: guard.id,
          staffNo: 'S1',
          name: guard.name,
          ownerCompanyId: site.companyId,
          hostCompanyId: site.companyId,
          hostBranchId: null,
          placementIds: [],
          share: 1,
          amount: 999,
        },
      ],
      total: 999,
      status: 'draft',
      draftedBy: 'x',
      draftedById: 'x',
      draftedAt: NOW,
      decidedBy: null,
      decidedById: null,
      decidedAt: null,
      decisionNote: null,
      invoiceRef: null,
      invoicedOn: null,
      billedBy: null,
      billedAt: null,
      paidRef: null,
      paidOn: null,
      paidDocIds: [],
      paidBy: null,
    } as never);
    await store.insert('fwRenewals', {
      id: 'fwr-syn',
      companyId: site.companyId,
      personId: guard.id,
      paper: 'PLKS_PERMIT',
      expiresOn: '2026-08-01',
      submittedOn: '2026-07-20',
      channel: 'FWCMS',
      receiptDocIds: [],
      note: '',
      by: 'x',
      at: NOW,
      levy: { amount: 2400, paidOn: '2026-07-20', ref: 'LV-1', docIds: [], by: 'x', at: NOW },
    } as never);
    // Only these two policies: a foreign worker hospitalisation policy and an office fire policy (not a site cost).
    for (const p of await store.list('insurancePolicies', { companyId: [site.companyId] }))
      await store.update('insurancePolicies', p.id, { status: 'cancelled' } as never);
    await store.insert('insurancePolicies', {
      id: 'ip-syn-fw',
      companyId: site.companyId,
      kind: 'FW_HOSPITALISATION',
      insurer: 'Synthetic',
      broker: null,
      policyNo: 'P1',
      sumInsured: 20000,
      premium: 1200,
      startsOn: '2026-01-01',
      expiresOn: '2026-12-31',
      premiumDueOn: '2026-01-01',
      premiumPaidOn: null,
      renewal: 'not_started',
    } as never);
    await store.insert('insurancePolicies', {
      id: 'ip-syn-fire',
      companyId: site.companyId,
      kind: 'FIRE_OFFICE',
      insurer: 'Synthetic',
      broker: null,
      policyNo: 'P2',
      sumInsured: 20000,
      premium: 99999,
      startsOn: '2026-01-01',
      expiresOn: '2026-12-31',
      premiumDueOn: '2026-01-01',
      premiumPaidOn: null,
      renewal: 'not_started',
    } as never);
    const s = await siteOf(svc, fd, site.id);
    expect(line(s, 'Foreign worker cost charged by FWM')!.amount).toBe(300);
    // RM100 a month shared by the company's foreign guards' hours; the fire policy is not in it.
    const ins = line(s, 'Insurance premiums')!.amount!;
    expect(ins).toBeGreaterThan(0);
    expect(ins).toBeLessThanOrEqual(100);
    // The recorded levy (RM2,400 a year) replaces the rule's RM1,850: RM45.83 more a month.
    expect(statutory(s) - statutory(before)).toBeCloseTo((2400 - 1850) / 12, 1);
  });
});
