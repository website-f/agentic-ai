import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, jaNumberResolver, myt, type ClockNumbers } from '../src';

// Plan step 3 (Fauzan, 2 Dec 2026): JA imports find a guard by the confirmed JA number in the guard's numbers file.
// Synthetic data only.
const TODAY = '2026-11-23';
const NOW = myt(TODAY, '10:00');
const entry = (value: string, checked = true) => ({
  value,
  how: 'person' as const,
  checked,
  why: 'keyed in',
  by: 'Test',
  byId: 'u-test',
  at: NOW,
});
const file = (personId: string, ja: string, checked = true): ClockNumbers => ({
  id: personId,
  companyId: 'co-sasa',
  personId,
  numbers: { ja: entry(ja, checked) },
  history: [],
});

describe('jaNumberResolver', () => {
  const people = [
    { id: 'p1', staffNo: 'SASA-0001' },
    { id: 'p2', staffNo: 'SASA-0002' },
    { id: 'p3', staffNo: 'SASA-0003' },
  ];

  it("tries Prima's staff number first, then a confirmed JA number (spaces and capitals ignored)", () => {
    const find = jaNumberResolver(people, [file('p2', 'ja-777')]);
    expect(find(' sasa-0001 ')).toMatchObject({ person: { id: 'p1' }, via: 'staff' });
    expect(find('JA777')).toMatchObject({ person: { id: 'p2' }, via: 'ja' });
  });

  it('never uses a suggested number, never guesses between two guards, and says why', () => {
    const find = jaNumberResolver(people, [file('p1', 'JA-500', false), file('p2', 'JA-600'), file('p3', 'ja 600')]);
    expect(find('JA-500')).toEqual({ person: null, reason: "JA number not confirmed in the guard's numbers file" });
    expect(find('JA-600').person).toBeNull();
    expect((find('JA-600') as { reason: string }).reason).toMatch(/more than one guard/);
    expect((find('XYZ') as { reason: string }).reason).toMatch(/no guard with this staff number or JA number/);
    expect((find('') as { reason: string }).reason).toBe('staff number missing');
  });

  it("flags, never assigns, a number that is one guard's staff number and another guard's JA number", () => {
    // Two dummy guards that collide: p2's JA number is p1's Prima staff number.
    const find = jaNumberResolver(people, [file('p2', 'SASA-0001')]);
    const r = find('SASA-0001');
    expect(r.person).toBeNull();
    expect((r as { reason: string }).reason).toMatch(/staff number and another guard's JA number/);
    // An only-suggested JA number collides too; a guard whose own JA number equals their staff number is fine.
    expect(jaNumberResolver(people, [file('p2', 'sasa 0001', false)])('SASA-0001').person).toBeNull();
    expect(jaNumberResolver(people, [file('p1', 'SASA-0001')])('SASA-0001')).toMatchObject({ person: { id: 'p1' }, via: 'staff' });
    expect(find('SASA-0002')).toMatchObject({ person: { id: 'p2' }, via: 'staff' });
  });

  it("ignores a numbers file of a guard outside the company's people", () => {
    const find = jaNumberResolver(people, [file('p-other', 'JA-1')]);
    expect(find('JA-1').person).toBeNull();
  });
});

describe('JA salary and roster uploads by JA number', () => {
  async function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const sites = (await store.list('sites', { companyId: ['co-sasa'] })).filter((s) => s.sector !== 'government');
    const posts = await store.list('posts', { companyId: ['co-sasa'] });
    const site = sites.find((s) => posts.filter((p) => p.siteId === s.id).length === 1)!;
    const guards = (await store.list('people', { companyId: ['co-sasa'] })).filter((p) => p.role !== 'office' && p.status === 'active');
    ds.clockNumbers.push(file(guards[0].id, 'JA-90001'), file(guards[1].id, 'JA-90002', false));
    return { ds, svc, site, guards, cm: await svc.user('u-cm-sasa') };
  }

  it("keeps Prima's staff number for a line sent with the guard's JA number, and refuses a suggested one", async () => {
    const { svc, guards, cm, ds } = await setup();
    const r = await svc.jaUploadPay(cm, {
      companyId: 'co-sasa',
      period: '2026-10',
      fileName: 'oct.csv',
      rows: [
        { staffNo: 'ja90001', basic: '1700', gross: '1700', net: '1700' },
        { staffNo: 'JA-90002', basic: '1700', gross: '1700', net: '1700' },
        { staffNo: guards[0].staffNo, basic: '1700', gross: '1700', net: '1700' },
      ],
    });
    expect(r.accepted).toBe(1);
    expect(r.byJaNumber).toBe(1);
    expect(r.rejected.map((x) => [x.line, x.staffNo])).toEqual([
      [3, 'JA-90002'],
      [4, guards[0].staffNo.toUpperCase()],
    ]);
    expect(r.rejected[0].reason).toMatch(/not confirmed/);
    expect(r.rejected[1].reason).toMatch(/same guard appears twice/);
    const kept = ds.jaRecords.find((x) => x.id === 'ja:paySummary:co-sasa:upload:2026-10:' + guards[0].staffNo.trim().toUpperCase());
    expect(kept?.paySummary?.staffNo).toBe(guards[0].staffNo.trim().toUpperCase());
  });

  it("a JA salary row whose number is one guard's staff number and another's JA number is flagged, not paid to either", async () => {
    const { svc, guards, cm, ds } = await setup();
    ds.clockNumbers.push(file(guards[2].id, guards[3].staffNo));
    const r = await svc.jaUploadPay(cm, {
      companyId: 'co-sasa',
      period: '2026-10',
      fileName: 'oct.csv',
      rows: [{ staffNo: guards[3].staffNo, basic: '1700', gross: '1700', net: '1700' }],
    });
    expect(r.accepted).toBe(0);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].reason).toMatch(/another guard's JA number/);
    expect(ds.jaRecords.some((x) => x.id.startsWith('ja:paySummary:co-sasa:upload:2026-10:'))).toBe(false);
  });

  it('publishes a roster line sent with the JA number for that guard', async () => {
    const { svc, site, guards, cm } = await setup();
    const day = '2026-11-25';
    const r = await svc.jaUploadRoster(cm, {
      siteId: site.id,
      month: '2026-11',
      fileName: 'nov.csv',
      rows: [{ staffNo: 'JA-90001', date: day, start: '07:00', end: '19:00', post: '' }],
    });
    expect(r.published).toBe(1);
    expect(r.byJaNumber).toBe(1);
    expect(r.rejected).toEqual([]);
    const shifts = await svc.store.list('shifts', { companyId: ['co-sasa'] });
    expect(shifts.some((s) => s.id.startsWith(`jaroster:${site.id}:${day}:${guards[0].id}`))).toBe(true);
  });
});

