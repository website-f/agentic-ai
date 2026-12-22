/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima ... the file storage still act the same"): typed calls
 * for the Library's file browser and search inside files, drawn by Prima's own screens (views/office/library/*). The
 * files stay in the office's file store (Grey S3); Prima only calls the office's own API on the same site, with the
 * office's cookie and CSRF token (officeFetch). The office checks every permission again.
 *
 * Shapes follow the office: apps/api/agentic/api/routers/{files,company_files,intake,library,search,bulk_delete}.py
 * (and the office's own screens: apps/web/src/lib/{explorer,intake,library-units,search,documents}.ts).
 *
 * Uploads: /api/intake and /api/files read the request body as the file's raw bytes (not a multipart form), so the
 * upload here is its own XMLHttpRequest with the office's CSRF token (officeCsrf), for per-file progress.
 */
import { savedLang } from '../i18n';
import { OfficeError, office, officeCsrf, officeFetch, type OfficeUnit, type OfficeUnitKey } from './office';

export type { OfficeUnit, OfficeUnitKey };

const enc = encodeURIComponent;
const lang = () => (savedLang() === 'en' ? 'en' : 'ms');

function qs(params: Record<string, string | number | boolean | string[] | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v)) v.forEach((x) => x && p.append(k, x));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

// ---------- Shapes ----------

export type FileStatus = 'reading' | 'ready' | 'failed';
export type FileOrigin = 'uploaded' | 'person' | 'agent';
export type ReviewStatus = 'draft' | 'waiting' | 'sent_back' | 'approved';

/** A file as the office sends it (routers/files.py FileOut). */
export interface LibFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  status: FileStatus;
  pages: number;
  ocr: boolean;
  kind: string;
  title: string;
  summary: string;
  fields: Record<string, string>;
  expires_on: string | null;
  expired: boolean;
  error: string | null;
  source: 'upload' | 'generated' | 'download';
  branch_id: string | null;
  branch_name: string | null;
  task_id: string | null;
  agent_id: string | null;
  /** "user:<id>" for a person; an agent's files carry agent_id and agent_name. */
  created_by: string;
  created_at: string;
  text?: string | null;
  text_length?: number | null;
  library?: boolean;
  department_id?: string | null;
  restricted?: boolean;
  folder?: string;
  source_path?: string;
  batch_id?: string | null;
  sensitive?: { credentials?: string[]; personal_ids?: number; reason?: string | null } | null;
  quarantined?: boolean;
  origin?: FileOrigin;
  agent_name?: string | null;
  agent_color?: string | null;
  task_title?: string | null;
  workflow_run_id?: string | null;
  workflow_run_title?: string | null;
  document_id?: string | null;
  review_status?: ReviewStatus | null;
  labels?: string[];
  original_size?: number | null;
  keywords?: string[];
  folder_by?: string;
  /** P212: false when it was shared with them to read. */
  can_change?: boolean | null;
}

export interface FolderInfo {
  path: string;
  /** Everything under it, sub-folders included. */
  files: number;
  /** Files sitting in this folder itself. */
  direct?: number;
  size: number;
  kinds: Record<string, number>;
  flagged: number;
}

export interface FileTree {
  folders: FolderInfo[];
  total_files: number;
  total_size: number;
  root_files?: number;
}

export interface FileStats {
  total: number;
  upload: number;
  generated: number;
  expiring: number;
  reading: number;
  agent?: number;
  person?: number;
  uploaded?: number;
  download?: number;
  library?: number;
  in_tasks?: number;
}

export interface LabelCount {
  label: string;
  count: number;
}
export interface KeywordCount {
  keyword: string;
  count: number;
}

export interface SheetData {
  name: string;
  rows: unknown[][];
  columns: number | string[];
  truncated: boolean;
}

/** GET /api/files/{id}/view: what the preview shows. */
export type FileViewData =
  | { type: 'table'; sheets: SheetData[] }
  | { type: 'html'; html: string }
  | { type: 'text'; text: string }
  | { type: 'pdf' }
  | { type: 'image' }
  | { type: 'media'; mime: string }
  | { type: 'none' };

