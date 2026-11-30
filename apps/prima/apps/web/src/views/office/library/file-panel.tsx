/**
 * P153: one Library file, opened over the screen it was found on (the office's file panel, files-viewer.tsx and
 * file-preview.tsx, in Prima's look). A computer: a wide panel on the right; a phone: the whole screen. The header says
 * what it is and where it sits, with Download, Open in new tab, Move and Rename; the Preview tab shows it (PDF at the
 * search hit's page, Office files as a PDF, spreadsheets as a grid, Word as a page, pictures, text, audio and video);
 * Details says who added it and when, what was read from it, its labels and keywords, its kind and department, and the
 * text the AI reads. Previous and next step through the list behind it (also the arrow keys).
 * Bytes come from the office's file store (/api/files/{id}/preview, /download), never through Prima.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  BooksIcon,
  CaretLeftIcon,
  CaretRightIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FolderOpenIcon,
  InfoIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  MagnifyingGlassIcon,
  ShieldWarningIcon,
  SparkleIcon,
  FolderSimpleDashedIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react';
import { activateDrawer } from '../../../drawer-focus';
import { useBackClose } from '../../../back-close';
import { Chip, ErrorNotice, dateTimeLabel, useAction, useLoad } from '../../../ui';
import { ConfirmDialog } from '../shared';
import {
  KINDS,
  buildTree,
  fileDownloadUrl,
  fileOrigin,
  filePreviewUrl,
  fileSize,
  fileType,
  flagWords,
  kindLabel,
  library,
  sanitizeHtml,
  type FileViewData,
  type FolderNode,
  type LibFile,
  type SheetData,
} from '../../../api/office-library';
import { ChipInput, FileGlyph, FolderPickDialog, TextDialog, ago, useCompanies, useLibPowers, useMemberNames } from './browse-common';
import { officeAi } from '../../../api/office-ai';
import { useLibAi } from './ask-ai';
import '../../../styles/office-library.css';

export interface FilePanelProps {
  /** The open file. */
  id: string;
  /** A search hit's page: a PDF opens there. */
  page?: number | null;
  /** The files listed behind the panel, in the order shown (previous / next). */
  ids?: string[];
  onStep?: (id: string) => void;
  onClose: () => void;
  /** P154: beside the list (the explorer's preview pane on a wide screen), not over the screen. */
  docked?: boolean;
  /** P154: open the file's folder in its company (from a quick view or a search). */
  onReveal?: (f: LibFile) => void;
}

type Tab = 'preview' | 'details';

export function FilePanel({ id, page, ids, onStep, onClose, docked, onReveal }: FilePanelProps) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => (box.current && !docked ? activateDrawer(box.current, () => close.current()) : undefined), [docked]);
  useBackClose(!docked, () => close.current());
  const [tab, setTab] = useState<Tab>('preview');

  const at = ids ? ids.indexOf(id) : -1;
  const prev = at > 0 ? ids![at - 1] : undefined;
  const next = at >= 0 && ids && at < ids.length - 1 ? ids[at + 1] : undefined;
  useEffect(() => {
    // Docked beside the list, the list's own arrow keys choose the file.
    if (docked) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], [role="listbox"], iframe')) return;
      const to = e.key === 'ArrowLeft' ? prev : next;
      if (to && onStep) {
        e.preventDefault();
        onStep(to);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prev, next, onStep, docked]);

  const nav =
    ids && at >= 0 && ids.length > 1 && onStep ? (
      <span className="lib-panel-nav">
        <button type="button" className="btn btn-ghost btn-sm" disabled={!prev} aria-label="Previous file" title="Previous file (←)" onClick={() => prev && onStep(prev)}>
          <CaretLeftIcon size={16} weight="bold" />
        </button>
        <span className="muted small lib-num" aria-live="polite">
          {at + 1} of {ids.length}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!next} aria-label="Next file" title="Next file (→)" onClick={() => next && onStep(next)}>
          <CaretRightIcon size={16} weight="bold" />
        </button>
      </span>
    ) : null;

  if (docked) {
    return (
      <aside ref={box} className="lib-panel lib-panel-docked" aria-label="File preview" tabIndex={-1}>
        <PanelBody key={id} id={id} page={page ?? null} tab={tab} onTab={setTab} nav={nav} onClose={onClose} onReveal={onReveal} />
      </aside>
    );
  }
  return (
    <>
      <div className="scrim lib-panel-scrim" onClick={onClose} />
      <aside ref={box} className="lib-panel" role="dialog" aria-modal="true" aria-label="File" tabIndex={-1}>
        <PanelBody key={id} id={id} page={page ?? null} tab={tab} onTab={setTab} nav={nav} onClose={onClose} onReveal={onReveal} />
      </aside>
    </>
  );
}