describe('JA feed and JA history import by JA number', () => {
  it("the live feed's pay line keeps Prima's staff number with the JA number beside it", async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const g = (await store.list('people', { companyId: ['co-sasa'] })).find((p) => p.role !== 'office' && p.status === 'active')!;
    ds.clockNumbers.push(file(g.id, 'JA-41'));
    const sasa = (await store.list('companies', {})).find((c) => c.id === 'co-sasa')!;
    const feed = await svc.user('u-ja-sync');
    const r = await svc.jaIngest(feed, 'paySummary', [
      {
        externalId: 'ps-1',
        company: sasa.code,
        updatedAt: NOW,
        staffNo: 'JA-41',
        period: '2026-10',
        basic: 1700,
        otHours: 0,
        otPay: 0,
        gross: 1700,
        net: 1700,
        deductions: [],
      },
    ]);
    expect(r.rejected).toEqual([]);
    const rec = ds.jaRecords.find((x) => x.id === 'ja:paySummary:co-sasa:ps-1')!;
    expect(rec.paySummary!.staffNo).toBe(g.staffNo.trim().toUpperCase());
    expect(rec.paySummary!.jaNo).toBe('JA-41');
  });

  it("a staged JA history file compares the guard under Prima's staff number", async () => {
    const ds = generateDataset({ today: '2026-11-05', now: '2026-11-05T10:00:00+08:00' });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => '2026-11-05T10:00:00+08:00');
    const g = (await store.list('people', { companyId: ['co-arsh'] })).find((p) => p.role !== 'office' && p.status === 'active')!;
    ds.clockNumbers.push({ ...file(g.id, 'JA-77'), companyId: 'co-arsh' });
    const staged = await svc.jaImportStage(await svc.user('u-act-aud1'), {
      companyId: 'co-arsh',
      kind: 'payslips',
      from: '2026-10-01',
      to: '2026-10-31',
      fileName: 'arsh-payslips.csv',
      rows: [{ staffNo: 'JA-77', period: '2026-10', gross: 1700, net: 1500, epf: 187, socso: 9, eis: 3.4, pcb: 0 }],
    });
    expect(staged.byJaNumber).toBe(1);
    expect(staged.unknownStaff).toBe(0);
  });
});
