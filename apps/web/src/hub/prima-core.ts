/**
 * P204: the few shapes and helpers these screens took from Prima's @prima/core (apps/prima/packages/core), kept here so
 * the Agentic hub builds without Prima's packages. Same definitions as Prima's checks.ts, types.ts, data-mode.ts and
 * import-align.ts.
 */
export type DataMode = 'test' | 'staging-pilot';
export type ExpiryStatus = 'OK' | 'DUE' | 'OVERDUE' | 'UNKNOWN';
export type Severity = 'P1' | 'P2' | 'P3' | 'P4';
export interface Finding {
  level: 'block' | 'warn';
  code: string;
  message: string;
  ruleId?: string;
}
/** Prima's importer kinds; the hub has no importer (views/ImportDrawer.tsx draws nothing). */
export type ImportKind = string;

/** A grid as RFC 4180 CSV: quoted where needed, CRLF between rows. */
export function toCsv(rows: string[][]): string {
  const cell = (c: string) => (/[",\r\n]/.test(c) || /^\s|\s$/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map((c) => cell(String(c ?? ''))).join(',')).join('\r\n') + '\r\n';
}
