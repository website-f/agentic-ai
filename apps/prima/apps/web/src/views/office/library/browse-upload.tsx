/**
 * P153: uploads in the Library's Browse (the office's files-upload.tsx in Prima's look). Drop or choose files, whole
 * folders or a .zip; before sending, keywords for all of them, the department (or let the AI sort it) and "sort into
 * folders automatically" at the top of a company or unit; then a progress bar per file (the first file starts the
 * upload, the rest join it three at a time), and the upload's processing report: unpacking, reading, sorting, then
 * what was kept, added to the guidelines, held back and skipped. Files go to the office's file store, as before.
 * P156: files over the person's upload limit are named before anything is sent; and "How should these be sorted?" (their
 * own words) skips the rules: once the upload is read, "Sort with AI: preview" shows the AI's plan to confirm (ai-sort.tsx).
 * P159 (owner, 2 Dec 2026: "upload first, fast upload, and then AI reads it after that, not during"): "Upload fast, AI reads
 * later" (the default) stores every file first and starts the reading once all are up; the report then says "Reading in
 * the background…". That choice and "Sort into folders automatically" are remembered on this device; with sorting off
 * every file stays where it was uploaded.
 */
import { useContext, useEffect, useRef, useState, type DragEvent } from 'react';
import { CheckCircleIcon, CloudArrowUpIcon, DownloadSimpleIcon, FileIcon, FileZipIcon, FolderOpenIcon, ShieldWarningIcon, SparkleIcon, WarningIcon, XIcon } from '@phosphor-icons/react';
import { RefreshContext, useLoad, useToast } from '../../../ui';
import { OfficeError } from '../../../api/office';
import {
  ACCEPT,
  INTAKE_ACTIVE,
  archiveUrl,
  fileSize,
  filesFromDrop,
  filesFromInput,
  flagWords,
  isJunk,
  kindLabel,
  library,
  notThere,
  type IntakeBatch,
  type PickedFile,
  type Space,
} from '../../../api/office-library';
import { ChipInput, ago, useStored } from './browse-common';
import { AiSortDialog, SORT_PLACEHOLDER } from './ai-sort';
import { useLibAi } from './ask-ai';

/** Files sent at once after the first (which starts the upload). */
const PARALLEL = 3;
/** P156: a zip may be this large (the office's intake/unpack.MAX_ZIP_BYTES), or the person's own limit when larger. */
const ZIP_MB = 200;
const MB = 1024 * 1024;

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

