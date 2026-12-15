import { sha256Hex } from './audit';
import { cleanupCanonical } from './it-cleanup-hash';
import { RECORD_KINDS } from './records';
import type { RecordKind } from './records';
import type { RecordValues } from './records';
import type { Store } from './store';
import type { Id } from './types';
import type { IsoDateTime } from './types';
import type { User } from './types';
import { orgLinksOn } from './org-links';
import { withoutHandOvers } from './org-links';
import { registerWall } from './walls';

/**
 * N2 bulk data load (Fauzan, 11 Nov 2026): the backup is checked before a load, and the counts of each load go to the
 * CEO, who OKs it before that person's next load. The CEO holds this wall (reads every load and records the OK).
 */
export function holdsBulkLoadOk(user: User): boolean {
  return !user.integration && user.opsTier === 'ceo';
}
registerWall('bulk_load_ok', holdsBulkLoadOk);

/** The CEO's OK on one load, with a comment. Never on his own load. */
export interface OrgImportOk {
  id: Id;
  receiptId: Id;
  /** Who made the load the OK is for. */
  importerId: Id;
  byId: Id;
  by: string;
  at: IsoDateTime;
  comment: string;
}

/** Record kinds that may be imported in bulk. */
export const IMPORTABLE_KINDS: readonly RecordKind[] = Object.freeze([
  'site',
  'post',
  'checkpoint',
  'licence',
  'insurancePolicy',
  'insuranceGuarantee',
  'vehicle',
  'stockItem',
  'hostel',
  'officeStaff',
  'amUnit',
  'amAsset',
  'itDomain',
] as RecordKind[]);

export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 1_000_000;

export interface OrgImportReceipt {
  id: Id;
  /** SHA-256 of kind, company and the cleaned rows. */
  fingerprint: string;
  kind: RecordKind;
  companyId: Id | null;
  rows: number;
  recordIds: Id[];
  byId: Id;
  by: string;
  at: IsoDateTime;
  /** N2: what the person said about the backup checked before the load (date or reference). */
  backup?: string;
  /** N2: counts sent to the CEO: rows in the file, loaded, refused (always 0: all rows or none). */
  counts?: { inFile: number; loaded: number; refused: number; ignoredColumns: string[] };
}

export interface ImportRowResult {
  row: number;
  ok: boolean;
  problems: string[];
  /** What will be saved, restricted fields masked to the last 4. */
  values: Record<string, string>;
}

/** The narrow part of PrimaService the import uses. */
export interface ImportSaver {
  recordForm(
    user: User,
    kind: RecordKind,
    id: Id | null,
    companyId: Id | null,
  ): Promise<{
    spec: (typeof RECORD_KINDS)[RecordKind];
    companyId: Id | null;
    options: Record<string, [string, string][]>;
    chooseCompany?: [string, string][] | null;
  }>;
  saveRecord(user: User, kind: RecordKind, id: Id | null, companyId: Id | null, raw: RecordValues): Promise<unknown>;
}

export class ImportError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 409,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw new ImportError('The file has a quote that is never closed.', 400);
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** True only for a date on the calendar: 2027-02-30 and 2027-13-01 are not. */
function realDate(iso: string): boolean {
  const t = Date.parse(iso + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso;
}

const norm = (x: string) =>
  x
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** A spreadsheet value to the form's value: yes/no, select by key or label, refs by id or name, dd/mm/yyyy dates. */
function convert(
  f: (typeof RECORD_KINDS)[RecordKind]['fields'][number],
  raw: string,
  options: [string, string][] | undefined,
): { value: unknown; problem?: string } {
  const v = raw.trim();
  if (v === '') return { value: f.type === 'bool' ? false : null };
  switch (f.type) {
    case 'bool': {
      const n = v.toLowerCase();
      if (['yes', 'y', 'true', '1', 'ya'].includes(n)) return { value: true };
      if (['no', 'n', 'false', '0', 'tidak'].includes(n)) return { value: false };
      return { value: null, problem: `${f.label}: write yes or no.` };
    }
    case 'date': {
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
      const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v;
      // A date that is not on the calendar (30/02, 31/04) is refused here, not stored as text.
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && !realDate(iso)) return { value: null, problem: `${f.label}: "${v}" is not a real date.` };
      return { value: iso };
    }
    case 'number':
      return { value: v.replace(/,/g, '') };
    case 'select': {
      const hit = (f.options ?? []).filter(([k, label]) => k === v || norm(label) === norm(v) || norm(k) === norm(v));
      return hit.length === 1 ? { value: hit[0][0] } : { value: v };
    }
    case 'ref': {
      const hit = (options ?? []).filter(([k, label]) => k === v || norm(label) === norm(v));
      if (hit.length === 1) return { value: hit[0][0] };
      return {
        value: null,
        problem: hit.length ? `${f.label}: "${v}" matches more than one; use the id.` : `${f.label}: "${v}" is not on the list.`,
      };
    }
    default:
      return { value: v };
  }
}

