import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  PrimaService,
  amountsFromLearnt,
  formulaOtRate,
  generateDataset,
  learnJaPay,
  learntChanges,
  learntVsFormula,
  myt,
  standardGuardAmounts,
  type JaPayLearnLine,
  type JaRecord,
} from '../src';

// Guard pay learnt from JA's salary file (Fauzan, 2 Dec 2026: "Calculate guard pay to learn it from uploaded ja document
// monthly"). Synthetic guards and amounts only.
const line = (n: number, over: Partial<JaPayLearnLine> = {}): JaPayLearnLine => ({
  personId: `p${n}`,
  staffNo: `SYN${n}`,
  name: `Guard ${n}`,
  siteId: 's1',
  basic: 1800,
  otHours: 60,
  otPay: 60 * 15.6,
  allowances: 150,
  ...over,
});

describe("learning a site's pay from JA's lines", () => {
  it('takes the basic, overtime rate and allowances most guards get, and lists who does not fit', () => {
    const p = learnJaPay([line(1), line(2), line(3), line(4, { basic: 900 }), line(5, { otPay: 60 * 13 }), line(6, { allowances: 0 })]);
    expect(p.guards).toBe(6);
    expect(p.basic).toEqual({ value: 1800, fits: 5, of: 6 });
    expect(p.otRate).toEqual({ value: 15.6, fits: 5, of: 6 });
    expect(p.allowances).toEqual({ value: 150, fits: 5, of: 6 });
    expect(p.outliers.map((o) => o.staffNo)).toEqual(['SYN4', 'SYN5', 'SYN6']);
    expect(p.outliers[0].why[0]).toMatch(/part month/);
  });

  it("gives no overtime rate when JA's file has no overtime hours (the Monthly Salary Type 2 report)", () => {
    const p = learnJaPay([line(1, { otHours: 0 }), line(2, { otHours: 0 })]);
    expect(p.otRate).toBeNull();
    expect(amountsFromLearnt(standardGuardAmounts(2), p).notes.join(' ')).toMatch(/no overtime hours/);
  });

  it('compares with the formula and last month, and makes formula amounts within the law', () => {
    const std = standardGuardAmounts(2);
    expect(formulaOtRate(std)).toBe(13.08); // 1700 / 26 / 7.5 = 8.72 an hour, x 1.5
    const p = learnJaPay([line(1), line(2)]);
    expect(learntVsFormula(p, std)).toHaveLength(3);
    expect(learntVsFormula(p, null)).toEqual(['No pay formula is set for this site yet.']);
    expect(learntChanges(p, learnJaPay([line(1, { basic: 1700 }), line(2, { basic: 1700 })]))).toEqual([
      'Basic RM1700.00 last month, RM1800.00 now.',
    ]);
    const made = amountsFromLearnt(std, p);
    expect(made.amounts.basicMonthly).toBe(1800);
    expect(made.amounts.otRateBase).toBe('fixed'); // 15.60 is above the statutory 1800/26/7.5 x 1.5 = 13.85
    expect(formulaOtRate(made.amounts)).toBe(15.6);
    expect(made.amounts.fixedAllowances).toEqual([{ label: 'Allowances (as JA pays)', amount: 150 }]);
    expect(learntVsFormula(p, made.amounts)).toEqual([]);
    // A JA rate below the law is not copied: the law's rate is paid and said so.
    const low = amountsFromLearnt(std, learnJaPay([line(1, { basic: 1700, otPay: 60 * 10 })]));
    expect(low.amounts.otRateBase).toBe('statutory');
    expect(low.notes[0]).toMatch(/below the law/);
  });
});

