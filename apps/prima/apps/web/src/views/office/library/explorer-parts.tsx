/**
 * P154: the explorer's toolbar pieces and small dialogs (the office's explorer/browser.tsx PathBar, FilterButton,
 * SortButton, ViewSwitch; dialogs.tsx NotEmptyDialog; components/file-labels + file-keywords dialogs): the path row
 * (each folder a drop target), the filter box (made by, file type, kind, labels, keywords, department), the
 * sort menu, the view switch (grid, list, details), the chips of the filters in use, the "folder is not empty" note,
 * and labels or keywords for many files at once.
 */
import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import {
  CaretRightIcon,
  CheckIcon,
  FolderOpenIcon,
  FunnelSimpleIcon,
  ListIcon,
  RowsIcon,
  SortAscendingIcon,
  SquaresFourIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react';
import { ErrorNotice, useLoad } from '../../../ui';
import { FILE_TYPE_LABEL, KINDS, baseName, folderChain, library, type FileType, type LibFile } from '../../../api/office-library';
import { DialogShell, itemsWord } from './browse-common';
import { ActionMenu, type Act, type MenuAt } from './explorer-menu';
import { NO_FILTERS, ORIGINS, filterCount, type Filters, type Layout, type SortDir, type SortField } from './explorer-logic';
import { Tag } from './explorer-items';

// ---------- the path row ----------

export function PathBar({
  rootName,
  rootIcon,
  folder,
  searching,
  onFolder,
  drop,
  over,
}: {
  rootName: string;
  rootIcon: ReactNode;
  folder: string;
  searching: boolean;
  onFolder: (path: string) => void;
  drop: (path: string) => HTMLAttributes<HTMLElement>;
  over: string | null;
}) {
  const chain = folderChain(folder);
  const box = useRef<HTMLElement>(null);
  // A deep folder keeps its own name in view: the row scrolls to its end.
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [folder, searching]);
  return (
    <nav ref={box} className="libx-path" aria-label="Folder path">
      <button type="button" className="libx-crumb" onClick={() => onFolder('')} {...drop('')} data-over={over === 'crumb:' || undefined} aria-current={!folder && !searching ? 'page' : undefined}>
        {rootIcon}
        <span data-no-translate>{rootName}</span>
      </button>
      {chain.map((p, i) => (
        <span key={p} className="libx-crumb-wrap">
          <CaretRightIcon size={11} aria-hidden="true" className="libx-crumb-sep" />
          <button
            type="button"
            className="libx-crumb"
            onClick={() => onFolder(p)}
            {...drop(p)}
            data-over={over === `crumb:${p}` || undefined}
            aria-current={i === chain.length - 1 && !searching ? 'page' : undefined}
            data-no-translate
          >
            {baseName(p)}
          </button>
        </span>
      ))}
      {searching && (
        <span className="libx-crumb-wrap">
          <CaretRightIcon size={11} aria-hidden="true" className="libx-crumb-sep" />
          <span className="libx-crumb" aria-current="page">
            Search results
          </span>
        </span>
      )}
    </nav>
  );
}

// ---------- a box under a button ----------

