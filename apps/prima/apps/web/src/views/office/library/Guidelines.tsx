/**
 * P153: the Library's Guidelines tab, drawn by Prima from the Agentic Office's knowledge library (the office's
 * pages/library.tsx, ported). Guidelines are files (policies, manuals, price rules) the office's AI agents search and
 * cite by page, listed with the AI SOPs: add files for the whole office, a company or a department (uploaded to the
 * office's file store, then put in the library), try a search the way an agent would, restrict a file to its
 * department, take one out (the file is kept), delete many, and index again. The office checks every change.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { ArrowClockwiseIcon, BookOpenIcon, FolderOpenIcon, LockSimpleIcon, LockSimpleOpenIcon, MagnifyingGlassIcon, QuotesIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { DataTable, type DtColumn, type DtFilter } from '../../../DataTable';
import { Card, Empty, Stat, Stats } from '../../../kit';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import type { OfficeCompany, OfficeMe } from '../../../api/office';
import { MAX_UPLOAD_MB, docsApi, uploadOfficeFile, type LibraryPassage, type LibraryScopeIn, type LibrarySource, type LibraryStatus } from '../../../api/office-docs';
import { SopDrawer } from './Sops';
import { Confirm, FileTile, LibLink, MultiPick, ago, can, errText, loadCompanies, useLibraryGo, useMe } from './docs-shared';
import { LinkedSources } from './Linked';

const STATUS: Record<LibraryStatus, { label: string; tone: 'ok' | 'warn' | 'crit' | 'info' | 'neutral' }> = {
  indexed: { label: 'Indexed', tone: 'ok' },
  reading: { label: 'Reading…', tone: 'info' },
  not_indexed: { label: 'Not indexed yet', tone: 'neutral' },
  empty: { label: 'No text found', tone: 'warn' },
  failed: { label: 'Could not read', tone: 'crit' },
};

const WHOLE = 'ws';

/** Where a guideline may apply, limited to the person's own reach (as the office's scopeOptions). */
function placeOptions(me: OfficeMe | null, companies: OfficeCompany[]): { value: string; label: string }[] {
  const sc = me?.scope;
  const depts = (b: OfficeCompany) => b.departments.map((d) => ({ value: `d:${d.id}`, label: `${d.name} · ${b.name}` }));
  const sorted = [...companies].sort((a, b) => a.name.localeCompare(b.name));
  if (!sc || sc.kind === 'all')
    return [{ value: WHOLE, label: 'Whole company (every agent)' }, ...sorted.map((b) => ({ value: `b:${b.id}`, label: b.name })), ...sorted.flatMap(depts)];
  const mine = companies.find((b) => b.id === sc.branch_id);
  if (sc.kind === 'branch') return mine ? [{ value: `b:${mine.id}`, label: mine.name }, ...depts(mine)] : [];
  if (sc.department_id) {
    const d = mine?.departments.find((x) => x.id === sc.department_id);
    return [{ value: `d:${sc.department_id}`, label: d && mine ? `${d.name} · ${mine.name}` : (sc.department_name ?? 'My department') }];
  }
  return mine ? [{ value: `b:${mine.id}`, label: mine.name }] : [];
}

function parsePlace(value: string, companies: OfficeCompany[]): LibraryScopeIn {
  if (value.startsWith('d:')) {
    const id = value.slice(2);
    const b = companies.find((x) => x.departments.some((d) => d.id === id));
    return { branch_id: b?.id ?? null, department_id: id };
  }
  if (value.startsWith('b:')) return { branch_id: value.slice(2), department_id: null };
  return { branch_id: null, department_id: null };
}

const keyOf = (s: LibrarySource) => `${s.kind}:${s.id}`;

