/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima ... like inside prima directly"): the Library's Browse
 * tab, Prima's own screen for the office's file explorer (apps/web/src/pages/explorer, documents/file-store.tsx,
 * library-hub/tree.tsx). The files stay in the office's file store; every call goes to the office's API, which checks
 * every permission again.
 *
 * Down the side on a computer (it folds away): the person's Library units (HR, Audit, Finance), the company's folder
 * tree and the ready-made views (guidelines, waiting for review, task files, recent, made by AI, from websites,
 * uploaded). On a phone: the views as a row of chips, a breadcrumb and the folder's sub-folders as the first rows.
 * The open folder lists its folders and files as a list or a grid: open, download (a folder as a zip), rename, move,
 * copy, delete, new folder, and upload by the drop zone or the buttons (files and whole folders, a bar per file, then the
 * upload's report). Any file opens in the file panel (file-panel.tsx).
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  ArrowClockwiseIcon,
  BooksIcon,
  BuildingsIcon,
  CaretDownIcon,
  CaretRightIcon,
  ClockIcon,
  CloudArrowUpIcon,
  CopyIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GlobeIcon,
  ListChecksIcon,
  PencilSimpleIcon,
  RobotIcon,
  RowsIcon,
  SealCheckIcon,
  SidebarSimpleIcon,
  SquaresFourIcon,
  TrashIcon,
  TreeStructureIcon,
  UploadSimpleIcon,
  UsersThreeIcon,
  type Icon,
} from '@phosphor-icons/react';
import { Empty, Search } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { Chip, ErrorNotice, RefreshContext, dateLabel, useAction, useLoad } from '../../../ui';
import type { OfficeCompany } from '../../../api/office';
import {
  allFolders,
  archiveUrl,
  baseName,
  buildTree,
  cleanFolder,
  fileDownloadUrl,
  fileOrigin,
  fileSize,
  fileType,
  filesFromDrop,
  findNode,
  folderChain,
  folderNameProblem,
  joinPath,
  kindLabel,
  library,
  parentOf,
  FILE_TYPE_LABEL,
  type FolderNode,
  type LibFile,
  type OfficeUnit,
  type OfficeUnitKey,
  type Paged,
  type PickedFile,
  type ReviewDoc,
  type Space,
  type TaskFiles,
} from '../../../api/office-library';
import { ConfirmDialog, openOffice } from '../shared';
import { FileGlyph, FolderGlyph, FolderPickDialog, TextDialog, ago, itemsWord, useCompanies, useLibPowers, useStored } from './browse-common';
import { FilePanel, Menu } from './file-panel';
import { UploadBox } from './browse-upload';
import '../../../styles/office-library.css';

export { FilePanel } from './file-panel';

// ---------- The ready-made views (the office's STORE_VIEWS) ----------

/** Documents, SOPs and templates have their own Library tabs; the rest of the office's views are here. */
export type LibView = 'folders' | 'library' | 'review' | 'tasks' | 'recent' | 'agents' | 'downloads' | 'uploaded';

const VIEWS: { key: LibView; label: string; hint: string; icon: Icon }[] = [
  { key: 'folders', label: 'Company folders', hint: 'Every file in its folder, with uploads of whole folders and zips.', icon: TreeStructureIcon },
  { key: 'library', label: 'Guidelines', hint: 'Guidelines and manuals agents search and cite.', icon: BooksIcon },
  { key: 'review', label: 'Waiting for review', hint: 'Documents AI made that wait for a person to approve or send back.', icon: SealCheckIcon },
  { key: 'tasks', label: 'Task files', hint: 'Each piece of work with everything it made, downloaded or was given.', icon: ListChecksIcon },
  { key: 'recent', label: 'Recent', hint: 'The newest files of every kind, whoever added them.', icon: ClockIcon },
  { key: 'agents', label: 'Made by AI', hint: 'Documents, reports and files your agents produced.', icon: RobotIcon },
  { key: 'downloads', label: 'From websites', hint: 'Files agents downloaded from websites and portals, such as tender documents.', icon: GlobeIcon },
  { key: 'uploaded', label: 'Uploaded', hint: 'Files people uploaded or attached to work.', icon: CloudArrowUpIcon },
];
const VIEW_OF = Object.fromEntries(VIEWS.map((v) => [v.key, v])) as Record<LibView, (typeof VIEWS)[number]>;
const FLAT: Partial<Record<LibView, Parameters<typeof library.files>[0]>> = {
  library: { library: true },
  recent: {},
  agents: { origin: 'agent' },
  downloads: { source: 'download' },
  uploaded: { source: 'upload' },
};

/** Past this many companies the landing offers one searchable picker, not a card each. */
const MANY_COMPANIES = 8;

// ---------- Folders and files as one list ----------

type Item =
  | { key: string; kind: 'folder'; path: string; name: string; files: number; size: number }
  | { key: string; kind: 'file'; file: LibFile; name: string };
type SortField = 'name' | 'date' | 'size' | 'type';
const SORTS: { value: SortField; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'date', label: 'Newest' },
  { value: 'size', label: 'Size' },
  { value: 'type', label: 'Type' },
];

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Folders first, as every file manager does. Newest and largest first; names A to Z. */
function sortItems(items: Item[], field: SortField): Item[] {
  const time = (i: Item) => (i.kind === 'file' ? Date.parse(i.file.created_at) || 0 : 0);
  const size = (i: Item) => (i.kind === 'file' ? i.file.size : i.size);
  const type = (i: Item) => (i.kind === 'file' ? fileType(i.file) : '');
  const cmp = (a: Item, b: Item) => {
    if (field === 'date') return time(b) - time(a) || byName(a.name, b.name);
    if (field === 'size') return size(b) - size(a) || byName(a.name, b.name);
    if (field === 'type') return byName(type(a), type(b)) || byName(a.name, b.name);
    return byName(a.name, b.name);
  };
  const folders = items.filter((i) => i.kind === 'folder').sort((a, b) => (field === 'size' ? cmp(a, b) : byName(a.name, b.name)));
  return [...folders, ...items.filter((i) => i.kind === 'file').sort(cmp)];
}

// ---------- A page of files that keeps loading more ----------

interface PagedState<T> {
  items: T[];
  next: string | null;
  total: number | null;
  loading: boolean;
  more: boolean;
  error: string | null;
}

