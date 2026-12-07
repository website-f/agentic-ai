// One place for the minimum wage (retest of 6 Dec 2026, finding H1). Every check that needs the minimum wage (staff
// payslips, guard pay, pay formulas, job adverts, quotations and contract costs) asks here, so a new step reaches all
// of them at once.
//
// Fauzan, 6 Dec 2026: "New minimum wage is for 50 mil company only." Budget 2027 raises the minimum wage to RM2,000 a
// month from June 2027 for employers with yearly sales of RM50 million or more; smaller employers stay at RM1,700 for
// now. Each group company is its own employer, so the line is read from that company's own gross income as the
// Finance Director recorded it (Finance > tax size). Fauzan, 6 Dec 2026: "All company now still could not reach 50 mil.
// As we budget for next year. Still no company achive 50 mil yet", so a company counts in only once its recorded sales
// reach the line; with none recorded it stays at the lower rate.
import { RULES } from './rules';

export interface MinimumWageStep {
  /** RM a month. */
  amount: number;
  /** First pay month it applies to (YYYY-MM). */
  from: string;
  /** Only once gazetted does it bind; until then it is a flag (and quotations are priced on it). */
  gazetted: boolean;
  /** Employers with yearly sales below this keep the earlier rate (null: every employer). */
  salesAtLeast: number | null;
}

export interface MinimumWageLaw {
  /** The rate in force now. */
  monthly: number;
  /** The announced next step, if any. */
  next: MinimumWageStep | null;
}

const month = (on: string) => on.slice(0, 7);

/** The rule's own values (HR-MIN-WAGE). */
export function minimumWageLaw(): MinimumWageLaw {
  const r = RULES.minimumWage.value;
  return {
    monthly: r.monthly,
    next: r.next
      ? { amount: r.next.monthly, from: r.next.from.slice(0, 7), gazetted: r.next.gazetted, salesAtLeast: r.next.salesAtLeast }
      : null,
  };
}

/**
 * The sales line of a pay law's next step. A pay law version saved before the line existed (no salesAtLeast at all)
 * takes the rule's line; null means every employer.
 */
export function salesLineOf(next: { salesAtLeast?: number | null }): number | null {
  return next.salesAtLeast === undefined ? (minimumWageLaw().next?.salesAtLeast ?? null) : next.salesAtLeast;
}

/** Does the step cover an employer with these yearly sales? Sales not recorded count as below the line. */
export function stepCovers(step: Pick<MinimumWageStep, 'salesAtLeast'>, sales: number | null | undefined): boolean {
  return step.salesAtLeast == null || (sales != null && sales >= step.salesAtLeast);
}

/**
 * The minimum wage that binds an employer in a pay month (YYYY-MM or a date). `announced` also counts a step that is
 * announced but not yet gazetted (used for pricing, never for refusing pay).
 */
export function minimumWageIn(on: string, sales?: number | null, opts: { law?: MinimumWageLaw; announced?: boolean } = {}): number {
  const law = opts.law ?? minimumWageLaw();
  const r = RULES.minimumWage.value;
  const m = month(on);
  const base = `${m}-28` >= r.from || on >= r.from ? law.monthly : r.before;
  const n = law.next;
  return n && m >= n.from && (n.gazetted || opts.announced) && stepCovers(n, sales) ? n.amount : base;
}

/** A short note when an announced step will apply to this employer. */
export function minimumWageNote(on: string, sales?: number | null, law: MinimumWageLaw = minimumWageLaw()): string | null {
  const n = law.next;
  if (!n || month(on) < n.from || n.gazetted) return null;
  if (!stepCovers(n, sales)) return null;
  const line =
    n.salesAtLeast == null ? '' : ` for employers with yearly sales of RM${(n.salesAtLeast / 1e6).toLocaleString('en-MY')} million or more`;
  return `From ${n.from} the minimum wage is announced at RM${n.amount.toLocaleString('en-MY')}${line}. Raise the basic pay once it is gazetted.`;
}

/**
 * The wage a quotation is priced on: a contract quoted now often runs past an announced step, so a company the step
 * covers is priced on it as soon as it is announced. A company below the sales line is priced on the rate it pays.
 */
export function quotationWage(
  today: string,
  sales?: number | null,
  law: MinimumWageLaw = minimumWageLaw(),
): { monthly: number; note: string | null } {
  const now = minimumWageIn(today, sales, { law });
  const n = law.next;
  if (!n || !stepCovers(n, sales) || n.amount <= now) return { monthly: now, note: null };
  return {
    monthly: n.amount,
    note: `Priced on the RM${n.amount.toLocaleString('en-MY')} minimum wage announced from ${n.from}, which this company pays.`,
  };
}
