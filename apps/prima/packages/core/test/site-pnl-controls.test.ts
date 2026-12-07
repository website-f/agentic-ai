import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  PrimaService,
  actSample,
  costSpikeFlags,
  generateDataset,
  myt,
  omFuelFlags,
  sitePnlEntryInMonth,
  type Contract,
  type SitePnlEntry,
  type SitePnlStatement,
} from '../src';

// Controls against cost bloating in the OM allowance (Fauzan, 28 Nov 2026: "some om will bloated the cost earlier to
// make sure profit stay in range and they take bloated cost for them"; decision card "Build all six"). Synthetic data.
const TODAY = '2026-11-12';
const NOW = myt(TODAY, '10:00');
const M = '2026-10';

async function siteSetup(opts: { contractStart?: string; sector?: 'private' | 'government' } = {}) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const branches = new Map(ds.branches.map((b) => [b.id, b.state]));
  const site = ds.sites.find(
    (s) => s.sector === 'government' && ['Selangor', 'Kuala Lumpur'].includes(s.state ?? branches.get(s.branchId) ?? ''),
  )!;
  if (site.branchId) await store.update('branches', site.branchId, { agreements: [] });
  if (opts.sector === 'private') await store.update('sites', site.id, { sector: 'private' });
  for (const c of ds.contracts.filter((c) => c.siteIds.includes(site.id)))
    await store.update('contracts', c.id, { siteIds: c.siteIds.filter((x) => x !== site.id) });
  for (const a of ds.clientAccounts.filter((a) => a.siteIds.includes(site.id)))
    await store.update('clientAccounts', a.id, { siteIds: a.siteIds.filter((x) => x !== site.id) });
  const base = ds.contracts[0];
  const start = opts.contractStart ?? '2026-01-01';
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
    managementFees:
      opts.sector === 'private'
        ? { sasateam: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-2', by: 'Synthetic', at: NOW } }
        : { goodwill: { kind: 'percent', value: 10, agreementRef: 'SYN-MA-1', by: 'Synthetic', at: NOW } },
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

const entry = (over: Partial<SitePnlEntry>): SitePnlEntry => ({
  id: 'e1',
  companyId: 'c',
  siteId: 's',
  month: '2026-09',
  kind: 'equipment',
  amount: 2400,
  ref: 'PV-1',
  reason: 'Synthetic purchase',
  reverses: null,
  by: 'x',
  byId: 'x',
  at: NOW,
  ...over,
});
const stmt = (siteId: string, lines: Record<string, number>, hours = 1000, contracted = 1000): SitePnlStatement =>
  ({
    siteId,
    companyId: 'c',
    siteName: siteId,
    companyName: 'C',
    state: null,
    month: M,
    guards: 1,
    clockedHours: hours,
    contractedHours: contracted,
    income: { lines: [], total: 100_000 },
    directCosts: { lines: Object.entries(lines).map(([label, amount]) => ({ label, amount })), total: 0 },
    grossProfit: 0,
    overhead: { lines: [], total: 0 },
    netProfit: 0,
    marginPct: 0,
    complete: true,
    missing: [],
    notes: [],
    entries: [],
    closed: null,
    basis: '',
  }) as unknown as SitePnlStatement;

describe('cost-bloating controls (28 Nov 2026)', () => {
  it('spreads a one-off site purchase over RM2,000 over 12 months, and keeps a small one in its month', () => {
    const big = entry({});
    expect(sitePnlEntryInMonth(big, '2026-09')).toBe(200);
    expect(sitePnlEntryInMonth(big, '2027-08')).toBe(200);
    expect(sitePnlEntryInMonth(big, '2027-09')).toBe(0);
    const odd = entry({ amount: 2500 });
    const sum = Array.from({ length: 12 }, (_, i) =>
      sitePnlEntryInMonth(odd, `${2026 + Math.floor((8 + i) / 12)}-${String(((8 + i) % 12) + 1).padStart(2, '0')}`),
    ).reduce((n, x) => n + x, 0);
    expect(Math.round(sum * 100) / 100).toBe(2500);
    const small = entry({ amount: 1500 });
    expect(sitePnlEntryInMonth(small, '2026-09')).toBe(1500);
    expect(sitePnlEntryInMonth(small, '2026-10')).toBe(0);
    // A client deduction is never spread.
    expect(sitePnlEntryInMonth(entry({ kind: 'client_deduction', amount: 5000 }), '2026-10')).toBe(0);
  });

  it("flags a cost line against the site's own months, similar sites, and hours over the contract", () => {
    const now = stmt('a', { 'Site supplies': 3000 }, 1300, 1000);
    const hist = [stmt('a', { 'Site supplies': 1000 }), stmt('a', { 'Site supplies': 1200 })];
    const peers = ['p1', 'p2', 'p3'].map((id) => stmt(id, { 'Site supplies': 1000 }));
    const f = costSpikeFlags(now, hist, peers);
    expect(f.map((x) => x.key).sort()).toEqual(['hours', 'own:Site supplies', 'peers:Site supplies']);
    // Within 20%, or under RM500 more, nothing.
    expect(costSpikeFlags(stmt('a', { 'Site supplies': 1150 }), hist, peers)).toEqual([]);
    // Too few similar sites: no peer comparison.
    expect(costSpikeFlags(now, [], peers.slice(0, 2)).map((x) => x.key)).toEqual(['hours']);
  });

  it('flags an OM whose own fuel per site-day is well above the other OMs', () => {
    const f = omFuelFlags([
      { userId: 'a', name: 'A', fuel: 3000, days: 30 },
      { userId: 'b', name: 'B', fuel: 900, days: 30 },
      { userId: 'c', name: 'C', fuel: 1000, days: 30 },
      { userId: 'd', name: 'D', fuel: 1100, days: 30 },
    ]);
    expect([...f.keys()]).toEqual(['a']);
  });

  it('samples every flagged site and at least one more at random for ACT', () => {
    const s = actSample(['a', 'b', 'c', 'd'], new Set(['b']), () => 0);
    expect(s).toEqual([
      { siteId: 'b', why: 'flagged' },
      { siteId: 'a', why: 'random' },
    ]);
  });

  it('takes a site purchase only against a received Procurement purchase order, never above its amount', async () => {
    const { svc, store, fd, site } = await siteSetup({ sector: 'private' });
    const add = (amount: number, poRef?: string) =>
      svc.addSitePnlEntry(fd, {
        siteId: site.id,
        month: M,
        kind: 'supplies',
        amount,
        ref: 'PV-SYN-1',
        reason: 'Site supplies for October',
        poRef,
      });
    await expect(add(500)).rejects.toThrow(/purchase order/);
    await expect(add(500, 'PO-NONE')).rejects.toThrow(/No Procurement purchase order/);
    const base = (await store.list('purRequests'))[0];
    await store.insert('purRequests', {
      ...(base ?? {}),
      id: 'pur-syn',
      companyId: site.companyId,
      ref: 'PR-SYN',
      status: 'ordered',
      grn: null,
      po: { ref: 'PO-SYN-1', by: 'x', at: NOW, amount: 800 },
    } as never);
    await expect(add(500, 'PO-SYN-1')).rejects.toThrow(/no goods received/);
    await store.update('purRequests', 'pur-syn', { status: 'received' } as never);
    const e = await add(500, 'po syn 1');
    expect(e.poRef).toBe('PO-SYN-1');
    await expect(add(400, 'PO-SYN-1')).rejects.toThrow(/already entered/);
    // A client deduction needs no purchase order.
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'client_deduction',
      amount: 100,
      ref: 'CN-SYN-1',
      reason: 'Client penalty for October',
    });
  });

  it('freezes cost flags at the close, holds the award until the head clears them, and never lets the OM clear', async () => {
    const { svc, store, fd, site } = await siteSetup({ sector: 'private' });
    // September closed with no site supplies; October has RM1,800 of them (under the spread limit): a spike.
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: '2026-09',
      reason: 'September books closed in SQL Account',
    });
    const base = (await store.list('purRequests'))[0];
    await store.insert('purRequests', {
      ...(base ?? {}),
      id: 'pur-syn',
      companyId: site.companyId,
      ref: 'PR-SYN',
      status: 'received',
      po: { ref: 'PO-SYN-2', by: 'x', at: NOW, amount: 1800 },
    } as never);
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: M,
      kind: 'supplies',
      amount: 1800,
      ref: 'PV-SYN-2',
      reason: 'Site supplies for October',
      poRef: 'PO-SYN-2',
    });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    let t = await teamOf(svc, fd, site.id);
    expect(t.costFlags.map((f) => f.key)).toContain('own:Site supplies');
    expect(t.actSampled).toBe('flagged');
    expect(t.pool.pool).toBeGreaterThan(0);
    expect(t.held.some((h) => h.startsWith('Cost check: Site supplies'))).toBe(true);
    // The OM sees no cost flags and cannot clear them; nor can the OGM on a private site.
    const om = await svc.user('u-om-klang');
    expect((await teamOf(svc, om, site.id)).costFlags).toEqual([]);
    await expect(svc.clearSiteCostFlags(om, { siteId: site.id, month: M, reason: 'I looked into it myself' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    await expect(
      svc.clearSiteCostFlags(await svc.user('u-ogm'), { siteId: site.id, month: M, reason: 'Looked at the supplies invoice' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const od = (await store.list('users')).find((u) => u.opsTier === 'ops_director')!;
    await svc.clearSiteCostFlags(od, { siteId: site.id, month: M, reason: 'New site signage the client asked for in writing' });
    t = await teamOf(svc, fd, site.id);
    expect(t.held.some((h) => h.startsWith('Cost check:'))).toBe(false);
    expect(t.costFlags.every((f) => f.cleared)).toBe(true);
  });

  it('lets only ACT record a cost check, recovers the award from later awards and bars the OM on the site for 3 months', async () => {
    const { svc, store, fd, site } = await siteSetup({ sector: 'private' });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const oct = await teamOf(svc, fd, site.id);
    const omAward = oct.allocation.allocations.find((a) => a.role === 'om')!.people.find((p) => p.personId === 'u-om-klang')?.amount ?? 0;
    expect(omAward).toBeGreaterThan(0);
    await expect(
      svc.recordActCostCheck(fd, { siteId: site.id, month: M, result: 'clear', reason: 'Finance tries to clear it' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const actUser = await svc.user('u-act-mgr');
    await expect(
      svc.recordActCostCheck(actUser, { siteId: site.id, month: '2026-11', result: 'clear', reason: 'November is still open' }),
    ).rejects.toThrow(/not closed/);
    await svc.recordActCostCheck(actUser, {
      siteId: site.id,
      month: M,
      result: 'bloated',
      bloatedRm: 4000,
      reason: 'Repairs invoice from a related supplier, no work done',
    });
    const finding = (await teamOf(svc, fd, site.id)).actFinding!;
    expect(finding.result).toBe('bloated');
    expect(finding.people).toEqual([{ id: 'u-om-klang', name: expect.any(String), recover: omAward }]);
    // November (the month of the finding) is in the ban: the OM gets nothing on the site, the share stays with the company.
    const nov = await teamOf(svc, fd, site.id, '2026-11');
    const novOm = nov.allocation.allocations.find((a) => a.role === 'om')!.people.find((p) => p.personId === 'u-om-klang');
    expect(novOm?.amount ?? 0).toBe(0);
    if (nov.pool.pool > 0) expect(nov.notes.join(' ')).toMatch(/ACT found bloated costs/);
    // The OM's October total now shows the finding; ACT sees the site in its list.
    const view = await svc.sitePnl(actUser, M);
    expect(view.canActCheck).toBe(true);
    expect(view.actChecks.length).toBeGreaterThan(0);
  });
  it("takes what an OM owes from an ACT finding out of their next closed month's award", async () => {
    const { svc, store, fd, site } = await siteSetup({ sector: 'private' });
    // The OM covered the site from August.
    for (const g of (await store.list('grants')).filter((g) => g.userId === 'u-om-klang'))
      await store.update('grants', g.id, { validFrom: '2026-08-01' });
    for (let d = 1; d <= 27; d++) {
      const day = `2026-09-${String(d).padStart(2, '0')}`;
      const a = (await store.list('attendance')).find((x) => x.id === `att-gov-${d}`)!;
      await store.insert('attendance', { ...a, id: `att-sep-${d}`, clockIn: myt(day, '07:00'), clockOut: myt(day, '19:00') });
    }
    const acct = await store.get('clientAccounts', 'ca-syn-gov');
    await store.update('clientAccounts', 'ca-syn-gov', { invoices: [...acct!.invoices!, { ...acct!.invoices![0], period: '2026-09' }] });
    const grp = await store.get('finStatus', 'fin-pwvsb');
    const h = grp!.siteOverheadRates!.history;
    await store.update('finStatus', 'fin-pwvsb', { siteOverheadRates: { history: [...h, { ...h[0], from: '2026-07' }] } });
    await svc.addSitePnlEntry(fd, {
      siteId: site.id,
      month: '2026-09',
      kind: 'patrol',
      amount: 1200,
      ref: 'JV-OM-09',
      reason: 'OM pay for September paid outside Prima',
    });
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: '2026-09',
      reason: 'September books closed in SQL Account',
    });
    const sep =
      (await teamOf(svc, fd, site.id, '2026-09')).allocation.allocations
        .find((a) => a.role === 'om')!
        .people.find((p) => p.personId === 'u-om-klang')?.amount ?? 0;
    const actUser = await svc.user('u-act-mgr');
    await svc.recordActCostCheck(actUser, {
      siteId: site.id,
      month: '2026-09',
      result: 'bloated',
      bloatedRm: 1500,
      reason: 'Fuel claims for trips not made in September',
    });
    const before = (await svc.sitePnl(fd, M)).oms.find((o) => o.userId === 'u-om-klang')!;
    await svc.closeSitePnlMonth(fd, {
      outstandingChecked: true,
      companyId: site.companyId,
      month: M,
      reason: 'October books closed in SQL Account',
    });
    const close = (await store.list('sitePnlCloses')).find((c) => c.companyId === site.companyId && c.month === M && c.state === 'closed')!;
    const took = close.recoveries?.find((x) => x.personId === 'u-om-klang')?.amount ?? 0;
    expect(sep).toBeGreaterThan(0);
    expect(took).toBeGreaterThan(0);
    expect(took).toBeLessThanOrEqual(sep);
    const after = (await svc.sitePnl(fd, M)).oms.find((o) => o.userId === 'u-om-klang')!;
    expect(after.recovered).toBe(took);
    expect(before.recovered).toBe(took);
  });
});
