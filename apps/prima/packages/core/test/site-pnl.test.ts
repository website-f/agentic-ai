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

/**
 * Make a site pass every award gate (review, 28 Nov 2026): a post the contract pays for (10 hours a day), a roster shift
 * for each clock-in, JA's actual pay for the guard, the client's monthly slip, the guard's CSG and insurance in force.
 */
async function passGates(
  store: MemoryStore,
  ds: ReturnType<typeof generateDataset>,
  site: { id: string; companyId: string },
  guard: { id: string; staffNo: string },
) {
  await store.insert('posts', { ...ds.posts[0], id: 'post-syn-pnl', companyId: site.companyId, siteId: site.id, name: 'Main gate' });
  const c = (await store.get('contracts', 'ct-syn-pnl'))!;
  await store.update('contracts', c.id, {
    versions: c.versions.map((v) => ({
      ...v,
      posts: [{ postId: 'post-syn-pnl', label: 'Main gate', guards: 1, hoursPerDay: 10, armed: false, rate: 0 }],
    })),
  });
  for (let d = 1; d <= 27; d++) {
    const day = `${M}-${String(d).padStart(2, '0')}`;
    await store.insert('shifts', {
      id: `sh-pnl-${d}`,
      companyId: site.companyId,
      siteId: site.id,
      postId: 'post-syn-pnl',
      personId: guard.id,
      date: day,
      start: myt(day, '07:00'),
      end: myt(day, '19:00'),
      status: 'published',
    });
    await store.update('attendance', `att-pnl-${d}`, { shiftId: `sh-pnl-${d}` });
  }
  await store.insert('jaRecords', {
    id: `ja:paySummary:${site.companyId}:syn`,
    companyId: site.companyId,
    dataset: 'paySummary',
    externalId: 'syn',
    sourceUpdatedAt: NOW,
    receivedAt: NOW,
    paySummary: {
      staffNo: guard.staffNo,
      period: M,
      basic: 2080,
      otHours: 108,
      otPay: 1620,
      allowances: 0,
      deductions: [],
      gross: 3700,
      net: 3300,
      paidOn: null,
    },
  } as never);
  const acct = (await store.get('clientAccounts', 'ca-syn-pnl'))!;
  await store.update('clientAccounts', acct.id, {
    workAcks: [
      {
        period: M,
        at: NOW,
        by: 'Synthetic',
        docId: 'doc-syn',
        signer: 'Synthetic client, Admin',
        signedOn: '2026-11-05',
        outcome: 'satisfied',
        comment: 'No comment written',
        action: '',
      },
    ],
  });
  await store.insert('credentials', {
    id: 'cr-syn-csg',
    companyId: site.companyId,
    personId: guard.id,
    type: 'CSG_TRAINING',
    number: 'CSG-SYN',
    issuedOn: '2026-01-10',
    expiresOn: null,
  } as never);
  await store.insert('insurancePolicies', {
    id: 'ip-syn-gpa',
    companyId: site.companyId,
    kind: 'GROUP_PERSONAL_ACCIDENT',
    insurer: 'Synthetic',
    broker: null,
    policyNo: 'GPA-1',
    sumInsured: 10000,
    premium: 1200,
    startsOn: '2026-01-01',
    expiresOn: '2026-12-31',
    premiumDueOn: '2026-01-01',
    premiumPaidOn: null,
    renewal: 'not_started',
  } as never);
  await store.insert('insurancePolicies', {
    id: 'ip-syn-fw',
    companyId: site.companyId,
    kind: 'FW_HOSPITALISATION',
    insurer: 'Synthetic',
    broker: null,
    policyNo: 'FW-1',
    sumInsured: 10000,
    premium: 600,
    startsOn: '2026-01-01',
    expiresOn: '2026-12-31',
    premiumDueOn: '2026-01-01',
    premiumPaidOn: null,
    renewal: 'not_started',
  } as never);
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

describe('site profit and loss', () => {
  it('builds a proper statement from the monitor row and lists the OM with their totals', async () => {
    const { svc, om, site } = await setup();
    const v = await svc.sitePnl(om, M);
    const s = v.sites.find((x) => x.siteId === site.id)!;
    expect(s.income.total).toBe(100_000);
    expect(s.directCosts.lines.find((l) => l.label === 'Guard pay')?.amount).toBe(3780);
    expect(s.directCosts.lines.find((l) => l.label === 'Guard pay')?.note).toBe('estimated from basic pay and hours');
    expect(s.overhead.lines[0]).toMatchObject({ label: 'Operations company management fee', amount: 10_000 });
    expect(s.grossProfit).toBeCloseTo(100_000 - s.directCosts.total, 2);
    expect(s.netProfit).toBeCloseTo(s.grossProfit! - (s.overhead.total ?? 0), 2);
    const monitor = (await svc.govOpsMonitor(om, M)).sites.find((x) => x.siteId === site.id)!;
    // The monitor's margin before OM pay: the P&L takes the OM's October staff payroll, shared over their sites.
    const omPay = s.overhead.lines.find((l) => l.label === 'OM pay (allocated)')!;
    expect(omPay.amount).toBeGreaterThan(0);
    expect(omPay.note).toMatch(/2026-10 staff payroll/);
    expect(s.netProfit).toBeCloseTo(monitor.margin! - omPay.amount!, 2);
    expect(s.complete).toBe(true);
    // The OM sees only their own row, and the month is not final until Finance closes it.
    expect(v.oms.map((o) => o.userId)).toEqual(['u-om-klang']);
    expect(v.oms[0].sites).toBeGreaterThan(0);
    expect(v.oms[0].ready).toBe(false);
    // This seed government site is on a branch-partner agreement, so it is out of the team award (government sites are in from 28 Nov 2026).
    expect(v.team.find((t) => t.siteId === site.id)?.status).toBe('out_of_scope');
    expect(v.canClose).toBe(false);
    expect(v.companies.every((c) => !c.canEnter)).toBe(true);
  });

  it('counts guard pay at what the JA Group app actually paid', async () => {
    const { svc, om, site, guard, ds } = await setup();
    const ja = await svc.user('u-ja-sync');
    const code = ds.companies.find((c) => c.id === guard.companyId)!.code;
    await svc.jaIngest(ja, 'paySummary', [
      {
        externalId: `ps-${guard.staffNo}-${M}`,
        company: code,
        updatedAt: '2026-11-01T02:00:00Z',
        staffNo: guard.staffNo,
        period: M,
        basic: 2080,
        otHours: 108,
        otPay: 1620,
        allowances: 150,
        deductions: [],
        gross: 3850,
        net: 3443,
        paidOn: '2026-11-07',
      },
    ]);
    const s = (await svc.sitePnl(om, M)).sites.find((x) => x.siteId === site.id)!;
    const pay = s.directCosts.lines.find((l) => l.label === 'Guard pay')!;
    expect(pay.amount).toBe(3850);
    expect(pay.note).toBe('JA actual pay');
  });

  it('lets Finance record client deductions and site expenses with a reason and reference, and reverse them', async () => {
    const { svc, store, om, fd, site } = await setup();
    const lead = await svc.user('u-fin-t1-lead');
    await expect(
      svc.addSitePnlEntry(om, { siteId: site.id, month: M, kind: 'repairs', amount: 100, ref: 'PV-1', reason: 'OM tries to record' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.addSitePnlEntry(fd, { siteId: site.id, month: M, kind: 'repairs', amount: 100, ref: 'PV-1', reason: 'short' }),
    ).rejects.toThrow(/reason/);
    await expect(
      svc.addSitePnlEntry(fd, { siteId: site.id, month: M, kind: 'repairs', amount: 100, ref: '', reason: 'Gate motor repaired' }),
    ).rejects.toThrow(/SQL Account reference/);
    await expect(
      svc.addSitePnlEntry(fd, { siteId: site.id, month: M, kind: 'repairs', amount: -5, ref: 'PV-1', reason: 'Gate motor repaired' }),
    ).rejects.toThrow(/more than 0/);
    await expect(
      svc.addSitePnlEntry(fd, {
        siteId: site.id,
        month: '2026-12',
        kind: 'repairs',
        amount: 5,
        ref: 'PV-1',
        reason: 'Gate motor repaired',
      }),
    ).rejects.toThrow(/earlier/);
    const f = await svc.store.get('finStatus', `fin-${site.companyId}`);
    if (lead.financeTeam !== f?.team)
      await expect(
        svc.addSitePnlEntry(lead, { siteId: site.id, month: M, kind: 'repairs', amount: 5, ref: 'PV-1', reason: 'Gate motor repaired' }),
      ).rejects.toBeInstanceOf(AccessDenied);
    const before = (await svc.sitePnl(fd, M)).sites.find((x) => x.siteId === site.id)!;
    const ded = await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'client_deduction',
      amount: 5000,
      ref: 'CN-0001',
      reason: 'Client penalty for a missed post',
    });
    // A site purchase needs a Procurement purchase order with goods received (cost-bloating control 4, 28 Nov 2026).
    await expect(
      svc.addSitePnlEntry(fd, {
        siteId: site.id,
        month: M,
        kind: 'repairs',
        amount: 1200,
        ref: 'PV-0001',
        reason: 'Guard house roof repaired',
      }),
    ).rejects.toThrow(/purchase order/);
    await store.insert('purRequests', {
      ...((await store.list('purRequests'))[0] ?? {}),
      id: 'pur-syn-roof',
      companyId: site.companyId,
      ref: 'PR-SYN-ROOF',
      status: 'received',
      po: { ref: 'PO-SYN-ROOF', by: 'Synthetic', at: NOW, amount: 1200 },
    } as never);
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'repairs',
      amount: 1200,
      ref: 'PV-0001',
      reason: 'Guard house roof repaired',
      poRef: 'PO-SYN-ROOF',
    });
    let s = (await svc.sitePnl(fd, M)).sites.find((x) => x.siteId === site.id)!;
    expect(s.income.total).toBe(95_000);
    expect(s.directCosts.lines.find((l) => l.label === 'Repairs and maintenance')?.amount).toBe(1200);
    expect(s.netProfit).toBeCloseTo(before.netProfit! - 6200, 2);
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'repairs',
      amount: 1,
      ref: 'CN-0001-R',
      reason: 'Penalty waived by the client',
      reverses: ded.id,
    });
    await expect(
      svc.addSitePnlEntry(fd, {
        siteId: site.id,
        month: M,
        kind: 'repairs',
        amount: 1,
        ref: 'CN-0001-R',
        reason: 'Penalty waived twice',
        reverses: ded.id,
      }),
    ).rejects.toThrow(/already reversed/);
    s = (await svc.sitePnl(fd, M)).sites.find((x) => x.siteId === site.id)!;
    expect(s.income.total).toBe(100_000);
    expect(s.entries.find((e) => e.id === ded.id)?.reversed).toBe(true);
    const audit = (await svc.store.list('audit', {})).filter((a) => a.action.startsWith('site_pnl.entry'));
    expect(audit.length).toBe(3);
  });

  it('freezes a month the FD closes; only the CEO reopens', async () => {
    const { svc, store, om, fd, ceo, site } = await setup();
    await expect(
      svc.closeSitePnlMonth(om, { outstandingChecked: true, companyId: site.companyId, month: M, reason: 'OM tries to close' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.closeSitePnlMonth(fd, {
        outstandingChecked: true,
        companyId: site.companyId,
        month: '2026-11',
        reason: 'This month is still running',
      }),
    ).rejects.toThrow(/over/);
    const r = await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    expect(r.state).toBe('closed');
    await expect(
      svc.closeSitePnlMonth(fd, { outstandingChecked: true, companyId: site.companyId, month: M, reason: 'October books closed again' }),
    ).rejects.toThrow(/already closed/);
    const frozen = (await svc.sitePnl(om, M)).sites.find((x) => x.siteId === site.id)!;
    expect(frozen.closed?.by).toBe(fd.name);
    // Later changes do not move a closed month.
    await store.update('attendance', 'att-pnl-1', { siteId: 'elsewhere' });
    await expect(
      svc.addSitePnlEntry(fd, { siteId: site.id, month: M, kind: 'repairs', amount: 10, ref: 'PV-9', reason: 'Late repair bill' }),
    ).rejects.toThrow(/closed/);
    const again = (await svc.sitePnl(om, M)).sites.find((x) => x.siteId === site.id)!;
    expect(again.netProfit).toBe(frozen.netProfit);
    await expect(
      svc.closeSitePnlMonth(fd, { companyId: site.companyId, month: M, reason: 'FD tries to reopen', reopen: true }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.closeSitePnlMonth(ceo, { companyId: site.companyId, month: M, reason: 'Late repair bill to add', reopen: true });
    const open = (await svc.sitePnl(om, M)).sites.find((x) => x.siteId === site.id)!;
    expect(open.closed).toBeNull();
    expect(open.netProfit).not.toBe(frozen.netProfit);
  });

  it('works the Model 4B team award on a private site and holds it', async () => {
    const { svc, store, om, fd, site, ds } = await setup();
    await store.update('sites', site.id, { sector: 'private' });
    // Not a branch-partner site for this test.
    if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
    await store.update('finStatus', `fin-${site.companyId}`, {
      managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
    });
    const sup =
      ds.people.find((p) => p.companyId === site.companyId && p.role === 'supervisor') ??
      ds.people.find((p) => p.companyId === site.companyId && p.role === 'patrol_officer');
    if (sup)
      await store.insert('attendance', {
        id: 'att-pnl-sup',
        companyId: site.companyId,
        siteId: site.id,
        shiftId: null,
        personId: sup.id,
        deviceId: 'synthetic',
        clockIn: myt(`${M}-05`, '08:00'),
        clockOut: myt(`${M}-05`, '16:00'),
        lat: null,
        lng: null,
        distanceM: null,
        photo: true,
        flags: [],
        locked: true,
      });
    const v = await svc.sitePnl(fd, M);
    const t = v.team.find((x) => x.siteId === site.id)!;
    const s = v.sites.find((x) => x.siteId === site.id)!;
    expect(t.status).toBe('held');
    expect(t.pool.rate).toBe(0.1);
    // Paid on net profit above the baseline: the 10% gate until the site has 3 closed months.
    expect(t.pool.pool).toBe(Math.floor((s.netProfit! - 10_000) * 10) / 100);
    const omPart = t.allocation.allocations.find((a) => a.role === 'om')!;
    expect(omPart.share).toBe(0.5);
    expect(omPart.people.some((x) => x.personId === 'u-om-klang')).toBe(true);
    expect(t.held.join(' ')).toMatch(/not closed/);
    const mine = (await svc.sitePnl(om, M)).team.find((x) => x.siteId === site.id)!;
    expect(mine.allocation.allocations.flatMap((a) => a.people).every((x) => x.personId === 'u-om-klang')).toBe(true);
    const row = (await svc.sitePnl(om, M)).oms[0];
    expect(row.award).toBeGreaterThan(0);
  });

  it('releases the award only when the month is closed, the KPI is 80+ and the invoice is paid; credit moves the split', async () => {
    const { svc, store, om, fd, ceo, site, ds, guard } = await setup();
    await passGates(store, ds, site, guard);
    await store.update('sites', site.id, { sector: 'private' });
    if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
    await store.update('finStatus', `fin-${site.companyId}`, {
      managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
    });
    const coo = await svc.user('u-coo');
    const kpi = (n: number) => ({ coverage: n, patrol: n, client: n, retention: null, cost: n, collection: n });
    // Only the COO, the Operations Director or the CEO scores and credits; never the OM; Finance records paid.
    await expect(
      svc.recordSiteTeamMark(om, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'OM scores own site',
        parts: kpi(100),
      }),
    ).rejects.toThrow();
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'collection',
        month: M,
        reason: 'COO says it is paid',
        paid: true,
        receiptRef: 'OR-1',
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'credit',
        month: M,
        reason: 'CEO brought this client',
        originators: [{ id: 'u-fauzan', weight: 1 }],
      }),
    ).rejects.toThrow(/HQ leads/);
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'Missing parts here',
        parts: { coverage: 90 },
      }),
    ).rejects.toThrow(/Enter Patrol/);
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'Out of range part',
        parts: { ...kpi(90), patrol: 150 },
      }),
    ).rejects.toThrow(/0 to 100/);
    await svc.recordSiteTeamMark(coo, {
      siteId: site.id,
      kind: 'kpi',
      month: M,
      patrolRef: 'JA-PTL-1',
      reason: 'October site review done',
      parts: kpi(70),
    });
    let t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.kpi?.score).toBe(73); // retention not due counts in full
    expect(t.status).toBe('not_eligible');
    // Under the KPI minimum nobody is shown an amount and the OM's total takes nothing from the site.
    expect(t.allocation.allocations.flatMap((a) => a.people).every((x) => x.amount === 0)).toBe(true);
    expect((await svc.sitePnl(om, M)).oms[0].award).toBe(0);
    await svc.recordSiteTeamMark(coo, {
      siteId: site.id,
      kind: 'kpi',
      month: M,
      patrolRef: 'JA-PTL-1',
      reason: 'Rescored after evidence came in',
      parts: kpi(90),
    });
    // A credit needs a won lead or tender on record, and runs from the first contract's start (January), not a typed month.
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'credit',
        month: '2026-06',
        reason: 'OM sourced the client in June',
        originators: [{ id: 'u-om-klang', weight: 1 }],
      }),
    ).rejects.toThrow(/won sales lead or tender/);
    await store.update('clientAccounts', 'ca-syn-pnl', { origin: { kind: 'lead', id: 'lead-syn-1', ref: 'L-SYN-1' } });
    // Register G13: the lead must be won and registered before the first contract started and before any quotation.
    const omName = (await svc.user('u-om-klang')).name;
    const lead = {
      ...ds.salesLeads[0],
      id: 'lead-syn-1',
      companyId: site.companyId,
      ref: 'L-SYN-1',
      prospect: 'Synthetic PnL client',
      owner: omName,
      stage: 'won' as const,
      createdAt: '2026-01-05T02:00:00.000Z',
    };
    await store.insert('salesLeads', lead);
    const credit = {
      siteId: site.id,
      kind: 'credit' as const,
      month: '2026-06',
      reason: 'OM sourced the client in January',
      originators: [{ id: 'u-om-klang', weight: 1 }],
    };
    await expect(svc.recordSiteTeamMark(coo, credit)).rejects.toThrow(/not before the first contract started/);
    await store.update('salesLeads', 'lead-syn-1', { createdAt: '2025-12-01T02:00:00.000Z' });
    const acctName = (await store.get('clientAccounts', 'ca-syn-pnl'))!.name;
    await store.insert('quotations', {
      ...ds.quotations[0],
      id: 'q-syn-early',
      companyId: site.companyId,
      ref: 'Q-SYN-EARLY',
      client: acctName.toUpperCase(),
      preparedAt: '2025-11-20T02:00:00.000Z',
    });
    await expect(svc.recordSiteTeamMark(coo, credit)).rejects.toThrow(/Q-SYN-EARLY.*before the sales lead/);
    await store.update('quotations', 'q-syn-early', { preparedAt: '2025-12-10T02:00:00.000Z' });
    const cm = await svc.recordSiteTeamMark(coo, credit);
    expect(cm.month).toBe('2026-01');
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.kpi?.score).toBe(91);
    expect(t.hasCredit).toBe(true);
    expect(t.allocation.allocations.find((a) => a.role === 'om')!.share).toBe(0.4);
    expect(t.allocation.allocations.find((a) => a.role === 'marketing')!.people[0].personId).toBe('u-om-klang');
    expect(t.status).toBe('held');
    expect(t.held).toEqual([
      'Finance has not closed the month',
      "The month's invoice is not recorded as fully paid",
      'Model 4B is on hold (directive of 28 Nov 2026): no award is released until ACT has verified the controls and the CEO lifts the hold',
      "Waiting for the CEO's approval of this month's awards before payment",
    ]);
    await svc.recordSiteTeamMark(fd, {
      siteId: site.id,
      kind: 'collection',
      month: M,
      reason: 'Client paid in full on 20 Nov',
      paid: true,
      receiptRef: 'OR-0001',
    });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    // The close picks sites at random for an ACT attendance spot check (register G2). Both cases are set here so the
    // test does not depend on the draw: not picked, only the Model 4B hold; picked, the spot check waits too.
    const hold4b =
      'Model 4B is on hold (directive of 28 Nov 2026): no award is released until ACT has verified the controls and the CEO lifts the hold';
    const ceoMonth = "Waiting for the CEO's approval of this month's awards before payment";
    const closeRow = (await store.list('sitePnlCloses', {})).find(
      (c) => c.companyId === site.companyId && c.month === M && c.state === 'closed',
    )!;
    const others = (closeRow.spotSample ?? []).filter((x) => x !== site.id);
    await store.update('sitePnlCloses', closeRow.id, { spotSample: others });
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.spotPicked).toBe(false);
    expect(t.held).toEqual([hold4b, ceoMonth]);
    await store.update('sitePnlCloses', closeRow.id, { spotSample: [...others, site.id] });
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.spotPicked).toBe(true);
    expect(t.held).toEqual(['Picked for an ACT attendance spot check, not recorded yet', hold4b, ceoMonth]);
    await svc.recordSpotCheck(await svc.user('u-act-mgr'), {
      siteId: site.id,
      month: M,
      on: `${M}-15`,
      seen: 3,
      expected: 3,
      ref: 'SPOT-SYN-1',
      reason: 'Synthetic: all rostered guards on post',
    });
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.held).toEqual([hold4b, ceoMonth]);
    await svc.model4bHoldAct(await svc.user('u-act-mgr'), {
      step: 'act_verified',
      ref: 'ACT-TEST-SYN-1',
      reason: 'Synthetic: P1 controls tested on sampled sites',
    });
    await svc.model4bHoldAct(await svc.user('u-fauzan'), {
      step: 'lift',
      ref: 'AUTH-SYN-1',
      reason: 'Synthetic: written release after ACT verification',
    });
    await svc.model4bMonthApprove(await svc.user('u-fauzan'), { month: M, reason: 'Synthetic: October awards checked' });
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.status).toBe('ready');
    // OM gets marketing 20% + OM 40% = 60% of the pool.
    const row = (await svc.sitePnl(om, M)).oms[0];
    expect(row.award).toBeCloseTo(Math.floor(t.pool.pool * 20) / 100 + Math.floor(t.pool.pool * 40) / 100, 2);
    // The credit ends after 12 service months (June 2026 + 12 = June 2027 is outside).
    expect(t.creditNote).toMatch(/service month 10 of 12/);
    void ceo;
    void ds;
    expect(
      (await svc.store.list('audit', {})).filter((a) => a.action.startsWith('site_team.') && !a.action.startsWith('site_team.hold.'))
        .length,
    ).toBe(6); // includes the spot check, now always recorded, and the CEO month approval
    // After the close the KPI is frozen: no rescore, and a later credit does not move the closed month.
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'Rescore after close',
        parts: kpi(50),
      }),
    ).rejects.toThrow(/closed/);
    await svc.recordSiteTeamMark(coo, { siteId: site.id, kind: 'credit', month: M, reason: 'Credit cleared after close', originators: [] });
    const after = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(after.hasCredit).toBe(true);
    expect(after.marksFrozen).toBe(true);
  });

  it('keeps a closed month with the team it was closed with; a later OM takes it only after a CEO reopen and close', async () => {
    const { svc, store, fd, ceo, site, ds } = await setup();
    await store.update('sites', site.id, { sector: 'private' });
    if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
    await store.update('finStatus', `fin-${site.companyId}`, {
      managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
    });
    const omOf = async () =>
      (await svc.sitePnl(fd, M)).team
        .find((x) => x.siteId === site.id)!
        .allocation.allocations.find((a) => a.role === 'om')!
        .people.map((p) => p.personId);
    expect(await omOf()).toEqual(['u-om-klang']);
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    // OM B takes over the site in November; the Klang OM no longer covers it.
    await addOm(store, ds, await svc.user('u-om-klang'), 'u-om-syn-b', 'Synthetic OM B', { siteIds: [site.id] }, '2026-10-01');
    await store.update('users', 'u-om-klang', { siteIds: ['site-elsewhere'] });
    let t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.teamAsAt).toBe('close');
    expect(await omOf()).toEqual(['u-om-klang']);
    expect(t.notes.join(' ')).toMatch(/differs from the team at close/);
    // The OM roll-up follows the frozen team too: A keeps the site for October, B does not get it.
    const rows = (await svc.sitePnl(fd, M)).oms;
    expect(rows.find((o) => o.userId === 'u-om-klang')!.sites).toBeGreaterThan(0);
    expect(rows.find((o) => o.userId === 'u-om-syn-b')?.award ?? 0).toBe(0);
    // A branch agreement signed later does not move it either.
    if (site.branchId) {
      await store.update('branches', site.branchId, {
        model: 'A',
        agreements: [
          {
            version: 1,
            effectiveFrom: '2026-11-01',
            model: 'A',
            managerName: 'Synthetic',
            managerKind: 'partner_company',
            companyBillingSharePct: 10,
            companyNetProfitSharePct: null,
            managerSalary: null,
            signedRef: 'SYN-BA-1',
            by: 'Synthetic',
            at: NOW,
          },
        ],
      });
      expect((await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!.inScope).toBe(true);
      await store.update('branches', site.branchId, { agreements: [] });
    }
    // An OM of another side cannot be named as the originator.
    await store.insert('users', {
      ...(await svc.user('u-om-klang')),
      id: 'u-om-syn-gov',
      name: 'Synthetic government OM',
      opsSector: 'government',
      siteIds: [],
    });
    await expect(
      svc.recordSiteTeamMark(ceo, {
        siteId: site.id,
        kind: 'credit',
        month: M,
        reason: 'Government OM named on a private site',
        originators: [{ id: 'u-om-syn-gov', weight: 1 }],
      }),
    ).rejects.toThrow(/not an OM of this company/);
    // Nobody scores a closed month: its KPI is frozen with the close.
    await expect(
      svc.recordSiteTeamMark(ceo, {
        siteId: site.id,
        kind: 'kpi',
        month: M,
        patrolRef: 'JA-PTL-1',
        reason: 'Scoring a closed month',
        parts: { coverage: 90, patrol: 90, client: 90, retention: null, cost: 90, collection: 90 },
      }),
    ).rejects.toThrow(/closed/);
    // The correction is recorded: the CEO reopens with a reason, the FD closes again, and the team moves to B.
    await svc.closeSitePnlMonth(ceo, { companyId: site.companyId, month: M, reason: 'OM B covered October from day one', reopen: true });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October closed again with OM B',
    });
    t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.teamAsAt).toBe('close');
    expect(await omOf()).toEqual(['u-om-syn-b']);
    const audit = (await svc.store.list('audit', {})).filter((a) => a.action.startsWith('site_pnl.'));
    expect(audit.map((a) => a.action)).toEqual(['site_pnl.closed', 'site_pnl.reopened', 'site_pnl.closed']);
    expect(audit[2].summary).toMatch(/team frozen \(.*Synthetic OM B/);
  });

  it('counts a shared site for the OM too, and keeps a site out for a month it was a branch-partner site in part', async () => {
    const { svc, store, om, fd, site, ds } = await setup();
    await store.update('sites', site.id, { sector: 'private' });
    await store.update('finStatus', `fin-${site.companyId}`, {
      managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
    });
    await addOm(store, ds, om, 'u-om-syn-c', 'Synthetic OM C', { siteIds: [site.id] });
    const leaders = (await svc.sitePnl(fd, M)).oms.find((o) => o.userId === 'u-om-klang')!;
    const mine = (await svc.sitePnl(om, M)).oms;
    expect(mine).toHaveLength(1);
    expect(mine[0].shared).toBe(leaders.shared);
    expect(mine[0].shared).toBeGreaterThan(0);
    if (site.branchId) {
      const ag = (version: number, effectiveFrom: string, model: 'A' | 'B') => ({
        version,
        effectiveFrom,
        model,
        managerName: 'Synthetic',
        managerKind: 'partner_company' as const,
        companyBillingSharePct: 10,
        companyNetProfitSharePct: null,
        managerSalary: null,
        signedRef: `SYN-BA-${version}`,
        by: 'Synthetic',
        at: NOW,
      });
      await store.update('branches', site.branchId, { agreements: [ag(1, '2026-01-01', 'A'), ag(2, '2026-10-15', 'B')] });
      expect((await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!.status).toBe('out_of_scope');
      await store.update('branches', site.branchId, { agreements: [ag(1, '2026-01-01', 'A'), ag(2, '2026-10-01', 'B')] });
      expect((await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!.inScope).toBe(true);
    }
  });

  it('uses set duty weights from their month until changed, and a closed month keeps the weights it closed with', async () => {
    const { svc, store, om, fd, ceo, site, ds } = await setup();
    await store.update('sites', site.id, { sector: 'private' });
    if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
    await store.update('finStatus', `fin-${site.companyId}`, {
      managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
    });
    await addOm(store, ds, om, 'u-om-syn-c', 'Synthetic OM C', { siteIds: [site.id], personId: 'pr-pwvsb-005' });
    const sups = ds.people.filter((p) => p.companyId === site.companyId && p.role === 'supervisor').slice(0, 2);
    for (const [i, p] of sups.entries())
      await store.insert('attendance', {
        id: `att-pnl-w${i}`,
        companyId: site.companyId,
        siteId: site.id,
        shiftId: null,
        personId: p.id,
        deviceId: 'synthetic',
        clockIn: myt(`${M}-0${i + 3}`, '08:00'),
        clockOut: myt(`${M}-0${i + 3}`, '16:00'),
        lat: null,
        lng: null,
        distanceM: null,
        photo: true,
        flags: [],
        locked: true,
      });
    const coo = await svc.user('u-coo');
    const omPool = async () =>
      (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!.allocation.allocations.find((a) => a.role === 'om')!;
    let o = await omPool();
    expect(o.people.map((x) => x.amount)).toEqual(
      [o.amount / 2, o.amount / 2].map((x, i) =>
        i === 0 ? Math.floor(x * 100) / 100 : Math.round((o.amount - Math.floor(x * 100) / 100) * 100) / 100,
      ),
    );
    // Only the COO, the Operations Director or the CEO sets weights; never an OM.
    await expect(
      svc.recordSiteTeamMark(om, {
        siteId: site.id,
        kind: 'weights',
        month: M,
        reason: 'OM sets own weight',
        people: [{ id: om.id, role: 'om', weight: 9 }],
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.recordSiteTeamMark(coo, {
      siteId: site.id,
      kind: 'weights',
      month: '2026-09',
      reason: 'Klang OM runs the site day to day',
      people: [
        { id: 'u-om-klang', role: 'om', weight: 70 },
        { id: 'u-om-syn-c', role: 'om', weight: 30 },
      ],
    });
    o = await omPool();
    const klang = o.people.find((x) => x.personId === 'u-om-klang')!;
    expect(klang.amount).toBeCloseTo(Math.floor(o.amount * 70) / 100, 2);
    let t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
    expect(t.notes.join(' ')).toMatch(/Set duty weights from 2026-09 \(OMs\)/);
    // Supervisors left at their hours (role not set).
    expect(t.allocation.allocations.find((a) => a.role === 'supervisor')!.people.length).toBe(sups.length);
    if (sups.length > 1) {
      // Setting the supervisor role with only one person leaves the other out, with a note.
      await svc.recordSiteTeamMark(ceo, {
        siteId: site.id,
        kind: 'weights',
        month: M,
        reason: 'Only the lead supervisor counts',
        people: [
          { id: 'u-om-klang', role: 'om', weight: 70 },
          { id: 'u-om-syn-c', role: 'om', weight: 30 },
          { id: sups[0].id, role: 'supervisor', weight: 1 },
        ],
      });
      t = (await svc.sitePnl(fd, M)).team.find((x) => x.siteId === site.id)!;
      expect(t.allocation.allocations.find((a) => a.role === 'supervisor')!.people.map((x) => x.personId)).toEqual([sups[0].id]);
      expect(t.notes.join(' ')).toMatch(new RegExp(`no share this month: ${sups[1].name}`));
    }
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'weights',
        month: M,
        reason: 'Guard named as an OM here',
        people: [{ id: sups[0]?.id ?? 'x', role: 'om', weight: 1 }],
      }),
    ).rejects.toThrow(/OM of this company/);
    // Close October: its weights are frozen, so a change for October is refused and November's does not move it.
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    await expect(
      svc.recordSiteTeamMark(coo, { siteId: site.id, kind: 'weights', month: M, reason: 'Back to the default split', people: [] }),
    ).rejects.toThrow(/closed/);
    o = await omPool();
    expect(o.people.find((x) => x.personId === 'u-om-klang')!.amount).toBeCloseTo(klang.amount, 2);
    // November (open) uses the newest weights: back to the defaults.
    const nov = await svc.recordSiteTeamMark(coo, {
      siteId: site.id,
      kind: 'weights',
      month: '2026-11',
      reason: 'November weights cleared',
      people: [],
    });
    expect(nov.kind).toBe('weights');
    expect((await svc.store.list('audit', {})).filter((a) => a.action === 'site_team.weights').length).toBeGreaterThanOrEqual(3);
  });

  it('refuses people outside Finance and Operations', async () => {
    const { svc } = await setup();
    const cm = await svc.user('u-cm-sasa');
    await expect(svc.sitePnl(cm, M)).rejects.toBeInstanceOf(AccessDenied);
  });
});

describe('site P&L statement and OM roll-up', () => {
  const src = (over: Partial<SitePnlSource> = {}): SitePnlSource => ({
    siteId: 's1',
    companyId: 'c1',
    siteName: 'Site 1',
    companyName: 'Co',
    state: 'Selangor',
    guards: 2,
    revenue: 10_000,
    revenueBasis: 'invoice',
    guardCost: 5000,
    guardPayBasis: { ja: 1, estimated: 1 },
    cashPayroll: 0,
    cashPayrollPending: 0,
    statutory: 700,
    hostel: 0,
    itemCharges: 0,
    sharedCosts: [],
    managementFee: 1000,
    managementFeeInProfit: true,
    otherFees: 0,
    margin: 3300,
    clockedHours: 400,
    contractedHours: 400,
    notes: [],
    gaps: [],
    tone: 'ok',
    auto: {
      omPay: 0,
      omPayNote: 'No OM covered this site',
      vehicles: 0,
      vehiclesNote: '',
      hqAdminPct: 0,
      badDebtPct: 0,
      financingPct: 0,
      ratesFrom: '2026-10',
    },
    ...over,
  });
  const entry = (over: Partial<SitePnlEntry>): SitePnlEntry => ({
    id: 'e1',
    companyId: 'c1',
    siteId: 's1',
    month: M,
    kind: 'repairs',
    amount: 300,
    ref: 'PV',
    reason: 'Synthetic reason',
    reverses: null,
    by: 'x',
    byId: 'x',
    at: NOW,
    ...over,
  });

  it('works income, direct costs, gross and net profit', () => {
    const s = sitePnlStatement(src(), M, [
      entry({}),
      entry({ id: 'e2', kind: 'client_deduction', amount: 500 }),
      entry({ id: 'e3', month: '2026-09' }),
    ]);
    expect(s.income.total).toBe(9500);
    expect(s.directCosts.total).toBe(6000);
    expect(s.grossProfit).toBe(3500);
    expect(s.netProfit).toBe(2500);
    expect(s.marginPct).toBe(26.3);
    expect(s.directCosts.lines[0].note).toBe('JA actual pay for 1, estimated for 1');
    expect(s.complete).toBe(true);
  });

  it('is incomplete without an invoice or with a gap, and Unknown without income', () => {
    expect(sitePnlStatement(src({ revenueBasis: 'contract' }), M, []).complete).toBe(false);
    expect(sitePnlStatement(src({ gaps: ['Management fee not entered by Finance'] }), M, []).missing).toContain(
      'Management fee not entered by Finance',
    );
    const none = sitePnlStatement(src({ revenue: null, revenueBasis: null }), M, []);
    expect(none.netProfit).toBeNull();
  });

  it('adds up each OM, Unknown when a site is unknown, and marks shared sites', () => {
    const a = sitePnlStatement(src(), M, []);
    const b = sitePnlStatement(src({ siteId: 's2', revenue: 1000, guardCost: 3000, managementFee: 100 }), M, []);
    const c = sitePnlStatement(src({ siteId: 's3', revenue: null, revenueBasis: null }), M, []);
    const rows = sitePnlOmRollup(
      [a, b, c],
      [
        { userId: 'u1', name: 'A', siteIds: ['s1', 's2'] },
        { userId: 'u2', name: 'B', siteIds: ['s2', 's3'] },
        { userId: 'u3', name: 'C', siteIds: [] },
      ],
    );
    expect(rows.map((r) => r.userId)).toEqual(['u1', 'u2']);
    expect(rows[0]).toMatchObject({
      sites: 2,
      lossSites: 1,
      shared: 1,
      income: 11_000,
      netProfit: a.netProfit! + b.netProfit!,
      ready: false,
    });
    expect(rows[1].netProfit).toBeNull();
    expect(rows[1].firm.netProfit).toBe(b.netProfit);
  });
});
