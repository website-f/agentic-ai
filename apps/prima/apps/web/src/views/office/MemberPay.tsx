/**
 * P170 (Fitri, 2 Dec 2026: "add a file uploader button: upload a file, or ask AI to search the Library; the file must be
 * fully flexible (any format, any sheet/tab is read); its purpose is to add more tabs/sections in each user's profile
 * page for their salary (can be manually edited), their bonuses and all").
 *
 * The Pay tab of one member's page (MemberPage.tsx): their basic salary, allowances, bonuses, deductions and other
 * lines, with totals; add, change and remove a line by hand; "Upload a file" or "Find in the Library with AI" reads a
 * file (every sheet and table), shows the lines found for this person to tick, and saves only what is confirmed. The
 * office decides who sees and changes it (api/office-pay.ts): the person reads their own; people who manage members
 * read and change others'.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BooksIcon,
  CheckCircleIcon,
  FileArrowUpIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import type { OfficeMember } from '../../api/office';
import { heldText } from '../../api/office';
import {
  officePay,
  type MemberPay,
  type PayItem,
  type PayItemIn,
  type PayKind,
  type PayLibraryFile,
  type PayPeriod,
  type PayPreview,
  type PayPreviewItem,
} from '../../api/office-pay';
import { Card, Empty, Stat, Stats } from '../../kit';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, money, useAction, useLoad, useToast } from '../../ui';
import { ConfirmDialog, Field, useChange, when } from './shared';

export const KIND_TEXT: Record<PayKind, { title: string; one: string; blurb: string }> = {
  basic: { title: 'Salary', one: 'Basic salary', blurb: 'Their basic salary or wage.' },
  allowance: { title: 'Allowances', one: 'Allowance', blurb: 'Fixed and other allowances, overtime, claims and arrears.' },
  bonus: { title: 'Bonuses', one: 'Bonus', blurb: 'Bonuses, incentives and commission.' },
  deduction: { title: 'Deductions', one: 'Deduction', blurb: 'Taken from their pay: EPF, SOCSO, EIS, tax, loans and others.' },
  other: { title: 'Other', one: 'Other', blurb: 'Employer contributions and anything else.' },
};
const KINDS: PayKind[] = ['basic', 'allowance', 'bonus', 'deduction', 'other'];
const PERIOD_TEXT: Record<PayPeriod, string> = { monthly: 'Monthly', once: 'One-off', yearly: 'Yearly' };
const HOW_TEXT: Record<string, string> = { rule: 'Read by rules', ai: 'Sorted by AI', guess: 'Not sure: check it' };
const ACTION_TEXT: Record<string, string> = { add: 'Added', edit: 'Changed', delete: 'Removed', import: 'Added from a file' };

/** RM for ringgit, else the currency's code. */
export function payMoney(v: number, currency = 'MYR'): string {
  if (currency === 'MYR') return money(v);
  return `${currency} ${v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const monthLabel = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: d.endsWith('-01') ? undefined : 'numeric', month: 'short', year: 'numeric' }) : '–';

/**
 * The lines in force: for monthly and yearly lines of the same kind and label, only the latest that has started (an
 * earlier one is history, a later one is still to come). One-off lines are all counted where they fall.
 */
function current(items: PayItem[], today = new Date().toISOString().slice(0, 10)) {
  const latest = new Map<string, PayItem>();
  const later = new Set<string>();
  for (const x of items) {
    if (x.period === 'once') continue;
    if (x.effective_on && x.effective_on > today) {
      later.add(x.id);
      continue;
    }
    const k = `${x.kind}|${x.label.trim().toLowerCase()}|${x.currency}`;
    const had = latest.get(k);
    if (!had || (x.effective_on ?? '') > (had.effective_on ?? '')) latest.set(k, x);
  }
  const inForce = new Set([...latest.values()].map((x) => x.id));
  return { inForce, later };
}

function totals(items: PayItem[]) {
  const { inForce } = current(items);
  const year = String(new Date().getFullYear());
  const monthly = (k: PayKind) =>
    items
      .filter((x) => x.kind === k && x.currency === 'MYR' && inForce.has(x.id))
      .reduce((s, x) => s + (x.period === 'yearly' ? x.amount / 12 : x.amount), 0);
  const basic = monthly('basic');
  const allowances = monthly('allowance');
  const deductions = monthly('deduction');
  const bonusYear = items
    .filter((x) => x.kind === 'bonus' && x.currency === 'MYR' && (x.effective_on ?? x.created_at).startsWith(year))
    .reduce((s, x) => s + x.amount, 0);
  return { basic, allowances, deductions, net: basic + allowances - deductions, bonusYear, year };
}

/** `ask` goes up by one when the page's "Upload a pay file" is pressed: the upload opens. */
export function PayPanel({ member, isMe, ask = 0 }: { member: OfficeMember; isMe: boolean; ask?: number }) {
  const q = useLoad(() => officePay.get(member.user_id), [member.user_id]);
  const [editing, setEditing] = useState<PayItem | 'new' | null>(null);
  const [newKind, setNewKind] = useState<PayKind>('basic');
  const [removing, setRemoving] = useState<PayItem | null>(null);
  const [importing, setImporting] = useState<'file' | 'library' | null>(null);
  const change = useChange();
  const d: MemberPay | null = q.data;
  useEffect(() => {
    if (ask > 0) setImporting('file');
  }, [ask]);

  if (q.error)
    return (
      <Card title="Pay">
        <ErrorNotice error={q.error} />
      </Card>
    );
  if (!d) return <Loading what="their pay" />;

  const t = totals(d.items);
  const { inForce, later } = current(d.items);
  const add = (k: PayKind) => {
    setNewKind(k);
    setEditing('new');
  };

  return (
    <div className="mpp-stack">
      <Card
        title="Pay"
        sub={isMe ? 'Your salary, allowances, bonuses and deductions, as HR keeps them.' : 'Salary, allowances, bonuses and deductions. Only HR, admins and the person see this.'}
        actions={
          d.can_edit ? (
            <div className="mp-actions">
              <button type="button" className="btn btn-sm" onClick={() => setImporting('file')}>
                <FileArrowUpIcon size={16} aria-hidden="true" /> Upload a file
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setImporting('library')}>
                <SparkleIcon size={16} aria-hidden="true" /> Find in the Library with AI
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => add('basic')}>
                <PlusIcon size={16} aria-hidden="true" /> Add a line
              </button>
            </div>
          ) : undefined
        }
      >
        {!d.can_edit && d.locked_reason && !isMe && <p className="small muted">{d.locked_reason}</p>}
        <Stats>
          <Stat label="Basic salary" value={money(t.basic)} note="A month, now" />
          <Stat label="Allowances" value={money(t.allowances)} note="A month, now" tone={t.allowances ? 'info' : undefined} />
          <Stat label="Deductions" value={money(t.deductions)} note="A month, now" tone={t.deductions ? 'warn' : undefined} />
          <Stat label="Net pay (estimate)" value={money(t.net)} note="Basic + allowances − deductions" tone="ok" />
          <Stat label={`Bonuses in ${t.year}`} value={money(t.bonusYear)} />
        </Stats>
        {d.items.some((x) => x.currency !== 'MYR') && <p className="small muted">Totals count ringgit lines only.</p>}
      </Card>

      {d.items.length === 0 ? (
        <Card>
          <Empty
            title="No pay lines yet"
            action={
              d.can_edit ? (
                <div className="mp-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setImporting('file')}>
                    <FileArrowUpIcon size={16} aria-hidden="true" /> Upload a pay file
                  </button>
                  <button type="button" className="btn" onClick={() => add('basic')}>
                    <PlusIcon size={16} aria-hidden="true" /> Type it in
                  </button>
                </div>
              ) : undefined
            }
          >
            {d.can_edit
              ? 'Upload a payroll sheet, payslip or letter (Excel with any number of sheets, CSV, PDF, Word), find one in the Library, or type the lines in.'
              : 'Nothing has been recorded yet.'}
          </Empty>
        </Card>
      ) : (
        KINDS.filter((k) => k !== 'other' || d.items.some((x) => x.kind === 'other')).map((k) => (
          <PayKindCard
            key={k}
            kind={k}
            items={d.items.filter((x) => x.kind === k)}
            inForce={inForce}
            later={later}
            canEdit={d.can_edit}
            onAdd={() => add(k)}
            onEdit={setEditing}
            onRemove={setRemoving}
          />
        ))
      )}

      {d.history.length > 0 && (
        <Card title="Changes" sub="Who added, changed or removed a pay line (the latest 30). The full record is in the audit log.">
          <ol className="mpp-history">
            {d.history.map((h, i) => (
              <li key={i}>
                <span className="mpp-history-what">
                  <b>{ACTION_TEXT[h.action] ?? h.action}</b> <span data-no-translate>{h.note ?? ''}</span>
                </span>
                <span className="small muted">
                  <span data-no-translate>{h.who ?? 'The office'}</span> · {when(h.ts)}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {editing && <PayItemForm member={member} item={editing === 'new' ? null : editing} kind={newKind} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog
          title="Remove this pay line?"
          body={
            <>
              <b data-no-translate>{removing.label}</b> {payMoney(removing.amount, removing.currency)}
              {removing.effective_on ? ` · ${monthLabel(removing.effective_on)}` : ''}
              {'. It stays in the audit log.'}
            </>
          }
          confirmLabel="Remove"
          danger
          run={() => change(() => officePay.remove(member.user_id, removing.id), 'Pay line removed.')}
          onClose={() => setRemoving(null)}
        />
      )}
      {importing && <PayImport member={member} mode={importing} onMode={setImporting} onClose={() => setImporting(null)} />}
    </div>
  );
}

function PayKindCard({
  kind,
  items,
  inForce,
  later,
  canEdit,
  onAdd,
  onEdit,
  onRemove,
}: {
  kind: PayKind;
  items: PayItem[];
  inForce: Set<string>;
  later: Set<string>;
  canEdit: boolean;
  onAdd: () => void;
  onEdit: (x: PayItem) => void;
  onRemove: (x: PayItem) => void;
}) {
  const info = KIND_TEXT[kind];
  const sum = items.filter((x) => x.currency === 'MYR' && (x.period === 'once' || inForce.has(x.id))).reduce((s, x) => s + x.amount, 0);
  return (
    <section className="mpp-kind" data-kind={kind} aria-labelledby={`mpp-${kind}`}>
      <header className="mpp-kind-head">
        <span className="mpp-kind-dot" aria-hidden="true" />
        <div className="mpp-kind-title">
          <h3 id={`mpp-${kind}`}>{info.title}</h3>
          <span className="small muted">{info.blurb}</span>
        </div>
        <span className="mpp-kind-sum">{items.length ? money(sum) : ''}</span>
        {canEdit && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onAdd} aria-label={`Add: ${info.one}`}>
            <PlusIcon size={15} aria-hidden="true" /> Add
          </button>
        )}
      </header>
      {items.length === 0 ? (
        <p className="small muted mpp-none">None recorded.</p>
      ) : (
        <div className="table-wrap">
          <table className="table mpp-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Amount</th>
                <th>From</th>
                <th>How often</th>
                <th>Source</th>
                {canEdit && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {items.map((x) => {
                const old = x.period !== 'once' && !inForce.has(x.id) && !later.has(x.id);
                return (
                  <tr key={x.id} data-old={old || undefined}>
                    <td data-label="Item">
                      <span className="mpp-label" data-no-translate>
                        {x.label}
                      </span>
                      {old && <Chip tone="neutral">Earlier</Chip>}
                      {later.has(x.id) && <Chip tone="info">Coming</Chip>}
                      {x.note && (
                        <small className="muted mpp-note" data-no-translate>
                          {x.note}
                        </small>
                      )}
                    </td>
                    <td data-label="Amount" className="num mpp-amount">
                      {payMoney(x.amount, x.currency)}
                    </td>
                    <td data-label="From">{monthLabel(x.effective_on)}</td>
                    <td data-label="How often">{PERIOD_TEXT[x.period]}</td>
                    <td data-label="Source">
                      <SourceTag item={x} />
                    </td>
                    {canEdit && (
                      <td className="mpp-row-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(x)} aria-label={`Change ${x.label}`}>
                          <PencilSimpleIcon size={15} aria-hidden="true" />
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRemove(x)} aria-label={`Remove ${x.label}`}>
                          <TrashIcon size={15} aria-hidden="true" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SourceTag({ item }: { item: PayItem }) {
  const by = item.updated_by_name ?? item.created_by_name;
  const title = [item.source_name, by ? `${by}, ${dateLabel(item.updated_at)}` : ''].filter(Boolean).join(' · ');
  if (item.source === 'manual')
    return (
      <span className="mpp-source" title={title}>
        Typed in
      </span>
    );
  return (
    <span className="mpp-source" title={title}>
      {item.source === 'library' ? <BooksIcon size={14} aria-hidden="true" /> : <FileArrowUpIcon size={14} aria-hidden="true" />}{' '}
      <span data-no-translate>{item.source_name || (item.source === 'library' ? 'Library' : 'File')}</span>
    </span>
  );
}

// ---------- Add or change one line ----------

const toAmount = (v: string) => {
  const t = v.replace(/[,\s]/g, '').replace(/^RM/i, '');
  return /^\d{1,11}(\.\d{1,2})?$/.test(t) ? Number(t).toFixed(2) : null;
};

function PayItemForm({ member, item, kind, onClose }: { member: OfficeMember; item: PayItem | null; kind: PayKind; onClose: () => void }) {
  const act = useAction();
  const [k, setK] = useState<PayKind>(item?.kind ?? kind);
  const [label, setLabel] = useState(item?.label ?? (kind === 'basic' ? 'Basic salary' : ''));
  const [amount, setAmount] = useState(item ? item.amount.toFixed(2) : '');
  const [currency, setCurrency] = useState(item?.currency ?? 'MYR');
  const [month, setMonth] = useState(item?.effective_on?.slice(0, 7) ?? '');
  const [period, setPeriod] = useState<PayPeriod>(item?.period ?? (kind === 'bonus' ? 'once' : 'monthly'));
  const [note, setNote] = useState(item?.note ?? '');
  const amt = toAmount(amount);
  const problem = !label.trim() ? 'Give the line a name.' : amt == null ? 'Type the amount as a number, for example 3500 or 3500.00.' : !/^[A-Z]{3}$/.test(currency) ? 'The currency is three letters, for example MYR.' : null;
  // A whole date typed before stays as it was unless the month changes.
  const effective = month ? (item?.effective_on && item.effective_on.slice(0, 7) === month ? item.effective_on : `${month}-01`) : null;

  const save = async () => {
    if (problem || amt == null) return;
    const body: PayItemIn = { kind: k, label: label.trim(), amount: amt, currency, effective_on: effective, period, note: note.trim() };
    const r = await act.run(
      () => (item ? officePay.update(member.user_id, item.id, body) : officePay.add(member.user_id, body)),
      (x) => heldText(x) ?? (item ? 'Pay line saved.' : 'Pay line added.'),
    );
    if (r) onClose();
  };

  return (
    <Drawer title={item ? 'Change a pay line' : 'Add a pay line'} sub={<span data-no-translate>{member.name}</span>} onClose={onClose}>
      <form
        className="oa-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Kind" wide>
          <div className="mpp-kinds" role="radiogroup" aria-label="Kind">
            {KINDS.map((x) => (
              <button
                key={x}
                type="button"
                role="radio"
                aria-checked={k === x}
                className="mpp-kind-pick"
                data-kind={x}
                onClick={() => {
                  setK(x);
                  if (x === 'bonus' && period === 'monthly' && !item) setPeriod('once');
                }}
              >
                {KIND_TEXT[x].one}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Name" hint="As on the payslip, for example Housing allowance or EPF." wide>
          <input className="input" value={label} maxLength={120} autoFocus={!item} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Amount">
          <input className="input mpp-amount-input" inputMode="decimal" value={amount} placeholder="0.00" onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Currency">
          <input className="input" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Field>
        <Field label="From month" hint="The month it takes effect. Leave empty if not known.">
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </Field>
        <Field label="How often">
          <select className="select" value={period} onChange={(e) => setPeriod(e.target.value as PayPeriod)}>
            {(Object.keys(PERIOD_TEXT) as PayPeriod[]).map((p) => (
              <option key={p} value={p}>
                {PERIOD_TEXT[p]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note" hint="Optional: why it changed, a letter's reference." wide>
          <textarea className="input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {problem && (label || amount) && <p className="small muted oa-wide">{problem}</p>}
        <ErrorNotice error={act.error} />
        <div className="oa-form-actions">
          <button type="button" className="btn" disabled={act.busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={act.busy || !!problem}>
            {act.busy ? 'Saving…' : item ? 'Save' : 'Add'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------- Read a file: upload one or find one in the Library, then tick what to keep ----------

const ACCEPT = '.xlsx,.xlsm,.csv,.tsv,.txt,.pdf,.docx,.pptx,.png,.jpg,.jpeg,.webp,.tif,.tiff';

function PayImport({ member, mode, onMode, onClose }: { member: OfficeMember; mode: 'file' | 'library'; onMode: (m: 'file' | 'library') => void; onClose: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [staffNo, setStaffNo] = useState('');
  const [preview, setPreview] = useState<PayPreview | null>(null);
  const [rows, setRows] = useState<(PayPreviewItem & { on: boolean })[]>([]);
  const [reading, setReading] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const show = (p: PayPreview) => {
    setPreview(p);
    setRows(p.items.map((x) => ({ ...x, on: x.selected })));
  };
  const read = async (what: string, fn: () => Promise<PayPreview>) => {
    setReading(what);
    setReadError(null);
    try {
      show(await fn());
    } catch (e) {
      setReadError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(null);
    }
  };

  const chosen = rows.filter((x) => x.on);
  const save = async () => {
    if (!preview || !chosen.length) return;
    const r = await act.run(() =>
      officePay.addMany(member.user_id, {
        items: chosen.map((x) => ({ kind: x.kind, label: x.label, amount: x.amount.toFixed(2), currency: x.currency, effective_on: x.effective_on, period: x.period })),
        source: preview.source,
        source_name: preview.file_name,
        source_file_id: preview.source_file_id,
      }),
    );
    if (r) {
      toast(heldText(r) ?? `${chosen.length} pay lines saved.`);
      onClose();
    }
  };

  return (
    <Drawer
      title={preview ? 'Check what was found' : mode === 'file' ? 'Read pay from a file' : 'Find pay in the Library'}
      sub={<span data-no-translate>{member.name}</span>}
      onClose={onClose}
    >
      <div className="mpp-import">
        {!preview && (
          <>
            <div className="seg mpp-seg" role="tablist" aria-label="Where the file is">
              <button type="button" role="tab" aria-selected={mode === 'file'} onClick={() => onMode('file')}>
                <FileArrowUpIcon size={15} aria-hidden="true" /> From this computer
              </button>
              <button type="button" role="tab" aria-selected={mode === 'library'} onClick={() => onMode('library')}>
                <BooksIcon size={15} aria-hidden="true" /> From the Library
              </button>
            </div>
            <Field label="Staff number" hint="Optional: helps find them in a sheet that lists staff numbers. Name and email are always tried.">
              <input className="input" value={staffNo} maxLength={40} autoComplete="off" onChange={(e) => setStaffNo(e.target.value)} />
            </Field>
            {mode === 'file' ? (
              <FilePick busy={!!reading} onFile={(f) => void read(f.name, () => officePay.previewFile(member.user_id, f, staffNo))} />
            ) : (
              <LibraryPick member={member} busy={!!reading} onPick={(f) => void read(f.title || f.name, () => officePay.previewLibrary(member.user_id, f.id, staffNo))} />
            )}
            {reading && (
              <p className="notice small mpp-reading" role="status">
                <span>Reading</span> <b data-no-translate>{reading}</b>
                <span>: every sheet and table, then the AI sorts any column the rules do not know…</span>
              </p>
            )}
            {readError && <ErrorNotice error={readError} />}
          </>
        )}

        {preview && (
          <PreviewTable
            preview={preview}
            rows={rows}
            setRows={setRows}
            onBack={() => {
              setPreview(null);
              setRows([]);
            }}
          />
        )}

        {preview && (
          <>
            <ErrorNotice error={act.error} />
            <div className="oa-form-actions mpp-sticky">
              <button type="button" className="btn" disabled={act.busy} onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={act.busy || !chosen.length} onClick={() => void save()}>
                <CheckCircleIcon size={16} aria-hidden="true" /> {act.busy ? 'Saving…' : `Save ${chosen.length} ticked lines`}
              </button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

function FilePick({ busy, onFile }: { busy: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className="mpp-drop"
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f && !busy) onFile(f);
      }}
    >
      <FileArrowUpIcon size={30} aria-hidden="true" />
      <b>Drop a pay file here</b>
      <span className="small muted">Excel (every sheet), CSV, PDF, Word, slides or a photo of a payslip.</span>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => input.current?.click()}>
        Choose a file
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onFile(f);
        }}
      />
      <span className="small muted">Nothing is saved until you tick the lines and save them.</span>
    </div>
  );
}

function LibraryPick({ member, busy, onPick }: { member: OfficeMember; busy: boolean; onPick: (f: PayLibraryFile) => void }) {
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const found = useLoad(() => officePay.findInLibrary(member.user_id, asked), [member.user_id, asked]);
  const files = found.data?.files ?? [];
  return (
    <div className="mpp-lib">
      <form
        className="mpp-lib-ask"
        onSubmit={(e) => {
          e.preventDefault();
          setAsked(text.trim());
        }}
      >
        <input
          className="input"
          type="search"
          value={text}
          maxLength={200}
          aria-label="What to look for"
          placeholder="For example: 2026 bonus, payroll March, offer letter"
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn" disabled={found.loading}>
          <MagnifyingGlassIcon size={15} aria-hidden="true" /> Search
        </button>
      </form>
      <p className="small muted">
        <SparkleIcon size={13} aria-hidden="true" /> <span>The AI searches the Library you can see for files about</span> <b data-no-translate>{member.name}</b>
        <span>: by words and by meaning. Files that name them come first.</span>
      </p>
      {found.error ? (
        <ErrorNotice error={found.error} />
      ) : found.loading && !found.data ? (
        <Loading what="Library files" />
      ) : files.length === 0 ? (
        <p className="small muted">No Library file seems to be about their pay. Try other words, or upload the file.</p>
      ) : (
        <ul className="mpp-lib-list">
          {files.map((f) => (
            <li key={f.id}>
              <button type="button" className="mpp-lib-file" disabled={busy} onClick={() => onPick(f)}>
                <span className="mpp-lib-name" data-no-translate>
                  {f.title || f.name}
                </span>
                {f.title && f.title !== f.name && (
                  <small className="muted" data-no-translate>
                    {f.name}
                  </small>
                )}
                {f.excerpt && (
                  <small className="muted mpp-lib-excerpt" data-no-translate>
                    {f.excerpt}
                  </small>
                )}
                <span className="mpp-lib-tags">
                  <Chip tone={f.mentions ? 'ok' : 'neutral'}>{f.why}</Chip>
                  <small className="muted">{dateLabel(f.updated_at)}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PreviewTable({
  preview,
  rows,
  setRows,
  onBack,
}: {
  preview: PayPreview;
  rows: (PayPreviewItem & { on: boolean })[];
  setRows: (fn: (r: (PayPreviewItem & { on: boolean })[]) => (PayPreviewItem & { on: boolean })[]) => void;
  onBack: () => void;
}) {
  const set = (key: string, patch: Partial<PayPreviewItem & { on: boolean }>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const allOn = rows.length > 0 && rows.every((x) => x.on);
  const bySheet = useMemo(() => {
    const m = new Map<string, (PayPreviewItem & { on: boolean })[]>();
    for (const x of rows) m.set(x.sheet, [...(m.get(x.sheet) ?? []), x]);
    return [...m.entries()];
  }, [rows]);
  const how = [...new Set(preview.matches.map((x) => x.matched_by))];
  let body: ReactNode;
  if (!rows.length)
    body = (
      <p className="notice" data-tone="warn">
        <WarningIcon size={14} aria-hidden="true" /> No pay lines for this person were found in this file.
      </p>
    );
  else
    body = (
      <>
        <label className="mpp-all">
          <input type="checkbox" checked={allOn} onChange={(e) => setRows((r) => r.map((x) => ({ ...x, on: e.target.checked })))} /> <span>Tick all</span>
        </label>
        {bySheet.map(([sheet, xs]) => (
          <section key={sheet} className="mpp-found">
            <h4 data-no-translate>{sheet}</h4>
            <ul>
              {xs.map((x) => (
                <li key={x.key} data-on={x.on || undefined}>
                  <input type="checkbox" checked={x.on} aria-label={`Keep ${x.label}`} onChange={(e) => set(x.key, { on: e.target.checked })} />
                  <span className="mpp-found-text">
                    <span className="mpp-found-label" data-no-translate>
                      {x.label}
                    </span>
                    <small className="muted">
                      {x.row ? <span>{`Row ${x.row}${x.column ? `, column ${x.column}` : ''}`}</span> : null}
                      {x.effective_on ? <span>{` · ${monthLabel(x.effective_on)}`}</span> : null}
                      <span>{` · ${HOW_TEXT[x.how] ?? x.how}`}</span>
                    </small>
                  </span>
                  <select className="select mpp-found-kind" value={x.kind} aria-label="Kind" onChange={(e) => set(x.key, { kind: e.target.value as PayKind })}>
                    {KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_TEXT[k].one}
                      </option>
                    ))}
                  </select>
                  <span className="mpp-found-amount">{payMoney(x.amount, x.currency)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </>
    );
  return (
    <div className="mpp-preview">
      <div className="mpp-preview-head">
        <span>
          <span className="muted small">File</span> <b data-no-translate>{preview.file_name}</b>
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          Choose another file
        </button>
      </div>
      <div className="mpp-preview-facts">
        <Chip tone="info">{`${preview.sheets.length} sheets or tables read`}</Chip>
        {how.length > 0 && <Chip tone="ok">{`Found by ${how.join(', ')}`}</Chip>}
        {preview.others > 0 && <Chip tone="neutral">{`${preview.others} other people left out`}</Chip>}
        {preview.ai_used && (
          <Chip tone="info">
            <SparkleIcon size={12} aria-hidden="true" /> AI sorted some columns
          </Chip>
        )}
      </div>
      {preview.notes.map((n, i) => (
        <p key={i} className="notice small" data-tone="warn">
          {n}
        </p>
      ))}
      {body}
      <p className="small muted">Totals and net pay are left out: they are worked out from the lines. Change a line’s kind before saving if it is wrong.</p>
    </div>
  );
}
