/**
 * My HR (Fitri, 1 Dec 2026: "each user login have directory on their HR related thing like they can see their
 * payslips, clock in records, contributions"). Pure helpers for the staff member's own payslips, their contributions
 * by month and year to date, and HR's record of each submission to KWSP, PERKESO and LHDN.
 *
 * Prima never submits to KWSP, PERKESO or LHDN and never pays them: HR submits on each portal and records the portal's
 * reference on the pay run (StaffPayRun.filings). The 15th of the month after the pay month is the statutory due date
 * for EPF, SOCSO, EIS and PCB; it is shown as guidance.
 */
import type { Id, IsoDate, StaffClock, StaffClockFlag, StaffPayFiling, StaffPayFilingBody, StaffPayLine, StaffPayRun } from './types';

export const STAFF_PAY_FILING_BODIES: readonly StaffPayFilingBody[] = ['epf', 'socso', 'eis', 'pcb', 'zakat'];

/** Who each submission goes to, in plain words. */
export const FILING_BODY_LABEL: Record<StaffPayFilingBody, { what: string; to: string }> = {
  epf: { what: 'EPF', to: 'KWSP' },
  socso: { what: 'SOCSO', to: 'PERKESO' },
  eis: { what: 'EIS', to: 'PERKESO' },
  pcb: { what: 'PCB', to: 'LHDN' },
  zakat: { what: 'Zakat', to: 'the zakat body' },
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The month after a pay month (YYYY-MM). */
function monthAfter(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A pay month (YYYY-MM) in words: "November 2026". */
export function payMonthName(period: string): string {
  return `${MONTHS[Number(period.slice(5, 7)) - 1] ?? period} ${period.slice(0, 4)}`;
}

/** The statutory due date for EPF, SOCSO, EIS and PCB (and Prima's guidance for zakat): the 15th of the next month. */
export function filingDueOn(period: string): IsoDate {
  return `${monthAfter(period)}-15`;
}

/** What one line owes each body (employee and employer shares together). */
function owedOn(l: StaffPayLine): Record<StaffPayFilingBody, number> {
  return {
    epf: (l.epfEe ?? 0) + (l.epfEr ?? 0),
    socso: (l.socsoEe ?? 0) + (l.socsoEr ?? 0) + (l.lindungEe ?? 0),
    eis: (l.eisEe ?? 0) + (l.eisEr ?? 0),
    pcb: l.pcb ?? 0,
    zakat: l.zakat ?? 0,
  };
}

/** The bodies a set of lines owes something to, in the usual order. */
export function filingBodiesOwed(lines: StaffPayLine[]): StaffPayFilingBody[] {
  return STAFF_PAY_FILING_BODIES.filter((b) => lines.some((l) => owedOn(l)[b] > 0));
}

/** Checks a submission HR records. Returns the cleaned values or a plain message. */
export function checkFiling(
  input: { body?: unknown; reference?: unknown; date?: unknown; note?: unknown; reason?: unknown },
  period: string,
  today: IsoDate,
  existing: StaffPayFiling | undefined,
): { body: StaffPayFilingBody; reference: string; date: IsoDate; note: string; reason: string } | string {
  const body = STAFF_PAY_FILING_BODIES.find((b) => b === input.body);
  if (!body) return 'Say what was submitted: EPF, SOCSO, EIS, PCB or zakat.';
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!reference) return "Give the portal's reference for this submission.";
  if (reference.length > 80) return 'The reference is at most 80 characters.';
  const date = typeof input.date === 'string' ? input.date : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return 'Give the date it was submitted (YYYY-MM-DD).';
  if (date > today) return 'The submission date cannot be after today.';
  if (date < `${period}-01`) return 'The submission date cannot be before the pay month.';
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 300) : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 300) : '';
  if (existing && reason.length < 5) return 'This submission is already recorded. Say why it is being corrected.';
  return { body, reference, date, note, reason };
}

/** A recorded submission with the one it replaces kept under earlier. */
export function nextFiling(
  existing: StaffPayFiling | undefined,
  v: { reference: string; date: IsoDate; note: string; reason: string },
  by: { name: string; id: Id; at: string },
): StaffPayFiling {
  const earlier = existing
    ? [
        ...(existing.earlier ?? []),
        { reference: existing.reference, date: existing.date, by: existing.by, at: existing.at, note: existing.note, replacedBy: by.name, replacedAt: by.at, reason: v.reason },
      ].slice(-20)
    : undefined;
  return { reference: v.reference, date: v.date, by: by.name, byId: by.id, at: by.at, note: v.note, ...(earlier ? { earlier } : {}) };
}

/**
 * The run screen's checklist once a month is paid (or approved for payment): payslips released, and each body owed
 * with its due date, the recorded submission, or late when past the due date with nothing recorded.
 */
export function filingChecklist(run: Pick<StaffPayRun, 'period' | 'stage' | 'lines' | 'filings'>, today: IsoDate) {
  const dueOn = filingDueOn(run.period);
  const owed = filingBodiesOwed(run.lines);
  const recorded = STAFF_PAY_FILING_BODIES.filter((b) => run.filings?.[b] && !owed.includes(b));
  return {
    released: run.stage === 'paid' ? run.lines.length : 0,
    dueOn,
    bodies: [...owed, ...recorded].map((body) => {
      const f = run.filings?.[body] ?? null;
      const amount = r2(run.lines.reduce((n, l) => n + owedOn(l)[body], 0));
      return {
        body,
        ...FILING_BODY_LABEL[body],
        amount,
        dueOn,
        filed: f ? { reference: f.reference, date: f.date, by: f.by, at: f.at, note: f.note, corrections: f.earlier?.length ?? 0 } : null,
        late: !f && today > dueOn,
      };
    }),
  };
}

