import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  BadRequest,
  MemoryStore,
  PrimaService,
  generateDataset,
  myt,
  smoothTeamRate,
  teamAwardPool,
  type Contract,
} from '../src';

// Award gates and measures against gaming (Fauzan, 28 Nov 2026: "Find any way anyone can try to fools the system";
// chose "All 7 incl. improvement"). Synthetic data only.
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

/** A private site that passes every gate, with the team award checks done (KPI 90, invoice paid). */
async function readySite() {
  const x = await setup();
  await x.store.update('sites', x.site.id, { sector: 'private' });
  if (x.site.branchId) await x.store.update('branches', x.site.branchId, { agreements: [] });
  await x.store.update('finStatus', `fin-${x.site.companyId}`, {
    managementFees: { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } },
  });
  await passGates(x.store, x.ds, x.site, x.guard);
  return x;
}
const teamOf = async (x: Awaited<ReturnType<typeof setup>>, m = M) =>
  (await x.svc.sitePnl(x.fd, m)).team.find((t) => t.siteId === x.site.id)!;

describe('the award pool against gaming', () => {
  it('runs the rate on a straight line between the tiers, so no ringgit at a tier edge decides it', () => {
    expect(smoothTeamRate(10)).toBe(0);
    expect(smoothTeamRate(10.5)).toBe(0.025);
    expect(smoothTeamRate(13)).toBe(0.05);
    expect(smoothTeamRate(18)).toBe(0.1);
    expect(smoothTeamRate(30)).toBe(0.1);
    // 11.99% and 12.01% now differ by a hair, not by 2 points.
    expect(smoothTeamRate(12.01) - smoothTeamRate(11.99)).toBeLessThan(0.001);
  });

  it('pays on net profit above the site baseline, with gates over a rolling 3 months', () => {
    const mk = (net: number, gross = 30_000) => ({ revenue: 100_000, grossProfit: gross, netProfit: net, complete: true });
    // New site (fewer than 3 closed months): baseline is the 10% gate. 15% net: rate 7%, on RM5,000 above 10%.
    const fresh = teamAwardPool(mk(15_000), []);
    expect(fresh).toMatchObject({ baselinePct: 10, baselineMonths: 0, improvement: 5000, candidateRate: 0.07, pool: 350 });
    // A site that ran at 15% for a year earns nothing for staying at 15%, and is paid on what it adds above it.
    const year = Array.from({ length: 12 }, () => mk(15_000));
    expect(teamAwardPool(mk(15_000), year).pool).toBe(0);
    expect(teamAwardPool(mk(15_000), year).refused.join(' ')).toMatch(/baseline of 15%/);
    expect(teamAwardPool(mk(17_000), year)).toMatchObject({ baselinePct: 15, improvement: 2000 });
    // One good month after two weak ones does not cross the gate: the rolling 3 months are under 10%.
    const weak = [mk(5_000), mk(6_000)];
    const r = teamAwardPool(mk(18_000), weak);
    expect(r.pool).toBe(0);
    expect(r.refused.join(' ')).toMatch(/over the last 3 months/);
    // An incomplete or loss month in the history is left out of the rolling measure.
    expect(teamAwardPool(mk(15_000), [{ ...mk(-50_000), complete: false }]).rollingMonths).toBe(1);
  });

  it('never leaves the company at or under the retained floor', () => {
    const r = teamAwardPool({ revenue: 100_000, grossProfit: 40_000, netProfit: 10_500, complete: true }, []);
    expect(r.pool).toBeGreaterThan(0);
    expect(r.retained! - 0).toBeGreaterThan(10_000);
  });
});

