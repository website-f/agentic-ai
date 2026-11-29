import { RECORD_KINDS, type RecordKind } from './records';
import type { Id, IsoDateTime } from './types';

/** Rows that can be taken out (Padam / Remove), kept free of the service so the stores can read it. See record-remove.ts. */

/** Kinds that cannot be taken out from the Remove panel, with where to go instead. */
export const NOT_REMOVABLE: Partial<Record<RecordKind, string>> = {
  company: 'A company is never removed. The CEO sets its status (paused, closing, closed) on the Group screen.',
  officeStaff: 'A staff record is never removed. HR marks the person as left; a person keyed in twice goes to the data clean-up checker.',
  amTenancy: 'A tenancy is ended on the unit, not removed.',
};

export const REMOVABLE_KINDS: readonly RecordKind[] = Object.freeze(
  (Object.keys(RECORD_KINDS) as RecordKind[]).filter((k) => !NOT_REMOVABLE[k]),
);

/** Tables whose rows can be taken out. Stores leave a removed row out of every list of these tables. */
export const REMOVABLE_TABLES: ReadonlySet<string> = new Set(REMOVABLE_KINDS.map((k) => RECORD_KINDS[k].table as string));

export interface EntryRemoved {
  byId: Id;
  by: string;
  at: IsoDateTime;
  reason: string;
}

/** Whether a row was taken out. Stores use this to leave it out of lists. */
export function isEntryRemoved(row: unknown): boolean {
  return !!(row && typeof row === 'object' && (row as { entryRemoved?: unknown }).entryRemoved);
}

/** Tables that never count as "linked": the audit trail and logs only describe the record. */
export const LINK_SKIP_TABLES: ReadonlySet<string> = new Set(['audit', 'auditLog', 'notifications', 'alertsLedger', 'exportLogs']);

/** In-memory: the other tables whose rows mention this id (as an exact value). */
export function memoryEntryLinks(data: Record<string, unknown>, table: string, id: string): string[] {
  const needle = JSON.stringify(id);
  const out: string[] = [];
  for (const [t, rows] of Object.entries(data)) {
    if (!Array.isArray(rows) || LINK_SKIP_TABLES.has(t)) continue;
    const hit = rows.some((r) => {
      if (!r || typeof r !== 'object') return false;
      if (t === table && (r as { id?: unknown }).id === id) return false;
      return JSON.stringify(r).includes(needle);
    });
    if (hit) out.push(t);
  }
  return out;
}

