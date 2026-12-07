import { describe, expect, it } from 'vitest';
// quotation-cost sits in an import loop through finance-site-checks; loading the service first settles it.
import '../src/service';
import { DEFAULT_PAY_LAW, payFormulaLawCheck } from '../src/pay-formulas';
import { minimumWageIn, minimumWageLaw, minimumWageNote, quotationWage, salesLineOf, stepCovers } from '../src/minimum-wage';
import { quotationCostCheck } from '../src/quotation-cost';
import { minimumWageFor, minimumWageShort } from '../src/hr-payroll-checks';

// Fauzan, 6 Dec 2026: "New minimum wage is for 50 mil company only." Budget 2027: RM2,000 from June 2027 only for
// employers with yearly sales of RM50 million or more; smaller employers stay at RM1,700.
const BIG = 60_000_000;
const SMALL = 10_000_000;
const gazetted = { ...minimumWageLaw(), next: { ...minimumWageLaw().next!, gazetted: true } };

describe('minimum wage per company', () => {
  it('reads the rule: RM1,700 now, RM2,000 from 2027-06 for RM50 million sales, not yet gazetted', () => {
    expect(minimumWageLaw()).toEqual({ monthly: 1700, next: { amount: 2000, from: '2027-06', gazetted: false, salesAtLeast: 50_000_000 } });
    expect(DEFAULT_PAY_LAW.minimumWage).toBe(1700);
    expect(DEFAULT_PAY_LAW.nextMinimumWage).toEqual({ from: '2027-06', amount: 2000, gazetted: false, salesAtLeast: 50_000_000 });
  });

  it('covers only employers at or above the sales line; sales not recorded stay below', () => {
    const step = { salesAtLeast: 50_000_000 };
    expect(stepCovers(step, BIG)).toBe(true);
    expect(stepCovers(step, 50_000_000)).toBe(true);
    expect(stepCovers(step, SMALL)).toBe(false);
    expect(stepCovers(step, null)).toBe(false);
    expect(stepCovers({ salesAtLeast: null }, SMALL)).toBe(true);
  });

  it('a pay law saved before the line existed keeps the rule line; null means every employer', () => {
    expect(salesLineOf({})).toBe(50_000_000);
    expect(salesLineOf({ salesAtLeast: null })).toBeNull();
  });

  it('before gazette, every company pays RM1,700 (and RM1,500 before Feb 2025)', () => {
    expect(minimumWageFor('2027-07', BIG)).toBe(1700);
    expect(minimumWageFor('2027-07', SMALL)).toBe(1700);
    expect(minimumWageFor('2025-01')).toBe(1500);
    expect(minimumWageShort(1800, '2027-07', BIG)).toBe(0);
  });

  it('once gazetted, the large company pays RM2,000 and the small one stays at RM1,700', () => {
    expect(minimumWageIn('2027-07-15', BIG, { law: gazetted })).toBe(2000);
    expect(minimumWageIn('2027-07-15', null, { law: gazetted })).toBe(1700);
    expect(minimumWageIn('2027-07-15', SMALL, { law: gazetted })).toBe(1700);
    expect(minimumWageIn('2027-05-15', BIG, { law: gazetted })).toBe(1700);
  });

  it('notes the announced step only for companies it covers', () => {
    expect(minimumWageNote('2027-07', SMALL)).toBeNull();
    expect(minimumWageNote('2027-05', BIG)).toBeNull();
    expect(minimumWageNote('2027-07', BIG)).toMatch(/RM2,000 for employers with yearly sales of RM50 million or more/);
    expect(minimumWageNote('2027-07', null)).toBeNull();
    expect(minimumWageNote('2027-07', BIG, gazetted)).toBeNull();
  });

  it('prices a quotation on RM2,000 for a large company as soon as it is announced, RM1,700 for a small one', () => {
    expect(quotationWage('2026-12-06', BIG).monthly).toBe(2000);
    expect(quotationWage('2026-12-06', BIG).note).toMatch(/announced from 2027-06/);
    expect(quotationWage('2026-12-06', SMALL)).toEqual({ monthly: 1700, note: null });
    expect(quotationWage('2026-12-06', null)).toEqual({ monthly: 1700, note: null });
    const big = quotationCostCheck(
      { guards: 1, hoursPerDay: 12, ratePerGuard: 3000 },
      { uniform: 50, equipment: 20 },
      undefined,
      quotationWage('2026-12-06', BIG),
    );
    const small = quotationCostCheck(
      { guards: 1, hoursPerDay: 12, ratePerGuard: 3000 },
      { uniform: 50, equipment: 20 },
      undefined,
      quotationWage('2026-12-06', SMALL),
    );
    expect(big.lines[0].local).toBe(2000);
    expect(small.lines[0].local).toBe(1700);
    expect(big.perGuard.local).toBeGreaterThan(small.perGuard.local);
    expect(big.reasons.some((r) => /RM2,000/.test(r))).toBe(true);
  });

  it('the pay formula flag names the sales line for a large company; small or unrecorded companies are not flagged', () => {
    const a = {
      basicMonthly: 1800,
      normalHoursPerDay: 8,
      workDaysPerWeek: 6,
      otNormalRate: 1.5,
      otRestDayRate: 2,
      otPublicHolidayRate: 3,
      restDayDays: 1,
      publicHolidayDays: 2,
      fixedAllowances: [],
    } as never;
    expect(payFormulaLawCheck('staff_ot', a, '2027-07', DEFAULT_PAY_LAW, BIG).flags.join(' ')).toMatch(/RM50 million or more/);
    expect(payFormulaLawCheck('staff_ot', a, '2027-07').flags.join(' ')).not.toMatch(/minimum wage/);
    expect(payFormulaLawCheck('staff_ot', a, '2027-07', DEFAULT_PAY_LAW, SMALL).flags.join(' ')).not.toMatch(/minimum wage/);
  });
});
