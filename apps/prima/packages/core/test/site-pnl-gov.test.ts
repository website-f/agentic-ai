import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, myt, type Contract } from '../src';
import { teamCommissionPolicy, teamPool } from '../src/team-commission';

// Government sites in the Model 4B team award (Fauzan, 28 Nov 2026: "Ready the system for gov operations also. With
// marketing department also get a cut of it"; decision card "Shared by the whole department"; "Gov marketing get 3
// month of it only. And operation get half percent from what private sector get"). Synthetic data only.
const TODAY = '2026-11-12';
const NOW = myt(TODAY, '10:00');
const M = '2026-10';

async function govSite(opts: { contractStart?: string } = {}) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const branches = new Map(ds.branches.map((b) => [b.id, b.state]));
  const site = ds.sites.find(
    (s) => s.sector === 'government' && ['Selangor', 'Kuala Lumpur'].includes(s.state ?? branches.get(s.branchId) ?? ''),
  )!;
  if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
  for (const c of ds.contracts.filter((c) => c.siteIds.includes(site.id)))
    await store.update('contracts', c.id, { siteIds: c.siteIds.filter((x) => x !== site.id) });
  for (const a of ds.clientAccounts.filter((a) => a.siteIds.includes(site.id)))
    await store.update('clientAccounts', a.id, { siteIds: a.siteIds.filter((x) => x !== site.id) });
  const base = ds.contracts[0];
  const start = opts.contractStart ?? '2026-09-01';
  const contract: Contract = {
    ...base,
    id: 'ct-syn-gov',
    companyId: site.companyId,
    clientAccountId: null,
    clientName: 'Synthetic ministry',
    siteIds: [site.id],
    ref: 'SYN-GOV',
    state: 'active',
    startOn: start,
    endOn: '2028-08-31',
    versions: [{ ...base.versions[0], version: 1, effectiveFrom: start, billingMethod: 'FIXED', fixedFee: 100_000, posts: [] }],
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
      id: `att-gov-${d}`,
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
  // A won Marketing desk tender in the company's name, and the client account that came from it.
  await store.insert('tenders', {
    ...(ds.tenders[0] ?? {}),
    id: 'tn-syn-gov',
    companyId: site.companyId,
    ref: 'SYN-TENDER-GOV',
    title: 'Synthetic ministry guarding',
    buyer: 'Synthetic ministry',
    desk: 'MARKETING',
    status: 'awarded',
    outcome: { status: 'won', userId: 'u-mkt-mgr', by: 'Marketing Manager (mock)', at: NOW },
    workLog: [{ userId: 'u-mkt-ex1', by: 'Tender Executive 1 (mock)', hours: 6, at: NOW, note: 'Prepared the bid' }],
  } as never);
  await store.insert('clientAccounts', {
    ...ds.clientAccounts[0],
    id: 'ca-syn-gov',
    companyId: site.companyId,
    name: 'Synthetic ministry',
    siteIds: [site.id],
    origin: { kind: 'tender', id: 'tn-syn-gov', ref: 'SYN-TENDER-GOV' },
    invoices: [{ period: M, amount: 100_000, at: myt('2026-11-01', '09:00'), by: 'Synthetic', hand: null, email: null, portal: null }],
  });
  const fd = await svc.user('u-fd');
  await svc.setSiteCostRates(fd, { rates: { uniform: 0, equipment: 0, transport_foreign: 0 }, reason: 'Synthetic rates for the test' });
  await svc.setSiteOverheadRates(fd, {
    rates: { hqAdminPct: 0, badDebtPct: 0, financingPct: 0 },
    reason: 'Synthetic overhead rates for the test',
  });
  const marketing = ds.users
    .filter((u) => u.department === 'marketing' && u.role === 'pwvsb_officer' && !u.integration)
    .map((u) => u.id)
    .sort();
  return { ds, store, svc, fd, site, marketing };
}
const teamOf = async (svc: PrimaService, who: Awaited<ReturnType<PrimaService['user']>>, siteId: string, month = M) =>
  (await svc.sitePnl(who, month)).team.find((x) => x.siteId === siteId)!;

