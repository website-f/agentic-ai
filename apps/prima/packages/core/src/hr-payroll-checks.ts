// HR Phase 3, slice 3D (Fauzan, 2 Nov 2026): minimum wage, staff overtime (off until HR sets it), statutory files.
import { minimumWageIn } from './minimum-wage';
import { RULES } from './rules';

/**
 * The minimum monthly wage in force for a pay month (YYYY-MM) or a day, for an employer with these yearly sales
 * (Budget 2027's RM2,000 binds only employers with RM50 million or more; unknown sales count as covered).
 */
export function minimumWageFor(on: string, sales?: number | null): number {
  return minimumWageIn(on.length === 7 ? `${on}-28` : on, sales);
}

/** How far a basic pay falls below the minimum wage (0 when it does not). */
export function minimumWageShort(basic: number | null | undefined, on: string, sales?: number | null): number {
  if (basic == null || basic <= 0) return 0;
  return Math.max(0, Math.round((minimumWageFor(on, sales) - basic) * 100) / 100);
}

export interface OvertimeRates {
  normal: number;
  restDay: number;
  publicHoliday: number;
}

export type OvertimeKind = 'normal' | 'restDay' | 'publicHoliday';

/** Employment Act s.60I: hourly rate = monthly basic / 26 / 8; overtime pay = hours x hourly x the rate for the day. */
export function overtimePay(basic: number, hours: number, kind: OvertimeKind, rates: OvertimeRates) {
  const r = RULES.staffOvertime.value;
  const hourly = Math.round((basic / r.daysDivisor / r.hoursPerDay) * 100) / 100;
  const amount = Math.round(hours * hourly * rates[kind] * 100) / 100;
  return { hourly, rate: rates[kind], amount, coveredByAct: basic <= r.eaWageCap };
}
