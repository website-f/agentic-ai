/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima ... like inside prima directly"), P154 (1 Dec 2026:
 * "full screen library with full capabilities like file explorer but with AI enhanced"): the Library's Files tab, a
 * real file explorer over the office's file store (the office's pages/explorer). The files stay in the office's file
 * store; every call goes to the office's API, which checks every permission again.
 *
 * Down the side on a computer (it folds away): the person's Library units (HR, Audit, Finance), the company's folder
 * tree (drop files and folders on it) and the quick views (guidelines, waiting for review, task files, recent, made by
 * AI, from websites, uploaded). On a phone the side is a sheet. The rest is the file area (explorer-area.tsx): path,
 * search by name, upload, new folder, paste, Ask AI, filter, sort, grid / list / details, selection, menus, keys and
 * drag and drop. A file opens in the file panel (file-panel.tsx), or beside the list when the preview pane is on.
 */
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import {
  BooksIcon,
  ClockIcon,
  CloudArrowUpIcon,
  GlobeIcon,
  ListChecksIcon,
  RobotIcon,
  SealCheckIcon,
  ShareNetworkIcon,
  SidebarSimpleIcon,
  TrayArrowDownIcon,
  TreeStructureIcon,
  UserIcon,
  XIcon,
} from '@phosphor-icons/react';
import { SearchSelect } from '../../../SearchSelect';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import { Empty } from '../../../kit';
import { useApp } from '../../../App';
import { useBackClose } from '../../../back-close';
import type { OfficeCompany } from '../../../api/office';
import {
  baseName,
  buildTree,
  cleanFolder,
  filesFromDrop,
  library,
  type LibFile,
  type OfficeUnit,
  type OfficeUnitKey,
  type PickedFile,
  type Space,
} from '../../../api/office-library';
import { useCompanies, useLibPowers, useStored } from './browse-common';
import { FilePanel } from './file-panel';
import { UploadBox } from './browse-upload';
import { ExplorerArea, type FlatSource } from './explorer-area';
import { useExplorerOps } from './explorer-ops';
import { SideBody, type QuickView, type TreeDrop } from './explorer-side';
import { Landing, ReviewView, TasksView } from './explorer-views';
import { ShareDialog, SharesView } from './sharing';
import { sharing, type ShareWhat } from '../../../api/office-library-share';
import { InTopBar } from './explorer-frame';
import { canDropInto, copyKey, dragged, endDrag, isFileDrag, isOwnDrag, startDrag, useMedia, usePrefs, type Clipboard } from './explorer-logic';
import { useDebounced } from './explorer-paged';
import { useLibAi } from './ask-ai';
import type { MenuAt } from './explorer-menu';
import '../../../styles/office-library.css';
import '../../../styles/office-explorer.css';

export { FilePanel } from './file-panel';

// ---------- the quick views (the office's STORE_VIEWS) ----------

/** Documents, SOPs and templates have their own Library tabs; the rest of the office's views are here. */
export type LibView = 'folders' | 'mine' | 'shared' | 'sharedby' | 'library' | 'review' | 'tasks' | 'recent' | 'agents' | 'downloads' | 'uploaded';

