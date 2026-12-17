/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima ... like inside prima directly"): the Library's
 * Documents tab, drawn by Prima from the Agentic Office's documents (the office's documents/documents.tsx, ported).
 * Quotations, invoices, letters and proposals made by people or by AI agents: tiles by status, a searchable table, the
 * review queue of what agents made (approve, or send back with a note), a new document (AI, blank or a template) and
 * one document opened full width (docs-editor.tsx). Nothing is copied into Prima: the office keeps every document and
 * checks every change again.
 *
 * `docId` opens that document (the Library's address `#library/d:<id>`); `reviewOnly` shows only the review queue.
 *
 * P171 (Fitri, 2 Dec 2026: "why is it not in the Documents tab?"): "Link SharePoint or OneDrive" beside New document
 * opens the SharePoint and OneDrive card (Linked.tsx) with the folders already linked.
 */
import { useEffect, useState } from 'react';
import {
  ArrowCounterClockwiseIcon,
  FlowArrowIcon,
  ListChecksIcon,
  EyeIcon,
  PencilSimpleLineIcon,
  PlusIcon,
  SealCheckIcon,
  SparkleIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { DataTable, useTableState, type DtColumn } from '../../../DataTable';
import { SearchSelect } from '../../../SearchSelect';
import { Empty, Stat, Stats } from '../../../kit';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import { docOrigin, docsApi, type DocStatus, type DocSummary } from '../../../api/office-docs';
import { DocView, SendBackModal } from './docs-editor';
import { NewDocumentDrawer } from './docs-new';
import { ChecksChip, CompanyField, DocStatusChip, KindTile, STATUS_TEXT, Seg, ago, can, errText, loadCompanies, useMe } from './docs-shared';
import { LinkedButton } from './Linked';

type View = 'all' | 'review';
type StatusPick = DocStatus | 'fix' | '';

/** A list the office pages with a cursor, with "Load more". */
function usePaged(fetch: (cursor: string | null) => Promise<{ rows: DocSummary[]; total: number | null; next: string | null }>, deps: unknown[]) {
  const first = useLoad(() => fetch(null), deps);
  const [more, setMore] = useState<{ rows: DocSummary[]; next: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  useEffect(() => setMore(null), [first.data]);
  const next = more ? more.next : (first.data?.next ?? null);
  const rows = first.data ? [...first.data.rows, ...(more?.rows ?? [])] : null;
  const loadMore = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const r = await fetch(next);
      setMore((m) => ({ rows: [...(m?.rows ?? []), ...r.rows], next: r.next }));
    } catch (e) {
      setMoreError(errText(e));
    } finally {
      setLoadingMore(false);
    }
  };
  return { rows, total: first.data?.total ?? null, next, loadMore, loadingMore, error: first.error ?? moreError, loading: first.loading, reload: first.reload };
}

export function LibraryDocuments(props: { docId?: string; reviewOnly?: boolean }) {
  const { docId, reviewOnly } = props;
  const [open, setOpen] = useState<string | null>(docId ?? null);
  useEffect(() => {
    if (docId) setOpen(docId);
  }, [docId]);
  const [tick, setTick] = useState(0);
  if (open)
    return (
      <DocView
        key={open}
        id={open}
        onBack={() => {
          setOpen(null);
          setTick((t) => t + 1);
        }}
      />
    );
  return <DocumentList key={tick} reviewOnly={!!reviewOnly} onOpen={setOpen} />;
}

/** P154: the office's links from a document to the task or workflow run it came from (the office's own pages). */
function WorkLinks({ d }: { d: DocSummary }) {
  if (!d.task_id && !d.workflow_run_id) return null;
  return (
    <span className="od-work-links small" data-no-row-click>
      {d.task_id && (
        <a href={`/tasks?task=${encodeURIComponent(d.task_id)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          <ListChecksIcon size={13} aria-hidden="true" />{' '}
          {d.task_title ? (
            <>
              Task: <span data-no-translate>{d.task_title}</span>
            </>
          ) : (
            'Open the task'
          )}
        </a>
      )}
      {d.workflow_run_id && (
        <a href={`/workflows?run=${encodeURIComponent(d.workflow_run_id)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          <FlowArrowIcon size={13} aria-hidden="true" />{' '}
          {d.workflow_run_title ? (
            <>
              Workflow: <span data-no-translate>{d.workflow_run_title}</span>
            </>
          ) : (
            'Open the workflow run'
          )}
        </a>
      )}
    </span>
  );
}

/** The table's search, sent to the office once typing pauses (it searches every document's title and number). */
function useServerQuery(q: string): string {
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const v = q.trim();
    const t = setTimeout(() => setAsked(v.length >= 2 ? v : ''), 350);
    return () => clearTimeout(t);
  }, [q]);
  return asked;
}

function DocumentList({ reviewOnly, onOpen }: { reviewOnly: boolean; onOpen: (id: string) => void }) {
  const me = useMe();
  const companies = useLoad(loadCompanies, []);
  const agentsAll = useLoad(() => docsApi.agents().catch(() => []), []);
  const [agentId, setAgentId] = useState('');
  const listControl = useTableState('library.documents');
  const queueControl = useTableState('library.documents.review');
  const [view, setView] = useState<View>(reviewOnly ? 'review' : 'all');
  const [status, setStatus] = useState<StatusPick>('');
  const [origin, setOrigin] = useState<'' | 'agent' | 'person'>('');
  const [branch, setBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  const canWrite = can(me.data, 'work.write');
  const canApprove = can(me.data, 'approvals.decide');
  const shownView: View = reviewOnly ? 'review' : view;
  // Agents of the company picked (not their helper copies); picking one means "made by AI".
  const agents = (agentsAll.data ?? []).filter((a) => !a.clone_of && (!branch || a.branch_id === branch));
  const agent = agents.some((a) => a.id === agentId) ? agentId : '';
  const who: '' | 'agent' | 'person' = agent ? 'agent' : origin;
  // The search goes to the office too, so documents on pages not loaded yet are found (the table filters what it has).
  const q = useServerQuery(listControl.state.q);

  const stats = useLoad(
    () => docsApi.documentStats({ branchId: branch || undefined, origin: who || undefined, agentId: agent || undefined, q: q || undefined }),
    [branch, who, agent, q, version],
  );
  const list = usePaged(
    (cursor) =>
      shownView === 'all'
        ? docsApi.documents({
            status: status === 'fix' ? '' : status,
            fix: status === 'fix',
            branchId: branch || undefined,
            origin: who,
            agentId: agent || undefined,
            q,
            cursor,
          })
        : Promise.resolve({ rows: [], total: 0, next: null }),
    [shownView, status, branch, who, agent, q, version],
  );
  const queue = usePaged(
    (cursor) =>
      shownView === 'review'
        ? docsApi.reviewQueue({ branchId: branch || undefined, agentId: agent || undefined, cursor })
        : Promise.resolve({ rows: [], total: 0, next: null }),
    [shownView, branch, agent, version],
  );
  const refresh = () => setVersion((v) => v + 1);
  const s = stats.data;
  const waiting = s?.ai_waiting ?? 0;
  const toggle = (x: StatusPick) => setStatus((cur) => (cur === x ? '' : x));

  const docCol: DtColumn<DocSummary> = {
    id: 'title',
    label: 'Document',
    value: (d) => d.title,
    phone: 'title',
    render: (d) => (
      <span className="od-doc-cell">
        <KindTile kind={d.kind} size="sm" />
        <span className="od-doc-cell-text">
          <b data-no-translate>{d.title}</b>
          {d.number && (
            <small className="od-mono" data-no-translate>
              {d.number}
            </small>
          )}
        </span>
      </span>
    ),
  };
  const madeBy: DtColumn<DocSummary> = {
    id: 'by',
    label: 'Made by',
    value: (d) => (docOrigin(d) === 'agent' ? (d.agent_name ?? 'AI agent') : (d.created_by_name ?? null)),
    render: (d) =>
      docOrigin(d) === 'agent' ? (
        <span className="od-agent">
          <SparkleIcon size={14} weight="fill" aria-hidden="true" style={d.agent_color ? { color: d.agent_color } : undefined} />
          <span data-no-translate>{d.agent_name ?? 'AI agent'}</span>
        </span>
      ) : d.created_by_name ? (
        <span data-no-translate>{d.created_by_name}</span>
      ) : (
        <span className="muted">–</span>
      ),
  };
  const company: DtColumn<DocSummary> = {
    id: 'company',
    label: 'Company',
    value: (d) => d.branch_name,
    hideBelow: 1100,
    render: (d) => (d.branch_name ? <span data-no-translate>{d.branch_name}</span> : <span className="muted">–</span>),
  };
  const checks: DtColumn<DocSummary> = {
    id: 'checks',
    label: 'Checks',
    value: (d) => (d.errors ? `${d.errors} to fix` : d.warnings ? `${d.warnings} to check` : null),
    sort: false,
    hideBelow: 1000,
    render: (d) => <ChecksChip d={d} />,
  };
  const updated: DtColumn<DocSummary> = {
    id: 'updated',
    label: 'Updated',
    value: (d) => d.updated_at,
    sort: 'date',
    render: (d) => (
      <time className="muted" dateTime={d.updated_at}>
        {ago(d.updated_at)}
      </time>
    ),
  };
  const columns: DtColumn<DocSummary>[] = [
    docCol,
    { id: 'number', label: 'Number', value: (d) => d.number || null, phone: 'hidden', hideBelow: 99999 },
    madeBy,
    { id: 'template', label: 'Template', value: (d) => d.template_name ?? 'Free-form', hideBelow: 1300, render: (d) => (d.template_name ? <span data-no-translate>{d.template_name}</span> : <span className="muted">Free-form</span>) },
    company,
    checks,
    { id: 'status', label: 'Status', value: (d) => (d.review_status === 'sent_back' ? 'Sent back' : STATUS_TEXT[d.status]), translate: true, render: (d) => <DocStatusChip d={d} /> },
    updated,
  ];
  const queueColumns: DtColumn<DocSummary>[] = [
    {
      ...docCol,
      render: (d) => (
        <span className="od-stack-tight">
          {docCol.render!(d)}
          {(d.task_id || d.workflow_run_id || d.review_note) && (
            <span className="od-queue-note small muted">
              <WorkLinks d={d} />
              {d.review_note && (
                <span>
                  <ArrowCounterClockwiseIcon size={12} aria-hidden="true" /> Revised after: <span data-no-translate>{d.review_note}</span>
                </span>
              )}
            </span>
          )}
        </span>
      ),
    },
    madeBy,
    company,
    checks,
    updated,
  ];

  const companyPick = (
    <>
      {(companies.data?.length ?? 0) > 1 && (
        <div className="od-toolbar-pick">
          <CompanyField
            value={branch}
            onChange={(v) => {
              setBranch(v);
              setAgentId('');
            }}
            companies={companies.data ?? []}
            allowNone="All companies"
          />
        </div>
      )}
      {agents.length > 0 && (
        <div className="od-toolbar-pick">
          <div className="field">
            <span className="label">Agent</span>
            <SearchSelect
              value={agent}
              onChange={(v) => {
                setAgentId(v);
                if (v) setOrigin('agent');
              }}
              options={[{ value: '', label: 'Any agent' }, ...agents.map((a) => ({ value: a.id, label: a.name }))]}
              aria-label="Agent"
            />
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="od-stack">
      <div className="od-tab-head">
        {!reviewOnly ? (
          <Seg<View>
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'all', label: 'All documents', ...(s ? { count: s.total } : {}) },
              { value: 'review', label: 'Review what AI made', count: waiting },
            ]}
          />
        ) : (
          <span />
        )}
        <span className="od-row-tight od-tab-head-actions">
          {!reviewOnly && <LinkedButton />}
          {canWrite && (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <PlusIcon size={16} weight="bold" aria-hidden="true" /> New document
            </button>
          )}
        </span>
      </div>

      {shownView === 'all' ? (
        <>
          <Stats>
            <Stat label="In review" value={s ? s.review : '…'} tone="info" icon={<EyeIcon size={18} />} note="Waiting for a person" onClick={() => toggle('review')} />
            <Stat label="Drafts" value={s ? s.draft : '…'} icon={<PencilSimpleLineIcon size={18} />} note="Still being written" onClick={() => toggle('draft')} />
            <Stat label="Approved" value={s ? s.approved : '…'} tone="ok" icon={<SealCheckIcon size={18} />} note="Ready to send" onClick={() => toggle('approved')} />
            <Stat
              label="Needs fixing"
              value={s ? s.fix : '…'}
              tone={s?.fix ? 'crit' : undefined}
              icon={<WarningCircleIcon size={18} />}
              note={s && !s.fix_complete ? 'In the latest 300' : 'Failed a check'}
              onClick={() => toggle('fix')}
            />
          </Stats>
          <div className="od-filters">
            <Seg<StatusPick | 'all'>
              label="Status"
              value={status || 'all'}
              onChange={(v) => setStatus(v === 'all' ? '' : v)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'review', label: 'In review' },
                { value: 'draft', label: 'Drafts' },
                { value: 'approved', label: 'Approved' },
                { value: 'fix', label: 'Needs fixing' },
              ]}
            />
            <Seg<'' | 'agent' | 'person'>
              label="Made by"
              value={who}
              onChange={(v) => {
                setOrigin(v);
                if (v !== 'agent') setAgentId('');
              }}
              options={[
                { value: '', label: 'Anyone' },
                { value: 'agent', label: 'Made by AI', ...(s?.agent !== undefined ? { count: s.agent } : {}) },
                { value: 'person', label: 'Made by people', ...(s?.person !== undefined ? { count: s.person } : {}) },
              ]}
            />
          </div>
          <DataTable
            label="Documents"
            stateKey="library.documents"
            rows={list.rows}
            rowKey={(d) => d.id}
            columns={columns}
            searchPlaceholder="Search title or number"
            control={listControl}
            toolbar={companyPick}
            loading={list.loading && !list.rows}
            loadingWhat="documents"
            error={list.error}
            recordName={(d) => d.title}
            onView={(d) => onOpen(d.id)}
            viewLabel="Open"
            exportName="documents"
            empty={
              <Empty
                title={status || who || branch || q ? 'No documents match.' : 'No documents yet.'}
                action={
                  canWrite && !status && !who && !q ? (
                    <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                      <PlusIcon size={16} weight="bold" aria-hidden="true" /> New document
                    </button>
                  ) : undefined
                }
              >
                Start from a template (quotation, invoice, letter, proposal), let AI write a draft from a description, or ask an agent to prepare one.
              </Empty>
            }
          />
          {list.next && (
            <button type="button" className="btn od-fit od-center" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
              {list.loadingMore ? 'Loading…' : 'Load older documents'}
            </button>
          )}
        </>
      ) : (
        <>
          <div className="od-banner" data-tone="info">
            <p>
              <b>{waiting === 1 ? '1 document from AI agents waits for you' : `${waiting} documents from AI agents wait for you`}</b>
            </p>
            <p className="small muted">
              Agents draft; a person decides. Approve to lock it, or send it back with a note and the agent revises it. Nothing goes out until a person approves.
            </p>
          </div>
          <DataTable
            label="Documents waiting for review"
            stateKey="library.documents.review"
            rows={queue.rows}
            rowKey={(d) => d.id}
            columns={queueColumns}
            searchPlaceholder="Search title or number"
            control={queueControl}
            toolbar={companyPick}
            loading={queue.loading && !queue.rows}
            loadingWhat="the review queue"
            error={queue.error}
            recordName={(d) => d.title}
            onView={(d) => onOpen(d.id)}
            viewLabel="Open"
            rowEnd={(d) => <ReviewActions d={d} canApprove={canApprove} canWrite={canWrite} onOpen={() => onOpen(d.id)} onDone={refresh} />}
            exportName="documents-for-review"
            empty={<Empty title="Nothing from AI waits for review.">When an agent drafts a quotation, a letter or an order, it shows here for a person to approve or send back.</Empty>}
          />
          {queue.next && (
            <button type="button" className="btn od-fit od-center" disabled={queue.loadingMore} onClick={() => void queue.loadMore()}>
              {queue.loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
      <ErrorNotice error={stats.error && !list.error ? stats.error : null} />
      {creating && <NewDocumentDrawer branchId={branch || null} onClose={() => setCreating(false)} onCreated={onOpen} />}
    </div>
  );
}

/** Approve (locks it) or send back with a note, for one document an agent made. */
function ReviewActions({ d, canApprove, canWrite, onOpen, onDone }: { d: DocSummary; canApprove: boolean; canWrite: boolean; onOpen: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      await docsApi.approve(d.id);
      toast('Approved. It is locked now.');
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="od-review-actions" data-no-row-click>
      {canApprove && d.status !== 'approved' && (
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || d.errors > 0} title={d.errors ? 'Fix the checks first' : undefined} onClick={() => void approve()}>
          <SealCheckIcon size={15} aria-hidden="true" /> {busy ? 'Approving…' : 'Approve'}
        </button>
      )}
      {canWrite && docOrigin(d) === 'agent' && d.status !== 'approved' && d.review_status !== 'sent_back' && (
        <button type="button" className="btn btn-sm" onClick={() => setSending(true)}>
          <ArrowCounterClockwiseIcon size={15} aria-hidden="true" /> Send back
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onOpen}>
        Open
      </button>
      {error && (
        <span className="small od-crit" role="alert">
          {error}
        </span>
      )}
      {sending && <SendBackModal docId={d.id} title={d.title} onClose={() => setSending(false)} onDone={onDone} />}
    </span>
  );
}
