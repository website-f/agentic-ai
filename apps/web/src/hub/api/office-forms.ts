/**
 * P153: the office's Forms and AI reports, called straight from Prima (views/office/Forms.tsx, Reports.tsx). Shapes follow
 * the office: apps/api/agentic/api/routers/forms.py and reports.py (and the office's own screens in
 * apps/web/src/lib/forms.ts and office-data.ts). The office checks every permission again: seeing and handing in forms is
 * forms.view, adding, changing and reviewing them is forms.manage (for the companies the person runs).
 *
 * Files stay in the office's own file store. Handing in is two steps, as on the office's screen: each file is uploaded to
 * the person's own workspace (POST /api/desk/files, the raw file as the body: the office does not take a multipart form
 * there), then the form is handed in with those file ids (POST /api/forms/{id}/submit).
 */
import { OfficeError, officeCsrf, officeFetch } from './office';
import { savedLang } from '../i18n';

// ---------- Forms ----------

export type FormKind = 'claim' | 'advance' | 'payroll' | 'request' | 'report' | 'record' | 'checklist' | 'other';

export const FORM_KINDS: { value: FormKind; label: string }[] = [
  { value: 'claim', label: 'Claim' },
  { value: 'advance', label: 'Advance' },
  { value: 'payroll', label: 'Salary record' },
  { value: 'request', label: 'Request' },
  { value: 'report', label: 'Report' },
  { value: 'record', label: 'Record' },
  { value: 'checklist', label: 'Checklist' },
  { value: 'other', label: 'Other' },
];

export interface FormSchedule {
  every?: 'none' | 'once' | 'month' | 'year';
  from_day?: number;
  to_day?: number;
  month?: number;
  due_on?: string;
}

/** Where the signed-in person stands on a form's current round. */
export type FormState = 'accepted' | 'submitted' | 'returned' | 'draft' | 'upcoming' | 'open' | 'due_soon' | 'late' | 'anytime';

export interface FormFile {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface FormSubmission {
  id: string;
  period: string;
  status: 'draft' | 'submitted' | 'returned' | 'accepted';
  made_by: 'person' | 'agent';
  note: string;
  review_note: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  task_id: string | null;
  files: FormFile[];
}

export interface CompanyForm {
  id: string;
  name: string;
  description: string;
  kind: FormKind;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  schedule: FormSchedule;
  guide: string;
  status: 'active' | 'archived';
  /** The blank to download (null: the form has no file of its own). */
  template: FormFile | null;
  period: string;
  opens: string | null;
  due: string | null;
  state: FormState;
  mine: FormSubmission | null;
  can_manage: boolean;
  /** This person is one of those who hand it in (owners and admins are not). */
  expected: boolean;
  /** For managers; "waiting" = handed in, not yet accepted or returned. */
  progress: { expected: number; submitted: number; accepted: number; waiting: number } | null;
}

export interface FormStarter {
  key: string;
  kind: FormKind;
  name: string;
  description: string;
  schedule: FormSchedule;
}

export type HandState = 'missing' | 'late' | FormSubmission['status'];

/** Who handed in one round (GET /api/forms/{id}/submissions). `period` null: a form handed in whenever needed. */
export interface FormRound {
  period: string | null;
  periods: string[];
  people: { user_id: string; name: string; state: HandState; submission: FormSubmission | null }[];
}

export interface FormBody {
  name: string;
  description?: string;
  kind: FormKind;
  branch_id?: string | null;
  department_id?: string | null;
  file_id?: string | null;
  schedule: FormSchedule;
  guide?: string;
}

/** Who can take "Ask AI to fill it" (GET /api/desk/ask-targets): the person's own AI workers first. */
export interface AskTarget {
  id: string;
  name: string;
  role: string;
  color: string;
  is_twin: boolean;
}

export interface AskResult {
  task_id: string;
  agent: { id: string; name: string };
  /** Why the worker cannot start right away (e.g. out of hours), in the office's words. */
  note: string | null;
}

/** A file kept in the person's own workspace (POST /api/desk/files answers the office's file record). */
export interface UploadedFile extends FormFile {
  [k: string]: unknown;
}

/** The office takes files up to this size (documents/service.py MAX_FILE_BYTES). */
export const MAX_UPLOAD_MB = 20;

const id = encodeURIComponent;

/**
 * Upload one file to the person's own workspace in the office's file store, with progress (0..1). The body is the file
 * itself (the office reads the raw stream), the name and company go in the address.
 */
export function uploadFile(
  file: File,
  opts: { branchId?: string | null; onProgress?: (part: number) => void; signal?: AbortSignal } = {},
): Promise<UploadedFile> {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return Promise.reject(new OfficeError(`${file.name} is over ${MAX_UPLOAD_MB} MB.`, 413, 'file_too_large'));
  }
  if (!file.size) return Promise.reject(new OfficeError(`${file.name} is empty.`, 400, 'empty_file'));
  const q = new URLSearchParams({ name: file.name.slice(0, 200) });
  if (opts.branchId) q.set('branch_id', opts.branchId);
  return new Promise<UploadedFile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/desk/files?${q}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader('x-csrf-token', officeCsrf());
    xhr.setRequestHeader('x-file-type', (file.type || '').slice(0, 120));
    xhr.setRequestHeader('x-lang', savedLang() === 'en' ? 'en' : 'ms');
    if (opts.onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress!(e.loaded / e.total);
    opts.signal?.addEventListener('abort', () => xhr.abort());
    xhr.onerror = () => reject(new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network'));
    xhr.onabort = () => reject(new OfficeError('Upload stopped.', 0, 'aborted'));
    xhr.onload = () => {
      let data: (Record<string, unknown> & { message?: unknown; code?: unknown; detail?: unknown }) | null = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) return resolve(data as UploadedFile);
      let message = typeof data?.message === 'string' ? data.message : typeof data?.detail === 'string' ? data.detail : '';
      if (!message && xhr.status === 413) message = 'This file is too big to upload.';
      if (!message && xhr.status === 403) message = 'The office does not allow you to do this.';
      reject(new OfficeError(message || `The office refused (${xhr.status}).`, xhr.status, typeof data?.code === 'string' ? data.code : ''));
    };
    xhr.send(file);
  });
}