function PanelBody({ id, page, tab, onTab, nav, onClose, onReveal }: { id: string; page: number | null; tab: Tab; onTab: (t: Tab) => void; nav: ReactNode; onClose: () => void; onReveal?: (f: LibFile) => void }) {
  const powers = useLibPowers();
  const file = useLoad(() => library.file(id), [id]);
  const f = file.data;
  // A file still being read: look again every few seconds.
  useEffect(() => {
    if (f?.status !== 'reading') return;
    const t = setInterval(file.reload, 2500);
    return () => clearInterval(t);
  }, [f?.status, file.reload]);

  const closeBtn = (
    <button type="button" className="btn btn-ghost btn-sm lib-panel-close" aria-label="Close" onClick={onClose}>
      <XIcon size={18} />
    </button>
  );
  if (!f) {
    return (
      <div className="lib-panel-head">
        <div className="lib-panel-title">
          <h2>File</h2>
          {file.error ? <ErrorNotice error={file.error} /> : <p className="muted small">Loading the file…</p>}
        </div>
        {closeBtn}
      </div>
    );
  }
  return <FileView f={f} page={page} tab={tab} onTab={onTab} nav={nav} closeBtn={closeBtn} onClose={onClose} reload={file.reload} canEdit={powers.canEdit} canManage={powers.canManage} onReveal={onReveal} />;
}

