/**
 * P154 (owner, 1 Dec 2026: "full screen library with full capabilities like file explorer"): the explorer's file area
 * (the office's explorer/browser.tsx), for one company or unit folder, or for a quick view across folders. Works like
 * a file manager: click selects, Ctrl/Cmd+click adds, Shift+click picks a range, double-click or Enter opens,
 * right-click (or "…") for everything you can do, Ctrl/Cmd+C X V copy, cut and paste, Ctrl/Cmd+A selects all, F2
 * renames, Delete deletes, Backspace goes up, Escape clears; files and folders drag onto folders (Ctrl or Alt copies),
 * and files from the computer dropped on a folder upload into it. Phones: tap opens, a long press selects, and a bar at
 * the bottom acts on the selection. Grid (pictures show themselves), list or details with sortable columns.
 *
 * P171 (Fitri, 2 Dec 2026): deleting a folder that still holds files says how many files and sub-folders are in it and
 * offers "Delete the folder and everything in it" (a second confirmation), from every Delete (the selection bars, the
 * "…" and right-click menus, the Delete key, the side tree); and "Link SharePoint or OneDrive" sits beside New folder.
 */
import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type HTMLAttributes, type ReactNode } from 'react';
import {
  ArrowSquareOutIcon,
  ArrowUpIcon,
  BooksIcon,
  BuildingsIcon,
  CheckSquareIcon,
  ClipboardIcon,
  CopyIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  HashIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  ScissorsIcon,
  ShareNetworkIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  TagIcon,
  TrashIcon,
  TreeStructureIcon,
  UploadSimpleIcon,
  UsersThreeIcon,
  XIcon,
  FolderSimpleDashedIcon,
} from '@phosphor-icons/react';
import { Empty } from '../../../kit';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import { ConfirmDialog } from '../shared';
import {
  allFolders,
  archiveUrl,
  cleanFolder,
  fileDownloadUrl,
  filePreviewUrl,
  fileSize,
  fileType,
  filesFromDrop,
  findNode,
  folderNameProblem,
  library,
  parentOf,
  type FolderNode,
  type LibFile,
  type PickedFile,
  type Space,
} from '../../../api/office-library';
import { officeAi } from '../../../api/office-ai';
import { FolderPickDialog, itemsWord } from './browse-common';
import { ActionMenu, MoreButton, type Act, type MenuAt } from './explorer-menu';
import { DetailsHeader, ItemView, RenameBox } from './explorer-items';
import { ActiveFilters, DeleteItemsDialog, FilterButton, PathBar, SortButton, TagsDialog, ViewSwitch, type FullFolder } from './explorer-parts';
import { LinkedButton } from './Linked';
import {
  EMPTY_SELECTION,
  IS_MAC,
  MOD,
  NO_FILTERS,
  TEXT_TARGET,
  canDropInto,
  copyKey,
  download,
  dragged,
  endDrag,
  fileItemKey,
  filterCount,
  folderItemKey,
  freshName,
  isFileDrag,
  isOwnDrag,
  passes,
  selectionReducer,
  sortItems,
  startDrag,
  toClipItem,
  useMedia,
  type Clipboard,
  type Filters,
  type Item,
  type Layout,
  type Prefs,
} from './explorer-logic';
import { anyReading, useDebounced, usePaged } from './explorer-paged';
import type { ExplorerOps } from './explorer-ops';
import { useLibAi, type AiFileRef, type AiHere } from './ask-ai';
import { AiSortDialog } from './ai-sort';
import type { AiSortWhat } from '../../../api/office-library';
import type { ShareWhat } from '../../../api/office-library-share';

export interface FlatSource {
  view: string;
  title: string;
  hint: string;
  params: Parameters<typeof library.files>[0];
}

export interface ExplorerAreaProps {
  /** A folder of a company or unit; or (flat) a quick view across folders. */
  flat?: FlatSource | null;
  space: Space | null;
  /** The company, or "company:department" for a unit: the clipboard and drags stay inside it. */
  spaceId: string;
  spaceName: string;
  isUnit: boolean;
  folder: string;
  root: FolderNode;
  departments: { id: string; name: string }[];
  /** Flat views: the company chosen (null: all). */
  companyId: string | null;
  canEdit: boolean;
  canManage: boolean;
  ops: ExplorerOps;
  clip: Clipboard | null;
  setClip: (c: Clipboard | null) => void;
  prefs: Prefs & { set: (p: Partial<Prefs>) => void };
  openId: string | null;
  onOpenFile: (id: string, list: string[]) => void;
  onFolder: (path: string) => void;
  /** A file of a quick view: open its folder in its company. */
  onReveal?: (f: LibFile) => void;
  /** P212: share files, or one folder of this company or unit. */
  onShare?: (w: ShareWhat) => void;
  uploadOpen: boolean;
  setUploadOpen: (o: boolean) => void;
  uploadInto: (files: PickedFile[], folder: string) => void;
  /** The upload box (shown at the top of the list while open). */
  upload: ReactNode;
  onOpenTree: () => void;
  /** Where the explorer is (for Ask AI). */
  onHere: (h: AiHere | null) => void;
  /** A folder (or the top) right-clicked in the side tree: its menu. */
  treeMenu?: { path: string; at: MenuAt; n: number } | null;
  /** An upload's report asked to list only its files. */
  showBatch?: { id: string; n: number } | null;
  /** The button that folds the side away (computers). */
  sideToggle?: ReactNode;
}

const ref = (f: LibFile): AiFileRef => ({ id: f.id, name: f.name, folder: f.folder || null, company: f.branch_name || null });