export type IntakeStatus = 'unpacking' | 'reading' | 'sorting' | 'ready' | 'failed';
export const INTAKE_ACTIVE: IntakeStatus[] = ['unpacking', 'reading', 'sorting'];

export interface IntakeReport {
  by_kind?: Record<string, number>;
  by_department?: Record<string, number>;
  library?: number;
  flagged?: { file_id: string; name: string; reasons: string[]; detail: string }[];
  skipped?: { path: string; reason: string }[];
  /** P159: uploaded with "AI reads later": waiting (every file still going up) or started. */
  read_later?: { waiting: boolean; since?: string; at?: string };
}

/** One upload (routers/intake.py). */
export interface IntakeBatch {
  id: string;
  branch_id: string | null;
  name: string;
  status: IntakeStatus;
  total: number;
  done: number;
  report: IntakeReport | null;
  error: string | null;
  created_at: string;
  created_by: string;
}

/** The files of one piece of work (GET /api/files/by-task). */
export interface TaskFiles {
  task_id: string;
  title: string;
  status: string;
  agent_name: string | null;
  agent_color: string | null;
  branch_id: string | null;
  branch_name: string | null;
  latest: string;
  count: number;
  files: LibFile[];
}

/** A document waiting for review (GET /api/documents/review-queue), the fields the list shows. */
export interface ReviewDoc {
  id: string;
  title: string;
  kind: string;
  number: string;
  branch_name: string | null;
  agent_name: string | null;
  updated_at: string;
  review_status?: ReviewStatus;
}

export interface BulkDeleteResult {
  files: number;
  sops: number;
  skipped: { kind: 'file' | 'sop'; id: string; reason: 'not_allowed' | 'not_found' }[];
}

export type HitType = 'file' | 'sop' | 'document' | 'template' | 'page';
export const HIT_TYPES: HitType[] = ['file', 'sop', 'document', 'template', 'page'];

export interface SearchHit {
  type: HitType;
  id: string;
  title: string;
  subtitle: string;
  page: number | null;
  /** HTML-escaped text with <mark> around the matches: render with markParts(), never as HTML. */
  snippet: string;
  score: number;
  url: string;
  heading: string;
  branch_id: string | null;
  company: string;
  folder: string;
  kind: string;
  department: string;
  draft: boolean;
  pages_matched: number;
  via: string[];
}

export interface SearchResult {
  q: string;
  hits: SearchHit[];
  total: number;
  next_cursor: string | null;
  corrected: string[];
  groups: Partial<Record<HitType, number>>;
  took_ms: number;
}

export interface SearchSuggestion {
  text: string;
  kind: 'term' | 'title' | 'heading' | 'recent';
  type?: HitType | null;
  id?: string | null;
  url?: string | null;
  page?: number | null;
  branch_id?: string | null;
}

export interface SearchFilters {
  q: string;
  branch_id?: string;
  type?: HitType;
  kind?: string;
  department_id?: string;
  source?: 'upload' | 'agent' | 'person';
}

/** A passage of a guideline the AI searches and cites (GET /api/library/search). */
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

/** A page of a list the office pages with X-Next-Cursor and X-Total-Count. */
export interface Paged<T> {
  items: T[];
  next: string | null;
  total: number | null;
}

// ---------- Reads with paging headers ----------

/** GET with the office's paging headers (officeFetch returns the body only). Same cookie, same refusals. */
async function getPaged<T>(path: string): Promise<Paged<T>> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', headers: { accept: 'application/json', 'x-lang': lang() } });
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
  return { items: Array.isArray(data) ? (data as T[]) : [], next: res.headers.get('x-next-cursor') || null, total: total ? Number(total) : null };
}

// ---------- Places and paths ----------