export function LibraryGuidelines() {
  const me = useMe();
  const toast = useToast();
  const { go } = useApp();
  const openLib = useLibraryGo();
  const companies = useLoad(loadCompanies, []);
  const lib = useLoad(() => docsApi.library(), []);
  const [sopId, setSopId] = useState<string | null>(null);
  const [takingOut, setTakingOut] = useState<LibrarySource | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const data = lib.data;
  const sources = useMemo(() => data?.sources ?? [], [data]);
  const files = sources.filter((s) => s.kind === 'file');
  const onTheWay = files.filter((s) => s.status === 'reading' || s.status === 'not_indexed').length;
  const canRestrict = !!data?.can_edit && can(me.data, 'office.view');
  const canDeleteSops = can(me.data, 'org.manage');
  const mayDelete = (s: LibrarySource) => (s.kind === 'file' ? !!data?.can_edit : canDeleteSops);
  const companyName = useMemo(() => new Map((companies.data ?? []).map((c) => [c.id, c.name])), [companies.data]);

  // Files are read and indexed in the background: look again every few seconds while any is on its way (a file
  // waiting over 10 minutes is left for "Index again").
  const reload = lib.reload;
  const waiting = sources.some(
    (s) => s.status === 'reading' || (s.kind === 'file' && s.status === 'not_indexed' && Date.now() - new Date(s.updated_at).getTime() < 600_000),
  );
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(reload, 3000);
    return () => clearTimeout(t);
  }, [waiting, data, reload]);

  const act = async <R,>(fn: () => Promise<R>, done: string | ((r: R) => string)) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      toast(typeof done === 'function' ? done(r) : done);
      lib.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const columns: DtColumn<LibrarySource>[] = [
    {
      id: 'title',
      label: 'Name',
      value: (s) => s.title,
      phone: 'title',
      render: (s) => (
        <span className="od-doc-cell">
          {s.kind === 'file' ? (
            <FileTile mime={s.mime} name={s.name} size="sm" />
          ) : (
            <span className="od-tile" data-tint="violet" data-size="sm" aria-hidden="true">
              <BookOpenIcon size={16} weight="duotone" />
            </span>
          )}
          <span className="od-doc-cell-text">
            <b data-no-translate>{s.title}</b>
            <small>{s.kind === 'sop' ? 'AI SOP' : s.name !== s.title ? <span data-no-translate>{s.name}</span> : 'File'}</small>
          </span>
        </span>
      ),
    },
    { id: 'scope', label: 'Who it is for', value: (s) => s.scope_label, render: (s) => <span data-no-translate>{s.scope_label}</span> },
    { id: 'pages', label: 'Pages', value: (s) => s.pages || null, sort: 'number', hideBelow: 1200 },
    {
      id: 'status',
      label: 'Status',
      value: (s) => STATUS[s.status]?.label ?? s.status,
      translate: true,
      render: (s) => (
        <span className="od-row-tight">
          <span className="chip" data-tone={STATUS[s.status]?.tone ?? 'neutral'}>
            {s.status === 'indexed' ? (s.passages === 1 ? 'Indexed · 1 passage' : `Indexed · ${s.passages} passages`) : (STATUS[s.status]?.label ?? s.status)}
          </span>
          {s.restricted && (
            <span className="chip" data-tone="warn">
              Restricted
            </span>
          )}
        </span>
      ),
    },
    { id: 'indexed', label: 'Indexed', value: (s) => s.indexed_at, sort: 'date', hideBelow: 1000, render: (s) => <span className="muted">{s.indexed_at ? ago(s.indexed_at) : '–'}</span> },
  ];
  const filters: DtFilter<LibrarySource>[] = [
    {
      id: 'kind',
      label: 'Show',
      value: (s) => s.kind,
      options: [
        { value: 'file', label: 'Files' },
        { value: 'sop', label: 'AI SOPs' },
      ],
      allLabel: 'Files and AI SOPs',
    },
    { id: 'status', label: 'Status', value: (s) => s.status, optionLabel: (v) => STATUS[v as LibraryStatus]?.label ?? v, allLabel: 'All statuses' },
    { id: 'company', label: 'Company', value: (s) => s.branch_id ?? 'none', optionLabel: (v) => (v === 'none' ? 'Every company' : (companyName.get(v) ?? v)), allLabel: 'All companies' },
    {
      id: 'restricted',
      label: 'Who reads it',
      value: (s) => (s.restricted ? 'yes' : 'no'),
      options: [
        { value: 'yes', label: 'Restricted' },
        { value: 'no', label: 'Open to all agents' },
      ],
      allLabel: 'Restricted or open',
    },
  ];

  return (
    <div className="od-stack">
      <div className="od-tab-head">
        <p className="muted od-tab-sub">Policies, manuals and price rules the AI agents search and cite by page, with the AI SOPs they follow.</p>
        <div className="od-row-tight">
          {data?.can_edit && (
            <button type="button" className="btn btn-ghost" title="A company's whole set of documents (folders, zips) goes in through Files" onClick={() => go({ view: 'library' })}>
              <FolderOpenIcon size={16} aria-hidden="true" /> Upload in Files
            </button>
          )}
          {data?.can_reindex && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void act(
                  () => docsApi.reindex(),
                  (r) => (r.state === 'done' ? 'The library was indexed again.' : 'Indexing again in the background.'),
                )
              }
            >
              <ArrowClockwiseIcon size={16} aria-hidden="true" /> Index again
            </button>
          )}
        </div>
      </div>
      <Stats>
        <Stat label="Guidelines" value={data ? files.length : '…'} note="Files agents search" />
        <Stat label="AI SOPs" value={data ? sources.length - files.length : '…'} note="Agents follow them" />
        <Stat label="Passages" value={data ? data.passages : '…'} tone="info" note="What agents search" />
        <Stat label="On the way" value={data ? onTheWay : '…'} tone={onTheWay ? 'warn' : undefined} note="Being read or indexed" />
      </Stats>
      <div className="od-two">
        {data?.can_edit && <AddGuidelines me={me.data} companies={companies.data ?? []} onAdded={lib.reload} />}
        <TrySearch onSop={setSopId} />
      </div>
      <LinkedSources me={me.data} companies={companies.data ?? []} onChanged={lib.reload} />
      <ErrorNotice error={error} />
      <DataTable
        label="Guidelines and AI SOPs"
        stateKey="library.guidelines"
        rows={data ? sources : null}
        rowKey={keyOf}
        columns={columns}
        filters={filters}
        searchText={(s) => `${s.name} ${s.scope_label}`}
        searchPlaceholder="Search guidelines and AI SOPs"
        loading={lib.loading && !data}
        loadingWhat="guidelines"
        error={lib.error}
        recordName={(s) => s.title}
        onView={(s) => (s.kind === 'file' ? openLib('f', s.id) : setSopId(s.id))}
        viewLabel="Open"
        actions={(s) => [
          {
            label: s.restricted ? 'Open to all agents' : 'Restrict to its department',
            icon: s.restricted ? <LockSimpleOpenIcon size={16} aria-hidden="true" /> : <LockSimpleIcon size={16} aria-hidden="true" />,
            hidden: s.kind !== 'file' || !canRestrict,
            disabled: busy,
            onClick: () =>
              void act(
                () => docsApi.setRestricted(s.id, !s.restricted),
                s.restricted ? 'Open to every agent of the company now.' : "Restricted: only its department's agents and managers read it now.",
              ),
          },
          {
            label: 'Take out of the guidelines',
            icon: <BookOpenIcon size={16} aria-hidden="true" />,
            hidden: s.kind !== 'file' || !data?.can_edit,
            onClick: () => setTakingOut(s),
          },
        ]}
        onDelete={
          data?.can_edit || canDeleteSops
            ? async (s) => {
                const r = await docsApi.bulkDelete(s.kind === 'file' ? { files: [s.id] } : { sops: [s.id] });
                lib.reload();
                if (r.skipped.length) throw new Error(r.skipped[0].reason === 'not_found' ? 'Already gone.' : 'Not yours to delete.');
              }
            : undefined
        }
        onDeleteMany={
          data?.can_edit || canDeleteSops
            ? async (rows) => {
                const r = await docsApi.bulkDelete({ files: rows.filter((s) => s.kind === 'file').map((s) => s.id), sops: rows.filter((s) => s.kind === 'sop').map((s) => s.id) });
                lib.reload();
                const skipped = new Set(r.skipped.map((x) => `${x.kind}:${x.id}`));
                return {
                  done: rows.map(keyOf).filter((k) => !skipped.has(k)),
                  failed: r.skipped.map((x) => ({ key: `${x.kind}:${x.id}`, error: x.reason === 'not_found' ? 'Already gone.' : 'Not yours to delete.' })),
                };
              }
            : undefined
        }
        canDelete={mayDelete}
        deleteNote="Files are deleted from Files too, and AI SOPs stop applying to every agent. Agents no longer find them. This cannot be undone."
        exportName="guidelines-and-ai-sops"
        empty={<Empty title="No guidelines yet.">Upload policies, manuals and procedures. Agents search them and cite the page.</Empty>}
      />
      {takingOut && (
        <Confirm
          title="Take this file out of the guidelines?"
          body="Agents stop finding it in searches. The file stays in Files, and you can add it back any time."
          confirmLabel="Take out"
          run={async () => {
            await docsApi.setLibrary(takingOut.id, false);
            toast('Taken out of the guidelines. The file itself is kept.');
            lib.reload();
          }}
          onClose={() => setTakingOut(null)}
        />
      )}
      {sopId && <SopFromLibrary id={sopId} canManage={canDeleteSops} onClose={() => setSopId(null)} onSaved={lib.reload} />}
    </div>
  );
}

