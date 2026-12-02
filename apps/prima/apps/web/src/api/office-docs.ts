/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima ... like inside prima directly"): typed calls for the
 * Library's document tabs, drawn by Prima (views/office/library/*) and served by the Agentic Office's own API on the
 * same site. Nothing is copied into Prima: documents, templates, packs, company kits, guidelines and AI SOPs stay in
 * the office (files on its file store). The office checks every permission again; the screens only hide what the
 * office would refuse.
 *
 * Shapes follow the office: apps/api/agentic/api/routers/{documents,packs,library,sops,bulk_delete,files}.py and the
 * office's own screens (apps/web/src/lib/{documents,provenance,library,bulk,work}.ts).
 */
import { savedLang } from '../i18n';
import { OfficeError, officeCsrf, officeFetch, type OfficeCompany } from './office';

const id = encodeURIComponent;

// ---------- Shapes: documents ----------

export type DocStatus = 'draft' | 'review' | 'approved';
export type ReviewStatus = 'draft' | 'waiting' | 'sent_back' | 'approved';
export type FieldType = 'text' | 'longtext' | 'date' | 'number' | 'money' | 'items' | 'choice';

export interface DocCheck {
  level: 'error' | 'warn';
  text: string;
}

export interface TemplateField {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  hint?: string;
  options?: string[];
}

export interface LineItem {
  description: string;
  qty: number | string;
  unit?: string;
  unit_price: number | string;
}

export type FieldValue = string | number | LineItem[];
export type DocValues = Record<string, FieldValue>;

/** One document in a list (GET /api/documents, the review queue). */
export interface DocSummary {
  id: string;
  title: string;
  kind: string;
  number: string;
  status: DocStatus;
  version: number;
  branch_id: string | null;
  branch_name: string | null;
  template_id: string | null;
  template_name: string | null;
  task_id: string | null;
  agent_id: string | null;
  agent_name: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  approved_by: string | null;
  approved_at: string | null;
  errors: number;
  warnings: number;
  // P25 provenance and review (optional: older servers do not send them).
  origin?: 'person' | 'agent';
  created_by_name?: string | null;
  agent_color?: string | null;
  task_title?: string | null;
  workflow_run_id?: string | null;
  workflow_run_title?: string | null;
  review_status?: ReviewStatus;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  revision_task_id?: string | null;
  /** Its saved copies in the company's files (the AI folder), one per format. */
  files?: { id: string; name: string; format: string; folder: string }[];
}

/** One document, opened (GET /api/documents/{id}). `preview` is the filled-in Markdown. */
export interface DocDetail extends DocSummary {
  body: string;
  values: DocValues;
  fields: TemplateField[];
  word_template: boolean;
  preview: string;
  checks: DocCheck[];
  missing: string[];
  totals: { subtotal: number; tax: number; total: number } | null;
}

export interface DocVersion {
  version: number;
  title: string;
  note: string;
  author: string;
  created_at: string;
}

export interface DocStats {
  total: number;
  draft: number;
  review: number;
  approved: number;
  fix: number;
  fix_complete: boolean;
  agent?: number;
  person?: number;
  ai_waiting?: number;
}

export interface ReviewCount {
  waiting: number;
  made_week: number;
  files_week: number;
  sent_back: number;
}

/** Older servers have no `origin`: work with an agent on it was made by that agent. */
export const docOrigin = (d: DocSummary): 'person' | 'agent' => d.origin ?? (d.agent_id ? 'agent' : 'person');

// ---------- Shapes: templates, kits, packs ----------

export interface DocTemplate {
  id: string;
  name: string;
  kind: string;
  description: string;
  body: string;
  fields: TemplateField[];
  prefix: string;
  builtin: boolean;
  branch_id: string | null;
  docx_file_id: string | null;
  docx_name: string | null;
  used: number;
}

export interface TemplateIn {
  name: string;
  kind: string;
  description: string;
  body: string;
  fields: TemplateField[];
  prefix: string;
  branch_id?: string | null;
}

export interface KitField {
  key: string;
  label: string;
  group: string;
  type?: 'longtext' | 'number';
}

export interface CustomKitField {
  key: string;
  label: string;
  value: string;
}

export interface CompanyKit {
  branch_id: string;
  branch_name: string;
  data: Record<string, string | number> & { custom?: CustomKitField[] };
  logo_file_id: string | null;
  fields: KitField[];
  filled: number;
  total: number;
  can_edit: boolean;
  updated_at: string | null;
}

