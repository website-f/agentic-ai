/**
 * P153: what the Library's Browse and Search screens share: the signed-in person's office powers, the companies and
 * the names of the people who uploaded, a file's icon, short time words, the <mark> snippet, and the small dialogs
 * (a name, a reason, a folder to move into) in the kit's dialog look.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  FileAudioIcon,
  FileDocIcon,
  FileIcon,
  FileImageIcon,
  FilePdfIcon,
  FilePptIcon,
  FileTextIcon,
  FileXlsIcon,
  FileZipIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
} from '@phosphor-icons/react';
import { activateDrawer } from '../../../drawer-focus';
import { useBackClose } from '../../../back-close';
import { ErrorNotice, dateLabel } from '../../../ui';
import type { OfficeCompany, OfficeMe } from '../../../api/office';
import { cleanFolder, fileType, library, markParts, type FileType, type FolderNode, allFolders } from '../../../api/office-library';

// ---------- Who is signed in (one call per visit) ----------

export interface LibPowers {
  me: OfficeMe | null;
  /** Adds, changes, moves and deletes files and folders (work.write). */
  canEdit: boolean;
  /** Releases and holds back files that may hold passwords or IC numbers (org.manage or vault.manage). */
  canManage: boolean;
}

let meOnce: Promise<OfficeMe> | null = null;
let companiesOnce: Promise<OfficeCompany[]> | null = null;
let namesOnce: Promise<Map<string, string>> | null = null;

function once<T>(get: () => Promise<T> | null, set: (p: Promise<T> | null) => void, load: () => Promise<T>): Promise<T> {
  const have = get();
  if (have) return have;
  const p = load();
  set(p);
  p.catch(() => set(null));
  return p;
}