/** An AI SOP opened from the guidelines (or a search hit): the AI SOPs tab's own drawer. */
function SopFromLibrary({ id, canManage, onClose, onSaved }: { id: string; canManage: boolean; onClose: () => void; onSaved: () => void }) {
  const sops = useLoad(() => docsApi.sops(), [id]);
  const sop = sops.data?.find((s) => s.id === id);
  useEffect(() => {
    if (sops.data && !sop) onClose();
  }, [sops.data, sop, onClose]);
  if (!sop) return null;
  return <SopDrawer sop={sop} canManage={canManage} onClose={onClose} onSaved={onSaved} />;
}

// ---------- Add guidelines ----------

type Upload = { name: string; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: string };

function AddGuidelines({ me, companies, onAdded }: { me: OfficeMe | null; companies: OfficeCompany[]; onAdded: () => void }) {
  const toast = useToast();
  const options = useMemo(() => placeOptions(me, companies), [me, companies]);
  // P154: one or more places at once (the office's P111 MultiSelect); each file is added once for each place.
  const [picked, setPicked] = useState<string[] | null>(null);
  const valid = (picked ?? []).filter((v) => options.some((o) => o.value === v));
  const places = valid.length ? valid : options[0] ? [options[0].value] : [];
  // The whole company covers every company: picking it keeps it alone, picking another drops it.
  const pick = (next: string[]) => {
    const added = next.filter((v) => !places.includes(v));
    setPicked(added.includes(WHOLE) ? [WHOLE] : next.length > 1 ? next.filter((v) => v !== WHOLE) : next);
  };
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const sending = uploads.some((u) => u.state === 'sending' || u.state === 'waiting');

  const send = async (list: File[]) => {
    if (!list.length || sending) return;
    const targets = (places.length ? places : [WHOLE]).map((v) => ({ value: v, scope: parsePlace(v, companies) }));
    const placeName = (v: string) => options.find((o) => o.value === v)?.label ?? '';
    const jobs = list.flatMap((f) => targets.map((t) => ({ f, t })));
    setUploads(jobs.map(({ f, t }) => ({ name: targets.length > 1 ? `${f.name} · ${placeName(t.value)}` : f.name, state: 'waiting' })));
    let added = 0;
    for (const [i, { f, t }] of jobs.entries()) {
      setUploads((u) => u.map((x, j) => (j === i ? { ...x, state: 'sending' } : x)));
      try {
        const up = await uploadOfficeFile(f, { branchId: t.scope.branch_id });
        await docsApi.setLibrary(up.id, true, t.scope);
        added++;
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, state: 'done' } : x)));
      } catch (e) {
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, state: 'failed', error: errText(e) } : x)));
      }
    }
    if (added) {
      toast(added === 1 ? 'Added to the guidelines. It is indexed once it has been read.' : `${added} files added to the guidelines.`);
      onAdded();
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void send([...e.dataTransfer.files]);
  };

  if (!options.length) return null;
  return (
    <Card title="Add guidelines" sub="Policies, manuals, procedures, price rules. Pick who they are for, then add the files.">
      <div className="od-stack">
        <div>
          <MultiPick label="Who it is for" value={places} onChange={pick} options={options} placeholder="Add a company or department" />
          {places.length > 1 && <small className="muted">Each file is added once for each of the {places.length} places picked.</small>}
        </div>
        <div
          className="od-drop"
          data-over={over || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <UploadSimpleIcon size={22} aria-hidden="true" />
          <span>Drop files here, or</span>
          <button type="button" className="btn btn-sm" disabled={sending} onClick={() => input.current?.click()}>
            Choose files
          </button>
          <small className="muted">PDF, Word, Excel, text or pictures, up to {MAX_UPLOAD_MB} MB each.</small>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void send([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
        </div>
        {uploads.length > 0 && (
          <ul className="od-uploads">
            {uploads.map((u, i) => (
              <li key={i} data-state={u.state}>
                <span data-no-translate>{u.name}</span>
                <span className="small">{u.state === 'done' ? 'Added' : u.state === 'failed' ? u.error : u.state === 'sending' ? 'Uploading…' : 'Waiting'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

// ---------- Try a search ----------

function Passage({ p, onSop }: { p: LibraryPassage; onSop: (id: string) => void }) {
  const where = [p.page ? `p.${p.page}` : '', p.heading && p.heading !== p.title ? p.heading : ''].filter(Boolean).join(' – ');
  return (
    <li className="od-passage">
      <div className="od-row">
        <span className="od-passage-n">{p.n}</span>
        <span className="od-grow od-doc-cell-text">
          <b data-no-translate>{p.title}</b>
          {where && <small data-no-translate>{where}</small>}
        </span>
        {p.strong && (
          <span className="chip" data-tone="ok">
            Agents get this unasked
          </span>
        )}
      </div>
      <p className="od-passage-text" data-no-translate>
        {p.text}
      </p>
      <div className="od-row">
        <span className="od-cite" data-no-translate>
          <QuotesIcon size={12} aria-hidden="true" /> {p.cite}
        </span>
        {p.source_kind === 'sharepoint' && p.url ? (
          <a className="btn btn-sm btn-ghost" href={p.url} target="_blank" rel="noreferrer noopener">
            Open in SharePoint
          </a>
        ) : p.source_kind === 'file' ? (
          <LibLink className="btn btn-sm btn-ghost" kind="f" id={p.source_id}>
            Open the file
          </LibLink>
        ) : (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onSop(p.source_id)}>
            Open the AI SOP
          </button>
        )}
      </div>
    </li>
  );
}

function TrySearch({ onSop }: { onSop: (id: string) => void }) {
  const [draft, setDraft] = useState('');
  const [hits, setHits] = useState<LibraryPassage[] | null>(null);
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = draft.trim();
    if (q.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      setHits(await docsApi.librarySearch(q));
      setAsked(q);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Try a search" sub="Ask the way an agent would. You see the passages it would find, with their page.">
      <div className="od-stack">
        <form className="od-row" onSubmit={(e) => void submit(e)}>
          <input className="input od-grow" type="search" value={draft} placeholder="e.g. refund for damaged goods" aria-label="Search the guidelines" onChange={(e) => setDraft(e.target.value)} />
          <button className="btn btn-primary" disabled={busy || draft.trim().length < 2}>
            <MagnifyingGlassIcon size={16} aria-hidden="true" /> {busy ? 'Searching…' : 'Search'}
          </button>
        </form>
        <ErrorNotice error={error} />
        {hits &&
          (hits.length ? (
            <ul className="od-passages">
              {hits.map((p) => (
                <Passage key={`${p.source_id}-${p.n}`} p={p} onSop={onSop} />
              ))}
            </ul>
          ) : (
            <p className="muted">No guideline matches “{asked}”. Try other words.</p>
          ))}
      </div>
    </Card>
  );
}
