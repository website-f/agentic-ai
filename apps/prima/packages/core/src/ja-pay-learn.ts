import type { PayFormulaAmounts } from './pay-formulas';
import { ORP_DIVISOR } from './pay-formulas';
import type { Id } from './types';

/**
 * Guard pay learnt from JA's salary file (Fauzan, 2 Dec 2026: "Calculate guard pay to learn it from uploaded ja document
 * monthly"). Each month Prima reads the guard lines JA's salary file brought in, site by site, and proposes the pay
 * formula they follow: the basic most guards get, the overtime rate per hour (overtime pay / overtime hours, when JA
 * gives the hours) and the fixed allowances. It shows how many guards each figure fits, the guards who do not fit and
 * what moved since last month, beside the formula Prima uses for the site today.
 *
 * Prima never changes a formula by itself: the ACT Director (or the CEO) makes a proposal a formula for the site, with a
 * reason; an ACT team member's is a draft for the Director, as for any formula. The law check of the pay formulas still
 * refuses pay below the law.
 */

export interface JaPayLearnLine {
  personId: Id;
  staffNo: string;
  name: string;
  siteId: Id | null;
  basic: number;
  otHours: number;
  otPay: number;
  allowances: number;
}

export interface LearntFigure {
  value: number;
  /** Guards whose figure is this one (within a ringgit; overtime within 5 sen an hour). */
  fits: number;
  /** Guards the figure was read from. */
  of: number;
}