function Popover({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div ref={ref} className="libx-pop" role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

function FChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="libx-fchip" aria-pressed={on} onClick={onClick}>
      {on ? <CheckIcon size={11} weight="bold" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

const flip = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
const TYPES = Object.keys(FILE_TYPE_LABEL) as FileType[];

export function FilterButton({
  filters,
  setFilters,
  branchId,
  departments,
  keywords,
}: {
  filters: Filters;
  setFilters: (f: Filters) => void;
  branchId: string | null;
  departments: { id: string; name: string }[];
  keywords: { keyword: string; count: number }[];
}) {
  const [open, setOpen] = useState(false);
  const labels = useLoad(() => (open ? library.labels(branchId).catch(() => []) : Promise.resolve(null)), [open, branchId]);
  const n = filterCount(filters);
  return (
    <span className="libx-pop-wrap">
      <button type="button" className="btn btn-sm libx-tb-btn" data-on={n > 0 || undefined} aria-expanded={open} aria-label="Filter" onClick={() => setOpen((o) => !o)}>
        <FunnelSimpleIcon size={15} aria-hidden="true" /> <span className="libx-hide-sm">Filter</span>
        {n ? <span className="libx-count">{n}</span> : null}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} label="Filter">
        <div className="libx-pop-sec">
          <span className="libx-pop-head">Made by</span>
          <div className="libx-fchips">
            {ORIGINS.map((o) => (
              <FChip key={o.value} on={filters.origin === o.value} onClick={() => setFilters({ ...filters, origin: filters.origin === o.value ? null : o.value })}>
                {o.label}
              </FChip>
            ))}
          </div>
        </div>
        <div className="libx-pop-sec">
          <span className="libx-pop-head">File type</span>
          <div className="libx-fchips">
            {TYPES.map((t) => (
              <FChip key={t} on={filters.types.includes(t)} onClick={() => setFilters({ ...filters, types: flip(filters.types, t) })}>
                {FILE_TYPE_LABEL[t]}
              </FChip>
            ))}
          </div>
        </div>
        <div className="libx-pop-sec">
          <span className="libx-pop-head">Kind</span>
          <div className="libx-fchips">
            {KINDS.map((k) => (
              <FChip key={k.key} on={filters.kinds.includes(k.key)} onClick={() => setFilters({ ...filters, kinds: flip(filters.kinds, k.key) })}>
                {k.label}
              </FChip>
            ))}
          </div>
        </div>
        {(labels.data?.length ?? 0) > 0 && (
          <div className="libx-pop-sec">
            <span className="libx-pop-head">Labels</span>
            <div className="libx-fchips">
              {labels.data!.slice(0, 40).map((l) => (
                <FChip key={l.label} on={filters.labels.includes(l.label)} onClick={() => setFilters({ ...filters, labels: flip(filters.labels, l.label) })}>
                  <span data-no-translate>{l.label}</span>
                </FChip>
              ))}
            </div>
          </div>
        )}
        {keywords.length > 0 && (
          <div className="libx-pop-sec">
            <span className="libx-pop-head">Keywords</span>
            <div className="libx-fchips">
              {keywords.slice(0, 30).map((k) => (
                <FChip key={k.keyword} on={filters.keywords.includes(k.keyword)} onClick={() => setFilters({ ...filters, keywords: flip(filters.keywords, k.keyword) })}>
                  <span data-no-translate>#{k.keyword}</span>
                </FChip>
              ))}
            </div>
          </div>
        )}
        {departments.length > 0 && (
          <div className="libx-pop-sec">
            <span className="libx-pop-head">Department</span>
            <div className="libx-fchips">
              {[...departments, { id: 'none', name: 'No department' }].map((d) => (
                <FChip key={d.id} on={filters.dept === d.id} onClick={() => setFilters({ ...filters, dept: filters.dept === d.id ? null : d.id })}>
                  <span data-no-translate={d.id !== 'none' || undefined}>{d.name}</span>
                </FChip>
              ))}
            </div>
          </div>
        )}
        <div className="libx-pop-foot">
          {n ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(NO_FILTERS)}>
              <XIcon size={13} aria-hidden="true" /> Clear filters
            </button>
          ) : (
            <span className="muted small">Filters look in this folder and the folders inside it.</span>
          )}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>
            Done
          </button>
        </div>
      </Popover>
    </span>
  );
}

