/**
 * P153: the Library's Submission packs tab, drawn by Prima from the Agentic Office's packs (the office's
 * documents/packs.tsx, ported). A pack is a checklist of what a submission needs (registration certificate, bank
 * statements, company profile, quotation, cover letter), matched to the company's real files and documents and
 * compiled into one PDF in the office's file store. AI can draft the checklist, match files, or an agent can prepare
 * the whole pack; a person checks it and submits it.
 *
 * `packId` opens that pack (the Library's address `#library/p:<id>`).
 */
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  DownloadSimpleIcon,
  FilePdfIcon,
  FileTextIcon,
  FolderOpenIcon,
  MagicWandIcon,
  MinusCircleIcon,
  PlusIcon,
  RobotIcon,
  StackIcon,
  TrashIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react';
import { holdBack } from '../../../back-close';
import { DataTable, type DtColumn, type DtFilter } from '../../../DataTable';
import { Empty, Stat, Stats } from '../../../kit';
import { Drawer, ErrorNotice, useLoad, useToast } from '../../../ui';
import {
  docsApi,
  fileUrl,
  itemsIn,
  type DocSummary,
  type DocTemplate,
  type DraftItem,
  type Pack,
  type PackItem,
} from '../../../api/office-docs';
import {
  CompanyField,
  Confirm,
  DocStatusChip,
  FilePickerDrawer,
  MenuButton,
  ago,
  can,
  errText,
  libraryHref,
  loadCompanies,
  openLibrary,
  useMe,
} from './docs-shared';

const pctOf = (p: Pack['progress']) => (p.required ? Math.round(((p.required - p.missing) / p.required) * 100) : 100);

function Ring({ p, size = 40 }: { p: Pack['progress']; size?: number }) {
  const pct = pctOf(p);
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="od-ring" style={{ width: size, height: size }} role="img" aria-label={`${pct}% ready`}>
      <svg width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={4} className="od-ring-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className="od-ring-fill"
          data-done={!p.missing || undefined}
        />
      </svg>
      <span>{pct}%</span>
    </span>
  );
}

export function LibraryPacks(props: { packId?: string }) {
  const { packId } = props;
  const [open, setOpen] = useState<string | null>(packId ?? null);
  useEffect(() => {
    if (packId) setOpen(packId);
  }, [packId]);
  const [tick, setTick] = useState(0);
  if (open)
    return (
      <PackDetail
        key={open}
        id={open}
        onBack={() => {
          setOpen(null);
          setTick((t) => t + 1);
        }}
      />
    );
  return <PackList key={tick} onOpen={setOpen} />;
}

// ---------- The list ----------