/** "/A//B/ " -> "A/B". */
export function cleanFolder(path: string): string {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/');
}
export const joinPath = (parent: string, name: string) => cleanFolder(parent ? `${parent}/${name}` : name);
export function parentOf(path: string): string {
  const p = cleanFolder(path);
  const cut = p.lastIndexOf('/');
  return cut < 0 ? '' : p.slice(0, cut);
}
export function baseName(path: string): string {
  const p = cleanFolder(path);
  return p.slice(p.lastIndexOf('/') + 1);
}
/** "A/B/C" -> ["A", "A/B", "A/B/C"]. */
export function folderChain(path: string): string[] {
  const parts = cleanFolder(path).split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}
/** Why a folder name will not do, or null. */
export function folderNameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Give the folder a name.';
  if (/[/\\]/.test(n)) return 'A folder name cannot hold / or \\.';
  if (n === '.' || n === '..') return 'Pick another name.';
  if (n.length > 100) return 'Keep the name under 100 characters.';
  return null;
}

/** Where files sit: a company, or a Library unit (one department of a company). */
export interface Space {
  branchId: string;
  departmentId?: string | null;
}
const place = (s: Space) => ({ branch_id: s.branchId, ...(s.departmentId ? { department_id: s.departmentId } : {}) });

export interface FolderNode {
  path: string;
  name: string;
  /** Files in this folder and everything under it. */
  files: number;
  flagged: number;
  size: number;
  children: FolderNode[];
}

/** The office's flat folder list as a tree (the office sends every parent with counts already added up). */
export function buildTree(folders: FolderInfo[]): FolderNode {
  const root: FolderNode = { path: '', name: '', files: 0, flagged: 0, size: 0, children: [] };
  const byPath = new Map<string, FolderNode>([['', root]]);
  const node = (path: string): FolderNode => {
    const hit = byPath.get(path);
    if (hit) return hit;
    const cut = path.lastIndexOf('/');
    const parent = node(cut < 0 ? '' : path.slice(0, cut));
    const n: FolderNode = { path, name: cut < 0 ? path : path.slice(cut + 1), files: 0, flagged: 0, size: 0, children: [] };
    parent.children.push(n);
    byPath.set(path, n);
    return n;
  };
  const cumulative = folders.some((f) => f.direct !== undefined);
  for (const f of folders) {
    const path = cleanFolder(f.path);
    const n = node(path);
    if (cumulative) {
      n.files = f.files;
      n.flagged = f.flagged;
      n.size = f.size;
    } else {
      let p: string | null = path;
      while (p !== null) {
        const at = byPath.get(p)!;
        at.files += f.files;
        at.flagged += f.flagged;
        at.size += f.size;
        p = p === '' ? null : p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      }
    }
  }
  if (cumulative) for (const c of root.children) root.size += c.size;
  const sort = (n: FolderNode) => {
    n.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    n.children.forEach(sort);
  };
  sort(root);
  return root;
}

export function findNode(root: FolderNode, path: string): FolderNode | null {
  if (!path) return root;
  for (const c of root.children) {
    if (c.path === path) return c;
    if (path.startsWith(`${c.path}/`)) return findNode(c, path);
  }
  return null;
}

