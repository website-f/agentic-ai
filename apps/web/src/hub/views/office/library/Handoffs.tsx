/**
 * P154 (owner, 1 Dec 2026: "make sure we got all from agentic library side must have in the prima side. means fully
 * move"): the Library's "For other companies" tab, ported from the office (apps/web/src/pages/handoffs.tsx). Upload
 * files for other companies (several at once, each for one or more companies, a title typed or written by the AI when
 * it reads the file, and the task that asked for it), check each one (preview, fix the title or company) and approve it:
 * then it goes to that company's Library and leaves your list, keeping only a line under Handed over. People who head a
 * company (or its departments) see what came in for it under Received. The office decides every rule
 * (api/routers/handoffs.py); this screen only hides what it would refuse.
 *
 * P159: under Received, "Who reviews files for {company}" (ReviewersCard): the people a company's heads, managers, owners
 * or global admins pick to be told and to open what came in, like its heads.
 *
 * `LibraryHandoffs` is the tab; `useHandoffsAllowed()` says whether to show the tab (null while it is being worked out).
 */
import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ArrowSquareOutIcon,
  CheckIcon,
  FilePlusIcon,
  PencilSimpleIcon,
  SparkleIcon,
  TrashIcon,
  UploadSimpleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { Empty } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import {
  MAX_HANDOFF_COMPANIES,
  MAX_HANDOFF_MB,
  handoffFileUrl,
  handoffsApi,
  type Handoff,
  type PersonRef,
} from '../../../api/office-handoffs';
import { heldText } from '../../../api/office';
import { Confirm, Modal, MultiPick, Seg, errText, fileSize, loadMe, useCompanies } from './docs-shared';
import '../../../styles/office-handoffs.css';

type Tab = 'upload' | 'check' | 'done' | 'received';
type Company = { id: string; name: string };

/** Roles that receive files for their companies (the office's useLibraryTabs rule). */
const RECEIVING_ROLES = ['hod', 'group_hod', 'branch_manager', 'supervisor'];

/**
 * Whether this person has the "For other companies" tab: anyone whose reach is the whole group, and the people who head
 * a company or its departments (they receive); others once uploading for other companies is switched on for them.
 */
export function useHandoffsAllowed(): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const me = await loadMe();
        if (me.scope?.kind === 'all' || RECEIVING_ROLES.includes(me.role)) {
          if (live) setAllowed(true);
          return;
        }
        const t = await handoffsApi.targets();
        if (live) setAllowed(!!t.allowed);
      } catch {
        if (live) setAllowed(false);
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  return allowed;
}

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }) : '–';