describe('award gates from Prima records', () => {
  it('releases a site that passes every gate once closed', async () => {
    const x = await readySite();
    const coo = await x.svc.user('u-coo');
    await x.svc.recordSiteTeamMark(coo, {
      siteId: x.site.id,
      kind: 'kpi',
      month: M,
      patrolRef: 'JA-PTL-1',
      reason: 'October site review done',
      parts: { coverage: 90, patrol: 90, client: 90, retention: null, cost: 90, collection: 90 },
    });
    await x.svc.recordSiteTeamMark(x.fd, {
      siteId: x.site.id,
      kind: 'collection',
      month: M,
      reason: 'Client paid in full on 20 Nov',
      paid: true,
      receiptRef: 'OR-0001',
    });
    const before = await teamOf(x);
    expect(before.held).toEqual([
      'Finance has not closed the month',
      'Model 4B is on hold (directive of 28 Nov 2026): no award is released until ACT has verified the controls and the CEO lifts the hold',
      "Waiting for the CEO's approval of this month's awards before payment",
    ]);
    expect(before.coveragePct).toBeGreaterThanOrEqual(95);
    await x.svc.closeSitePnlMonth(x.fd, {
      outstandingChecked: true,
      companyId: x.site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    expect((await teamOf(x)).status).toBe('held');
    const svc = x.svc;
    // A site picked at random for an ACT attendance spot check waits for it (register G2).
    if ((await svc.sitePnl(x.fd, M)).team.find((y) => y.siteId === x.site.id)!.spotPicked)
      await svc.recordSpotCheck(await svc.user('u-act-mgr'), {
        siteId: x.site.id,
        month: M,
        on: `${M}-15`,
        seen: 3,
        expected: 3,
        ref: 'SPOT-SYN-1',
        reason: 'Synthetic: all rostered guards on post',
      });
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
    // The CEO approves each month's awards before any is paid (Fauzan, 2 Dec 2026).
    expect((await teamOf(x)).held).toEqual(["Waiting for the CEO's approval of this month's awards before payment"]);
    await svc.model4bMonthApprove(await svc.user('u-fauzan'), { month: M, reason: 'Synthetic: October awards checked' });
    expect((await teamOf(x)).status).toBe('ready');
  });

  it('keeps Model 4B on hold until ACT verifies and the CEO lifts it; anyone of the four can put it back', async () => {
    const x = await readySite();
    const svc = x.svc;
    const act = await svc.user('u-act-mgr');
    const ceo = await svc.user('u-fauzan');
    const om = await svc.user('u-om-klang');
    const reason = 'Synthetic: the reason given in full';
    expect((await svc.sitePnl(x.fd, M)).model4bHold).toMatchObject({ on: true, verified: null, can: { verify: false, lift: false } });
    // Nobody lifts before ACT has verified; only ACT verifies; only the CEO lifts; a reference is needed.
    await expect(svc.model4bHoldAct(ceo, { step: 'lift', ref: 'AUTH-1', reason })).rejects.toThrow(/ACT has not recorded/);
    await expect(svc.model4bHoldAct(x.fd, { step: 'act_verified', ref: 'T-1', reason })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.model4bHoldAct(act, { step: 'act_verified', ref: '', reason })).rejects.toThrow(/test report/);
    await expect(svc.model4bHoldAct(act, { step: 'act_verified', ref: 'T-1', reason: 'short' })).rejects.toThrow(/20 characters/);
    await svc.model4bHoldAct(act, { step: 'act_verified', ref: 'ACT-TEST-1', reason });
    expect((await svc.sitePnl(ceo, M)).model4bHold.can.lift).toBe(true);
    await expect(svc.model4bHoldAct(act, { step: 'lift', ref: 'AUTH-1', reason })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.model4bHoldAct(om, { step: 'lift', ref: 'AUTH-1', reason })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.model4bHoldAct(ceo, { step: 'lift', ref: '', reason })).rejects.toThrow(/written authorisation/);
    await svc.model4bHoldAct(ceo, { step: 'lift', ref: 'AUTH-1', reason });
    expect((await svc.sitePnl(x.fd, M)).model4bHold).toMatchObject({ on: false, lifted: { ref: 'AUTH-1' } });
    // Put back on: an OM cannot; ACT can. ACT must verify again before the next lift.
    await expect(svc.model4bHoldAct(om, { step: 'impose', reason })).rejects.toBeInstanceOf(AccessDenied);
    await svc.model4bHoldAct(act, { step: 'impose', reason });
    expect((await svc.sitePnl(x.fd, M)).model4bHold).toMatchObject({ on: true, verified: null });
    await expect(svc.model4bHoldAct(ceo, { step: 'lift', ref: 'AUTH-2', reason })).rejects.toThrow(/ACT has not recorded/);
  });

  it('gives no award under 95% face-verified coverage (short posts or unverified clock-ins)', async () => {
    const x = await readySite();
    // Five clock-ins with the face not matched: 50 of 310 contracted hours drop out.
    for (let d = 1; d <= 5; d++) await x.store.update('attendance', `att-pnl-${d}`, { flags: ['FACE_NOT_MATCHED'] });
    const t = await teamOf(x);
    expect(t.status).toBe('not_eligible');
    expect(t.notes.join(' ')).toMatch(/Face-verified coverage .* under 95%/);
    expect(t.allocation.allocations.flatMap((a) => a.people).every((p) => p.amount === 0)).toBe(true);
  });

  it('holds the award for clock-ins off the roster, estimated pay, missing slip, CSG and insurance', async () => {
    const x = await readySite();
    for (let d = 1; d <= 5; d++) await x.store.update('attendance', `att-pnl-${d}`, { shiftId: null });
    for (let d = 1; d <= 5; d++) await x.store.update('shifts', `sh-pnl-${d}`, { siteId: 'elsewhere' });
    await x.store.update('jaRecords', `ja:paySummary:${x.site.companyId}:syn`, { paySummary: null } as never);
    await x.store.update('clientAccounts', 'ca-syn-pnl', { workAcks: [] });
    for (const c of (await x.store.list('credentials', { companyId: [x.site.companyId] })).filter(
      (c) => c.personId === x.guard.id && c.type === 'CSG_TRAINING',
    ))
      await x.store.update('credentials', c.id, { type: 'KDN_GUARD_CARD' } as never);
    await x.store.update('people', x.guard.id, { hiredOn: '2024-01-01' });
    for (const p of await x.store.list('insurancePolicies', { companyId: [x.site.companyId] }))
      await x.store.update('insurancePolicies', p.id, { status: 'cancelled' } as never);
    const held = (await teamOf(x)).held.join(' | ');
    expect(held).toMatch(/clocked with no roster shift at this site/);
    expect(held).toMatch(/still an estimate/);
    expect(held).toMatch(/acknowledgement slip/);
    expect(held).toMatch(/CSG not done within the first year/);
    expect(held).toMatch(/Group personal accident or public liability/);
  });

  it('on an armed site holds the award until each guard has a firearm permit in force and arms handling (F3/G11)', async () => {
    const x = await readySite();
    await x.store.update('sites', x.site.id, { armed: true });
    for (const c of (await x.store.list('credentials', { companyId: [x.site.companyId] })).filter(
      (c) => c.personId === x.guard.id && (c.type === 'FIREARM_PERMIT' || c.type === 'RANGE_PRACTICE'),
    ))
      await x.store.update('credentials', c.id, { type: 'KDN_GUARD_CARD' } as never);
    let held = (await teamOf(x)).held.join(' | ');
    expect(held).toMatch(/Armed site, arms training not in force: .*firearm permit, arms handling/);
    await x.store.insert('credentials', {
      id: 'cr-syn-fp',
      companyId: x.site.companyId,
      personId: x.guard.id,
      type: 'FIREARM_PERMIT',
      number: 'FP-SYN',
      issuedOn: '2026-01-10',
      expiresOn: '2027-01-09',
      licenceState: 'active',
    } as never);
    held = (await teamOf(x)).held.join(' | ');
    expect(held).toMatch(/Armed site, arms training not in force: .*\(arms handling\)/);
    await x.store.insert('credentials', {
      id: 'cr-syn-rp',
      companyId: x.site.companyId,
      personId: x.guard.id,
      type: 'RANGE_PRACTICE',
      number: 'RANGE SYN',
      issuedOn: '2026-10-01',
      expiresOn: '2027-04-01',
    } as never);
    expect((await teamOf(x)).held.join(' | ')).not.toMatch(/arms training/);
    // An unarmed site needs CSG only.
    await x.store.update('sites', x.site.id, { armed: false });
    await x.store.update('credentials', 'cr-syn-fp', { licenceState: 'suspended' } as never);
    expect((await teamOf(x)).held.join(' | ')).not.toMatch(/arms training/);
  });

  it('splits a shared contract by contracted posts, so moving clock-ins does not move income', async () => {
    const x = await readySite();
    const other = x.ds.sites.find((s) => s.companyId === x.site.companyId && s.id !== x.site.id)!;
    await x.store.insert('posts', {
      ...x.ds.posts[0],
      id: 'post-syn-other',
      companyId: x.site.companyId,
      siteId: other.id,
      name: 'Back gate',
    });
    const c = (await x.store.get('contracts', 'ct-syn-pnl'))!;
    await x.store.update('contracts', c.id, {
      siteIds: [x.site.id, other.id],
      versions: c.versions.map((v) => ({
        ...v,
        posts: [...v.posts, { postId: 'post-syn-other', label: 'Back gate', guards: 3, hoursPerDay: 10, armed: false, rate: 0 }],
      })),
    });
    await x.store.update('clientAccounts', 'ca-syn-pnl', { invoices: [] });
    const income = async () => (await x.svc.sitePnl(x.fd, M)).sites.find((s) => s.siteId === x.site.id)!.income.total;
    // One post of four: a quarter of the fee, however the hours fall.
    expect(await income()).toBe(25_000);
    for (const a of (await x.store.list('attendance', { companyId: [x.site.companyId] })).filter((a) => a.siteId === other.id))
      await x.store.update('attendance', a.id, { siteId: x.site.id });
    expect(await income()).toBe(25_000);
  });

  it('holds a closed month and works the lower figure when costs are dated in it after the close', async () => {
    const x = await readySite();
    await x.svc.closeSitePnlMonth(x.fd, {
      outstandingChecked: true,
      companyId: x.site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const before = await teamOf(x);
    // A claim approved after the close, dated in October.
    await x.store.insert('staffClaims', {
      id: 'sc-syn-late',
      companyId: x.site.companyId,
      personId: x.guard.id,
      personName: 'Synthetic',
      userId: 'none',
      kind: 'MEDICAL',
      date: `${M}-20`,
      amount: 3000,
      allowed: 3000,
      receiptIds: [],
      note: 'Late claim',
      travel: null,
      status: 'approved',
      cosApproval: null,
      hrDecision: null,
    } as never);
    const after = await teamOf(x);
    expect(after.lateDrop).toBe(3000);
    expect(after.held.join(' ')).toMatch(/RM3000.00 lower than at the close/);
    expect(after.pool.pool).toBeLessThan(before.pool.pool);
  });

  it('closes a month only from the 10th of the next month', async () => {
    const ds = generateDataset({ today: '2026-11-05', now: myt('2026-11-05', '10:00') });
    const svc = new PrimaService(new MemoryStore(ds), () => myt('2026-11-05', '10:00'));
    const fd = await svc.user('u-fd');
    const co = ds.sites[0].companyId;
    await expect(
      svc.closeSitePnlMonth(fd, { outstandingChecked: true, companyId: co, month: M, reason: 'Closing October too early' }),
    ).rejects.toThrow(/from 2026-11-10/);
  });

  it('pays no award while cash payroll paid at the site awaits evidence (G10)', async () => {
    const x = await readySite();
    const sign = { by: 'Synthetic', byId: 'u-fd', at: NOW };
    const row = {
      id: 'egc-syn-1',
      batchId: 'b1',
      workbookRef: 'WB-SYN',
      companyId: x.site.companyId,
      personId: x.guard.id,
      staffNo: 'S1',
      name: 'Synthetic guard',
      siteId: x.site.id,
      siteName: x.site.name,
      occasion: `${M}-12`,
      amount: 120,
      reason: 'Synthetic cash pay',
      request: { ...sign, evidence: 'e' },
      approval: { id: 'a', ...sign, evidence: 'e', sha256: 'x' },
      submitted: sign,
      status: 'paid',
      supersedes: null,
      preparation: null,
      payout: { ...sign, atPaid: NOW, amount: 120, ref: 'CASH-1', evidence: 'e' },
      receipt: null,
      reconciliation: null,
      accounting: null,
      classification: 'payroll',
      budgetCategory: 'Miscellaneous payroll expenses',
    };
    const f = (await x.store.get('finStatus', `fin-${x.site.companyId}`))!;
    await x.store.update('finStatus', f.id, { exceptionalGuardCash: [...(f.exceptionalGuardCash ?? []), row as never] });
    // The statement is incomplete while the cash awaits evidence, so the site pays nothing at all that month.
    const v = await x.svc.sitePnl(x.fd, M);
    expect(v.sites.find((y) => y.siteId === x.site.id)!.missing).toContain('Additional payroll cash awaiting evidence');
    expect(v.team.find((y) => y.siteId === x.site.id)!.status).toBe('no_award');
  });

  it('picks sites for an ACT attendance spot check at the close; a short headcount means no award (G2)', async () => {
    const x = await readySite();
    const svc = x.svc;
    const coo = await svc.user('u-coo');
    await svc.recordSiteTeamMark(coo, {
      siteId: x.site.id,
      kind: 'kpi',
      month: M,
      patrolRef: 'JA-PTL-1',
      reason: 'October site review done',
      parts: { coverage: 90, patrol: 90, client: 90, retention: null, cost: 90, collection: 90 },
    });
    await svc.recordSiteTeamMark(x.fd, {
      siteId: x.site.id,
      kind: 'collection',
      month: M,
      reason: 'Client paid in full on 20 Nov',
      paid: true,
      receiptRef: 'OR-0001',
    });
    await svc.closeSitePnlMonth(x.fd, {
      outstandingChecked: true,
      companyId: x.site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const rows = (await svc.sitePnl(x.fd, M)).team.filter((t) => t.companyId === x.site.companyId);
    expect(rows.filter((t) => t.spotPicked).length).toBeGreaterThanOrEqual(1);
    for (const t of rows.filter((y) => y.spotPicked && y.status === 'held'))
      expect(t.held).toContain('Picked for an ACT attendance spot check, not recorded yet');
    const act = await svc.user('u-act-mgr');
    const input = {
      siteId: x.site.id,
      month: M,
      on: `${M}-15`,
      seen: 2,
      expected: 3,
      ref: 'SPOT-SYN-2',
      reason: 'Synthetic: one post empty at 3am',
    };
    await expect(svc.recordSpotCheck(x.fd, input)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.recordSpotCheck(act, { ...input, on: '2026-09-15' })).rejects.toThrow(/day of/);
    await svc.recordSpotCheck(act, input);
    const t = (await svc.sitePnl(x.fd, M)).team.find((y) => y.siteId === x.site.id)!;
    expect(t.status).toBe('not_eligible');
    expect(t.notes.some((n) => n.includes('2 of 3 rostered guards'))).toBe(true);
  });

  it('lists what is still outstanding before the close; the closer confirms it with a full reason (G14)', async () => {
    const ds = generateDataset({ today: '2026-11-12', now: myt('2026-11-12', '10:00') });
    const svc = new PrimaService(new MemoryStore(ds), () => myt('2026-11-12', '10:00'));
    const fd = await svc.user('u-fd');
    const co = ds.sites[0].companyId;
    const view = await svc.sitePnl(fd, M);
    const items = view.companies.find((c) => c.companyId === co)!.outstanding;
    expect(items.length).toBeGreaterThan(0);
    await expect(svc.closeSitePnlMonth(fd, { companyId: co, month: M, reason: 'October books closed in SQL Account' })).rejects.toThrow(
      /still outstanding/,
    );
    await expect(
      svc.closeSitePnlMonth(fd, { outstandingChecked: true, companyId: co, month: M, reason: 'Closing anyway now' }),
    ).rejects.toThrow(/30 characters/);
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: co,
      month: M,
      reason: 'Checked each item with the site teams; all late costs are in',
    });
    expect((await svc.sitePnl(fd, M)).companies.find((c) => c.companyId === co)!.outstanding).toEqual(items);
  });

  it('flags a duty weights change at the close; whoever set it cannot clear it', async () => {
    const x = await readySite();
    const coo = await x.svc.user('u-coo');
    await x.svc.recordSiteTeamMark(coo, {
      siteId: x.site.id,
      kind: 'weights',
      month: M,
      reason: 'OM runs this site day to day',
      people: [{ id: 'u-om-klang', role: 'om', weight: 2 }],
    });
    await x.svc.closeSitePnlMonth(x.fd, {
      outstandingChecked: true,
      companyId: x.site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const t = await teamOf(x);
    expect(t.held.join(' ')).toMatch(/Duty weights set by .* someone other than/);
    await expect(x.svc.clearSiteCostFlags(coo, { siteId: x.site.id, month: M, reason: 'I checked my own weights' })).rejects.toThrow(
      /someone else/,
    );
    await x.svc.clearSiteCostFlags(x.ceo, { siteId: x.site.id, month: M, reason: 'Weights match the duty roster' });
    expect((await teamOf(x)).held.join(' ')).not.toMatch(/Duty weights/);
  });

  it('shows the profit levers per site, per OM and per company', async () => {
    const x = await readySite();
    const v = await x.svc.sitePnl(x.fd, M);
    const s = v.levers.sites.find((l) => l.siteId === x.site.id)!;
    // 324 hours clocked against 310 contracted: 14 unbilled hours, priced at the guard cost per hour.
    expect(s.unbilledHours).toBe(14);
    expect(s.unbilledRm).toBeGreaterThan(0);
    expect(s.overtimeHours).toBe(108);
    expect(v.levers.oms.some((o) => o.unbilledRm >= s.unbilledRm!)).toBe(true);
    expect(v.levers.companies.find((c) => c.companyId === x.site.companyId)!.guards).toBeGreaterThan(0);
    void AccessDenied;
    void BadRequest;
  });

  it('prices each guard who left and counts the causes by site, OM and company (build 8)', async () => {
    const x = await readySite();
    await x.store.update('people', x.guard.id, {
      hiredOn: '2026-01-01',
      leaving: {
        kind: 'resigned',
        noticeOn: null,
        lastDayOn: `${M}-20`,
        reason: 'Synthetic: left for more pay',
        cause: 'pay',
        by: 'Synthetic HR',
        at: NOW,
      },
    });
    await x.store.insert('staffTraining', {
      id: 'tr-syn-leaver',
      companyId: x.site.companyId,
      personId: x.guard.id,
      name: 'Synthetic guard',
      course: 'CSG',
      provider: 'Synthetic academy',
      from: '2026-02-01',
      to: '2026-02-03',
      hours: 24,
      cost: 350,
      hrdRef: null,
      certificateRef: null,
    } as never);
    const v = await x.svc.sitePnl(x.fd, M);
    const co = v.levers.companies.find((c) => c.companyId === x.site.companyId)!;
    expect(co.leaverCost12m).toBeGreaterThanOrEqual(350);
    expect(co.causes12m.find((c) => c.cause === 'Pay')!.count).toBeGreaterThanOrEqual(1);
    const site = v.levers.sites.find((l) => l.siteId === x.site.id)!;
    expect(site.leaverCauses).toEqual([{ cause: 'Pay', count: 1 }]);
    expect(site.leaverCost).toBe(350);
  });
});