/** Every folder path under the root, in tree order. */
export function allFolders(root: FolderNode): { path: string; name: string; depth: number }[] {
  const out: { path: string; name: string; depth: number }[] = [];
  const walk = (n: FolderNode, depth: number) => {
    for (const c of n.children) {
      out.push({ path: c.path, name: c.name, depth });
      walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

// ---------- Links (same site, the office's cookie) ----------

/** The file itself (`inline`: shown in the browser when it is a PDF, a picture, audio or video). */
export const fileDownloadUrl = (id: string, inline = false) => `/api/files/${enc(id)}/download${inline ? '?inline=1' : ''}`;
/** Something the browser can show for every file: PDFs and pictures as they are, Office files as a PDF of their text. */
export const filePreviewUrl = (id: string, page?: number | null) => `/api/files/${enc(id)}/preview${page && page > 0 ? `#page=${page}` : ''}`;

/** A ZIP of a company (or unit), one folder and everything under it, one upload, or chosen files. */
export function archiveUrl(p: { branchId?: string | null; departmentId?: string | null; folder?: string | null; batchId?: string | null; ids?: string[] }): string {
  return `/api/files/archive${qs({
    branch_id: p.branchId,
    folder: p.folder ? cleanFolder(p.folder) : undefined,
    batch_id: p.batchId,
    ids: p.ids?.length ? p.ids.join(',') : undefined,
    department_id: p.departmentId,
  })}`;
}

// ---------- What a file is ----------

export type FileType = 'pdf' | 'word' | 'sheet' | 'slides' | 'image' | 'text' | 'media' | 'archive' | 'other';

export function fileType(f: { mime?: string | null; name?: string | null }): FileType {
  const m = (f.mime ?? '').toLowerCase();
  const n = (f.name ?? '').toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m.includes('wordprocessingml') || m.includes('msword') || m.includes('opendocument.text') || /\.(docx?|odt|rtf)$/.test(n)) return 'word';
  if (m.includes('spreadsheetml') || m.includes('ms-excel') || m.includes('opendocument.spreadsheet') || m === 'text/csv' || /\.(xlsx?|ods|csv|tsv)$/.test(n)) return 'sheet';
  if (m.includes('presentationml') || m.includes('ms-powerpoint') || m.includes('opendocument.presentation') || /\.(pptx?|odp)$/.test(n)) return 'slides';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/') || m.startsWith('video/')) return 'media';
  if (m.includes('zip') || /\.(zip|rar|7z)$/.test(n)) return 'archive';
  if (m.startsWith('text/') || m.includes('json') || /\.(txt|md|json|log|xml)$/.test(n)) return 'text';
  return 'other';
}

export const FILE_TYPE_LABEL: Record<FileType, string> = {
  pdf: 'PDF',
  word: 'Word',
  sheet: 'Spreadsheet',
  slides: 'Slides',
  image: 'Image',
  text: 'Text',
  media: 'Audio or video',
  archive: 'Zip',
  other: 'Other',
};

/** The office's sorting kinds (intake.sort.KINDS). */
export const KINDS: { key: string; label: string }[] = [
  { key: 'sop', label: 'SOP' },
  { key: 'guide', label: 'Guide' },
  { key: 'checklist', label: 'Checklist' },
  { key: 'flowchart', label: 'Flowchart' },
  { key: 'form', label: 'Form' },
  { key: 'template', label: 'Template' },
  { key: 'policy', label: 'Policy' },
  { key: 'contract', label: 'Contract' },
  { key: 'certificate', label: 'Certificate' },
  { key: 'letter', label: 'Letter' },
  { key: 'report', label: 'Report' },
  { key: 'financial', label: 'Financial' },
  { key: 'other', label: 'Other' },
];
export function kindLabel(kind: string | null | undefined): string {
  const k = (kind ?? '').trim();
  return KINDS.find((x) => x.key === k.toLowerCase())?.label ?? (k ? k.charAt(0).toUpperCase() + k.slice(1) : 'Other');
}

export function fileSize(n: number | null | undefined): string {
  const v = n ?? 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Who made a file: an agent, a person in the office, or an upload. */
export function fileOrigin(f: Pick<LibFile, 'origin' | 'source' | 'agent_id'>): FileOrigin {
  if (f.origin) return f.origin;
  if (f.source === 'upload') return 'uploaded';
  return f.agent_id ? 'agent' : 'person';
}

/** Plain words for why a file is held back (never the secret itself). */
export function flagWords(reasons: readonly string[] | undefined, sensitive?: LibFile['sensitive']): string[] {
  const words: Record<string, string> = {
    credentials: 'Has passwords or login details',
    personal_ids: 'Has personal ID numbers, such as IC numbers',
  };
  const out = new Set<string>();
  for (const r of reasons ?? []) out.add(words[r] ?? r);
  if (sensitive?.credentials?.length) out.add(words.credentials);
  if (sensitive?.personal_ids) out.add(words.personal_ids);
  return [...out];
}

// ---------- Search text: <mark> only ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** A snippet as plain text runs, some marked. <mark> and </mark> are the only tags read; nothing is shown as HTML. */
export function markParts(html: string): { text: string; mark: boolean }[] {
  const out: { text: string; mark: boolean }[] = [];
  let mark = false;
  for (const piece of html.split(/(<\/?mark>)/i)) {
    const low = piece.toLowerCase();
    if (low === '<mark>') mark = true;
    else if (low === '</mark>') mark = false;
    else if (piece) out.push({ text: unescapeHtml(piece), mark });
  }
  return out;
}

/** An address inside this site only (an office page for a search hit), else null. */
export function safeHref(url: string | null | undefined): string | null {
  // eslint-disable-next-line no-control-regex
  if (!url || !url.startsWith('/') || url.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(url)) return null;
  try {
    const base = 'https://same-origin.invalid';
    if (new URL(url, base).origin !== base) return null;
  } catch {
    return null;
  }
  return url;
}

// ---------- Safe HTML (a Word preview) ----------

const SAFE_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'p', 'strong', 'em', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'section', 'hr']);
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'link', 'meta',
  'title', 'head', 'textarea', 'select', 'option', 'button', 'form', 'input', 'audio', 'video', 'canvas', 'base', 'applet',
]);