/** One of the staff member's own paid payslips, with what HR recorded as submitted for that month. */
export interface MyPayslip {
  runId: Id;
  companyId: Id;
  companyName: string;
  period: string;
  paidOn: IsoDate;
  line: StaffPayLine;
  filings: Partial<Record<StaffPayFilingBody, { reference: string; date: IsoDate }>>;
}

/** The staff member's own lines from paid runs (any employer in the group), newest first. */
export function myPaidSlips(runs: StaffPayRun[], personIds: Set<Id>, companyName: (id: Id) => string): MyPayslip[] {
  return runs
    .filter((r) => r.stage === 'paid' && r.paid)
    .flatMap((r) =>
      r.lines
        .filter((l) => personIds.has(l.personId))
        .map((l) => ({
          runId: r.id,
          companyId: r.companyId,
          companyName: companyName(r.companyId),
          period: r.period,
          paidOn: r.paid!.paidOn,
          // HR's working notes and the calculation keys stay with HR; the payslip itself is the person's.
          line: { ...l, flags: [], inputs: undefined, statutoryInputs: undefined },
          filings: Object.fromEntries(
            STAFF_PAY_FILING_BODIES.filter((b) => r.filings?.[b]).map((b) => [b, { reference: r.filings![b]!.reference, date: r.filings![b]!.date }]),
          ) as MyPayslip['filings'],
        })),
    )
    .sort((a, b) => b.period.localeCompare(a.period) || b.paidOn.localeCompare(a.paidOn));
}

/** The staff member's contributions by month and year to date, with whether each month's submission was recorded. */
export function myContributions(slips: MyPayslip[], year: string, today: IsoDate) {
  const years = [...new Set(slips.map((s) => s.period.slice(0, 4)))].sort().reverse();
  const months = slips
    .filter((s) => s.period.startsWith(`${year}-`))
    .map((s) => {
      const l = s.line;
      const owed = owedOn(l);
      const dueOn = filingDueOn(s.period);
      return {
        runId: s.runId,
        period: s.period,
        companyName: s.companyName,
        paidOn: s.paidOn,
        epfEe: r2(l.epfEe ?? 0),
        epfEr: r2(l.epfEr ?? 0),
        socsoEe: r2(l.socsoEe ?? 0),
        socsoEr: r2(l.socsoEr ?? 0),
        eisEe: r2(l.eisEe ?? 0),
        eisEr: r2(l.eisEr ?? 0),
        pcb: r2(l.pcb ?? 0),
        zakat: r2(l.zakat ?? 0),
        zakatBody: l.zakatBody ?? null,
        submissions: STAFF_PAY_FILING_BODIES.filter((b) => owed[b] > 0 || s.filings[b]).map((b) => {
          const f = s.filings[b] ?? null;
          return { body: b, ...FILING_BODY_LABEL[b], dueOn, reference: f?.reference ?? null, date: f?.date ?? null, late: !f && today > dueOn };
        }),
      };
    });
  const sum = (k: 'epfEe' | 'epfEr' | 'socsoEe' | 'socsoEr' | 'eisEe' | 'eisEr' | 'pcb' | 'zakat') => r2(months.reduce((n, m) => n + m[k], 0));
  return {
    year,
    years,
    months,
    ytd: {
      months: months.length,
      epfEe: sum('epfEe'),
      epfEr: sum('epfEr'),
      socsoEe: sum('socsoEe'),
      socsoEr: sum('socsoEr'),
      eisEe: sum('eisEe'),
      eisEr: sum('eisEr'),
      pcb: sum('pcb'),
      zakat: sum('zakat'),
    },
  };
}

/** A staff member's own clock-ins and clock-outs for one month, by day, with worked hours and flags. No photos. */
export function myClockDays(clocks: StaffClock[], month: string, dayOf: (t: string) => IsoDate, hhmm: (t: string) => string) {
  const mine = clocks.filter((c) => dayOf(c.in.receivedAt).startsWith(`${month}-`)).sort((a, b) => a.in.receivedAt.localeCompare(b.in.receivedAt));
  const byDay = new Map<IsoDate, StaffClock[]>();
  for (const c of mine) byDay.set(dayOf(c.in.receivedAt), [...(byDay.get(dayOf(c.in.receivedAt)) ?? []), c]);
  const days = [...byDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, cs]) => {
      const sessions = cs.map((c) => {
        const minutes = c.out ? Math.max(0, Math.round((Date.parse(c.out.receivedAt) - Date.parse(c.in.receivedAt)) / 60000)) : null;
        return { id: c.id, in: hhmm(c.in.receivedAt), out: c.out ? hhmm(c.out.receivedAt) : null, outDate: c.out ? dayOf(c.out.receivedAt) : null, minutes, open: !c.out, flags: c.flags as StaffClockFlag[] };
      });
      const flags = [...new Set(sessions.flatMap((s) => s.flags))];
      return { date, sessions, workedMin: sessions.reduce((n, s) => n + (s.minutes ?? 0), 0), flags, open: sessions.some((s) => s.open) };
    });
  return {
    month,
    days,
    totals: {
      days: days.length,
      workedMin: days.reduce((n, d) => n + d.workedMin, 0),
      noSignOut: days.filter((d) => d.flags.includes('NO_SIGN_OUT')).length,
      flagged: days.filter((d) => d.flags.length > 0).length,
    },
  };
}