export function ExplorerArea(p: ExplorerAreaProps) {
  const { flat, space, spaceId, spaceName, folder, root, canEdit, canManage, ops, clip, setClip, prefs } = p;
  const toast = useToast();
  const ai = useLibAi();
  const phone = useMedia('(max-width: 699px)');
  const coarse = useMedia('(pointer: coarse)');
  const layout: Layout = phone && prefs.layout === 'details' ? 'list' : prefs.layout;
  const isFlat = !!flat;

  const [q, setQ] = useState('');
  const needle = useDebounced(q.trim(), 300);
  const searching = !!needle;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const filtering = filterCount(filters) > 0;
  const here = findNode(root, folder) ?? root;
  const keywordsHere = useLoad(
    () => (space && !isFlat ? library.keywords({ branchId: space.branchId, departmentId: space.departmentId, folder }).catch(() => []) : Promise.resolve([])),
    [space?.branchId, space?.departmentId, folder, isFlat],
  );

  // ---- the files: this folder; with filters, everything under it; a search, the whole company or unit.
  const deptFilter = space?.departmentId ?? (filters.dept && filters.dept !== 'none' ? filters.dept : undefined);
  const serverFilters = {
    origin: filters.origin ?? undefined,
    kind: filters.kinds.length === 1 ? filters.kinds[0] : undefined,
    label: filters.labels[0],
    keyword: filters.keywords[0],
    batchId: filters.batch ?? undefined,
  };
  const listKey = isFlat
    ? `v|${flat!.view}|${p.companyId ?? ''}|${needle}|${JSON.stringify(serverFilters)}`
    : space
      ? `f|${spaceId}|${folder}|${needle}|${JSON.stringify(filters)}`
      : null;
  const list = usePaged<LibFile>(
    listKey,
    (cursor) =>
      isFlat
        ? library.files({ branchId: flat!.params.mine ? undefined : p.companyId, ...flat!.params, q: needle || undefined, ...serverFilters, limit: 50, cursor })
        : library.files({
            branchId: space!.branchId,
            departmentId: deptFilter,
            ...(searching ? { q: needle } : filtering ? { folder, recursive: true } : { folder }),
            ...serverFilters,
            limit: 200,
            cursor,
          }),
    anyReading,
  );

  const files = list.items.filter((f) => {
    if (!isFlat && !searching && !filtering && cleanFolder(f.folder ?? '') !== folder) return false;
    return passes(f, filters);
  });
  const folderNodes = isFlat
    ? []
    : searching
      ? allFolders(root)
          .filter((n) => n.name.toLowerCase().includes(needle.toLowerCase()))
          .slice(0, 200)
          .map((n) => findNode(root, n.path)!)
      : filtering
        ? []
        : here.children;
  const items = useMemo(
    () =>
      sortItems(
        [
          ...folderNodes.map((n): Item => ({ key: folderItemKey(n.path), kind: 'folder', path: n.path, name: n.name, files: n.files, size: n.size, flagged: n.flagged })),
          ...files.map((f): Item => ({ key: fileItemKey(f.id), kind: 'file', file: f, name: f.title && isFlat ? f.title : f.name })),
        ],
        prefs.sort,
        prefs.dir,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folderNodes, list.items, filters, prefs.sort, prefs.dir, isFlat, folder, searching, filtering],
  );
  const order = items.map((i) => i.key);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const fileIds = items.flatMap((i) => (i.kind === 'file' ? [i.file.id] : []));

  // ---- selection: starts empty in each folder, search and filter.
  const [sel, dispatch] = useReducer(selectionReducer, EMPTY_SELECTION);
  const [cursor, setCursor] = useState<string | null>(null);
  const scope = `${listKey}|${JSON.stringify(filters)}`;
  const [seenScope, setSeenScope] = useState(scope);
  if (seenScope !== scope) {
    setSeenScope(scope);
    dispatch({ type: 'clear' });
    setCursor(null);
  }
  const selectedKeys = sel.keys.filter((k) => byKey.has(k));
  const selected = selectedKeys.map((k) => byKey.get(k)!);
  const selectedSet = new Set(selectedKeys);
  const selFiles = selected.flatMap((i) => (i.kind === 'file' ? [i.file] : []));
  const selEdit = canEdit && selFiles.every((f) => f.can_change !== false);
  const current = cursor && byKey.has(cursor) ? cursor : (order[0] ?? null);
  const selecting = selectedKeys.length > 0;
  const cutKeys = new Set(clip?.mode === 'cut' && clip.spaceId === spaceId ? clip.items.map((c) => (c.kind === 'file' ? fileItemKey(c.id) : folderItemKey(c.path))) : []);

  // ---- tell Ask AI where we are
  const onHere = useRef(p.onHere);
  onHere.current = p.onHere;
  const hereKey = `${selFiles.map((f) => f.id).join(',')}|${spaceId}|${folder}|${isFlat ? flat!.view : ''}|${fileIds.slice(0, 30).join(',')}`;
  useEffect(() => {
    onHere.current({
      selected: selFiles.map(ref),
      folder: isFlat || !space ? null : { place: spaceName, folder, files: files.slice(0, 30).map(ref) },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hereKey]);
  useEffect(() => () => onHere.current(null), []);

  // ---- inline rename, the new folder being named, dialogs
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [picker, setPicker] = useState<{ mode: 'move' | 'copy'; items: Item[] } | null>(null);
  const [tags, setTags] = useState<{ kind: 'label' | 'keyword'; files: LibFile[] } | null>(null);
  const [removing, setRemoving] = useState<{ files: LibFile[]; folders: string[] } | null>(null);
  // P171: a delete that takes in folders still holding files.
  const [deleting, setDeleting] = useState<{ files: LibFile[]; empty: string[]; full: FullFolder[] } | null>(null);
  const [suggest, setSuggest] = useState<{ file: LibFile; folder: string | null; error?: string } | null>(null);
  const [menu, setMenu] = useState<{ at: MenuAt; acts: Act[]; label: string } | null>(null);
  // P156: sorting by the person's own words (asks for them, then a preview to confirm).
  const [aiSort, setAiSort] = useState<AiSortWhat | null>(null);
  const maySortAi = ai.enabled && canEdit && !isFlat && !!space;
  const sortFiles = (fs: LibFile[]) => space && setAiSort({ fileIds: fs.map((f) => f.id), branchId: space.branchId, departmentId: space.departmentId ?? null, folder });
  const sortFolder = (path: string) => space && setAiSort({ branchId: space.branchId, departmentId: space.departmentId ?? null, folder: path });
  const [dropOver, setDropOver] = useState<string | null>(null);
  const [areaOver, setAreaOver] = useState(false);
  const area = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------- what things do

  const openItem = (i: Item) => {
    if (i.kind === 'folder') {
      if (searching) setQ('');
      p.onFolder(i.path);
    } else p.onOpenFile(i.file.id, fileIds);
  };
  const goUp = () => {
    if (searching) setQ('');
    else if (folder && !isFlat) p.onFolder(parentOf(folder));
  };
  const toClip = (mode: Clipboard['mode'], its: Item[]) => {
    if (!its.length) return;
    if (isFlat) {
      const companies = new Set(its.flatMap((i) => (i.kind === 'file' ? [i.file.branch_id ?? ''] : [])));
      if (companies.size > 1) {
        toast('These files are in different companies. Copy them from one company at a time.');
        return;
      }
      const f = its.find((i) => i.kind === 'file');
      const bid = f && f.kind === 'file' ? (f.file.branch_id ?? '') : '';
      setClip({ mode, spaceId: bid, spaceName: (f && f.kind === 'file' && f.file.branch_name) || '', items: its.map(toClipItem) });
    } else setClip({ mode, spaceId, spaceName, items: its.map(toClipItem) });
    const what = itemsWord(its.filter((i) => i.kind === 'file').length, its.filter((i) => i.kind === 'folder').length);
    toast(mode === 'cut' ? `Cut ${what}. Open a folder and paste.` : `Copied ${what}. Open a folder and paste.`);
  };
  const paste = async (dest: string) => {
    if (!clip || !canEdit || isFlat) return;
    if (clip.spaceId !== spaceId) {
      toast(`Those were cut or copied in ${clip.spaceName || 'another company'}. Paste them there: files stay in their own company.`);
      return;
    }
    const ok = await ops.transfer(clip.mode, clip.items, dest);
    if (ok && clip.mode === 'cut') setClip(null);
  };
  const zip = (f: string | null) => (space ? archiveUrl({ branchId: space.branchId, departmentId: space.departmentId ?? null, folder: f }) : '');
  const downloadItems = (its: Item[]) => {
    const fs = its.flatMap((i) => (i.kind === 'file' ? [i.file] : []));
    const ds = its.flatMap((i) => (i.kind === 'folder' ? [i.path] : []));
    if (fs.length === 1 && !ds.length) download(fileDownloadUrl(fs[0]!.id));
    else if (fs.length) download(archiveUrl({ ids: fs.map((f) => f.id) }));
    for (const d of ds) download(zip(d));
  };
  const subFolders = (path: string) => {
    const node = findNode(root, path);
    return node ? allFolders(node).length : 0;
  };
  const askDelete = (its: Item[]) => {
    if (!canEdit || !its.length) return;
    const fs = its.flatMap((i) => (i.kind === 'file' ? [i.file] : []));
    const ds = its.flatMap((i) => (i.kind === 'folder' && !i.files ? [i.path] : []));
    // P171: a folder that still holds files: the dialog says what is in it and offers to delete everything.
    const full = its.flatMap((i): FullFolder[] => (i.kind === 'folder' && i.files > 0 ? [{ name: i.name, path: i.path, files: i.files, folders: subFolders(i.path) }] : []));
    if (full.length) setDeleting({ files: fs, empty: ds, full });
    else if (fs.length || ds.length) setRemoving({ files: fs, folders: ds });
  };
  /** P171: the files and empty folders picked; with `everything`, each full folder with all that is in it (all or nothing). */
  const runDelete = async (d: { files: LibFile[]; empty: string[]; full: FullFolder[] }, everything: boolean): Promise<boolean> => {
    let ok = true;
    if (d.files.length || d.empty.length) ok = !(await ops.remove(d.files, d.empty)).length;
    if (everything) for (const f of d.full) ok = (await ops.removeFolderEverything(f.path, f.files)) && ok;
    dispatch({ type: 'clear' });
    return ok || d.full.length > 1 || d.files.length + d.empty.length > 0;
  };
  const commitRename = async (i: Item, name: string | null) => {
    setRenaming(null);
    if (!name) return;
    if (i.kind === 'folder') {
      const problem = folderNameProblem(name);
      if (problem) return void toast(problem);
      const to = await ops.renameFolderTo(i.path, name);
      if (to) {
        setClip(null);
        dispatch({ type: 'set', keys: [folderItemKey(to)] });
      }
    } else await ops.renameFileTo(i.file, name);
  };
  const commitCreate = async (name: string | null) => {
    setCreating(false);
    const clean = name?.trim() || null;
    if (!clean) return;
    const problem = folderNameProblem(clean);
    if (problem) return void toast(problem);
    const path = await ops.newFolder(folder, clean);
    if (path) {
      dispatch({ type: 'set', keys: [folderItemKey(path)] });
      setCursor(folderItemKey(path));
    }
  };
  const startCreate = () => {
    if (isFlat || !canEdit) return;
    if (searching) setQ('');
    if (filtering) setFilters(NO_FILTERS);
    setCreating(true);
  };
  const suggestFolder = async (f: LibFile) => {
    setSuggest({ file: f, folder: null });
    try {
      const r = await officeAi.organizePreview({ branch_id: f.branch_id ?? space?.branchId ?? null, department_id: space?.departmentId ?? f.department_id ?? null, names: [f.name], keywords: f.keywords ?? [] });
      const it = r.items[0];
      setSuggest({ file: f, folder: it && it.sorted && cleanFolder(it.folder) !== cleanFolder(f.folder ?? '') ? cleanFolder(it.folder) : '' });
    } catch (e) {
      setSuggest({ file: f, folder: '', error: e instanceof Error ? e.message : String(e) });
    }
  };

  // ---- the actions for what is selected (right-click, "…", the bars)
  const itemActs = (its: Item[]): Act[] => {
    const one = its.length === 1 ? its[0] : undefined;
    const fs = its.flatMap((i) => (i.kind === 'file' ? [i.file] : []));
    const onlyFiles = fs.length === its.length;
    // P212: a file shared with them opens and downloads, nothing more.
    const canEdit = p.canEdit && fs.every((f) => f.can_change !== false);
    const acts: Act[] = [];
    if (one?.kind === 'folder') acts.push({ id: 'open', label: 'Open', icon: <FolderOpenIcon />, run: () => openItem(one), keys: 'Enter' });
    if (one?.kind === 'file') {
      acts.push({ id: 'preview', label: 'Preview', icon: <EyeIcon />, run: () => openItem(one), keys: 'Enter' });
      const ty = fileType(one.file);
      acts.push({
        id: 'tab',
        label: 'Open in new tab',
        icon: <ArrowSquareOutIcon />,
        run: () => window.open(ty === 'pdf' || ty === 'word' || ty === 'sheet' || ty === 'slides' || ty === 'image' ? filePreviewUrl(one.file.id) : fileDownloadUrl(one.file.id, true), '_blank', 'noopener'),
      });
      if (isFlat && p.onReveal) acts.push({ id: 'reveal', label: 'Show in its folder', icon: <FolderOpenIcon />, run: () => p.onReveal!(one.file) });
    }
    if (ai.enabled && fs.length && onlyFiles) {
      if (one?.kind === 'file')
        acts.push(
          { id: 'ai-sum', sep: true, label: 'Summarise with AI', icon: <SparkleIcon />, run: () => ai.ask({ question: 'Summarise this file in a few short points: what it is, the key facts, dates and amounts, and anything that needs action.', scope: { kind: 'files', files: [ref(one.file)] }, send: true }) },
          { id: 'ai-ask', label: 'Ask AI about this file', icon: <SparkleIcon />, run: () => ai.ask({ scope: { kind: 'files', files: [ref(one.file)] } }) },
          { id: 'ai-like', label: 'Find similar files', icon: <MagnifyingGlassIcon />, run: () => ai.findSimilar([one.file.title || one.file.name.replace(/\.[^.]+$/, ''), ...(one.file.keywords ?? []).slice(0, 3)].join(' ')) },
        );
      else acts.push({ id: 'ai-ask', sep: true, label: `Ask AI about these ${fs.length} files`, icon: <SparkleIcon />, run: () => ai.ask({ scope: { kind: 'files', files: fs.map(ref) } }) });
      if (one?.kind === 'file' && canEdit && !isFlat) acts.push({ id: 'ai-folder', label: 'Suggest a folder', icon: <FolderSimpleDashedIcon />, run: () => void suggestFolder(one.file) });
      if (maySortAi) acts.push({ id: 'ai-sort', label: 'Sort with AI…', icon: <SparkleIcon />, run: () => sortFiles(fs) });
    }
    if (ai.enabled && one?.kind === 'folder')
      acts.push({ id: 'ai-folder-ask', sep: true, label: 'Ask AI about this folder', icon: <SparkleIcon />, run: () => ai.ask({ scope: { kind: 'folder', place: spaceName, folder: one.path, files: [] } }) });
    if (maySortAi && one?.kind === 'folder') acts.push({ id: 'ai-sort', label: 'Sort with AI…', icon: <SparkleIcon />, run: () => sortFolder(one.path) });
    if (canEdit && one && !(isFlat && one.kind === 'folder')) acts.push({ id: 'rename', label: 'Rename', icon: <PencilSimpleIcon />, run: () => setRenaming(one.key), keys: 'F2', sep: true });
    acts.push({ id: 'copy', label: 'Copy', icon: <CopyIcon />, run: () => toClip('copy', its), keys: `${MOD}C`, sep: !(canEdit && one) });
    if (canEdit) {
      acts.push({ id: 'cut', label: 'Cut', icon: <ScissorsIcon />, run: () => toClip('cut', its), keys: `${MOD}X` });
      if (clip && !isFlat) acts.push({ id: 'paste', label: one?.kind === 'folder' ? `Paste into ${one.name}` : 'Paste here', icon: <ClipboardIcon />, run: () => void paste(one?.kind === 'folder' ? one.path : folder), keys: `${MOD}V` });
      if (!isFlat) {
        acts.push({ id: 'move', label: 'Move to…', icon: <FolderOpenIcon />, run: () => setPicker({ mode: 'move', items: its }), sep: true });
        acts.push({ id: 'copyto', label: 'Copy to…', icon: <CopyIcon />, run: () => setPicker({ mode: 'copy', items: its }) });
      }
      if (fs.length) acts.push({ id: 'labels', label: 'Labels…', icon: <TagIcon />, run: () => setTags({ kind: 'label', files: fs }), sep: isFlat });
      if (fs.length) acts.push({ id: 'keywords', label: 'Keywords…', icon: <HashIcon />, run: () => setTags({ kind: 'keyword', files: fs }) });
      if (fs.some((f) => f.source === 'upload' && !f.library))
        acts.push({ id: 'guide', label: 'Add to guidelines', icon: <BooksIcon />, run: () => void ops.addToGuidelines(fs.filter((f) => f.source === 'upload' && !f.library)) });
    }
    if (canEdit && p.onShare && onlyFiles && fs.length)
      acts.push({ id: 'share', label: fs.length > 1 ? `Share ${fs.length} files…` : 'Share…', icon: <ShareNetworkIcon />, run: () => p.onShare!({ files: fs.map((f) => ({ id: f.id, name: f.title || f.name })) }), sep: true });
    if (canEdit && p.onShare && one?.kind === 'folder' && space && !isFlat)
      acts.push({ id: 'share', label: 'Share this folder…', icon: <ShareNetworkIcon />, run: () => p.onShare!({ folder: one.path, space }), sep: true });
    acts.push({ id: 'download', label: onlyFiles && fs.length > 1 ? 'Download as zip' : 'Download', icon: <DownloadSimpleIcon />, run: () => downloadItems(its), sep: true });
    if (canEdit) acts.push({ id: 'delete', label: 'Delete', icon: <TrashIcon />, run: () => askDelete(its), danger: true, keys: IS_MAC ? '⌘⌫' : 'Del', sep: true });
    return acts;
  };
  const backgroundActs = (): Act[] => {
    const acts: Act[] = [];
    if (canEdit && !isFlat) {
      if (clip) acts.push({ id: 'paste', label: 'Paste here', icon: <ClipboardIcon />, run: () => void paste(folder), keys: `${MOD}V` });
      acts.push({ id: 'new', label: 'New folder', icon: <FolderPlusIcon />, run: startCreate, sep: !!clip });
      acts.push({ id: 'upload', label: 'Upload files', icon: <UploadSimpleIcon />, run: () => p.setUploadOpen(true) });
    }
    if (ai.enabled && !isFlat && space) {
      acts.push({ id: 'ai', label: 'Ask AI about this folder', icon: <SparkleIcon />, run: () => ai.ask({}), sep: true });
      if (canEdit)
        acts.push({
          id: 'ai-org',
          label: 'Ask AI to organize this folder',
          icon: <SparkleIcon />,
          run: () =>
            ai.ask({
              question: 'Plan how to sort the files in this folder into sub-folders, by what each file is and its date. Show me the plan first and move nothing until I agree. Never delete or rename.',
              scope: { kind: 'folder', place: spaceName, folder, files: files.slice(0, 30).map(ref) },
            }),
        });
      if (maySortAi) acts.push({ id: 'ai-sort', label: 'Sort with AI…', icon: <SparkleIcon />, run: () => sortFolder(folder) });
    }
    if (order.length) acts.push({ id: 'all', label: 'Select all', icon: <CheckSquareIcon />, run: () => dispatch({ type: 'all', order }), keys: `${MOD}A`, sep: true });
    if (!isFlat && space) acts.push({ id: 'download', label: folder ? 'Download this folder' : 'Download everything', icon: <DownloadSimpleIcon />, run: () => download(zip(folder || null)) });
    return acts;
  };
  const openMenu = (at: MenuAt, its: Item[] | null) => {
    if (its && its.length) setMenu({ at, acts: itemActs(its), label: its.length === 1 ? `Actions for ${its[0]!.name}` : `Actions for ${its.length} items` });
    else setMenu({ at, acts: backgroundActs(), label: 'Folder actions' });
  };

  // An upload's report: only its files (everything under the top, filtered to that upload).
  const lastBatch = useRef(p.showBatch?.n ?? 0);
  useEffect(() => {
    const b = p.showBatch;
    if (!b || b.n === lastBatch.current) return;
    lastBatch.current = b.n;
    setQ('');
    setFilters({ ...NO_FILTERS, batch: b.id });
  }, [p.showBatch]);

  // A folder right-clicked in the side tree.
  const lastTree = useRef(p.treeMenu?.n ?? 0);
  useEffect(() => {
    const t = p.treeMenu;
    if (!t || t.n === lastTree.current) return;
    lastTree.current = t.n;
    const node = findNode(root, t.path);
    if (!t.path || !node) {
      const acts: Act[] = [];
      if (canEdit && clip) acts.push({ id: 'paste', label: `Paste into ${spaceName}`, icon: <ClipboardIcon />, run: () => void paste('') });
      if (maySortAi) acts.push({ id: 'ai-sort', label: 'Sort with AI…', icon: <SparkleIcon />, run: () => sortFolder('') });
      acts.push({ id: 'dl', label: 'Download everything', icon: <DownloadSimpleIcon />, run: () => download(zip(null)) });
      setMenu({ at: t.at, acts, label: 'Folder actions' });
      return;
    }
    const it: Item = { key: folderItemKey(node.path), kind: 'folder', path: node.path, name: node.name, files: node.files, size: node.size, flagged: node.flagged };
    const acts = itemActs([it]).filter((a) => a.id !== 'rename');
    if (canEdit) acts.splice(1, 0, { id: 'newin', label: 'New folder inside', icon: <FolderPlusIcon />, run: () => { p.onFolder(node.path); setTimeout(() => setCreating(true), 60); } });
    setMenu({ at: t.at, acts, label: `Actions for ${node.name}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.treeMenu]);

  // ---------------------------------------------------------------- keys

  const focusItem = (key: string) => {
    const el = area.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
  };
  const gridCols = () => {
    const g = area.current?.querySelector<HTMLElement>('.libx-grid');
    if (!g) return 1;
    return Math.max(1, getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length);
  };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || renaming || creating || menu) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el?.closest(TEXT_TARGET)) return;
    if (document.querySelector("[role='dialog'][aria-modal='true'], [role='alertdialog'], .lib-panel:not(.lib-panel-docked)")) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey) {
      if (k === 'a' && order.length) {
        e.preventDefault();
        dispatch({ type: 'all', order });
      } else if (k === 'c' && selected.length && !window.getSelection()?.toString()) {
        e.preventDefault();
        toClip('copy', selected);
      } else if (k === 'x' && selected.length && canEdit) {
        e.preventDefault();
        toClip('cut', selected);
      } else if (k === 'v' && clip && canEdit && !isFlat) {
        e.preventDefault();
        void paste(folder);
      }
      return;
    }
    // Plain keys belong to the control in focus, unless that is the file area or nothing.
    const inArea = !el || el === document.body || !!el.closest('[data-explorer-area]');
    if (!inArea) return;
    if (e.key === 'F2') {
      if (canEdit && selected.length === 1 && !(isFlat && selected[0]!.kind === 'folder')) {
        e.preventDefault();
        setRenaming(selected[0]!.key);
      }
      return;
    }
    if (e.key === 'Delete' || (IS_MAC && e.key === 'Backspace' && e.metaKey)) {
      if (selected.length) {
        e.preventDefault();
        askDelete(selected);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (selectedKeys.length) {
        e.preventDefault();
        dispatch({ type: 'clear' });
      }
      return;
    }
    if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) {
      if (folder || searching) {
        e.preventDefault();
        goUp();
      }
      return;
    }
    if (e.key === 'Enter') {
      const target = selected[0] ?? (current ? byKey.get(current) : undefined);
      if (target) {
        e.preventDefault();
        openItem(target);
      }
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const key = selected[0]?.key ?? current;
      const node = key ? area.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) : null;
      if (node) {
        e.preventDefault();
        const r = node.getBoundingClientRect();
        openMenu({ x: r.left + 24, y: r.top + r.height / 2 }, selected.length ? selected : [byKey.get(key!)!]);
      }
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && order.length) {
      const cols = layout === 'grid' ? gridCols() : 1;
      const i = Math.max(0, current ? order.indexOf(current) : 0);
      const step: Record<string, number> = { ArrowDown: cols, ArrowUp: -cols, ArrowLeft: layout === 'grid' ? -1 : 0, ArrowRight: layout === 'grid' ? 1 : 0, Home: -i, End: order.length };
      const j = Math.min(order.length - 1, Math.max(0, i + (step[e.key] ?? 0)));
      const key = order[j]!;
      e.preventDefault();
      setCursor(key);
      dispatch({ type: 'click', key, order, shift: e.shiftKey });
      focusItem(key);
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // ---------------------------------------------------------------- drag and drop

  const dropInto = (path: string, e: DragEvent) => {
    if (isOwnDrag(e)) {
      const d = dragged();
      endDrag();
      if (d && d.spaceId === spaceId) void ops.transfer(copyKey(e) ? 'copy' : 'cut', d.items, path);
      else if (d) toast('Files stay in their own company. Copy them into a folder of that company.');
      return;
    }
    if (!e.dataTransfer.files.length) return;
    filesFromDrop(e.dataTransfer).then(
      (picked) => p.uploadInto(picked, path),
      (err: unknown) => toast(err instanceof Error ? err.message : String(err)),
    );
  };
  const dropProps = (path: string, key: string): HTMLAttributes<HTMLElement> =>
    !canEdit || isFlat
      ? {}
      : {
          onDragOver: (e: DragEvent) => {
            const ok = isOwnDrag(e) ? canDropInto(path, spaceId) : isFileDrag(e);
            if (!ok) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = isOwnDrag(e) ? (copyKey(e) ? 'copy' : 'move') : 'copy';
            setDropOver(key);
            setAreaOver(false);
          },
          onDragLeave: (e: DragEvent) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setDropOver((o) => (o === key ? null : o));
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setDropOver(null);
            dropInto(path, e);
          },
        };

  // ---------------------------------------------------------------- one item's events

  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const pressed = useRef(false);
  const lastPointer = useRef('mouse');
  const cancelPress = () => {
    if (press.current) {
      clearTimeout(press.current.timer);
      press.current = null;
    }
  };
  const events = (i: Item): HTMLAttributes<HTMLDivElement> => ({
    onClick: (e) => {
      if (pressed.current) {
        pressed.current = false;
        return;
      }
      setCursor(i.key);
      if (lastPointer.current !== 'mouse' && e.detail > 0) {
        if (selecting) dispatch({ type: 'toggle', key: i.key });
        else openItem(i);
        return;
      }
      // P170 (Fitri, 2 Dec 2026: a click or double-click selected rows and Download was hit by
      // mistake): a row is selected only with its checkbox (or the keyboard, or select all). A
      // click opens the folder or file; the second click of a double-click does nothing.
      if (e.detail > 1 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      openItem(i);
    },
    onContextMenu: (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (lastPointer.current !== 'mouse') return; // a long press selects instead
      setCursor(i.key);
      // P170: the menu acts on this row (or the ticked rows) without ticking it.
      openMenu({ x: e.clientX, y: e.clientY }, selectedSet.has(i.key) ? selected : [i]);
    },
    onPointerDown: (e) => {
      lastPointer.current = e.pointerType;
      if (e.pointerType === 'mouse') return;
      cancelPress();
      press.current = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          press.current = null;
          pressed.current = true;
          dispatch({ type: 'toggle', key: i.key });
          setCursor(i.key);
          navigator.vibrate?.(12);
        }, 450),
      };
    },
    onPointerMove: (e) => {
      const pr = press.current;
      if (pr && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > 10) cancelPress();
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onPointerLeave: cancelPress,
    draggable: canEdit && !coarse && renaming !== i.key && !isFlat,
    onDragStart: (e) => {
      const its = selectedSet.has(i.key) ? selected : [i]; // P170: dragging never ticks a row
      startDrag(e, its.map(toClipItem), spaceId, its.length === 1 ? i.name : itemsWord(its.filter((x) => x.kind === 'file').length, its.filter((x) => x.kind === 'folder').length));
    },
    onDragEnd: () => {
      endDrag();
      setDropOver(null);
      setAreaOver(false);
    },
    ...(i.kind === 'folder' ? (dropProps(i.path, i.key) as HTMLAttributes<HTMLDivElement>) : {}),
  });

  const renderItem = (i: Item) => (
    <ItemView
      key={i.key}
      item={i}
      layout={layout}
      selected={selectedSet.has(i.key)}
      current={i.key === current}
      cut={cutKeys.has(i.key)}
      active={i.kind === 'file' && i.file.id === p.openId}
      dropOver={dropOver === i.key}
      showPath={searching || filtering || isFlat}
      showCompany={isFlat && !p.companyId}
      selecting={selecting}
      canSee
      renaming={renaming === i.key}
      onRename={(name) => void commitRename(i, name)}
      // P170: Shift with the checkbox ticks the rows from the last one ticked.
      onToggle={(shift) => dispatch(shift ? { type: 'click', key: i.key, order, ctrl: true, shift: true } : { type: 'toggle', key: i.key })}
      events={events(i)}
      menu={
        <MoreButton
          label={`Actions for ${i.name}`}
          onOpen={(at) => {
            setCursor(i.key);
            openMenu(at, selectedSet.has(i.key) ? selected : [i]);
          }}
        />
      }
    />
  );

  const newFolderItem = creating ? (
    <div className={`libx-item libx-new ${layout === 'grid' ? 'libx-tile' : 'libx-row'}`}>
      <span className="libx-new-icon" aria-hidden="true">
        <FolderPlusIcon size={layout === 'grid' ? 30 : 20} weight="duotone" />
      </span>
      <RenameBox value={freshName('New folder', here.children.map((c) => c.name))} label="Name of the new folder" fresh onDone={(n) => void commitCreate(n)} />
    </div>
  ) : null;

  // ---------------------------------------------------------------- layout

  const selSize = selected.reduce((n, i) => n + (i.kind === 'file' ? i.file.size : i.size), 0);
  const totalSize = items.reduce((n, i) => n + (i.kind === 'file' ? i.file.size : i.size), 0);
  const empty = !list.loading && !items.length && !creating;
  const listOf = (its: Item[], label: string) =>
    layout === 'grid' ? (
      <div role="listbox" aria-multiselectable aria-label={label} className="libx-grid">
        {its.map(renderItem)}
      </div>
    ) : (
      <div role="listbox" aria-multiselectable aria-label={label} className={layout === 'details' ? 'libx-dlist' : 'libx-list'}>
        {its.map(renderItem)}
      </div>
    );

  let body: ReactNode;
  if (list.loading && !items.length) {
    body = (
      <div className="libx-skel-list" aria-busy="true">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="lib-skeleton-line libx-skel-row" />
        ))}
      </div>
    );
  } else if (list.error && !items.length) {
    body = (
      <div className="libx-pad">
        <ErrorNotice error={list.error} />
      </div>
    );
  } else if (empty) {
    body = (
      <div className="libx-pad">
        {searching ? (
          <Empty
            title={<>Nothing matches “<span data-no-translate>{needle}</span>”</>}
            action={
              ai.enabled ? (
                <button type="button" className="btn btn-sm" onClick={() => ai.findSimilar(needle)}>
                  <MagnifyingGlassIcon size={14} aria-hidden="true" /> Search inside the files
                </button>
              ) : undefined
            }
          >
            Folder and file names were searched. Use the search at the top to look for words inside documents.
          </Empty>
        ) : filtering ? (
          <Empty
            title="No files match"
            action={
              <button type="button" className="btn btn-sm" onClick={() => setFilters(NO_FILTERS)}>
                Clear filters
              </button>
            }
          >
            Nothing in this folder or the folders inside it matches these filters.
          </Empty>
        ) : isFlat ? (
          <Empty title="Nothing here yet">{flat!.hint}</Empty>
        ) : (
          <Empty
            title={folder ? 'This folder is empty' : 'No files here yet'}
            action={
              canEdit ? (
                <span className="lib-row-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => p.setUploadOpen(true)}>
                    <UploadSimpleIcon size={15} aria-hidden="true" /> Upload files
                  </button>
                  <button type="button" className="btn btn-sm" onClick={startCreate}>
                    <FolderPlusIcon size={15} aria-hidden="true" /> New folder
                  </button>
                </span>
              ) : undefined
            }
          >
            {canEdit ? 'Drag files here from your computer, upload them, or make folders to keep things in.' : 'Nothing has been put here yet.'}
          </Empty>
        )}
      </div>
    );
  } else {
    const searchFolders = searching ? items.filter((i) => i.kind === 'folder') : [];
    const searchFiles = searching ? items.filter((i) => i.kind === 'file') : [];
    const groupHead = (label: string, n: number) => (
      <h3 className="libx-group-head">
        {label} <span className="muted lib-num">{n.toLocaleString('en-MY')}</span>
      </h3>
    );
    body = (
      <>
        {layout === 'details' && (
          <DetailsHeader
            sort={prefs.sort}
            dir={prefs.dir}
            madeBy={isFlat && !p.companyId ? 'Made by / company' : 'Made by'}
            onSort={(field) => prefs.set(field === prefs.sort ? { dir: prefs.dir === 'asc' ? 'desc' : 'asc' } : { sort: field, dir: field === 'date' || field === 'size' ? 'desc' : 'asc' })}
            allSelected={!!order.length && selectedKeys.length === order.length}
            someSelected={selecting}
            onSelectAll={(on) => dispatch(on ? { type: 'all', order } : { type: 'clear' })}
          />
        )}
        {newFolderItem && (layout === 'grid' ? <div className="libx-grid libx-grid-new">{newFolderItem}</div> : newFolderItem)}
        {searching ? (
          <>
            {searchFolders.length > 0 && (
              <section aria-label="Folders">
                {groupHead('Folders', searchFolders.length)}
                {listOf(searchFolders, 'Folders')}
              </section>
            )}
            {searchFiles.length > 0 && (
              <section aria-label="Files">
                {groupHead('Files', list.total ?? searchFiles.length)}
                {listOf(searchFiles, 'Files')}
              </section>
            )}
          </>
        ) : (
          listOf(items, 'Files and folders')
        )}
        {list.error && (
          <div className="libx-pad">
            <ErrorNotice error={list.error} />
          </div>
        )}
        {list.next && (
          <div className="lib-more">
            <button type="button" className="btn" disabled={list.more} onClick={list.loadMore}>
              {list.more ? 'Loading…' : `Show more files${list.total ? ` (${files.length} of ${list.total.toLocaleString('en-MY')})` : ''}`}
            </button>
          </div>
        )}
      </>
    );
  }

  const rootIcon = p.isUnit ? <UsersThreeIcon size={15} aria-hidden="true" /> : <BuildingsIcon size={15} aria-hidden="true" />;
  const barActs: Act[] = selecting
    ? [
        ...(selEdit && !isFlat ? [{ id: 'move', label: 'Move', icon: <FolderOpenIcon size={20} />, run: () => setPicker({ mode: 'move', items: selected }) }] : []),
        { id: 'copy', label: 'Copy', icon: <CopyIcon size={20} />, run: () => (selEdit && !isFlat ? setPicker({ mode: 'copy', items: selected }) : toClip('copy', selected)) },
        { id: 'download', label: 'Download', icon: <DownloadSimpleIcon size={20} />, run: () => downloadItems(selected) },
        ...(selEdit && p.onShare && selFiles.length === selected.length ? [{ id: 'share', label: 'Share', icon: <ShareNetworkIcon size={20} />, run: () => p.onShare!({ files: selFiles.map((f) => ({ id: f.id, name: f.title || f.name })) }) }] : []),
        ...(selEdit ? [{ id: 'delete', label: 'Delete', icon: <TrashIcon size={20} />, run: () => askDelete(selected), danger: true }] : []),
      ]
    : [];

  return (
    <div className="libx-area-wrap">
      {/* ---- toolbar */}
      <div className="libx-toolbar">
        <div className="libx-toolbar-row">
          {p.sideToggle}
          {!isFlat ? (
            <>
              <button type="button" className="btn btn-ghost libx-icon-btn libx-up" disabled={!folder && !searching} onClick={goUp} aria-label="Up one folder" title="Up one folder (Backspace)">
                <ArrowUpIcon size={17} weight="bold" />
              </button>
              <PathBar
                rootName={spaceName}
                rootIcon={rootIcon}
                folder={folder}
                searching={searching}
                onFolder={(path) => {
                  setQ('');
                  p.onFolder(path);
                }}
                drop={(path) => dropProps(path, `crumb:${path}`)}
                over={dropOver}
              />
            </>
          ) : (
            <div className="libx-flat-title">
              <b>{flat!.title}</b>
              <span className="muted small libx-hide-sm">{flat!.hint}</span>
            </div>
          )}
          <button type="button" className="btn btn-sm libx-phone-only libx-tb-btn" onClick={p.onOpenTree}>
            <TreeStructureIcon size={15} aria-hidden="true" /> <span className="libx-hide-xs">Folders</span>
          </button>
          <label className="libx-find">
            <MagnifyingGlassIcon size={15} aria-hidden="true" />
            <input
              type="search"
              value={q}
              placeholder={isFlat ? 'Filter by name' : `Search ${p.isUnit ? 'this unit' : 'this company'}`}
              aria-label={isFlat ? 'Filter by name' : 'Search folders and files by name'}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && items[0]) {
                  e.preventDefault();
                  openItem(items[0]);
                }
                if (e.key === 'ArrowDown' && items[0]) {
                  e.preventDefault();
                  setCursor(items[0].key);
                  focusItem(items[0].key);
                }
                if (e.key === 'Escape' && q) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQ('');
                }
              }}
            />
          </label>
        </div>
        <div className="libx-toolbar-row libx-toolbar-actions">
          {canEdit && !isFlat && (
            <>
              <button type="button" className="btn btn-primary btn-sm libx-tb-btn" aria-pressed={p.uploadOpen} onClick={() => p.setUploadOpen(!p.uploadOpen)}>
                <UploadSimpleIcon size={15} aria-hidden="true" /> Upload
              </button>
              <button type="button" className="btn btn-sm libx-tb-btn" onClick={startCreate} aria-label="New folder">
                <FolderPlusIcon size={15} aria-hidden="true" /> <span className="libx-hide-sm">New folder</span>
              </button>
              {/* P171 (Fitri, 2 Dec 2026: "link files/folders from OneDrive directly without uploading them one by one"). */}
              <LinkedButton className="btn btn-sm libx-tb-btn" label={<span className="libx-hide-sm">Link SharePoint or OneDrive</span>} />
              {clip && (
                <button type="button" className="btn btn-sm libx-tb-btn" onClick={() => void paste(folder)} title={`Paste here (${MOD}V)`} aria-label="Paste here">
                  <ClipboardIcon size={15} aria-hidden="true" /> <span className="libx-hide-sm">Paste</span>
                  <span className="libx-count libx-count-soft">{clip.items.length}</span>
                </button>
              )}
            </>
          )}
          {ai.enabled && (
            <button type="button" className="btn btn-ghost btn-sm libx-tb-btn libx-ai-btn" onClick={() => ai.ask(selFiles.length ? { scope: { kind: 'files', files: selFiles.map(ref) } } : {})}>
              <SparkleIcon size={15} weight="fill" aria-hidden="true" /> <span className="libx-hide-md">{selFiles.length ? 'Ask AI about these' : isFlat ? 'Ask AI' : 'Ask AI about this folder'}</span>
            </button>
          )}
          <span className="libx-grow-x" />
          <FilterButton filters={filters} setFilters={setFilters} branchId={space?.branchId ?? p.companyId} departments={p.isUnit ? [] : p.departments} keywords={keywordsHere.data ?? []} />
          <SortButton sort={prefs.sort} dir={prefs.dir} onChange={(x) => prefs.set(x)} />
          <ViewSwitch layout={layout} onChange={(l) => prefs.set({ layout: l })} phone={phone} />
          <button
            type="button"
            className="btn btn-ghost btn-sm libx-icon-btn libx-wide-only"
            aria-pressed={prefs.pane}
            title={prefs.pane ? 'Hide the preview pane' : 'Show a preview pane beside the list'}
            aria-label={prefs.pane ? 'Hide the preview pane' : 'Show a preview pane beside the list'}
            onClick={() => prefs.set({ pane: !prefs.pane })}
          >
            <SidebarSimpleIcon size={17} mirrored />
          </button>
        </div>
        {(keywordsHere.data?.length ?? 0) > 0 && !searching && (
          <div className="libx-keywords" role="group" aria-label="Keywords">
            <HashIcon size={14} aria-hidden="true" className="muted" />
            {keywordsHere.data!.slice(0, 16).map((k) => {
              const on = filters.keywords.includes(k.keyword);
              return (
                <button
                  key={k.keyword}
                  type="button"
                  className="libx-fchip"
                  aria-pressed={on}
                  title={k.count === 1 ? '1 file' : `${k.count} files`}
                  onClick={() => setFilters({ ...filters, keywords: on ? filters.keywords.filter((x) => x !== k.keyword) : [...filters.keywords, k.keyword] })}
                  data-no-translate
                >
                  #{k.keyword} <span className="muted lib-num">{k.count}</span>
                </button>
              );
            })}
          </div>
        )}
        <ActiveFilters filters={filters} setFilters={setFilters} departments={p.departments} searching={searching} />
      </div>

      {/* ---- the selection bar (computers) */}
      {selecting && !phone && (
        <div className="libx-selbar" role="toolbar" aria-label="Selected">
          <b className="lib-num">
            {selectedKeys.length} selected · {fileSize(selSize)}
          </b>
          <span className="libx-selbar-acts">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadItems(selected)}>
              <DownloadSimpleIcon size={15} aria-hidden="true" /> {selFiles.length > 1 || selected.length > 1 ? 'Download as zip' : 'Download'}
            </button>
            {selEdit && p.onShare && selFiles.length > 0 && selFiles.length === selected.length && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onShare!({ files: selFiles.map((f) => ({ id: f.id, name: f.title || f.name })) })}>
                <ShareNetworkIcon size={15} aria-hidden="true" /> Share
              </button>
            )}
            {selEdit && !isFlat && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicker({ mode: 'move', items: selected })}>
                <FolderOpenIcon size={15} aria-hidden="true" /> Move to…
              </button>
            )}
            {selEdit && !isFlat && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicker({ mode: 'copy', items: selected })}>
                <CopyIcon size={15} aria-hidden="true" /> Copy to…
              </button>
            )}
            {selEdit && selFiles.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTags({ kind: 'label', files: selFiles })}>
                <TagIcon size={15} aria-hidden="true" /> Labels
              </button>
            )}
            {selEdit && selFiles.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTags({ kind: 'keyword', files: selFiles })}>
                <HashIcon size={15} aria-hidden="true" /> Keywords
              </button>
            )}
            {ai.enabled && selFiles.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => ai.ask({ scope: { kind: 'files', files: selFiles.map(ref) } })}>
                <SparkleIcon size={15} aria-hidden="true" /> Ask AI
              </button>
            )}
            {maySortAi && selFiles.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => sortFiles(selFiles)}>
                <SparkleIcon size={15} aria-hidden="true" /> Sort with AI…
              </button>
            )}
            {selEdit && (
              <button type="button" className="btn btn-ghost btn-sm libx-danger" onClick={() => askDelete(selected)}>
                <TrashIcon size={15} aria-hidden="true" /> Delete
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openMenu({ x: r.left, y: r.bottom, anchor: r }, selected);
              }}
              aria-label="More actions"
            >
              <DotsThreeIcon size={17} weight="bold" />
            </button>
          </span>
          <button type="button" className="btn btn-ghost btn-sm libx-icon-btn" onClick={() => dispatch({ type: 'clear' })} aria-label="Clear the selection" title="Clear the selection (Esc)">
            <XIcon size={15} />
          </button>
        </div>
      )}

      {/* ---- the files */}
      <div
        ref={area}
        className="libx-area"
        data-explorer-area
        data-selecting-phone={(selecting && phone) || undefined}
        tabIndex={-1}
        onContextMenu={(e) => {
          if (coarse && phone) return;
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, null);
        }}
        onClick={(e) => {
          const t = e.target as HTMLElement;
          if (t === e.currentTarget || t.getAttribute('role') === 'listbox' || t.classList.contains('libx-pad')) dispatch({ type: 'clear' });
        }}
        onDragOver={(e) => {
          if (!canEdit || isFlat || e.defaultPrevented) return;
          if (isFileDrag(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setAreaOver(true);
          } else if (isOwnDrag(e) && !searching && canDropInto(folder, spaceId)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = copyKey(e) ? 'copy' : 'move';
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAreaOver(false);
        }}
        onDrop={(e) => {
          setAreaOver(false);
          if (e.defaultPrevented || isFlat || !canEdit) return;
          e.preventDefault();
          if (isOwnDrag(e)) {
            const d = dragged();
            endDrag();
            if (d && !searching && d.spaceId === spaceId) void ops.transfer(copyKey(e) ? 'copy' : 'cut', d.items, folder, { quiet: true });
            return;
          }
          dropInto(folder, e);
        }}
      >
        {p.upload}
        {searching && !isFlat && (
          <p className="libx-search-note">
            Folders and files named like “<span data-no-translate>{needle}</span>” in <span data-no-translate>{spaceName}</span>.
          </p>
        )}
        {body}
        {areaOver && (
          <div className="libx-drop-cover" aria-hidden="true">
            <p>
              <UploadSimpleIcon size={20} /> Drop to upload into <span data-no-translate>{ops.placeName(folder)}</span>
            </p>
          </div>
        )}
      </div>

      {/* ---- status bar (computers) */}
      <div className="libx-status" role="status" aria-live="polite">
        <span className="lib-num">
          {items.length === 1 ? '1 item' : `${items.length.toLocaleString('en-MY')} items`}
          {!selecting && totalSize ? ` · ${fileSize(totalSize)}` : ''}
        </span>
        {selecting && <span className="lib-num">· {selectedKeys.length} selected</span>}
        {clip && (
          <span className="libx-status-clip">
            · {clip.mode === 'cut' ? <ScissorsIcon size={13} aria-hidden="true" /> : <CopyIcon size={13} aria-hidden="true" />}
            {clip.mode === 'cut' ? `${clip.items.length} cut` : `${clip.items.length} copied`}
            {clip.spaceName && clip.spaceId !== spaceId ? (
              <span className="muted">
                {' '}
                from <span data-no-translate>{clip.spaceName}</span>
              </span>
            ) : null}
            <button type="button" className="libx-status-x" onClick={() => setClip(null)} aria-label="Empty the clipboard">
              <XIcon size={12} />
            </button>
          </span>
        )}
        <span className="libx-grow-x" />
        {!isFlat && space && (
          <a href={zip(folder || null)} download className="libx-status-link">
            <DownloadSimpleIcon size={14} aria-hidden="true" /> {folder ? 'Download folder' : 'Download all'}
          </a>
        )}
      </div>

      {/* ---- phones: what to do with the selection, at the bottom */}
      {selecting && phone && (
        <div className="libx-phonebar" role="toolbar" aria-label="Selected">
          <div className="libx-phonebar-head">
            <b className="lib-num">
              {selectedKeys.length} selected · {fileSize(selSize)}
            </b>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => dispatch({ type: 'clear' })}>
              <XIcon size={15} aria-hidden="true" /> Done
            </button>
          </div>
          <div className="libx-phonebar-acts">
            {barActs.map((a) => (
              <button key={a.id} type="button" onClick={a.run} data-danger={a.danger || undefined}>
                {a.icon}
                {a.label}
              </button>
            ))}
            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openMenu({ x: r.left, y: r.top, anchor: r }, selected);
              }}
            >
              <DotsThreeIcon size={20} weight="bold" />
              More
            </button>
          </div>
        </div>
      )}

      {menu && <ActionMenu at={menu.at} acts={menu.acts} label={menu.label} onClose={() => setMenu(null)} />}
      {aiSort && (
        <AiSortDialog
          what={aiSort}
          spaceName={spaceName}
          onClose={() => {
            setAiSort(null);
            dispatch({ type: 'clear' });
          }}
        />
      )}

      {/* ---- dialogs */}
      {picker && space && (
        <FolderPickDialog
          title={`${picker.mode === 'move' ? 'Move' : 'Copy'} ${itemsWord(picker.items.filter((i) => i.kind === 'file').length, picker.items.filter((i) => i.kind === 'folder').length)} to…`}
          root={root}
          rootName={spaceName}
          current={folder}
          confirmLabel={picker.mode === 'move' ? 'Move here' : 'Copy here'}
          blocked={(dest) => picker.items.some((i) => i.kind === 'folder' && (dest === i.path || dest.startsWith(`${i.path}/`)))}
          run={async (dest) => {
            const ok = await ops.transfer(picker.mode === 'move' ? 'cut' : 'copy', picker.items.map(toClipItem), cleanFolder(dest));
            if (ok) dispatch({ type: 'clear' });
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {tags && <TagsDialog kind={tags.kind} files={tags.files} branchId={space?.branchId ?? tags.files[0]?.branch_id ?? null} onClose={() => setTags(null)} onDone={(m) => toast(m)} />}
      {removing && (
        <ConfirmDialog
          title={`Delete ${itemsWord(removing.files.length, removing.folders.length)}?`}
          body={
            <>
              {removing.files.length + removing.folders.length === 1 && (
                <p data-no-translate>
                  <b>{removing.files[0]?.name ?? removing.folders[0]}</b>
                </p>
              )}
              {removing.files.length ? 'Agents can no longer read them, and packs that use them will show them as missing.' : 'The empty folders are removed.'}
            </>
          }
          confirmLabel="Delete"
          danger
          run={async () => {
            await ops.remove(removing.files, removing.folders);
            dispatch({ type: 'clear' });
          }}
          onClose={() => setRemoving(null)}
        />
      )}
      {deleting && (
        <DeleteItemsDialog
          files={deleting.files}
          empty={deleting.empty}
          full={deleting.full}
          onClose={() => setDeleting(null)}
          onOpen={p.onFolder}
          onDelete={canEdit ? (everything) => runDelete(deleting, everything) : undefined}
        />
      )}
      {suggest && (
        <ConfirmDialog
          title="Suggest a folder"
          body={
            suggest.folder === null ? (
              'Checking the sorting rules…'
            ) : suggest.error ? (
              suggest.error
            ) : suggest.folder ? (
              <>
                The sorting rules would put <b data-no-translate>{suggest.file.name}</b> in <b data-no-translate>{suggest.folder}</b>. Move it there?
              </>
            ) : (
              'The sorting rules have no better folder for this file. It can stay where it is.'
            )
          }
          confirmLabel={suggest.folder ? 'Move it there' : 'OK'}
          run={async () => {
            if (suggest.folder) await ops.transfer('cut', [{ kind: 'file', id: suggest.file.id, name: suggest.file.name, folder: suggest.file.folder ?? '' }], suggest.folder);
          }}
          onClose={() => setSuggest(null)}
        />
      )}
    </div>
  );
}