/** Keeps a short list of plain tags (no attributes) and the text; drops scripts and the like with what is in them. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  const out = document.implementation.createHTMLDocument('');
  const root = out.createElement('div');
  const copy = (from: Node, into: Node) => {
    for (const node of Array.from(from.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) into.appendChild(out.createTextNode(node.textContent ?? ''));
      else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = (node as Element).tagName.toLowerCase();
        if (DROP_WITH_CONTENT.has(tag)) continue;
        if (SAFE_TAGS.has(tag)) {
          const el = out.createElement(tag);
          into.appendChild(el);
          copy(node, el);
        } else copy(node, into);
      }
    }
  };
  copy(doc.body, root);
  return root.innerHTML;
}

// ---------- Uploads (raw bytes, with progress) ----------

/** Files sent by the office's upload as they are (zips are unpacked by the office). */
export const ACCEPT = '.zip,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.rtf,.odt,.ods,.odp,image/*,application/pdf';

export interface PickedFile {
  file: File;
  /** Its path inside a picked or dropped folder ("TENDER/CARTA ALIR/3.png"), else its name. */
  path: string;
}

/** OS clutter inside folders nobody means to upload. */
export const isJunk = (p: PickedFile) => /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX\/.*|~\$[^/]*)$/i.test(p.path);

/** Files from a file input (a folder pick carries webkitRelativePath). */
export function filesFromInput(list: FileList): PickedFile[] {
  return Array.from(list).map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/** Files from a drop, walking into dropped folders (each keeps its folder path). */
export async function filesFromDrop(dt: DataTransfer): Promise<PickedFile[]> {
  const entries = Array.from(dt.items)
    .filter((i) => i.kind === 'file')
    .map((i) => (typeof i.webkitGetAsEntry === 'function' ? i.webkitGetAsEntry() : null));
  if (!entries.length || entries.some((e) => !e)) return Array.from(dt.files).map((file) => ({ file, path: file.name }));
  const out: PickedFile[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ file, path: prefix + file.name });
      return;
    }
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e!, '');
  return out;
}

/** POST a file's raw bytes with upload progress (0..1). */
function postRaw<T>(path: string, file: File, onProgress?: (part: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader('x-csrf-token', officeCsrf());
    xhr.setRequestHeader('x-file-type', file.type || '');
    xhr.setRequestHeader('x-lang', lang());
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.onerror = () => reject(new OfficeError('The upload was cut off. Check the connection and try again.', 0, 'network'));
    xhr.onabort = () => reject(new OfficeError('Upload stopped.', 0, 'aborted'));
    xhr.onload = () => {
      let data: (Record<string, unknown> & { message?: unknown; code?: unknown }) | null = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) return resolve(data as T);
      let message = typeof data?.message === 'string' ? data.message : '';
      if (!message && xhr.status === 413) message = `${file.name} is larger than the office accepts.`;
      if (!message && xhr.status === 403) message = 'The office does not allow you to do this.';
      reject(new OfficeError(message || `Upload failed (${xhr.status}).`, xhr.status, typeof data?.code === 'string' ? data.code : ''));
    };
    xhr.send(file);
  });
}