/** The filters in use, each one tap to take off. */
export function ActiveFilters({ filters, setFilters, departments, searching }: { filters: Filters; setFilters: (f: Filters) => void; departments: { id: string; name: string }[]; searching: boolean }) {
  if (!filterCount(filters)) return null;
  const off = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const chip = (key: string, text: ReactNode, run: () => void) => (
    <button key={key} type="button" className="libx-fchip" aria-pressed="true" onClick={run} aria-label="Take off this filter">
      {text} <XIcon size={11} aria-hidden="true" />
    </button>
  );
  return (
    <div className="libx-active-filters">
      <span className="muted small">{searching ? 'Filtered results:' : 'Matches in this folder and the folders inside it:'}</span>
      {filters.origin && chip('o', ORIGINS.find((o) => o.value === filters.origin)?.label ?? '', () => off({ origin: null }))}
      {filters.types.map((t) => chip(`t:${t}`, FILE_TYPE_LABEL[t], () => off({ types: filters.types.filter((x) => x !== t) })))}
      {filters.kinds.map((k) => chip(`k:${k}`, KINDS.find((x) => x.key === k)?.label ?? k, () => off({ kinds: filters.kinds.filter((x) => x !== k) })))}
      {filters.labels.map((l) => chip(`l:${l}`, <span data-no-translate>{l}</span>, () => off({ labels: filters.labels.filter((x) => x !== l) })))}
      {filters.keywords.map((k) => chip(`w:${k}`, <span data-no-translate>#{k}</span>, () => off({ keywords: filters.keywords.filter((x) => x !== k) })))}
      {filters.dept &&
        chip('d', filters.dept === 'none' ? 'No department' : <span data-no-translate>{departments.find((d) => d.id === filters.dept)?.name ?? 'Department'}</span>, () => off({ dept: null }))}
      {filters.batch && chip('b', 'From one upload', () => off({ batch: null }))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(NO_FILTERS)}>
        Clear filters
      </button>
    </div>
  );
}

const SORTS: { value: SortField; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'date', label: 'Date added' },
  { value: 'size', label: 'Size' },
  { value: 'type', label: 'Type' },
];

export function SortButton({ sort, dir, onChange }: { sort: SortField; dir: SortDir; onChange: (p: { sort?: SortField; dir?: SortDir }) => void }) {
  const [at, setAt] = useState<MenuAt | null>(null);
  const tick = (on: boolean) => (on ? <CheckIcon size={15} weight="bold" /> : <span />);
  const acts: Act[] = [
    ...SORTS.map((s) => ({ id: s.value, label: s.label, icon: tick(sort === s.value), run: () => onChange({ sort: s.value, dir: s.value === 'date' || s.value === 'size' ? 'desc' : 'asc' }) })),
    { id: 'asc', sep: true, label: sort === 'date' ? 'Oldest first' : sort === 'size' ? 'Smallest first' : 'A to Z', icon: tick(dir === 'asc'), run: () => onChange({ dir: 'asc' }) },
    { id: 'desc', label: sort === 'date' ? 'Newest first' : sort === 'size' ? 'Largest first' : 'Z to A', icon: tick(dir === 'desc'), run: () => onChange({ dir: 'desc' }) },
  ];
  return (
    <>
      <button
        type="button"
        className="btn btn-sm libx-tb-btn"
        aria-label="Sort"
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom, anchor: r });
        }}
      >
        <SortAscendingIcon size={15} aria-hidden="true" /> <span className="libx-hide-sm">{SORTS.find((s) => s.value === sort)?.label}</span>
      </button>
      {at && <ActionMenu at={at} acts={acts} label="Sort by" title="Sort by" onClose={() => setAt(null)} />}
    </>
  );
}

export function ViewSwitch({ layout, onChange, phone }: { layout: Layout; onChange: (l: Layout) => void; phone: boolean }) {
  const opts: [Layout, typeof ListIcon, string][] = [
    ['grid', SquaresFourIcon, 'Grid'],
    ['list', ListIcon, 'List'],
    ['details', RowsIcon, 'Details'],
  ];
  return (
    <div className="libx-viewswitch" role="group" aria-label="View">
      {opts
        .filter(([v]) => !phone || v !== 'details')
        .map(([v, I, label]) => (
          <button key={v} type="button" aria-pressed={layout === v} title={label} aria-label={label} onClick={() => onChange(v)}>
            <I size={16} weight={layout === v ? 'bold' : 'regular'} />
          </button>
        ))}
    </div>
  );
}

// ---------- dialogs ----------

/** P171: a folder with something in it, as the delete dialog shows it (files and sub-folders under it, all levels). */
export interface FullFolder {
  name: string;
  path: string;
  files: number;
  folders: number;
}

/** "3 files and 2 sub-folders" (what is under one folder, or several). */
export function contentsWord(files: number, folders: number): string {
  const f = files === 1 ? '1 file' : `${files} files`;
  if (!folders) return f;
  return `${f} and ${folders === 1 ? '1 sub-folder' : `${folders} sub-folders`}`;
}

/** What the second confirmation asks to be typed (or the folder's own name, when there is one). */
export const DELETE_WORD = 'DELETE';

