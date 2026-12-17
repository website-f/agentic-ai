/**
 * P153: the Library's AI SOPs tab, drawn by Prima from the Agentic Office's SOPs (the office's pages/sops.tsx,
 * ported). These are the written procedures the office's AI agents read before every step: for every company, one
 * company, one department, or only the agents they are attached to. An SOP the AI wrote from uploaded documents waits
 * as a draft until a person approves it. Not Prima's own "SOP & workflows" guide (views/Sop*.tsx).
 * Owners and admins (org.manage) write, change, approve and delete them; everyone else reads them.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckCircleIcon, FolderOpenIcon, PlusIcon } from '@phosphor-icons/react';
import { useApp } from '../../../App';
import type { OfficeCompany } from '../../../api/office';
import { DataTable, type DtColumn, type DtFilter } from '../../../DataTable';
import { Empty } from '../../../kit';
import { Drawer, ErrorNotice, useLoad, useToast } from '../../../ui';
import { docsApi, type AiSop, type SopScope } from '../../../api/office-docs';
import { Markdown } from './docs-markdown';
import { CompanyField, Confirm, LibLink, Seg, ago, can, errText, loadCompanies, useMe } from './docs-shared';

export const SOP_SCOPES: { value: SopScope; label: string; hint: string }[] = [
  { value: 'workspace', label: 'Every company', hint: 'Every agent in every company follows it.' },
  { value: 'branch', label: 'One company', hint: 'Every agent in that company.' },
  { value: 'department', label: 'One department', hint: 'Every agent in that department.' },
  { value: 'library', label: 'Attached to agents', hint: 'Only agents you attach it to, like a skill pack.' },
];
const SCOPE_ORDER: Record<SopScope, number> = { workspace: 0, branch: 1, department: 2, library: 3 };
const scopeKind = (s: SopScope) => SOP_SCOPES.find((x) => x.value === s)?.label ?? s;

const STARTER = `## Purpose
What this procedure is for, in one sentence.

## Steps
1. First step
2. Second step

## Rules
- Always ...
- Never ...

## Output
What the finished work must look like.`;

/** The SOPs that apply to a company: every company's, that company's and its departments', and the ones attached to
 * agents (the office's sopsForCompany). */
function sopsForCompany(sops: AiSop[], company: OfficeCompany | null): AiSop[] {
  if (!company) return sops;
  const depts = new Set(company.departments.map((d) => d.id));
  return sops.filter(
    (s) =>
      s.scope === 'workspace' ||
      s.scope === 'library' ||
      (s.scope === 'branch' && s.scope_id === company.id) ||
      (s.scope === 'department' && !!s.scope_id && depts.has(s.scope_id)),
  );
}

