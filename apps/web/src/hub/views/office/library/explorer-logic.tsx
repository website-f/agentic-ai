/**
 * P154: the explorer's pure logic, as the office's lib/explorer.ts and pages/explorer/ops.ts (drag state): items and
 * sorting, the selection (click, Ctrl/Cmd, Shift range, select all), the clipboard and what a paste does (a folder never
 * goes inside itself, moving into the same place does nothing, a folder whose name is already there is skipped), the
 * filters, the saved view preferences, and the drag state of our own drags.
 */
import { useEffect, useState, type DragEvent } from 'react';
import {
  baseName,
  cleanFolder,
  fileOrigin,
  fileType,
  findNode,
  joinPath,
  parentOf,
  type FileOrigin,
  type FileType,
  type FolderNode,
  type LibFile,
} from '../../../api/office-library';

// ---------- items ----------

export type Layout = 'grid' | 'list' | 'details';
export type SortField = 'name' | 'date' | 'size' | 'type';
export type SortDir = 'asc' | 'desc';

export type Item =
  | { key: string; kind: 'folder'; path: string; name: string; files: number; size: number; flagged: number }
  | { key: string; kind: 'file'; file: LibFile; name: string };

export const folderItemKey = (path: string) => `d:${path}`;
export const fileItemKey = (id: string) => `f:${id}`;

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Folders first (as every file manager does), each group in the chosen order. */
export function sortItems(items: Item[], field: SortField, dir: SortDir): Item[] {
  const sign = dir === 'asc' ? 1 : -1;
  const time = (i: Item) => (i.kind === 'file' ? Date.parse(i.file.created_at) || 0 : 0);
  const size = (i: Item) => (i.kind === 'file' ? i.file.size : i.size);
  const type = (i: Item) => (i.kind === 'file' ? fileType(i.file) : '');
  const cmp = (a: Item, b: Item) => {
    let d = 0;
    if (field === 'date') d = time(a) - time(b);
    else if (field === 'size') d = size(a) - size(b);
    else if (field === 'type') d = byName(type(a), type(b));
    return (d || byName(a.name, b.name)) * sign;
  };
  const folders = items.filter((i) => i.kind === 'folder').sort((a, b) => (field === 'date' || field === 'type' ? byName(a.name, b.name) : cmp(a, b)));
  const files = items.filter((i) => i.kind === 'file').sort(cmp);
  return [...folders, ...files];
}

// ---------- selection ----------

export interface Selection {
  keys: string[];
  /** Where a Shift+click range starts. */
  anchor: string | null;
}
export const EMPTY_SELECTION: Selection = { keys: [], anchor: null };

export type SelectionAction =
  | { type: 'click'; key: string; order: string[]; ctrl?: boolean; shift?: boolean }
  | { type: 'toggle'; key: string }
  | { type: 'context'; key: string }
  | { type: 'all'; order: string[] }
  | { type: 'set'; keys: string[] }
  | { type: 'clear' };

export function selectionReducer(s: Selection, a: SelectionAction): Selection {
  switch (a.type) {
    case 'click': {
      const anchor = s.anchor && a.order.includes(s.anchor) ? s.anchor : null;
      if (a.shift && anchor) {
        const i = a.order.indexOf(anchor);
        const j = a.order.indexOf(a.key);
        if (j < 0) return s;
        const range = a.order.slice(Math.min(i, j), Math.max(i, j) + 1);
        return { keys: a.ctrl ? [...new Set([...s.keys, ...range])] : range, anchor };
      }
      if (a.ctrl) {
        const on = s.keys.includes(a.key);
        return { keys: on ? s.keys.filter((k) => k !== a.key) : [...s.keys, a.key], anchor: a.key };
      }
      return { keys: [a.key], anchor: a.key };
    }
    case 'toggle': {
      const on = s.keys.includes(a.key);
      return { keys: on ? s.keys.filter((k) => k !== a.key) : [...s.keys, a.key], anchor: a.key };
    }
    case 'context':
      return s.keys.includes(a.key) ? s : { keys: [a.key], anchor: a.key };
    case 'all':
      return { keys: [...a.order], anchor: s.anchor ?? a.order[0] ?? null };
    case 'set':
      return { keys: [...new Set(a.keys)], anchor: a.keys[a.keys.length - 1] ?? null };
    case 'clear':
      return s.keys.length || s.anchor ? EMPTY_SELECTION : s;
  }
}