function useOnce<T>(load: () => Promise<T>): { data: T | null; error: string | null } {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ data, error: null }),
      (e: unknown) => live && setState({ data: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

export function useLibPowers(): LibPowers & { error: string | null; loading: boolean } {
  const { data, error } = useOnce(() =>
    once(
      () => meOnce,
      (p) => (meOnce = p),
      () => library.me(),
    ),
  );
  const has = (p: string) => !!data?.permissions.includes(p);
  return { me: data, canEdit: has('work.write'), canManage: has('org.manage') || has('vault.manage'), error, loading: !data && !error };
}

export function useCompanies(): { data: OfficeCompany[] | null; error: string | null } {
  return useOnce(() =>
    once(
      () => companiesOnce,
      (p) => (companiesOnce = p),
      async () => [...(await library.companies())].sort((a, b) => a.name.localeCompare(b.name)),
    ),
  );
}

/** "user:<id>" to the person's name, from the members the person sees (empty when the office does not list them). */
export function useMemberNames(): Map<string, string> {
  const { data } = useOnce(() =>
    once(
      () => namesOnce,
      (p) => (namesOnce = p),
      async () => {
        try {
          const list = await library.members();
          return new Map(list.map((m) => [`user:${m.user_id}`, m.name]));
        } catch {
          return new Map<string, string>();
        }
      },
    ),
  );
  return data ?? new Map();
}

// ---------- Small words ----------

/** "just now", "5 min ago", "3 h ago", "2 days ago", then the date. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return '–';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '–';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) {
    const d = Math.floor(s / 86400);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  }
  return dateLabel(iso);
}

export const filesWord = (n: number) => (n === 1 ? '1 file' : `${n.toLocaleString('en-MY')} files`);
export const foldersWord = (n: number) => (n === 1 ? '1 folder' : `${n} folders`);
export function itemsWord(files: number, folders: number): string {
  if (files && folders) return `${foldersWord(folders)} and ${filesWord(files)}`;
  return folders ? foldersWord(folders) : filesWord(files);
}

// ---------- A file's icon ----------

const TYPE_ICON: Record<FileType, typeof FileIcon> = {
  pdf: FilePdfIcon,
  word: FileDocIcon,
  sheet: FileXlsIcon,
  slides: FilePptIcon,
  image: FileImageIcon,
  text: FileTextIcon,
  media: FileAudioIcon,
  archive: FileZipIcon,
  other: FileIcon,
};

export function FileGlyph({ f, size = 22 }: { f: { mime?: string | null; name?: string | null }; size?: number }) {
  const ty = fileType(f);
  const Icon = TYPE_ICON[ty];
  return (
    <span className="lib-glyph" data-type={ty} aria-hidden="true">
      <Icon size={size} weight="duotone" />
    </span>
  );
}

export function FolderGlyph({ size = 22, open }: { size?: number; open?: boolean }) {
  const Icon = open ? FolderOpenIcon : FolderIcon;
  return (
    <span className="lib-glyph" data-type="folder" aria-hidden="true">
      <Icon size={size} weight="duotone" />
    </span>
  );
}

/** A search snippet with its matches marked; the text is never read as HTML. */
export function Marked({ html, className }: { html: string; className?: string }) {
  const parts = useMemo(() => markParts(html), [html]);
  return (
    <span className={className} data-no-translate>
      {parts.map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </span>
  );
}

// ---------- Dialogs ----------

/** The kit's dialog box (scrim, focus kept inside, Escape and the phone's Back close it). */
export function DialogShell({ title, sub, onClose, busy, children, wide }: { title: ReactNode; sub?: ReactNode; onClose: () => void; busy?: boolean; children: ReactNode; wide?: boolean }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  busyRef.current = !!busy;
  const close = useRef(onClose);
  close.current = () => {
    if (!busyRef.current) onClose();
  };
  useEffect(() => (box.current ? activateDrawer(box.current, () => close.current()) : undefined), []);
  useBackClose(true, () => close.current());
  return (
    <>
      <div className="scrim dt-dialog-scrim" onClick={() => close.current()} />
      <div ref={box} className={wide ? 'dt-dialog lib-dialog lib-dialog-wide' : 'dt-dialog lib-dialog'} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId} className="dt-dialog-title">
          {title}
        </h2>
        {sub && <div className="muted small">{sub}</div>}
        {children}
      </div>
    </>
  );
}

/** Ask for one line of text (a folder's name, a new name, a reason) and run the change; the office's refusal shows here. */
export function TextDialog({
  title,
  sub,
  label,
  initial = '',
  placeholder,
  confirmLabel,
  check,
  multiline,
  selectStem,
  run,
  onClose,
}: {
  title: ReactNode;
  sub?: ReactNode;
  label: string;
  initial?: string;
  placeholder?: string;
  confirmLabel: string;
  /** Why the text will not do, or null. */
  check?: (v: string) => string | null;
  multiline?: boolean;
  /** Select the name without its extension when the box opens (a file's rename). */
  selectStem?: boolean;
  run: (v: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    if (selectStem && !multiline) {
      const dot = initial.lastIndexOf('.');
      el.setSelectionRange(0, dot > 0 ? dot : initial.length);
    } else el.select?.();
  }, [initial, multiline, selectStem]);
  const problem = check ? check(value) : value.trim() ? null : 'Fill this in first.';
  const go = async () => {
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(value.trim());
      setBusy(false);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <DialogShell title={title} sub={sub} onClose={onClose} busy={busy}>
      <form
        className="lib-form"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <label className="field">
          <span className="label">{label}</span>
          {multiline ? (
            <textarea ref={input} className="input" rows={3} maxLength={300} value={value} placeholder={placeholder} disabled={busy} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <input ref={input} className="input" value={value} placeholder={placeholder} disabled={busy} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
          )}
        </label>
        {error && <ErrorNotice error={error} />}
        <div className="dt-dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !!problem} aria-busy={busy || undefined}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

/** Pick a folder (or type a new one) to move or copy into. */
export function FolderPickDialog({
  title,
  root,
  rootName,
  current,
  confirmLabel,
  blocked,
  run,
  onClose,
}: {
  title: ReactNode;
  root: FolderNode;
  rootName: string;
  current: string;
  confirmLabel: string;
  /** Folders that cannot be chosen (a folder never goes inside itself). */
  blocked?: (path: string) => boolean;
  run: (folder: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => allFolders(root), [root]);
  const chosen = cleanFolder(value);
  const needle = value.trim().toLowerCase();
  const typing = !!needle && !rows.some((r) => r.path.toLowerCase() === needle);
  const shown = (typing ? rows.filter((r) => r.path.toLowerCase().includes(needle)) : rows).slice(0, 300);
  const isNew = !!chosen && !rows.some((r) => r.path === chosen);
  const refused = blocked?.(chosen) ?? false;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await run(chosen);
      setBusy(false);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <DialogShell title={title} sub="Pick a folder, or type a new one. Use / for a folder inside a folder." onClose={onClose} busy={busy} wide>
      <input className="input" value={value} placeholder="e.g. OPERATIONS/SOP" aria-label="Folder" disabled={busy} onChange={(e) => setValue(e.target.value)} />
      <ul className="lib-pick" role="listbox" aria-label="Folders">
        <li>
          <button type="button" className="lib-pick-row" aria-selected={!chosen} onClick={() => setValue('')}>
            <FolderOpenIcon size={16} aria-hidden="true" /> <b data-no-translate>{rootName}</b> <span className="muted small">top level</span>
          </button>
        </li>
        {shown.map((r) => (
          <li key={r.path}>
            <button
              type="button"
              className="lib-pick-row"
              aria-selected={chosen === r.path}
              disabled={blocked?.(r.path)}
              title={r.path}
              style={{ paddingLeft: `${10 + (typing ? 0 : r.depth) * 16}px` }}
              onClick={() => setValue(r.path)}
            >
              <FolderIcon size={16} weight={chosen === r.path ? 'fill' : 'duotone'} aria-hidden="true" />
              <span data-no-translate>{typing ? r.path : r.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {isNew && (
        <p className="muted small lib-inline">
          <FolderPlusIcon size={14} aria-hidden="true" /> A new folder <b data-no-translate>{chosen}</b> will be made.
        </p>
      )}
      {refused && <p className="small lib-warn-text">A folder cannot go inside itself.</p>}
      {error && <ErrorNotice error={error} />}
      <div className="dt-dialog-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || refused} aria-busy={busy || undefined} onClick={() => void go()}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </DialogShell>
  );
}

/** Words typed one by one into chips (labels, keywords): Enter or a comma adds, × takes one off. */
export function ChipInput({
  values,
  onAdd,
  onRemove,
  placeholder,
  disabled,
  max = 30,
  suggestions,
}: {
  values: string[];
  onAdd: (v: string) => void;
  onRemove: (v: string) => void;
  placeholder: string;
  disabled?: boolean;
  max?: number;
  suggestions?: string[];
}) {
  const [text, setText] = useState('');
  const listId = useId();
  const add = () => {
    const v = text.replace(/\s+/g, ' ').trim().slice(0, max);
    if (v && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onAdd(v);
    setText('');
  };
  return (
    <div className="lib-chips-input">
      {values.map((v) => (
        <span key={v} className="lib-tag" data-no-translate>
          {v}
          {!disabled && (
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onRemove(v)}>
              ×
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <>
          <input
            className="input"
            value={text}
            placeholder={placeholder}
            list={suggestions?.length ? listId : undefined}
            onChange={(e) => {
              const v = e.target.value;
              if (v.endsWith(',')) {
                setText(v.slice(0, -1));
                setTimeout(add, 0);
              } else setText(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              } else if (e.key === 'Backspace' && !text && values.length) onRemove(values[values.length - 1]);
            }}
            onBlur={() => text.trim() && add()}
          />
          {suggestions?.length ? (
            <datalist id={listId}>
              {suggestions.slice(0, 40).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The person's last choice on this device (a layout, a company); a blocked storage just forgets. */
export function useStored<T extends string>(key: string, initial: T, valid?: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key) as T | null;
      if (s !== null && (!valid || valid.includes(s))) return s;
    } catch {
      /* private window */
    }
    return initial;
  });
  const set = (next: T) => {
    setV(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* private window */
    }
  };
  return [v, set];
}