function FileView({
  f,
  page,
  tab,
  onTab,
  nav,
  closeBtn,
  onClose,
  reload,
  canEdit,
  canManage,
  onReveal,
}: {
  onReveal?: (f: LibFile) => void;
  f: LibFile;
  page: number | null;
  tab: Tab;
  onTab: (t: Tab) => void;
  nav: ReactNode;
  closeBtn: ReactNode;
  onClose: () => void;
  reload: () => void;
  canEdit: boolean;
  canManage: boolean;
}) {
  const act = useAction();
  const companies = useCompanies();
  const names = useMemberNames();
  const [dialog, setDialog] = useState<'rename' | 'move' | 'delete' | 'release' | 'hold' | null>(null);
  const [menu, setMenu] = useState(false);
  const [aiMenu, setAiMenu] = useState(false);
  const ai = useLibAi();
  const [suggest, setSuggest] = useState<{ folder: string | null; error?: string } | null>(null);
  const keywordSuggestions = useLoad(
    () => (canEdit && tab === 'details' ? library.keywords({ branchId: f.branch_id }).then((xs) => xs.map((x) => x.keyword)).catch(() => [] as string[]) : Promise.resolve([] as string[])),
    [canEdit, tab, f.branch_id],
  );
  const labelSuggestions = useLoad(
    () => (canEdit && tab === 'details' ? library.labels(f.branch_id).then((xs) => xs.map((x) => x.label)).catch(() => [] as string[]) : Promise.resolve([] as string[])),
    [canEdit, tab, f.branch_id],
  );
  const aboutThis = { kind: 'files' as const, files: [{ id: f.id, name: f.name, folder: f.folder || null, company: f.branch_name || null }] };
  const suggestFolder = async () => {
    setSuggest({ folder: null });
    try {
      const r = await officeAi.organizePreview({ branch_id: f.branch_id, department_id: f.department_id ?? null, names: [f.name], keywords: f.keywords ?? [] });
      const it = r.items[0];
      const to = it && it.sorted ? it.folder.replace(/^\/+|\/+$/g, '') : '';
      setSuggest({ folder: to && to !== (f.folder ?? '') ? to : '' });
    } catch (e) {
      setSuggest({ folder: '', error: e instanceof Error ? e.message : String(e) });
    }
  };
  const held = !!f.quarantined;
  const canSee = !held || canManage;
  const name = f.title || f.name;
  const ty = fileType(f);
  const company = companies.data?.find((c) => c.id === f.branch_id) ?? null;
  const dept = company?.departments.find((d) => d.id === f.department_id) ?? null;
  const origin = fileOrigin(f);
  const by =
    f.source === 'download'
      ? `${f.agent_name ?? 'An agent'} downloaded it from a website`
      : origin === 'agent'
        ? `Made by ${f.agent_name ?? 'an AI agent'}`
        : origin === 'person'
          ? `Made in the office by ${names.get(f.created_by) ?? 'a person'}`
          : `Uploaded by ${names.get(f.created_by) ?? 'a person'}`;
  const openTab = canSee ? (ty === 'text' ? fileDownloadUrl(f.id, true) : ty === 'pdf' || ty === 'word' || ty === 'sheet' || ty === 'slides' || ty === 'image' ? filePreviewUrl(f.id, ty === 'pdf' ? page : null) : null) : null;

  // The company's folders, to move the file (loaded when the dialog opens).
  const tree = useLoad(
    () => (dialog === 'move' && f.branch_id ? library.tree({ branchId: f.branch_id }) : Promise.resolve(null)),
    [dialog === 'move', f.branch_id],
  );
  const root: FolderNode = useMemo(() => buildTree(tree.data?.folders ?? []), [tree.data]);

  const change = async <T,>(fn: () => Promise<T>, msg: string) => {
    const r = await act.run(fn, msg);
    reload();
    return r;
  };

  const more = canEdit || canManage;
  return (
    <>
      <div className="lib-panel-head">
        <div className="lib-panel-top">
          <FileGlyph f={f} size={26} />
          <div className="lib-panel-title">
            <h2 title={name} data-no-translate>
              {name}
            </h2>
            <p className="muted small lib-meta">
              <span className="lib-inline">
                <FolderOpenIcon size={13} aria-hidden="true" /> <span data-no-translate>{f.folder || 'Top level'}</span>
              </span>
              <span>{kindLabel(f.kind)}</span>
              {f.original_size && f.original_size > f.size ? (
                <span title="Made smaller after upload; same file type and quality.">
                  {fileSize(f.original_size)} → {fileSize(f.size)}
                </span>
              ) : (
                <span>{fileSize(f.size)}</span>
              )}
              {f.pages ? <span>{f.pages === 1 ? '1 page' : `${f.pages} pages`}</span> : null}
              <span>added {ago(f.created_at)}</span>
            </p>
          </div>
          {closeBtn}
        </div>
        <div className="lib-panel-actions">
          {canSee && (
            <a className="btn btn-primary btn-sm" href={fileDownloadUrl(f.id)} download>
              <DownloadSimpleIcon size={16} aria-hidden="true" /> Download
            </a>
          )}
          {openTab && (
            <a className="btn btn-sm" href={openTab} target="_blank" rel="noreferrer">
              <ArrowSquareOutIcon size={16} aria-hidden="true" /> <span className="lib-hide-phone">Open in new tab</span>
            </a>
          )}
          {canEdit && (
            <button type="button" className="btn btn-sm" onClick={() => setDialog('move')}>
              <FolderOpenIcon size={16} aria-hidden="true" /> Move
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn btn-sm" onClick={() => setDialog('rename')}>
              <PencilSimpleIcon size={16} aria-hidden="true" /> <span className="lib-hide-phone">Rename</span>
            </button>
          )}
          {ai.enabled && canSee && (
            <span className="lib-menu-wrap">
              <button type="button" className="btn btn-sm lib-ai-btn" aria-expanded={aiMenu} aria-haspopup="menu" onClick={() => setAiMenu((m) => !m)}>
                <SparkleIcon size={16} weight="fill" aria-hidden="true" /> AI
              </button>
              {aiMenu && (
                <Menu onClose={() => setAiMenu(false)}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() =>
                      ai.ask({ question: 'Summarise this file in a few short points: what it is, the key facts, dates and amounts, and anything that needs action.', scope: aboutThis, send: true })
                    }
                  >
                    <SparkleIcon size={16} aria-hidden="true" /> Summarise
                  </button>
                  <button type="button" role="menuitem" onClick={() => ai.ask({ scope: aboutThis })}>
                    <SparkleIcon size={16} aria-hidden="true" /> Ask about this file
                  </button>
                  <button type="button" role="menuitem" onClick={() => ai.findSimilar([f.title || f.name.replace(/\.[^.]+$/, ''), ...(f.keywords ?? []).slice(0, 3)].join(' '))}>
                    <MagnifyingGlassIcon size={16} aria-hidden="true" /> Find similar files
                  </button>
                  {canEdit && (
                    <button type="button" role="menuitem" onClick={() => void suggestFolder()}>
                      <FolderSimpleDashedIcon size={16} aria-hidden="true" /> Suggest a folder
                    </button>
                  )}
                </Menu>
              )}
            </span>
          )}
          {(more || onReveal) && (
            <span className="lib-menu-wrap">
              <button type="button" className="btn btn-ghost btn-sm" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
                <DotsThreeIcon size={18} weight="bold" />
              </button>
              {menu && (
                <Menu onClose={() => setMenu(false)}>
                  {onReveal && (
                    <button type="button" role="menuitem" onClick={() => onReveal(f)}>
                      <FolderOpenIcon size={16} aria-hidden="true" /> Show in its folder
                    </button>
                  )}
                  {canEdit && f.source === 'upload' && !held && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        void change(
                          () => library.setGuideline(f.id, !f.library, { branch_id: f.branch_id, department_id: f.department_id ?? null }),
                          f.library ? 'Taken out of the guidelines.' : 'Agents can now search this file and cite it.',
                        )
                      }
                    >
                      <BooksIcon size={16} aria-hidden="true" /> {f.library ? 'Take out of the guidelines' : 'Add to guidelines'}
                    </button>
                  )}
                  {canEdit && f.source === 'upload' && (
                    <button type="button" role="menuitem" onClick={() => void change(() => library.reread(f.id), 'Reading it again.')}>
                      <ArrowClockwiseIcon size={16} aria-hidden="true" /> Read again
                    </button>
                  )}
                  {canManage &&
                    (held ? (
                      <button type="button" role="menuitem" onClick={() => setDialog('release')}>
                        <LockSimpleIcon size={16} aria-hidden="true" /> Release
                      </button>
                    ) : (
                      <button type="button" role="menuitem" onClick={() => setDialog('hold')}>
                        <LockSimpleIcon size={16} aria-hidden="true" /> Hold back
                      </button>
                    ))}
                  {canEdit && (
                    <button type="button" role="menuitem" className="lib-danger" onClick={() => setDialog('delete')}>
                      <TrashIcon size={16} aria-hidden="true" /> Delete
                    </button>
                  )}
                </Menu>
              )}
            </span>
          )}
          <span className="lib-panel-chips">
            {f.status === 'reading' && <Chip tone="info">Reading</Chip>}
            {f.status === 'failed' && <Chip tone="crit">Could not be read</Chip>}
            {held && <Chip tone="warn">Held back</Chip>}
            {f.library && <Chip tone="ok">Guideline</Chip>}
            {f.review_status === 'waiting' && <Chip tone="info">Waiting for review</Chip>}
            {f.expired && <Chip tone="crit">Expired</Chip>}
          </span>
        </div>
        <div className="lib-panel-tabs">
          <div className="seg" role="tablist" aria-label="File">
            <button type="button" role="tab" aria-selected={tab === 'preview'} aria-pressed={tab === 'preview'} onClick={() => onTab('preview')}>
              <EyeIcon size={15} aria-hidden="true" /> Preview
            </button>
            <button type="button" role="tab" aria-selected={tab === 'details'} aria-pressed={tab === 'details'} onClick={() => onTab('details')}>
              <InfoIcon size={15} aria-hidden="true" /> Details
            </button>
          </div>
          {nav}
        </div>
        {act.error && <ErrorNotice error={act.error} />}
      </div>

      {tab === 'preview' ? (
        <div className="lib-panel-preview" role="tabpanel" aria-label="File preview">
          {page && ty === 'pdf' && canSee ? <p className="muted small">Opened at page {page}, where your search found it.</p> : null}
          <div className="lib-preview-box">
            <Preview f={f} canSee={canSee} page={page} onDetails={() => onTab('details')} />
          </div>
          {canSee && (ty === 'word' || ty === 'slides') ? <p className="muted small">Office files may show as a PDF. Download gives you the original.</p> : null}
        </div>
      ) : (
        <div className="lib-panel-details" role="tabpanel" aria-label="File details">
          <section className="lib-card-soft" data-tone={origin === 'agent' ? 'accent' : undefined}>
            <p>
              <b>{by}</b>
              <span className="muted"> · {dateTimeLabel(f.created_at)}</span>
            </p>
            {f.task_title && (
              <p className="muted small">
                From the task <span data-no-translate>{f.task_title}</span>
                {f.workflow_run_title ? (
                  <>
                    {' '}
                    · workflow <span data-no-translate>{f.workflow_run_title}</span>
                  </>
                ) : null}
              </p>
            )}
          </section>

          {(held || flagWords([], f.sensitive).length > 0) && (
            <section className="lib-card-soft" data-tone={held ? 'warn' : undefined}>
              <h3 className="lib-inline">
                <ShieldWarningIcon size={16} aria-hidden="true" /> {held ? 'Held back from AI' : 'Released for AI'}
              </h3>
              <ul className="small">
                {flagWords([], f.sensitive).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <p className="muted small">{held ? 'Agents cannot read it and it stays out of the guidelines until a manager releases it.' : 'A manager checked it and let agents read it.'}</p>
              {f.sensitive?.reason && <p className="muted small">Reason: {f.sensitive.reason}</p>}
            </section>
          )}

          <section className="lib-sec">
            <h3>What it is</h3>
            <p>{f.status === 'reading' ? 'Reading the file…' : f.summary || 'No summary (no AI model was available when it was read).'}</p>
            {f.error && f.status !== 'reading' && <p className="notice" data-tone="warn">{f.error}</p>}
          </section>

          <section className="lib-sec lib-two">
            <label className="field">
              <span className="label">Kind</span>
              <select
                className="input"
                value={KINDS.some((k) => k.key === (f.kind || '').toLowerCase()) ? f.kind.toLowerCase() : 'other'}
                disabled={!canEdit || act.busy}
                onChange={(e) => void change(() => library.patch(f.id, { kind: e.target.value }), 'Saved.')}
              >
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Department</span>
              <select
                className="input"
                value={f.department_id ?? ''}
                disabled={!canEdit || act.busy || !company}
                onChange={(e) => void change(() => library.patch(f.id, { department_id: e.target.value || null }), 'Saved.')}
              >
                <option value="">No department</option>
                {(company?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="lib-sec">
            <h3>Labels</h3>
            <ChipInput
              values={f.labels ?? []}
              disabled={!canEdit || act.busy}
              placeholder="Add a label, then Enter"
              suggestions={labelSuggestions.data ?? undefined}
              onAdd={(v) => void change(() => library.changeLabels([f.id], [v], []), 'Label added.')}
              onRemove={(v) => void change(() => library.changeLabels([f.id], [], [v]), 'Label taken off.')}
            />
            {!canEdit && !f.labels?.length && <p className="muted small">No labels.</p>}
          </section>
          <section className="lib-sec">
            <h3>Keywords</h3>
            <ChipInput
              values={f.keywords ?? []}
              disabled={!canEdit || act.busy}
              placeholder="Add a keyword, then Enter"
              max={60}
              suggestions={(keywordSuggestions.data ?? []).filter((k) => !(f.keywords ?? []).includes(k))}
              onAdd={(v) => void change(() => library.changeKeywords([f.id], [v], []), 'Keyword added.')}
              onRemove={(v) => void change(() => library.changeKeywords([f.id], [], [v]), 'Keyword taken off.')}
            />
            {!canEdit && !f.keywords?.length && <p className="muted small">No keywords.</p>}
          </section>

          <dl className="lib-facts">
            <div>
              <dt>Folder</dt>
              <dd data-no-translate>{f.folder || 'Top level'}</dd>
            </div>
            {f.source_path && f.source_path !== f.name && (
              <div>
                <dt>Uploaded as</dt>
                <dd data-no-translate>{f.source_path}</dd>
              </div>
            )}
            <div>
              <dt>File</dt>
              <dd>
                <span data-no-translate>{f.name}</span> · {fileSize(f.size)}
                {f.ocr ? ' · read with OCR' : ''}
              </dd>
            </div>
            {f.branch_name && (
              <div>
                <dt>Company</dt>
                <dd data-no-translate>{f.branch_name}</dd>
              </div>
            )}
            {dept && (
              <div>
                <dt>Department</dt>
                <dd data-no-translate>{dept.name}</dd>
              </div>
            )}
            {Object.entries(f.fields ?? {}).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd data-no-translate>{String(v)}</dd>
              </div>
            ))}
            {f.expires_on && (
              <div>
                <dt>Valid until</dt>
                <dd className={f.expired ? 'lib-warn-text' : undefined}>
                  {f.expires_on}
                  {f.expired ? ' (expired)' : ''}
                </dd>
              </div>
            )}
          </dl>

          {canSee && (
            <details className="lib-sec">
              <summary>
                Text the AI reads {f.text_length ? <span className="muted">({f.text_length.toLocaleString('en-MY')} characters)</span> : null}
              </summary>
              <pre className="lib-text" data-no-translate>
                {f.text?.trim() || (f.status === 'reading' ? '…' : 'No text could be read.')}
              </pre>
            </details>
          )}
        </div>
      )}

      {dialog === 'rename' && (
        <TextDialog
          title="Rename file"
          label="Name"
          initial={f.name}
          selectStem
          confirmLabel="Rename"
          check={(v) => (!v.trim() ? 'Give the file a name.' : v.trim().length > 200 ? 'Keep the name under 200 characters.' : null)}
          run={async (v) => {
            await library.rename(f.id, v);
            void act.run(async () => undefined, `Renamed to ${v}.`);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'move' && (
        <FolderPickDialog
          title="Move to folder"
          root={root}
          rootName={f.branch_name ?? 'Top level'}
          current={f.folder ?? ''}
          confirmLabel="Move here"
          run={async (folder) => {
            await library.move([f.id], folder);
            void act.run(async () => undefined, 'Moved.');
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete this file?"
          body="Agents can no longer read it, and packs that use it will show it as missing."
          confirmLabel="Delete"
          danger
          run={async () => {
            await library.deleteFile(f.id);
            void act.run(async () => undefined, 'File deleted.');
            onClose();
          }}
          onClose={() => setDialog(null)}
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
                The sorting rules would put this file in <b data-no-translate>{suggest.folder}</b>. Move it there?
              </>
            ) : (
              'The sorting rules have no better folder for this file. It can stay where it is.'
            )
          }
          confirmLabel={suggest.folder ? 'Move it there' : 'OK'}
          run={async () => {
            if (suggest.folder) {
              await library.move([f.id], suggest.folder);
              void act.run(async () => undefined, `Moved to ${suggest.folder}.`);
              reload();
            }
          }}
          onClose={() => setSuggest(null)}
        />
      )}
      {(dialog === 'release' || dialog === 'hold') && (
        <TextDialog
          title={dialog === 'release' ? 'Release this file?' : 'Hold this file back?'}
          sub={dialog === 'release' ? 'Agents can read it again and it can go in the guidelines. Say why it is safe.' : 'Agents stop reading it and it leaves the guidelines until a manager releases it.'}
          label="Reason"
          multiline
          placeholder="e.g. Checked: the passwords were already changed"
          confirmLabel={dialog === 'release' ? 'Release' : 'Hold back'}
          run={async (reason) => {
            if (dialog === 'release') await library.release(f.id, reason);
            else await library.hold(f.id, reason);
            void act.run(async () => undefined, dialog === 'release' ? 'Released.' : 'Held back.');
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

/** A small menu under its button; a click outside or Escape closes it. */
export function Menu({ onClose, children, up }: { onClose: () => void; children: ReactNode; up?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="lib-menu" data-up={up || undefined} role="menu" onClick={onClose}>
      {children}
    </div>
  );
}

// ---------- The preview ----------

function Note({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="lib-preview-note">
      <p>{children}</p>
      {action}
    </div>
  );
}

function Preview({ f, canSee, page, onDetails }: { f: LibFile; canSee: boolean; page: number | null; onDetails: () => void }) {
  const ty = fileType(f);
  const ready = canSee && f.status !== 'reading';
  const view = useLoad<FileViewData | null>(() => (ready ? library.view(f.id) : Promise.resolve(null)), [f.id, ready]);
  const name = f.title || f.name;
  const download = (
    <a className="btn btn-primary btn-sm" href={fileDownloadUrl(f.id)} download>
      <DownloadSimpleIcon size={16} aria-hidden="true" /> Download
    </a>
  );
  if (!canSee) {
    return (
      <Note
        action={
          <button type="button" className="btn btn-sm" onClick={onDetails}>
            <InfoIcon size={16} aria-hidden="true" /> See the details
          </button>
        }
      >
        This file is held back while a manager checks it. Ask a manager to release it.
      </Note>
    );
  }
  if (f.status === 'reading' && (ty === 'word' || ty === 'sheet' || ty === 'slides')) return <Note>Reading the file… the preview shows once it is read.</Note>;
  if (view.loading && !view.data) return <div className="lib-skeleton" aria-busy="true" />;
  const pdfAt = ty === 'pdf' ? page : null;
  const v = view.data;
  if (v) {
    if (v.type === 'table') return <SheetGrid sheets={v.sheets} />;
    if (v.type === 'html') return <HtmlPage html={v.html} />;
    if (v.type === 'text') return <pre className="lib-text lib-fill" data-no-translate>{v.text.trim() || 'No text could be read.'}</pre>;
    if (v.type === 'pdf') return <iframe key={f.id + (pdfAt ?? '')} className="lib-frame" src={filePreviewUrl(f.id, pdfAt)} title={name} />;
    if (v.type === 'image') return <ZoomImage src={fileDownloadUrl(f.id, true)} alt={name} />;
    if (v.type === 'media')
      return (v.mime || f.mime).startsWith('video/') ? (
        <video className="lib-media" src={fileDownloadUrl(f.id, true)} controls preload="metadata" aria-label={name} />
      ) : (
        <div className="lib-preview-note">
          <audio src={fileDownloadUrl(f.id, true)} controls preload="metadata" aria-label={name} />
        </div>
      );
    if (v.type === 'none') return <Note action={download}>No preview for this file. Download it to open it.</Note>;
  }
  // An office without /view (or it could not answer): show it by its type.
  if (ty === 'pdf' || ty === 'word' || ty === 'sheet' || ty === 'slides') return <iframe className="lib-frame" src={filePreviewUrl(f.id, pdfAt)} title={name} />;
  if (ty === 'image') return <ZoomImage src={filePreviewUrl(f.id)} alt={name} />;
  if (ty === 'text') return <pre className="lib-text lib-fill" data-no-translate>{f.text?.trim() || 'No text could be read.'}</pre>;
  return (
    <Note
      action={
        <span className="lib-row-actions">
          {download}
          <button type="button" className="btn btn-sm" onClick={onDetails}>
            See the details
          </button>
        </span>
      }
    >
      {view.error ? view.error : 'There is no preview for this type of file. Download it to open it.'}
    </Note>
  );
}

/** A picture: fitted to the box; a tap shows it at full size (scroll to move). */
function ZoomImage({ src, alt }: { src: string; alt: string }) {
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <Note>The preview could not be loaded. Download the file to open it.</Note>;
  return (
    <div className="lib-image" data-full={full || undefined}>
      <img src={src} alt={alt} draggable={false} onError={() => setFailed(true)} onClick={() => setFull((x) => !x)} title={full ? 'Fit to view' : 'Show at full size'} />
    </div>
  );
}

const columnName = (i: number): string => {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};
const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const isNumber = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && /^-?[\d,]+(\.\d+)?%?$/.test(v.trim()));

/** A spreadsheet: one tab per sheet, the headings stay put while the cells scroll. */
function SheetGrid({ sheets }: { sheets: SheetData[] }) {
  const [at, setAt] = useState(0);
  const sheet = sheets[Math.min(at, sheets.length - 1)];
  if (!sheet) return <Note>This spreadsheet is empty.</Note>;
  const names = Array.isArray(sheet.columns) ? sheet.columns : null;
  const width = Math.max(names?.length ?? 0, typeof sheet.columns === 'number' ? sheet.columns : 0, ...sheet.rows.map((r) => r.length), 1);
  const cols = Array.from({ length: width }, (_, i) => i);
  return (
    <div className="lib-sheet">
      <div className="lib-sheet-scroll" tabIndex={0} aria-label={`Sheet ${sheet.name}`} data-no-translate>
        <table>
          <thead>
            <tr>
              <th aria-hidden="true" />
              {cols.map((c) => (
                <th key={c} scope="col">
                  {names ? (names[c] ?? columnName(c)) : columnName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">{r + 1}</th>
                {cols.map((c) => {
                  const text = cellText(row[c]);
                  return (
                    <td key={c} title={text.length > 30 ? text : undefined} data-num={isNumber(row[c]) || undefined}>
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="lib-sheet-tabs" role="tablist" aria-label="Sheets">
        {sheets.map((s, i) => (
          <button key={`${i}:${s.name}`} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)} data-no-translate>
            {s.name || `Sheet ${i + 1}`}
          </button>
        ))}
        {sheet.truncated && <span className="muted small">Showing the first {sheet.rows.length.toLocaleString('en-MY')} rows</span>}
      </div>
    </div>
  );
}

/** A Word document (or any page the office built as HTML), as a readable page: only plain tags, no attributes. */
function HtmlPage({ html }: { html: string }) {
  const clean = useMemo(() => sanitizeHtml(html), [html]);
  return (
    <div className="lib-fill lib-page-scroll">
      {/* Safe: sanitizeHtml keeps a short list of plain tags with no attributes. */}
      <article className="lib-page" data-no-translate dangerouslySetInnerHTML={{ __html: clean }} />
    </div>
  );
}