export function LibraryHandoffs() {
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);
  const me = useLoad(loadMe, []);
  const targets = useLoad(() => handoffsApi.targets(), [version]);
  const mine = useLoad(() => handoffsApi.mine(), [version]);
  const incoming = useLoad(() => handoffsApi.incoming(), [version]);
  const [picked, setPicked] = useState<Tab | null>(null);

  const allowed = !!targets.data?.allowed;
  const pending = mine.data?.pending ?? [];
  const done = mine.data?.approved ?? [];
  const received = incoming.data ?? [];
  const companies = targets.data?.companies ?? [];
  const tabs: Tab[] = [
    ...(allowed ? (['upload'] as const) : []),
    ...(allowed || pending.length || done.length ? (['check', 'done'] as const) : []),
    ...(received.length || me.data?.scope?.kind === 'all' || !allowed || RECEIVING_ROLES.includes(me.data?.role ?? '') ? (['received'] as const) : []),
  ];
  const tab: Tab = picked && tabs.includes(picked) ? picked : (tabs[0] ?? 'received');
  const labels: Record<Tab, string> = { upload: 'Upload', check: 'To check', done: 'Handed over', received: 'Received' };
  const counts: Partial<Record<Tab, number>> = { check: pending.length, received: received.filter((x) => x.new).length };
  const firstLoad = (targets.loading && !targets.data) || (mine.loading && !mine.data) || (incoming.loading && !incoming.data);
  const failed = targets.error && mine.error && incoming.error;

  return (
    <div className="od-stack lho">
      <div className="od-tab-head">
        <p className="muted od-tab-sub">Files you upload for other companies wait for your check, then go to that company's Library. Files others send to the companies you head show under Received.</p>
      </div>
      {firstLoad ? (
        <div className="lho-skeletons" aria-busy="true" aria-label="Loading">
          {[0, 1, 2].map((i) => (
            <div key={i} className="lho-skeleton" />
          ))}
        </div>
      ) : failed ? (
        <div className="od-stack">
          <ErrorNotice error={targets.error} />
          <button type="button" className="btn od-fit" onClick={reload}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {tabs.length > 1 && (
            <Seg<Tab>
              label="For other companies"
              value={tab}
              onChange={setPicked}
              options={tabs.map((x) => ({ value: x, label: labels[x], ...(counts[x] ? { count: counts[x] } : {}) }))}
            />
          )}
          <ErrorNotice error={tab === 'received' ? incoming.error : tab === 'upload' ? targets.error : mine.error} />
          {tab === 'upload' && (
            <UploadPanel
              companies={companies}
              onDone={(all) => {
                reload();
                if (all) setPicked('check');
              }}
            />
          )}
          {tab === 'check' &&
            (pending.length ? (
              <div className="od-stack">
                <p className="muted small">Check each file, fix its title or company, then approve it. Once approved it goes to that company's Library and leaves this list.</p>
                <ul className="lho-cards">
                  {pending.map((h) => (
                    <CheckCard key={h.id} h={h} companies={companies} onChanged={reload} />
                  ))}
                </ul>
              </div>
            ) : (
              <Empty title="Nothing to check.">Files you upload for other companies wait here for your check.</Empty>
            ))}
          {tab === 'done' &&
            (done.length ? (
              <ul className="lho-done">
                {done.map((h) => (
                  <li key={h.id}>
                    <CheckIcon size={15} weight="bold" aria-hidden="true" />
                    <span className="lho-done-title" data-no-translate>
                      {h.title || h.file_name}
                    </span>
                    <span className="muted small">
                      <span data-no-translate>{h.company_name ?? ''}</span> · {when(h.approved_at ?? h.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="Nothing handed over yet.">Approved files are listed here as a record. The file itself is the other company's.</Empty>
            ))}
          {tab === 'received' &&
            (received.length ? (
              <ul className="lho-cards">
                {received.map((h) => (
                  <ReceivedCard key={h.id} h={h} />
                ))}
              </ul>
            ) : (
              <Empty title="Nothing received.">
                {allowed
                  ? 'Files others upload for the companies you head show here.'
                  : 'Files others upload for the companies you head show here. To upload files for other companies, ask your manager or an owner to switch it on for you.'}
              </Empty>
            ))}
          {tab === 'received' && <ReviewersCard />}
        </>
      )}
    </div>
  );
}

// ---------- Upload ----------

interface Pick {
  key: string;
  file: File;
  title: string;
  ai: boolean;
  companies: string[];
  error?: string;
}

function UploadPanel({ companies, onDone }: { companies: Company[]; onDone: (all: boolean) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [all, setAll] = useState<string[]>([]);
  const [task, setTask] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const tasks = useLoad(() => handoffsApi.myTasks().catch(() => ({ items: [] })), []);
  const options = [...companies].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.id, label: c.name }));

  const add = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const stamp = Date.now();
    setPicks((p) => [
      ...p,
      ...files.map((file, i) => ({
        key: `${stamp}-${i}-${file.name}`,
        file,
        title: '',
        ai: true,
        companies: [...all],
        error: file.size > MAX_HANDOFF_MB * 1024 * 1024 ? `Over ${MAX_HANDOFF_MB} MB: too big to upload.` : undefined,
      })),
    ]);
  };
  const set = (key: string, change: Partial<Pick>) => setPicks((p) => p.map((x) => (x.key === key ? { ...x, ...change } : x)));
  const tooBig = picks.some((p) => p.file.size > MAX_HANDOFF_MB * 1024 * 1024);
  const ready = picks.length > 0 && !tooBig && picks.every((p) => p.companies.length > 0 && (p.ai || p.title.trim()));
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(e.dataTransfer.files);
  };

  const send = async () => {
    setBusy(true);
    setSent(0);
    let ok = 0;
    const left: Pick[] = [];
    for (const p of picks) {
      try {
        await handoffsApi.upload(p.file, p.companies, p.ai ? '' : p.title, task || null);
        ok += 1;
        setSent(ok);
      } catch (e) {
        left.push({ ...p, error: errText(e) });
      }
    }
    setBusy(false);
    setPicks(left);
    if (ok) {
      toast(ok === 1 ? '1 file uploaded. Check it, then approve it.' : `${ok} files uploaded. Check them, then approve them.`);
      onDone(!left.length);
    }
  };

  if (!companies.length)
    return <Empty title="No companies to upload for.">Ask an owner which companies you may upload files for.</Empty>;

  return (
    <div className="od-stack">
      <div
        className="od-drop lho-drop"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <UploadSimpleIcon size={26} aria-hidden="true" />
        <b>Drop files here, or choose them</b>
        <small className="muted">Pick the companies each file is for. Each company's heads of department and reviewers are told who uploaded what. Up to {MAX_HANDOFF_MB} MB each.</small>
        <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>
          <FilePlusIcon size={16} aria-hidden="true" /> Choose files
        </button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {picks.length > 0 && (
        <section className="lho-panel" aria-label="Files to upload">
          <div className="lho-grid">
            <div>
              <MultiPick
                label="Companies for every file"
                value={all}
                max={MAX_HANDOFF_COMPANIES}
                onChange={(v) => {
                  setAll(v);
                  setPicks((p) => p.map((x) => ({ ...x, companies: v })));
                }}
                options={options}
                placeholder="Pick companies"
              />
              <small className="muted">Sets every file below; change one file's companies after.</small>
            </div>
            <label className="field">
              <span className="label">Task that asked for it (optional)</span>
              <SearchSelect
                value={task}
                onChange={setTask}
                aria-label="Task that asked for it (optional)"
                options={[{ value: '', label: 'No task' }, ...(tasks.data?.items ?? []).map((x) => ({ value: x.id, label: x.title }))]}
              />
            </label>
          </div>
          <ul className="lho-picks">
            {picks.map((p) => (
              <li key={p.key} data-error={p.error ? true : undefined}>
                <div className="lho-pick-head">
                  <div className="lho-pick-name">
                    <b data-no-translate>{p.file.name}</b>
                    <small className="muted">{fileSize(p.file.size)}</small>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost od-icon-btn"
                    disabled={busy}
                    aria-label={`Remove ${p.file.name}`}
                    title="Remove"
                    onClick={() => setPicks((x) => x.filter((y) => y.key !== p.key))}
                  >
                    <XIcon size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="lho-grid">
                  <div className="field">
                    <span className="label">Title</span>
                    <input
                      className="input"
                      value={p.ai ? '' : p.title}
                      disabled={p.ai || busy}
                      maxLength={200}
                      aria-label="Title"
                      placeholder={p.ai ? 'The AI writes it when it reads the file' : 'Type a title'}
                      onChange={(e) => set(p.key, { title: e.target.value })}
                    />
                    <label className="lho-check">
                      <input type="checkbox" checked={p.ai} disabled={busy} onChange={(e) => set(p.key, { ai: e.target.checked })} />
                      <SparkleIcon size={14} aria-hidden="true" /> Let AI describe it
                    </label>
                  </div>
                  <MultiPick
                    label="For"
                    value={p.companies}
                    max={MAX_HANDOFF_COMPANIES}
                    onChange={(v) => set(p.key, { companies: v })}
                    options={options}
                    placeholder="Pick companies"
                  />
                </div>
                {p.error && (
                  <p className="small od-crit" role="alert">
                    {p.error}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="lho-actions">
            <button type="button" className="btn btn-primary" disabled={!ready || busy} aria-busy={busy || undefined} onClick={() => void send()}>
              <UploadSimpleIcon size={16} aria-hidden="true" />{' '}
              {busy ? `Uploading ${sent + 1} of ${picks.length}…` : picks.length === 1 ? 'Upload 1 file' : `Upload ${picks.length} files`}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setPicks([])}>
              Clear
            </button>
            {!ready && !busy && (
              <small className="muted">{tooBig ? `Remove the files over ${MAX_HANDOFF_MB} MB first.` : 'Each file needs a company, and a title or Let AI describe it.'}</small>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------- To check ----------

function CheckCard({ h, companies, onChanged }: { h: Handoff; companies: Company[]; onChanged: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      await handoffsApi.approve(h.id);
      toast(`Handed over to ${h.company_name ?? 'the company'}.`);
      onChanged();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="lho-card">
      <div className="lho-card-head">
        <div className="lho-card-title">
          <b data-no-translate>{h.title || h.file_name}</b>
          <small className="muted">
            <span data-no-translate>{h.file_name}</span>
            {h.size ? ` · ${fileSize(h.size)}` : ''}
          </small>
        </div>
        <span className="lho-chips">
          <span className="chip" data-tone="info">
            {h.company_name ? <span data-no-translate>{h.company_name}</span> : 'No company'}
          </span>
          {h.reading && (
            <span className="chip" data-tone="warn">
              Reading…
            </span>
          )}
          {!h.typed_title && (
            <span className="chip" data-tone="neutral">
              <SparkleIcon size={11} aria-hidden="true" /> Title by AI
            </span>
          )}
        </span>
      </div>
      {h.summary && (
        <p className="small muted lho-summary" data-no-translate>
          {h.summary}
        </p>
      )}
      <dl className="lho-facts">
        {h.task_title && (
          <>
            <dt>Task</dt>
            <dd data-no-translate>{h.task_title}</dd>
          </>
        )}
        <dt>Uploaded</dt>
        <dd>{when(h.created_at)}</dd>
      </dl>
      <div className="lho-actions">
        <a className="btn btn-sm" href={handoffFileUrl(h.id)} target="_blank" rel="noreferrer">
          <ArrowSquareOutIcon size={14} aria-hidden="true" /> Preview
        </a>
        <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
          <PencilSimpleIcon size={14} aria-hidden="true" /> Edit
        </button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void approve()}>
          <CheckIcon size={14} weight="bold" aria-hidden="true" /> {busy ? 'Approving…' : 'Approve'}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRemoving(true)}>
          <TrashIcon size={14} aria-hidden="true" /> Take back
        </button>
      </div>
      <ErrorNotice error={error} />
      {editing && <EditModal h={h} companies={companies} onClose={() => setEditing(false)} onSaved={onChanged} />}
      {removing && (
        <Confirm
          title={`Take back ${h.file_name}?`}
          body={`The file is removed from ${h.company_name ?? 'that company'}. Nobody there has it in their Library yet.`}
          confirmLabel="Take back"
          danger
          run={async () => {
            await handoffsApi.takeBack(h.id);
            toast('Taken back.');
            onChanged();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </li>
  );
}

function EditModal({ h, companies, onClose, onSaved }: { h: Handoff; companies: Company[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState(h.title);
  const [company, setCompany] = useState(h.company_id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = [...companies].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.id, label: c.name }));
  if (h.company_id && !options.some((o) => o.value === h.company_id)) options.unshift({ value: h.company_id, label: h.company_name ?? 'This company' });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await handoffsApi.edit(h.id, {
        ...(title.trim() !== h.title ? { title: title.trim() } : {}),
        ...(company !== h.company_id ? { company_id: company } : {}),
      });
      toast('Saved.');
      onSaved();
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Edit ${h.file_name}`}
      onClose={() => !busy && onClose()}
      actions={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !title.trim() || !company} aria-busy={busy || undefined} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="od-stack">
        <p className="muted small">A new company's heads of department are told about it.</p>
        <label className="field">
          <span className="label">Title</span>
          <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">For</span>
          <SearchSelect value={company} onChange={setCompany} options={options} aria-label="Company" placeholder="Pick a company" />
        </label>
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

// ---------- Received ----------

function ReceivedCard({ h }: { h: Handoff }) {
  return (
    <li className="lho-card" data-new={h.new || undefined}>
      <div className="lho-card-head">
        <div className="lho-card-title">
          <b data-no-translate>{h.title || h.file_name}</b>
          <small className="muted" data-no-translate>
            {h.file_name}
          </small>
        </div>
        <span className="lho-chips">
          {h.new && (
            <span className="chip" data-tone="ok">
              New
            </span>
          )}
          <span className="chip" data-tone="info">
            {h.company_name ? <span data-no-translate>{h.company_name}</span> : 'No company'}
          </span>
          {h.status === 'pending' ? (
            <span className="chip" data-tone="warn">
              Waiting for the uploader's check
            </span>
          ) : (
            <span className="chip" data-tone="ok">
              In the Library
            </span>
          )}
        </span>
      </div>
      {h.summary && (
        <p className="small muted lho-summary" data-no-translate>
          {h.summary}
        </p>
      )}
      <dl className="lho-facts">
        <dt>Uploaded by</dt>
        <dd>
          {h.uploader_name ? <span data-no-translate>{h.uploader_name}</span> : 'Someone who left'} · {when(h.created_at)}
        </dd>
      </dl>
      {h.file_id && (
        <div className="lho-actions">
          <a className="btn btn-sm" href={handoffFileUrl(h.id)} target="_blank" rel="noreferrer">
            <ArrowSquareOutIcon size={14} aria-hidden="true" /> Open
          </a>
        </div>
      )}
    </li>
  );
}

// ---------- P159: who reviews files for a company ----------

/** Roles that choose reviewers for any company (the office: org/handoff_reviewers.may_choose; IT support asks). */
const CHOOSE_ANY = ['owner', 'admin', 'it_support'];

/**
 * P159 (owner, 2 Dec 2026: "their HOD can add members to receive those notifications to review the uploaded files as
 * well. We global admins also can do this"): "Who reviews files for {company}". The heads, managers and group HODs of a
 * company pick people who work in it; owners and global admins any company. Reviewers are told with the heads when
 * files are uploaded for the company and can open them under Received. Hidden for people who choose for no company.
 */
function ReviewersCard() {
  const me = useLoad(loadMe, []);
  const companies = useCompanies();
  const any = CHOOSE_ANY.includes(me.data?.role ?? '');
  const all = companies.data ?? [];
  // Which companies this person chooses for: everything for owners and admins; else the ones the office answers for.
  const mine = useLoad(async () => {
    if (!me.data || !companies.data) return [] as Company[];
    if (any) return companies.data.map((c) => ({ id: c.id, name: c.name }));
    const probe = companies.data.slice(0, 12);
    const ok = await Promise.all(probe.map((c) => handoffsApi.reviewers(c.id).then(() => true, () => false)));
    return probe.filter((_, i) => ok[i]).map((c) => ({ id: c.id, name: c.name }));
  }, [me.data?.user.id, all.length, any]);
  const choices = mine.data ?? [];
  const [picked, setPicked] = useState('');
  const company = choices.find((c) => c.id === picked) ?? choices[0] ?? null;
  if (!company) return null;
  return (
    <section className="lho-panel lho-reviewers" aria-labelledby="lho-reviewers-title">
      <h3 id="lho-reviewers-title" className="lho-reviewers-title">
        Who reviews files for <span data-no-translate>{company.name}</span>
      </h3>
      <p className="muted small">They are told when someone uploads files for this company, as its heads are, and can open them under Received.</p>
      {choices.length > 1 && (
        <label className="field">
          <span className="label">Company</span>
          <SearchSelect value={company.id} onChange={(v) => v && setPicked(v)} aria-label="Company" options={choices.map((c) => ({ value: c.id, label: c.name }))} clearable={false} />
        </label>
      )}
      <ReviewersEditor key={company.id} companyId={company.id} />
    </section>
  );
}

function ReviewersEditor({ companyId }: { companyId: string }) {
  const toast = useToast();
  const data = useLoad(() => handoffsApi.reviewers(companyId), [companyId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = data.data;
  if (data.error) return <ErrorNotice error={data.error} />;
  if (!d) return <div className="lho-skeleton" aria-busy="true" />;
  const value = d.reviewers.map((p) => p.user_id);
  const label = (p: PersonRef) => (p.name ? `${p.name} (${p.email})` : p.email);
  const save = async (next: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const r = await handoffsApi.setReviewers(companyId, next);
      const held = heldText(r);
      toast(held ?? (next.length > value.length ? 'Added. They are told about the next files uploaded for this company.' : 'Removed.'));
      if (!held) data.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="od-stack">
      {d.told.length > 0 && (
        <p className="small">
          <span className="muted">Always told: </span>
          <span data-no-translate>{d.told.map((p) => p.name || p.email).join(', ')}</span>
        </p>
      )}
      <fieldset className="lho-reviewers-pick" disabled={busy}>
        <MultiPick
          label="Reviewers"
          value={value}
          onChange={(v) => void save(v)}
          options={d.members.map((p) => ({ value: p.user_id, label: label(p) }))}
          placeholder="Add a person who works here"
          max={50}
        />
      </fieldset>
      {!value.length && <p className="muted small">No reviewers yet: only the people above are told.</p>}
      <ErrorNotice error={error} />
    </div>
  );
}
