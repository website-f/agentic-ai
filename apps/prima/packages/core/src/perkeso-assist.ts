/**
 * PERKESO combined SOCSO + EIS (+ LINDUNG 24 Jam / SKBBK) contribution text file for ASSIST (Fauzan, 29 Nov 2026:
 * "Yes make that also"). Layout from PERKESO "Combine SOCSO + EIS Contribution Text File Format", Versi 2.0,
 * 13 February 2026: one fixed-width line of 278 characters per worker, no header or trailer, amounts in sen with no
 * decimal point, right-justified. PERKESO says the new 11-field format is compulsory from 1 October 2026.
 * PERKESO does not state the padding character for numbers or the line ending: Prima pads numbers with zeros and ends
 * lines with CRLF. Finance checks the first upload with ASSIST's validation. Prima never uploads it.
 */
export interface AssistInput {
  employerCode: string;
  ssmNo: string | null;
  /** New IC number (12 digits) for a Malaysian; the SOCSO foreign worker number (SSFW) for a foreign worker. */
  id: string;
  name: string;
  /** Wage month, YYYY-MM. */
  period: string;
  wage: number;
  socsoEr: number;
  socsoEe: number;
  eisEr: number;
  eisEe: number;
  lindungEe: number;
}

export const ASSIST_LINE_LENGTH = 278;

const FIELDS = [
  ['Employer Code', 12],
  ['MyCoID/SSM Number', 20],
  ['Identification Number', 12],
  ['Employee Name', 150],
  ['Month Contribution', 6],
  ['Employee Salary', 14],
  ['SOCSO employer', 6],
  ['SOCSO employee', 6],
  ['EIS employer', 6],
  ['EIS employee', 6],
  ['SKBBK employee', 6],
  ['Filler 1', 14],
  ['Filler 2', 20],
] as const;

/** Printable ASCII only, so every character is one column. */
const ascii = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function left(value: string, width: number, field: string): string {
  if (value.length > width) throw new Error(`${field} is longer than ${width} characters.`);
  return value.padEnd(width, ' ');
}

function sen(amount: number, width: number, field: string): string {
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`${field} is not a valid amount.`);
  const s = String(Math.round(amount * 100));
  if (s.length > width) throw new Error(`${field} is too large for the PERKESO file.`);
  return s.padStart(width, '0');
}

/** One worker's line, or the reason it cannot be written. */
export function assistLine(x: AssistInput): string {
  const m = /^(\d{4})-(\d{2})$/.exec(x.period);
  if (!m) throw new Error('The wage month must be YYYY-MM.');
  const id = ascii(x.id).replace(/[-\s]/g, '').toUpperCase();
  if (!id) throw new Error('No IC or SOCSO number.');
  const line =
    left(ascii(x.employerCode).toUpperCase(), 12, 'Employer code') +
    left(ascii(x.ssmNo ?? ''), 20, 'SSM number') +
    left(id, 12, 'IC or SOCSO number') +
    left(ascii(x.name).toUpperCase().slice(0, 150), 150, 'Name') +
    `${m[2]}${m[1]}` +
    sen(x.wage, 14, 'Salary') +
    sen(x.socsoEr, 6, 'SOCSO employer') +
    sen(x.socsoEe, 6, 'SOCSO employee') +
    sen(x.eisEr, 6, 'EIS employer') +
    sen(x.eisEe, 6, 'EIS employee') +
    sen(x.lindungEe, 6, 'LINDUNG employee') +
    ' '.repeat(14) +
    ' '.repeat(20);
  if (line.length !== ASSIST_LINE_LENGTH) throw new Error('The PERKESO line is not 278 characters.');
  return line;
}

/** Field start positions (1-based), for the guide and the tests. */
export function assistLayout(): { field: string; start: number; length: number }[] {
  let at = 1;
  return FIELDS.map(([field, length]) => {
    const row = { field, start: at, length };
    at += length;
    return row;
  });
}