function PackList({ onOpen }: { onOpen: (id: string) => void }) {
  const me = useMe();
  const packs = useLoad(() => docsApi.packs(), []);
  const [creating, setCreating] = useState(false);
  const canWrite = can(me.data, 'work.write');
  const list = packs.data;
  const columns: DtColumn<Pack>[] = [
    {
      id: 'title',
      label: 'Pack',
      value: (p) => p.title,
      phone: 'title',
      render: (p) => (
        <span className="od-doc-cell-text">
          <b data-no-translate>{p.title}</b>
          <small>{p.progress.total} items</small>
        </span>
      ),
    },
    { id: 'company', label: 'Company', value: (p) => p.branch_name ?? 'No company', render: (p) => (p.branch_name ? <span data-no-translate>{p.branch_name}</span> : <span className="muted">No company</span>) },
    { id: 'ready', label: 'Ready', value: (p) => pctOf(p.progress), sort: 'number', render: (p) => <Ring p={p.progress} size={34} />, exportValue: (p) => `${pctOf(p.progress)}%` },
    {
      id: 'state',
      label: 'Status',
      value: (p) => (p.status === 'compiled' ? 'Compiled' : p.progress.missing ? `${p.progress.missing} missing` : 'Everything required is ready'),
      translate: true,
      render: (p) => (
        <span className="od-row-tight">
          {p.progress.missing ? (
            <span className="chip" data-tone="warn">
              {p.progress.missing} missing
            </span>
          ) : (
            <span className="chip" data-tone="ok">
              Everything required is ready
            </span>
          )}
          {p.status === 'compiled' && (
            <span className="chip" data-tone="ok">
              Compiled
            </span>
          )}
          {p.task_id && (
            <span className="chip" data-tone="info">
              Agent on it
            </span>
          )}
        </span>
      ),
    },
    { id: 'updated', label: 'Updated', value: (p) => p.updated_at, sort: 'date', hideBelow: 1000, render: (p) => <span className="muted">{ago(p.updated_at)}</span> },
  ];
  const filters: DtFilter<Pack>[] = [
    { id: 'company', label: 'Company', value: (p) => p.branch_name ?? 'No company', allLabel: 'All companies' },
    {
      id: 'state',
      label: 'Status',
      value: (p) => (p.status === 'compiled' ? 'compiled' : p.progress.missing ? 'missing' : 'ready'),
      options: [
        { value: 'missing', label: 'Items missing' },
        { value: 'ready', label: 'Ready to compile' },
        { value: 'compiled', label: 'Compiled' },
      ],
      allLabel: 'All statuses',
    },
  ];
  return (
    <div className="od-stack">
      <div className="od-tab-head">
        <p className="muted od-tab-sub">A checklist of what a submission needs, matched to real files and compiled into one PDF.</p>
        {canWrite && (
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <PlusIcon size={16} weight="bold" aria-hidden="true" /> New pack
          </button>
        )}
      </div>
      {list && list.length > 0 && (
        <Stats>
          <Stat label="Packs" value={list.length} note="Checklists in progress" />
          <Stat
            label="Missing items"
            value={list.reduce((n, p) => n + p.progress.missing, 0)}
            tone={list.some((p) => p.progress.missing) ? 'warn' : undefined}
            note="Required, not attached yet"
          />
          <Stat label="Compiled" value={list.filter((p) => p.status === 'compiled').length} tone="ok" note="PDF ready to check" />
        </Stats>
      )}
      <DataTable
        label="Packs"
        stateKey="library.packs"
        rows={list}
        rowKey={(p) => p.id}
        columns={columns}
        filters={filters}
        defaults={{ sort: 'updated', dir: 'desc' }}
        searchText={(p) => p.description}
        searchPlaceholder="Search packs"
        loading={packs.loading && !list}
        loadingWhat="packs"
        error={packs.error}
        recordName={(p) => p.title}
        onView={(p) => onOpen(p.id)}
        viewLabel="Open"
        onDelete={
          canWrite
            ? async (p) => {
                await docsApi.deletePack(p.id);
                packs.reload();
              }
            : undefined
        }
        deleteNote="The checklist goes; the files, documents and any compiled PDF stay."
        exportName="packs"
        empty={
          <Empty
            title="No packs yet."
            action={
              canWrite ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                  <PlusIcon size={16} weight="bold" aria-hidden="true" /> New pack
                </button>
              ) : undefined
            }
          >
            A pack is a checklist (registration certificate, bank statements, profile, quotation, cover letter) matched to real files and compiled into one PDF.
          </Empty>
        }
      />
      {creating && <NewPackDrawer onClose={() => setCreating(false)} onCreated={onOpen} />}
    </div>
  );
}

// ---------- A new pack ----------

