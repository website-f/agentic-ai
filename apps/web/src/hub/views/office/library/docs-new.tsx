/**
 * P153: a new office document (the office's documents/new-document.tsx, ported): pick the company and how to start
 * (write it with AI, a blank page, or a template), optionally describe it so AI fills the fields, and attach up to five
 * of the company's files for AI to work from. AI uses only what is written and attached; anything missing is left for
 * a person to fill.
 */
import { useEffect, useState } from 'react';
import { CheckCircleIcon, FileIcon, MagicWandIcon, PaperclipIcon, XIcon } from '@phosphor-icons/react';
import { Drawer, ErrorNotice, useLoad, useToast } from '../../../ui';
import { docsApi, type DocDetail, type DocTemplate } from '../../../api/office-docs';
import { CompanyField, FilePickerDrawer, KindTile, errText, loadCompanies } from './docs-shared';

type Start = { kind: 'template'; id: string } | { kind: 'ai' } | { kind: 'blank' };

export function NewDocumentDrawer({
  template,
  branchId,
  onClose,
  onCreated,
}: {
  /** Start from this template (the template list's "Use it"). */
  template?: DocTemplate;
  branchId?: string | null;
  onClose: () => void;
  onCreated: (docId: string) => void;
}) {
  const toast = useToast();
  const companies = useLoad(loadCompanies, []);
  const templates = useLoad(() => (template ? Promise.resolve([template]) : docsApi.templates()), [template?.id]);
  const [start, setStart] = useState<Start>(template ? { kind: 'template', id: template.id } : { kind: 'ai' });
  const [branch, setBranch] = useState(branchId ?? '');
  const [title, setTitle] = useState('');
  const [request, setRequest] = useState('');
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = companies.data ?? [];
  // A document belongs to one company: the one given, else the first this person may use.
  useEffect(() => {
    if (!branch && list.length) setBranch(list.length === 1 ? list[0].id : (branchId ?? ''));
  }, [list, branch, branchId]);
  const company = branch || (list.length === 1 ? list[0].id : '');
  const tpl = start.kind === 'template' ? templates.data?.find((x) => x.id === start.id) : undefined;
  const ready = !!company && (start.kind !== 'template' || !!start.id) && (start.kind !== 'ai' || request.trim().length > 5);

  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const fileIds = files.map((f) => f.id);
      let d: DocDetail;
      if (start.kind === 'ai') {
        const { text } = await docsApi.aiWrite(request.trim(), company, fileIds);
        const heading = /^#\s+(.+)$/m.exec(text)?.[1];
        d = await docsApi.createDocument({ branch_id: company, title: (title.trim() || heading || 'New document').slice(0, 200), body: text });
      } else if (start.kind === 'blank') {
        d = await docsApi.createDocument({ branch_id: company, title: title.trim() || 'New document', body: `# ${title.trim() || 'Title'}\n\n` });
      } else {
        d = await docsApi.createDocument({ branch_id: company, template_id: start.id, title: title.trim() });
        if (request.trim().length >= 3) {
          const { values } = await docsApi.aiFill(d.id, request.trim(), fileIds);
          if (Object.keys(values).length) d = await docsApi.saveDocument(d.id, { values, note: 'filled by AI from the request' });
        }
      }
      toast(start.kind === 'ai' ? 'Drafted. Check every fact before you send it.' : `${d.title} created.`);
      onCreated(d.id);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const option = (on: boolean) => (on ? 'od-choice is-on' : 'od-choice');
  return (
    <>
      <Drawer title={template ? `New ${template.name}` : 'New document'} sub="Pick the company and how to start. Company details fill in from its kit." onClose={() => !busy && onClose()}>
        <form
          className="od-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <ErrorNotice error={companies.error} />
          <CompanyField value={company} onChange={setBranch} companies={list} />
          <label className="field">
            <span className="label">Title (optional)</span>
            <input className="input" value={title} maxLength={200} placeholder={tpl ? `${tpl.name} for …` : 'e.g. Proposal for a client'} onChange={(e) => setTitle(e.target.value)} />
          </label>

          {!template && (
            <fieldset className="od-fieldset">
              <legend className="label">Start from</legend>
              <div className="od-choices">
                <button type="button" className={option(start.kind === 'ai')} aria-pressed={start.kind === 'ai'} onClick={() => setStart({ kind: 'ai' })}>
                  <span className="od-tile" data-tint="violet" aria-hidden="true">
                    <MagicWandIcon size={19} weight="duotone" />
                  </span>
                  <span className="od-choice-text">
                    <b>Write it with AI</b>
                    <small>Describe the document; AI writes the whole draft.</small>
                  </span>
                  {start.kind === 'ai' && <CheckCircleIcon className="od-choice-tick" size={18} weight="fill" aria-hidden="true" />}
                </button>
                <button type="button" className={option(start.kind === 'blank')} aria-pressed={start.kind === 'blank'} onClick={() => setStart({ kind: 'blank' })}>
                  <span className="od-tile" data-tint="neutral" aria-hidden="true">
                    <FileIcon size={19} weight="duotone" />
                  </span>
                  <span className="od-choice-text">
                    <b>Blank page</b>
                    <small>Write it yourself on the letterhead.</small>
                  </span>
                  {start.kind === 'blank' && <CheckCircleIcon className="od-choice-tick" size={18} weight="fill" aria-hidden="true" />}
                </button>
              </div>
              <span className="small muted">Or a template</span>
              <ErrorNotice error={templates.error} />
              {templates.loading && !templates.data ? (
                <p className="muted">Loading templates…</p>
              ) : (
                <div className="od-choices od-choices-scroll">
                  {(templates.data ?? []).map((x) => {
                    const on = start.kind === 'template' && start.id === x.id;
                    return (
                      <button key={x.id} type="button" className={option(on)} aria-pressed={on} onClick={() => setStart({ kind: 'template', id: x.id })}>
                        <KindTile kind={x.kind} size="sm" />
                        <span className="od-choice-text">
                          <b data-no-translate>{x.name}</b>
                          {x.description && <small data-no-translate>{x.description}</small>}
                        </span>
                        {on && <CheckCircleIcon className="od-choice-tick" size={18} weight="fill" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </fieldset>
          )}

          {start.kind !== 'blank' && (
            <label className="field">
              <span className="label">{start.kind === 'ai' ? 'What should it say?' : 'Describe it and let AI fill the fields (optional)'}</span>
              <textarea
                className="textarea"
                rows={4}
                value={request}
                maxLength={6000}
                placeholder={
                  start.kind === 'ai'
                    ? 'e.g. A one-page proposal for monthly office cleaning, 3 visits a week, RM1,850 a month, starting January.'
                    : 'e.g. Quote for a client at Shah Alam, attention the manager: 12 months office cleaning at RM1,850 a month, valid 30 days.'
                }
                onChange={(e) => setRequest(e.target.value)}
              />
              <span className="small muted">It uses only what you write and the files you attach. Anything missing is left for you to fill, never invented.</span>
            </label>
          )}

          {start.kind !== 'blank' && (
            <div className="od-row">
              {files.map((f) => (
                <span key={f.id} className="od-file-pill" data-no-translate>
                  {f.name}
                  <button type="button" aria-label="Remove" onClick={() => setFiles((fs) => fs.filter((x) => x.id !== f.id))}>
                    <XIcon size={12} aria-hidden="true" />
                  </button>
                </span>
              ))}
              {files.length < 5 && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicking(true)}>
                  <PaperclipIcon size={15} aria-hidden="true" /> Attach a file to work from
                </button>
              )}
            </div>
          )}

          <ErrorNotice error={error} />
          <div className="od-form-actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!ready || busy} aria-busy={busy || undefined}>
              {busy ? (start.kind === 'ai' ? 'Drafting…' : 'Creating…') : start.kind === 'ai' ? 'Draft it' : request.trim() ? 'Create and fill' : 'Create'}
            </button>
          </div>
        </form>
      </Drawer>
      {picking && (
        <FilePickerDrawer
          title="Attach a file to work from"
          branchId={company || null}
          onClose={() => setPicking(false)}
          onPick={(f) => setFiles((fs) => (fs.some((x) => x.id === f.id) ? fs : [...fs, { id: f.id, name: f.name }]))}
        />
      )}
    </>
  );
}