/**
 * Deleting what is selected when a folder in it still holds files. P159 (owner, 2 Dec 2026: "add one more button 'confirm
 * delete' so they won't need to go in and delete one by one the files"); P171 (Fitri, 2 Dec 2026: "deleting a folder that
 * has items fails ... they must open it and delete everything first"): the dialog says how many files and sub-folders are
 * in it, and "Delete the folder and everything in it" is a separate option with its own warning that needs a second
 * confirmation (typing DELETE or the folder's name). The office deletes all of it or nothing: when a file inside is not
 * the person's to delete, nothing goes and the message names it. Without that option only the files and empty folders
 * picked are deleted; folders with files stay.
 */
export function DeleteItemsDialog({
  files,
  empty,
  full,
  onClose,
  onOpen,
  onDelete,
}: {
  /** Files picked (deleted as before). */
  files: { name: string }[];
  /** Empty folders picked (deleted as before). */
  empty: string[];
  /** Folders picked that still hold files. */
  full: FullFolder[];
  onClose: () => void;
  onOpen?: (path: string) => void;
  /** Delete; `everything`: the full folders too, with all that is in them (absent: the person may not change files here).
   * Resolves false when the dialog should stay open. */
  onDelete?: (everything: boolean) => Promise<boolean>;
}) {
  const [all, setAll] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const one = full.length === 1 ? full[0]! : null;
  const plain = files.length + empty.length;
  const nFiles = full.reduce((n, f) => n + f.files, 0);
  const nFolders = full.reduce((n, f) => n + f.folders, 0);
  const word = typed.trim();
  const typedOk = word.toUpperCase() === DELETE_WORD || (!!one && word.toLowerCase() === one.name.trim().toLowerCase());
  const run = async (everything: boolean) => {
    if (!onDelete) return;
    setBusy(true);
    const ok = await onDelete(everything);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <DialogShell
      title={
        one && !plain ? (
          <>
            <span data-no-translate>{one.name}</span> is not empty
          </>
        ) : (
          `Delete ${itemsWord(files.length, empty.length + full.length)}?`
        )
      }
      busy={busy}
      onClose={onClose}
    >
      {one && !plain ? (
        <p className="muted small">{`It holds ${contentsWord(one.files, one.folders)}. Move them elsewhere first, or delete the folder with everything in it.`}</p>
      ) : (
        <>
          <p className="muted small">
            {full.length === 1 ? 'This folder still holds files:' : `${full.length} of these folders still hold files:`}
          </p>
          <ul className="lib-delete-list">
            {full.slice(0, 8).map((f) => (
              <li key={f.path}>
                <FolderOpenIcon size={15} aria-hidden="true" /> <b data-no-translate>{f.name}</b> <span className="muted small lib-num">{contentsWord(f.files, f.folders)}</span>
              </li>
            ))}
            {full.length > 8 && <li className="muted small">and {full.length - 8} more</li>}
          </ul>
          {plain > 0 && <p className="muted small">{`Delete keeps them and deletes only the ${itemsWord(files.length, empty.length)} without files in them.`}</p>}
        </>
      )}
      {onDelete && (
        <div className="lib-delete-all" data-armed={all || undefined}>
          <label className="lib-check">
            <input
              type="checkbox"
              checked={all}
              disabled={busy}
              onChange={(e) => {
                setAll(e.target.checked);
                setTyped('');
              }}
            />
            <span>
              <b>{one ? 'Delete the folder and everything in it' : 'Also delete these folders and everything in them'}</b>
              <span className="small lib-warn-text">
                {' '}
                {`${contentsWord(nFiles, nFolders)} are deleted for good, with what the AI read from them. This cannot be undone.`}
              </span>
            </span>
          </label>
          {all && (
            <label className="field">
              <span className="label">{one ? `Type ${DELETE_WORD} or ${one.name} to confirm` : `Type ${DELETE_WORD} to confirm`}</span>
              <input
                className="input"
                value={typed}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                aria-invalid={typed.length > 0 && !typedOk ? true : undefined}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && typedOk && !busy) {
                    e.preventDefault();
                    void run(true);
                  }
                }}
              />
            </label>
          )}
          <p className="small muted">If any file inside is not yours to delete, nothing is deleted and you are told which files.</p>
        </div>
      )}
      <div className="dt-dialog-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {one && onOpen && !plain && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              onOpen(one.path);
              onClose();
            }}
          >
            <FolderOpenIcon size={15} aria-hidden="true" /> Open the folder
          </button>
        )}
        {onDelete && (all || plain > 0) && (
          <button type="button" className="btn btn-danger" disabled={busy || (all && !typedOk)} onClick={() => void run(all)}>
            <TrashIcon size={15} aria-hidden="true" />{' '}
            {busy ? 'Deleting…' : all ? (one && !plain ? 'Delete the folder and everything in it' : 'Delete all of it') : `Delete ${itemsWord(files.length, empty.length)}`}
          </button>
        )}
      </div>
    </DialogShell>
  );
}