/** The first page for `key` (again after every change in Prima), and "Load more". null `key`: nothing to load. */
function usePaged<T>(key: string | null, load: (cursor: string | null) => Promise<Paged<T>>, poll?: (items: T[]) => boolean): PagedState<T> & { loadMore: () => void } {
  const { version } = useContext(RefreshContext);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<PagedState<T>>({ items: [], next: null, total: null, loading: !!key, more: false, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    if (!key) {
      shownKey.current = null;
      setState({ items: [], next: null, total: null, loading: false, more: false, error: null });
      return;
    }
    let live = true;
    const same = shownKey.current === key;
    setState((s) => ({ ...s, items: same ? s.items : [], loading: true, error: null }));
    loadRef.current(null).then(
      (p) => {
        if (!live) return;
        shownKey.current = key;
        setState({ items: p.items, next: p.next, total: p.total, loading: false, more: false, error: null });
      },
      (e: unknown) => live && setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })),
    );
    return () => {
      live = false;
    };
  }, [key, version, tick]);
  const reading = !!poll && poll(state.items);
  useEffect(() => {
    if (!reading) return;
    const t = setTimeout(() => setTick((x) => x + 1), 2500);
    return () => clearTimeout(t);
  }, [reading, state.items]);
  const loadMore = useCallback(() => {
    if (!state.next || state.more) return;
    const at = key;
    setState((s) => ({ ...s, more: true }));
    loadRef.current(state.next).then(
      (p) => at === shownKey.current && setState((s) => ({ ...s, items: [...s.items, ...p.items], next: p.next, more: false })),
      (e: unknown) => setState((s) => ({ ...s, more: false, error: e instanceof Error ? e.message : String(e) })),
    );
  }, [key, state.next, state.more]);
  return { ...state, loadMore };
}

const anyReading = (rows: LibFile[]) => rows.some((f) => f.status === 'reading');

// ---------- The screen ----------

export interface LibraryBrowseProps {
  /** Open this file in the file panel straight away. */
  fileId?: string;
  /** Open this folder of the company (or unit). */
  folder?: string;
  /** Open this Library unit's folders. */
  unit?: OfficeUnitKey;
  /** Told where the person is (to keep it in the address); optional. */
  onPlace?: (p: { unit?: OfficeUnitKey; folder?: string; fileId?: string }) => void;
}

