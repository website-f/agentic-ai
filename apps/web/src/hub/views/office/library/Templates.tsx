/**
 * P153: the Library's Templates tab, drawn by Prima from the Agentic Office's document templates (the office's
 * documents/templates.tsx, ported). Starter templates and the company's own: write one with {{placeholders}} (the
 * fields follow the text), or upload a Word file whose layout is kept; start a new document from any of them. Only an
 * owner or admin changes the starter templates (the office refuses others).
 *
 * P154 (owner, 1 Dec 2026: "make sure we got all from agentic library side must have in the prima side"): a template
 * opens in a preview (its text, its fields, its Word file); a starter can be copied to edit; a Word template can come
 * from a file already in the company's files, with its kind; a template can belong to one company (the office's
 * Browse "Templates" folder showed each company's own), and the list filters by company. Opening the new document
 * goes through Prima's router (the hash link alone did not change the screen).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CopySimpleIcon, DownloadSimpleIcon, FileDocIcon, FilePlusIcon, FolderOpenIcon, PencilSimpleIcon, PlusIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { DataTable, type DtAction, type DtColumn, type DtFilter } from '../../../DataTable';
import { Empty } from '../../../kit';
import { Drawer, ErrorNotice, useLoad, useToast } from '../../../ui';
import type { OfficeCompany } from '../../../api/office';
import { docsApi, fileUrl, uploadOfficeFile, type DocTemplate, type FieldType, type OfficeFileLite, type TemplateField, type TemplateIn } from '../../../api/office-docs';
import { NewDocumentDrawer } from './docs-new';
import { Markdown } from './docs-markdown';
import { CompanyField, FilePickerDrawer, KIND_LABEL, KindTile, can, errText, kindLabel, loadCompanies, useMe } from './docs-shared';

const KINDS = ['quotation', 'invoice', 'letter', 'proposal', 'minutes', 'profile', 'delivery', 'custom'];

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Short text' },
  { value: 'longtext', label: 'Long text' },
  { value: 'date', label: 'Date' },
  { value: 'number', label: 'Number' },
  { value: 'money', label: 'Amount' },
  { value: 'items', label: 'Line items' },
  { value: 'choice', label: 'Choice' },
];
const fieldTypeLabel = (t: FieldType) => FIELD_TYPES.find((x) => x.value === t)?.label ?? t;

/** Placeholders anyone can drop into a template; company ones come from the kit. */
const PLACEHOLDERS: { token: string; label: string }[] = [
  { token: '{{company.legal_name}}', label: 'Company name' },
  { token: '{{company.reg_no}}', label: 'Registration no.' },
  { token: '{{company.address}}', label: 'Address' },
  { token: '{{company.phone}}', label: 'Phone' },
  { token: '{{company.email}}', label: 'Email' },
  { token: '{{doc.number}}', label: 'Document no.' },
  { token: '{{doc.date}}', label: 'Date' },
  { token: '{{items}}', label: 'Line items table' },
  { token: '{{total}}', label: 'Total' },
  { token: '{{total_words}}', label: 'Total in words' },
  { token: '{{signature}}', label: 'Signature block' },
];

const STARTER_BODY = '# Title\n\nDear {{client_name}},\n\n\n\nYours faithfully,\n{{signature}}\n';

const isWordFile = (f: Pick<OfficeFileLite, 'mime' | 'name'>) => f.mime.includes('wordprocessingml') || /\.docx$/i.test(f.name);

/** The kinds to offer, with the template's own kind kept when it is not one of the usual ones. */
const kindOptions = (current: string) => (current && !KINDS.includes(current) ? [...KINDS, current] : KINDS);

/** "Name (copy)", "Name (copy 2)" ... the first name no template has yet. */
function copyName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  const base = `${name} (copy)`.slice(0, 120);
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; i < 50; i++) {
    const next = `${name.slice(0, 108)} (copy ${i})`;
    if (!used.has(next.toLowerCase())) return next;
  }
  return `${name.slice(0, 100)} (copy ${Date.now() % 10000})`;
}

