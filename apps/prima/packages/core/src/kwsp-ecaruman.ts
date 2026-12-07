/**
 * KWSP (EPF) Form A CSV for i-Akaun (Employer) e-Caruman upload (Fauzan, 29 Nov 2026: he sent KWSP's "i-Akaun
 * (Employer) Easy Guide: Preparing CSV File for e-Caruman", June 2020). The guide's approved layout: a heading row,
 * then one row per member with Member No, IC No (shown ######-##-####), Name, Wages (2 decimal places), EM Share and
 * EMP Share (0 decimal places: whole ringgit). The contribution month is chosen in i-Akaun, not in the file. KWSP says
 * the employer makes sure the data follows the format EPF approved; Finance checks the first upload. Prima never uploads.
 */
export interface KwspInput {
  memberNo: string;
  /** Full IC (Malaysian) or passport number (foreign worker). */
  id: string;
  name: string;
  wage: number;
  employer: number;
  employee: number;
}

export const KWSP_HEADING = ['Member No', 'IC No', 'Name', 'Wages', 'EM Share', 'EMP Share'] as const;

/** The guide asks for plain values: no commas or quotes inside a field. */
const plain = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[",]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function kwspIc(id: string): string {
  const raw = plain(id).replace(/[-\s]/g, '').toUpperCase();
  return /^\d{12}$/.test(raw) ? `${raw.slice(0, 6)}-${raw.slice(6, 8)}-${raw.slice(8)}` : raw;
}

/** One member's row, or the reason it cannot be written. */
export function kwspRow(x: KwspInput): string {
  const member = plain(x.memberNo).replace(/\s/g, '');
  if (!/^\d{1,19}$/.test(member)) throw new Error('No valid EPF member number.');
  const id = kwspIc(x.id);
  if (!id) throw new Error('No IC or passport number.');
  const name = plain(x.name).toUpperCase();
  if (!name) throw new Error('No name.');
  if (!Number.isFinite(x.wage) || x.wage < 0) throw new Error('The wages are not a valid amount.');
  for (const [label, v] of [
    ['employer share', x.employer],
    ['employee share', x.employee],
  ] as const) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`The ${label} is not a valid amount.`);
    // KWSP's table gives whole ringgit; a share with sen means the figure did not come from the table.
    if (Math.abs(v - Math.round(v)) > 0.001)
      throw new Error(`The ${label} RM${v.toFixed(2)} is not in whole ringgit as KWSP's table gives.`);
  }
  return [member, id, name, x.wage.toFixed(2), String(Math.round(x.employer)), String(Math.round(x.employee))].join(',');
}