export function LibraryBrowse(props: LibraryBrowseProps) {
  const { fileId, unit: unitProp, onPlace } = props;
  const powers = useLibPowers();
  const companies = useCompanies();
  const units = useLoad(() => library.units(), []);
  const act = useAction();

  const [view, setView] = useState<LibView>('folders');
  const [unitKey, setUnitKey] = useState<OfficeUnitKey | null>(unitProp ?? null);
  const [folder, setFolder] = useState(cleanFolder(props.folder ?? ''));
  const [open, setOpen] = useState<string | null>(fileId ?? null);
  const [companyId, setCompanyId] = useStored<string>('prima.library.company', '');
  const [layout, setLayout] = useStored<'list' | 'grid'>('prima.library.layout', 'list', ['list', 'grid']);
  const [sort, setSort] = useStored<SortField>('prima.library.sort', 'name', ['name', 'date', 'size', 'type']);
  const [side, setSide] = useStored<'open' | 'closed'>('prima.library.side', 'open', ['open', 'closed']);
  const [q, setQ] = useState('');
  const needle = useDebounced(q.trim(), 300);
  const [keyword, setKeyword] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [incoming, setIncoming] = useState<{ files: PickedFile[]; into: string; n: number } | null>(null);
  const [overMain, setOverMain] = useState(false);

  // A new link from the shell (another file, folder or unit) moves the screen there.
  useEffect(() => {
    if (fileId) setOpen(fileId);
  }, [fileId]);
  useEffect(() => {
    if (props.folder !== undefined) {
      setView('folders');
      setFolder(cleanFolder(props.folder));
    }
  }, [props.folder]);
  useEffect(() => {
    if (unitProp) {
      setView('folders');
      setUnitKey(unitProp);
    }
  }, [unitProp]);
  const placeRef = useRef(onPlace);
  placeRef.current = onPlace;
  useEffect(() => {
    placeRef.current?.({ unit: unitKey ?? undefined, folder: folder || undefined, fileId: open ?? undefined });
  }, [unitKey, folder, open]);

  const list = companies.data ?? [];
  const unit: OfficeUnit | null = (unitKey && units.data?.find((u) => u.key === unitKey)) || null;
  const company: OfficeCompany | null = list.find((c) => c.id === companyId) ?? (list.length === 1 ? list[0] : null);
  const space: Space | null = unit ? { branchId: unit.branch_id, departmentId: unit.department_id } : company ? { branchId: company.id } : null;
  const spaceName = unit ? unit.label : (company?.name ?? '');
  const departments = unit ? [] : (company?.departments ?? []);
  const canEdit = powers.canEdit && (!unit || unit.can_upload);
  const spaceKey = space ? `${space.branchId}:${space.departmentId ?? ''}` : '';

  const tree = useLoad(() => (space ? library.tree(space) : Promise.resolve(null)), [spaceKey]);
  const root = useMemo(() => buildTree(tree.data?.folders ?? []), [tree.data]);
  const here = findNode(root, folder) ?? root;
  const keywords = useLoad(
    () => (space && view === 'folders' ? library.keywords({ branchId: space.branchId, departmentId: space.departmentId, folder }).catch(() => []) : Promise.resolve([])),
    [spaceKey, view, folder],
  );

  // A different place starts with no search, no filter and nothing ticked.
  const place = `${view}|${spaceKey}|${folder}|${view === 'folders' ? '' : companyId}`;
  const [seenPlace, setSeenPlace] = useState(place);
  const [sel, setSel] = useState<Set<string>>(new Set());
  if (seenPlace !== place) {
    setSeenPlace(place);
    setSel(new Set());
    if (keyword) setKeyword(null);
  }

  // ---- the files: this folder (a search: the whole company or unit; a keyword: everything under the folder)
  const folderKey = view === 'folders' && space ? `f|${spaceKey}|${folder}|${needle}|${keyword ?? ''}` : null;
  const files = usePaged<LibFile>(
    folderKey,
    (cursor) =>
      library.files({
        branchId: space!.branchId,
        departmentId: space!.departmentId,
        ...(needle ? { q: needle } : keyword ? { folder, recursive: true, keyword } : { folder }),
        cursor,
      }),
    anyReading,
  );
  const flatKey = view !== 'folders' && FLAT[view] ? `v|${view}|${company?.id ?? ''}|${needle}` : null;
  const flat = usePaged<LibFile>(flatKey, (cursor) => library.files({ ...FLAT[view], branchId: company?.id ?? null, q: needle, limit: 50, cursor }), anyReading);

  const items: Item[] = useMemo(() => {
    if (view !== 'folders') return [];
    const folders = needle
      ? allFolders(root)
          .filter((n) => n.name.toLowerCase().includes(needle.toLowerCase()))
          .slice(0, 200)
          .map((n) => findNode(root, n.path)!)
      : keyword
        ? []
        : here.children;
    const fs = needle || keyword ? files.items : files.items.filter((f) => cleanFolder(f.folder ?? '') === folder);
    return sortItems(
      [
        ...folders.map((n): Item => ({ key: `d:${n.path}`, kind: 'folder', path: n.path, name: n.name, files: n.files, size: n.size })),
        ...fs.map((f): Item => ({ key: `f:${f.id}`, kind: 'file', file: f, name: f.title || f.name })),
      ],
      sort,
    );
  }, [view, needle, keyword, root, here, files.items, folder, sort]);
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const selected = [...sel].map((k) => byKey.get(k)).filter((i): i is Item => !!i);
  const selFiles = selected.flatMap((i) => (i.kind === 'file' ? [i.file] : []));
  const selFolders = selected.flatMap((i) => (i.kind === 'folder' ? [i.path] : []));
  const shownIds = view === 'folders' ? items.flatMap((i) => (i.kind === 'file' ? [i.file.id] : [])) : flat.items.map((f) => f.id);

  // ---- dialogs
  const [newFolder, setNewFolder] = useState(false);
  const [renaming, setRenaming] = useState<Item | null>(null);
  const [moving, setMoving] = useState<{ mode: 'move' | 'copy'; items: Item[] } | null>(null);
  const [removing, setRemoving] = useState<Item[] | null>(null);
  const [treeSheet, setTreeSheet] = useState(false);

  const done = (msg: string) => void act.run(async () => undefined, msg);

  const goFolder = (path: string) => {
    setView('folders');
    setFolder(cleanFolder(path));
    setQ('');
    setTreeSheet(false);
  };
  const goUnit = (key: OfficeUnitKey | null) => {
    setView('folders');
    setUnitKey(key);
    setFolder('');
    setQ('');
    setTreeSheet(false);
  };
  const goCompany = (id: string) => {
    setCompanyId(id);
    setUnitKey(null);
    setFolder('');
    setQ('');
    setTreeSheet(false);
  };
  const goView = (v: LibView) => {
    setView(v);
    setQ('');
    setTreeSheet(false);
    if (v !== 'folders') setUploadOpen(false);
  };

  const openItem = (i: Item) => (i.kind === 'folder' ? goFolder(i.path) : setOpen(i.file.id));
  const uploadInto = (picked: PickedFile[], into: string) => {
    if (!picked.length) return;
    setUploadOpen(true);
    setIncoming((x) => ({ files: picked, into, n: (x?.n ?? 0) + 1 }));
  };
  const onDropFiles = (e: DragEvent, into: string) => {
    if (!canEdit || !space || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    setOverMain(false);
    void filesFromDrop(e.dataTransfer).then((picked) => uploadInto(picked, into));
  };

  const rowActions = (i: Item): RowAction[] => {
    const acts: RowAction[] = [];
    if (i.kind === 'folder') {
      acts.push({ label: 'Open', icon: <FolderOpenIcon size={16} />, run: () => goFolder(i.path) });
      if (space) acts.push({ label: 'Download as zip', icon: <DownloadSimpleIcon size={16} />, href: archiveUrl({ ...placeOf(space), folder: i.path }) });
    } else {
      acts.push({ label: 'Preview', icon: <EyeIcon size={16} />, run: () => setOpen(i.file.id) });
      acts.push({ label: 'Download', icon: <DownloadSimpleIcon size={16} />, href: fileDownloadUrl(i.file.id) });
    }
    if (canEdit && view === 'folders') {
      acts.push({ label: 'Rename', icon: <PencilSimpleIcon size={16} />, run: () => setRenaming(i) });
      acts.push({ label: 'Move to…', icon: <FolderOpenIcon size={16} />, run: () => setMoving({ mode: 'move', items: [i] }) });
      if (i.kind === 'file') acts.push({ label: 'Copy to…', icon: <CopyIcon size={16} />, run: () => setMoving({ mode: 'copy', items: [i] }) });
      acts.push({ label: 'Delete', icon: <TrashIcon size={16} />, run: () => setRemoving([i]), danger: true });
    }
    return acts;
  };

  // ---------- the side: units, the company's folders, the views ----------
  const unitList = units.data ?? [];
  const companyPicker =
    list.length > 1 ? (
      <SearchSelect
        className="select lib-company"
        aria-label="Company"
        value={company?.id ?? ''}
        searchable={list.length > 6}
        placeholder="Choose a company"
        options={[
          // P153: with no company chosen yet the picker says so (SearchSelect would otherwise show the first company).
          ...(view === 'folders' ? (company ? [] : [{ value: '', label: 'Choose a company', hidden: true }]) : [{ value: '', label: 'All companies' }]),
          ...list.map((c) => ({ value: c.id, label: c.name })),
        ]}
        onChange={(v) => goCompany(v)}
      />
    ) : null;

  const sideBody = (
    <nav className="lib-side-body" aria-label="Library folders">
      {unitList.length > 0 && (
        <div className="lib-side-group">
          <h3>Units</h3>
          {unitList.map((u) => (
            <button key={u.key} type="button" className="lib-side-row" aria-current={view === 'folders' && unitKey === u.key ? 'true' : undefined} onClick={() => goUnit(u.key)}>
              <UsersThreeIcon size={17} weight="duotone" aria-hidden="true" />
              <span className="lib-grow">{u.label}</span>
              {u.files > 0 && <span className="muted small lib-num">{u.files}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="lib-side-group">
        <h3>{unit ? 'Unit folders' : 'Company folders'}</h3>
        {space ? (
          <>
            <button type="button" className="lib-side-row" aria-current={view === 'folders' && !folder ? 'true' : undefined} onClick={() => goFolder('')}>
              {unit ? <UsersThreeIcon size={17} weight="duotone" aria-hidden="true" /> : <BuildingsIcon size={17} weight="duotone" aria-hidden="true" />}
              <span className="lib-grow" data-no-translate>
                {spaceName}
              </span>
              {tree.data && <span className="muted small lib-num">{tree.data.total_files}</span>}
            </button>
            <FolderTree root={root} folder={view === 'folders' ? folder : null} onPick={goFolder} onDrop={canEdit ? onDropFiles : undefined} />
            {unit && company && (
              <button type="button" className="lib-side-row" onClick={() => goUnit(null)}>
                <BuildingsIcon size={17} weight="duotone" aria-hidden="true" />
                <span className="lib-grow" data-no-translate>
                  {company.name}
                </span>
              </button>
            )}
          </>
        ) : (
          <p className="muted small">Pick a company to see its folders.</p>
        )}
      </div>
      <div className="lib-side-group">
        <h3>Quick views</h3>
        {VIEWS.filter((v) => v.key !== 'folders').map((v) => (
          <button key={v.key} type="button" className="lib-side-row" aria-current={view === v.key ? 'true' : undefined} onClick={() => goView(v.key)}>
            <v.icon size={17} weight="duotone" aria-hidden="true" />
            <span className="lib-grow">{v.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );

  // ---------- the main area ----------
  let body: ReactNode;
  if (companies.error) body = <ErrorNotice error={companies.error} />;
  else if (!companies.data || (unitKey && units.loading && !units.data)) body = <div className="lib-skeleton-line" aria-busy="true" />;
  else if (view === 'folders' && unitKey && !unit) {
    body = (
      <Empty title="This unit is not open to you" action={<button type="button" className="btn" onClick={() => goUnit(null)}>Back to the Library</button>}>
        Only the people of this unit, their managers and the office's leaders open it.
      </Empty>
    );
  } else if (view === 'folders' && !space) {
    body = <Landing companies={list} units={unitList} onCompany={goCompany} onUnit={goUnit} />;
  } else if (view === 'folders') {
    const err = files.error ?? tree.error;
    body = (
      <>
        <Crumbs spaceName={spaceName} unit={!!unit} folder={folder} onFolder={goFolder} total={tree.data?.total_files} size={tree.data?.total_size} />
        {uploadOpen && canEdit && space && (
          <UploadBox space={space} spaceName={spaceName} folder={folder} unit={!!unit} departments={departments} incoming={incoming} onClose={() => setUploadOpen(false)} />
        )}
        {(keywords.data?.length ?? 0) > 0 && !needle && (
          <div className="lib-keywords" role="group" aria-label="Keywords">
            {keywords.data!.slice(0, 14).map((k) => (
              <button key={k.keyword} type="button" className="lib-tag lib-tag-btn" aria-pressed={keyword === k.keyword} onClick={() => setKeyword(keyword === k.keyword ? null : k.keyword)} data-no-translate>
                #{k.keyword} <span className="muted lib-num">{k.count}</span>
              </button>
            ))}
          </div>
        )}
        {selected.length > 0 && (
          <div className="lib-bulk" role="toolbar" aria-label="Ticked items">
            <b>{itemsWord(selFiles.length, selFolders.length)} ticked</b>
            {selFiles.length > 0 && space && (
              <a className="btn btn-sm" href={archiveUrl({ ...placeOf(space), ids: selFiles.map((f) => f.id) })} download>
                <DownloadSimpleIcon size={15} aria-hidden="true" /> <span className="lib-hide-phone">Download as zip</span>
              </a>
            )}
            {canEdit && (
              <button type="button" className="btn btn-sm" onClick={() => setMoving({ mode: 'move', items: selected })}>
                <FolderOpenIcon size={15} aria-hidden="true" /> Move
              </button>
            )}
            {canEdit && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setRemoving(selected)}>
                <TrashIcon size={15} aria-hidden="true" /> Delete
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSel(new Set())}>
              Clear
            </button>
          </div>
        )}
        {err && <ErrorNotice error={err} />}
        {act.error && <ErrorNotice error={act.error} />}
        {files.loading && !items.length ? (
          <div className="lib-skeleton-line" aria-busy="true" />
        ) : !items.length ? (
          needle || keyword ? (
            <Empty title="Nothing matches">Try another word, or clear the search.</Empty>
          ) : (
            <Empty
              title={folder ? 'This folder is empty' : 'No files here yet'}
              action={
                canEdit ? (
                  <button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}>
                    <UploadSimpleIcon size={16} aria-hidden="true" /> Upload files
                  </button>
                ) : undefined
              }
            >
              {canEdit ? 'Drop files or a whole folder here, or use Upload.' : 'Files added here show in this folder.'}
            </Empty>
          )
        ) : (
          <ItemList
            items={items}
            layout={layout}
            selected={sel}
            onSelect={setSel}
            onOpen={openItem}
            actions={rowActions}
            showFolder={!!needle || !!keyword}
            onDropInto={canEdit ? onDropFiles : undefined}
          />
        )}
        {files.next && (
          <div className="lib-more">
            <button type="button" className="btn" disabled={files.more} onClick={files.loadMore}>
              {files.more ? 'Loading…' : 'Show more files'}
            </button>
          </div>
        )}
      </>
    );
  } else if (view === 'tasks') {
    body = <TasksView companyId={company?.id ?? null} needle={needle} onOpen={setOpen} />;
  } else if (view === 'review') {
    body = <ReviewView companyId={company?.id ?? null} />;
  } else {
    const flatItems: Item[] = flat.items.map((f) => ({ key: `f:${f.id}`, kind: 'file', file: f, name: f.title || f.name }));
    body = (
      <>
        {flat.error && <ErrorNotice error={flat.error} />}
        {flat.loading && !flat.items.length ? (
          <div className="lib-skeleton-line" aria-busy="true" />
        ) : !flat.items.length ? (
          <Empty title={needle ? 'No files match' : 'Nothing here yet'}>{VIEW_OF[view].hint}</Empty>
        ) : (
          <ItemList items={flatItems} layout={layout} onOpen={openItem} actions={rowActions} showFolder showCompany={!company} />
        )}
        {flat.next && (
          <div className="lib-more">
            <button type="button" className="btn" disabled={flat.more} onClick={flat.loadMore}>
              {flat.more ? 'Loading…' : 'Show more files'}
            </button>
          </div>
        )}
      </>
    );
  }

  const inFolders = view === 'folders' && !!space;
  return (
    <div className="lib-browse" data-side={side}>
      <div className="lib-toolbar">
        <button
          type="button"
          className="btn btn-ghost btn-sm lib-desk-only"
          aria-label={side === 'open' ? 'Hide the folders' : 'Show the folders'}
          title={side === 'open' ? 'Hide the folders' : 'Show the folders'}
          aria-pressed={side === 'open'}
          onClick={() => setSide(side === 'open' ? 'closed' : 'open')}
        >
          <SidebarSimpleIcon size={18} />
        </button>
        <button type="button" className="btn btn-sm lib-phone-only" onClick={() => setTreeSheet(true)}>
          <TreeStructureIcon size={16} aria-hidden="true" /> Folders
        </button>
        {companyPicker}
        {(inFolders || (view !== 'folders' && view !== 'review')) && (
          <div className="lib-search">
            <Search value={q} onChange={setQ} placeholder={inFolders ? (unit ? 'Search this unit' : 'Search this company') : 'Search names, titles and kinds'} />
          </div>
        )}
        <div className="lib-toolbar-end">
          {(inFolders || (view !== 'folders' && view !== 'review' && view !== 'tasks')) && (
            <>
              <label className="lib-sort">
                <span className="lib-sr">Sort</span>
                <select className="input" value={sort} aria-label="Sort" onChange={(e) => setSort(e.target.value as SortField)}>
                  {SORTS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="seg" role="group" aria-label="View">
                <button type="button" aria-pressed={layout === 'list'} aria-label="List" title="List" onClick={() => setLayout('list')}>
                  <RowsIcon size={16} />
                </button>
                <button type="button" aria-pressed={layout === 'grid'} aria-label="Grid" title="Grid" onClick={() => setLayout('grid')}>
                  <SquaresFourIcon size={16} />
                </button>
              </div>
            </>
          )}
          {inFolders && space && (
            <a className="btn btn-sm" href={archiveUrl({ ...placeOf(space), folder: folder || null })} download title="Download this folder as a zip">
              <DownloadSimpleIcon size={16} aria-hidden="true" /> <span className="lib-hide-phone">Zip</span>
            </a>
          )}
          {inFolders && canEdit && (
            <button type="button" className="btn btn-sm" onClick={() => setNewFolder(true)}>
              <FolderPlusIcon size={16} aria-hidden="true" /> <span className="lib-hide-phone">New folder</span>
            </button>
          )}
          {inFolders && canEdit && (
            <button type="button" className="btn btn-primary btn-sm" aria-expanded={uploadOpen} onClick={() => setUploadOpen((o) => !o)}>
              <UploadSimpleIcon size={16} aria-hidden="true" /> Upload
            </button>
          )}
          {view !== 'folders' && (
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Refresh" title="Refresh" onClick={() => done('Refreshed.')}>
              <ArrowClockwiseIcon size={16} />
            </button>
          )}
        </div>
      </div>

      <div className="lib-views-row lib-phone-only" role="group" aria-label="Views">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" className="lib-view-chip" aria-pressed={view === v.key} onClick={() => goView(v.key)}>
            <v.icon size={15} aria-hidden="true" /> {v.key === 'folders' ? 'Folders' : v.label}
          </button>
        ))}
        {unitList.map((u) => (
          <button key={u.key} type="button" className="lib-view-chip" aria-pressed={view === 'folders' && unitKey === u.key} onClick={() => goUnit(u.key)}>
            <UsersThreeIcon size={15} aria-hidden="true" /> {u.label}
          </button>
        ))}
      </div>

      <div className="lib-body">
        {side === 'open' && <aside className="lib-side lib-desk-only">{sideBody}</aside>}
        <main
          className="lib-main"
          data-over={overMain || undefined}
          onDragOver={(e) => {
            if (inFolders && canEdit && e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setOverMain(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverMain(false);
          }}
          onDrop={(e) => onDropFiles(e, folder)}
        >
          {view !== 'folders' && (
            <p className="muted small lib-hint">
              <b>{VIEW_OF[view].label}.</b> {VIEW_OF[view].hint}
            </p>
          )}
          {body}
        </main>
      </div>

      {treeSheet && (
        <div className="lib-sheet-wrap">
          <div className="scrim" onClick={() => setTreeSheet(false)} />
          <div className="lib-tree-sheet" role="dialog" aria-modal="true" aria-label="Folders">
            <div className="lib-progress-head">
              <b>Folders</b>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTreeSheet(false)}>
                Close
              </button>
            </div>
            {sideBody}
          </div>
        </div>
      )}

      {open && <FilePanel id={open} ids={shownIds} onStep={setOpen} onClose={() => setOpen(null)} />}

      {newFolder && space && (
        <TextDialog
          title="New folder"
          sub={folder ? <>Inside <span data-no-translate>{folder}</span></> : <>At the top of <span data-no-translate>{spaceName}</span></>}
          label="Folder name"
          placeholder="e.g. CONTRACTS"
          confirmLabel="Make folder"
          check={folderNameProblem}
          run={async (name) => {
            await library.createFolder(space, joinPath(folder, name));
            done(`Folder ${name} made.`);
          }}
          onClose={() => setNewFolder(false)}
        />
      )}
      {renaming && space && (
        <TextDialog
          title={renaming.kind === 'folder' ? 'Rename folder' : 'Rename file'}
          label="Name"
          initial={renaming.kind === 'folder' ? renaming.name : renaming.file.name}
          selectStem={renaming.kind === 'file'}
          confirmLabel="Rename"
          check={renaming.kind === 'folder' ? folderNameProblem : (v) => (!v.trim() ? 'Give the file a name.' : v.trim().length > 200 ? 'Keep the name under 200 characters.' : null)}
          run={async (name) => {
            if (renaming.kind === 'folder') {
              const to = joinPath(parentOf(renaming.path), name);
              if (to !== renaming.path) await library.renameFolder(space, renaming.path, to);
              if (folder === renaming.path || folder.startsWith(`${renaming.path}/`)) setFolder(to + folder.slice(renaming.path.length));
            } else await library.rename(renaming.file.id, name);
            done(`Renamed to ${name}.`);
          }}
          onClose={() => setRenaming(null)}
        />
      )}
      {moving && space && (
        <FolderPickDialog
          title={`${moving.mode === 'move' ? 'Move' : 'Copy'} ${itemsWord(moving.items.filter((i) => i.kind === 'file').length, moving.items.filter((i) => i.kind === 'folder').length)} to…`}
          root={root}
          rootName={spaceName}
          current={folder}
          confirmLabel={moving.mode === 'move' ? 'Move here' : 'Copy here'}
          blocked={(dest) => moving.items.some((i) => i.kind === 'folder' && (dest === i.path || dest.startsWith(`${i.path}/`)))}
          run={async (dest) => {
            const ids = moving.items.flatMap((i) => (i.kind === 'file' ? [i.file.id] : []));
            const dirs = moving.items.flatMap((i) => (i.kind === 'folder' ? [i.path] : []));
            if (moving.mode === 'copy') {
              const r = await library.copy(ids, dest);
              const skipped = r.skipped?.length ?? 0;
              done(`Copied ${itemsWord(ids.length - skipped, 0)} to ${dest || spaceName}.${skipped ? ` ${skipped} held back could not be copied.` : ''}`);
            } else {
              if (ids.length) await library.move(ids, dest);
              for (const d of dirs) if (parentOf(d) !== dest) await library.renameFolder(space, d, joinPath(dest, baseName(d)));
              done(`Moved ${itemsWord(ids.length, dirs.length)} to ${dest || spaceName}.`);
            }
            setSel(new Set());
          }}
          onClose={() => setMoving(null)}
        />
      )}
      {removing && space && (
        <ConfirmDialog
          title={`Delete ${itemsWord(removing.filter((i) => i.kind === 'file').length, removing.filter((i) => i.kind === 'folder').length)}?`}
          body={
            <>
              {removing.length === 1 && (
                <p data-no-translate>
                  <b>{removing[0].name}</b>
                </p>
              )}
              Deleted files are gone for everyone: agents can no longer read them. Only an empty folder can be deleted, so nothing is lost by accident.
            </>
          }
          confirmLabel="Delete"
          danger
          run={async () => {
            const ids = removing.flatMap((i) => (i.kind === 'file' ? [i.file.id] : []));
            const dirs = removing.flatMap((i) => (i.kind === 'folder' ? [i] : []));
            const problems: string[] = [];
            let gone = 0;
            if (ids.length) {
              const r = await library.deleteFiles(ids);
              gone = r.files;
              if (r.skipped.length) problems.push(`${r.skipped.length} could not be deleted: not yours to delete, or already gone.`);
            }
            let dirsGone = 0;
            for (const d of dirs) {
              try {
                await library.deleteFolder(space, d.path);
                dirsGone += 1;
              } catch (e) {
                problems.push(
                  (e as { status?: number }).status === 409 ? `${d.name} is not empty. Move or delete what is inside it first.` : e instanceof Error ? e.message : String(e),
                );
              }
            }
            setSel(new Set());
            if (gone || dirsGone) done(`Deleted ${itemsWord(gone, dirsGone)}.`);
            if (problems.length) throw new Error(problems.join(' '));
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

const placeOf = (s: Space) => ({ branchId: s.branchId, departmentId: s.departmentId ?? null });

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------- Pieces ----------

/** Pick a company first (or a unit). Many companies: one searchable picker instead of a card each. */
function Landing({ companies, units, onCompany, onUnit }: { companies: OfficeCompany[]; units: OfficeUnit[]; onCompany: (id: string) => void; onUnit: (k: OfficeUnitKey) => void }) {
  if (!companies.length && !units.length) return <Empty title="No companies yet">Each company keeps its own documents. Add a company in Members and organization first.</Empty>;
  const many = companies.length > MANY_COMPANIES;
  return (
    <div className="lib-landing">
      {units.length > 0 && (
        <section>
          <h3 className="lib-sec-title">Units</h3>
          <div className="lib-cards">
            {units.map((u) => (
              <button key={u.key} type="button" className="lib-place" onClick={() => onUnit(u.key)}>
                <span className="lib-place-icon">
                  <UsersThreeIcon size={20} weight="duotone" aria-hidden="true" />
                </span>
                <span className="lib-grow">
                  <b>{u.label}</b>
                  <span className="muted small">
                    {u.files ? (u.files === 1 ? '1 file' : `${u.files.toLocaleString('en-MY')} files`) : 'Open its documents'} · <span data-no-translate>{u.department_name}</span>
                  </span>
                </span>
                <CaretRightIcon size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}
      {companies.length > 0 && (
        <section>
          <h3 className="lib-sec-title">{many ? 'Companies' : 'Pick a company'}</h3>
          <p className="muted small">Each company keeps its own documents. Choose the one you are uploading for or want to browse.</p>
          {many ? (
            <SearchSelect
              className="select lib-company-big"
              aria-label="Company"
              value=""
              searchable
              placeholder={`Search ${companies.length} companies`}
              options={companies.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v) => v && onCompany(v)}
            />
          ) : (
            <div className="lib-cards">
              {companies.map((c) => (
                <button key={c.id} type="button" className="lib-place" onClick={() => onCompany(c.id)}>
                  <span className="lib-place-icon" style={c.color ? { background: c.color, color: '#fff' } : undefined}>
                    <BuildingsIcon size={20} weight="duotone" aria-hidden="true" />
                  </span>
                  <span className="lib-grow">
                    <b data-no-translate>{c.name}</b>
                    <span className="muted small">Open its documents</span>
                  </span>
                  <CaretRightIcon size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Where you are: the company (or unit), then each folder. */
function Crumbs({ spaceName, unit, folder, onFolder, total, size }: { spaceName: string; unit: boolean; folder: string; onFolder: (p: string) => void; total?: number; size?: number }) {
  const chain = folderChain(folder);
  return (
    <div className="lib-crumbs-row">
      <nav className="lib-crumbs" aria-label="Folder path">
        <button type="button" onClick={() => onFolder('')} aria-current={!folder ? 'page' : undefined}>
          {unit ? <UsersThreeIcon size={15} aria-hidden="true" /> : <BuildingsIcon size={15} aria-hidden="true" />} <span data-no-translate>{spaceName}</span>
        </button>
        {chain.map((p, i) => (
          <span key={p} className="lib-crumb">
            <CaretRightIcon size={12} aria-hidden="true" />
            <button type="button" onClick={() => onFolder(p)} aria-current={i === chain.length - 1 ? 'page' : undefined} data-no-translate>
              {baseName(p)}
            </button>
          </span>
        ))}
      </nav>
      {total !== undefined && !folder && (
        <span className="muted small lib-num">
          {total === 1 ? '1 file' : `${total.toLocaleString('en-MY')} files`}
          {size ? ` · ${fileSize(size)}` : ''}
        </span>
      )}
    </div>
  );
}

/** The company's folders as a tree: the open folder's line is open; drop files on a folder to upload into it. */
function FolderTree({ root, folder, onPick, onDrop }: { root: FolderNode; folder: string | null; onPick: (p: string) => void; onDrop?: (e: DragEvent, into: string) => void }) {
  const [openSet, setOpenSet] = useState<Set<string>>(() => new Set(folderChain(folder ?? '')));
  useEffect(() => {
    if (folder) setOpenSet((s) => new Set([...s, ...folderChain(folder)]));
  }, [folder]);
  const toggle = (p: string) =>
    setOpenSet((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const [over, setOver] = useState<string | null>(null);
  const rows: ReactNode[] = [];
  const walk = (n: FolderNode, depth: number) => {
    for (const c of n.children) {
      const isOpen = openSet.has(c.path);
      rows.push(
        <div key={c.path} className="lib-tree-row" style={{ paddingLeft: `${4 + depth * 14}px` }} data-over={over === c.path || undefined}>
          {c.children.length ? (
            <button type="button" className="lib-tree-caret" aria-label={isOpen ? `Close ${c.name}` : `Open ${c.name}`} aria-expanded={isOpen} onClick={() => toggle(c.path)}>
              {isOpen ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
            </button>
          ) : (
            <span className="lib-tree-caret" aria-hidden="true" />
          )}
          <button
            type="button"
            className="lib-side-row"
            aria-current={folder === c.path ? 'true' : undefined}
            title={c.path}
            onClick={() => onPick(c.path)}
            onDragOver={
              onDrop
                ? (e) => {
                    if (e.dataTransfer.types.includes('Files')) {
                      e.preventDefault();
                      setOver(c.path);
                    }
                  }
                : undefined
            }
            onDragLeave={() => setOver(null)}
            onDrop={
              onDrop
                ? (e) => {
                    setOver(null);
                    onDrop(e, c.path);
                  }
                : undefined
            }
          >
            <FolderGlyph size={16} open={folder === c.path} />
            <span className="lib-grow" data-no-translate>
              {c.name}
            </span>
            {c.files > 0 && <span className="muted small lib-num">{c.files}</span>}
          </button>
        </div>,
      );
      if (isOpen) walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return <div className="lib-tree">{rows}</div>;
}

interface RowAction {
  label: string;
  icon: ReactNode;
  run?: () => void;
  href?: string;
  danger?: boolean;
}

function RowMenu({ actions, name }: { actions: RowAction[]; name: string }) {
  const [open, setOpen] = useState(false);
  if (!actions.length) return null;
  return (
    <span className="lib-menu-wrap" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="btn btn-ghost btn-sm lib-row-more" aria-label={`Actions for ${name}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <DotsThreeIcon size={18} weight="bold" />
      </button>
      {open && (
        <Menu onClose={() => setOpen(false)}>
          {actions.map((a) =>
            a.href ? (
              <a key={a.label} role="menuitem" href={a.href} download>
                {a.icon} {a.label}
              </a>
            ) : (
              <button key={a.label} type="button" role="menuitem" className={a.danger ? 'lib-danger' : undefined} onClick={a.run}>
                {a.icon} {a.label}
              </button>
            ),
          )}
        </Menu>
      )}
    </span>
  );
}

function fileMeta(f: LibFile, opts: { folder?: boolean; company?: boolean }): string[] {
  const out = [kindLabel(f.kind) === 'Other' ? FILE_TYPE_LABEL[fileType(f)] : kindLabel(f.kind), fileSize(f.size), ago(f.created_at)];
  if (opts.company && f.branch_name) out.push(f.branch_name);
  return out;
}

function FileChips({ f }: { f: LibFile }) {
  return (
    <>
      {f.status === 'reading' && <Chip tone="info">Reading</Chip>}
      {f.status === 'failed' && <Chip tone="crit">Not read</Chip>}
      {f.quarantined && <Chip tone="warn">Held back</Chip>}
      {f.library && <Chip tone="ok">Guideline</Chip>}
      {f.review_status === 'waiting' && <Chip tone="info">Review</Chip>}
      {fileOrigin(f) === 'agent' && <Chip tone="neutral">AI</Chip>}
    </>
  );
}

/** The folder's folders and files, as rows or tiles; ticks for actions on many at once. */
function ItemList({
  items,
  layout,
  selected,
  onSelect,
  onOpen,
  actions,
  showFolder,
  showCompany,
  onDropInto,
}: {
  items: Item[];
  layout: 'list' | 'grid';
  selected?: Set<string>;
  onSelect?: (s: Set<string>) => void;
  onOpen: (i: Item) => void;
  actions: (i: Item) => RowAction[];
  showFolder?: boolean;
  showCompany?: boolean;
  onDropInto?: (e: DragEvent, into: string) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const toggle = (key: string) => {
    if (!selected || !onSelect) return;
    const n = new Set(selected);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    onSelect(n);
  };
  const all = !!selected && items.length > 0 && items.every((i) => selected.has(i.key));
  const dropProps = (i: Item) =>
    i.kind === 'folder' && onDropInto
      ? {
          onDragOver: (e: DragEvent) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              e.stopPropagation();
              setOver(i.key);
            }
          },
          onDragLeave: () => setOver(null),
          onDrop: (e: DragEvent) => {
            setOver(null);
            onDropInto(e, i.path);
          },
        }
      : {};
  const check = (i: Item) =>
    selected && onSelect ? (
      <label className="lib-tick" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={selected.has(i.key)} aria-label={`Tick ${i.name}`} onChange={() => toggle(i.key)} />
      </label>
    ) : null;

  if (layout === 'grid') {
    return (
      <ul className="lib-grid" aria-label="Files and folders">
        {items.map((i) => (
          <li key={i.key} className="lib-tile" data-selected={selected?.has(i.key) || undefined} data-over={over === i.key || undefined} {...dropProps(i)}>
            {check(i)}
            <button type="button" className="lib-tile-main" onClick={() => onOpen(i)}>
              {i.kind === 'folder' ? <FolderGlyph size={34} /> : <FileGlyph f={i.file} size={34} />}
              <span className="lib-tile-name" title={i.name} data-no-translate>
                {i.name}
              </span>
              <span className="muted small">{i.kind === 'folder' ? (i.files === 1 ? '1 file' : `${i.files} files`) : `${fileSize(i.file.size)} · ${ago(i.file.created_at)}`}</span>
              {i.kind === 'file' && (
                <span className="lib-chips">
                  <FileChips f={i.file} />
                </span>
              )}
            </button>
            <RowMenu actions={actions(i)} name={i.name} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="lib-list" role="list" aria-label="Files and folders">
      {selected && onSelect && (
        <div className="lib-list-head" role="presentation">
          <label className="lib-tick">
            <input type="checkbox" checked={all} aria-label="Tick all" onChange={() => onSelect(all ? new Set() : new Set(items.map((i) => i.key)))} />
          </label>
          <span className="muted small">{items.length === 1 ? '1 item' : `${items.length} items`}</span>
        </div>
      )}
      {items.map((i) => (
        <div key={i.key} role="listitem" className="lib-row" data-selected={selected?.has(i.key) || undefined} data-over={over === i.key || undefined} {...dropProps(i)}>
          {check(i)}
          <button type="button" className="lib-row-main" onClick={() => onOpen(i)}>
            {i.kind === 'folder' ? <FolderGlyph size={24} /> : <FileGlyph f={i.file} size={24} />}
            <span className="lib-row-text">
              <span className="lib-row-name" title={i.name} data-no-translate>
                {i.name}
              </span>
              <span className="muted small lib-meta">
                {i.kind === 'folder' ? (
                  <>
                    <span>{i.files === 1 ? '1 file' : `${i.files.toLocaleString('en-MY')} files`}</span>
                    {i.size > 0 && <span>{fileSize(i.size)}</span>}
                    {showFolder && parentOf(i.path) && <span data-no-translate>in {parentOf(i.path)}</span>}
                  </>
                ) : (
                  <>
                    {fileMeta(i.file, { company: showCompany }).map((m, n) => (
                      <span key={n} data-no-translate={n === 3 || undefined}>
                        {m}
                      </span>
                    ))}
                    {showFolder && i.file.folder && (
                      <span className="lib-inline" data-no-translate>
                        <FolderOpenIcon size={12} aria-hidden="true" /> {i.file.folder}
                      </span>
                    )}
                  </>
                )}
              </span>
            </span>
            {i.kind === 'file' && (
              <span className="lib-chips">
                <FileChips f={i.file} />
              </span>
            )}
          </button>
          {i.kind === 'file' && (
            <a className="btn btn-ghost btn-sm lib-row-dl lib-desk-only" href={fileDownloadUrl(i.file.id)} download aria-label={`Download ${i.name}`} title="Download" onClick={(e) => e.stopPropagation()}>
              <DownloadSimpleIcon size={16} />
            </a>
          )}
          <RowMenu actions={actions(i)} name={i.name} />
        </div>
      ))}
    </div>
  );
}

const TASK_STATUS: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'crit' | 'neutral' }> = {
  done: { label: 'Done', tone: 'ok' },
  review: { label: 'In review', tone: 'info' },
  running: { label: 'Working', tone: 'info' },
  ready: { label: 'Queued', tone: 'neutral' },
  blocked: { label: 'Waiting for you', tone: 'warn' },
  failed: { label: 'Failed', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  triage: { label: 'Triage', tone: 'neutral' },
};

/** Each piece of work with every file it made, downloaded or was given. */
function TasksView({ companyId, needle, onOpen }: { companyId: string | null; needle: string; onOpen: (id: string) => void }) {
  const [task, setTask] = useState<string | null>(null);
  const groups = useLoad<TaskFiles[]>(() => library.byTask({ branchId: companyId, taskId: task ?? undefined, q: needle || undefined }), [companyId, task, needle]);
  if (groups.error) return <ErrorNotice error={groups.error} />;
  if (!groups.data) return <div className="lib-skeleton-line" aria-busy="true" />;
  return (
    <div className="lib-stack">
      {task && (
        <button type="button" className="btn btn-sm lib-self-start" onClick={() => setTask(null)}>
          All tasks
        </button>
      )}
      {!groups.data.length ? (
        <Empty title={needle ? 'No files match' : 'No work with files yet'}>When an agent makes, downloads or is given a file for a task, the task shows here with all of them together.</Empty>
      ) : (
        groups.data.map((g) => (
          <section key={g.task_id} className="k-card lib-task">
            <div className="lib-progress-head">
              <span className="lib-batch-title">
                <b data-no-translate>{g.title || 'A task'}</b>
                <span className="muted small">
                  {[g.agent_name, companyId ? null : g.branch_name, g.count === 1 ? '1 file' : `${g.count} files`, `latest ${ago(g.latest)}`].filter(Boolean).join(' · ')}
                </span>
              </span>
              {g.status && <Chip tone={TASK_STATUS[g.status]?.tone ?? 'neutral'}>{TASK_STATUS[g.status]?.label ?? g.status}</Chip>}
            </div>
            <ItemList
              items={g.files.map((f) => ({ key: `f:${f.id}`, kind: 'file', file: f, name: f.title || f.name }))}
              layout="list"
              onOpen={(i) => i.kind === 'file' && onOpen(i.file.id)}
              actions={(i) => (i.kind === 'file' ? [{ label: 'Download', icon: <DownloadSimpleIcon size={16} />, href: fileDownloadUrl(i.file.id) }] : [])}
              showFolder
            />
            {!task && g.count > g.files.length && (
              <button type="button" className="btn btn-ghost btn-sm lib-self-start" onClick={() => setTask(g.task_id)}>
                Show all {g.count} files
              </button>
            )}
          </section>
        ))
      )}
    </div>
  );
}

/** Documents AI made that wait for a person; each opens in the office's Documents (approve or send back there). */
function ReviewView({ companyId }: { companyId: string | null }) {
  const docs = usePaged<ReviewDoc>(`r|${companyId ?? ''}`, (cursor) => library.reviewQueue({ branchId: companyId, cursor }));
  if (docs.error) return <ErrorNotice error={docs.error} />;
  if (docs.loading && !docs.items.length) return <div className="lib-skeleton-line" aria-busy="true" />;
  if (!docs.items.length)
    return <Empty title="Nothing waits for your review">Documents agents write (proposals, letters, reports) come here first. Approve them, or send them back with a note.</Empty>;
  return (
    <>
      <div className="lib-list" role="list" aria-label="Waiting for review">
        {docs.items.map((d) => (
          <div key={d.id} role="listitem" className="lib-row">
            <button type="button" className="lib-row-main" onClick={() => openOffice(`/documents?d=${encodeURIComponent(d.id)}`)}>
              <span className="lib-glyph" data-type="doc" aria-hidden="true">
                <SealCheckIcon size={24} weight="duotone" />
              </span>
              <span className="lib-row-text">
                <span className="lib-row-name" data-no-translate>
                  {d.title || d.number || 'Document'}
                </span>
                <span className="muted small lib-meta">
                  {d.agent_name && <span data-no-translate>{d.agent_name}</span>}
                  {!companyId && d.branch_name && <span data-no-translate>{d.branch_name}</span>}
                  <span>{d.updated_at ? dateLabel(d.updated_at) : ''}</span>
                </span>
              </span>
              <Chip tone="info">Open to review</Chip>
            </button>
          </div>
        ))}
      </div>
      {docs.next && (
        <div className="lib-more">
          <button type="button" className="btn" disabled={docs.more} onClick={docs.loadMore}>
            {docs.more ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
    </>
  );
}
