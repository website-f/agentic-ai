import { Select } from '../SearchSelect';
import { useEffect, useState } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import type { RecordKind, RecordValues } from '@prima/core';
import { api, type RecordFormData } from '../api';
import { useApp } from '../App';
import { Drawer, ErrorNotice, Loading, useAction } from '../ui';
import { RecordGuide } from './GuideCard';

/**
 * Add and Edit buttons for plain records (Fauzan, 27 Oct 2026). One form, built from the record's field list in core;
 * the button shows only for the people who keep that kind of record. The server checks again on save.
 */

const kindsCache = new Map<string, Promise<RecordKind[]>>();

export function useRecordKinds(): Set<RecordKind> {
  const { me } = useApp();
  const [kinds, setKinds] = useState<Set<RecordKind>>(new Set());
  useEffect(() => {
    let live = true;
    const key = me.user.id;
    if (!kindsCache.has(key))
      kindsCache.set(
        key,
        api.recordKinds().catch(() => []),
      );
    kindsCache.get(key)!.then((k) => live && setKinds(new Set(k)));
    return () => {
      live = false;
    };
  }, [me.user.id]);
  return kinds;
}

export function RecordButton({
  kind,
  id = null,
  companyId = null,
  label,
  primary = false,
  prefill,
  onSaved,
}: {
  kind: RecordKind;
  id?: string | null;
  companyId?: string | null;
  label?: string;
  primary?: boolean;
  /** Values read from a paper (the document desk): shown filled in for the person to check before they save. */
  prefill?: RecordValues;
  /** P170: called once the record is saved (the From the Library list then drops the paper it came from). */
  onSaved?: (saved: unknown) => void;
}) {
  const kinds = useRecordKinds();
  const [open, setOpen] = useState(false);
  if (!kinds.has(kind)) return null;
  return (
    <>
      <button
        className={primary ? 'btn btn-primary' : 'btn btn-sm'}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {primary && !id && <PlusIcon size={16} weight="bold" aria-hidden="true" />}
        {label ?? (id ? 'Edit' : 'Add')}
      </button>
      {open && (
        <RecordDrawer kind={kind} id={id} companyId={companyId} prefill={prefill} onClose={() => setOpen(false)} onSaved={onSaved} />
      )}
    </>
  );
}

export function RecordDrawer({
  kind,
  id,
  companyId: given,
  prefill,
  onClose,
  onSaved,
}: {
  kind: RecordKind;
  id: string | null;
  companyId: string | null;
  prefill?: RecordValues;
  onClose: () => void;
  onSaved?: (saved: unknown) => void;
}) {
  const [companyId, setCompanyId] = useState(given);
  const [form, setForm] = useState<RecordFormData | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  useEffect(() => {
    setForm(null);
    api.recordForm(kind, id, companyId).then(setForm, setLoadError);
  }, [kind, id, companyId]);
  const adding = kind !== 'company' && (!id || (kind === 'amTenancy' && !!form && !form.values.tenant));
  const title = form ? `${adding ? 'Add' : 'Edit'} ${form.spec.label.toLowerCase()}` : adding ? 'Add' : 'Edit';
  return (
    <Drawer title={title} sub={form ? `Kept by: ${form.spec.keptBy}` : undefined} onClose={onClose}>
      {loadError && <ErrorNotice error={loadError.message} />}
      {!form && !loadError && <Loading what="the form" />}
      {form?.chooseCompany && (
        <label className="field">
          <span className="label">Which company is this for?</span>
          <Select className="select" aria-label="Company" value="" onChange={(e) => e.target.value && setCompanyId(e.target.value)}>
            <option value="">Choose…</option>
            {form.chooseCompany.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </label>
      )}
      {form && !form.chooseCompany && (
        <RecordFields
          form={prefill ? { ...form, values: { ...form.values, ...prefill } } : form}
          kind={kind}
          id={id}
          onDone={onClose}
          onSaved={onSaved}
          prefilled={!!prefill}
        />
      )}
    </Drawer>
  );
}

function RecordFields({
  form,
  kind,
  id,
  onDone,
  onSaved,
  prefilled = false,
}: {
  form: RecordFormData;
  kind: RecordKind;
  id: string | null;
  onDone: () => void;
  onSaved?: (saved: unknown) => void;
  prefilled?: boolean;
}) {
  const act = useAction();
  const [values, setValues] = useState<RecordValues>(form.values);
  // Finance's credit warning before a new post (suggestion 4): the reason to add it anyway is asked only when Prima warns.
  const [creditReason, setCreditReason] = useState('');
  const errText = typeof act.error === 'string' ? act.error : (act.error?.message ?? '');
  const creating = kind !== 'company' && (!id || (kind === 'amTenancy' && !form.values.tenant));
  const set = (k: string, v: RecordValues[string]) => setValues({ ...values, [k]: v });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {form.spec.note && <p className="muted small">{form.spec.note}</p>}
      {prefilled && (
        <div className="notice" data-tone="info" data-prefilled>
          Some fields are filled in from the paper. Check each one against the paper before you save. Nothing is saved until you press Save.
        </div>
      )}
      <RecordGuide kind={form.spec.kind} />
      {form.spec.fields
        .filter((f) => creating || !f.createOnly)
        .filter((f) => kind !== 'amTenancy' || f.key !== 'ended' || !creating)
        .map((f) => {
          const v = values[f.key];
          const label = (
            <span className="label">
              {f.label}
              {f.required ? '' : ' (optional)'}
            </span>
          );
          if (f.type === 'bool')
            return (
              <label key={f.key} className="row small" style={{ gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={v === true} onChange={(e) => set(f.key, e.target.checked)} />
                <span>
                  {f.label}
                  {f.help && <span className="muted"> · {f.help}</span>}
                </span>
              </label>
            );
          const opts = f.type === 'ref' ? (form.options[f.key] ?? []) : (f.options ?? []);
          return (
            <label key={f.key} className="field">
              {label}
              {f.type === 'select' || f.type === 'ref' ? (
                <Select
                  className="select"
                  aria-label={f.label}
                  value={v == null ? '' : String(v)}
                  onChange={(e) => set(f.key, e.target.value || null)}
                >
                  {(!f.required || v == null) && <option value="">{f.required ? 'Choose…' : 'None'}</option>}
                  {opts.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </Select>
              ) : f.type === 'textarea' ? (
                <textarea
                  className="input"
                  rows={3}
                  aria-label={f.label}
                  value={v == null ? '' : String(v)}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : (
                <input
                  className="input"
                  aria-label={f.label}
                  type={f.type === 'date' ? 'date' : 'text'}
                  inputMode={f.type === 'number' ? 'decimal' : undefined}
                  value={v == null ? '' : String(v)}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
              {f.help && <span className="muted small">{f.help}</span>}
            </label>
          );
        })}
      <ErrorNotice error={act.error} />
      {(creditReason !== '' || /Finance warning/.test(errText)) && (
        <label className="field">
          <span>Reason to add it anyway (Finance sees it)</span>
          <input className="input" value={creditReason} onChange={(e) => setCreditReason(e.target.value)} />
        </label>
      )}
      <div>
        <button
          className="btn btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () => api.saveRecord(kind, id, form.companyId, creditReason ? { ...values, creditReason } : values),
                (id || kind === 'company') && !creating ? 'Saved.' : `${form.spec.label} added.`,
              )
              .then((x) => {
                if (x) {
                  onSaved?.(x);
                  onDone();
                }
              })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}
