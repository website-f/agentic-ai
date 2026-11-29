// Office P150e (Fitri, 30 Nov 2026: "since Agentic and Prima are one, whatever task like asking to calculate SOCSO, EPF
// and so on, and they attached a salary file, make sure our AI agents can do that, and then they will inform and give a
// link on where the results are"). The Contribution files screen reads a salary sheet on the person's device
// (ContribFiles.tsx: readAnyFile, bestSheet, payPeople, wagesOf, periodIn, matchCompany); these are the same steps as
// plain functions, so the server can read a sheet the Agentic Office's AI was given, as the person, and give back what
// the screen would show before anything is kept. Nothing here is kept: the record is kept by saveContributionFile, which
// counts every share again. PCB is the same rough estimate staff pay uses (pcbEstimate: single, no children); the real
// figure still comes from LHDN's e-PCB.

import {
  PAY_KEYS,
  contribRow,
  contribTotals,
  payKeyInfo,
  payPeople,
  periodIn,
  readPaySheet,
  totalsCheck,
  wagesOf,
  type ContribPerson,
  type ContribRow,
  type ContribTotals,
  type FigureKey,
  type PayColumn,
  type PayKey,
  type PaySheet,
} from './contribution-files';
import { guardPayNumber } from './guard-pay-import';
import { cleanGrid, matchCompany, normHeader } from './import-align';
import { pcbEstimate } from './payroll';
import { DEFAULT_STATUTORY, type StatutorySettings } from './statutory';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The sheet most like a salary list: the one whose heading names the most pay columns (the screen's bestSheet). */
export function bestPaySheet(grids: string[][][]): PaySheet | null {
  let best: PaySheet | null = null;
  let score = -1;
  for (const g of grids) {
    const grid = cleanGrid(g);
    if (grid.length < 2) continue;
    const s = readPaySheet(grid);
    const n = s.columns.filter((c) => c.key).length * 10 + Math.min(s.body.length, 500) / 100;
    if (n > score) {
      best = s;
      score = n;
    }
  }
  return best;
}

/** A column meaning set by the person ("ELAUN KHAS" is an allowance), by the heading as written; null clears it. */
export type ColumnOverrides = Record<string, PayKey | null>;

export const PAY_KEY_NAMES: readonly PayKey[] = PAY_KEYS.map((k) => k.key);

/** The columns with the person's own meanings put on, one column per single meaning (the screen's setCol). */
export function withOverrides(columns: PayColumn[], overrides: ColumnOverrides | undefined): PayColumn[] {
  const next = columns.map((c) => ({ ...c }));
  for (const [header, key] of Object.entries(overrides ?? {})) {
    const h = normHeader(header);
    const col = next.find((c) => normHeader(c.header) === h);
    if (!col) throw new Error(`No column "${header.slice(0, 60)}" in this sheet.`);
    if (key !== null && !PAY_KEY_NAMES.includes(key)) throw new Error(`"${String(key).slice(0, 30)}" is not a column meaning.`);
    const info = key ? payKeyInfo(key) : null;
    if (key && !info?.many) for (const c of next) if (c.key === key && c.index !== col.index) Object.assign(c, { key: null, score: 0, epf: false, socso: false });
    Object.assign(col, { key, score: 1, epf: info?.epf ?? false, socso: info?.socso ?? false });
  }
  return next;
}

export interface ContribReadColumn {
  index: number;
  header: string;
  key: PayKey | null;
  label: string | null;
  /** How sure the heading made it: 1 sure, under 0.85 worth a look. */
  score: number;
  epf: boolean;
  socso: boolean;
}

export interface ContribSheetRead {
  fileName: string;
  columns: ContribReadColumn[];
  /** Headings that were given no meaning (left out of the counting), as written. */
  unmatched: string[];
  /** Headings given a meaning the reader is not sure of. */
  unsure: string[];
  /** Lines under the heading. */
  lines: number;
  period: string | null;
  periodFrom: 'given' | 'sheet' | 'file name' | null;
  companyId: string | null;
  companyFrom: 'given' | 'sheet' | 'only employer' | null;
  people: ContribPerson[];
  /** Pay taxed for the PCB estimate (all earnings but travel allowance; the gross pay when no earnings column), parallel to people. */
  taxable: number[];
  /** The file's own PCB, parallel to people (null when the file has no PCB column). */
  pcbFile: (number | null)[];
  problems: { row: number; message: string }[];
  /** The file's own totals line against the sum of its people. */
  fileTotals: { key: FigureKey | 'gross'; file: number; read: number }[];
}

/**
 * Read the rows of a file as the screen does: the sheet most like a salary list, its heading and column meanings (with
 * the person's corrections), the people, the wage month from the titles or the file name, and the employer from the
 * titles (or the only one the person makes files for). Throws a plain message when there is no list to read.
 */
export function readContribSheet(
  grids: string[][][],
  o: { fileName: string; period?: string | null; companyId?: string | null; employers: { id: string; name: string }[]; overrides?: ColumnOverrides },
): ContribSheetRead {
  const s = bestPaySheet(grids);
  if (!s || s.body.length < 1) throw new Error('No list with rows was found in this file.');
  const columns = withOverrides(s.columns, o.overrides);
  if (!columns.some((c) => c.key === 'name' || c.key === 'id')) throw new Error('No name or IC column was found. Check that the file has a heading row (for example NAMA, NO. K/P, GAJI POKOK).');
  const sheet = { ...s, columns };
  let period: string | null = null;
  let periodFrom: ContribSheetRead['periodFrom'] = null;
  if (o.period) [period, periodFrom] = [o.period, 'given'];
  else {
    const inSheet = periodIn(s.titles.join(' '));
    const inName = periodIn(o.fileName);
    if (inSheet) [period, periodFrom] = [inSheet, 'sheet'];
    else if (inName) [period, periodFrom] = [inName, 'file name'];
  }
  let companyId: string | null = null;
  let companyFrom: ContribSheetRead['companyFrom'] = null;
  if (o.companyId) [companyId, companyFrom] = [o.companyId, 'given'];
  else {
    const who = s.titles.map((t) => matchCompany(t, o.employers)).find(Boolean);
    if (who) [companyId, companyFrom] = [who.id, 'sheet'];
    else if (o.employers.length === 1) [companyId, companyFrom] = [o.employers[0].id, 'only employer'];
  }
  // The people are read with the month (an age from the IC is on the 1st of the wage month); a month not yet known reads
  // as the current one and is read again once it is given.
  const read = payPeople(sheet, period ?? '2026-01');
  const taxCols = columns.map((c) => ({ ...c, epf: !!c.key && payKeyInfo(c.key).kind === 'earning' && c.key !== 'travel' }));
  const pcbCol = columns.find((c) => c.key === 'pcb');
  const people = read.people.map((p, i) => ({ ...p, socsoWage: wagesOf(read.cells[i], columns, 'socso'), epfWage: wagesOf(read.cells[i], columns, 'epf') }));
  return {
    fileName: o.fileName,
    columns: columns.map((c) => ({ index: c.index, header: c.header, key: c.key, label: c.key ? payKeyInfo(c.key).label : null, score: c.score, epf: c.epf, socso: c.socso })),
    unmatched: columns.filter((c) => !c.key && c.header.trim()).map((c) => c.header),
    unsure: columns.filter((c) => c.key && c.score < 0.85).map((c) => c.header || `Column ${c.index + 1}`),
    lines: s.body.length,
    period,
    periodFrom,
    companyId,
    companyFrom,
    people,
    taxable: read.cells.map((cells) => wagesOf(cells, taxCols, 'epf')),
    pcbFile: read.cells.map((cells) => {
      if (!pcbCol) return null;
      const n = guardPayNumber(cells[pcbCol.index] ?? '');
      return typeof n === 'number' ? r2(Math.max(0, n)) : null;
    }),
    problems: read.problems,
    fileTotals: totalsCheck(read.people, read.totals),
  };
}

export interface ContribPreviewRow extends ContribRow {
  /** PCB estimated by Prima (pcbEstimate), and the pay it is worked on. */
  pcb: number;
  taxable: number;
  pcbFile: number | null;
}

export interface ContribPreview {
  rows: ContribPreviewRow[];
  totals: ContribTotals & { pcb: number; pcbFile: number | null; age60: number; foreign: number; ageUnknown: number; noId: number };
}

/** Every share for the month, with the settings in force for it (the same counting saveContributionFile keeps), and the PCB estimate. */
export function contribPreview(read: Pick<ContribSheetRead, 'people' | 'taxable' | 'pcbFile'>, period: string, st: StatutorySettings = DEFAULT_STATUTORY): ContribPreview {
  const rows: ContribPreviewRow[] = read.people.map((p, i) => {
    const row = contribRow(p, period, st);
    const taxable = read.taxable[i] ?? 0;
    const pcb = row.include ? pcbEstimate(taxable, row.epfEe, row.socsoEe + row.eisEe, period) : 0;
    return { ...row, pcb, taxable, pcbFile: read.pcbFile[i] ?? null };
  });
  const inc = rows.filter((r) => r.include);
  const anyPcbFile = rows.some((r) => r.pcbFile != null);
  return {
    rows,
    totals: {
      ...contribTotals(rows),
      pcb: r2(inc.reduce((n, r) => n + r.pcb, 0)),
      pcbFile: anyPcbFile ? r2(inc.reduce((n, r) => n + (r.pcbFile ?? 0), 0)) : null,
      age60: inc.filter((r) => r.age != null && r.age >= st.socso.olderAge).length,
      foreign: inc.filter((r) => r.nationality === 'FOREIGN').length,
      ageUnknown: inc.filter((r) => r.age == null).length,
      noId: inc.filter((r) => !r.id).length,
    },
  };
}