const DRY = Symbol('dry-run');

/** Run work and roll all of it back (database savepoint, or a snapshot in the in-memory store). */
async function rolledBack<R>(store: Store, fn: () => Promise<R>): Promise<R> {
  let out: R | undefined;
  const unit = store.cleanupTransaction ? store.cleanupTransaction.bind(store) : store.transaction.bind(store);
  try {
    await unit(async () => {
      out = await fn();
      throw DRY;
    });
  } catch (e) {
    if (e !== DRY) throw e;
  }
  return out as R;
}

/** Two people importing the same records at the same moment: the database's unique keys let only one through. */
const SAME_TIME =
  'Someone else has already imported these records, or is importing them now. Nothing of yours was saved; check the list first.';
function sameTimeClash(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === '23505';
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : 'This row could not be saved.';
}

export class OrgImportService {
  constructor(
    private store: Store,
    private saver: ImportSaver,
    private now: () => IsoDateTime,
  ) {}

  /** The template for a kind: the column headers, with which are needed and the choices. */
  template(kind: RecordKind) {
    if (!IMPORTABLE_KINDS.includes(kind)) throw new ImportError('This kind of record is not imported in bulk.', 400);
    const spec = RECORD_KINDS[kind];
    return {
      kind,
      label: spec.label,
      keptBy: spec.keptBy,
      companyScoped: spec.companyScoped,
      columns: spec.fields.map((f) => ({
        key: f.key,
        label: f.label,
        required: !!f.required,
        type: f.type,
        choices: f.type === 'select' ? (f.options ?? []).map(([, l]) => l) : undefined,
        help: f.help ?? null,
      })),
      csvHeader: spec.fields.map((f) => f.key).join(','),
    };
  }

  private async prepare(user: User, kind: RecordKind, companyId: Id | null, csv: string) {
    if (!IMPORTABLE_KINDS.includes(kind)) throw new ImportError('This kind of record is not imported in bulk.', 400);
    if (typeof csv !== 'string' || !csv.trim()) throw new ImportError('Attach the file (CSV, first row the column names).', 400);
    if (csv.length > IMPORT_MAX_BYTES) throw new ImportError('The file is too big; split it into parts of 500 rows.', 400);
    // Same permission as adding one record by hand; throws for anyone who does not keep this record.
    const form = await this.saver.recordForm(user, kind, null, companyId);
    if (form.chooseCompany) throw new ImportError('Choose the company the records belong to.', 400);
    const spec = form.spec;
    const table = parseCsv(csv);
    if (table.length < 2) throw new ImportError('The file has no rows under the column names.', 400);
    if (table.length - 1 > IMPORT_MAX_ROWS) throw new ImportError(`At most ${IMPORT_MAX_ROWS} rows at a time.`, 400);
    const header = table[0];
    const fieldOf = header.map((h) => spec.fields.find((f) => norm(f.key) === norm(h) || norm(f.label) === norm(h)) ?? null);
    const seen = new Set<string>();
    const ignored = header
      .filter((_, i) => !fieldOf[i])
      .map((h) => h.trim())
      .filter(Boolean);
    const missing = spec.fields.filter((f) => f.required && !fieldOf.includes(f)).map((f) => f.label);
    const rows = table.slice(1).map((cells, i) => {
      const problems: string[] = [];
      const raw: RecordValues = {};
      fieldOf.forEach((f, c) => {
        if (!f) return;
        const { value, problem } = convert(f, cells[c] ?? '', form.options[f.key]);
        if (problem) problems.push(problem);
        (raw as Record<string, unknown>)[f.key] = value;
      });
      const key = cleanupCanonical(raw);
      if (seen.has(key)) problems.push('The same row appears earlier in the file.');
      seen.add(key);
      return { row: i + 2, raw, problems };
    });
    const fingerprint = sha256Hex(cleanupCanonical({ kind, companyId: form.companyId, rows: rows.map((r) => r.raw) }));
    return { spec, companyId: form.companyId, rows, ignored, missing, fingerprint };
  }