export const officeForms = {
  /** The forms this person sees: the active ones, or the archived ones (managers). */
  list: (archived = false) => officeFetch<CompanyForm[]>('GET', `/api/forms${archived ? '?archived=true' : ''}`),
  /** One form (the office has no single-form read: it is found in the lists, active first). */
  get: async (formId: string): Promise<CompanyForm | null> => {
    const active = await officeForms.list(false);
    const hit = active.find((f) => f.id === formId);
    if (hit) return hit;
    try {
      return (await officeForms.list(true)).find((f) => f.id === formId) ?? null;
    } catch {
      return null;
    }
  },
  /** The ready-made forms a manager can add (in the office's language). */
  starters: () => officeFetch<FormStarter[]>('GET', '/api/forms/starters'),
  /** Add a ready-made form for one company, or for every company (branchId null, whole-office managers). */
  addStarter: (key: string, branchId: string | null, departmentId: string | null) =>
    officeFetch<CompanyForm>('POST', '/api/forms/starters', { key, branch_id: branchId || null, department_id: departmentId || null }),
  add: (body: FormBody) => officeFetch<CompanyForm>('POST', '/api/forms', body),
  change: (formId: string, body: Partial<FormBody> & { status?: 'active' | 'archived' }) =>
    officeFetch<CompanyForm>('PATCH', `/api/forms/${id(formId)}`, body),
  archive: (formId: string) => officeFetch<void>('DELETE', `/api/forms/${id(formId)}`, {}),
  restore: (formId: string) => officeFetch<CompanyForm>('PATCH', `/api/forms/${id(formId)}`, { status: 'active' }),
  /** Hand in the files already uploaded (uploadFile) for the person's current round, or the round named. */
  submit: (formId: string, body: { file_ids: string[]; note?: string; period?: string }) =>
    officeFetch<CompanyForm>('POST', `/api/forms/${id(formId)}/submit`, body),
  /**
   * Upload the new files, then hand them in with the ones already uploaded (`keep`). Progress is over all the new
   * files together (0..1).
   */
  handIn: async (
    f: Pick<CompanyForm, 'id' | 'branch_id'>,
    opts: { files?: File[]; keep?: FormFile[]; note?: string; period?: string; onProgress?: (part: number) => void; signal?: AbortSignal },
  ): Promise<CompanyForm> => {
    const files = opts.files ?? [];
    const total = files.reduce((s, x) => s + x.size, 0) || 1;
    let done = 0;
    const ids = (opts.keep ?? []).map((x) => x.id);
    for (const file of files) {
      const up = await uploadFile(file, {
        branchId: f.branch_id,
        signal: opts.signal,
        onProgress: (p) => opts.onProgress?.((done + p * file.size) / total),
      });
      done += file.size;
      ids.push(up.id);
    }
    return officeForms.submit(f.id, { file_ids: ids, note: opts.note, period: opts.period });
  },
  /** Who handed in a round (managers). Without a period: the round the form's card shows. */
  submissions: (formId: string, period?: string) =>
    officeFetch<FormRound>('GET', `/api/forms/${id(formId)}/submissions${period ? `?period=${id(period)}` : ''}`),
  /** Accept what was handed in, or return it with what to fix (managers). */
  review: (submissionId: string, decision: 'accept' | 'return', note = '') =>
    officeFetch<FormSubmission>('POST', `/api/form-submissions/${id(submissionId)}/review`, { decision, note }),
  /** Ask an AI worker to fill the form from what the person says and attaches; it comes back as their draft. */
  ask: (formId: string, body: { text: string; file_ids?: string[]; agent_id?: string | null }) =>
    officeFetch<AskResult>('POST', `/api/forms/${id(formId)}/ask`, body),
  askTargets: () => officeFetch<AskTarget[]>('GET', '/api/desk/ask-targets'),
  /** The blank form's bytes (same site, the office's cookie goes with it). */
  blankUrl: (formId: string) => `/api/forms/${id(formId)}/download`,
  /** A handed-in file. */
  fileUrl: (fileId: string) => `/api/files/${id(fileId)}/download`,
};