/** `sopId` opens that SOP (a link such as `#library/sop:<id>`, or a search result). */
export function LibrarySops(props: { sopId?: string } = {}) {
  const me = useMe();
  const { go } = useApp();
  const companies = useLoad(loadCompanies, []);
  const sops = useLoad(() => docsApi.sops(), []);
  const [openId, setOpenId] = useState<string | null>(props.sopId ?? null);
  useEffect(() => {
    if (props.sopId) setOpenId(props.sopId);
  }, [props.sopId]);
  const [creating, setCreating] = useState(0);
  const [companyId, setCompanyId] = useState('');
  const canManage = can(me.data, 'org.manage');
  const all = sops.data;
  const company = (companies.data ?? []).find((c) => c.id === companyId) ?? null;
  const list = useMemo(() => (all ? sopsForCompany(all, company) : null), [all, company]);
  const open = all?.find((s) => s.id === openId) ?? null;
  const drafts = (all ?? []).filter((s) => s.status === 'draft').length;
  // A link to an SOP that is gone (or not theirs to read) says so instead of doing nothing.
  const missing = !!openId && !!all && !open;

  const columns: DtColumn<AiSop>[] = [
    {
      id: 'title',
      label: 'SOP',
      value: (s) => s.title,
      phone: 'title',
      render: (s) => (
        <span className="od-row-tight">
          <b data-no-translate>{s.title}</b>
          {s.status === 'draft' && (
            <span className="chip" data-tone="warn">
              Draft
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'scope',
      label: 'Who follows it',
      value: (s) => `${SCOPE_ORDER[s.scope]} ${s.scope_label}`,
      exportValue: (s) => s.scope_label,
      render: (s) => (
        <span className="od-doc-cell-text">
          <span data-no-translate>{s.scope_label}</span>
          <small>{scopeKind(s.scope)}</small>
        </span>
      ),
    },
    { id: 'status', label: 'Status', value: (s) => (s.status === 'draft' ? 'Draft' : 'In use'), translate: true, hideBelow: 99999, phone: 'hidden' },
    { id: 'version', label: 'Version', value: (s) => s.version, sort: 'number', hideBelow: 1000, render: (s) => `v${s.version}` },
    { id: 'updated', label: 'Updated', value: (s) => s.updated_at, sort: 'date', render: (s) => <span className="muted">{ago(s.updated_at)}</span> },
  ];
  const filters: DtFilter<AiSop>[] = [
    { id: 'scope', label: 'Who follows it', value: (s) => s.scope, optionLabel: (v) => scopeKind(v as SopScope), allLabel: 'Every scope' },
  ];
  if (drafts)
    filters.push({
      id: 'status',
      label: 'Status',
      value: (s) => s.status ?? 'active',
      options: [
        { value: 'active', label: 'In use' },
        { value: 'draft', label: 'Drafts' },
      ],
      allLabel: 'All statuses',
    });
  const companyPick =
    (companies.data?.length ?? 0) > 1 ? (
      <div className="od-toolbar-pick">
        <CompanyField value={companyId} onChange={setCompanyId} companies={companies.data ?? []} allowNone="All companies" />
      </div>
    ) : null;

  return (
    <div className="od-stack">
      <div className="od-tab-head">
        <p className="muted od-tab-sub">The written procedures the office's AI agents read before every step, so they follow them without being reminded.</p>
        <div className="od-row-tight">
          <button type="button" className="btn btn-ghost" title="Upload documents in Files; the AI can write SOP drafts from them" onClick={() => go({ view: 'library' })}>
            <FolderOpenIcon size={16} aria-hidden="true" /> Upload in Files
          </button>
          {canManage && (
            <button type="button" className="btn btn-primary" onClick={() => setCreating((n) => n + 1)}>
              <PlusIcon size={16} weight="bold" aria-hidden="true" /> New AI SOP
            </button>
          )}
        </div>
      </div>
      {drafts > 0 && canManage && (
        <div className="od-banner" data-tone="warn">
          <p className="small">
            <b>{drafts === 1 ? '1 draft written by AI waits for approval.' : `${drafts} drafts written by AI wait for approval.`}</b> Agents do not follow a draft until someone approves it. Pick
            Drafts under Status to see them.
          </p>
        </div>
      )}
      {missing && (
        <div className="od-banner" data-tone="warn">
          <p className="small">That SOP is not here any more, or it is not yours to read.</p>
        </div>
      )}
      <DataTable
        label="AI SOPs"
        stateKey="library.aisops"
        rows={list}
        rowKey={(s) => s.id}
        columns={columns}
        filters={filters}
        defaults={{ sort: 'scope' }}
        searchText={(s) => s.scope_label}
        toolbar={companyPick}
        searchPlaceholder="Search AI SOPs"
        loading={sops.loading && !list}
        loadingWhat="AI SOPs"
        error={sops.error}
        recordName={(s) => s.title}
        onView={(s) => setOpenId(s.id)}
        viewLabel="Open"
        onDelete={
          canManage
            ? async (s) => {
                await docsApi.deleteSop(s.id);
                sops.reload();
              }
            : undefined
        }
        onDeleteMany={
          canManage
            ? async (rows) => {
                const r = await docsApi.bulkDelete({ sops: rows.map((s) => s.id) });
                sops.reload();
                const skipped = new Set(r.skipped.map((x) => x.id));
                return {
                  done: rows.filter((s) => !skipped.has(s.id)).map((s) => s.id),
                  failed: r.skipped.map((x) => ({ key: x.id, error: x.reason === 'not_found' ? 'Already gone.' : 'Not yours to delete.' })),
                };
              }
            : undefined
        }
        deleteNote="Agents stop following it at once and it is detached from every agent."
        exportName="ai-sops"
        empty={
          <Empty
            title="No AI SOPs yet."
            action={
              canManage ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreating((n) => n + 1)}>
                  <PlusIcon size={16} weight="bold" aria-hidden="true" /> Write the first one
                </button>
              ) : undefined
            }
          >
            Write down once how your company does things (month-end close, quotation checks, report formats) and every agent in scope follows it.
          </Empty>
        }
      />
      {open && <SopDrawer key={open.id + open.version} sop={open} canManage={canManage} onClose={() => setOpenId(null)} onSaved={sops.reload} />}
      {creating > 0 && <SopDrawer key={`new-${creating}`} sop={null} canManage={canManage} onClose={() => setCreating(0)} onSaved={sops.reload} />}
    </div>
  );
}

/** One AI SOP: read it, or (owners and admins) change, approve a draft, or delete it; or write a new one. */
export function SopDrawer({ sop, canManage, onClose, onSaved }: { sop: AiSop | null; canManage: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const companies = useLoad(loadCompanies, []);
  const [title, setTitle] = useState(sop?.title ?? '');
  const [scope, setScope] = useState<SopScope>(sop?.scope ?? 'department');
  const [scopeId, setScopeId] = useState(sop?.scope_id ?? '');
  const [body, setBody] = useState(sop?.body ?? STARTER);
  const [view, setView] = useState<'write' | 'preview'>(sop ? 'preview' : 'write');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const isDraft = sop?.status === 'draft';
  const needsTarget = !sop && (scope === 'branch' || scope === 'department') && !scopeId;
  const departments = (companies.data ?? []).flatMap((b) => b.departments.map((d) => ({ value: d.id, label: `${d.name}, ${b.name}` })));

  const run = async (status?: 'active') => {
    setBusy(true);
    setError(null);
    try {
      const s = sop
        ? await docsApi.updateSop(sop.id, { title: title.trim(), body, ...(status ? { status } : {}) })
        : await docsApi.createSop({ title: title.trim(), body, scope, scope_id: scope === 'branch' || scope === 'department' ? scopeId : null });
      toast(status ? 'Approved. Agents in scope follow it from their next step.' : sop ? (isDraft ? 'Draft saved.' : `Saved as version ${s.version}.`) : 'SOP created. Agents in scope follow it from their next step.');
      onSaved();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const sub = sop ? `${sop.scope_label} · version ${sop.version} · updated ${ago(sop.updated_at)}` : 'Agents read AI SOPs before every step.';
  return (
    <Drawer title={sop ? sop.title : 'New AI SOP'} sub={sub} onClose={() => !busy && onClose()}>
      <div className="od-stack">
        {isDraft && (
          <div className="od-banner" data-tone="warn">
            <p className="small">
              <b>Draft.</b> Written by AI from your documents. Agents do not see it until someone approves it. Check the steps, amounts and deadlines against the source first.
            </p>
          </div>
        )}
        {sop?.source_files?.length ? (
          <p className="small muted">
            Built from:{' '}
            {sop.source_files.map((f, i) => (
              <span key={f.id}>
                {i > 0 && ', '}
                <LibLink kind="f" id={f.id}>
                  <span data-no-translate>{f.name}</span>
                </LibLink>
              </span>
            ))}
          </p>
        ) : null}
        <label className="field">
          <span className="label">Title</span>
          <input className="input" value={title} disabled={!canManage} maxLength={160} placeholder="e.g. Month-end close" data-no-translate onChange={(e) => setTitle(e.target.value)} />
        </label>
        {!sop && (
          <fieldset className="od-fieldset">
            <legend className="label">Who follows it</legend>
            <div className="od-choices">
              {SOP_SCOPES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={scope === s.value ? 'od-choice is-on' : 'od-choice'}
                  aria-pressed={scope === s.value}
                  onClick={() => {
                    setScope(s.value);
                    setScopeId('');
                  }}
                >
                  <span className="od-choice-text">
                    <b>{s.label}</b>
                    <small>{s.hint}</small>
                  </span>
                  {scope === s.value && <CheckCircleIcon className="od-choice-tick" size={18} weight="fill" aria-hidden="true" />}
                </button>
              ))}
            </div>
            {scope === 'branch' && <CompanyField value={scopeId} onChange={setScopeId} companies={companies.data ?? []} />}
            {scope === 'department' && (
              <label className="field">
                <span className="label">Department</span>
                <select className="select" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                  <option value="">Pick a department</option>
                  {departments.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
        )}
        <div className="field">
          <div className="od-row">
            <span className="label od-grow">Procedure</span>
            {canManage && (
              <Seg<'write' | 'preview'>
                label="Editor view"
                value={view}
                onChange={setView}
                options={[
                  { value: 'write', label: 'Write' },
                  { value: 'preview', label: 'Preview' },
                ]}
              />
            )}
          </div>
          {view === 'write' && canManage ? (
            <textarea className="textarea od-doc-text" rows={18} value={body} maxLength={40000} aria-label="Procedure (Markdown)" data-no-translate onChange={(e) => setBody(e.target.value)} />
          ) : (
            <div className="od-md-box">
              <Markdown text={body || '_Empty_'} />
            </div>
          )}
          {canManage && <span className="small muted">Markdown: ## headings, - lists, 1. steps, **bold**, tables.</span>}
        </div>
        <ErrorNotice error={error} />
        {canManage && (
          <div className="od-form-actions">
            {sop && (
              <button type="button" className="btn btn-ghost od-danger-text" disabled={busy} onClick={() => setDeleting(true)}>
                Delete
              </button>
            )}
            <span className="od-grow" />
            {isDraft && view === 'preview' && (
              <button type="button" className="btn" onClick={() => setView('write')}>
                Edit before approving
              </button>
            )}
            <button type="button" className={isDraft ? 'btn' : 'btn btn-primary'} disabled={busy || !title.trim() || needsTarget} onClick={() => void run()}>
              {busy ? 'Saving…' : isDraft ? 'Save draft' : sop ? 'Save new version' : 'Create SOP'}
            </button>
            {isDraft && (
              <button type="button" className="btn btn-primary" disabled={busy || !title.trim()} onClick={() => void run('active')}>
                <CheckCircleIcon size={16} aria-hidden="true" /> Approve
              </button>
            )}
          </div>
        )}
      </div>
      {deleting && sop && (
        <Confirm
          title={
            <>
              Delete <q data-no-translate>{sop.title}</q>?
            </>
          }
          body="Agents stop following it at once and it is detached from every agent."
          confirmLabel="Delete SOP"
          danger
          run={async () => {
            await docsApi.deleteSop(sop.id);
            toast('SOP deleted.');
            onSaved();
            onClose();
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </Drawer>
  );
}