export interface IntakeParams extends Space {
  /** The file's path inside its picked folder, or its name. */
  name: string;
  /** The upload this file joins (none: the first file starts one). */
  batch?: string | null;
  /** The folder the upload goes into ("" or absent: the top). */
  folder?: string | null;
  keywords?: string[];
  /** Sort the files at the top of the place into folders once read. */
  autoSort?: boolean;
  /** P159: store the files only; the AI reads them after library.readBatch (fast upload). */
  readLater?: boolean;
}

/** P159: what deleting a folder with everything in it did (POST /api/files/folders/delete, everything). */
export interface FolderDeleted {
  deleted: number;
  /** Files still in it: not this person's to delete, or held back for review. */
  left: number;
  held_back: number;
  not_allowed: number;
  folder_deleted: boolean;
}

/** P156: the AI's plan for sorting files by the person's own instructions (POST /api/library/organize/plan). */
export interface AiSortPlan {
  instructions: string;
  /** New folders go under it ("" the top). */
  base: string;
  branch_id: string | null;
  department_id: string | null;
  items: { file_id: string; name: string; from: string; to: string; why: string; new_folder: boolean }[];
  folders: { path: string; count: number; new: boolean }[];
  /** Files that stay where they are, and why. */
  left: { file_id: string; name: string; why: string }[];
  /** Folders already under the base (relative to it). */
  existing: string[];
  note: string;
  model: string;
}

/** Which files to sort: some files, one upload, or the files lying in a folder of a company or unit. */
export interface AiSortWhat {
  fileIds?: string[];
  batchId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  folder?: string;
}

export interface AiSortApplied {
  moved: number;
  folders: number;
  skipped: { file_id: string; why: string }[];
}

/** Not on this office server yet (an older office): fall back. */
export const notThere = (e: unknown) => e instanceof OfficeError && (e.status === 404 || e.status === 405);

// ---------- The calls ----------

