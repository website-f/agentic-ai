/**
 * P153: the Library's Company kit tab, drawn by Prima from the Agentic Office's company kits (the office's
 * documents/kit.tsx, ported). One company at a time: its registered details, contact, bank, signers, money terms and
 * brand, any extra facts ({{company.<key>}} in templates) and its logo, with a live letterhead. Every quotation,
 * invoice, letter and pack for the company starts from it. Only admins and the company's manager change it (the office
 * says so in `can_edit` and refuses others). The logo is uploaded to the office's file store.
 */
import { useEffect, useRef, useState } from 'react';
import { ImageSquareIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { Card, Empty } from '../../../kit';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import { SearchSelect } from '../../../SearchSelect';
import { docsApi, fileUrl, uploadOfficeFile, type CompanyKit, type CustomKitField } from '../../../api/office-docs';
import { errText } from './docs-shared';

type KitData = Record<string, string>;

const GROUP_HINT: Record<string, string> = {
  Identity: 'As registered',
  Contact: 'Shown on the letterhead',
  Bank: 'Printed on invoices',
  People: 'Who signs',
  Money: 'Currency, tax and terms',
  Brand: 'Colour and footer',
};

const LAST = 'prima.library.kit';

export function LibraryCompanyKit() {
  const kits = useLoad(() => docsApi.kits(), []);
  const list = kits.data ?? [];
  const [current, setCurrent] = useState<string>(() => {
    try {
      return sessionStorage.getItem(LAST) ?? '';
    } catch {
      return '';
    }
  });
  const chosen = list.find((k) => k.branch_id === current)?.branch_id ?? list[0]?.branch_id ?? '';
  const pick = (b: string) => {
    setCurrent(b);
    try {
      sessionStorage.setItem(LAST, b);
    } catch {
      /* private window: the first company opens next time */
    }
  };
  const kit = useLoad(() => (chosen ? docsApi.kit(chosen) : Promise.resolve(null)), [chosen]);

  if (kits.loading && !kits.data) return <div className="empty is-loading">Loading company kits…</div>;
  if (kits.error) return <ErrorNotice error={kits.error} />;
  if (!list.length) return <Empty title="No companies yet.">Add a company in Members and organization first.</Empty>;

  return (
    <div className="od-stack">
      <p className="muted od-tab-sub">Each company's details, logo and letterhead. Every quotation, invoice, letter and pack for that company starts from them.</p>
      {list.length > 1 && list.length <= 12 && (
        <div className="od-chips-row" role="tablist" aria-label="Companies">
          {list.map((k) => (
            <button key={k.branch_id} type="button" role="tab" aria-selected={k.branch_id === chosen} className="od-company-chip" onClick={() => pick(k.branch_id)}>
              <span data-no-translate>{k.branch_name}</span>
              <small data-done={k.filled >= k.total - 3 || undefined}>
                {k.filled}/{k.total}
              </small>
            </button>
          ))}
        </div>
      )}
      {list.length > 12 && (
        <div className="field od-toolbar-pick">
          <span className="label">Company</span>
          <SearchSelect
            value={chosen}
            onChange={pick}
            aria-label="Company"
            options={list.map((k) => ({ value: k.branch_id, label: `${k.branch_name} (${k.filled}/${k.total})` }))}
          />
        </div>
      )}
      <ErrorNotice error={kit.error} />
      {kit.data && kit.data.branch_id === chosen ? (
        <KitForm key={kit.data.branch_id + (kit.data.updated_at ?? '')} kit={kit.data} onSaved={() => kits.reload()} />
      ) : (
        !kit.error && <div className="empty is-loading">Loading the kit…</div>
      )}
    </div>
  );
}

/** How the top of every document will look. Paper is white in both themes, like a page. */
function Letterhead({ data, logo }: { data: KitData; logo: string | null }) {
  const accent = /^#[0-9a-f]{6}$/i.test(data.accent ?? '') ? data.accent : '#13895f';
  const address = (data.address ?? '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
  const contact = [data.phone, data.email, data.website].filter(Boolean).join('  ·  ');
  return (
    <div className="od-paper od-paper-small">
      <header className="od-letterhead" data-no-translate>
        <div className="od-letterhead-row">
          {logo && <img src={fileUrl(logo, true)} alt="" />}
          <div>
            <p className="od-letterhead-name">{data.legal_name || <span className="od-paper-muted">Your company name</span>}</p>
            {data.reg_no && (
              <p>
                Registration No. {data.reg_no}
                {data.tax_no ? `  ·  Tax No. ${data.tax_no}` : ''}
              </p>
            )}
            {address && <p>{address}</p>}
            {contact && <p>{contact}</p>}
          </div>
        </div>
        <div className="od-letterhead-line" style={{ background: accent }} />
      </header>
      <p className="od-paper-muted small">Every quotation, invoice, letter and pack for this company starts like this.</p>
    </div>
  );
}

function KitForm({ kit, onSaved }: { kit: CompanyKit; onSaved: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<KitData>(() =>
    Object.fromEntries(
      Object.entries(kit.data)
        .filter(([k]) => k !== 'custom')
        .map(([k, v]) => [k, String(v ?? '')]),
    ),
  );
  const [custom, setCustom] = useState<CustomKitField[]>(kit.data.custom ?? []);
  const [logo, setLogo] = useState<string | null>(kit.logo_file_id);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'logo' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const ro = !kit.can_edit;
  const set = (k: string, v: string) => {
    setData((d) => ({ ...d, [k]: v }));
    setDirty(true);
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      await docsApi.saveKit(kit.branch_id, { data: { ...data, custom: custom.filter((c) => c.label.trim()) }, logo_file_id: logo });
      setDirty(false);
      toast(`${kit.branch_name} kit saved.`);
      onSaved();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const upLogo = async (f: File) => {
    if (!f.type.startsWith('image/')) {
      setError('The logo must be an image (PNG or JPG).');
      return;
    }
    setBusy('logo');
    setError(null);
    try {
      const up = await uploadOfficeFile(f, { branchId: kit.branch_id });
      setLogo(up.id);
      setDirty(true);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const groups = [...new Set(kit.fields.map((f) => f.group))];
  const pct = Math.round((kit.filled / Math.max(1, kit.total)) * 100);
  const saveButton = !ro && (
    <button type="submit" form={`kit-${kit.branch_id}`} className="btn btn-primary" disabled={!dirty || !!busy}>
      {busy === 'save' ? 'Saving…' : dirty ? 'Save kit' : 'Saved'}
    </button>
  );
  return (
    <div className="od-kit">
      <aside className="od-kit-side">
        <Letterhead data={data} logo={logo} />
        <Card title="Logo">
          <input
            ref={logoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upLogo(f);
              e.target.value = '';
            }}
          />
          <div className="od-row">
            <button type="button" className="btn btn-sm" disabled={ro || !!busy} onClick={() => logoInput.current?.click()}>
              <ImageSquareIcon size={15} aria-hidden="true" /> {busy === 'logo' ? 'Uploading…' : logo ? 'Replace logo' : 'Upload logo'}
            </button>
            {logo && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={ro}
                onClick={() => {
                  setLogo(null);
                  setDirty(true);
                }}
              >
                Remove
              </button>
            )}
          </div>
        </Card>
        <Card title="Complete" sub={`${kit.filled} of ${kit.total} filled`}>
          <div className="od-bar" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
          {ro ? <p className="small muted">Only admins and this company's manager can change it.</p> : <div className="od-desk-only od-kit-save">{saveButton}</div>}
        </Card>
      </aside>

      <form
        id={`kit-${kit.branch_id}`}
        className="od-stack od-kit-main"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ro) void save();
        }}
      >
        <ErrorNotice error={error} />
        {groups.map((g) => (
          <Card key={g} title={g} sub={GROUP_HINT[g]}>
            <fieldset disabled={ro} className="od-form-grid od-fieldset-plain">
              {kit.fields
                .filter((f) => f.group === g)
                .map((f) =>
                  f.type === 'longtext' ? (
                    <label key={f.key} className="field od-wide">
                      <span className="label">{f.label}</span>
                      <textarea className="textarea" rows={3} value={data[f.key] ?? ''} data-no-translate onChange={(e) => set(f.key, e.target.value)} />
                    </label>
                  ) : f.key === 'language' ? (
                    <label key={f.key} className="field">
                      <span className="label">{f.label}</span>
                      <select className="select" value={data.language || ''} onChange={(e) => set('language', e.target.value)}>
                        <option value="">Same as the workspace</option>
                        <option value="ms">Bahasa Melayu</option>
                        <option value="en">English</option>
                      </select>
                    </label>
                  ) : f.key === 'accent' ? (
                    <label key={f.key} className="field">
                      <span className="label">{f.label}</span>
                      <span className="od-row-tight">
                        <input type="color" className="od-color" aria-label={f.label} value={/^#[0-9a-f]{6}$/i.test(data.accent ?? '') ? data.accent : '#13895f'} onChange={(e) => set('accent', e.target.value)} />
                        <input className="input od-mono od-grow" value={data.accent ?? ''} placeholder="#13895f" onChange={(e) => set('accent', e.target.value)} />
                      </span>
                    </label>
                  ) : (
                    <label key={f.key} className="field">
                      <span className="label">{f.label}</span>
                      <input
                        className="input"
                        value={data[f.key] ?? ''}
                        data-no-translate
                        type={f.type === 'number' ? 'number' : f.key === 'incorporated_on' ? 'date' : 'text'}
                        placeholder={f.key === 'currency' ? 'RM' : f.key === 'tax_label' ? 'SST' : f.key === 'payment_terms' ? 'e.g. 30 days from invoice' : undefined}
                        onChange={(e) => set(f.key, e.target.value)}
                      />
                    </label>
                  ),
                )}
            </fieldset>
          </Card>
        ))}
        <Card title="More facts" sub="Licence numbers, CIDB grade, MOF registration. Use them in templates as {{company.<key>}}.">
          <fieldset disabled={ro} className="od-stack-tight od-fieldset-plain">
            {custom.map((c, i) => (
              <div key={i} className="od-fact-row">
                <input
                  className="input"
                  aria-label="Name"
                  value={c.label}
                  placeholder="e.g. CIDB grade"
                  data-no-translate
                  onChange={(e) => {
                    const label = e.target.value;
                    setCustom((cs) => cs.map((x, j) => (j === i ? { ...x, label } : x)));
                    setDirty(true);
                  }}
                />
                <input
                  className="input"
                  aria-label="Value"
                  value={c.value}
                  placeholder="e.g. G7"
                  data-no-translate
                  onChange={(e) => {
                    const value = e.target.value;
                    setCustom((cs) => cs.map((x, j) => (j === i ? { ...x, value } : x)));
                    setDirty(true);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost od-icon-btn"
                  aria-label="Remove"
                  title="Remove"
                  onClick={() => {
                    setCustom((cs) => cs.filter((_, j) => j !== i));
                    setDirty(true);
                  }}
                >
                  <TrashIcon size={16} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="btn btn-sm od-fit" onClick={() => setCustom((cs) => [...cs, { key: '', label: '', value: '' }])}>
              <PlusIcon size={14} aria-hidden="true" /> Add a fact
            </button>
          </fieldset>
        </Card>
        {!ro && <div className="od-sticky-save od-phone-only">{saveButton}</div>}
      </form>
    </div>
  );
}