// ---------- the clipboard ----------

export type ClipItem = { kind: 'file'; id: string; name: string; folder: string } | { kind: 'folder'; path: string };

export interface Clipboard {
  mode: 'copy' | 'cut';
  /** The company (or "company:department" for a unit) they were taken from: paste only there. */
  spaceId: string;
  spaceName: string;
  items: ClipItem[];
}

export interface PastePlan {
  files: string[];
  folders: { from: string; to: string }[];
  skipped: { name: string; reason: 'into_itself' | 'same_place' | 'exists' }[];
}

export const toClipItem = (i: Item): ClipItem =>
  i.kind === 'file' ? { kind: 'file', id: i.file.id, name: i.file.name, folder: cleanFolder(i.file.folder ?? '') } : { kind: 'folder', path: i.path };

/** `path` is `folder` itself or somewhere under it. */
export function isWithin(path: string, folder: string): boolean {
  const p = cleanFolder(path);
  const f = cleanFolder(folder);
  if (!f) return true;
  return p === f || p.startsWith(`${f}/`);
}

/**
 * What pasting into `dest` does. Moving into the folder it is already in does nothing; a folder never goes inside
 * itself; a folder whose name is already taken in `dest` is skipped (with `root`, the destination's folders).
 */
export function planPaste(clip: Pick<Clipboard, 'mode' | 'items'>, dest: string, root?: FolderNode | null): PastePlan {
  const to = cleanFolder(dest);
  const plan: PastePlan = { files: [], folders: [], skipped: [] };
  for (const it of clip.items) {
    if (it.kind === 'file') {
      if (clip.mode === 'cut' && cleanFolder(it.folder) === to) plan.skipped.push({ name: it.name, reason: 'same_place' });
      else plan.files.push(it.id);
      continue;
    }
    const from = cleanFolder(it.path);
    const name = baseName(from);
    const target = joinPath(to, name);
    if (from && isWithin(to, from)) plan.skipped.push({ name, reason: 'into_itself' });
    else if (clip.mode === 'cut' && parentOf(from) === to) plan.skipped.push({ name, reason: 'same_place' });
    else if (root && findNode(root, target)) plan.skipped.push({ name, reason: 'exists' });
    else plan.folders.push({ from, to: target });
  }
  return plan;
}

export function skippedWords(plan: PastePlan): string[] {
  return plan.skipped
    .filter((s) => s.reason !== 'same_place')
    .map((s) => (s.reason === 'into_itself' ? `${s.name} cannot go inside itself.` : `A folder named ${s.name} is already there, so it was left out.`));
}

// ---------- our own drags ----------

/** Our drags (files and folders inside the Library) carry this type; files from the computer carry "Files". */
export const DRAG_TYPE = 'application/x-prima-library';
let dragging: { items: ClipItem[]; spaceId: string } | null = null;

export function startDrag(e: DragEvent, items: ClipItem[], spaceId: string, label: string) {
  dragging = { items, spaceId };
  e.dataTransfer.setData(DRAG_TYPE, '1');
  e.dataTransfer.setData('text/plain', label);
  e.dataTransfer.effectAllowed = 'copyMove';
}
export const endDrag = () => {
  dragging = null;
};
export const dragged = () => dragging;
export const isOwnDrag = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
export const isFileDrag = (e: DragEvent) => !isOwnDrag(e) && e.dataTransfer.types.includes('Files');
/** Ctrl (Option on a Mac) while dropping copies instead of moving, as in a file manager. */
export const copyKey = (e: { ctrlKey: boolean; altKey: boolean }) => e.ctrlKey || e.altKey;

/** May what is being dragged go into `path` of `spaceId`? Never into another company, never a folder into itself. */
export function canDropInto(path: string, spaceId: string): boolean {
  const d = dragging;
  if (!d) return true; // files from the computer
  if (d.spaceId !== spaceId) return false;
  const plan = planPaste({ mode: 'copy', items: d.items }, path);
  return plan.files.length + plan.folders.length > 0;
}

