import { RECORD_KINDS, type RecordKind } from './records';
import { NOT_REMOVABLE, isEntryRemoved, type EntryRemoved } from './record-remove-rows';
export * from './record-remove-rows';
import { SCREEN_TOOLS } from './screen-tools';
import { AccessDenied } from './access';
import { BadRequest, NotFound } from './service';
import type { Store } from './store';
import type { Id, IsoDateTime, TableName, User } from './types';

/**
 * Padam / Remove on every screen (Fauzan, 29 Nov 2026: "make sure staff can understand and use the system. Must be a way
 * to key in or delete upload or download").
 *
 * A plain record keyed in by mistake (a site, a post, a vehicle, a licence and the other record forms) is taken out by
 * the people who keep that record, with a reason. It is not erased: the row stays in the database with who took it out,
 * when and why, and the audit trail keeps the line, so it can be put back and an auditor can still see it. Lists leave
 * it out (the store skips rows marked removed on these tables). A record anything else points to (a site with posts or
 * a roster, a vault with firearms, a unit with a tenancy) cannot be taken out: it is closed or changed on its own screen.
 *
 * Not here, on purpose: companies (the CEO sets a company's status), office staff (HR marks a person as left; a record
 * keyed in twice goes to the data clean-up checker) and tenancies (ended on the unit). Workflow items (claims, leave,
 * requests, payments) are withdrawn or cancelled with their own buttons, which the Remove panel lists. Approved, paid
 * or signed work is reversed by its own correction step, never removed.
 */

export const RECORD_REMOVE = {
  reasonMinChars: 10,
  /**
   * Only a fresh mistake is taken out (Fauzan, 29 Nov 2026: "let staff take mistaken drafts out of lists, but not active
   * records"): a record keyed in through its form in the last 7 days, still at its first step, and used nowhere. The
   * 7 days is my choice. Anything older or further along is corrected or closed through its own steps.
   */
  freshDays: 7,
  /** How many of a kind the panel lists, newest first. */
  listed: 40,
  /** How many taken-out records the panel lists to put back. */
  removedListed: 20,
  source: 'Fauzan, 29 Nov 2026: "Must be a way to key in or delete upload or download"',
} as const;

/**
 * Workflow kinds: taken out only while still at the first step. An insurance claim already notified to the insurer, a
 * work order started, a dealer licence applied for or an asset in a buy or disposal flow stays on its own workflow.
 */
const FIRST_STEP: Partial<Record<RecordKind, (row: Record<string, unknown>) => boolean>> = {
  insuranceClaim: (r) => (r.status ?? 'to_notify') === 'to_notify',
  insurancePolicy: (r) => (r.status ?? 'active') === 'active',
  amWorkOrder: (r) => (r.status ?? 'open') === 'open',
  dealerLicence: (r) => (r.status ?? 'planned') === 'planned',
  amAsset: (r) => (r.status ?? 'in_use') === 'in_use',
  cmsStaff: () => true,
};

/** When the record was keyed in through its form: the form's ids carry the time ("<kind>-<base-36 ms>-<n>"). */
export function keyedInAt(kind: RecordKind, id: string): number | null {
  const m = new RegExp(`^${kind}-([0-9a-z]{6,10})-\\d+$`).exec(id);
  if (!m) return null;
  const ms = parseInt(m[1], 36);
  return Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) ? ms : null;
}

/** Why a record cannot be taken out now (an active record, not a fresh mistake), or null when it can. */
export function notRemovableWhy(kind: RecordKind, row: Record<string, unknown>, nowIso: string): string | null {
  const at = keyedInAt(kind, String(row.id ?? ''));
  const label = RECORD_KINDS[kind].label;
  if (at == null)
    return `This ${label.toLowerCase()} was not keyed in through Key in, so it is an active record. Correct or close it on its own screen.`;
  if (Date.parse(nowIso) - at > RECORD_REMOVE.freshDays * 86_400_000)
    return `This ${label.toLowerCase()} was keyed in more than ${RECORD_REMOVE.freshDays} days ago, so it is an active record. Correct or close it on its own screen.`;
  const first = FIRST_STEP[kind];
  if (first && !first(row))
    return `This ${label.toLowerCase()} has moved past its first step, so it stays on its own workflow. Correct or close it there, so the follow-ups stay visible.`;
  return null;
}

