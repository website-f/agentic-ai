// Budget 2027 tax changes (study round 4, Fauzan "Build both", 29 Nov 2026). Synthetic figures only.
import { describe, expect, it } from 'vitest';
import { CASH_NOT_DEDUCTIBLE, finCashNotDeductible, finDailyCashPersonCheck, pcbEstimate, residentTax, taxYear } from '../src';

describe('resident tax bands and relief by year of assessment', () => {
  it('keeps the YA 2023 bands to 2026 and uses the Budget 2027 bands and RM12,000 relief from 2027', () => {
    expect(taxYear(2026).relief).toBe(9000);
    expect(taxYear(2027).relief).toBe(12000);
    // RM120,000 chargeable: 19% and 25% before, 18% and 24% from 2027.
    expect(residentTax(120000, 2026)).toBe(14400);
    expect(residentTax(120000, 2027)).toBe(13900);
    // The 30% band starts above RM1 million from 2027 (was RM2 million).
    expect(residentTax(1_500_000, 2027) - residentTax(1_000_000, 2027)).toBeCloseTo(150000, 6);
    expect(residentTax(1_500_000, 2026) - residentTax(1_000_000, 2026)).toBeCloseTo(140000, 6);
  });

  it('gives a lower monthly PCB estimate in January 2027 than in December 2026 for the same pay', () => {
    const dec = pcbEstimate(10900, 1199, 42, '2026-12');
    const jan = pcbEstimate(10900, 1199, 42, '2027-01');
    expect(dec).toBeCloseTo(1146.88, 1); // unchanged for 2026
    expect(jan).toBeLessThan(dec);
    expect(pcbEstimate(10900, 1199, 42)).toBe(dec); // no wage month given: 2026 rules
  });
});

describe('cash salary from 2028 (Budget 2027 Appendix 14)', () => {
  const cashPerson = {
    id: 'p1',
    pay: 'cash',
    cash: {
      listed: { by: 'Director Office' },
      reason: 'no bank account',
      amount: 100,
      site: 'Site A',
      decision: { give: true, by: 'COO' },
    },
  } as unknown as Parameters<typeof finDailyCashPersonCheck>[0];

  it('warns only from 2028 and only for a company that is not an SME (or not yet set)', () => {
    expect(finCashNotDeductible('2027-12-31', false)).toBe(false);
    expect(finCashNotDeductible('2028-01-01', false)).toBe(true);
    expect(finCashNotDeductible('2028-01-01', null)).toBe(true);
    expect(finCashNotDeductible('2028-01-01', true)).toBe(false);
    expect(finDailyCashPersonCheck(cashPerson, { to: '2028-01-07', sme: false }).flags).toContain(CASH_NOT_DEDUCTIBLE);
    expect(finDailyCashPersonCheck(cashPerson, { to: '2028-01-07', sme: true }).flags).not.toContain(CASH_NOT_DEDUCTIBLE);
    expect(finDailyCashPersonCheck(cashPerson).problem).toBeNull();
  });
});