// ---------- filters ----------

export interface Filters {
  origin: FileOrigin | null;
  types: FileType[];
  kinds: string[];
  labels: string[];
  keywords: string[];
  held: boolean;
  /** A department id, or "none". */
  dept: string | null;
  /** One upload's files. */
  batch: string | null;
}
export const NO_FILTERS: Filters = { origin: null, types: [], kinds: [], labels: [], keywords: [], held: false, dept: null, batch: null };
export const filterCount = (f: Filters) =>
  (f.origin ? 1 : 0) + f.types.length + f.kinds.length + f.labels.length + f.keywords.length + (f.held ? 1 : 0) + (f.dept ? 1 : 0) + (f.batch ? 1 : 0);

export const ORIGINS: { value: FileOrigin; label: string }[] = [
  { value: 'agent', label: 'Made by AI' },
  { value: 'person', label: 'Made by people' },
  { value: 'uploaded', label: 'Uploaded' },
];

/** The office filters what it can; the rest is checked here. */
export function passes(f: LibFile, x: Filters): boolean {
  if (x.origin && fileOrigin(f) !== x.origin) return false;
  if (x.types.length && !x.types.includes(fileType(f))) return false;
  if (x.kinds.length && !x.kinds.includes((f.kind || 'other').toLowerCase())) return false;
  if (x.labels.length && !x.labels.every((l) => (f.labels ?? []).some((y) => y.toLowerCase() === l.toLowerCase()))) return false;
  if (x.keywords.length && !x.keywords.every((k) => (f.keywords ?? []).some((y) => y.toLowerCase() === k.toLowerCase()))) return false;
  if (x.held && !f.quarantined) return false;
  if (x.dept === 'none' && f.department_id) return false;
  if (x.dept && x.dept !== 'none' && f.department_id !== x.dept) return false;
  if (x.batch && f.batch_id && f.batch_id !== x.batch) return false;
  return true;
}

// ---------- preferences (this device) ----------

const PREFS = 'prima.library.explorer';
export interface Prefs {
  layout: Layout;
  sort: SortField;
  dir: SortDir;
  /** The folder tree down the side (computers). */
  side: boolean;
  /** A file opens in a preview pane beside the list (wide screens). */
  pane: boolean;
}
const DEFAULT_PREFS: Prefs = { layout: 'list', sort: 'name', dir: 'asc', side: true, pane: false };

function readPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Prefs>;
    return {
      layout: v.layout === 'grid' || v.layout === 'details' ? v.layout : 'list',
      sort: v.sort === 'date' || v.sort === 'size' || v.sort === 'type' ? v.sort : 'name',
      dir: v.dir === 'desc' ? 'desc' : 'asc',
      side: v.side !== false,
      pane: v.pane === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function usePrefs(): Prefs & { set: (patch: Partial<Prefs>) => void } {
  const [prefs, setPrefs] = useState(readPrefs);
  const set = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS, JSON.stringify(next));
      } catch {
        /* private window: lasts until reload */
      }
      return next;
    });
  return { ...prefs, set };
}

// ---------- small helpers ----------

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = IS_MAC ? '⌘' : 'Ctrl+';
export const TEXT_TARGET = "input, textarea, select, [contenteditable='true'], [contenteditable='']";

/** Start a download of a same-site link (the office's cookie goes with it). */
export function download(href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A name no folder here has yet: "New folder", "New folder 2"... */
export function freshName(base: string, taken: string[]): string {
  const lower = new Set(taken.map((x) => x.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i += 1) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** "Report.final.pdf" -> ["Report.final", ".pdf"]. */
export function splitExt(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1 || name.length - dot > 8) return [name, ''];
  return [name.slice(0, dot), name.slice(dot)];
}

/** The same label always gets the same colour, whatever its case (one of 6 tones). */
export function labelTone(label: string): number {
  let h = 2166136261;
  for (const ch of label.trim().toLowerCase()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 6;
}

export function useMedia(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(query);
    const change = () => setOn(m.matches);
    change();
    m.addEventListener?.('change', change);
    return () => m.removeEventListener?.('change', change);
  }, [query]);
  return on;
}