function Bar({ value, tone, label }: { value: number; tone?: 'crit'; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="lib-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label} data-tone={tone}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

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
}

export function UploadBox({ space, spaceName, folder, unit, departments, incoming, onClose, onShowBatch }: UploadBoxProps) {
  const toast = useToast();
  const { bump } = useContext(RefreshContext);
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [over, setOver] = useState(false);
  const [dept, setDept] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [staged, setStaged] = useState<{ files: PickedFile[]; into: string; big: PickedFile[] } | null>(null);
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

  const update = (i: number, patch: Partial<Item>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const stage = (picked: PickedFile[], into: string = folder) => {
    const files = picked.filter((p) => !isJunk(p) && p.file.size > 0);
    if (!files.length) {
      toast('Nothing to upload: the folder is empty.');
      return;
    }
    if (running) return;
    const big = tooBig(files, limitMb);
    setStaged({ files: files.filter((p) => !big.includes(p)), into, big });
  };

  const lastIncoming = useRef(0);
  useEffect(() => {
    if (incoming && incoming.n !== lastIncoming.current) {
      lastIncoming.current = incoming.n;
      stage(incoming.files, incoming.into);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const run = async (files: PickedFile[], into: string) => {
    if (running || !files.length) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRunning(true);
    setItems(files.map((p, i) => ({ key: `${i}:${p.path}`, path: p.path, size: p.file.size, zip: /\.zip$/i.test(p.path), progress: 0, state: 'waiting' })));
    let batch: string | null = null;
    let plain = false;
    let sent = 0;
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
        update(i, { state: 'sent', progress: 1 });
      } catch (e) {
        update(i, { state: 'failed', error: e instanceof OfficeError || e instanceof Error ? e.message : String(e) });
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
    if (sent === files.length) setTimeout(() => setItems([]), 1500);
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    try {
      stage(await filesFromDrop(e.dataTransfer));
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    }
  };

  const done = items.filter((x) => x.state === 'sent').length;
  const failed = items.filter((x) => x.state === 'failed').length;
  const bytes = items.reduce((n, x) => n + x.size, 0);
  const sentBytes = items.reduce((n, x) => n + x.size * x.progress, 0);

  return (
    <section className="lib-upload" aria-label="Upload">
      <div
        className="lib-drop"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => void onDrop(e)}
      >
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
        <button type="button" className="btn btn-ghost btn-sm lib-upload-close" aria-label="Close the upload" disabled={running} onClick={onClose}>
          <XIcon size={16} />
        </button>
        <CloudArrowUpIcon size={34} weight="duotone" className="lib-accent" aria-hidden="true" />
        <p className="lib-drop-title">
          {running ? (
            `Uploading ${done} of ${items.length}…`
          ) : (
            <>
              Drop documents for <span data-no-translate>{spaceName}</span> here
            </>
          )}
        </p>
        {folder && (
          <p className="lib-pill">
            <FolderOpenIcon size={13} aria-hidden="true" /> Into the folder <span data-no-translate>{folder}</span>
          </p>
        )}
        <p className="muted small">Files, whole folders or a .zip: PDF, Word, Excel, PowerPoint, pictures and text. Folders are kept. Each file is read, sorted and checked for passwords and personal data.</p>
        <div className="lib-row-actions">
          <button type="button" className="btn btn-primary" disabled={running || !!staged} onClick={() => pickFiles.current?.click()}>
            <FileIcon size={16} aria-hidden="true" /> Choose files
          </button>
          <button type="button" className="btn" disabled={running || !!staged} onClick={() => pickFolder.current?.click()}>
            <FolderOpenIcon size={16} aria-hidden="true" /> Choose a folder
          </button>
        </div>
      </div>

      {staged && (
        <div className="lib-staged k-card">
          <div className="k-card-body">
            <h3>{staged.files.length === 1 ? '1 file ready to upload' : `${staged.files.length} files ready to upload`}</h3>
            {staged.big.length > 0 && (
              <div className="notice" data-tone="warn">
                <b>
                  {staged.big.length === 1 ? '1 file is too big to upload' : `${staged.big.length} files are too big to upload`}
                  {limitMb ? ` (your limit is ${limitMb} MB per file)` : ''}
                </b>
                <ul className="lib-too-big" data-no-translate>
                  {staged.big.slice(0, 8).map((p) => (
                    <li key={p.path}>
                      {p.path} <span className="muted">{fileSize(p.file.size)}</span>
                    </li>
                  ))}
                  {staged.big.length > 8 && <li className="muted">and {staged.big.length - 8} more</li>}
                </ul>
                <span className="small">They are left out. Ask an owner or admin to raise your upload limit.</span>
              </div>
            )}
            <p className="muted small">
              {staged.into ? (
                <>
                  Into the folder <span data-no-translate>{staged.into}</span>
                </>
              ) : (
                <span data-no-translate>{spaceName}</span>
              )}
            </p>
            <ul className="lib-staged-list" data-no-translate>
              {staged.files.slice(0, 6).map((p) => (
                <li key={p.path}>
                  {p.path} <span className="muted">{fileSize(p.file.size)}</span>
                </li>
              ))}
              {staged.files.length > 6 && <li className="muted">and {staged.files.length - 6} more</li>}
            </ul>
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
                {staged.into ? 'The files go into the folder you chose; the AI sorts them inside it once you confirm.' : 'The files stay at the top until you confirm the AI’s sorting.'}
              </p>
            ) : !staged.into ? (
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
            <div className="lib-row-actions lib-end">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setStaged(null);
                  setKeywords([]);
                  setSortWords('');
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!staged.files.length}
                onClick={() => {
                  const s = staged;
                  setStaged(null);
                  void run(s.files, s.into).then(() => {
                    setKeywords([]);
                    setSortWords('');
                  });
                }}
              >
                <CloudArrowUpIcon size={16} aria-hidden="true" /> {staged.files.length === 1 ? 'Upload 1 file' : `Upload ${staged.files.length} files`}
              </button>
            </div>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="k-card lib-progress">
          <div className="lib-progress-head">
            <b>{running ? `Uploading ${done} of ${items.length}` : failed ? `${failed} could not be uploaded` : `All ${items.length} uploaded`}</b>
            <span className="muted small lib-num">
              {fileSize(Math.round(sentBytes))} / {fileSize(bytes)}
            </span>
            {running ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => abort.current?.abort()}>
                <XIcon size={14} aria-hidden="true" /> Stop
              </button>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setItems([])}>
                Clear
              </button>
            )}
          </div>
          <Bar value={bytes ? sentBytes / bytes : 0} tone={failed && !running ? 'crit' : undefined} label="Upload progress" />
          <ul className="lib-progress-list">
            {items.map((x) => (
              <li key={x.key}>
                {x.zip ? <FileZipIcon size={16} weight="duotone" aria-hidden="true" /> : <FileIcon size={16} weight="duotone" aria-hidden="true" />}
                <span className="lib-progress-name">
                  <span title={x.path} data-no-translate>
                    {x.path}
                  </span>
                  {x.state === 'sending' && <Bar value={x.progress} label={`Sending ${x.path}`} />}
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
          </ul>
        </div>
      )}

      {batches.map((b) => (
        <BatchReport
          key={b}
          batchId={b}
          departments={departments}
          onShow={onShowBatch}
          onAiSort={sortFor[b] ? () => setAiSort({ batchId: b, ...sortFor[b]! }) : undefined}
          onDismiss={() => setBatches((bs) => bs.filter((x) => x !== b))}
        />
      ))}
      {aiSort && (
        <AiSortDialog
          what={{ batchId: aiSort.batchId, folder: aiSort.into, branchId: space.branchId, departmentId: space.departmentId ?? null }}
          spaceName={spaceName}
          initial={aiSort.words}
          onClose={() => setAiSort(null)}
        />
      )}
    </section>
  );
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
  const flagged = r.flagged ?? [];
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
            <span data-tone={flagged.length ? 'warn' : undefined}>
              <b className="lib-num">{flagged.length}</b> held back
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
          {flagged.length > 0 && (
            <div className="lib-card-soft" data-tone="warn">
              <p className="lib-inline">
                <ShieldWarningIcon size={16} aria-hidden="true" />
                <b>{flagged.length === 1 ? '1 file held back from AI' : `${flagged.length} files held back from AI`}</b>
              </p>
              <p className="muted small">They are kept and you can download them, but agents cannot read them until a manager releases them.</p>
              <ul className="small">
                {flagged.slice(0, 8).map((f) => (
                  <li key={f.file_id}>
                    <span data-no-translate>{f.name}</span> <span className="muted">· {[...flagWords(f.reasons), f.detail].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </div>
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