const VIEWS: (QuickView & { key: LibView; hint: string })[] = [
  { key: 'library', label: 'Guidelines', hint: 'Guidelines and manuals agents search and cite.', icon: BooksIcon },
  { key: 'review', label: 'Waiting for review', hint: 'Documents AI made that wait for a person to approve or send back.', icon: SealCheckIcon },
  { key: 'tasks', label: 'Task files', hint: 'Each piece of work with everything it made, downloaded or was given.', icon: ListChecksIcon },
  { key: 'recent', label: 'Recent', hint: 'The newest files of every kind, whoever added them.', icon: ClockIcon },
  { key: 'agents', label: 'Made by AI', hint: 'Documents, reports and files your agents produced.', icon: RobotIcon },
  { key: 'downloads', label: 'From websites', hint: 'Files agents downloaded from websites and portals, such as tender documents.', icon: GlobeIcon },
  { key: 'uploaded', label: 'Uploaded', hint: 'Files people uploaded or attached to work.', icon: CloudArrowUpIcon },
];
/** P212: the person's own files, and the shared ones with who they came from or went to. */
const MINE: (QuickView & { key: LibView; hint: string })[] = [
  { key: 'mine', label: 'My files', hint: 'The files you added yourself.', icon: UserIcon },
  { key: 'shared', label: 'Shared with me', hint: 'Files and folders shared with you, your unit or your company, and who sent them.', icon: TrayArrowDownIcon },
  { key: 'sharedby', label: 'Shared by me', hint: 'What you shared, and with whom.', icon: ShareNetworkIcon },
];
const FLAT: Partial<Record<LibView, Parameters<typeof library.files>[0]>> = {
  mine: { mine: true },
  library: { library: true },
  recent: {},
  agents: { origin: 'agent' },
  downloads: { source: 'download' },
  uploaded: { source: 'upload' },
};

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
  const { go } = useApp();
  const toast = useToast();
  const ai = useLibAi();
  const powers = useLibPowers();
  const companies = useCompanies();
  const units = useLoad(() => library.units(), []);
  // P212: the part of the Library their Prima staff post gives them (null: an office that does not say).
  const mayOpen = useLoad(() => sharing.area().catch(() => null), []);
  const [share, setShare] = useState<ShareWhat | null>(null);
  const [shareN, setShareN] = useState(0);
  const prefs = usePrefs();
  const phone = useMedia('(max-width: 860px)');
  const wide = useMedia('(min-width: 1280px)');

  const [view, setView] = useState<LibView>('folders');
  const [unitKey, setUnitKey] = useState<OfficeUnitKey | null>(unitProp ?? null);
  const [folder, setFolder] = useState(cleanFolder(props.folder ?? ''));
  const [open, setOpen] = useState<string | null>(fileId ?? null);
  const [openList, setOpenList] = useState<string[]>([]);
  const [companyId, setCompanyId] = useStored<string>('prima.library.company', '');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [incoming, setIncoming] = useState<{ files: PickedFile[]; into: string; n: number } | null>(null);
  const [clip, setClip] = useState<Clipboard | null>(null);
  const [treeSheet, setTreeSheet] = useState(false);
  const [treeMenu, setTreeMenu] = useState<{ path: string; at: MenuAt; n: number } | null>(null);
  const [showBatch, setShowBatch] = useState<{ id: string; n: number } | null>(null);
  const [q, setQ] = useState('');
  const needle = useDebounced(q.trim(), 300);
  useBackClose(treeSheet, () => setTreeSheet(false));

  // A new link from the frame (another file, folder or unit) moves the screen there.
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
      setFolder('');
    }
  }, [unitProp]);
  const placeRef = useMemoRef(onPlace);
  useEffect(() => {
    placeRef.current?.({ unit: unitKey ?? undefined, folder: folder || undefined, fileId: open ?? undefined });
  }, [unitKey, folder, open, placeRef]);

  const opens = mayOpen.data;
  const list = useMemo(() => (companies.data ?? []).filter((c) => !opens || opens.everything || opens.companies.includes(c.id)), [companies.data, opens]);
  const unit: OfficeUnit | null = (unitKey && units.data?.find((u) => u.key === unitKey)) || null;
  const company: OfficeCompany | null = list.find((c) => c.id === companyId) ?? (list.length === 1 ? list[0]! : null);
  const space: Space | null = unit ? { branchId: unit.branch_id, departmentId: unit.department_id } : company ? { branchId: company.id } : null;
  const spaceName = unit ? unit.label : (company?.name ?? '');
  const spaceId = space ? (space.departmentId ? `${space.branchId}:${space.departmentId}` : space.branchId) : '';
  const departments = unit ? [] : (company?.departments ?? []);
  const canEdit = powers.canEdit && (!unit || unit.can_upload);

  const tree = useLoad(() => (space ? library.tree(space) : Promise.resolve(null)), [spaceId]);
  const root = useMemo(() => buildTree(tree.data?.folders ?? []), [tree.data]);
  const ops = useExplorerOps(space, root, spaceName);

  // A company (or unit) with nothing in it yet starts with the upload open.
  const [seenEmpty, setSeenEmpty] = useState('');
  if (tree.data && !tree.data.total_files && !tree.data.folders.length && canEdit && unit?.reads !== 'own' && seenEmpty !== spaceId && view === 'folders') {
    setSeenEmpty(spaceId);
    setUploadOpen(true);
  }

  const goFolder = (path: string) => {
    setView('folders');
    setFolder(cleanFolder(path));
    setTreeSheet(false);
  };
  const goUnit = (key: OfficeUnitKey | null) => {
    setView('folders');
    setUnitKey(key);
    setFolder('');
    setTreeSheet(false);
  };
  const goCompany = (id: string) => {
    setCompanyId(id);
    setUnitKey(null);
    setFolder('');
    setTreeSheet(false);
  };
  const goView = (v: string) => {
    setView(v as LibView);
    setQ('');
    setTreeSheet(false);
    if (v !== 'folders') setUploadOpen(false);
  };
  const openFile = (id: string, ids: string[]) => {
    setOpen(id);
    setOpenList(ids);
  };
  const reveal = (f: LibFile) => {
    // P212: a central department's file opens in its department; a file of a place they do not open stays in the panel.
    const u = units.data?.find((x) => x.department_id === f.department_id);
    setOpen(f.id);
    if (!u && !list.some((c) => c.id === f.branch_id)) return toast('This file is in a place you do not open. You have it here because it is yours or was shared with you.');
    if (!u && f.branch_id) setCompanyId(f.branch_id);
    setUnitKey(u ? u.key : null);
    setView('folders');
    setFolder(cleanFolder(f.folder ?? ''));
  };
  const uploadInto = (picked: PickedFile[], into: string) => {
    if (!picked.length) return;
    setUploadOpen(true);
    setIncoming((x) => ({ files: picked, into, n: (x?.n ?? 0) + 1 }));
  };

  const treeDrop: TreeDrop | undefined =
    space && canEdit && view === 'folders'
      ? {
          accepts: (path, e) => (isOwnDrag(e) ? canDropInto(path, spaceId) : isFileDrag(e)),
          onDrop: (path, e: DragEvent) => {
            if (isOwnDrag(e)) {
              const d = dragged();
              endDrag();
              if (d && d.spaceId === spaceId) void ops.transfer(copyKey(e) ? 'copy' : 'cut', d.items, path);
            } else if (e.dataTransfer.files.length) {
              void filesFromDrop(e.dataTransfer).then(
                (picked) => uploadInto(picked, path),
                (err: unknown) => toast(err instanceof Error ? err.message : String(err)),
              );
            }
          },
          onDragStart: (path, e) => startDrag(e, [{ kind: 'folder', path }], spaceId, baseName(path)),
          onDragEnd: endDrag,
        }
      : undefined;

  const unitList = units.data ?? [];
  const mine = MINE.map((v) => (v.key === 'shared' ? { ...v, count: opens?.shared_with_me } : v));
  const ALL = [...mine, ...VIEWS];
  const companyPicker =
    list.length > 1 ? (
      <SearchSelect
        className="select libx-company"
        aria-label="Company"
        value={view === 'folders' && unit ? '' : (company?.id ?? '')}
        searchable={list.length > 6}
        placeholder="Choose a company"
        options={[
          ...(view === 'folders' ? (company && !unit ? [] : [{ value: '', label: unit ? unit.label : 'Choose a company', hidden: true }]) : [{ value: '', label: 'All companies' }]),
          ...list.map((c) => ({ value: c.id, label: c.name })),
        ]}
        onChange={(v) => goCompany(v)}
      />
    ) : null;

  const sideBody = (
    <SideBody
      mine={mine}
      units={unitList}
      unitKey={unitKey}
      view={view}
      views={VIEWS}
      folder={folder}
      root={root}
      spaceName={space ? spaceName : null}
      isUnit={!!unit}
      hasCompanies={list.length > 0}
      total={tree.data?.total_files}
      companyName={company?.name ?? null}
      onUnit={goUnit}
      onFolder={goFolder}
      onView={goView}
      drop={treeDrop}
      onContext={space && view === 'folders' ? (path, at) => setTreeMenu((t) => ({ path, at, n: (t?.n ?? 0) + 1 })) : undefined}
    />
  );

  const sideToggle = !phone ? (
    <button
      type="button"
      className="btn btn-ghost btn-sm libx-icon-btn libx-side-toggle"
      aria-pressed={prefs.side}
      aria-label={prefs.side ? 'Hide the folders' : 'Show the folders'}
      title={prefs.side ? 'Hide the folders' : 'Show the folders'}
      onClick={() => prefs.set({ side: !prefs.side })}
    >
      <SidebarSimpleIcon size={18} />
    </button>
  ) : null;

  const flatView = view !== 'folders' && FLAT[view] ? view : null;
  const flatSource: FlatSource | null = flatView
    ? { view: flatView, title: ALL.find((v) => v.key === flatView)!.label, hint: ALL.find((v) => v.key === flatView)!.hint, params: FLAT[flatView]! }
    : null;
  const docked = prefs.pane && wide && !!open;
  // Turning the preview pane off closes the file it showed (it does not jump to the full panel).
  const [paneWas, setPaneWas] = useState(prefs.pane);
  if (paneWas !== prefs.pane) {
    setPaneWas(prefs.pane);
    if (!prefs.pane && wide) setOpen(null);
  }

  // P171 (owner, 2 Dec 2026: "the upload UI should open as a modal/pop-out dialog"): the upload is a dialog that
  // `uploadOpen` opens; it stays mounted so a running upload and the recent uploads' reports (a strip at the top of
  // the file list while the dialog is closed) are kept.
  const upload =
    canEdit && space && view === 'folders' ? (
      <UploadBox
        key={spaceId}
        open={uploadOpen}
        root={root}
        space={space}
        spaceName={spaceName}
        folder={folder}
        unit={!!unit}
        departments={departments}
        incoming={incoming}
        onClose={() => setUploadOpen(false)}
        onShowBatch={(id) => {
          setFolder('');
          setShowBatch((x) => ({ id, n: (x?.n ?? 0) + 1 }));
        }}
      />
    ) : null;

  // ---------- the main area ----------
  let main: ReactNode;
  const scrollPane = (children: ReactNode, title?: string, hint?: string) => (
    <div className="libx-pane-scroll">
      <div className="libx-pane-head">
        {sideToggle}
        <button type="button" className="btn btn-sm libx-phone-only libx-tb-btn" onClick={() => setTreeSheet(true)}>
          <TreeStructureIcon size={15} aria-hidden="true" /> Folders
        </button>
        {title && (
          <div className="libx-flat-title">
            <b>{title}</b>
            {hint && <span className="muted small">{hint}</span>}
          </div>
        )}
      </div>
      <div className="libx-pane-body">{children}</div>
    </div>
  );
  if (companies.error) main = scrollPane(<ErrorNotice error={companies.error} />);
  else if (!companies.data || (mayOpen.loading && !opens) || (unitKey && units.loading && !units.data)) main = scrollPane(<div className="lib-skeleton-line" aria-busy="true" />);
  else if (view === 'folders' && unitKey && !unit) {
    main = scrollPane(
      <Empty title="This unit is not open to you" action={<button type="button" className="btn" onClick={() => goUnit(null)}>Back to the Library</button>}>
        Only the people of this unit, their managers and the office's leaders open it.
      </Empty>,
    );
  } else if (view === 'folders' && !space) {
    main = scrollPane(<Landing companies={list} units={unitList} mine={mine} ownOnly={!!opens && !opens.runs} onCompany={goCompany} onUnit={goUnit} onView={goView} />);
  } else if (view === 'shared' || view === 'sharedby') {
    const v = MINE.find((x) => x.key === view)!;
    main = scrollPane(<SharesView key={`${view}:${shareN}`} box={view === 'shared' ? 'with_me' : 'by_me'} onOpen={openFile} onShare={setShare} />, v.label, v.hint);
  } else if (view === 'folders' || flatSource) {
    main = (
      <>
        {tree.error && view === 'folders' && (
          <div className="libx-pad">
            <ErrorNotice error={tree.error} />
          </div>
        )}
        <ExplorerArea
          key={flatSource ? `v:${flatSource.view}` : `s:${spaceId}`}
          flat={flatSource}
          space={flatSource ? null : space}
          spaceId={flatSource ? (company?.id ?? '') : spaceId}
          spaceName={spaceName}
          isUnit={!!unit}
          folder={flatSource ? '' : folder}
          root={root}
          departments={departments}
          companyId={company?.id ?? null}
          canEdit={powers.canEdit && (flatSource ? true : canEdit)}
          canManage={powers.canManage}
          ops={ops}
          clip={clip}
          setClip={setClip}
          prefs={prefs}
          openId={open}
          onOpenFile={openFile}
          onFolder={goFolder}
          onReveal={reveal}
          onShare={setShare}
          uploadOpen={uploadOpen}
          setUploadOpen={setUploadOpen}
          uploadInto={uploadInto}
          upload={upload}
          onOpenTree={() => setTreeSheet(true)}
          onHere={ai.setHere}
          treeMenu={treeMenu}
          showBatch={showBatch}
          sideToggle={sideToggle}
        />
      </>
    );
  } else if (view === 'tasks') {
    main = scrollPane(
      <>
        <div className="libx-find libx-find-wide">
          <input type="search" value={q} placeholder="Search task files" aria-label="Search task files" onChange={(e) => setQ(e.target.value)} />
        </div>
        <TasksView companyId={company?.id ?? null} needle={needle} onOpen={(id) => openFile(id, [])} />
      </>,
      'Task files',
      VIEWS.find((v) => v.key === 'tasks')!.hint,
    );
  } else {
    main = scrollPane(<ReviewView companyId={company?.id ?? null} onDocument={(id) => go({ view: 'library', tab: `d:${id}` })} />, 'Waiting for review', VIEWS.find((v) => v.key === 'review')!.hint);
  }

  // Not in the explorer area: nothing for Ask AI's "selected" or "this folder".
  useEffect(() => {
    if (view === 'tasks' || view === 'review' || view === 'shared' || view === 'sharedby' || (view === 'folders' && !space)) ai.setHere(null);
  }, [view, space, ai]);

  return (
    <div className="libx-browse" data-side={prefs.side && !phone ? 'open' : 'closed'} data-pane={docked || undefined}>
      <InTopBar>{companyPicker}</InTopBar>
      {prefs.side && !phone && <aside className="libx-side">{sideBody}</aside>}
      <main className="libx-main">{main}</main>
      {docked && open && (
        <FilePanel docked id={open} ids={openList} onStep={setOpen} onClose={() => setOpen(null)} onReveal={view !== 'folders' ? (f) => reveal(f) : undefined} />
      )}

      {treeSheet && phone && (
        <div className="libx-sheet-wrap">
          <div className="scrim" onClick={() => setTreeSheet(false)} />
          <div className="libx-tree-sheet" role="dialog" aria-modal="true" aria-label="Folders">
            <div className="libx-sheet-head">
              <b>Folders</b>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTreeSheet(false)} aria-label="Close">
                <XIcon size={17} />
              </button>
            </div>
            {list.length > 1 && <div className="libx-sheet-company">{companyPicker}</div>}
            {sideBody}
          </div>
        </div>
      )}

      {share && <ShareDialog what={share} onClose={() => setShare(null)} onDone={() => setShareN((n) => n + 1)} />}
      {open && !docked && <FilePanel id={open} ids={openList} onStep={setOpen} onClose={() => setOpen(null)} onReveal={view !== 'folders' ? (f) => reveal(f) : undefined} />}
    </div>
  );
}

/** A ref that always holds the latest value. */
function useMemoRef<T>(v: T): { current: T } {
  const [r] = useState(() => ({ current: v }));
  r.current = v;
  return r;
}
