/**
 * LHDN CP39 text file for the monthly tax deduction (MTD/PCB) upload in e-PCB Plus or e-Data PCB (Agentic Office P174,
 * 3 Dec 2026; go-live checklist W9 step 2). Layout: LHDN "Specification for Monthly Tax Deduction Calculations Using
 * Computerised Calculation Method for Year 2026", Exhibit 4 (Specification Format for MTD Text File Data) and Exhibit 5
 * (examples):
 *   file name   <employer no, 10 digits><mm>_<yyyy>.txt
 *   header H    57 characters: record type, employer no (HQ), employer no, year, month, total MTD (10, in sen), MTD
 *               records (5), total CP38 (10, in sen), CP38 records (5);
 *   detail D    136 characters: record type, tax number (11 digits, no IG, zero-padded on the left), name (60), old IC
 *               (12), new IC (12, no dashes), passport (12), country code (2, foreigners only), MTD (8, in sen), CP38
 *               (8, in sen), employee or salary number (10).
 * Amounts are written without RM or a decimal point: RM900.00 is 00090000. A PCB line still marked "Estimate" never goes
 * in (W9 step 3): HR keys the PCB from LHDN's calculator first. Prima never uploads; Finance tests the file in the portal.
 */
export interface Cp39Line {
  taxNo: string | null | undefined;
  name: string;
  newIc: string | null | undefined;
  oldIc?: string | null;
  passport?: string | null;
  /** Two-letter code of the country that issued the passport (foreigners only). */
  country?: string | null;
  mtd: number;
  cp38?: number;
  employeeNo: string;
}

const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');
const ascii = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const left = (s: string, n: number) => s.slice(0, n).padEnd(n, ' ');
const right0 = (s: string, n: number) => s.padStart(n, '0');
/** Ringgit to sen, as LHDN writes amounts (no RM, no decimal point). */
export const cp39Sen = (rm: number, width: number) => {
  const sen = Math.round(rm * 100);
  if (!Number.isFinite(sen) || sen < 0 || String(sen).length > width) throw new Error(`amount RM${rm} does not fit ${width} digits`);
  return right0(String(sen), width);
};

/** The employer's E number as 10 digits: "E 908915-10" is 0090891510. */
export function cp39EmployerNo(e: string | null | undefined): string {
  const d = digits(e);
  if (!d || d.length > 10) throw new Error('the employer E number (Staff payroll, Employer numbers) is missing or longer than 10 digits');
  return right0(d, 10);
}

/** The tax number as 11 digits: "IG 531367-080" is 00531367080. */
export function cp39TaxNo(t: string | null | undefined): string {
  const d = digits(t);
  if (!d || d.length > 11) throw new Error('income tax number (TIN) missing or longer than 11 digits');
  return right0(d, 11);
}

export function cp39Filename(employerNo: string, period: string): string {
  const [y, m] = period.split('-');
  return `${cp39EmployerNo(employerNo)}${m}_${y}.txt`;
}

export function cp39Detail(l: Cp39Line): string {
  const ic = digits(l.newIc);
  const passport = ascii(l.passport ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (ic && ic.length !== 12) throw new Error('the new IC number must have 12 digits');
  if (!ic && !passport) throw new Error('a new IC number (or a passport number for a foreigner) is needed');
  const country = passport && !ic ? ascii(l.country ?? '').toUpperCase() : '';
  if (passport && !ic && !/^[A-Z]{2}$/.test(country)) throw new Error('the passport country code (2 letters) is needed');
  const name = ascii(l.name).toUpperCase();
  if (name.length < 2) throw new Error('the name is missing');
  const line =
    'D' +
    cp39TaxNo(l.taxNo) +
    left(name, 60) +
    left(ascii(l.oldIc ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(), 12) +
    left(ic, 12) +
    left(ic ? '' : passport, 12) +
    left(country, 2) +
    cp39Sen(l.mtd, 8) +
    cp39Sen(l.cp38 ?? 0, 8) +
    left(ascii(l.employeeNo).replace(/\s/g, ''), 10);
  if (line.length !== 136) throw new Error(`detail line is ${line.length} characters, not 136`);
  return line;
}

export function cp39Header(x: { employerHq: string; employer: string; period: string; lines: Cp39Line[] }): string {
  const [y, m] = x.period.split('-');
  if (!/^\d{4}$/.test(y) || !/^(0[1-9]|1[0-2])$/.test(m)) throw new Error('the month must be YYYY-MM');
  const mtd = x.lines.filter((l) => l.mtd > 0);
  const cp38 = x.lines.filter((l) => (l.cp38 ?? 0) > 0);
  const line =
    'H' +
    cp39EmployerNo(x.employerHq) +
    cp39EmployerNo(x.employer) +
    y +
    m +
    cp39Sen(
      mtd.reduce((s, l) => s + Math.round(l.mtd * 100), 0) / 100,
      10,
    ) +
    right0(String(mtd.length), 5) +
    cp39Sen(
      cp38.reduce((s, l) => s + Math.round((l.cp38 ?? 0) * 100), 0) / 100,
      10,
    ) +
    right0(String(cp38.length), 5);
  if (line.length !== 57) throw new Error(`header is ${line.length} characters, not 57`);
  return line;
}

/** The whole file: the header, then one detail line per person with MTD or CP38, each ending CR LF. */
export function cp39File(x: { employerHq: string; employer: string; period: string; lines: Cp39Line[] }): string {
  const lines = x.lines.filter((l) => l.mtd > 0 || (l.cp38 ?? 0) > 0);
  return [cp39Header({ ...x, lines }), ...lines.map(cp39Detail)].map((s) => `${s}\r\n`).join('');
}