describe('government sites in the team award (28 Nov 2026)', () => {
  it('pays government sites half the private rate', () => {
    const priv = teamCommissionPolicy();
    const gov = teamCommissionPolicy('government');
    expect(gov.tiers.map((t) => t.rate)).toEqual([0.01, 0.02, 0.03, 0.04, 0.05]);
    expect(gov.grossHurdle).toBe(priv.grossHurdle);
    expect(gov.netHurdle).toBe(priv.netHurdle);
    const x = { revenue: 100_000, grossProfit: 25_000, netProfit: 15_000, complete: true };
    expect(teamPool(x, priv).pool).toBe(900);
    expect(teamPool(x, gov).pool).toBe(450);
  });

  it('puts a government site in the award at the government rate', async () => {
    const { svc, fd, site } = await govSite();
    const t = await teamOf(svc, fd, site.id);
    expect(t.status).toBe('held');
    // A high margin site: the private top tier is 10%, the government one 5%.
    expect(t.pool.netPct).toBeGreaterThan(18);
    expect(t.pool.rate).toBe(0.05);
    // Paid on net profit above the baseline (the 10% gate until the site has 3 closed months).
    expect(t.pool.baselinePct).toBe(10);
    expect(t.pool.pool).toBeCloseTo(Math.floor(t.pool.improvement! * 0.05 * 100) / 100, 2);
  });

  it('suggests the Marketing department and records its credit for 3 service months, the OGM recording it', async () => {
    const { svc, fd, site, marketing } = await govSite();
    expect((await teamOf(svc, fd, site.id)).creditSuggestion).toMatchObject({ marketingDept: true, startMonth: '2026-09' });
    // The Operations Director heads private sites only: not this government site.
    const od = (await svc.store.list('users')).find((u) => u.opsTier === 'ops_director')!;
    await expect(
      svc.recordSiteTeamMark(od, {
        siteId: site.id,
        kind: 'credit',
        month: M,
        reason: 'Won through the Marketing desk',
        marketingDept: true,
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const ogm = await svc.user('u-ogm');
    await svc.recordSiteTeamMark(ogm, {
      siteId: site.id,
      kind: 'credit',
      month: M,
      reason: 'Won through the Marketing desk',
      marketingDept: true,
    });
    const t = await teamOf(svc, fd, site.id);
    expect(t.hasCredit).toBe(true);
    expect(t.credit).toMatchObject({ from: '2026-09', months: 3, marketingDept: { tenderRef: 'SYN-TENDER-GOV' } });
    // Everyone in Marketing shares the 20% equally, not only who logged hours on the bid.
    const mkt = t.allocation.allocations.find((a) => a.role === 'marketing')!;
    expect(mkt.people.map((p) => p.personId).sort()).toEqual(marketing);
    expect(new Set(mkt.people.map((p) => p.weight))).toEqual(new Set([1]));
    expect(t.creditNote).toMatch(/Marketing department/);
  });

  it('ends the government credit after 3 service months', async () => {
    const { svc, fd, site } = await govSite({ contractStart: '2026-07-01' });
    const ogm = await svc.user('u-ogm');
    await svc.recordSiteTeamMark(ogm, {
      siteId: site.id,
      kind: 'credit',
      month: M,
      reason: 'Won through the Marketing desk',
      marketingDept: true,
    });
    // July, August, September: October is the 4th service month.
    const t = await teamOf(svc, fd, site.id);
    expect(t.hasCredit).toBe(false);
    expect(t.creditNote).toMatch(/0\/50\/30\/20/);
  });

  it('refuses a Marketing department credit when the client did not come from a won Marketing tender, or on a private site', async () => {
    const { svc, store, site } = await govSite();
    const ogm = await svc.user('u-ogm');
    await store.update('tenders', 'tn-syn-gov', {
      outcome: { status: 'lost', userId: 'u-mkt-mgr', by: 'Marketing Manager (mock)', at: NOW },
    } as never);
    await expect(
      svc.recordSiteTeamMark(ogm, {
        siteId: site.id,
        kind: 'credit',
        month: M,
        reason: 'Won through the Marketing desk',
        marketingDept: true,
      }),
    ).rejects.toThrow(/won Marketing desk tender/);
    await store.update('tenders', 'tn-syn-gov', {
      outcome: { status: 'won', userId: 'u-mkt-mgr', by: 'Marketing Manager (mock)', at: NOW },
    } as never);
    await store.update('sites', site.id, { sector: 'private' });
    const coo = (await store.list('users')).find((u) => u.opsTier === 'coo')!;
    await expect(
      svc.recordSiteTeamMark(coo, {
        siteId: site.id,
        kind: 'credit',
        month: M,
        reason: 'Won through the Marketing desk',
        marketingDept: true,
      }),
    ).rejects.toThrow(/government sites/);
  });

  it('freezes the Marketing department of the month when Finance closes it', async () => {
    const { svc, store, fd, site, marketing } = await govSite();
    const ogm = await svc.user('u-ogm');
    await svc.recordSiteTeamMark(ogm, {
      siteId: site.id,
      kind: 'credit',
      month: M,
      reason: 'Won through the Marketing desk',
      marketingDept: true,
    });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    // Someone joins Marketing after the close: October's share does not move.
    const mgr = await svc.user('u-mkt-mgr');
    await store.insert('users', { ...mgr, id: 'u-mkt-new', name: 'New Tender Executive (mock)', marketingRole: 'executive' });
    const mkt = (await teamOf(svc, fd, site.id)).allocation.allocations.find((a) => a.role === 'marketing')!;
    expect(mkt.people.map((p) => p.personId).sort()).toEqual(marketing);
  });
});
