/**
 * P153: uploads in the Library's Browse (the office's files-upload.tsx in Prima's look). Drop or choose files, whole
 * folders or a .zip; before sending, keywords for all of them, the department (or let the AI sort it) and "sort into
 * folders automatically" at the top of a company or unit; then a progress bar per file (the first file starts the
 * upload, the rest join it three at a time), and the upload's processing report: unpacking, reading, sorting, then
 * what was kept, added to the guidelines and skipped (P170: nothing is held back). Files go to the office's file store, as before.
 * P156: files over the person's upload limit are named before anything is sent; and "How should these be sorted?" (their
 * own words) skips the rules: once the upload is read, "Sort with AI: preview" shows the AI's plan to confirm (ai-sort.tsx).
 * P159 (owner, 2 Dec 2026: "upload first, fast upload, and then AI reads it after that, not during"): "Upload fast, AI reads
 * later" (the default) stores every file first and starts the reading once all are up; the report then says "Reading in
 * the background…". That choice and "Sort into folders automatically" are remembered on this device; with sorting off
 * every file stays where it was uploaded.
 * P171 (owner, 2 Dec 2026: "the upload UI should open as a modal/pop-out dialog with an advanced, nice UI"): the upload is
 * a dialog in four steps: choose (drop zone, files or a whole folder; more can be added, the same path only once),
 * review (each file with its type icon, size and a remove button, the totals, files too big left out, the folder they
 * go into with "Change", and every option above), uploading (the whole upload's bar, bytes and "x of y", a bar per
 * file, Stop) and a summary (uploaded, failed with why, try the failed ones again, the processing report). On a phone it
 * is a full-screen sheet. It cannot be closed by accident while uploading. Closed, the recent uploads' reports stay as a
 * strip at the top of the file list.
 */