/**
 * Runs the next step once the sheet that just closed has taken its own Back step off the history (back-close.ts does
 * that a moment later); opening the next sheet or screen at once would leave a step that Back has to undo twice.
 */
const later = (fn: () => void) => window.setTimeout(fn, 80);

/** Opens another part of the Library through Prima's router (`#library/<part>`). */
function useLibraryGo() {
  const { go } = useApp();
  return useCallback((part: string) => go({ view: 'library', tab: part }), [go]);
}

export function LibraryTemplates() {
  const me = useMe();
  const toast = useToast();
  const libraryGo = useLibraryGo();
  const templates = useLoad(() => docsApi.templates(), []);
  const companies = useLoad(loadCompanies, []);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DocTemplate | null>(null);
  const [word, setWord] = useState(false);
  const [using, setUsing] = useState<DocTemplate | null>(null);
  const [preview, setPreview] = useState<DocTemplate | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const canWrite = can(me.data, 'work.write');
  const isAdmin = can(me.data, 'org.manage');
  const list = templates.data;
  const companyList = companies.data ?? [];
  const companyName = (branchId: string | null) => (branchId ? (companyList.find((c) => c.id === branchId)?.name ?? 'One company') : 'Every company');
  const someOwn = (list ?? []).some((x) => !!x.branch_id);

  const mayChange = (x: DocTemplate) => canWrite && (!x.builtin || isAdmin);

  /** A copy of any template (a starter people may not change themselves), opened to edit. */
  const copy = async (x: DocTemplate) => {
    if (copying) return;
    setCopying(x.id);
    try {
      const name = copyName(x.name, (list ?? []).map((t) => t.name));
      const made = x.docx_file_id
        ? await docsApi.templateFromDocx({ file_id: x.docx_file_id, name, prefix: x.prefix, kind: x.kind, branch_id: x.branch_id })
        : await docsApi.createTemplate({ name, kind: x.kind, description: x.description, body: x.body, fields: x.fields, prefix: x.prefix, branch_id: x.branch_id });
      // A Word copy keeps the original's field settings (labels, types) when the office accepts them.
      const ready = x.docx_file_id
        ? await docsApi
            .updateTemplate(made.id, { name: made.name, kind: x.kind, description: x.description, body: '', fields: x.fields, prefix: x.prefix })
            .catch(() => made)
        : made;
      templates.reload();
      toast(`${ready.name} made. Change it as you like.`);
      setPreview(null);
      later(() => setEditing(ready));
    } catch (e) {
      toast(errText(e));
    } finally {
      setCopying(null);
    }
  };

  const companyColumn: DtColumn<DocTemplate> = {
    id: 'company',
    label: 'Company',
    value: (x) => companyName(x.branch_id),
    hideBelow: 1100,
    render: (x) => (x.branch_id ? <span data-no-translate>{companyName(x.branch_id)}</span> : <span className="muted">Every company</span>),
  };
  const columns: DtColumn<DocTemplate>[] = [
    {
      id: 'name',
      label: 'Template',
      value: (x) => x.name,
      phone: 'title',
      render: (x) => (
        <span className="od-doc-cell">
          {x.docx_file_id ? (
            <span className="od-tile" data-tint="info" data-size="sm" aria-hidden="true">
              <FileDocIcon size={16} weight="duotone" />
            </span>
          ) : (
            <KindTile kind={x.kind} size="sm" />
          )}
          <span className="od-doc-cell-text">
            <b data-no-translate>{x.name}</b>
            <small data-no-translate>{x.description || '–'}</small>
          </span>
        </span>
      ),
    },
    { id: 'kind', label: 'Kind', value: (x) => kindLabel(x.kind), translate: true },
    {
      id: 'type',
      label: 'Type',
      value: (x) => [x.builtin ? 'Starter' : 'Yours', x.docx_file_id ? 'Word layout' : ''].filter(Boolean).join(', '),
      translate: true,
      render: (x) => (
        <span className="od-row-tight">
          <span className="chip" data-tone={x.builtin ? 'neutral' : 'ok'}>
            {x.builtin ? 'Starter' : 'Yours'}
          </span>
          {x.docx_file_id && (
            <span className="chip" data-tone="info">
              Word layout
            </span>
          )}
        </span>
      ),
    },
    ...(someOwn ? [companyColumn] : []),
    { id: 'fields', label: 'Fields', value: (x) => x.fields.length, sort: 'number', hideBelow: 1000 },
    { id: 'used', label: 'Used', value: (x) => x.used, sort: 'number', render: (x) => (x.used ? <span>used {x.used}×</span> : <span className="muted">0</span>) },
  ];
  const filters: DtFilter<DocTemplate>[] = [
    { id: 'kind', label: 'Kind', value: (x) => x.kind, optionLabel: kindLabel, allLabel: 'All kinds' },
    {
      id: 'show',
      label: 'Type',
      value: (x) => [x.builtin ? 'starter' : 'yours', ...(x.docx_file_id ? ['word'] : [])],
      options: [
        { value: 'starter', label: 'Starters' },
        { value: 'yours', label: 'Yours' },
        { value: 'word', label: 'Word layout' },
      ],
      allLabel: 'All types',
    },
    // A company's templates: its own and those for every company (as the office's Browse folder showed them).
    {
      id: 'company',
      label: 'Company',
      value: (x) => (x.branch_id ? [x.branch_id] : companyList.map((c) => c.id)),
      optionLabel: (v) => companyList.find((c) => c.id === v)?.name ?? v,
      allLabel: 'All companies',
    },
  ];
  const rowActions = (x: DocTemplate): DtAction[] => [
    { label: 'New document from it', icon: <FilePlusIcon size={16} aria-hidden="true" />, onClick: () => setUsing(x), hidden: !canWrite },
    {
      label: copying === x.id ? 'Copying…' : 'Make a copy',
      icon: <CopySimpleIcon size={16} aria-hidden="true" />,
      onClick: () => void copy(x),
      hidden: !canWrite,
      disabled: !!copying,
    },
    {
      label: 'Download the Word file',
      icon: <DownloadSimpleIcon size={16} aria-hidden="true" />,
      onClick: () => x.docx_file_id && downloadFile(fileUrl(x.docx_file_id)),
      hidden: !x.docx_file_id,
    },
  ];

  return (
    <div className="od-stack">
      <div className="od-tab-head">
        <p className="muted od-tab-sub">Write a document once with {'{{placeholders}}'} where values go. Company details fill themselves in from the kit.</p>
        {canWrite && (
          <div className="od-row">
            <button type="button" className="btn" onClick={() => setWord(true)}>
              <UploadSimpleIcon size={16} aria-hidden="true" /> Word template
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <PlusIcon size={16} weight="bold" aria-hidden="true" /> New template
            </button>
          </div>
        )}
      </div>
      <DataTable
        label="Templates"
        stateKey="library.templates"
        rows={list}
        rowKey={(x) => x.id}
        columns={columns}
        filters={filters}
        searchText={(x) => `${x.description} ${x.kind} ${x.docx_name ?? ''}`}
        searchPlaceholder="Search templates"
        loading={templates.loading && !list}
        loadingWhat="templates"
        error={templates.error}
        recordName={(x) => x.name}
        onView={(x) => setPreview(x)}
        viewLabel="Preview"
        actions={rowActions}
        onEdit={canWrite ? (x) => setEditing(x) : undefined}
        canEdit={mayChange}
        onDelete={
          canWrite
            ? async (x) => {
                await docsApi.deleteTemplate(x.id);
                templates.reload();
              }
            : undefined
        }
        canDelete={mayChange}
        deleteNote="Documents already made from it keep their text."
        rowEnd={
          canWrite
            ? (x) => (
                <button type="button" className="btn btn-sm od-desk-only" onClick={() => setUsing(x)}>
                  <FilePlusIcon size={15} aria-hidden="true" /> Use it
                </button>
              )
            : undefined
        }
        exportName="templates"
        empty={
          <Empty
            title="No templates."
            action={
              canWrite ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                  <PlusIcon size={16} weight="bold" aria-hidden="true" /> New template
                </button>
              ) : undefined
            }
          >
            Create one, or upload a Word file with {'{{placeholders}}'}.
          </Empty>
        }
      />
      {preview && (
        <TemplatePreview
          t={preview}
          companyName={companyName(preview.branch_id)}
          canUse={canWrite}
          canChange={mayChange(preview)}
          copying={copying === preview.id}
          onClose={() => setPreview(null)}
          onUse={() => {
            const x = preview;
            setPreview(null);
            later(() => setUsing(x));
          }}
          onEdit={() => {
            const x = preview;
            setPreview(null);
            later(() => setEditing(x));
          }}
          onCopy={() => void copy(preview)}
        />
      )}
      {creating && (
        <TemplateDrawer
          companies={companyList}
          taken={(list ?? []).map((t) => t.name)}
          onClose={() => setCreating(false)}
          onSaved={() => {
            templates.reload();
            toast('Template saved.');
          }}
        />
      )}
      {editing && (
        <TemplateDrawer
          key={editing.id}
          editing={editing}
          companies={companyList}
          taken={(list ?? []).map((t) => t.name)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            templates.reload();
            toast('Template saved.');
          }}
        />
      )}
      {word && <WordTemplateDrawer companies={companyList} onClose={() => setWord(false)} onSaved={templates.reload} />}
      {using && <NewDocumentDrawer template={using} branchId={using.branch_id} onClose={() => setUsing(null)} onCreated={(docId) => later(() => libraryGo(`d:${docId}`))} />}
    </div>
  );
}