export interface PackItem {
  id: string;
  label: string;
  hint: string;
  required: boolean;
  status: 'missing' | 'ready' | 'waived';
  note: string;
  auto: boolean;
  file_id: string | null;
  file_name: string | null;
  document_id: string | null;
  document_title: string | null;
  expired: boolean;
}

export interface Pack {
  id: string;
  title: string;
  description: string;
  status: 'collecting' | 'compiled';
  branch_id: string | null;
  branch_name: string | null;
  task_id: string | null;
  items: PackItem[];
  progress: { total: number; required: number; ready: number; missing: number };
  compiled_file_id: string | null;
  compiled_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** A checklist item as the office takes it back (keeps ids and attachments). */
export interface DraftItem {
  id?: string;
  label: string;
  hint?: string;
  required?: boolean;
  file_id?: string | null;
  document_id?: string | null;
  status?: string;
  note?: string;
  auto?: boolean;
}

export const itemsIn = (items: PackItem[]): DraftItem[] =>
  items.map((i) => ({
    id: i.id,
    label: i.label,
    hint: i.hint,
    required: i.required,
    file_id: i.file_id,
    document_id: i.document_id,
    status: i.status,
    note: i.note,
    auto: i.auto,
  }));

/** An agent the person may hand work to (GET /api/agents, the fields the pack's "Ask an agent" needs). */
export interface OfficeAgent {
  id: string;
  name: string;
  role: string;
  status: string;
  branch_id: string;
  branch_name: string;
  clone_of?: string | null;
  view_only?: boolean;
}

// ---------- Shapes: files, guidelines, AI SOPs ----------

/** A file in the office's file store (only what these screens use). */
export interface OfficeFileLite {
  id: string;
  name: string;
  mime: string;
  size: number;
  status: 'reading' | 'ready' | 'failed';
  branch_id: string | null;
  branch_name: string | null;
  folder?: string;
  created_at: string;
}

export type LibraryStatus = 'reading' | 'failed' | 'indexed' | 'empty' | 'not_indexed';

export interface LibrarySource {
  kind: 'file' | 'sop';
  id: string;
  title: string;
  name: string;
  mime: string;
  pages: number;
  status: LibraryStatus;
  scope: 'workspace' | 'branch' | 'department';
  scope_label: string;
  sop_scope: string | null;
  branch_id: string | null;
  department_id: string | null;
  passages: number;
  indexed_at: string | null;
  updated_at: string;
  restricted?: boolean;
}

export interface LibraryList {
  sources: LibrarySource[];
  passages: number;
  can_reindex: boolean;
  can_edit: boolean;
}

export interface LibraryPassage {
  n: number;
  source_kind: 'file' | 'sop' | 'sharepoint';
  source_id: string;
  title: string;
  heading: string;
  page: number | null;
  cite: string;
  text: string;
  score: number;
  similarity: number;
  strong: boolean;
  via: string[];
  url?: string | null;
  path?: string | null;
}

export interface LibraryScopeIn {
  branch_id: string | null;
  department_id: string | null;
}

export interface BulkResult {
  files: number;
  sops: number;
  skipped: { kind: 'file' | 'sop'; id: string; reason: 'not_allowed' | 'not_found' }[];
}

export type SopScope = 'workspace' | 'branch' | 'department' | 'library';

export interface AiSop {
  id: string;
  scope: SopScope;
  scope_id: string | null;
  scope_label: string;
  title: string;
  body: string;
  version: number;
  updated_by: string | null;
  updated_at: string;
  /** "draft" = written by AI from documents, waiting for a person; agents never see it. */
  status?: 'active' | 'draft';
  source_file_ids?: string[];
  source_files?: { id: string; name: string }[];
}

// ---------- Calls that need more than officeFetch ----------

/** A list the office pages with a cursor: the rows, the total (first page only) and where the next page starts. */
export interface Paged<T> {
  rows: T[];
  total: number | null;
  next: string | null;
}

async function officeList<T>(path: string): Promise<Paged<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-lang': savedLang() === 'en' ? 'en' : 'ms' },
    });
  } catch {
    throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const d = data as { message?: unknown; code?: unknown } | null;
    const message =
      typeof d?.message === 'string' && d.message
        ? d.message
        : res.status === 403
          ? 'The office does not allow you to do this.'
          : res.status === 401
            ? 'Your sign-in has ended. Refresh the page to sign in again.'
            : `The office refused (${res.status}).`;
    throw new OfficeError(message, res.status, typeof d?.code === 'string' ? d.code : '');
  }
  const total = res.headers.get('X-Total-Count');
  return { rows: Array.isArray(data) ? (data as T[]) : [], total: total ? Number(total) : null, next: res.headers.get('X-Next-Cursor') };
}