import { useContext, useEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  CloudArrowUpIcon,
  DownloadSimpleIcon,
  FileIcon,
  FolderOpenIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react';
import { RefreshContext, useLoad, useToast } from '../../../ui';
import { OfficeError } from '../../../api/office';
import {
  ACCEPT,
  FILE_TYPE_LABEL,
  INTAKE_ACTIVE,
  archiveUrl,
  fileSize,
  fileType,
  filesFromDrop,
  filesFromInput,
  isJunk,
  kindLabel,
  library,
  notThere,
  type FileType,
  type FolderNode,
  type IntakeBatch,
  type PickedFile,
  type Space,
} from '../../../api/office-library';
import { activateDrawer } from '../../../drawer-focus';
import { useBackClose } from '../../../back-close';
import { ChipInput, FileGlyph, FolderPickDialog, ago, useStored } from './browse-common';
import { AiSortDialog, SORT_PLACEHOLDER } from './ai-sort';
import { useLibAi } from './ask-ai';

/** Files sent at once after the first (which starts the upload). */
const PARALLEL = 3;
/** P156: a zip may be this large (the office's intake/unpack.MAX_ZIP_BYTES), or the person's own limit when larger. */
const ZIP_MB = 200;
const MB = 1024 * 1024;
/** P171: rows drawn at once in the dialog's lists (a dropped folder can hold thousands of files). */
const SHOWN = 300;

/** P156: files larger than the person may upload (a zip is checked against the zip limit; its files on the office). */
export function tooBig(files: PickedFile[], limitMb: number | null | undefined): PickedFile[] {
  if (!limitMb) return [];
  return files.filter((p) => p.file.size > (/\.zip$/i.test(p.path) ? Math.max(ZIP_MB, limitMb) : limitMb) * MB);
}

type ItemState = 'waiting' | 'sending' | 'sent' | 'failed';
interface Item {
  key: string;
  path: string;
  size: number;
  zip: boolean;
  progress: number;
  state: ItemState;
  error?: string;
}

/** P171: how one upload ended (the dialog's summary). */
interface Outcome {
  total: number;
  sent: number;
  bytes: number;
  sentBytes: number;
  failed: { picked: PickedFile; error: string }[];
  batch: string | null;
  stopped: boolean;
  into: string;
}

type Step = 'choose' | 'review' | 'upload' | 'done';
const STEPS: { key: Step; label: string }[] = [
  { key: 'choose', label: 'Choose' },
  { key: 'review', label: 'Review' },
  { key: 'upload', label: 'Upload' },
  { key: 'done', label: 'Done' },
];

function Bar({ value, tone, label }: { value: number; tone?: 'crit'; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="lib-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label} data-tone={tone}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

const nameOf = (path: string) => path.split('/').pop() || path;
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export interface UploadBoxProps {
  space: Space;
  /** The company's or unit's name ("Drop PW Venture's documents here"). */
  spaceName: string;
  /** The folder being browsed: uploads go into it ("" for the top). */
  folder: string;
  /** A unit: every file goes to its department (no department pick). */
  unit: boolean;
  /** The company's departments, for "Department" (not in a unit). */
  departments: { id: string; name: string }[];
  /** Files dropped elsewhere on the screen (a folder row): staged here, into `into`. */
  incoming: { files: PickedFile[]; into: string; n: number } | null;
  onClose: () => void;
  /** P154: list only this upload's files (the explorer's "From one upload" filter). */
  onShowBatch?: (batchId: string) => void;
  /** P171: the upload dialog is open. Closed, only the recent uploads' reports show (a strip). Absent: open. */
  open?: boolean;
  /** P171: the company's (or unit's) folders, for choosing where the files go. */
  root?: FolderNode;
}

export function UploadBox({ space, spaceName, folder, unit, departments, incoming, onClose, onShowBatch, open = true, root }: UploadBoxProps) {
  const toast = useToast();
  const { bump } = useContext(RefreshContext);
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [dept, setDept] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  // P171: what is chosen so far (more can be added), and where it goes (the folder being browsed, a folder row it was
  // dropped on, or one picked with "Change").
  const [staged, setStaged] = useState<{ files: PickedFile[]; big: PickedFile[] } | null>(null);
  const [dest, setDest] = useState(folder);
  const [picking, setPicking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [askStop, setAskStop] = useState(false);
  const [keywords, setKeywords] = useState<string[]>([]);
  // P159: remembered on this device (a unit starts with sorting on, a company with it off).
  const [sortChoice, setSortChoice] = useStored<'on' | 'off'>('lib.upload.autoSort', unit ? 'on' : 'off', ['on', 'off']);
  const autoSort = sortChoice === 'on';
  const setAutoSort = (on: boolean) => setSortChoice(on ? 'on' : 'off');
  const [readMode, setReadMode] = useStored<'later' | 'now'>('lib.upload.read', 'later', ['later', 'now']);
  const readLater = readMode === 'later';
  const [batches, setBatches] = useState<string[]>([]);
  // P156: how to sort these, in the person's own words (the AI plans, they preview and confirm).
  const [sortWords, setSortWords] = useState('');
  const [sortFor, setSortFor] = useState<Record<string, { words: string; into: string }>>({});
  const [aiSort, setAiSort] = useState<{ batchId: string; words: string; into: string } | null>(null);
  // P156: the largest file this person may upload (an older office does not say: no check here).
  const me = useLoad(() => library.me().catch(() => null), []);
  const limitMb = me.data?.upload_limit_mb ?? null;
  const ai = useLibAi();

  const step: Step = running ? 'upload' : outcome ? 'done' : staged ? 'review' : 'choose';
  const update = (i: number, patch: Partial<Item>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  // P171: a fresh dialog uploads into the folder being browsed.
  useEffect(() => {
    if (open && !staged && !running && !outcome) setDest(folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, folder]);

  /** Add files to what is chosen (P171: the same path only once); `into` is where a drop on a folder row goes. */
  const stage = (picked: PickedFile[], into?: string) => {
    if (running) {
      toast('Wait for this upload to finish, then add more.');
      return;
    }
    const files = picked.filter((p) => !isJunk(p) && p.file.size > 0);
    if (!files.length) {
      toast('Nothing to upload: the folder is empty.');
      return;
    }
    const prev = outcome ? null : staged;
    const seen = new Set([...(prev?.files ?? []), ...(prev?.big ?? [])].map((p) => p.path));
    const add: PickedFile[] = [];
    let dup = 0;
    for (const p of files) {
      if (seen.has(p.path)) dup += 1;
      else {
        seen.add(p.path);
        add.push(p);
      }
    }
    const big = tooBig(add, limitMb);
    setOutcome(null);
    setItems([]);
    setStaged({ files: [...(prev?.files ?? []), ...add.filter((p) => !big.includes(p))], big: [...(prev?.big ?? []), ...big] });
    if (into !== undefined) setDest(into);
    else if (!prev) setDest(outcome ? outcome.into : folder);
    if (dup) toast(dup === 1 ? '1 file was already in the list.' : `${dup} files were already in the list.`);
  };

  // Files dropped on a folder row or the tree (Browse opens the dialog with them). Not the ones from before this mounted.
  const lastIncoming = useRef(incoming?.n ?? 0);
  useEffect(() => {
    if (incoming && incoming.n !== lastIncoming.current) {
      lastIncoming.current = incoming.n;
      stage(incoming.files, incoming.into);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const unstage = (path: string) =>
    setStaged((s) => {
      if (!s) return s;
      const files = s.files.filter((p) => p.path !== path);
      return files.length || s.big.length ? { ...s, files } : null;
    });

  const run = async (files: PickedFile[], into: string) => {
    if (running || !files.length) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRunning(true);
    setAskStop(false);
    setItems(files.map((p, i) => ({ key: `${i}:${p.path}`, path: p.path, size: p.file.size, zip: /\.zip$/i.test(p.path), progress: 0, state: 'waiting' })));
    let batch: string | null = null;
    let plain = false;
    let sent = 0;
    let sentBytes = 0;
    const failed: Outcome['failed'] = [];
    const one = async (i: number) => {
      const p = files[i]!;
      update(i, { state: 'sending' });
      const progress = (part: number) => update(i, { progress: part });
      try {
        if (!plain) {
          try {
            const b: IntakeBatch = await library.uploadIntake(
              p.file,
              {
                branchId: space.branchId,
                departmentId: space.departmentId ?? (dept || null),
                name: p.path,
                batch,
                folder: into || null,
                keywords,
                // P156: sorting words given: the AI sorts them after reading (with a preview), not the rules.
                autoSort: autoSort && !into && !sortWords.trim(),
                readLater,
              },
              progress,
              ctrl.signal,
            );
            batch ??= b.id;
          } catch (e) {
            if (!notThere(e)) throw e;
            plain = true; // an office without the upload desk: the files go one by one
            await library.uploadPlain(p.file, { branchId: space.branchId, name: p.path }, progress, ctrl.signal);
          }
        } else await library.uploadPlain(p.file, { branchId: space.branchId, name: p.path }, progress, ctrl.signal);
        sent += 1;
        sentBytes += p.file.size;
        update(i, { state: 'sent', progress: 1 });
      } catch (e) {
        const error = e instanceof OfficeError || e instanceof Error ? e.message : String(e);
        failed.push({ picked: p, error });
        update(i, { state: 'failed', error });
      }
    };
    let next = 0;
    // The first file starts the upload; the rest join it, a few at a time.
    while (next < files.length && !batch && !plain && !ctrl.signal.aborted) await one(next++);
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < files.length && !ctrl.signal.aborted) await one(next++);
      }),
    );
    // P159: every file is up: now the AI reads them, in the background (what was sent, even after a stop).
    if (batch && readLater && !plain) await library.readBatch(batch).catch(() => undefined);
    setRunning(false);
    setAskStop(false);
    abort.current = null;
    bump();
    if (ctrl.signal.aborted) toast(`Upload stopped. ${sent} sent.`);
    else if (sent === files.length && readLater && !plain)
      toast(files.length === 1 ? 'Uploaded. The AI reads it in the background.' : `${sent} files uploaded. The AI reads them in the background.`);
    else if (sent === files.length) toast(files.length === 1 ? 'Uploaded. Reading and sorting it now.' : `${sent} files uploaded. Reading and sorting them now.`);
    else toast(`${files.length - sent} of ${files.length} files could not be uploaded.`);
    if (batch) setBatches((bs) => [batch!, ...bs.filter((x) => x !== batch)].slice(0, 3));
    const words = sortWords.trim();
    if (batch && words) setSortFor((m) => ({ ...m, [batch!]: { words, into } }));
    setOutcome({
      total: files.length,
      sent,
      bytes: files.reduce((n, p) => n + p.file.size, 0),
      sentBytes,
      // A stop leaves the files never started out of "failed": they were not tried.
      failed: ctrl.signal.aborted ? failed.filter((f) => f.error && !/stopped/i.test(f.error)) : failed,
      batch,
      stopped: ctrl.signal.aborted,
      into,
    });
    setKeywords([]);
    setSortWords('');
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    if (running) return;
    try {
      stage(await filesFromDrop(e.dataTransfer));
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    }
  };

  /** P171: close, unless an upload is running (then ask whether to stop it). Closing drops what was chosen. */
  const requestClose = () => {
    if (running) {
      setAskStop(true);
      return;
    }
    if (picking || aiSort) return;
    setStaged(null);
    setOutcome(null);
    setItems([]);
    setAskStop(false);
    onClose();
  };
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;
  useEffect(() => (open && box.current ? activateDrawer(box.current, () => closeRef.current()) : undefined), [open]);
  useBackClose(open, () => closeRef.current());

  /** Tab stays inside the dialog. */
  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !box.current) return;
    const focusable = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
      (el) => !el.hidden && el.offsetParent !== null,
    );
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const showBatch = onShowBatch
    ? (id: string) => {
        onShowBatch(id);
        requestClose();
      }
    : undefined;
  const reports = (ids: string[]) =>
    ids.map((b) => (
      <BatchReport
        key={b}
        batchId={b}
        departments={departments}
        onShow={showBatch}
        onAiSort={sortFor[b] ? () => setAiSort({ batchId: b, ...sortFor[b]! }) : undefined}
        onDismiss={() => setBatches((bs) => bs.filter((x) => x !== b))}
      />
    ));

  const pickers = (
    <>
      <input
        ref={pickFiles}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          if (e.target.files) stage(filesFromInput(e.target.files));
          e.target.value = '';
        }}
      />
      <input
        ref={(el) => {
          pickFolder.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) stage(filesFromInput(e.target.files));
          e.target.value = '';
        }}
      />
    </>
  );

  // ---------- closed: the recent uploads' reports, at the top of the file list ----------
  if (!open) {
    return batches.length ? (
      <div className="libx-upload-wrap lib-upload-strip" aria-label="Recent uploads">
        {reports(batches)}
        {aiSort && (
          <AiSortDialog
            what={{ batchId: aiSort.batchId, folder: aiSort.into, branchId: space.branchId, departmentId: space.departmentId ?? null }}
            spaceName={spaceName}
            initial={aiSort.words}
            onClose={() => setAiSort(null)}
          />
        )}
      </div>
    ) : null;
  }

  // ---------- the dialog ----------
  const files = staged?.files ?? [];
  const big = staged?.big ?? [];
  const stagedBytes = files.reduce((n, p) => n + p.file.size, 0);
  const types = new Map<FileType, number>();
  for (const p of files) {
    const t = fileType({ name: p.path });
    types.set(t, (types.get(t) ?? 0) + 1);
  }
  const zips = types.get('archive') ?? 0;
  const done = items.filter((x) => x.state === 'sent').length;
  const failedNow = items.filter((x) => x.state === 'failed').length;
  const bytes = items.reduce((n, x) => n + x.size, 0);
  const sentBytes = items.reduce((n, x) => n + x.size * x.progress, 0);
  const destLabel = (into: string): ReactNode =>
    into ? (
      <span data-no-translate>{into}</span>
    ) : (
      <>
        <span data-no-translate>{spaceName}</span> <span className="muted">(top level)</span>
      </>
    );
  // While uploading, the rows at work and the ones that failed come first.
  const order: Record<ItemState, number> = { sending: 0, failed: 1, waiting: 2, sent: 3 };
  const rows = items.length > SHOWN ? [...items].sort((a, z) => order[a.state] - order[z.state]).slice(0, SHOWN) : items;
  const current = outcome?.batch ?? null;
  const at = STEPS.findIndex((s) => s.key === step);

  const dropZone = (compact: boolean) => (
    <div
      className="lib-drop lib-updlg-drop"
      data-over={over || undefined}
      data-compact={compact || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => void onDrop(e)}
    >
      {!compact && <CloudArrowUpIcon size={40} weight="duotone" className="lib-accent" aria-hidden="true" />}
      <p className="lib-drop-title">{compact ? 'Drop more files here' : 'Drag files or folders here'}</p>
      {!compact && <p className="muted small">Files, whole folders or a .zip: PDF, Word, Excel, PowerPoint, pictures and text. Folders are kept. Each file is read, sorted and checked for passwords and personal data.</p>}
      <div className="lib-row-actions">
        <button type="button" className={compact ? 'btn btn-sm' : 'btn btn-primary'} onClick={() => pickFiles.current?.click()}>
          {compact ? <PlusIcon size={15} aria-hidden="true" /> : <FileIcon size={16} aria-hidden="true" />} {compact ? 'Add files' : 'Choose files'}
        </button>
        <button type="button" className={compact ? 'btn btn-sm' : 'btn'} onClick={() => pickFolder.current?.click()}>
          <FolderOpenIcon size={16} aria-hidden="true" /> {compact ? 'Add a folder' : 'Choose a folder'}
        </button>
      </div>
    </div>
  );

  let body: ReactNode;
  let footer: ReactNode;
  if (step === 'choose') {
    body = (
      <>
        {dropZone(false)}
        <p className="lib-pill lib-updlg-dest-pill">
          <FolderOpenIcon size={13} aria-hidden="true" /> Into {destLabel(dest)}
        </p>
        {batches.length > 0 && (
          <section className="lib-updlg-section" aria-label="Recent uploads">
            <h3 className="lib-updlg-h">Recent uploads</h3>
            {reports(batches)}
          </section>
        )}
      </>
    );
    footer = (
      <button type="button" className="btn" onClick={requestClose}>
        Close
      </button>
    );
  } else if (step === 'review') {
    body = (
      <div className="lib-updlg-review">
        <section className="lib-updlg-files" aria-label="Chosen files">
          <div className="lib-updlg-files-head">
            <b>{files.length === 1 ? '1 file ready to upload' : `${files.length} files ready to upload`}</b>
            <span className="muted small lib-num">{fileSize(stagedBytes)}</span>
          </div>
          {types.size > 0 && (
            <p className="lib-wrap small">
              {[...types.entries()]
                .sort((a, z) => z[1] - a[1])
                .map(([t, n]) => (
                  <span key={t} className="lib-tag">
                    {FILE_TYPE_LABEL[t]} <span className="lib-num">{n}</span>
                  </span>
                ))}
            </p>
          )}
          {big.length > 0 && (
            <div className="notice" data-tone="warn">
              <b>
                {big.length === 1 ? '1 file is too big to upload' : `${big.length} files are too big to upload`}
                {limitMb ? ` (your limit is ${limitMb} MB per file)` : ''}
              </b>
              <ul className="lib-too-big" data-no-translate>
                {big.slice(0, 8).map((p) => (
                  <li key={p.path}>
                    {p.path} <span className="muted">{fileSize(p.file.size)}</span>
                  </li>
                ))}
                {big.length > 8 && <li className="muted">and {big.length - 8} more</li>}
              </ul>
              <span className="small">They are left out. Ask an owner or admin to raise your upload limit.</span>
            </div>
          )}
          {files.length > 0 ? (
            <ul className="lib-updlg-list">
              {files.slice(0, SHOWN).map((p) => (
                <li key={p.path}>
                  <FileGlyph f={{ name: p.path }} size={20} />
                  <span className="lib-updlg-name">
                    <span title={p.path} data-no-translate>
                      {nameOf(p.path)}
                    </span>
                    {dirOf(p.path) && (
                      <small className="muted" data-no-translate>
                        {dirOf(p.path)}
                      </small>
                    )}
                  </span>
                  <span className="muted small lib-num">{fileSize(p.file.size)}</span>
                  <button type="button" className="btn btn-ghost btn-sm libx-icon-btn" aria-label={`Remove ${nameOf(p.path)}`} title="Remove" onClick={() => unstage(p.path)}>
                    <XIcon size={14} />
                  </button>
                </li>
              ))}
              {files.length > SHOWN && <li className="muted small">and {files.length - SHOWN} more</li>}
            </ul>
          ) : (
            <p className="muted small">Nothing left to upload. Add files, or close.</p>
          )}
          {zips > 0 && <p className="muted small">Zip files are unpacked after they upload; the folders inside them are kept.</p>}
          {dropZone(true)}
        </section>

        <section className="lib-updlg-options" aria-label="Options">
          <div className="field">
            <span className="label">Upload into</span>
            <div className="lib-updlg-dest">
              <FolderOpenIcon size={18} weight="duotone" aria-hidden="true" />
              <span className="lib-updlg-dest-name">{destLabel(dest)}</span>
              {root && (
                <button type="button" className="btn btn-sm" onClick={() => setPicking(true)}>
                  Change
                </button>
              )}
            </div>
          </div>
          <div className="field">
            <span className="label">Keywords for these files</span>
            <ChipInput values={keywords} placeholder="e.g. payroll, nov 2026" max={60} onAdd={(v) => setKeywords((k) => [...k, v])} onRemove={(v) => setKeywords((k) => k.filter((x) => x !== v))} />
            <span className="muted small">Added to every file in this upload, so you can find and filter them later.</span>
          </div>
          {ai.enabled && (
            <label className="field">
              <span className="label">How should these be sorted? (optional)</span>
              <textarea className="input" rows={2} maxLength={1000} value={sortWords} placeholder={SORT_PLACEHOLDER} onChange={(e) => setSortWords(e.target.value)} />
              <span className="muted small">The AI reads the files after they upload and shows you where each one would go. Nothing moves until you confirm.</span>
            </label>
          )}
          {!unit && departments.length > 0 && (
            <label className="field">
              <span className="label">Department</span>
              <select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">Let the AI sort it</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset className="lib-choice">
            <legend className="label">When should the AI read them?</legend>
            <label className="lib-check">
              <input type="radio" name="lib-read" checked={readLater} onChange={() => setReadMode('later')} />
              <span>
                <b>Upload fast, AI reads later</b>
                <span className="muted small"> The upload finishes first. Then the AI reads, sorts and indexes the files in the background.</span>
              </span>
            </label>
            <label className="lib-check">
              <input type="radio" name="lib-read" checked={!readLater} onChange={() => setReadMode('now')} />
              <span>
                <b>Read with AI now</b>
                <span className="muted small"> Each file is read as it arrives. Slower for big uploads.</span>
              </span>
            </label>
          </fieldset>
          {sortWords.trim() ? (
            <p className="muted small">
              {dest ? 'The files go into the folder you chose; the AI sorts them inside it once you confirm.' : 'The files stay at the top until you confirm the AI’s sorting.'}
            </p>
          ) : !dest ? (
            <label className="lib-check">
              <input type="checkbox" checked={autoSort} onChange={(e) => setAutoSort(e.target.checked)} />
              <span>
                <b>Sort into folders automatically</b>
                <span className="muted small"> By what each file is and the date in its name or content, e.g. Payroll/2026/11. Folders you upload keep their own folders. Off: every file stays exactly where you upload it.</span>
              </span>
            </label>
          ) : (
            <p className="muted small">The files stay in the folder you chose.</p>
          )}
        </section>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-ghost lib-updlg-left" onClick={() => setStaged(null)}>
          <TrashIcon size={15} aria-hidden="true" /> Remove all
        </button>
        <button type="button" className="btn" onClick={requestClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!files.length} onClick={() => void run(files, dest)}>
          <CloudArrowUpIcon size={16} aria-hidden="true" /> {files.length === 1 ? 'Upload 1 file' : `Upload ${files.length} files`}
        </button>
      </>
    );
  } else if (step === 'upload') {
    body = (
      <>
        <div className="k-card lib-progress lib-updlg-total">
          <div className="lib-progress-head">
            <b>{`Uploading ${done} of ${items.length}`}</b>
            <span className="muted small lib-num">
              {fileSize(Math.round(sentBytes))} / {fileSize(bytes)}
            </span>
            <span className="lib-updlg-pct lib-num">{bytes ? Math.round((sentBytes / bytes) * 100) : 0}%</span>
          </div>
          <Bar value={bytes ? sentBytes / bytes : 0} label="Upload progress" />
          <p className="muted small">
            Into {destLabel(outcome?.into ?? dest)}
            {failedNow ? ` · ${failedNow} could not be uploaded` : ''}
          </p>
        </div>
        <ul className="lib-progress-list lib-updlg-progress">
          {rows.map((x) => (
            <li key={x.key} data-state={x.state}>
              <FileGlyph f={{ name: x.path }} size={18} />
              <span className="lib-progress-name">
                <span title={x.path} data-no-translate>
                  {x.path}
                </span>
                {(x.state === 'sending' || x.state === 'waiting') && <Bar value={x.progress} label={`Sending ${x.path}`} />}
                {x.error && <span className="small lib-warn-text">{x.error}</span>}
              </span>
              <span className="muted small lib-num">
                {x.state === 'sent' ? (
                  <CheckCircleIcon size={16} weight="fill" className="lib-ok" aria-label="Uploaded" />
                ) : x.state === 'failed' ? (
                  <WarningIcon size={16} weight="fill" className="lib-crit" aria-label="Failed" />
                ) : x.state === 'sending' ? (
                  `${Math.round(x.progress * 100)}%`
                ) : (
                  fileSize(x.size)
                )}
              </span>
            </li>
          ))}
          {items.length > SHOWN && <li className="muted small">and {items.length - SHOWN} more</li>}
        </ul>
      </>
    );
    footer = (
      <button type="button" className="btn btn-danger" onClick={() => abort.current?.abort()}>
        <XIcon size={14} aria-hidden="true" /> Stop the upload
      </button>
    );
  } else {
    const o = outcome!;
    const ok = !o.stopped && o.sent === o.total;
    body = (
      <>
        <div className="k-card lib-updlg-summary" data-tone={ok ? 'ok' : o.sent ? 'warn' : 'crit'}>
          {ok ? <CheckCircleIcon size={34} weight="fill" className="lib-ok" aria-hidden="true" /> : <WarningIcon size={34} weight="fill" className={o.sent ? 'lib-warn' : 'lib-crit'} aria-hidden="true" />}
          <div className="lib-updlg-summary-text">
            <b>
              {o.stopped
                ? `Upload stopped. ${o.sent} sent.`
                : ok
                  ? o.total === 1
                    ? 'The file is uploaded'
                    : `All ${o.total} files are uploaded`
                  : `${o.total - o.sent} of ${o.total} files could not be uploaded.`}
            </b>
            <span className="muted small">
              Into {destLabel(o.into)} · <span className="lib-num">{fileSize(o.sentBytes)}</span>
            </span>
          </div>
          <div className="lib-counts">
            <span>
              <b className="lib-num">{o.sent}</b> uploaded
            </span>
            <span data-tone={o.failed.length ? 'warn' : undefined}>
              <b className="lib-num">{o.failed.length}</b> failed
            </span>
            {o.stopped && (
              <span>
                <b className="lib-num">{o.total - o.sent - o.failed.length}</b> not sent
              </span>
            )}
          </div>
        </div>
        {o.failed.length > 0 && (
          <section className="lib-updlg-section" aria-label="Could not be uploaded">
            <h3 className="lib-updlg-h">Could not be uploaded</h3>
            <ul className="lib-updlg-list">
              {o.failed.slice(0, SHOWN).map((f) => (
                <li key={f.picked.path}>
                  <FileGlyph f={{ name: f.picked.path }} size={20} />
                  <span className="lib-updlg-name">
                    <span title={f.picked.path} data-no-translate>
                      {f.picked.path}
                    </span>
                    <small className="lib-warn-text">{f.error}</small>
                  </span>
                  <span className="muted small lib-num">{fileSize(f.picked.file.size)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {current && (
          <section className="lib-updlg-section" aria-label="What the office does with them">
            <h3 className="lib-updlg-h">What happens next</h3>
            {reports([current])}
          </section>
        )}
      </>
    );
    footer = (
      <>
        {o.failed.length > 0 && (
          <button
            type="button"
            className="btn lib-updlg-left"
            onClick={() => {
              const again = o.failed.map((f) => f.picked);
              setOutcome(null);
              setItems([]);
              setStaged({ files: again, big: [] });
              setDest(o.into);
            }}
          >
            <ArrowClockwiseIcon size={15} aria-hidden="true" /> Try the failed ones again
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => {
            setOutcome(null);
            setItems([]);
            setDest(o.into);
          }}
        >
          <PlusIcon size={15} aria-hidden="true" /> Upload more
        </button>
        {current && showBatch && (
          <button type="button" className="btn" onClick={() => showBatch(current)}>
            Show these files
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={requestClose}>
          Close
        </button>
      </>
    );
  }

  const dialog = (
    <div className="lib-updlg-layer" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}>
      <div className="scrim lib-updlg-scrim" onClick={requestClose} />
      <div
        ref={box}
        className="lib-updlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lib-updlg-title"
        tabIndex={-1}
        onKeyDown={trapTab}
        onDragOver={(e) => {
          if (running) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => void onDrop(e)}
      >
        {pickers}
        <header className="lib-updlg-head">
          <span className="lib-updlg-icon" aria-hidden="true">
            <CloudArrowUpIcon size={22} weight="duotone" />
          </span>
          <div className="lib-updlg-title">
            <h2 id="lib-updlg-title">Upload files</h2>
            <span className="muted small">
              <span data-no-translate>{spaceName}</span>
              {dest ? (
                <>
                  {' '}
                  / <span data-no-translate>{dest}</span>
                </>
              ) : null}
            </span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm libx-icon-btn" aria-label="Close the upload" title={running ? 'Stop the upload first' : 'Close'} onClick={requestClose}>
            <XIcon size={18} />
          </button>
        </header>
        <ol className="lib-updlg-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.key} data-state={i < at ? 'done' : i === at ? 'now' : 'todo'} aria-current={i === at ? 'step' : undefined}>
              <span className="lib-num">{i < at ? <CheckCircleIcon size={14} weight="fill" aria-hidden="true" /> : i + 1}</span> {s.label}
            </li>
          ))}
        </ol>
        <div className="lib-updlg-body">{body}</div>
        {askStop && running && (
          <div className="notice lib-updlg-ask" data-tone="warn" role="alert">
            <span className="small">The upload is still running. Stop it, or keep it running until it is done.</span>
            <span className="lib-row-actions">
              <button type="button" className="btn btn-sm" onClick={() => setAskStop(false)}>
                Keep uploading
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => abort.current?.abort()}>
                Stop the upload
              </button>
            </span>
          </div>
        )}
        <footer className="lib-updlg-foot">{footer}</footer>
      </div>
      {picking && root && (
        <FolderPickDialog
          title="Upload into…"
          root={root}
          rootName={spaceName}
          current={dest}
          confirmLabel="Upload here"
          run={async (d) => setDest(d)}
          onClose={() => setPicking(false)}
        />
      )}
      {aiSort && (
        <AiSortDialog
          what={{ batchId: aiSort.batchId, folder: aiSort.into, branchId: space.branchId, departmentId: space.departmentId ?? null }}
          spaceName={spaceName}
          initial={aiSort.words}
          onClose={() => setAiSort(null)}
        />
      )}
    </div>
  );
  return createPortal(dialog, document.body);
}

const STAGES = [
  { key: 'unpacking', label: 'Unpacking' },
  { key: 'reading', label: 'Reading' },
  { key: 'sorting', label: 'Sorting' },
  { key: 'ready', label: 'Ready' },
] as const;

/** One upload: live progress while the office works through it (every 2 seconds), then a short report. */
export function BatchReport({
  batchId,
  departments,
  onDismiss,
  onShow,
  onAiSort,
}: {
  batchId: string;
  departments: { id: string; name: string }[];
  onDismiss: () => void;
  onShow?: (batchId: string) => void;
  /** P156: the upload came with sorting words: preview the AI's sorting once it is read. */
  onAiSort?: () => void;
}) {
  const [b, setB] = useState<IntakeBatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { bump } = useContext(RefreshContext);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      try {
        const got = await library.batch(batchId);
        if (!live) return;
        setB(got);
        setError(null);
        if (INTAKE_ACTIVE.includes(got.status)) timer = setTimeout(() => void look(), 2000);
        else bump(); // the files are read and sorted: refresh the folder
      } catch (e) {
        if (!live) return;
        if (notThere(e)) setError('');
        else setError(e instanceof Error ? e.message : String(e));
      }
    };
    void look();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId]);
  if (error === '') return null;
  if (error) return <div className="notice" data-tone="crit">{error}</div>;
  if (!b) return <div className="k-card lib-skeleton-line" aria-busy="true" />;
  const active = INTAKE_ACTIVE.includes(b.status);
  const r = b.report ?? {};
  // P159: uploaded with "AI reads later": waiting for the last file, then read in the background.
  const later = r.read_later ?? null;
  const background = !!later && active && b.status !== 'failed';
  const skipped = r.skipped ?? [];
  const at = b.status === 'failed' ? -1 : STAGES.findIndex((s) => s.key === b.status);
  const kinds = Object.entries(r.by_kind ?? {}).filter(([, n]) => n > 0).sort((a, z) => z[1] - a[1]);
  const depts = Object.entries(r.by_department ?? {}).filter(([, n]) => n > 0).sort((a, z) => z[1] - a[1]);
  const deptName = (id: string) => (id ? (departments.find((d) => d.id === id)?.name ?? 'Other department') : 'No department');
  return (
    <div className="k-card lib-batch" data-tone={b.status === 'failed' ? 'crit' : undefined}>
      <div className="lib-progress-head">
        <span className="lib-batch-title">
          <b data-no-translate>{b.name || 'Upload'}</b>
          <span className="muted small">Uploaded {ago(b.created_at)}</span>
        </span>
        {b.status === 'ready' && onAiSort && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onAiSort}>
            <SparkleIcon size={14} aria-hidden="true" /> Sort with AI: preview
          </button>
        )}
        {b.status === 'ready' && onShow && (
          <button type="button" className="btn btn-sm" onClick={() => onShow(b.id)}>
            Show these files
          </button>
        )}
        {b.status === 'ready' && (
          <a className="btn btn-sm" href={archiveUrl({ batchId: b.id })} download>
            <DownloadSimpleIcon size={14} aria-hidden="true" /> <span className="lib-hide-phone">Download this upload</span>
          </a>
        )}
        {!active && (
          <button type="button" className="btn btn-ghost btn-sm" aria-label="Hide" onClick={onDismiss}>
            <XIcon size={14} />
          </button>
        )}
      </div>
      <ol className="lib-stages" aria-label="Progress">
        {STAGES.map((s, i) => (
          <li key={s.key} data-state={b.status === 'ready' || i < at ? 'done' : i === at ? 'now' : 'todo'}>
            {s.label}
          </li>
        ))}
        <li className="muted small lib-num">
          {b.status === 'unpacking' && !b.total ? 'Opening the upload…' : `${b.done} of ${b.total} files read`}
        </li>
      </ol>
      {background && (
        <p className="small lib-inline lib-background" role="status">
          <SparkleIcon size={14} aria-hidden="true" />
          {later?.waiting
            ? 'Waiting for every file to arrive. The AI starts reading once the upload is done.'
            : 'Reading in the background… You can keep working. Files show a Reading badge until they are read.'}
        </p>
      )}
      {b.status !== 'ready' && <Bar value={b.total ? b.done / b.total : 0} tone={b.status === 'failed' ? 'crit' : undefined} label="Reading progress" />}
      {b.status === 'failed' && <p className="small lib-warn-text">{b.error || 'This upload could not be finished.'}</p>}
      {b.status === 'ready' && (
        <>
          <div className="lib-counts">
            <span>
              <b className="lib-num">{b.total - skipped.length}</b> files kept
            </span>
            <span>
              <b className="lib-num">{r.library ?? 0}</b> added to the guidelines
            </span>
            <span data-tone={skipped.length ? 'warn' : undefined}>
              <b className="lib-num">{skipped.length}</b> skipped
            </span>
          </div>
          {kinds.length > 0 && (
            <p className="small lib-wrap">
              <span className="muted">Found: </span>
              {kinds.map(([k, n]) => (
                <span key={k} className="lib-tag">
                  {kindLabel(k)} <span className="lib-num">{n}</span>
                </span>
              ))}
            </p>
          )}
          {depts.length > 0 && (
            <p className="small lib-wrap">
              <span className="muted">By department: </span>
              {depts.map(([d, n]) => (
                <span key={d || 'none'} className="lib-tag" data-no-translate>
                  {deptName(d)} <span className="lib-num">{n}</span>
                </span>
              ))}
            </p>
          )}
          {skipped.length > 0 && (
            <details className="small">
              <summary>{skipped.length === 1 ? '1 entry skipped' : `${skipped.length} entries skipped`}</summary>
              <ul>
                {skipped.map((s, i) => (
                  <li key={`${s.path}:${i}`}>
                    <span data-no-translate>{s.path}</span> <span className="muted">· {s.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