  private shown(spec: (typeof RECORD_KINDS)[RecordKind], raw: RecordValues): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of spec.fields) {
      const v = (raw as Record<string, unknown>)[f.key];
      if (v === null || v === undefined || v === '') continue;
      const s = String(v);
      out[f.key] = f.restricted ? `••••${s.slice(-4)}` : s.slice(0, 160);
    }
    return out;
  }

  /** Dry run: every row through the real save, then everything rolled back. */
  /** Import runs with the hand-over layer (same switch, same database module); the guide card says the same. */
  private assertOn() {
    if (!orgLinksOn(this.store)) throw new ImportError('Import is switched off here. Ask IT to turn hand-overs and import on.', 403);
  }

  async preview(user: User, kind: RecordKind, companyId: Id | null, csv: string) {
    this.assertOn();
    const p = await this.prepare(user, kind, companyId, csv);
    const results: ImportRowResult[] = await rolledBack(this.store, () =>
      withoutHandOvers(this.store, async () => {
        const out: ImportRowResult[] = [];
        for (const r of p.rows) {
          const problems = [...r.problems];
          if (!problems.length && !p.missing.length) {
            try {
              await this.store.transaction(() => this.saver.saveRecord(user, kind, null, p.companyId, r.raw));
            } catch (e) {
              problems.push(messageOf(e));
            }
          }
          out.push({ row: r.row, ok: !problems.length && !p.missing.length, problems, values: this.shown(p.spec, r.raw) });
        }
        return out;
      }),
    );
    const already = (await this.store.list('orgImports', {})).find((x) => x.fingerprint === p.fingerprint) ?? null;
    return {
      kind,
      label: p.spec.label,
      companyId: p.companyId,
      fingerprint: p.fingerprint,
      rows: results,
      okRows: results.filter((r) => r.ok).length,
      badRows: results.filter((r) => !r.ok).length,
      missingColumns: p.missing,
      ignoredColumns: p.ignored,
      alreadyImported: already ? { at: already.at, by: already.by } : null,
      canImport: !already && !p.missing.length && results.every((r) => r.ok),
    };
  }

  /** Import the previewed file: unchanged, every row clean, never twice. All rows or none. */
  async commit(user: User, kind: RecordKind, companyId: Id | null, csv: string, fingerprint: string, opts: { backup?: string } = {}) {
    this.assertOn();
    const p = await this.prepare(user, kind, companyId, csv);
    if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '') || fingerprint !== p.fingerprint)
      throw new ImportError('The file changed since the preview. Preview it again.', 409);
    if ((await this.store.list('orgImports', {})).some((x) => x.fingerprint === p.fingerprint))
      throw new ImportError('This file was already imported.', 409);
    const gate = await this.gateOn();
    const backup = String(opts.backup ?? '')
      .trim()
      .slice(0, 200);
    if (gate && !holdsBulkLoadOk(user)) {
      if (backup.length < 3) throw new ImportError('Say which backup was checked before this load (its date or reference).', 400);
      const waiting = await this.waitingOk(user);
      if (waiting.length)
        throw new ImportError(
          `Your load of ${waiting[0].rows} record(s) on ${waiting[0].at.slice(0, 10)} is waiting for the CEO's OK; the next load can go after it.`,
          409,
        );
    }
    if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '') || fingerprint !== p.fingerprint)
      throw new ImportError('The file changed since the preview. Preview it again.', 409);
    if (p.missing.length) throw new ImportError(`Columns needed: ${p.missing.join(', ')}.`, 400);
    const bad = p.rows.filter((r) => r.problems.length);
    if (bad.length)
      throw new ImportError(
        `Fix rows ${bad
          .map((r) => r.row)
          .slice(0, 10)
          .join(', ')} first.`,
        400,
      );
    return this.commitOnce(user, kind, p, backup, p.ignored).catch((e) => {
      if (sameTimeClash(e)) throw new ImportError(SAME_TIME, 409);
      throw e;
    });
  }

  private commitOnce(
    user: User,
    kind: RecordKind,
    p: Awaited<ReturnType<OrgImportService['prepare']>>,
    backup = '',
    ignored: string[] = [],
  ) {
    return this.store.transaction(async (tx) => {
      const receipts = await tx.list('orgImports', {});
      if (receipts.some((x) => x.fingerprint === p.fingerprint)) throw new ImportError('This file was already imported.', 409);
      const before = new Set((await tx.list(p.spec.table as never, {})).map((r) => (r as { id: Id }).id));
      await withoutHandOvers(tx, async () => {
        for (const r of p.rows) {
          try {
            await this.saver.saveRecord(user, kind, null, p.companyId, r.raw);
          } catch (e) {
            if (sameTimeClash(e)) throw new ImportError(SAME_TIME, 409);
            throw new ImportError(`Row ${r.row}: ${messageOf(e)} Nothing was imported.`, 400);
          }
        }
      });
      const recordIds = (await tx.list(p.spec.table as never, {})).map((r) => (r as { id: Id }).id).filter((id) => !before.has(id));
      const at = this.now();
      const receipt: OrgImportReceipt = {
        id: `oimp-${p.fingerprint.slice(0, 16)}`,
        fingerprint: p.fingerprint,
        kind,
        companyId: p.companyId,
        rows: p.rows.length,
        recordIds,
        byId: user.id,
        by: user.name,
        at,
        ...(backup ? { backup } : {}),
        counts: { inFile: p.rows.length, loaded: recordIds.length || p.rows.length, refused: 0, ignoredColumns: ignored.slice(0, 20) },
      };
      await tx.insert('orgImports', receipt);
      await tx.audit({
        at,
        actor: user.name,
        companyId: p.companyId,
        action: 'org.import',
        entity: 'org_import',
        entityId: receipt.id,
        summary: `${p.rows.length} ${p.spec.label.toLowerCase()} record${p.rows.length === 1 ? '' : 's'} imported from a file (fingerprint ${p.fingerprint.slice(0, 12)}).`,
      });
      return receipt;
    });
  }

  /** N2: the CEO OK gate runs where its table is installed (module bulk-load-ok-v1); elsewhere loads work as before. */
  private async gateOn(): Promise<boolean> {
    return !this.store.hasTable || (await this.store.hasTable('orgImportOks'));
  }

  /** This person's loads the CEO has not OK'd yet. */
  private async waitingOk(user: User): Promise<OrgImportReceipt[]> {
    const mine = (await this.store.list('orgImports', {})).filter((r) => r.byId === user.id);
    if (!mine.length) return [];
    const ok = new Set((await this.store.list('orgImportOks', {})).map((o) => o.receiptId));
    return mine.filter((r) => !ok.has(r.id)).sort((a, b) => a.at.localeCompare(b.at));
  }

  /** Loads with their counts and OK: the CEO sees every load, others their own. */
  async loads(user: User) {
    const gate = await this.gateOn();
    const ceo = holdsBulkLoadOk(user);
    const rows = (await this.store.list('orgImports', {})).filter((r) => ceo || r.byId === user.id);
    const oks = gate ? await this.store.list('orgImportOks', {}) : [];
    const okOf = new Map(oks.map((o) => [o.receiptId, o]));
    return {
      gate,
      canOk: gate && ceo,
      loads: rows
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50)
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          label: RECORD_KINDS[r.kind]?.label ?? r.kind,
          companyId: r.companyId,
          by: r.by,
          at: r.at,
          backup: r.backup ?? null,
          counts: r.counts ?? { inFile: r.rows, loaded: r.rows, refused: 0, ignoredColumns: [] },
          ok: okOf.get(r.id) ? { by: okOf.get(r.id)!.by, at: okOf.get(r.id)!.at, comment: okOf.get(r.id)!.comment } : null,
          mayOk: gate && ceo && r.byId !== user.id && !okOf.has(r.id),
        })),
    };
  }

  /** The CEO OKs one load with a comment, so that person may load the next file. Never his own; once only. */
  async okLoad(user: User, receiptId: Id, comment: string) {
    if (!holdsBulkLoadOk(user)) throw new ImportError('Only the CEO OKs a bulk load.', 403);
    if (!(await this.gateOn())) throw new ImportError('The bulk load OK is not switched on yet. Ask IT (module bulk-load-ok-v1).', 409);
    const why = String(comment ?? '')
      .trim()
      .slice(0, 500);
    if (why.length < 3) throw new ImportError('Write a comment with the OK (a short one is fine).', 400);
    return this.store.transaction(async (tx) => {
      const r = (await tx.list('orgImports', {})).find((x) => x.id === receiptId);
      if (!r) throw new ImportError('That load was not found.', 400);
      if (r.byId === user.id) throw new ImportError('Nobody OKs their own load.', 403);
      const id = `oimpok-${r.id}`;
      if (await tx.get('orgImportOks', id)) throw new ImportError('That load is already OK.', 409);
      const at = this.now();
      const ok: OrgImportOk = { id, receiptId: r.id, importerId: r.byId, byId: user.id, by: user.name, at, comment: why };
      await tx.insert('orgImportOks', ok);
      await tx.audit({
        at,
        actor: user.name,
        companyId: r.companyId,
        action: 'org.import.ok',
        entity: 'org_import',
        entityId: r.id,
        summary: `Bulk load of ${r.rows} record(s) by ${r.by} OK'd: ${why}`.slice(0, 900),
      });
      return ok;
    });
  }

  /** The CEO's Home: loads waiting for his OK, with the counts. */
  async homeItems(user: User) {
    if (!holdsBulkLoadOk(user) || !(await this.gateOn())) return [];
    const v = await this.loads(user);
    const waiting = v.loads.filter((l) => l.mayOk);
    if (!waiting.length) return [];
    return [
      {
        tone: 'warn' as const,
        tag: 'Bulk data',
        title: `${waiting.length} bulk load(s) waiting for your OK`,
        detail: waiting
          .slice(0, 3)
          .map((l) => `${l.label}: ${l.counts.loaded} loaded of ${l.counts.inFile} by ${l.by}`)
          .join(' · '),
        go: { view: 'handovers' as const },
      },
    ];
  }
}