/** Still to do for this person, most urgent first (late, due soon, returned, AI draft, open). */
export const FORM_TODO: FormState[] = ['late', 'due_soon', 'returned', 'draft', 'open'];

export function needsMe(f: CompanyForm): boolean {
  return FORM_TODO.includes(f.state) && (f.expected || !!f.mine);
}

export function formUrgency(f: CompanyForm): number {
  const i = FORM_TODO.indexOf(f.state);
  return i < 0 ? FORM_TODO.length + (f.state === 'upcoming' ? 0 : f.state === 'anytime' ? 1 : 2) : i;
}

// ---------- AI reports ----------

export interface ReportTable {
  title: string;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface OfficeReport {
  id: string;
  title: string;
  summary: string;
  /** Markdown; only on the one-report read. */
  body: string | null;
  tables: ReportTable[] | null;
  table_count: number;
  row_count: number;
  labels: string[];
  agent_id: string | null;
  agent_name: string | null;
  agent_color: string | null;
  branch_id: string | null;
  branch_name: string | null;
  task_id: string | null;
  task_title: string | null;
  created_at: string;
}

export interface ReportsPage {
  items: OfficeReport[];
  /** The token for older reports (null: the last page). */
  next: string | null;
  /** Reports matching, sent with the first page only. */
  total: number | null;
}

/** The list reads its paging headers (X-Next-Cursor, X-Total-Count), which officeFetch does not return. */
async function reportsPage(opts: { cursor?: string | null; limit?: number; q?: string; branchId?: string; agentId?: string; label?: string } = {}): Promise<ReportsPage> {
  const p = new URLSearchParams({ limit: String(opts.limit ?? 100) });
  if (opts.cursor) p.set('cursor', opts.cursor);
  if (opts.q?.trim()) p.set('q', opts.q.trim());
  if (opts.branchId) p.set('branch_id', opts.branchId);
  if (opts.agentId) p.set('agent_id', opts.agentId);
  if (opts.label) p.set('label', opts.label);
  let res: Response;
  try {
    res = await fetch(`/api/reports?${p}`, {
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-lang': savedLang() === 'en' ? 'en' : 'ms' },
    });
  } catch {
    throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const d = data as { message?: unknown; code?: unknown } | null;
    let message = typeof d?.message === 'string' ? d.message : '';
    if (!message && res.status === 403) message = 'The office does not allow you to do this.';
    if (!message && res.status === 401) message = 'Your sign-in has ended. Refresh the page to sign in again.';
    throw new OfficeError(message || `The office refused (${res.status}).`, res.status, typeof d?.code === 'string' ? d.code : '');
  }
  const total = res.headers.get('x-total-count');
  return {
    items: Array.isArray(data) ? (data as OfficeReport[]) : [],
    next: res.headers.get('x-next-cursor') || null,
    total: total != null && total !== '' && !Number.isNaN(Number(total)) ? Number(total) : null,
  };
}

export const officeReports = {
  /** Newest first, a page at a time (`cursor` from the page before). */
  page: reportsPage,
  /** One report with its text and tables. */
  get: (reportId: string) => officeFetch<OfficeReport>('GET', `/api/reports/${id(reportId)}`),
  /** One table as a CSV file (formula-like cells made safe by the office). */
  csvUrl: (reportId: string, n: number) => `/api/reports/${id(reportId)}/table/${n}.csv`,
};