/** Starts a same-site download (the office's cookie goes with it). */
function downloadFile(href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------- A template, opened ----------

function TemplatePreview({
  t,
  companyName,
  canUse,
  canChange,
  copying,
  onClose,
  onUse,
  onEdit,
  onCopy,
}: {
  t: DocTemplate;
  companyName: string;
  canUse: boolean;
  canChange: boolean;
  copying: boolean;
  onClose: () => void;
  onUse: () => void;
  onEdit: () => void;
  onCopy: () => void;
}) {
  const year = new Date().getFullYear();
  return (
    <Drawer title={<span data-no-translate>{t.name}</span>} sub={t.description ? <span data-no-translate>{t.description}</span> : undefined} onClose={onClose}>
      <div className="od-stack">
        <div className="od-tpl-meta">
          {t.docx_file_id ? (
            <span className="od-tile" data-tint="info" aria-hidden="true">
              <FileDocIcon size={19} weight="duotone" />
            </span>
          ) : (
            <KindTile kind={t.kind} />
          )}
          <div className="od-row-tight">
            <span className="chip" data-tone="neutral">
              {kindLabel(t.kind)}
            </span>
            <span className="chip" data-tone={t.builtin ? 'neutral' : 'ok'}>
              {t.builtin ? 'Starter' : 'Yours'}
            </span>
            {t.docx_file_id && (
              <span className="chip" data-tone="info">
                Word layout
              </span>
            )}
          </div>
        </div>
        <dl className="od-tpl-facts">
          <div>
            <dt>For</dt>
            <dd>{t.branch_id ? <span data-no-translate>{companyName}</span> : 'Every company'}</dd>
          </div>
          <div>
            <dt>Numbers</dt>
            <dd data-no-translate>{t.prefix ? `${t.prefix}-${year}-0001` : '–'}</dd>
          </div>
          <div>
            <dt>Used</dt>
            <dd>{t.used ? (t.used === 1 ? 'Once' : `${t.used} times`) : 'Not yet'}</dd>
          </div>
        </dl>
        {(canUse || t.docx_file_id) && (
          <div className="od-row">
            {canUse && (
              <button type="button" className="btn btn-primary" onClick={onUse}>
                <FilePlusIcon size={16} aria-hidden="true" /> New document from it
              </button>
            )}
            {canChange && (
              <button type="button" className="btn" onClick={onEdit}>
                <PencilSimpleIcon size={16} aria-hidden="true" /> Edit
              </button>
            )}
            {canUse && (
              <button type="button" className="btn" disabled={copying} onClick={onCopy}>
                <CopySimpleIcon size={16} aria-hidden="true" /> {copying ? 'Copying…' : 'Make a copy'}
              </button>
            )}
            {t.docx_file_id && (
              <a className="btn" href={fileUrl(t.docx_file_id)} download>
                <DownloadSimpleIcon size={16} aria-hidden="true" /> Word file
              </a>
            )}
          </div>
        )}
        {canUse && t.builtin && !canChange && <p className="small muted">A starter template: only an owner or admin changes it. Make a copy to change your own.</p>}

        <section className="od-stack-tight">
          <h3 className="od-tpl-h">Fields to fill</h3>
          {!t.fields.length ? (
            <p className="small muted">No fields. Everything is written in the text.</p>
          ) : (
            <ul className="od-tpl-fieldlist">
              {t.fields.map((f) => (
                <li key={f.key}>
                  <span className="od-tpl-fieldlist-name">
                    <b data-no-translate>{f.label || f.key}</b>
                    <code data-no-translate>{`{{${f.key}}}`}</code>
                  </span>
                  <span className="small muted">
                    {fieldTypeLabel(f.type)}
                    {f.required ? ' · required' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="od-stack-tight">
          <h3 className="od-tpl-h">Text</h3>
          {t.docx_file_id ? (
            <p className="od-banner small">
              This template is a Word file (<span data-no-translate>{t.docx_name ?? 'Word file'}</span>); its layout, fonts and letterhead are kept. Download it to see the layout.
            </p>
          ) : t.body.trim() ? (
            <div className="od-md-box">
              <Markdown text={t.body} />
            </div>
          ) : (
            <p className="small muted">No text yet.</p>
          )}
        </section>
      </div>
    </Drawer>
  );
}

// ---------- Write or change a template ----------

function TemplateDrawer({
  editing,
  companies,
  taken,
  onClose,
  onSaved,
}: {
  editing?: DocTemplate;
  companies: OfficeCompany[];
  taken: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<TemplateIn>(() =>
    editing
      ? { name: editing.name, kind: editing.kind, description: editing.description, body: editing.body, fields: editing.fields, prefix: editing.prefix }
      : { name: '', kind: 'custom', description: '', body: STARTER_BODY, fields: [], prefix: '', branch_id: null },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const word = !!editing?.docx_file_id;
  const set = (p: Partial<TemplateIn>) => setD((s) => ({ ...s, ...p }));
  const nameTaken = taken.some((n) => n.trim().toLowerCase() === d.name.trim().toLowerCase() && n !== editing?.name);

  // The fields follow the placeholders in the text, keeping the settings people chose.
  useEffect(() => {
    if (word) return;
    const timer = setTimeout(() => {
      docsApi.detectFields(d.body, d.fields).then((fields) => setD((s) => ({ ...s, fields })), () => undefined);
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the text drives detection
  }, [d.body, word]);

  const insert = (token: string) => {
    const el = area.current;
    if (!el) return set({ body: d.body + token });
    const { selectionStart: a, selectionEnd: b } = el;
    set({ body: d.body.slice(0, a) + token + d.body.slice(b) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  };
  const setField = (key: string, p: Partial<TemplateField>) => set({ fields: d.fields.map((f) => (f.key === key ? { ...f, ...p } : f)) });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { ...d, name: d.name.trim() };
      if (editing) await docsApi.updateTemplate(editing.id, body);
      else await docsApi.createTemplate(body);
      onSaved();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const editingCompany = editing?.branch_id ? (companies.find((c) => c.id === editing.branch_id)?.name ?? 'One company') : null;
  return (
    <Drawer title={editing ? <>Edit <span data-no-translate>{editing.name}</span></> : 'New template'} sub="Write the document once with {{placeholders}} where values go." onClose={() => !busy && onClose()}>
      <form
        className="od-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (d.name.trim() && !nameTaken) void save();
        }}
      >
        <label className="field">
          <span className="label">Name</span>
          <input className="input" value={d.name} maxLength={120} autoFocus placeholder="e.g. Service agreement" onChange={(e) => set({ name: e.target.value })} />
          {nameTaken && <span className="small od-crit">A template with that name exists. Pick another name.</span>}
        </label>
        <div className="od-form-grid">
          <label className="field">
            <span className="label">Kind</span>
            <select className="select" value={d.kind || 'custom'} onChange={(e) => set({ kind: e.target.value })}>
              {kindOptions(d.kind).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k] ?? kindLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Number prefix</span>
            <input className="input" value={d.prefix} maxLength={12} placeholder="QT" onChange={(e) => set({ prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} />
            <span className="small muted">Numbers then read like {d.prefix || 'QT'}-2026-0001.</span>
          </label>
        </div>
        <label className="field">
          <span className="label">What it is for</span>
          <input className="input" value={d.description} maxLength={300} placeholder="One line" onChange={(e) => set({ description: e.target.value })} />
        </label>
        {!editing && companies.length > 1 && (
          <CompanyField value={d.branch_id ?? ''} onChange={(v) => set({ branch_id: v || null })} companies={companies} label="For which company" allowNone="Every company" />
        )}
        {editing && (
          <p className="small muted">
            For: {editingCompany ? <span data-no-translate>{editingCompany}</span> : 'every company'}
          </p>
        )}
        {!word ? (
          <div className="field">
            <span className="label">Text</span>
            <div className="od-row-tight">
              {PLACEHOLDERS.map((p) => (
                <button key={p.token} type="button" className="od-pill-btn" title={p.token} onClick={() => insert(p.token)}>
                  + {p.label}
                </button>
              ))}
            </div>
            <textarea ref={area} className="textarea od-doc-text" rows={14} spellCheck value={d.body} aria-label="Template text" data-no-translate onChange={(e) => set({ body: e.target.value })} />
            <span className="small muted"># heading, **bold**, - list, | tables |. Type {'{{your_field}}'} for anything people or agents fill in; it appears below.</span>
          </div>
        ) : (
          <div className="od-banner small">
            <p>
              This template is your own Word file (<span data-no-translate>{editing?.docx_name}</span>); its layout is kept. To change the text, download it, change it in Word and
              make a new Word template from it.
            </p>
            {editing?.docx_file_id && (
              <a className="btn btn-sm" href={fileUrl(editing.docx_file_id)} download>
                <DownloadSimpleIcon size={15} aria-hidden="true" /> Download the Word file
              </a>
            )}
          </div>
        )}
        <fieldset className="od-fieldset">
          <legend className="label">Fields to fill</legend>
          {!d.fields.length ? (
            <p className="small muted">No fields yet. Add a {'{{placeholder}}'} to the text.</p>
          ) : (
            <ul className="od-tpl-fields">
              {d.fields.map((f) => (
                <li key={f.key}>
                  <span className="od-tpl-field-name">
                    <input className="input" value={f.label} aria-label={`Label for ${f.key}`} onChange={(e) => setField(f.key, { label: e.target.value })} />
                    <code data-no-translate>{`{{${f.key}}}`}</code>
                  </span>
                  <select className="select" value={f.type} aria-label="Type" onChange={(e) => setField(f.key, { type: e.target.value as FieldType })}>
                    {FIELD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <label className="od-check">
                    <input type="checkbox" checked={f.required} onChange={(e) => setField(f.key, { required: e.target.checked })} /> Required
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <ErrorNotice error={error} />
        <div className="od-form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !d.name.trim() || nameTaken}>
            {busy ? 'Saving…' : 'Save template'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------- A Word file as a template ----------

function WordTemplateDrawer({ companies, onClose, onSaved }: { companies: OfficeCompany[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  /** A file from this device, or one already in the company's files. */
  const [file, setFile] = useState<File | null>(null);
  const [stored, setStored] = useState<OfficeFileLite | null>(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('');
  const [kind, setKind] = useState('custom');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const chosen = file?.name ?? stored?.name ?? '';
  const make = async () => {
    if ((!file && !stored) || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // A file from this device goes into the company's files first, then becomes the template.
      const fileId = stored ? stored.id : (await uploadOfficeFile(file as File, { branchId: branch || (companies.length === 1 ? companies[0].id : null) })).id;
      const made = await docsApi.templateFromDocx({ file_id: fileId, name: name.trim(), prefix, kind, branch_id: branch || null });
      toast(made.fields.length === 1 ? `${made.name} is ready with 1 field.` : `${made.name} is ready with ${made.fields.length} fields.`);
      onSaved();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const named = (n: string) => setName((x) => x || n.replace(/\.docx$/i, ''));
  return (
    <>
      <Drawer title="Use your own Word file" sub="Its layout, fonts and letterhead are kept." onClose={() => !busy && onClose()}>
        <form
          className="od-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <p className="small muted">
            Type {'{{placeholders}}'} into the Word file where values go (for example {'{{client_name}}'}, {'{{company.reg_no}}'}, or a table row with {'{{item.description}} {{item.qty}} {{item.amount}}'}), then
            upload it here.
          </p>
          <div className="field">
            <span className="label">Word file (.docx)</span>
            <div className="od-word-pick">
              <FileDocIcon size={20} weight="duotone" aria-hidden="true" />
              <span className="od-grow od-word-name" data-no-translate={chosen ? true : undefined}>
                {chosen || 'No file chosen'}
              </span>
            </div>
            <input
              ref={input}
              type="file"
              hidden
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = '';
                if (!f) return;
                if (!/\.docx$/i.test(f.name)) {
                  setError('Upload a Word (.docx) file.');
                  return;
                }
                setError(null);
                setFile(f);
                setStored(null);
                named(f.name);
              }}
            />
            <div className="od-row">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current?.click()}>
                <UploadSimpleIcon size={15} aria-hidden="true" /> From this device
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setPicking(true)}>
                <FolderOpenIcon size={15} aria-hidden="true" /> From the company's files
              </button>
            </div>
          </div>
          <label className="field">
            <span className="label">Template name</span>
            <input className="input" value={name} maxLength={120} placeholder="e.g. Our quotation" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="od-form-grid">
            <label className="field">
              <span className="label">Kind</span>
              <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k] ?? k}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Number prefix (optional)</span>
              <input className="input" value={prefix} maxLength={12} placeholder="QT" onChange={(e) => setPrefix(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} />
            </label>
          </div>
          {companies.length > 1 && <CompanyField value={branch} onChange={setBranch} companies={companies} label="For which company" allowNone="Every company" />}
          <ErrorNotice error={error} />
          <div className="od-form-actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy || (!file && !stored) || !name.trim()}>
              {busy ? 'Making…' : 'Make template'}
            </button>
          </div>
        </form>
      </Drawer>
      {picking && (
        <FilePickerDrawer
          title="Choose a Word file"
          branchId={branch || null}
          filter={isWordFile}
          note="Word files (.docx) already in the company's files."
          onClose={() => setPicking(false)}
          onPick={(f) => {
            setStored(f);
            setFile(null);
            setError(null);
            named(f.name);
          }}
        />
      )}
    </>
  );
}