export const library = {
  // Who and where
  me: () => office.me(),
  companies: () => office.companies(),
  /** The Library units (HR, Audit, Finance) the signed-in person opens. */
  units: async (): Promise<OfficeUnit[]> => {
    try {
      return (await office.libraryUnits()).units;
    } catch (e) {
      if (notThere(e)) return [];
      throw e;
    }
  },
  /** Everyone the person sees (to say who uploaded a file). */
  members: () => office.members(),

  // Folders
  tree: (s: Space) => officeFetch<FileTree>('GET', `/api/files/tree${qs(place(s))}`),
  createFolder: (s: Space, path: string) => officeFetch<unknown>('POST', '/api/files/folders', { path: cleanFolder(path), ...place(s) }),
  renameFolder: (s: Space, path: string, to: string) =>
    officeFetch<{ moved: number }>('POST', '/api/files/folders/rename', { path: cleanFolder(path), to: cleanFolder(to), ...place(s) }),
  /** Refused (409) while the folder holds anything. */
  deleteFolder: (s: Space, path: string) => officeFetch<void>('POST', '/api/files/folders/delete', { path: cleanFolder(path), ...place(s) }),
  /** P159: the folder and every file under it this person may delete. `files`: how many they saw in it (refused when it changed). */
  deleteFolderEverything: (s: Space, path: string, files: number) =>
    officeFetch<FolderDeleted>('POST', '/api/files/folders/delete', { path: cleanFolder(path), ...place(s), everything: true, files }),

  // Files
  /** One page of files, newest first. `folder: ''` is the top level; `recursive` takes everything under it. */
  files: (p: {
    branchId?: string | null;
    departmentId?: string | null;
    folder?: string | null;
    recursive?: boolean;
    q?: string;
    source?: 'upload' | 'generated' | 'download';
    origin?: FileOrigin;
    library?: boolean;
    kind?: string;
    label?: string;
    keyword?: string;
    batchId?: string;
    taskId?: string;
    /** P212: only what the person added themselves. */
    mine?: boolean;
    /** P212: the files of one shared folder. */
    share?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    getPaged<LibFile>(
      `/api/files${qs({
        branch_id: p.branchId,
        department_id: p.departmentId,
        // The office reads "/" as the top level ("" would mean "any folder").
        folder: p.folder === undefined || p.folder === null ? undefined : cleanFolder(p.folder) || '/',
        recursive: p.recursive,
        q: p.q?.trim(),
        source: p.source,
        origin: p.origin,
        library: p.library === undefined ? undefined : String(p.library),
        kind: p.kind,
        label: p.label,
        keyword: p.keyword,
        batch_id: p.batchId,
        task_id: p.taskId,
        mine: p.mine,
        share: p.share,
        limit: p.limit ?? 200,
        cursor: p.cursor,
      })}`,
    ),
  file: (id: string) => officeFetch<LibFile>('GET', `/api/files/${enc(id)}`),
  stats: (p: { branchId?: string | null; q?: string } = {}) => officeFetch<FileStats>('GET', `/api/files/stats${qs({ branch_id: p.branchId, q: p.q })}`),
  /** Each piece of work with the files it made, downloaded or was given. */
  byTask: (p: { branchId?: string | null; taskId?: string; q?: string; limit?: number }) =>
    officeFetch<TaskFiles[]>('GET', `/api/files/by-task${qs({ branch_id: p.branchId, task_id: p.taskId, q: p.q, limit: p.limit ?? 15 })}`),
  /** Documents AI made that wait for a person. */
  reviewQueue: (p: { branchId?: string | null; cursor?: string | null }) =>
    getPaged<ReviewDoc>(`/api/documents/review-queue${qs({ branch_id: p.branchId, limit: 30, cursor: p.cursor })}`),
  view: async (id: string): Promise<FileViewData | null> => {
    try {
      return await officeFetch<FileViewData>('GET', `/api/files/${enc(id)}/view`);
    } catch (e) {
      if (notThere(e)) return null;
      throw e;
    }
  },
  rename: (id: string, name: string) => officeFetch<LibFile>('PATCH', `/api/files/${enc(id)}`, { name: name.trim() }),
  patch: (id: string, body: { folder?: string; kind?: string; department_id?: string | null; labels?: string[]; keywords?: string[] }) =>
    officeFetch<LibFile>('PATCH', `/api/files/${enc(id)}`, body),
  move: (ids: string[], folder: string) => officeFetch<{ moved: number; folder: string }>('POST', '/api/files/move', { ids, folder: cleanFolder(folder) }),
  copy: (ids: string[], folder: string) =>
    officeFetch<{ copied: number; ids: string[]; skipped: string[] }>('POST', '/api/files/copy', { ids, folder: cleanFolder(folder) }),
  /** Many files at once; what the person may not delete is skipped with a reason. */
  deleteFiles: (ids: string[]) => officeFetch<BulkDeleteResult>('POST', '/api/library/delete', { files: ids, sops: [] }),
  deleteFile: (id: string) => officeFetch<void>('DELETE', `/api/files/${enc(id)}`, {}),
  reread: (id: string) => officeFetch<unknown>('POST', `/api/files/${enc(id)}/reread`, {}),
  release: (id: string, reason: string) => officeFetch<LibFile>('POST', `/api/files/${enc(id)}/release`, { reason }),
  hold: (id: string, reason: string) => officeFetch<LibFile>('POST', `/api/files/${enc(id)}/quarantine`, { reason }),
  /** In (or out of) the guidelines agents search and cite. */
  setGuideline: (id: string, on: boolean, scope?: { branch_id: string | null; department_id: string | null }) =>
    officeFetch<LibFile>('PATCH', `/api/files/${enc(id)}/library`, { library: on, ...(on ? scope ?? {} : {}) }),

  // Labels and keywords
  labels: (branchId?: string | null) => officeFetch<LabelCount[]>('GET', `/api/files/labels${qs({ branch_id: branchId })}`),
  changeLabels: (ids: string[], add: string[], remove: string[]) => officeFetch<{ updated: number }>('POST', '/api/files/labels', { ids, add, remove }),
  keywords: (p: { branchId?: string | null; departmentId?: string | null; folder?: string | null }) =>
    officeFetch<KeywordCount[]>('GET', `/api/files/keywords${qs({ branch_id: p.branchId, department_id: p.departmentId, folder: p.folder ? cleanFolder(p.folder) : undefined })}`),
  changeKeywords: (ids: string[], add: string[], remove: string[]) => officeFetch<{ updated: number }>('POST', '/api/files/keywords', { ids, add, remove }),

  // Uploads
  /** One file of an upload: the first (no `batch`) starts the upload, the rest join it. */
  uploadIntake: (file: File, p: IntakeParams, onProgress?: (part: number) => void, signal?: AbortSignal) =>
    postRaw<IntakeBatch>(
      `/api/intake${qs({
        branch_id: p.branchId,
        name: p.name,
        department_id: p.departmentId,
        batch: p.batch,
        folder: p.folder ? cleanFolder(p.folder) : undefined,
        keywords: p.keywords?.length ? p.keywords.join(', ') : undefined,
        auto_sort: p.autoSort ? 'true' : undefined,
        read: p.readLater ? 'later' : undefined,
      })}`,
      file,
      onProgress,
      signal,
    ),
  /** The older one-file upload, for an office without /api/intake. */
  uploadPlain: (file: File, p: Pick<IntakeParams, 'branchId' | 'name'>, onProgress?: (part: number) => void, signal?: AbortSignal) =>
    postRaw<LibFile>(`/api/files${qs({ name: (p.name.split('/').pop() || file.name).slice(0, 200), branch_id: p.branchId })}`, file, onProgress, signal),
  batch: (id: string) => officeFetch<IntakeBatch>('GET', `/api/intake/${enc(id)}`),
  /** P159: every file of a "read later" upload is up: the office reads, sorts and indexes them now, in the background. */
  readBatch: (id: string) => officeFetch<IntakeBatch>('POST', `/api/intake/${enc(id)}/read`, {}),

  // P156: sorting by the person's own instructions, with a preview first
  aiSortPlan: (instructions: string, w: AiSortWhat) =>
    officeFetch<AiSortPlan>('POST', '/api/library/organize/plan', {
      instructions: instructions.trim(),
      file_ids: w.fileIds ?? [],
      batch_id: w.batchId ?? null,
      branch_id: w.branchId ?? null,
      department_id: w.departmentId ?? null,
      folder: w.folder ? cleanFolder(w.folder) : '',
    }),
  aiSortApply: (moves: { file_id: string; folder: string }[]) =>
    officeFetch<AiSortApplied>('POST', '/api/library/organize/apply', { moves: moves.map((m) => ({ file_id: m.file_id, folder: cleanFolder(m.folder) })) }),

  // Search inside files
  search: (f: SearchFilters, cursor?: string | null, limit = 20) =>
    officeFetch<SearchResult>(
      'GET',
      `/api/search${qs({ q: f.q, branch_id: f.branch_id, type: f.type, kind: f.kind, department_id: f.department_id, source: f.source, limit, cursor })}`,
    ),
  suggest: (q: string, branchId?: string) =>
    officeFetch<{ q: string; suggestions: SearchSuggestion[] }>('GET', `/api/search/suggest${qs({ q, branch_id: branchId })}`),
  clearRecent: () => officeFetch<void>('DELETE', '/api/search/recent', {}),
  /** Passages of the guidelines the AI searches and cites. */
  searchGuidelines: (q: string, limit = 12) => officeFetch<LibraryPassage[]>('GET', `/api/library/search${qs({ q, limit })}`),
};