const clean = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** A short name for a row, from the first plain field its form shows (never a restricted field). */
export function entryLabel(kind: RecordKind, row: Record<string, unknown>): string {
  const spec = RECORD_KINDS[kind];
  const parts: string[] = [];
  for (const f of spec.fields) {
    if (f.restricted || (f.type !== 'text' && f.type !== 'select')) continue;
    const v = row[f.key];
    if (v == null || v === '') continue;
    const shown = f.type === 'select' ? (f.options?.find(([k]) => k === v)?.[1] ?? String(v)) : String(v);
    parts.push(shown);
    if (parts.length === 2) break;
  }
  return clean(parts.join(' · '), 120) || String(row.id ?? '');
}

/** Words for the linked tables, for the message that says why a record cannot be taken out. */
function tableWords(t: string): string {
  return t.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export interface RemovalDeps {
  store: Store;
  now: () => IsoDateTime;
  can: (user: User, kind: RecordKind, companyId: Id | null) => boolean;
  kindsFor: (user: User) => RecordKind[];
}

export class RecordRemoval {
  constructor(private d: RemovalDeps) {}

  private kindOk(kind: unknown): RecordKind {
    const k = String(kind ?? '') as RecordKind;
    if (!RECORD_KINDS[k]) throw new BadRequest('Unknown kind of record.');
    if (NOT_REMOVABLE[k]) throw new BadRequest(NOT_REMOVABLE[k]!);
    return k;
  }

  private canRow(user: User, kind: RecordKind, row: Record<string, unknown>): boolean {
    const spec = RECORD_KINDS[kind];
    return this.d.can(user, kind, spec.companyScoped ? ((row.companyId as Id | undefined) ?? null) : null);
  }

  /** What the person may take out on one screen: their records there, and what they took out that can be put back. */
  async panel(user: User, screen: unknown) {
    const s = clean(screen, 40);
    const tools = SCREEN_TOOLS[s];
    if (!tools || tools.none) throw new BadRequest('This screen has no Remove.');
    const mine = new Set(this.d.kindsFor(user));
    const kinds = (tools.records ?? []).filter((k) => mine.has(k));
    const linksReady = !!this.d.store.entryLinks;
    const groups = [];
    for (const kind of kinds) {
      const spec = RECORD_KINDS[kind];
      if (NOT_REMOVABLE[kind]) {
        groups.push({ kind, label: spec.label, why: NOT_REMOVABLE[kind]!, rows: [], removed: [] });
        continue;
      }
      const now = this.d.now();
      // Only fresh mistakes are offered; active records are corrected or closed on their own screens.
      const rows = ((await this.d.store.list(spec.table as TableName, {})) as unknown as Record<string, unknown>[]).filter(
        (r) => this.canRow(user, kind, r) && !notRemovableWhy(kind, r, now),
      );
      const removed = this.d.store.removedEntries
        ? ((await this.d.store.removedEntries(spec.table as TableName)) as unknown as Record<string, unknown>[]).filter((r) =>
            this.canRow(user, kind, r),
          )
        : [];
      const byNewest = (a: Record<string, unknown>, b: Record<string, unknown>) => String(b.id).localeCompare(String(a.id));
      groups.push({
        kind,
        label: spec.label,
        why: null as string | null,
        rows: rows
          .sort(byNewest)
          .slice(0, RECORD_REMOVE.listed)
          .map((r) => ({ id: String(r.id), label: entryLabel(kind, r), companyId: (r.companyId as string | undefined) ?? null })),
        removed: removed
          .sort((a, b) => String((b.entryRemoved as EntryRemoved).at).localeCompare(String((a.entryRemoved as EntryRemoved).at)))
          .slice(0, RECORD_REMOVE.removedListed)
          .map((r) => ({ id: String(r.id), label: entryLabel(kind, r), ...(r.entryRemoved as EntryRemoved) })),
      });
    }
    return { screen: s, groups, ready: linksReady, reasonMinChars: RECORD_REMOVE.reasonMinChars, freshDays: RECORD_REMOVE.freshDays };
  }

  /** Take out a record keyed in by mistake. Its keepers only, with a reason; refused while anything points to it. */
  async remove(user: User, kindIn: unknown, idIn: unknown, reasonIn: unknown) {
    const kind = this.kindOk(kindIn);
    const id = clean(idIn, 120);
    const reason = clean(reasonIn, 300);
    if (reason.length < RECORD_REMOVE.reasonMinChars)
      throw new BadRequest(`Say why it is taken out (at least ${RECORD_REMOVE.reasonMinChars} letters).`);
    const spec = RECORD_KINDS[kind];
    const table = spec.table as TableName;
    const links = this.d.store.entryLinks;
    if (!links) throw new BadRequest('Remove is not ready on this system yet.');
    return this.d.store.transaction(async (tx) => {
      await tx.lock?.(table, id);
      const row = (await tx.get(table, id)) as unknown as Record<string, unknown> | undefined;
      if (!row) throw new NotFound(spec.label);
      if (!this.canRow(user, kind, row)) throw new AccessDenied('view', `(${spec.keptBy} keeps this)`);
      if (isEntryRemoved(row)) throw new BadRequest('It was already taken out.');
      const active = notRemovableWhy(kind, row, this.d.now());
      if (active) throw new BadRequest(active);
      const linked = tx.entryLinks ? await tx.entryLinks(table, id) : await links.call(this.d.store, table, id);
      if (linked.length)
        throw new BadRequest(
          `${spec.label} "${entryLabel(kind, row)}" is used in ${linked.slice(0, 4).map(tableWords).join(', ')}${linked.length > 4 ? ` and ${linked.length - 4} more` : ''}, so it cannot be taken out. Close it or change it on its own screen instead.`,
        );
      const at = this.d.now();
      const entryRemoved: EntryRemoved = { byId: user.id, by: user.name, at, reason };
      await tx.update(table, id, { entryRemoved } as never);
      await tx.audit({
        at,
        actor: user.name,
        companyId: (row.companyId as Id | undefined) ?? null,
        action: 'record.removed',
        entity: kind,
        entityId: id,
        summary: `${spec.label} "${entryLabel(kind, row)}" taken out (keyed in by mistake). Reason: ${reason}. It stays on record and can be put back.`,
      });
      return { id, kind, removed: entryRemoved };
    });
  }

  /** Put back a record that was taken out. Its keepers only, with a reason. */
  async restore(user: User, kindIn: unknown, idIn: unknown, reasonIn: unknown) {
    const kind = this.kindOk(kindIn);
    const id = clean(idIn, 120);
    const reason = clean(reasonIn, 300);
    if (reason.length < RECORD_REMOVE.reasonMinChars)
      throw new BadRequest(`Say why it is put back (at least ${RECORD_REMOVE.reasonMinChars} letters).`);
    const spec = RECORD_KINDS[kind];
    const table = spec.table as TableName;
    return this.d.store.transaction(async (tx) => {
      await tx.lock?.(table, id);
      const row = (await tx.get(table, id)) as unknown as Record<string, unknown> | undefined;
      if (!row) throw new NotFound(spec.label);
      if (!this.canRow(user, kind, row)) throw new AccessDenied('view', `(${spec.keptBy} keeps this)`);
      if (!isEntryRemoved(row)) throw new BadRequest('It is not taken out.');
      const at = this.d.now();
      await tx.update(table, id, { entryRemoved: null } as never);
      await tx.audit({
        at,
        actor: user.name,
        companyId: (row.companyId as Id | undefined) ?? null,
        action: 'record.restored',
        entity: kind,
        entityId: id,
        summary: `${spec.label} "${entryLabel(kind, row)}" put back. Reason: ${reason}.`,
      });
      return { id, kind };
    });
  }
}
