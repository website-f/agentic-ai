/**
 * P153: the Library's Templates tab, drawn by Prima from the Agentic Office's document templates (the office's
 * documents/templates.tsx, ported). Starter templates and the company's own: write one with {{placeholders}} (the
 * fields follow the text), or upload a Word file whose layout is kept; start a new document from any of them. Only an
 * owner or admin changes the starter templates (the office refuses others).
 */
import { useEffect, useRef, useState } from 'react';
import { FileDocIcon, FilePlusIcon, PlusIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { DataTable, type DtColumn, type DtFilter } from '../../../DataTable';
import { Empty } from '../../../kit';
import { Drawer, ErrorNotice, useLoad, useToast } from '../../../ui';
import { docsApi, uploadOfficeFile, type DocTemplate, type FieldType, type TemplateField, type TemplateIn } from '../../../api/office-docs';
import { NewDocumentDrawer } from './docs-new';
import { CompanyField, KIND_LABEL, KindTile, can, errText, kindLabel, loadCompanies, openLibrary, useMe } from './docs-shared';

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

export function LibraryTemplates() {
  const me = useMe();
  const toast = useToast();
  const templates = useLoad(() => docsApi.templates(), []);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DocTemplate | null>(null);
  const [word, setWord] = useState(false);
  const [using, setUsing] = useState<DocTemplate | null>(null);
  const canWrite = can(me.data, 'work.write');
  const isAdmin = can(me.data, 'org.manage');
  const list = templates.data;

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
  ];
  const mayChange = (x: DocTemplate) => canWrite && (!x.builtin || isAdmin);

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
        searchText={(x) => `${x.description} ${x.kind}`}
        searchPlaceholder="Search templates"
        loading={templates.loading && !list}
        loadingWhat="templates"
        error={templates.error}
        recordName={(x) => x.name}
        onView={canWrite ? (x) => setUsing(x) : undefined}
        viewLabel="New document from it"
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
        empty={<Empty title="No templates.">Create one, or upload a Word file with {'{{placeholders}}'}.</Empty>}
      />
      {creating && (
        <TemplateDrawer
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
          onClose={() => setEditing(null)}
          onSaved={() => {
            templates.reload();
            toast('Template saved.');
          }}
        />
      )}
      {word && <WordTemplateDrawer onClose={() => setWord(false)} onSaved={templates.reload} />}
      {using && <NewDocumentDrawer template={using} onClose={() => setUsing(null)} onCreated={(docId) => openLibrary('d', docId)} />}
    </div>
  );
}

// ---------- Write or change a template ----------

function TemplateDrawer({ editing, onClose, onSaved }: { editing?: DocTemplate; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<TemplateIn>(() =>
    editing
      ? { name: editing.name, kind: editing.kind, description: editing.description, body: editing.body, fields: editing.fields, prefix: editing.prefix }
      : { name: '', kind: 'custom', description: '', body: STARTER_BODY, fields: [], prefix: '' },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const word = !!editing?.docx_file_id;
  const set = (p: Partial<TemplateIn>) => setD((s) => ({ ...s, ...p }));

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

  return (
    <Drawer title={editing ? `Edit ${editing.name}` : 'New template'} sub="Write the document once with {{placeholders}} where values go." onClose={() => !busy && onClose()}>
      <form
        className="od-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (d.name.trim()) void save();
        }}
      >
        <label className="field">
          <span className="label">Name</span>
          <input className="input" value={d.name} maxLength={120} autoFocus placeholder="e.g. Service agreement" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <div className="od-form-grid">
          <label className="field">
            <span className="label">Kind</span>
            <select className="select" value={KINDS.includes(d.kind) ? d.kind : 'custom'} onChange={(e) => set({ kind: e.target.value })}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k] ?? k}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Number prefix</span>
            <input className="input" value={d.prefix} maxLength={12} placeholder="QT" onChange={(e) => set({ prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} />
            <span className="small muted">Numbers then read like QT-2026-0001.</span>
          </label>
        </div>
        <label className="field">
          <span className="label">What it is for</span>
          <input className="input" value={d.description} maxLength={300} placeholder="One line" onChange={(e) => set({ description: e.target.value })} />
        </label>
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
          <p className="od-banner small">
            This template is your own Word file (<span data-no-translate>{editing?.docx_name}</span>); its layout is kept. Change the text in Word and upload it again.
          </p>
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
          <button className="btn btn-primary" disabled={busy || !d.name.trim()}>
            {busy ? 'Saving…' : 'Save template'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------- A Word file as a template ----------

function WordTemplateDrawer({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const companies = useLoad(loadCompanies, []);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = companies.data ?? [];
  const company = branch || (list.length === 1 ? list[0].id : '');
  const make = async () => {
    if (!file || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // The Word file goes into the company's files first, then becomes the template.
      const up = await uploadOfficeFile(file, { branchId: company || null });
      const made = await docsApi.templateFromDocx({ file_id: up.id, name: name.trim(), prefix });
      toast(made.fields.length === 1 ? `${made.name} is ready with 1 field.` : `${made.name} is ready with ${made.fields.length} fields.`);
      onSaved();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title="Use your own Word file" sub="Its layout, fonts and letterhead are kept." onClose={() => !busy && onClose()}>
      <form
        className="od-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <p className="small muted">
          Type {'{{placeholders}}'} into the Word file where values go (for example {'{{client_name}}'}, {'{{company.reg_no}}'}, or a table row with {'{{item.description}} {{item.qty}} {{item.amount}}'}), then upload it here.
        </p>
        <label className="field">
          <span className="label">Word file (.docx)</span>
          <input
            className="input"
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f) setName((n) => n || f.name.replace(/\.docx$/i, ''));
            }}
          />
        </label>
        {list.length > 1 && <CompanyField value={branch} onChange={setBranch} companies={list} label="Keep the file with" allowNone="No company" />}
        <label className="field">
          <span className="label">Template name</span>
          <input className="input" value={name} maxLength={120} placeholder="e.g. Our quotation" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Number prefix (optional)</span>
          <input className="input" value={prefix} maxLength={12} placeholder="QT" onChange={(e) => setPrefix(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} />
        </label>
        <ErrorNotice error={error} />
        <div className="od-form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !file || !name.trim()}>
            {busy ? 'Making…' : 'Make template'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
