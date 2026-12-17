/**
 * P153: one office document, opened full width inside Prima (the office's documents/editor.tsx, ported): its title,
 * fields (with "Fill with AI"), text (with "rewrite the selected words"), the earlier versions (restore), the filled-in
 * preview on the company's letterhead with its checks ("Review with AI"), export to PDF, Word and Excel, and the status
 * steps (send for review, approve, reopen; send an agent's work back with a note). The office keeps the document and
 * checks every change again.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  DownloadSimpleIcon,
  FilePdfIcon,
  MagicWandIcon,
  PaperclipIcon,
  PlusIcon,
  RobotIcon,
  SealCheckIcon,
  SparkleIcon,
  TrashIcon,
  WarningCircleIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react';
import { holdBack } from '../../../back-close';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import {
  docOrigin,
  docsApi,
  exportUrl,
  fileUrl,
  type DocCheck,
  type DocDetail,
  type DocStatus,
  type DocValues,
  type FieldValue,
  type LineItem,
  type TemplateField,
} from '../../../api/office-docs';
import { Markdown } from './docs-markdown';
import {
  Confirm,
  DocStatusChip,
  FilePickerDrawer,
  KindTile,
  MenuButton,
  Modal,
  Seg,
  ago,
  can,
  errText,
  LibLink,
  money,
  useMe,
} from './docs-shared';

const QUICK: { label: string; instruction: string }[] = [
  { label: 'Shorter', instruction: 'Make it shorter and clearer, keeping every fact.' },
  { label: 'More formal', instruction: 'Make it more formal and professional, for a business letter in Malaysia.' },
  { label: 'Friendlier', instruction: 'Make it warmer and friendlier while staying professional.' },
  { label: 'Fix grammar', instruction: 'Fix grammar, spelling and punctuation only. Change nothing else.' },
  { label: 'To Bahasa Melayu', instruction: 'Translate into formal business Bahasa Melayu.' },
  { label: 'To English', instruction: 'Translate into clear business English.' },
];

const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Start a download of an office file (same site: the office's cookie goes with it). */
export function startDownload(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------- Fields ----------

function ItemsEditor({ value, onChange, disabled }: { value: LineItem[]; onChange: (v: LineItem[]) => void; disabled?: boolean }) {
  const set = (i: number, p: Partial<LineItem>) => onChange(value.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="od-items">
      <div className="od-items-head" aria-hidden="true">
        <span>Description</span>
        <span>Qty</span>
        <span>Unit</span>
        <span className="od-right">Unit price</span>
        <span className="od-right">Amount</span>
        <span />
      </div>
      {value.map((r, i) => (
        <div key={i} className="od-items-row">
          <input className="input od-items-desc" value={r.description} disabled={disabled} placeholder="What it is" aria-label="Description" onChange={(e) => set(i, { description: e.target.value })} />
          <input className="input" value={String(r.qty ?? '')} disabled={disabled} inputMode="decimal" placeholder="Qty" aria-label="Quantity" onChange={(e) => set(i, { qty: e.target.value })} />
          <input className="input" value={r.unit ?? ''} disabled={disabled} placeholder="unit" aria-label="Unit" onChange={(e) => set(i, { unit: e.target.value })} />
          <input className="input od-right" value={String(r.unit_price ?? '')} disabled={disabled} inputMode="decimal" placeholder="Price" aria-label="Unit price" onChange={(e) => set(i, { unit_price: e.target.value })} />
          <span className="od-items-amount">
            <span className="od-items-amount-label">Amount</span>
            <b>{money(num(r.qty || 1) * num(r.unit_price))}</b>
          </span>
          <button type="button" className="btn btn-ghost od-icon-btn" disabled={disabled} aria-label="Remove line" title="Remove line" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <XIcon size={15} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm od-fit" disabled={disabled} onClick={() => onChange([...value, { description: '', qty: 1, unit: '', unit_price: '' }])}>
        <PlusIcon size={14} aria-hidden="true" /> Add a line
      </button>
    </div>
  );
}

function FieldInput({ f, value, onChange, disabled }: { f: TemplateField; value: FieldValue | undefined; onChange: (v: FieldValue) => void; disabled?: boolean }) {
  const label = (
    <span className="label">
      <span data-no-translate>{f.label}</span>
      {f.required && <span aria-hidden="true"> *</span>}
    </span>
  );
  const hint = f.hint ? (
    <span className="small muted" data-no-translate>
      {f.hint}
    </span>
  ) : null;
  if (f.type === 'items')
    return (
      <div className="field od-wide">
        {label}
        <ItemsEditor value={Array.isArray(value) ? value : []} onChange={onChange} disabled={disabled} />
      </div>
    );
  const str = Array.isArray(value) ? '' : String(value ?? '');
  if (f.type === 'longtext')
    return (
      <label className="field od-wide">
        {label}
        <textarea className="textarea" rows={3} value={str} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        {hint}
      </label>
    );
  if (f.type === 'choice' && f.options?.length)
    return (
      <label className="field">
        {label}
        <select className="select" value={str} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose</option>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        {hint}
      </label>
    );
  return (
    <label className="field">
      {label}
      <input
        className="input"
        value={str}
        disabled={disabled}
        type={f.type === 'date' ? 'date' : 'text'}
        inputMode={f.type === 'number' || f.type === 'money' ? 'decimal' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint}
    </label>
  );
}

// ---------- Checks and the paper ----------

function Checks({ checks, review, reviewing, onReview }: { checks: DocCheck[]; review: DocCheck[] | null; reviewing: boolean; onReview: () => void }) {
  const errors = checks.filter((c) => c.level === 'error');
  const warns = checks.filter((c) => c.level === 'warn');
  return (
    <section className="od-checks" aria-label="Checks">
      <div className="od-checks-head">
        <span className="od-checks-title" data-tone={errors.length ? 'crit' : warns.length ? 'warn' : 'ok'}>
          {errors.length ? <WarningCircleIcon size={18} weight="fill" aria-hidden="true" /> : warns.length ? <WarningIcon size={18} weight="fill" aria-hidden="true" /> : <CheckCircleIcon size={18} weight="fill" aria-hidden="true" />}
          {errors.length ? `${errors.length} to fix` : warns.length ? `${warns.length} to look at` : 'All checks pass'}
        </span>
        <button type="button" className="btn btn-sm btn-ghost" disabled={reviewing} aria-busy={reviewing || undefined} onClick={onReview}>
          <SparkleIcon size={15} aria-hidden="true" /> {reviewing ? 'Reading…' : 'Review with AI'}
        </button>
      </div>
      {checks.length > 0 && (
        <ul className="od-check-list" data-no-translate>
          {[...errors, ...warns].map((c) => (
            <li key={c.text} data-level={c.level}>
              {c.text}
            </li>
          ))}
        </ul>
      )}
      {review && (
        <div className="od-checks-ai">
          <span className="small muted">AI review</span>
          {review.length ? (
            <ul className="od-check-list" data-no-translate>
              {review.map((c) => (
                <li key={c.text} data-level={c.level}>
                  {c.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="small od-ok">Nothing to improve found.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** The filled-in document on its company's letterhead. Paper is white in both themes, like a page. */
function Paper({ doc, preview }: { doc: DocDetail; preview: string }) {
  const kit = useLoad(() => (doc.branch_id ? docsApi.kit(doc.branch_id) : Promise.resolve(null)), [doc.branch_id]);
  const data = (kit.data?.data ?? {}) as Record<string, string>;
  const accent = /^#[0-9a-f]{6}$/i.test(data.accent ?? '') ? data.accent : '#13895f';
  const contact = [data.phone, data.email, data.website].filter(Boolean).join('  ·  ');
  return (
    <article className="od-paper" aria-label="Preview">
      {data.legal_name ? (
        <header className="od-letterhead" data-no-translate>
          <div className="od-letterhead-row">
            {kit.data?.logo_file_id && <img src={fileUrl(kit.data.logo_file_id, true)} alt="" />}
            <div>
              <p className="od-letterhead-name">{data.legal_name}</p>
              {data.reg_no && <p>Registration No. {data.reg_no}</p>}
              {data.address && <p>{data.address.split('\n').join(', ')}</p>}
              {contact && <p>{contact}</p>}
            </div>
          </div>
          <div className="od-letterhead-line" style={{ background: accent }} />
        </header>
      ) : (
        !kit.loading && <p className="od-paper-note">No letterhead yet: fill in this company's details in the Company kit tab.</p>
      )}
      <Markdown text={preview || '*Empty*'} className="od-paper-text" />
    </article>
  );
}

// ---------- Send back ----------

/** Back to the agent with a note: the document turns into a draft and the agent revises it. */
export function SendBackModal({ docId, title, onClose, onDone }: { docId: string; title: string; onClose: () => void; onDone: (d: DocDetail) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await docsApi.sendBack(docId, note.trim());
      toast('Sent back. The agent revises it and it comes back for review.');
      onDone(d);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={
        <>
          Send <q data-no-translate>{title}</q> back
        </>
      }
      onClose={() => !busy && onClose()}
      actions={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || note.trim().length < 3} onClick={() => void go()}>
            <ArrowCounterClockwiseIcon size={16} aria-hidden="true" /> {busy ? 'Sending…' : 'Send back'}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="label">What should change?</span>
        <textarea className="textarea" rows={4} value={note} autoFocus maxLength={1000} placeholder="e.g. Use the September price list and add the delivery date." onChange={(e) => setNote(e.target.value)} />
        <span className="small muted">The agent reads this note, fixes the document and sends it back for review.</span>
      </label>
      <ErrorNotice error={error} />
    </Modal>
  );
}

// ---------- The document ----------

type Tab = 'fields' | 'text' | 'history';

export function DocView({ id, onBack }: { id: string; onBack: () => void }) {
  const me = useMe();
  const toast = useToast();
  const loaded = useLoad(() => docsApi.document(id), [id]);
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [values, setValues] = useState<DocValues>({});
  const [dirty, setDirty] = useState(false);
  const [live, setLive] = useState<DocDetail | null>(null);
  const [tab, setTab] = useState<Tab | ''>('');
  const [pane, setPane] = useState<'edit' | 'preview' | null>(null);
  const [review, setReview] = useState<DocCheck[] | null>(null);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const [suggestion, setSuggestion] = useState<{ a: number; b: number; from: string; to: string } | null>(null);
  const [custom, setCustom] = useState('');
  const [fillOpen, setFillOpen] = useState(false);
  const [fillText, setFillText] = useState('');
  const [fillFiles, setFillFiles] = useState<{ id: string; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sending, setSending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const stamp = useRef('');

  // The office's copy, once per version (and after saves), never over unsaved edits.
  const take = useCallback((d: DocDetail) => {
    stamp.current = `${d.id}:${d.version}:${d.status}`;
    setDoc(d);
    setTitle(d.title);
    setBody(d.body);
    setValues(d.values ?? {});
    setLive(null);
    setDirty(false);
    setTab((cur) => cur || (d.fields.length ? 'fields' : 'text'));
  }, []);
  useEffect(() => {
    const d = loaded.data;
    if (!d || dirty || stamp.current === `${d.id}:${d.version}:${d.status}`) return;
    take(d);
  }, [loaded.data, dirty, take]);

  // Live preview and checks for unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => {
      docsApi.previewDocument(id, { body, values }).then(setLive, () => undefined);
    }, 450);
    return () => clearTimeout(timer);
  }, [body, values, dirty, id]);

  const locked = doc?.status === 'approved';
  const canWrite = can(me.data, 'work.write');
  const canApprove = can(me.data, 'approvals.decide');
  const shown = live ?? doc;

  // The phone's Back leaves the document (asking first when there are unsaved changes).
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty && !locked;
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const [hold, setHold] = useState(0);
  useEffect(
    () =>
      holdBack(() => {
        if (dirtyRef.current) {
          setLeaving(true);
          setHold((h) => h + 1);
        } else backRef.current();
      }),
    [hold],
  );
  useEffect(() => {
    if (!dirty || locked) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, locked]);
  const leave = () => (dirty && !locked ? setLeaving(true) : onBack());

  const act = async <T,>(what: string, fn: () => Promise<T>, done?: (r: T) => void): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(what);
    setError(null);
    try {
      const r = await fn();
      done?.(r);
      return r;
    } catch (e) {
      setError(errText(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    act('save', () => docsApi.saveDocument(id, { title: title.trim() || 'Untitled', body, values }), (d) => {
      take(d);
      toast('Saved.');
    });
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirtyRef.current) void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const setStatus = (status: DocStatus) =>
    act(
      'status',
      async () => {
        if (dirty && !locked) await docsApi.saveDocument(id, { title: title.trim() || 'Untitled', body, values });
        return docsApi.setStatus(id, status);
      },
      (d) => {
        take(d);
        toast(d.status === 'approved' ? 'Approved. It is locked now.' : d.status === 'review' ? 'Sent for review.' : 'Reopened for changes.');
      },
    );

  const rewrite = (instruction: string) => {
    const s = sel;
    if (!s) return;
    const from = body.slice(s.a, s.b);
    void act('rewrite', () => docsApi.rewrite(id, from, instruction), (r) => setSuggestion({ ...s, from, to: r.text }));
  };

  const aiFill = () =>
    act(
      'fill',
      () => docsApi.aiFill(id, fillText, fillFiles.map((f) => f.id)),
      ({ values: v }) => {
        const n = Object.keys(v).length;
        if (!n) {
          toast('Nothing in that description matched the fields.');
          return;
        }
        setValues((cur) => ({ ...cur, ...v }));
        setDirty(true);
        setFillOpen(false);
        toast(n > 1 ? `Filled ${n} fields. Check them, then save.` : 'Filled 1 field. Check it, then save.');
      },
    );

  const aiReview = () =>
    act(
      'review',
      async () => {
        if (dirty && !locked) take(await docsApi.saveDocument(id, { title: title.trim() || 'Untitled', body, values }));
        return docsApi.reviewWithAi(id);
      },
      (r) => setReview(r.issues),
    );

  const versions = useLoad(() => (tab === 'history' ? docsApi.versions(id) : Promise.resolve(null)), [tab, id, doc?.version]);
  const restore = (version: number) =>
    act('restore', () => docsApi.restore(id, version), (d) => {
      take(d);
      toast('Restored. The version before it is kept too.');
    });

  if (loaded.error && !doc)
    return (
      <div className="od-stack">
        <button type="button" className="btn btn-ghost od-fit" onClick={onBack}>
          <ArrowLeftIcon size={16} aria-hidden="true" /> All documents
        </button>
        <ErrorNotice error={loaded.error} />
      </div>
    );
  if (!doc || !shown) return <div className="empty is-loading">Loading the document…</div>;

  const mode = pane ?? (doc.status !== 'draft' ? 'preview' : 'edit');
  const errors = shown.checks.filter((c) => c.level === 'error').length;
  const setValue = (k: string, v: FieldValue) => {
    setValues((s) => ({ ...s, [k]: v }));
    setDirty(true);
  };
  const tabs: { value: Tab; label: string; count?: number }[] = [
    ...(doc.fields.length ? [{ value: 'fields' as Tab, label: 'Fields', count: doc.fields.length }] : []),
    ...(!doc.word_template ? [{ value: 'text' as Tab, label: 'Text' }] : []),
    { value: 'history', label: 'History' },
  ];
  const agentMade = docOrigin(doc) === 'agent';
  const reviewState = doc.review_status ?? (doc.status === 'review' ? 'waiting' : doc.status === 'approved' ? 'approved' : 'draft');
  const pdf = doc.files?.find((f) => f.format === 'pdf') ?? doc.files?.[0];

  const exportMenu = (
    <MenuButton
      label="Export"
      items={[
        { label: 'Open PDF', icon: <FilePdfIcon size={16} aria-hidden="true" />, onClick: () => window.open(exportUrl(id, 'pdf', true), '_blank', 'noopener') },
        { label: 'Download PDF', icon: <DownloadSimpleIcon size={16} aria-hidden="true" />, onClick: () => startDownload(exportUrl(id, 'pdf')) },
        { label: 'Download Word', icon: <DownloadSimpleIcon size={16} aria-hidden="true" />, onClick: () => startDownload(exportUrl(id, 'docx')) },
        { label: 'Download Excel', icon: <DownloadSimpleIcon size={16} aria-hidden="true" />, onClick: () => startDownload(exportUrl(id, 'xlsx')) },
        { label: 'Delete document', icon: <TrashIcon size={16} aria-hidden="true" />, danger: true, hidden: !canWrite, onClick: () => setRemoving(true) },
      ]}
    >
      <DownloadSimpleIcon size={16} aria-hidden="true" /> Export
    </MenuButton>
  );
  const statusActions = canWrite && (
    <>
      {doc.status === 'draft' && (
        <button type="button" className="btn" disabled={!!busy} onClick={() => void setStatus('review')}>
          Send for review
        </button>
      )}
      {doc.status !== 'approved' && canApprove && (
        <button type="button" className="btn btn-primary" disabled={!!busy || errors > 0} title={errors ? 'Fix the checks first' : undefined} onClick={() => void setStatus('approved')}>
          <SealCheckIcon size={16} aria-hidden="true" /> Approve
        </button>
      )}
      {doc.status === 'approved' && (
        <button type="button" className="btn" disabled={!!busy} onClick={() => void setStatus('draft')}>
          Reopen
        </button>
      )}
    </>
  );
  const saveButton = canWrite && !locked && (
    <button type="button" className="btn" disabled={!dirty || !!busy} onClick={() => void save()}>
      {busy === 'save' ? 'Saving…' : 'Save'}
    </button>
  );

  return (
    <div className="od-doc">
      <div className="od-doc-bar">
        <button type="button" className="btn btn-ghost" onClick={leave}>
          <ArrowLeftIcon size={16} aria-hidden="true" /> All documents
        </button>
        <span className="od-grow" />
        {dirty && !locked && <span className="od-unsaved">Unsaved changes</span>}
        <div className="od-doc-actions">
          {saveButton}
          {exportMenu}
          <span className="od-desk-only">{statusActions}</span>
        </div>
      </div>

      <div className="od-doc-head">
        <KindTile kind={doc.kind} size="lg" />
        <div className="od-doc-titles">
          <input
            className="od-doc-title"
            value={title}
            disabled={locked || !canWrite}
            maxLength={200}
            aria-label="Title"
            data-no-translate
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
          <div className="od-doc-meta">
            <DocStatusChip d={doc} />
            {doc.number && (
              <span className="chip od-mono" data-tone="neutral" data-no-translate>
                {doc.number}
              </span>
            )}
            {doc.branch_name && <span data-no-translate>{doc.branch_name}</span>}
            {doc.template_name && <span data-no-translate>{doc.template_name}</span>}
            <span>
              {doc.agent_name ? (
                <>
                  <RobotIcon size={14} weight="duotone" aria-hidden="true" /> drafted by <span data-no-translate>{doc.agent_name}</span>
                </>
              ) : doc.created_by_name ? (
                <>
                  by <span data-no-translate>{doc.created_by_name}</span>
                </>
              ) : (
                'by a person'
              )}
            </span>
            <span>
              v{doc.version}, {ago(doc.updated_at)}
            </span>
          </div>
        </div>
      </div>

      {(agentMade || doc.review_note) && (
        <section className="od-banner" data-tone={reviewState === 'sent_back' ? 'warn' : reviewState === 'waiting' ? 'info' : undefined} aria-label="Where it came from">
          <p>
            {reviewState === 'waiting'
              ? 'An AI agent made this. A person checks it before it goes anywhere.'
              : reviewState === 'sent_back'
                ? 'Sent back with a note. The agent revises it and it comes back here.'
                : reviewState === 'approved'
                  ? doc.reviewed_by_name
                    ? `Approved by ${doc.reviewed_by_name}.`
                    : 'Approved.'
                  : 'Still a draft.'}
          </p>
          {doc.review_note && (
            <p className="small muted">
              Note{doc.reviewed_by_name ? ` from ${doc.reviewed_by_name}` : ''}: <span data-no-translate>{doc.review_note}</span>
            </p>
          )}
          <div className="od-banner-links">
            {doc.task_id && (
              <a className="small" href={`/tasks?task=${encodeURIComponent(doc.task_id)}`} target="_blank" rel="noreferrer">
                {doc.task_title ? (
                  <>
                    From the task <span data-no-translate>{doc.task_title}</span>
                  </>
                ) : (
                  'Open the task'
                )}
              </a>
            )}
            {doc.revision_task_id && (
              <a className="small" href={`/tasks?task=${encodeURIComponent(doc.revision_task_id)}`} target="_blank" rel="noreferrer">
                Open the revision task
              </a>
            )}
            {pdf && (
              <LibLink className="small" kind="f" id={pdf.id}>
                <FilePdfIcon size={14} aria-hidden="true" /> Saved in <span data-no-translate>{pdf.folder}</span>
              </LibLink>
            )}
            {canWrite && agentMade && doc.status !== 'approved' && reviewState !== 'sent_back' && (
              <button type="button" className="btn btn-sm" onClick={() => setSending(true)}>
                <ArrowCounterClockwiseIcon size={15} aria-hidden="true" /> Send back
              </button>
            )}
          </div>
        </section>
      )}

      {locked && (
        <p className="od-locked">
          <SealCheckIcon size={17} weight="fill" aria-hidden="true" /> Approved and locked. Reopen it to make changes.
        </p>
      )}
      <ErrorNotice error={error} />

      <Seg<'edit' | 'preview'>
        label="Pane"
        wide
        value={mode}
        onChange={setPane}
        options={[
          { value: 'edit', label: locked || !canWrite ? 'Details' : 'Edit' },
          { value: 'preview', label: 'Preview', ...(shown.checks.length ? { count: shown.checks.length } : {}) },
        ]}
      />

      {mode === 'edit' ? (
        <div className="od-stack">
          <Seg<Tab> label="Edit" value={(tab || tabs[0].value) as Tab} onChange={setTab} options={tabs} />

          {(tab || tabs[0].value) === 'fields' && (
            <div className="od-stack">
              {!locked && canWrite && (
                fillOpen ? (
                  <div className="od-ai-box">
                    <label className="field">
                      <span className="label">Describe it</span>
                      <textarea
                        className="textarea"
                        rows={3}
                        value={fillText}
                        autoFocus
                        maxLength={6000}
                        placeholder="e.g. Quote for a client, attention the manager: 12 months cleaning at RM1,850, valid 30 days."
                        onChange={(e) => setFillText(e.target.value)}
                      />
                      <span className="small muted">Only what you write (and attached files) is used; nothing is invented.</span>
                    </label>
                    <div className="od-row">
                      {fillFiles.map((f) => (
                        <span key={f.id} className="od-file-pill" data-no-translate>
                          {f.name}
                          <button type="button" aria-label="Remove" onClick={() => setFillFiles((fs) => fs.filter((x) => x.id !== f.id))}>
                            <XIcon size={12} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                      {fillFiles.length < 5 && (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicking(true)}>
                          <PaperclipIcon size={15} aria-hidden="true" /> From a file
                        </button>
                      )}
                      <span className="od-grow" />
                      <button type="button" className="btn btn-sm" onClick={() => setFillOpen(false)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-sm btn-primary" disabled={fillText.trim().length < 3 || !!busy} onClick={() => void aiFill()}>
                        <MagicWandIcon size={15} aria-hidden="true" /> {busy === 'fill' ? 'Filling…' : 'Fill fields'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="btn btn-sm od-fit" onClick={() => setFillOpen(true)}>
                    <MagicWandIcon size={15} aria-hidden="true" /> Fill with AI
                  </button>
                )
              )}
              <div className="od-form-grid">
                {doc.fields.map((f) => (
                  <FieldInput key={f.key} f={f} value={values[f.key]} disabled={locked || !canWrite} onChange={(v) => setValue(f.key, v)} />
                ))}
              </div>
              {shown.totals && (
                <dl className="od-totals">
                  <dt>Subtotal</dt>
                  <dd>{money(shown.totals.subtotal)}</dd>
                  {shown.totals.tax ? (
                    <>
                      <dt>Tax</dt>
                      <dd>{money(shown.totals.tax)}</dd>
                    </>
                  ) : null}
                  <dt className="od-strong">Total</dt>
                  <dd className="od-strong">{money(shown.totals.total)}</dd>
                </dl>
              )}
            </div>
          )}

          {(tab || tabs[0].value) === 'text' && (
            <div className="od-stack">
              {!locked && canWrite && (
                <div className="od-rewrite">
                  <span className="small muted">{sel ? `Rewrite ${sel.b - sel.a} selected characters:` : 'Select text to rewrite it:'}</span>
                  {QUICK.map((q) => (
                    <button key={q.label} type="button" className="od-pill-btn" disabled={!sel || !!busy} onClick={() => rewrite(q.instruction)}>
                      {q.label}
                    </button>
                  ))}
                  <form
                    className="od-rewrite-own"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (sel && custom.trim().length >= 2) rewrite(custom.trim());
                    }}
                  >
                    <input className="input" value={custom} disabled={!sel} maxLength={500} placeholder="or say how…" aria-label="Your own rewrite instruction" onChange={(e) => setCustom(e.target.value)} />
                    <button className="btn btn-sm btn-primary" disabled={!sel || custom.trim().length < 2 || !!busy}>
                      {busy === 'rewrite' ? '…' : 'Go'}
                    </button>
                  </form>
                </div>
              )}
              {suggestion && (
                <div className="od-ai-box">
                  <span className="small muted">Suggested rewrite</span>
                  <p className="od-struck" data-no-translate>
                    {suggestion.from}
                  </p>
                  <p className="od-pre" data-no-translate>
                    {suggestion.to}
                  </p>
                  <div className="od-row">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setBody((b) => b.slice(0, suggestion.a) + suggestion.to + b.slice(suggestion.b));
                        setDirty(true);
                        setSuggestion(null);
                        setSel(null);
                      }}
                    >
                      Use it
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setSuggestion(null)}>
                      Discard
                    </button>
                  </div>
                </div>
              )}
              <textarea
                ref={area}
                className="textarea od-doc-text"
                value={body}
                disabled={locked || !canWrite}
                rows={22}
                spellCheck
                aria-label="Document text"
                data-no-translate
                onSelect={() => {
                  const el = area.current;
                  if (el) setSel(el.selectionEnd > el.selectionStart ? { a: el.selectionStart, b: el.selectionEnd } : null);
                }}
                onChange={(e) => {
                  setBody(e.target.value);
                  setDirty(true);
                }}
              />
              <p className="small muted">
                # heading · **bold** · - list · | table | · {'{{placeholders}}'} fill from the fields and the company kit · \pagebreak starts a new page.
              </p>
            </div>
          )}

          {(tab || tabs[0].value) === 'history' && (
            <div className="od-stack">
              <ErrorNotice error={versions.error} />
              {versions.loading && !versions.data ? (
                <p className="muted">Loading versions…</p>
              ) : !versions.data?.length ? (
                <p className="muted">No earlier versions yet. Every save keeps the one before.</p>
              ) : (
                <ul className="od-versions">
                  {versions.data.map((v) => (
                    <li key={v.version}>
                      <ClockCounterClockwiseIcon size={18} aria-hidden="true" />
                      <span className="od-grow">
                        <b>Version {v.version}</b>
                        {v.note && (
                          <>
                            {' – '}
                            <span data-no-translate>{v.note}</span>
                          </>
                        )}
                        <small>
                          {ago(v.created_at)} · {v.author.startsWith('agent:') ? 'an agent' : 'a person'}
                        </small>
                      </span>
                      {!locked && canWrite && (
                        <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void restore(v.version)}>
                          <ArrowCounterClockwiseIcon size={15} aria-hidden="true" /> Restore
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="od-preview">
          <Checks checks={shown.checks} review={review} reviewing={busy === 'review'} onReview={() => void aiReview()} />
          <Paper doc={doc} preview={shown.preview} />
        </div>
      )}

      {canWrite && (
        <div className="od-doc-phonebar">
          {saveButton}
          {statusActions}
        </div>
      )}

      {picking && (
        <FilePickerDrawer
          title="Fill from a file"
          branchId={doc.branch_id}
          onClose={() => setPicking(false)}
          onPick={(f) => setFillFiles((fs) => (fs.some((x) => x.id === f.id) ? fs : [...fs, { id: f.id, name: f.name }]))}
        />
      )}
      {removing && (
        <Confirm
          title="Delete this document?"
          body="Its versions go too. Packs that use it will show the item as missing."
          confirmLabel="Delete"
          danger
          run={async () => {
            await docsApi.deleteDocument(id);
            toast('Deleted.');
            setDirty(false);
            dirtyRef.current = false;
            onBack();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
      {sending && <SendBackModal docId={id} title={doc.title} onClose={() => setSending(false)} onDone={take} />}
      {leaving && (
        <Confirm
          title="Leave without saving?"
          body="Your changes to this document are not saved yet."
          confirmLabel="Leave without saving"
          danger
          run={async () => {
            setDirty(false);
            dirtyRef.current = false;
            onBack();
          }}
          onClose={() => setLeaving(false)}
        />
      )}
    </div>
  );
}