/** The office's file upload takes the raw bytes (POST /api/files?name=...), up to 20 MB. */
export const MAX_UPLOAD_MB = 20;

export async function uploadOfficeFile(file: File, opts: { branchId?: string | null } = {}): Promise<OfficeFileLite> {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new OfficeError(`${file.name} is over ${MAX_UPLOAD_MB} MB.`, 413, 'file_too_large');
  const q = new URLSearchParams({ name: file.name });
  if (opts.branchId) q.set('branch_id', opts.branchId);
  let res: Response;
  try {
    res = await fetch(`/api/files?${q}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        'content-type': 'application/octet-stream',
        'x-csrf-token': officeCsrf(),
        'x-file-type': file.type || '',
        'x-lang': savedLang() === 'en' ? 'en' : 'ms',
      },
      body: file,
    });
  } catch {
    throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
  }
  const data = (await res.json().catch(() => null)) as (OfficeFileLite & { message?: string; code?: string }) | null;
  if (!res.ok) throw new OfficeError(data?.message || `Upload failed (${res.status}).`, res.status, data?.code ?? '');
  return data as OfficeFileLite;
}

// ---------- Addresses of file bytes (same site: the office's cookie goes with them) ----------

export const fileUrl = (fileId: string, inline = false) => `/api/files/${id(fileId)}/download${inline ? '?inline=1' : ''}`;
export const exportUrl = (docId: string, format: 'pdf' | 'docx' | 'xlsx', inline = false) =>
  `/api/documents/${id(docId)}/export?format=${format}${inline ? '&inline=1' : ''}`;

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

// ---------- Calls ----------

export const docsApi = {
  companies: () => officeFetch<OfficeCompany[]>('GET', '/api/branches'),

  // Documents (routers/documents.py)
  documents: (opts: {
    status?: DocStatus | '';
    fix?: boolean;
    branchId?: string;
    q?: string;
    origin?: 'person' | 'agent' | '';
    agentId?: string;
    cursor?: string | null;
    limit?: number;
  } = {}) =>
    officeList<DocSummary>(
      `/api/documents${qs({
        status: opts.status,
        fix: opts.fix,
        branch_id: opts.branchId,
        q: opts.q?.trim(),
        origin: opts.origin,
        agent_id: opts.agentId,
        cursor: opts.cursor,
        limit: opts.limit ?? 300,
      })}`,
    ),
  documentStats: (opts: { branchId?: string; q?: string; origin?: string; agentId?: string } = {}) =>
    officeFetch<DocStats>('GET', `/api/documents/stats${qs({ branch_id: opts.branchId, q: opts.q?.trim(), origin: opts.origin, agent_id: opts.agentId })}`),
  reviewQueue: (opts: { branchId?: string; agentId?: string; cursor?: string | null; limit?: number } = {}) =>
    officeList<DocSummary>(
      `/api/documents/review-queue${qs({ branch_id: opts.branchId, agent_id: opts.agentId, cursor: opts.cursor, limit: opts.limit ?? 300 })}`,
    ),
  reviewCount: () => officeFetch<ReviewCount>('GET', '/api/documents/review-queue/count'),
  document: (docId: string) => officeFetch<DocDetail>('GET', `/api/documents/${id(docId)}`),
  versions: (docId: string) => officeFetch<DocVersion[]>('GET', `/api/documents/${id(docId)}/versions`),
  createDocument: (body: { branch_id: string | null; template_id?: string; title?: string; body?: string; values?: DocValues; task_id?: string }) =>
    officeFetch<DocDetail>('POST', '/api/documents', body),
  saveDocument: (docId: string, body: { title?: string; body?: string; values?: DocValues; note?: string }) =>
    officeFetch<DocDetail>('PATCH', `/api/documents/${id(docId)}`, body),
  /** The preview and checks for unsaved edits (nothing is stored). */
  previewDocument: (docId: string, body: { body?: string; values?: DocValues }) =>
    officeFetch<DocDetail>('POST', `/api/documents/${id(docId)}/preview`, body),
  setStatus: (docId: string, status: DocStatus) => officeFetch<DocDetail>('POST', `/api/documents/${id(docId)}/status`, { status }),
  approve: (docId: string, note = '') => officeFetch<DocDetail>('POST', `/api/documents/${id(docId)}/approve`, { note }),
  /** Back to the agent with a note (at least 3 characters); the agent revises it. */
  sendBack: (docId: string, note: string) => officeFetch<DocDetail>('POST', `/api/documents/${id(docId)}/send-back`, { note }),
  /** AI read-through: issues to look at (nothing is changed). */
  reviewWithAi: (docId: string) => officeFetch<{ issues: DocCheck[] }>('POST', `/api/documents/${id(docId)}/review`, {}),
  restore: (docId: string, version: number) => officeFetch<DocDetail>('POST', `/api/documents/${id(docId)}/restore`, { version }),
  deleteDocument: (docId: string) => officeFetch<void>('DELETE', `/api/documents/${id(docId)}`, {}),
  /** Rewrite a selected passage; returned, not saved. */
  rewrite: (docId: string, text: string, instruction: string) =>
    officeFetch<{ text: string }>('POST', `/api/documents/${id(docId)}/rewrite`, { text, instruction }),
  /** Fill the fields from a plain-language request (and up to 5 files); returned, not saved. */
  aiFill: (docId: string, request: string, fileIds: string[] = []) =>
    officeFetch<{ values: DocValues }>('POST', `/api/documents/${id(docId)}/ai-fill`, { request, file_ids: fileIds }),
  /** Write a whole free-form document from a request. */
  aiWrite: (request: string, branchId: string | null, fileIds: string[] = []) =>
    officeFetch<{ text: string }>('POST', '/api/documents/ai-write', { request, branch_id: branchId, file_ids: fileIds }),

  // Templates
  templates: () => officeFetch<DocTemplate[]>('GET', '/api/doc-templates'),
  createTemplate: (body: TemplateIn) => officeFetch<DocTemplate>('POST', '/api/doc-templates', body),
  updateTemplate: (templateId: string, body: TemplateIn) => officeFetch<DocTemplate>('PATCH', `/api/doc-templates/${id(templateId)}`, body),
  deleteTemplate: (templateId: string) => officeFetch<void>('DELETE', `/api/doc-templates/${id(templateId)}`, {}),
  /** The fields a template's text asks for ({{placeholders}}), keeping the settings already chosen. */
  detectFields: (body: string, fields: TemplateField[]) => officeFetch<TemplateField[]>('POST', '/api/doc-templates/detect', { body, fields }),
  templateFromDocx: (body: { file_id: string; name: string; prefix: string; kind?: string; branch_id?: string | null }) =>
    officeFetch<DocTemplate>('POST', '/api/doc-templates/from-docx', body),

  // Company kits
  kits: () => officeFetch<CompanyKit[]>('GET', '/api/company-kits'),
  kit: (branchId: string) => officeFetch<CompanyKit>('GET', `/api/company-kits/${id(branchId)}`),
  saveKit: (branchId: string, body: { data: Record<string, unknown>; logo_file_id: string | null }) =>
    officeFetch<CompanyKit>('PUT', `/api/company-kits/${id(branchId)}`, body),

  // Submission packs (routers/packs.py)
  packs: () => officeFetch<Pack[]>('GET', '/api/packs'),
  pack: (packId: string) => officeFetch<Pack>('GET', `/api/packs/${id(packId)}`),
  createPack: (body: { title: string; description: string; branch_id: string | null; items: DraftItem[] }) => officeFetch<Pack>('POST', '/api/packs', body),
  updatePack: (packId: string, body: { title?: string; description?: string; items?: DraftItem[] }) =>
    officeFetch<Pack>('PATCH', `/api/packs/${id(packId)}`, body),
  deletePack: (packId: string) => officeFetch<void>('DELETE', `/api/packs/${id(packId)}`, {}),
  draftChecklist: (description: string) => officeFetch<{ items: DraftItem[] }>('POST', '/api/packs/draft-checklist', { description }),
  autoMatch: (packId: string) => officeFetch<{ pack: Pack; matched: number }>('POST', `/api/packs/${id(packId)}/auto-match`, {}),
  compile: (packId: string) =>
    officeFetch<{ pack: Pack; file_id: string; pages: number; skipped: string[] }>('POST', `/api/packs/${id(packId)}/compile`, {}),
  delegate: (packId: string, agentId: string, note: string) =>
    officeFetch<{ task_id: string }>('POST', `/api/packs/${id(packId)}/delegate`, { agent_id: agentId, note }),
  agents: () => officeFetch<OfficeAgent[]>('GET', '/api/agents'),

  // Files, for the pickers (attach a file to a pack item or to an AI request)
  findFiles: (opts: { q?: string; branchId?: string | null; limit?: number } = {}) =>
    officeList<OfficeFileLite>(`/api/files${qs({ q: opts.q?.trim(), branch_id: opts.branchId, limit: opts.limit ?? 40 })}`),

  // Guidelines (routers/library.py, bulk_delete.py)
  library: () => officeFetch<LibraryList>('GET', '/api/library'),
  librarySearch: (q: string) => officeFetch<LibraryPassage[]>('GET', `/api/library/search${qs({ q: q.trim() })}`),
  /** Put a file in the guidelines (for a place), or take it out. */
  setLibrary: (fileId: string, library: boolean, scope?: LibraryScopeIn) =>
    officeFetch<unknown>('PATCH', `/api/files/${id(fileId)}/library`, { library, ...(scope ?? {}) }),
  /** Keep a guideline to its department's agents and managers, or open it to all. */
  setRestricted: (fileId: string, restricted: boolean) =>
    officeFetch<unknown>('PATCH', `/api/files/${id(fileId)}/library`, { library: true, restricted }),
  reindex: () => officeFetch<{ state: 'queued' | 'done' }>('POST', '/api/library/reindex', {}),
  /** Delete many files and SOPs at once; the office checks each and skips, with a reason, what it refuses. */
  bulkDelete: async (sel: { files?: string[]; sops?: string[] }): Promise<BulkResult> => {
    const total: BulkResult = { files: 0, sops: 0, skipped: [] };
    const items: (readonly ['file' | 'sop', string])[] = [
      ...[...new Set(sel.files ?? [])].map((x) => ['file', x] as const),
      ...[...new Set(sel.sops ?? [])].map((x) => ['sop', x] as const),
    ];
    for (let i = 0; i < items.length; i += 500) {
      const part = items.slice(i, i + 500);
      const r = await officeFetch<BulkResult>('POST', '/api/library/delete', {
        files: part.filter(([k]) => k === 'file').map(([, v]) => v),
        sops: part.filter(([k]) => k === 'sop').map(([, v]) => v),
      });
      total.files += r.files;
      total.sops += r.sops;
      total.skipped.push(...r.skipped);
    }
    return total;
  },

  // AI SOPs (routers/sops.py)
  sops: () => officeFetch<AiSop[]>('GET', '/api/sops'),
  createSop: (body: { title: string; body: string; scope: SopScope; scope_id: string | null }) => officeFetch<AiSop>('POST', '/api/sops', body),
  updateSop: (sopId: string, body: { title?: string; body?: string; status?: 'active' | 'draft' }) =>
    officeFetch<AiSop>('PATCH', `/api/sops/${id(sopId)}`, body),
  deleteSop: (sopId: string) => officeFetch<void>('DELETE', `/api/sops/${id(sopId)}`, {}),
};

// ---------- P154: documents, guidelines, linked folders, SOPs additions ----------

/** P80 SharePoint and OneDrive folders in the guidelines (routers/linked_sources.py). */
export type LinkedStatus = 'syncing' | 'ready' | 'needs_reconnect' | 'error';
export type LinkedFileStatus = 'indexed' | 'empty' | 'held' | 'too_large' | 'failed';

export interface LinkedSource {
  id: string;
  name: string;
  provider: string;
  is_folder: boolean;
  web_url: string;
  branch_id: string | null;
  scope_label: string;
  status: LinkedStatus;
  last_error: string | null;
  last_sync_at: string | null;
  files_indexed: number;
  files_held: number;
  files_failed: number;
  files_seen: number;
  passages: number;
  capped: boolean;
  connected_by_name: string;
  connected_by_me: boolean;
  can_manage: boolean;
}

export interface LinkedList {
  sources: LinkedSource[];
  can_connect: boolean;
  /** P120: may ask for a folder (the person above them approves it). */
  can_request?: boolean;
  can_draft_sops: boolean;
  max_files: number;
}

export interface LinkPreview {
  name: string;
  is_folder: boolean;
  web_url: string;
  provider: string;
  files: number;
  skipped: number;
  capped: boolean;
  partial?: boolean;
  already: boolean;
}

export interface LinkedFile {
  id: string;
  name: string;
  path: string;
  web_url: string;
  status: LinkedFileStatus;
  passages: number;
  error: string | null;
  indexed_at: string | null;
}

/** P120: a person's request that someone above them approves (only what the folder request list needs). */
export interface PersonRequest {
  id: string;
  kind: string;
  title: string;
  note: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  approver_name: string | null;
  decision_note: string;
  can_cancel?: boolean;
}

/** The person's own Microsoft 365 connection, as far as SharePoint needs it. */
export interface MsConfigLite {
  configured: boolean;
}
export interface MsAccountLite {
  connected: boolean;
  files_ok?: boolean;
}

const LINKED = '/api/library/linked';
const LINK_HOSTS = /^(?:[a-z0-9-]+\.)*sharepoint\.com$|^onedrive\.live\.com$|^1drv\.ms$/i;

/** The same first check as the office (which decides): an https SharePoint or OneDrive link. */
export function looksLikeLink(raw: string): boolean {
  const v = raw.trim();
  if (!v || /\s/.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') && LINK_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * P171 (Fitri, 2 Dec 2026: "SharePoint links are detected, but OneDrive links are not"): what kind of link was pasted, to
 * say so under the box before it is checked. `onedrive_personal` (onedrive.live.com, 1drv.ms) opens only with a personal
 * Microsoft account; the office decides everything else.
 */
export type LinkKind = 'sharepoint' | 'sharepoint_list' | 'onedrive' | 'onedrive_personal';
export function linkKind(raw: string): LinkKind | null {
  if (!looksLikeLink(raw)) return null;
  const u = new URL(raw.trim());
  const host = u.hostname.toLowerCase();
  if (host === 'onedrive.live.com' || host === '1drv.ms') return 'onedrive_personal';
  if (/\/lists\//i.test(u.pathname) || u.pathname.startsWith('/:l:/')) return 'sharepoint_list';
  return host.endsWith('-my.sharepoint.com') ? 'onedrive' : 'sharepoint';
}

export const linkedApi = {
  list: () => officeFetch<LinkedList>('GET', LINKED),
  files: (sourceId: string) => officeFetch<LinkedFile[]>('GET', `${LINKED}/${id(sourceId)}/files`),
  preview: (url: string) => officeFetch<LinkPreview>('POST', `${LINKED}/resolve`, { url: url.trim() }),
  connect: (url: string, branchId: string | null) => officeFetch<LinkedSource>('POST', LINKED, { url: url.trim(), branch_id: branchId }),
  sync: (sourceId: string) => officeFetch<LinkedSource>('POST', `${LINKED}/${id(sourceId)}/sync`, {}),
  disconnect: (sourceId: string) => officeFetch<void>('DELETE', `${LINKED}/${id(sourceId)}`, {}),
  /** AI writes SOP drafts from the folder's files (all, or the ones named); they wait on the AI SOPs tab. */
  draftSops: (sourceId: string, fileIds?: string[]) =>
    officeFetch<{ jobs: string[]; count: number }>('POST', `${LINKED}/${id(sourceId)}/sops`, fileIds ? { file_ids: fileIds } : {}),
  /** P120: ask for a folder; the person above approves it on their Approvals page. */
  ask: (url: string, branchId: string | null, note: string) =>
    officeFetch<PersonRequest & { approver_name: string | null }>('POST', `${LINKED}/requests`, { url: url.trim(), branch_id: branchId, note: note.trim() }),
  myRequests: () => officeFetch<{ mine: PersonRequest[] }>('GET', '/api/requests'),
  cancelRequest: (requestId: string) => officeFetch<PersonRequest>('POST', `/api/requests/${id(requestId)}/cancel`, {}),
  msConfig: () => officeFetch<MsConfigLite>('GET', '/api/integrations/microsoft'),
  msAccount: () => officeFetch<MsAccountLite>('GET', '/api/integrations/microsoft/account'),
  /** Microsoft 365 sign-in that also asks to read files (read only); the browser then goes to `url`. */
  msConnectWithFiles: () => officeFetch<{ url: string }>('POST', '/api/integrations/microsoft/connect', { with_files: true }),
  /** P171: a personal Microsoft account (Outlook.com, Hotmail) signs in again, or is added, allowing it to read its OneDrive. */
  msConnectPersonalOneDrive: () => officeFetch<{ url: string }>('POST', '/api/integrations/microsoft/connect', { with_files: true, onedrive_personal: true }),
};

/** The agents a document can be filtered by (GET /api/agents; only what the filter needs). */
export interface AgentLite {
  id: string;
  name: string;
  branch_id: string;
  clone_of?: string | null;
}