function ChecklistEditor({ items, onChange }: { items: DraftItem[]; onChange: (i: DraftItem[]) => void }) {
  const set = (i: number, p: Partial<DraftItem>) => onChange(items.map((it, j) => (j === i ? { ...it, ...p } : it)));
  return (
    <div className="od-stack-tight">
      {items.map((it, i) => (
        <div key={i} className="od-checklist-row">
          <input className="input" value={it.label} placeholder="e.g. Bank statement" aria-label="Item" onChange={(e) => set(i, { label: e.target.value })} />
          <input className="input" value={it.hint ?? ''} placeholder="What exactly (optional)" aria-label="Detail" onChange={(e) => set(i, { hint: e.target.value })} />
          <label className="od-check">
            <input type="checkbox" checked={it.required ?? true} onChange={(e) => set(i, { required: e.target.checked })} /> Required
          </label>
          <button type="button" className="btn btn-ghost od-icon-btn" aria-label="Remove" title="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <XIcon size={15} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm od-fit" onClick={() => onChange([...items, { label: '', hint: '', required: true }])}>
        <PlusIcon size={14} aria-hidden="true" /> Add an item
      </button>
    </div>
  );
}

function NewPackDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const companies = useLoad(loadCompanies, []);
  const [title, setTitle] = useState('');
  const [branch, setBranch] = useState('');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [busy, setBusy] = useState<'draft' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = companies.data ?? [];
  const company = branch || (list.length === 1 ? list[0].id : '');
  const about = (description || title).trim();
  const draft = async () => {
    setBusy('draft');
    setError(null);
    try {
      const r = await docsApi.draftChecklist(about);
      setItems(r.items);
      toast(`${r.items.length} items proposed. Edit them before creating.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    setBusy('create');
    setError(null);
    try {
      const p = await docsApi.createPack({ title: title.trim(), description, branch_id: company || null, items: items.filter((i) => i.label.trim()) });
      onCreated(p.id);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Drawer title="New submission pack" sub="List what the submission needs. The office matches each item to the company's files and documents." onClose={() => !busy && onClose()}>
      <form
        className="od-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && company) void create();
        }}
      >
        <label className="field">
          <span className="label">Title</span>
          <input className="input" value={title} maxLength={200} autoFocus placeholder="e.g. Cleaning services proposal for an agency" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <ErrorNotice error={companies.error} />
        <CompanyField value={company} onChange={setBranch} companies={list} />
        <label className="field">
          <span className="label">What is it for?</span>
          <textarea
            className="textarea"
            rows={3}
            value={description}
            maxLength={1000}
            placeholder="e.g. Proposal for 12 months of office cleaning for a government agency; they ask for company registration, 3 months bank statements, a company profile, a quotation and a cover letter."
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="field">
          <div className="od-row">
            <span className="label od-grow">Checklist</span>
            <button type="button" className="btn btn-sm" disabled={about.length < 5 || !!busy} onClick={() => void draft()}>
              <MagicWandIcon size={15} aria-hidden="true" /> {busy === 'draft' ? 'Drafting…' : 'Draft it with AI'}
            </button>
          </div>
          <ChecklistEditor items={items} onChange={setItems} />
        </div>
        <ErrorNotice error={error} />
        <div className="od-form-actions">
          <button type="button" className="btn" disabled={!!busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!title.trim() || !company || !!busy}>
            {busy === 'create' ? 'Creating…' : 'Create pack'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------- Pickers ----------

function DocumentPickerDrawer({ branchId, onPick, onClose }: { branchId: string | null; onPick: (d: DocSummary) => void; onClose: () => void }) {
  const docs = useLoad(() => docsApi.documents({ branchId: branchId ?? undefined, limit: 300 }), [branchId]);
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase();
  const rows = (docs.data?.rows ?? []).filter((d) => !words || `${d.title} ${d.number} ${d.template_name ?? ''}`.toLowerCase().includes(words));
  return (
    <Drawer title="Choose a document" sub="A document prepared for this company." onClose={onClose}>
      <div className="od-stack">
        <label className="field">
          <span className="label">Search documents</span>
          <input className="input" type="search" value={q} autoFocus placeholder="Title or number" onChange={(e) => setQ(e.target.value)} />
        </label>
        <ErrorNotice error={docs.error} />
        {docs.loading && !docs.data ? (
          <p className="muted">Loading…</p>
        ) : !rows.length ? (
          <p className="muted">No documents for this company yet. Write one in the Documents tab.</p>
        ) : (
          <ul className="od-pick-list">
            {rows.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(d);
                    onClose();
                  }}
                >
                  <FileTextIcon size={20} weight="duotone" aria-hidden="true" />
                  <span className="od-pick-text">
                    <b data-no-translate>{d.title}</b>
                    <small>
                      <span data-no-translate>{[d.number, d.template_name].filter(Boolean).join(' · ')}</span> {ago(d.updated_at)}
                    </small>
                  </span>
                  <DocStatusChip d={d} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

function AskAgentDrawer({ pack, onClose, onDone }: { pack: Pack; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const agents = useLoad(() => docsApi.agents(), []);
  const [agentId, setAgentId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Delegating makes a task: only agents the person may instruct, this company's first.
  const usable = (agents.data ?? []).filter((a) => a.status === 'active' && !a.clone_of && !a.view_only);
  const here = usable.filter((a) => !pack.branch_id || a.branch_id === pack.branch_id);
  const options = here.length ? here : usable;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await docsApi.delegate(pack.id, agentId, note);
      toast('On it. The agent works on the pack as a task; follow it in the office.');
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title="Ask an agent to prepare it" onClose={() => !busy && onClose()}>
      <form
        className="od-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (agentId) void go();
        }}
      >
        <p className="small muted">
          The agent finds each missing item in the company's files, drafts the documents we write ourselves (cover letter, quotation, profile), checks them, and asks you for anything only you can give. It never
          submits anything.
        </p>
        <ErrorNotice error={agents.error} />
        <label className="field">
          <span className="label">Agent</span>
          <select className="select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">{agents.loading && !agents.data ? 'Loading agents…' : options.length ? 'Pick an agent' : 'No agent you may instruct'}</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.role}, {a.branch_name})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Anything it should know (optional)</span>
          <textarea className="textarea" rows={3} value={note} maxLength={2000} placeholder="e.g. Use the September bank statement. The quotation is 12 months at RM1,850." onChange={(e) => setNote(e.target.value)} />
        </label>
        <ErrorNotice error={error} />
        <div className="od-form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!agentId || busy}>
            <RobotIcon size={16} aria-hidden="true" /> {busy ? 'Starting…' : 'Start'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------- One pack ----------

/** Items that are documents we write ourselves map to a starter template. */
const WRITABLE: { re: RegExp; pick: (t: DocTemplate) => boolean }[] = [
  { re: /cover(ing)? letter|surat iringan/i, pick: (t) => /^cover letter/i.test(t.name) },
  { re: /company profile|profil syarikat/i, pick: (t) => t.kind === 'profile' },
  { re: /quotation|sebut harga/i, pick: (t) => t.kind === 'quotation' },
  { re: /invoice|invois/i, pick: (t) => t.kind === 'invoice' },
  { re: /delivery order/i, pick: (t) => t.kind === 'delivery' },
  { re: /minutes/i, pick: (t) => t.kind === 'minutes' },
  { re: /proposal|scope of work|methodology/i, pick: (t) => t.kind === 'proposal' },
];

function templateFor(label: string, templates: DocTemplate[]): DocTemplate | undefined {
  const rule = WRITABLE.find((w) => w.re.test(label));
  return rule ? templates.find(rule.pick) : undefined;
}

function ItemRow({
  it,
  canWrite,
  onChange,
  onPickFile,
  onPickDoc,
  draftWith,
  onDraft,
  drafting,
}: {
  it: PackItem;
  canWrite: boolean;
  onChange: (p: Partial<PackItem> | null) => void;
  onPickFile: () => void;
  onPickDoc: () => void;
  draftWith?: DocTemplate;
  onDraft: () => void;
  drafting: boolean;
}) {
  const attached = it.file_name ?? it.document_title;
  const tone = it.status === 'ready' ? (it.expired ? 'crit' : 'ok') : it.status === 'waived' ? 'muted' : it.required ? 'warn' : 'muted';
  return (
    <li className="od-pack-item" data-status={it.status}>
      <span className="od-pack-mark" data-tone={tone} aria-hidden="true">
        {it.status === 'ready' ? (
          it.expired ? <WarningIcon size={20} weight="fill" /> : <CheckCircleIcon size={20} weight={it.auto ? 'regular' : 'fill'} />
        ) : it.status === 'waived' ? (
          <MinusCircleIcon size={20} />
        ) : (
          <CircleDashedIcon size={20} />
        )}
      </span>
      <div className="od-pack-text">
        <p className="od-pack-label">
          <span data-no-translate>{it.label}</span>
          {!it.required && <small className="muted"> optional</small>}
          <span className="od-sr">{it.status === 'ready' ? ' (ready)' : it.status === 'waived' ? ' (not needed)' : ' (missing)'}</span>
        </p>
        {it.hint && (
          <p className="small muted" data-no-translate>
            {it.hint}
          </p>
        )}
        {attached && (
          <p className="od-pack-attached small">
            {it.file_id ? <FolderOpenIcon size={14} aria-hidden="true" /> : <FileTextIcon size={14} aria-hidden="true" />}
            <a href={it.file_id ? libraryHref('f', it.file_id) : libraryHref('d', it.document_id ?? '')} data-no-translate>
              {attached}
            </a>
            {it.auto && (
              <span className="chip" data-tone="info">
                matched, confirm
              </span>
            )}
            {it.expired && (
              <span className="chip" data-tone="crit">
                expired
              </span>
            )}
          </p>
        )}
        {it.note && (it.auto || it.expired) && (
          <p className={it.expired ? 'small od-crit' : 'small muted'} data-no-translate>
            {it.note}
          </p>
        )}
      </div>
      {canWrite && (
        <div className="od-pack-actions">
          {it.auto && it.status === 'ready' && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange({ auto: false, note: '' })}>
              Confirm
            </button>
          )}
          {it.status === 'missing' && draftWith ? (
            <button type="button" className="btn btn-sm" disabled={drafting} title={`Start from the ${draftWith.name} template`} onClick={onDraft}>
              <FileTextIcon size={15} aria-hidden="true" /> {drafting ? 'Starting…' : 'Draft it'}
            </button>
          ) : it.status === 'missing' ? (
            <button type="button" className="btn btn-sm" onClick={onPickFile}>
              Add file
            </button>
          ) : null}
          <MenuButton
            label={`Options for ${it.label}`}
            items={[
              { label: 'Choose a file', icon: <FolderOpenIcon size={16} aria-hidden="true" />, onClick: onPickFile },
              { label: 'Choose a document', icon: <FileTextIcon size={16} aria-hidden="true" />, onClick: onPickDoc },
              {
                label: 'Clear',
                icon: <XIcon size={16} aria-hidden="true" />,
                hidden: !attached,
                onClick: () => onChange({ file_id: null, document_id: null, auto: false, note: '', status: 'missing' }),
              },
              {
                label: it.status === 'waived' ? 'Needed after all' : 'Not needed',
                icon: <MinusCircleIcon size={16} aria-hidden="true" />,
                onClick: () => onChange({ status: it.status === 'waived' ? 'missing' : 'waived' }),
              },
              { label: 'Remove from checklist', icon: <TrashIcon size={16} aria-hidden="true" />, danger: true, onClick: () => onChange(null) },
            ]}
          />
        </div>
      )}
    </li>
  );
}

function PackDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const me = useMe();
  const toast = useToast();
  const loaded = useLoad(() => docsApi.pack(id), [id]);
  const templates = useLoad(() => docsApi.templates(), []);
  const [pack, setPack] = useState<Pack | null>(null);
  const [fileFor, setFileFor] = useState<string | null>(null);
  const [docFor, setDocFor] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState('');
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canWrite = can(me.data, 'work.write');
  useEffect(() => {
    if (loaded.data) setPack(loaded.data);
  }, [loaded.data]);
  // The phone's Back returns to the list.
  const backRef = useRef(onBack);
  backRef.current = onBack;
  useEffect(() => holdBack(() => backRef.current()), []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async <T,>(what: string, fn: () => Promise<T>, done?: (r: T) => void) => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try {
      const r = await fn();
      done?.(r);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const update = (items: DraftItem[]) => act('update', () => docsApi.updatePack(id, { items }), setPack);

  if (loaded.error && !pack)
    return (
      <div className="od-stack">
        <button type="button" className="btn btn-ghost od-fit" onClick={onBack}>
          <ArrowLeftIcon size={16} aria-hidden="true" /> All packs
        </button>
        <ErrorNotice error={loaded.error} />
      </div>
    );
  if (!pack) return <div className="empty is-loading">Loading the pack…</div>;

  const change = (itemId: string, p: Partial<PackItem> | null) =>
    void update(itemsIn(p === null ? pack.items.filter((i) => i.id !== itemId) : pack.items.map((i) => (i.id === itemId ? { ...i, ...p } : i))));
  const missingAny = pack.items.some((i) => i.status === 'missing');
  const match = () =>
    act('match', () => docsApi.autoMatch(id), (r) => {
      setPack(r.pack);
      toast(r.matched ? (r.matched > 1 ? `Matched ${r.matched} items. Confirm each one.` : 'Matched 1 item. Confirm it.') : 'No good matches. Upload the missing files, or ask an agent.');
    });
  const compile = () =>
    act('compile', () => docsApi.compile(id), (r) => {
      setPack(r.pack);
      toast(`Compiled: ${r.pages} pages.`);
      setNotice(r.skipped.length ? `Left out: ${r.skipped.join('; ')}` : null);
    });
  const draft = (item: PackItem, template: DocTemplate) =>
    act(
      `draft:${item.id}`,
      async () => {
        const doc = await docsApi.createDocument({ template_id: template.id, branch_id: pack.branch_id, title: `${item.label} – ${pack.title}`.slice(0, 200) });
        const items = itemsIn(pack.items).map((i) => (i.id === item.id ? { ...i, document_id: doc.id, file_id: null, status: 'ready', auto: false, note: '' } : i));
        await docsApi.updatePack(id, { items });
        return doc;
      },
      (doc) => {
        toast(`${doc.title} started. Fill it in, then come back.`);
        openLibrary('d', doc.id);
      },
    );
  const p = pack.progress;
  const pct = pctOf(p);

  return (
    <div className="od-stack od-pack">
      <button type="button" className="btn btn-ghost od-fit" onClick={onBack}>
        <ArrowLeftIcon size={16} aria-hidden="true" /> All packs
      </button>
      <div className="od-pack-head">
        <div className="od-pack-titles">
          <h2 data-no-translate>{pack.title}</h2>
          <p className="small muted">
            {pack.branch_name && (
              <>
                <span data-no-translate>{pack.branch_name}</span> ·{' '}
              </>
            )}
            {p.total} items · updated {ago(pack.updated_at)}
          </p>
          {pack.description && (
            <p className="od-pack-about" data-no-translate>
              {pack.description}
            </p>
          )}
        </div>
        {canWrite && (
          <div className="od-pack-buttons">
            <button type="button" className="btn" disabled={!missingAny || !!busy} onClick={() => void match()}>
              <MagicWandIcon size={16} aria-hidden="true" /> {busy === 'match' ? 'Matching…' : 'Auto-fill from files'}
            </button>
            <button type="button" className="btn" onClick={() => setAsking(true)}>
              <RobotIcon size={16} aria-hidden="true" /> Ask an agent
            </button>
            <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void compile()}>
              <StackIcon size={16} aria-hidden="true" /> {busy === 'compile' ? 'Compiling…' : 'Compile PDF'}
            </button>
            <MenuButton label="More" items={[{ label: 'Delete pack', icon: <TrashIcon size={16} aria-hidden="true" />, danger: true, onClick: () => setRemoving(true) }]} />
          </div>
        )}
      </div>

      <section className="od-pack-progress">
        <div className="od-row">
          <span className="small muted od-grow">{p.missing ? (p.missing > 1 ? `${p.missing} required items missing` : '1 required item missing') : 'Everything required is ready'}</span>
          <span className="small">{pct}%</span>
        </div>
        <div className="od-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} data-done={!p.missing || undefined} />
        </div>
        {pack.compiled_file_id && (
          <div className="od-row">
            <span className="chip" data-tone={pack.status === 'compiled' ? 'ok' : 'warn'}>
              {pack.status === 'compiled' ? 'Compiled' : 'Changed since compiling'}
            </span>
            {pack.compiled_at && <span className="small muted">{ago(pack.compiled_at)}</span>}
            <a className="btn btn-sm" href={fileUrl(pack.compiled_file_id, true)} target="_blank" rel="noreferrer noopener">
              <FilePdfIcon size={15} aria-hidden="true" /> Open PDF
            </a>
            <a className="btn btn-sm btn-ghost" href={fileUrl(pack.compiled_file_id)} download>
              <DownloadSimpleIcon size={15} aria-hidden="true" /> Download
            </a>
          </div>
        )}
        {pack.task_id && <p className="small muted">An agent is preparing this pack as a task in the office.</p>}
      </section>
      {notice && (
        <div className="notice" data-tone="warn" role="status">
          {notice}
        </div>
      )}
      <ErrorNotice error={error} />

      <ul className="od-pack-items">
        {pack.items.map((it) => (
          <ItemRow
            key={it.id}
            it={it}
            canWrite={canWrite}
            onChange={(c) => change(it.id, c)}
            onPickFile={() => setFileFor(it.id)}
            onPickDoc={() => setDocFor(it.id)}
            draftWith={templateFor(it.label, templates.data ?? [])}
            drafting={busy === `draft:${it.id}`}
            onDraft={() => {
              const tpl = templateFor(it.label, templates.data ?? []);
              if (tpl) void draft(it, tpl);
            }}
          />
        ))}
        {!pack.items.length && <li className="od-pack-item muted">No items yet. Add what the submission needs.</li>}
        {canWrite && (
          <li className="od-pack-add">
            <form
              className="od-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (adding.trim()) {
                  void update([...itemsIn(pack.items), { label: adding.trim(), required: true }]);
                  setAdding('');
                }
              }}
            >
              <input className="input od-grow" value={adding} placeholder="Add an item to the checklist" aria-label="New item" onChange={(e) => setAdding(e.target.value)} />
              <button className="btn" disabled={!adding.trim() || !!busy}>
                <PlusIcon size={15} aria-hidden="true" /> Add
              </button>
            </form>
          </li>
        )}
      </ul>
      <p className="small muted">The office prepares the pack; a person checks it and submits it.</p>

      {fileFor && (
        <FilePickerDrawer
          title={`File for “${pack.items.find((i) => i.id === fileFor)?.label ?? ''}”`}
          branchId={pack.branch_id}
          onClose={() => setFileFor(null)}
          onPick={(f) => change(fileFor, { file_id: f.id, document_id: null, auto: false, note: '', status: 'ready' })}
        />
      )}
      {docFor && (
        <DocumentPickerDrawer
          branchId={pack.branch_id}
          onClose={() => setDocFor(null)}
          onPick={(d) => change(docFor, { document_id: d.id, file_id: null, auto: false, note: '', status: 'ready' })}
        />
      )}
      {asking && <AskAgentDrawer pack={pack} onClose={() => setAsking(false)} onDone={loaded.reload} />}
      {removing && (
        <Confirm
          title="Delete this pack?"
          body="The checklist goes; the files, documents and any compiled PDF stay."
          confirmLabel="Delete"
          danger
          run={async () => {
            await docsApi.deletePack(id);
            toast('Pack deleted.');
            onBack();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  );
}