describe('Pay learnt from JA on the pay formulas screen', () => {
  const setup = async () => {
    const ds = generateDataset({ today: '2026-12-02', now: myt('2026-12-02', '10:00') });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => myt('2026-12-02', '10:00'));
    const companyId = 'co-sasa';
    const site = (await store.list('sites', { companyId }))[0];
    // Guards with no clock-ins in November, so their work site is the site the line counts for.
    const clocked = new Set(
      (await store.list('attendance', { companyId })).filter((a) => a.clockIn?.startsWith('2026-11')).map((a) => a.personId),
    );
    const guards = (await store.list('people', { companyId: [companyId] }))
      .filter((p) => p.role === 'guard' && !clocked.has(p.id))
      .slice(0, 4);
    expect(guards).toHaveLength(4);
    let i = 0;
    for (const g of guards) {
      await store.update('people', g.id, { workSiteId: site.id });
      const basic = i++ === 3 ? 950 : 1800;
      const rec = {
        id: `ja:paySummary:${companyId}:upload:2026-11:${g.staffNo}`,
        companyId,
        dataset: 'paySummary',
        externalId: `upload:2026-11:${g.staffNo}`,
        sourceUpdatedAt: '2026-12-01T02:00:00.000Z',
        receivedAt: '2026-12-01T02:00:00.000Z',
        paySummary: {
          staffNo: g.staffNo,
          period: '2026-11',
          basic,
          otHours: 60,
          otPay: 936,
          allowances: 150,
          deductions: [],
          gross: basic + 936 + 150,
          net: basic + 936 + 150,
          paidOn: null,
        },
      } as unknown as JaRecord;
      await store.insert('jaRecords', rec);
    }
    return { svc, store, companyId, site };
  };

  it("shows ACT each site's learnt pay beside its formula, last month by default; others are refused", async () => {
    const { svc, companyId, site } = await setup();
    const r = await svc.jaPayLearn(await svc.user('u-audit'), { companyId });
    expect(r.month).toBe('2026-11');
    expect(r.guards).toBe(4);
    const s = r.sites.find((x) => x.siteId === site.id)!;
    expect(s.proposal.basic).toEqual({ value: 1800, fits: 3, of: 4 });
    expect(s.proposal.otRate!.value).toBe(15.6);
    expect(s.formula?.code).toMatch(/^STD-12H-R/);
    expect(s.differs.length).toBeGreaterThan(0);
    expect(r.director).toBe(true);
    await expect(svc.jaPayLearn(await svc.user('u-om-klang'), { companyId })).rejects.toBeInstanceOf(AccessDenied);
  });

  it('the ACT Director makes it the site formula with a reason; Prima changes nothing by itself', async () => {
    const { svc, store, companyId, site } = await setup();
    const before = (await store.list('payFormulas', {})).length;
    await svc.jaPayLearn(await svc.user('u-audit'), { companyId });
    expect((await store.list('payFormulas', {})).length).toBe(before);
    const director = await svc.user('u-audit');
    await expect(
      svc.jaPayLearnUse(director, { companyId, month: '2026-11', siteId: site.id, effectiveFrom: '2027-01', reason: 'short' }),
    ).rejects.toThrow(/10 characters/);
    const r = await svc.jaPayLearnUse(director, {
      companyId,
      month: '2026-11',
      siteId: site.id,
      effectiveFrom: '2027-01',
      reason: 'Synthetic: matches what JA pays this site',
    });
    expect(r.formula.status).toBe('live');
    expect(r.formula.amounts.basicMonthly).toBe(1800);
    expect(r.used).toBe(true);
    const at = await svc.payFormulaAt(director, { kind: 'guard_shift', siteId: site.id, month: '2027-01' });
    expect(at.formula?.code).toBe(r.formula.code);
    // An ACT auditor's is a draft for the Director, and is not put to use.
    const team = await svc.user('u-act-aud1');
    const d = await svc.jaPayLearnUse(team, {
      companyId,
      month: '2026-11',
      siteId: site.id,
      effectiveFrom: '2027-02',
      reason: 'Synthetic: prepared from the JA file',
    });
    expect(d.formula.status).toBe('draft');
    expect(d.used).toBe(false);
  });
});