export interface JaPayProposal {
  guards: number;
  basic: LearntFigure | null;
  /** RM per overtime hour; null when JA's file gives no overtime hours for the site. */
  otRate: LearntFigure | null;
  allowances: LearntFigure | null;
  /** Guards who do not fit, with why (part month, other overtime rate, other allowances). */
  outliers: { staffNo: string; name: string; why: string[] }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The value most lines share, within a tolerance; a tie goes to the larger group, then the higher value. */
function common(values: number[], tol: number): LearntFigure | null {
  if (!values.length) return null;
  let best: LearntFigure | null = null;
  const seen = [...new Set(values.map(r2))].sort((a, b) => b - a);
  for (const v of seen) {
    const fits = values.filter((x) => Math.abs(x - v) <= tol).length;
    if (!best || fits > best.fits) best = { value: v, fits, of: values.length };
  }
  return best;
}

export function learnJaPay(lines: JaPayLearnLine[]): JaPayProposal {
  const basic = common(
    lines.filter((l) => l.basic > 0).map((l) => l.basic),
    1,
  );
  const withOt = lines.filter((l) => l.otHours > 0 && l.otPay > 0);
  const otRate = common(
    withOt.map((l) => l.otPay / l.otHours),
    0.05,
  );
  const allowances = common(
    lines.map((l) => l.allowances),
    1,
  );
  const outliers: JaPayProposal['outliers'] = [];
  for (const l of lines) {
    const why: string[] = [];
    if (basic && Math.abs(l.basic - basic.value) > 1)
      why.push(
        l.basic < basic.value
          ? `basic RM${l.basic.toFixed(2)}, less than RM${basic.value.toFixed(2)} (part month or unpaid days?)`
          : `basic RM${l.basic.toFixed(2)}, more than RM${basic.value.toFixed(2)}`,
      );
    if (otRate && l.otHours > 0 && l.otPay > 0 && Math.abs(l.otPay / l.otHours - otRate.value) > 0.05)
      why.push(`overtime RM${r2(l.otPay / l.otHours).toFixed(2)} an hour, not RM${otRate.value.toFixed(2)}`);
    if (allowances && Math.abs(l.allowances - allowances.value) > 1)
      why.push(`allowances RM${l.allowances.toFixed(2)}, not RM${allowances.value.toFixed(2)}`);
    if (why.length) outliers.push({ staffNo: l.staffNo, name: l.name, why });
  }
  return { guards: lines.length, basic, otRate, allowances, outliers: outliers.sort((a, b) => a.staffNo.localeCompare(b.staffNo)) };
}

/** The overtime rate per hour a formula pays on a normal working day (statutory base, or the fixed base when higher). */
export function formulaOtRate(a: PayFormulaAmounts, divisor = ORP_DIVISOR): number {
  const hours = a.normalHoursPerDay > 0 ? a.normalHoursPerDay : 8;
  let base = a.basicMonthly / divisor / hours;
  if (a.otRateBase === 'fixed' && a.otFixedBase && a.otFixedBase > base) base = a.otFixedBase;
  if (a.otRateRounding === 'exact') return r2(base * a.otNormalRate);
  return r2(r2(base) * a.otNormalRate);
}

export const formulaAllowances = (a: PayFormulaAmounts) => r2(a.fixedAllowances.reduce((n, x) => n + x.amount, 0));

/** Where the learnt figures differ from the formula in use (more than a ringgit; overtime more than 5 sen an hour). */
export function learntVsFormula(p: JaPayProposal, a: PayFormulaAmounts | null, divisor = ORP_DIVISOR): string[] {
  if (!a) return ['No pay formula is set for this site yet.'];
  const out: string[] = [];
  if (p.basic && Math.abs(p.basic.value - a.basicMonthly) > 1)
    out.push(`JA pays basic RM${p.basic.value.toFixed(2)}; the formula has RM${a.basicMonthly.toFixed(2)}.`);
  const rate = formulaOtRate(a, divisor);
  if (p.otRate && Math.abs(p.otRate.value - rate) > 0.05)
    out.push(`JA pays overtime at RM${p.otRate.value.toFixed(2)} an hour; the formula works out RM${rate.toFixed(2)}.`);
  const allow = formulaAllowances(a);
  if (p.allowances && Math.abs(p.allowances.value - allow) > 1)
    out.push(`JA pays allowances of RM${p.allowances.value.toFixed(2)}; the formula has RM${allow.toFixed(2)}.`);
  return out;
}

/** What moved since last month's file for the same site. */
export function learntChanges(now: JaPayProposal, before: JaPayProposal | null): string[] {
  if (!before) return [];
  const out: string[] = [];
  const cmp = (label: string, a: LearntFigure | null, b: LearntFigure | null, tol: number, unit = '') => {
    if (a && b && Math.abs(a.value - b.value) > tol)
      out.push(`${label} RM${b.value.toFixed(2)}${unit} last month, RM${a.value.toFixed(2)}${unit} now.`);
  };
  cmp('Basic', now.basic, before.basic, 1);
  cmp('Overtime', now.otRate, before.otRate, 0.05, ' an hour');
  cmp('Allowances', now.allowances, before.allowances, 1);
  if (before.guards && Math.abs(now.guards - before.guards) / before.guards >= 0.2)
    out.push(`${before.guards} guards last month, ${now.guards} now.`);
  return out;
}

/**
 * The formula amounts a proposal makes, on top of the site's formula today (or the standard one): the learnt basic,
 * the learnt overtime rate as a fixed base when it is above the statutory rate, and the learnt allowances as one line
 * when they differ. A learnt overtime rate below the statutory one is not used: the law's rate is paid.
 */
export function amountsFromLearnt(
  base: PayFormulaAmounts,
  p: JaPayProposal,
  divisor = ORP_DIVISOR,
): { amounts: PayFormulaAmounts; notes: string[] } {
  const a: PayFormulaAmounts = { ...base, fixedAllowances: base.fixedAllowances.map((x) => ({ ...x })) };
  const notes: string[] = [];
  if (p.basic) a.basicMonthly = p.basic.value;
  if (p.otRate) {
    const statutory = formulaOtRate({ ...a, otRateBase: 'statutory', otFixedBase: undefined }, divisor);
    if (p.otRate.value > statutory + 0.05) {
      a.otRateBase = 'fixed';
      a.otFixedBase = r2(p.otRate.value / a.otNormalRate);
    } else {
      a.otRateBase = 'statutory';
      delete a.otFixedBase;
      if (p.otRate.value < statutory - 0.05)
        notes.push(
          `JA's overtime rate RM${p.otRate.value.toFixed(2)} an hour is below the law's RM${statutory.toFixed(2)}; the formula pays the law's rate.`,
        );
    }
  } else notes.push("JA's file gives no overtime hours, so the overtime rate stays as the formula has it.");
  if (p.allowances && Math.abs(p.allowances.value - formulaAllowances(a)) > 1)
    a.fixedAllowances = p.allowances.value > 0 ? [{ label: 'Allowances (as JA pays)', amount: p.allowances.value }] : [];
  return { amounts: a, notes };
}