/** Labels (or keywords) for many files at once: what they carry now (on how many), take one off all, add to all. */
export function TagsDialog({ kind, files, branchId, onClose, onDone }: { kind: 'label' | 'keyword'; files: LibFile[]; branchId: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const known = useLoad(
    () => (kind === 'label' ? library.labels(branchId).then((xs) => xs.map((x) => x.label)) : library.keywords({ branchId }).then((xs) => xs.map((x) => x.keyword))).catch(() => [] as string[]),
    [kind, branchId],
  );
  const counts = new Map<string, number>();
  for (const f of files) for (const t of (kind === 'label' ? f.labels : f.keywords) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  const current = [...counts.entries()].filter(([t]) => !remove.includes(t)).sort((a, b) => b[1] - a[1]);
  const max = kind === 'label' ? 30 : 60;
  const push = () => {
    const v = text.replace(/\s+/g, ' ').trim().slice(0, max);
    if (v && !add.some((x) => x.toLowerCase() === v.toLowerCase())) setAdd([...add, v]);
    setText('');
  };
  const word = kind === 'label' ? 'Labels' : 'Keywords';
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const ids = files.map((f) => f.id);
      if (kind === 'label') await library.changeLabels(ids, add, remove);
      else await library.changeKeywords(ids, add, remove);
      setBusy(false);
      onDone(`${word} saved on ${files.length === 1 ? '1 file' : `${files.length} files`}.`);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const listId = `libx-tags-${kind}`;
  return (
    <DialogShell title={`${word} for ${files.length === 1 ? '1 file' : `${files.length} files`}`} sub={kind === 'label' ? 'Your own words to group files, like urgent or Q3.' : 'Words to find and filter these files by.'} onClose={onClose} busy={busy}>
      <div className="libx-tags-now">
        {current.length ? (
          current.map(([t, n]) => (
            <span key={t} className="libx-tags-row">
              <Tag text={t} kind={kind} />
              {files.length > 1 && <span className="muted small lib-num">on {n} of {files.length}</span>}
              <button type="button" className="btn btn-ghost btn-sm" aria-label={`Take ${t} off`} onClick={() => setRemove([...remove, t])}>
                <XIcon size={13} />
              </button>
            </span>
          ))
        ) : (
          <span className="muted small">None yet.</span>
        )}
        {add.map((t) => (
          <span key={`+${t}`} className="libx-tags-row">
            <Tag text={t} kind={kind} />
            <span className="muted small">new</span>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Do not add ${t}`} onClick={() => setAdd(add.filter((x) => x !== t))}>
              <XIcon size={13} />
            </button>
          </span>
        ))}
      </div>
      <form
        className="libx-tags-add"
        onSubmit={(e) => {
          e.preventDefault();
          push();
        }}
      >
        <input className="input" value={text} maxLength={max} list={listId} placeholder={kind === 'label' ? 'Add a label' : 'Add a keyword'} onChange={(e) => setText(e.target.value)} disabled={busy} />
        <datalist id={listId}>
          {(known.data ?? []).slice(0, 60).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button type="submit" className="btn" disabled={busy || !text.trim()}>
          Add
        </button>
      </form>
      {error && <ErrorNotice error={error} />}
      <div className="dt-dialog-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || (!add.length && !remove.length && !text.trim())} onClick={() => {
          if (text.trim()) {
            const v = text.replace(/\s+/g, ' ').trim().slice(0, max);
            setText('');
            if (!add.includes(v)) add.push(v);
          }
          void go();
        }}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </DialogShell>
  );
}
