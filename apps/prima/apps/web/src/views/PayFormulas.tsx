import { Select } from '../SearchSelect';
import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { api, type JaPayLearn, type PayFormulaBoard, type PayFormulaSaveInput } from '../api';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useAction, useLoad } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import { SopHelp } from '../sop/SopHelp';
import { rm } from '../money';

/**
 * Pay formulas (Fauzan, 5 Nov 2026): the ACT Director sets the guard salary formula for the whole group, a region, a
 * company or a site, starting with a full month of 12-hour shifts with 2, 2.5 or 3 hours of rest a day, and the driver
 * overtime formula. The ACT team prepares amount changes; the ACT Director makes them live. Group leadership sees.
 */

type Row = PayFormulaBoard['formulas'][number];
type Formula = Row['formula'];
type Kind = Formula['kind'];
type Amounts = Formula['amounts'];
type Scope = PayFormulaBoard['uses'][number]['use']['scope'];

const KIND: Record<Kind, string> = { guard_shift: 'Guard salary (shift)', driver_ot: 'Driver overtime', staff_ot: 'Staff overtime' };
const SCOPE: Record<Scope, string> = {
  group: 'Whole group',
  region: 'Region',
  company: 'Company',
  site: 'Site',
  post: 'Post at a site',
  person: 'One guard (own shift terms)',
};
const SCOPES: Record<Kind, Scope[]> = {
  guard_shift: ['group', 'region', 'company', 'site', 'post', 'person'],
  driver_ot: ['group', 'region', 'company'],
  staff_ot: ['group', 'region', 'company'],
};
const STATUS: Record<Formula['status'], [string, 'ok' | 'warn' | 'crit' | 'info']> = {
  draft: ['Waiting for the ACT Director', 'warn'],
  live: ['Set live', 'ok'],
  rejected: ['Sent back', 'crit'],
  withdrawn: ['Withdrawn', 'info'],
};
const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};

export function PayFormulasView() {
  const { data, error } = useLoad(() => api.payFormulaBoard(), []);
  const [editing, setEditing] = useState<{ from: Formula | null; kind: Kind } | null>(null);
  if (error)
    return (
      <div className="page">
        <h1>Pay formulas</h1>
        <p className="muted">Only ACT and group leadership see the pay formulas.</p>
      </div>
    );
  if (!data) return <Loading what="pay formulas" />;
  const act = data.role === 'director' || data.role === 'team';
  const drafts = data.formulas.filter((r) => r.formula.status === 'draft');
  const live = data.formulas.filter((r) => r.formula.status === 'live');
  const old = data.formulas.filter((r) => r.formula.status === 'rejected' || r.formula.status === 'withdrawn');
  return (
    <div className="page">
      <div className="page-head">
        <h1>Pay formulas</h1>
        <Help>
          <p>
            How guard salary and driver overtime are counted. The ACT Director sets each formula and decides where it is used: the whole
            group, a region, a company or a site. The narrowest one wins. The ACT team can prepare amount changes for the Director. Group
            leadership sees everything here.
          </p>
          <p>
            {data.role === 'director'
              ? data.canSetLaw
                ? 'You are the CEO: you set formulas, where they are used, and the pay law settings.'
                : 'You are the ACT Director: you set formulas and where they are used.'
              : data.role === 'team'
                ? 'You are in ACT: you prepare amount changes; the ACT Director makes them live.'
                : 'You can see the formulas. ACT sets them.'}
          </p>
          <p>
            Test data. The amounts are placeholders (minimum wage, no allowances) until ACT sets the real ones. The ACT Director&apos;s
            amounts are saved as chosen; labour law points are flagged here and to the CEO. A formula counts pay; it does not pay anyone.
          </p>
        </Help>
        <div className="row" style={{ marginTop: 8 }}>
          <SopHelp id="pay-formula" />
        </div>
        {!data.ready && (
          <p className="notice" data-tone="warn">
            Pay formulas are not switched on in this database yet. Nothing can be saved until the pay formulas module is installed with
            approval.
          </p>
        )}
      </div>

      {act && data.ready && !editing && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          <button className="btn btn-sm btn-primary" onClick={() => setEditing({ from: null, kind: 'guard_shift' })}>
            New guard salary formula
          </button>
          <button className="btn btn-sm" onClick={() => setEditing({ from: null, kind: 'driver_ot' })}>
            New driver overtime formula
          </button>
          <button className="btn btn-sm" onClick={() => setEditing({ from: null, kind: 'staff_ot' })}>
            New staff overtime formula
          </button>
        </div>
      )}
      {editing && <FormulaForm data={data} from={editing.from} kind={editing.kind} onDone={() => setEditing(null)} />}

      {drafts.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>Changes waiting for the ACT Director</h2>
            <Chip tone="warn">{String(drafts.length)}</Chip>
          </div>
          <div className="list">
            {drafts.map((r) => (
              <FormulaCard key={r.formula.id} r={r} data={data} onEdit={(f) => setEditing({ from: f, kind: f.kind })} />
            ))}
          </div>
        </section>
      )}

      <Uses data={data} />
      <JaLearn />
      <Checker data={data} />
      <LawSettings data={data} />

      <section className="panel">
        <div className="panel-head">
          <h2>Formulas</h2>
        </div>
        {live.length === 0 && <div className="empty">No formula is set yet.</div>}
        {/* P107: a data table (search, kind and status filters, sort, pages; cards on a phone). Each formula's amounts, flags,
            buttons and worked month stay under its row, as on the card before. */}
        {live.length + old.length > 0 && (
          <div className="panel-body">
            <DataTable
              label="Formulas"
              stateKey="payformulas.formulas"
              rows={[...live, ...old]}
              rowKey={(r) => r.formula.id}
              searchText={(r) => `${r.formula.preparedBy} ${r.formula.reason}`}
              columns={formulaColumns(data.month)}
              filters={FORMULA_FILTERS}
              rowDetail={(r) => (
                <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                  <FormulaBody r={r} data={data} onEdit={(f) => setEditing({ from: f, kind: f.kind })} />
                </div>
              )}
            />
          </div>
        )}
      </section>
    </div>
  );
}

function amountSummary(kind: Kind, a: Amounts): string {
  const base = `Basic ${rm(a.basicMonthly)} · ${a.normalHoursPerDay} normal hours a day, ${a.workDaysPerWeek} days a week · overtime ${a.otNormalRate}x, rest day ${a.otRestDayRate}x, public holiday ${a.otPublicHolidayRate}x`;
  if (kind === 'guard_shift')
    return `${a.shiftHours}-hour shift, ${a.restHours} hours rest${a.restRelieved ? ' (relieved, unpaid)' : ' (not relieved, paid)'} · ${
      a.payMode === 'roster_hybrid'
        ? `roster engine, ${a.normalWorkingDaysPerMonth ?? 26} working days${a.otRateBase === 'fixed' && a.otFixedBase ? `, OT base ${rm(a.otFixedBase)}` : ''}`
        : a.payMode === 'hourly'
          ? `paid by the hour${a.hourlyRate ? ` at ${rm(a.hourlyRate)}` : ''}`
          : `count of days, full month ${a.fullMonthDays} days`
    } · ${base}`;
  const extras = [
    a.otMealAllowance ? `meal ${rm(a.otMealAllowance)} after ${a.mealAfterHours} hours` : '',
    a.outstationPerNight ? `outstation ${rm(a.outstationPerNight)} a night` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return `${base}${extras ? ` · ${extras}` : ''}`;
}

/** P107: whether a formula counts pay this month, for the Formulas table ('' for drafts, sent back and withdrawn). */
function inForceText(r: Row, month: string): string {
  const f = r.formula;
  return r.inForce
    ? 'In force this month'
    : f.status === 'live' && f.effectiveFrom > month
      ? 'Starts later'
      : f.status === 'live'
        ? 'Replaced'
        : '';
}

/** P107: the Formulas table's columns; the rest of each formula (FormulaBody) sits under its row. */
function formulaColumns(month: string): DtColumn<Row>[] {
  return [
    {
      id: 'name',
      label: 'Name',
      value: (r) => r.formula.name,
      render: (r) => <span style={{ fontWeight: 600 }}>{r.formula.name}</span>,
      phone: 'title',
    },
    { id: 'code', label: 'Code', value: (r) => `${r.formula.code} v${r.formula.version}`, phone: 'sub' },
    { id: 'kind', label: 'Kind', value: (r) => KIND[r.formula.kind], translate: true },
    { id: 'from', label: 'From', value: (r) => r.formula.effectiveFrom, sort: 'date', render: (r) => r.formula.effectiveFrom },
    { id: 'inForce', label: 'In force', value: (r) => inForceText(r, month) || null, translate: true },
    {
      id: 'status',
      label: 'Status',
      value: (r) => STATUS[r.formula.status][0],
      translate: true,
      render: (r) => <Chip tone={STATUS[r.formula.status][1]}>{STATUS[r.formula.status][0]}</Chip>,
    },
  ];
}
const FORMULA_FILTERS: DtFilter<Row>[] = [
  { id: 'kind', label: 'Kind', value: (r) => r.formula.kind, optionLabel: (v) => KIND[v as Kind] ?? v },
  { id: 'status', label: 'Status', value: (r) => r.formula.status, optionLabel: (v) => STATUS[v as Formula['status']]?.[0] ?? v },
];

function FormulaCard({ r, data, onEdit }: { r: Row; data: PayFormulaBoard; onEdit: (f: Formula) => void }) {
  const f = r.formula;
  const [label, tone] = STATUS[f.status];
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {f.name} · {f.code} v{f.version}
          </div>
          <div className="muted small">
            {KIND[f.kind]} · from {f.effectiveFrom}
            {r.inForce
              ? ' · in force this month'
              : f.status === 'live' && f.effectiveFrom > data.month
                ? ' · starts later'
                : f.status === 'live'
                  ? ' · replaced'
                  : ''}
          </div>
        </div>
        <Chip tone={tone}>{label}</Chip>
      </div>
      <FormulaBody r={r} data={data} onEdit={onEdit} />
    </div>
  );
}

/** A formula's amounts, where it is used, who prepared it, its law flags, its buttons and the worked month (P107: shared by
 *  the waiting card and the Formulas table row). */
function FormulaBody({ r, data, onEdit }: { r: Row; data: PayFormulaBoard; onEdit: (f: Formula) => void }) {
  const f = r.formula;
  const [open, setOpen] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [note, setNote] = useState('');
  const act = useAction();
  const [label] = STATUS[f.status];
  const isAct = data.role === 'director' || data.role === 'team';
  const usedAt = data.uses.filter((u) => u.current && u.use.formulaCode === f.code).map((u) => u.placeName);
  const flags = f.status === 'draft' || r.inForce ? r.check.flags : f.lawFlags;
  return (
    <>
      <div className="small">{amountSummary(f.kind, f.amounts)}</div>
      {f.amounts.fixedAllowances.length > 0 && (
        <div className="small">Fixed allowances: {f.amounts.fixedAllowances.map((x) => `${x.label} ${rm(x.amount)}`).join(', ')}</div>
      )}
      {usedAt.length > 0 && <div className="small">Used for: {usedAt.join(', ')}</div>}
      <div className="muted small">
        Prepared by {f.preparedBy} {dateTimeLabel(f.preparedAt)}: {f.reason}
        {f.decidedBy && f.decidedById !== f.preparedById
          ? ` · ${label} by ${f.decidedBy}${f.decisionNote ? `: ${f.decisionNote}` : ''}`
          : ''}
      </div>
      {flags.length > 0 && (
        <div className="notice" data-tone="warn" style={{ margin: 0 }}>
          <div style={{ fontWeight: 600 }}>Labour law flags (shown to the CEO)</div>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            {flags.map((x) => (
              <li key={x} className="small">
                {x}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn btn-sm btn-ghost" onClick={() => setOpen(!open)}>
          {open ? 'Hide the worked month' : 'Show a worked month'}
        </button>
        {isAct && data.ready && f.status === 'live' && (
          <button className="btn btn-sm" onClick={() => onEdit(f)}>
            Change amounts
          </button>
        )}
        {data.role === 'director' && data.ready && f.status === 'draft' && !deciding && (
          <button className="btn btn-sm btn-primary" onClick={() => setDeciding(true)}>
            Decide
          </button>
        )}
        {r.mine && data.ready && f.status === 'draft' && (
          <button
            data-step="final"
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.withdrawPayFormula(f.id), 'Withdrawn.')}
          >
            Withdraw
          </button>
        )}
      </div>
      {deciding && (
        <>
          <Named label="Reason for your decision">
            <input
              className="input"
              style={{ width: '100%', boxSizing: 'border-box' }}
              aria-label="Reason for your decision"
              placeholder="Reason for your decision (required)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy}
              onClick={() => act.run(() => api.decidePayFormula(f.id, true, note), 'Set. The formula is live from its month.')}
            >
              Set it live
            </button>
            <button
              className="btn btn-sm btn-decide-no"
              disabled={act.busy}
              onClick={() => act.run(() => api.decidePayFormula(f.id, false, note), 'Sent back.')}
            >
              Send back
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setDeciding(false)}>
              Close
            </button>
          </div>
        </>
      )}
      <ErrorNotice error={act.error} />
      {open && <Worked example={r.example} kind={f.kind} />}
    </>
  );
}

function Worked({ example, kind }: { example: Row['example']; kind: Kind }) {
  return (
    <div>
      <div className="muted small">
        {kind === 'guard_shift'
          ? 'A full month: every normal working day, no rest days or public holidays worked.'
          : 'Example: 20 overtime hours on working days and 2 rest days worked.'}{' '}
        Daily rate {rm(example.dailyRate)} (basic / 26), hourly rate {rm(example.hourlyRate)} (daily / normal hours), {example.otHours}{' '}
        overtime hours.
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Quantity</th>
              <th>Rate</th>
              <th style={{ textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {example.lines.map((l) => (
              <tr key={l.label}>
                <td>{l.label}</td>
                <td>{l.qty == null ? '' : `${l.qty} ${l.unit}${l.qty === 1 ? '' : 's'}`}</td>
                <td>{l.rate == null ? '' : rm(l.rate)}</td>
                <td style={{ textAlign: 'right' }}>{rm(l.amount)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={3} style={{ fontWeight: 600 }}>
                Gross before EPF, SOCSO, EIS and tax
              </td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{rm(example.gross)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {example.overOtCap && <div className="small">More than 104 overtime hours this month: over the monthly overtime limit.</div>}
    </div>
  );
}

const NUM_FIELDS: { k: keyof Amounts; label: string; step: string; kinds: Kind[] }[] = [
  { k: 'basicMonthly', label: 'Basic pay a month (RM)', step: '0.01', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'shiftHours', label: 'Shift length (hours)', step: '0.5', kinds: ['guard_shift'] },
  { k: 'restHours', label: 'Rest in the shift (hours)', step: '0.5', kinds: ['guard_shift'] },
  { k: 'fullMonthDays', label: 'Days counted as a full month', step: '1', kinds: ['guard_shift'] },
  { k: 'normalHoursPerDay', label: 'Normal hours a day', step: '0.5', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'workDaysPerWeek', label: 'Working days a week', step: '0.5', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'otNormalRate', label: 'Overtime, working day (x hourly)', step: '0.1', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'otRestDayRate', label: 'Overtime, rest day (x hourly)', step: '0.1', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'otPublicHolidayRate', label: 'Overtime, public holiday (x hourly)', step: '0.1', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  { k: 'restDayDays', label: 'Rest day worked (extra days’ wages)', step: '0.5', kinds: ['guard_shift', 'driver_ot', 'staff_ot'] },
  {
    k: 'publicHolidayDays',
    label: 'Public holiday worked (extra days’ wages)',
    step: '0.5',
    kinds: ['guard_shift', 'driver_ot', 'staff_ot'],
  },
  { k: 'fixedOtHoursPerMonth', label: 'Fixed overtime (hours a month, 0 = none)', step: '0.5', kinds: ['guard_shift'] },
  { k: 'dailyRate', label: 'Daily-rated guard: RM a day (0 = monthly basic)', step: '0.01', kinds: ['guard_shift'] },
  { k: 'otMealAllowance', label: 'Overtime meal allowance (RM a day, 0 = none)', step: '0.01', kinds: ['driver_ot', 'staff_ot'] },
  { k: 'mealAfterHours', label: 'Meal allowance after (overtime hours)', step: '0.5', kinds: ['driver_ot', 'staff_ot'] },
  { k: 'outstationPerNight', label: 'Outstation allowance (RM a night, 0 = none)', step: '0.01', kinds: ['driver_ot', 'staff_ot'] },
];

const BLANK: Record<Kind, Amounts> = {
  guard_shift: {
    basicMonthly: 1700,
    normalHoursPerDay: 7.5,
    workDaysPerWeek: 6,
    otNormalRate: 1.5,
    otRestDayRate: 2,
    otPublicHolidayRate: 3,
    restDayDays: 1,
    publicHolidayDays: 2,
    fixedAllowances: [],
    shiftHours: 12,
    restHours: 2,
    restRelieved: true,
    fullMonthDays: 26,
    multiSite: 'main_site',
    holidaysArePaidDays: true,
    deductShortDays: true,
    epfOnRestHolidayPay: false,
  },
  driver_ot: {
    basicMonthly: 1700,
    normalHoursPerDay: 8,
    workDaysPerWeek: 5.5,
    otNormalRate: 1.5,
    otRestDayRate: 2,
    otPublicHolidayRate: 3,
    restDayDays: 1,
    publicHolidayDays: 2,
    fixedAllowances: [],
    otMealAllowance: 0,
    mealAfterHours: 3,
    outstationPerNight: 0,
  },
  staff_ot: {
    basicMonthly: 1700,
    normalHoursPerDay: 8,
    workDaysPerWeek: 5.5,
    otNormalRate: 1.5,
    otRestDayRate: 2,
    otPublicHolidayRate: 3,
    restDayDays: 1,
    publicHolidayDays: 2,
    fixedAllowances: [],
    otMealAllowance: 0,
    mealAfterHours: 3,
    outstationPerNight: 0,
  },
};

function FormulaForm({ data, from, kind, onDone }: { data: PayFormulaBoard; from: Formula | null; kind: Kind; onDone: () => void }) {
  const [name, setName] = useState(from?.name ?? '');
  const [month, setMonth] = useState(
    from ? (from.effectiveFrom > data.month ? from.effectiveFrom : nextMonth(data.month)) : nextMonth(data.month),
  );
  const [a, setA] = useState<Amounts>(() => JSON.parse(JSON.stringify(from?.amounts ?? BLANK[kind])) as Amounts);
  const [reason, setReason] = useState('');
  const act = useAction();
  const director = data.role === 'director';
  const set = (k: keyof Amounts, v: string) => setA({ ...a, [k]: v === '' ? ('' as unknown as number) : Number(v) });
  const save = () => {
    const input: PayFormulaSaveInput = { code: from?.code ?? null, kind, name, effectiveFrom: month, amounts: a, reason };
    return act
      .run(() => api.savePayFormula(input), director ? 'Set. The formula is live from its month.' : 'Saved for the ACT Director to decide.')
      .then((r) => {
        if (r) onDone();
      });
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{from ? `Change ${from.code}: new version` : `New ${KIND[kind].toLowerCase()} formula`}</h2>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        <label className="small" style={{ display: 'grid', gap: 4 }}>
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 12-hour shift, 2 hours rest" />
        </label>
        <label className="small" style={{ display: 'grid', gap: 4 }}>
          Starts from (month)
          <input className="input" type="month" min={data.month} value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {NUM_FIELDS.filter((x) => x.kinds.includes(kind)).map((x) => (
          <label key={x.k} className="small" style={{ display: 'grid', gap: 4 }}>
            {x.label}
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min="0"
              step={x.step}
              value={String(a[x.k] ?? '')}
              onChange={(e) => set(x.k, e.target.value)}
            />
          </label>
        ))}
      </div>
      {kind === 'guard_shift' && (
        <label className="small row" style={{ gap: 6, marginTop: 8 }}>
          <input type="checkbox" checked={!!a.restRelieved} onChange={(e) => setA({ ...a, restRelieved: e.target.checked })} />
          The guard is relieved from the post during the rest (a relief guard covers, or the guard may leave). Untick if the guard stays at
          the post: the rest is then paid.
        </label>
      )}
      {kind === 'guard_shift' && (
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
          <div className="small" style={{ fontWeight: 600 }}>
            Guard pay run
          </div>
          <label className="small" style={{ display: 'grid', gap: 4, maxWidth: 420 }}>
            A month at more than one site
            <select
              className="input"
              value={a.multiSite ?? 'main_site'}
              onChange={(e) => setA({ ...a, multiSite: e.target.value as 'main_site' | 'per_site' })}
            >
              <option value="main_site">Pay the whole month on the main site's formula</option>
              <option value="per_site">Pay each day's overtime and extra pay at its own site's formula</option>
            </select>
          </label>
          <label className="small row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={a.holidaysArePaidDays !== false}
              onChange={(e) => setA({ ...a, holidaysArePaidDays: e.target.checked })}
            />
            Public holidays are paid days in the month, worked or not
          </label>
          <label className="small row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={a.deductShortDays !== false}
              onChange={(e) => setA({ ...a, deductShortDays: e.target.checked })}
            />
            Deduct days short of the full month at the daily rate (untick: only approved unpaid leave is deducted)
          </label>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }} data-pay-items>
            <label className="small" style={{ display: 'grid', gap: 4 }}>
              Fixed hour pay, non-Malaysian guards (hours a month)
              <input
                className="input"
                type="number"
                min="0"
                step="0.5"
                value={String(a.foreignFixedHours?.hoursPerMonth ?? '')}
                onChange={(e) =>
                  setA({
                    ...a,
                    foreignFixedHours: { hoursPerMonth: Number(e.target.value), ratePerHour: a.foreignFixedHours?.ratePerHour ?? 0 },
                  })
                }
              />
            </label>
            <label className="small" style={{ display: 'grid', gap: 4 }}>
              Fixed hour pay rate (RM an hour)
              <input
                className="input"
                type="number"
                min="0"
                step="0.01"
                value={String(a.foreignFixedHours?.ratePerHour ?? '')}
                onChange={(e) =>
                  setA({
                    ...a,
                    foreignFixedHours: { hoursPerMonth: a.foreignFixedHours?.hoursPerMonth ?? 0, ratePerHour: Number(e.target.value) },
                  })
                }
              />
            </label>
          </div>
          <label className="small row" style={{ gap: 6 }}>
            <input type="checkbox" checked={!!a.pay31stDay} onChange={(e) => setA({ ...a, pay31stDay: e.target.checked })} />
            In a 31-day month, a guard who works the 31st is paid one more day (31st day pay)
          </label>
          <div className="small" style={{ fontWeight: 600, marginTop: 6 }} data-pay-mode>
            How this formula pays (Part O)
          </div>
          <label className="small" style={{ display: 'grid', gap: 4, maxWidth: 420 }}>
            Pay method
            <select
              className="input"
              value={a.payMode ?? 'count_days'}
              onChange={(e) => setA({ ...a, payMode: e.target.value as 'count_days' | 'roster_hybrid' | 'hourly' })}
            >
              <option value="count_days">Count of days (the old method)</option>
              <option value="roster_hybrid">Roster engine: basic guaranteed, overtime from verified duty minutes</option>
              <option value="hourly">Paid by the hour</option>
            </select>
          </label>
          {(a.payMode === 'roster_hybrid' || a.payMode === 'hourly') && (
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Normal working days a month (part month and unpaid days)
                <input
                  className="input"
                  type="number"
                  min="20"
                  max="31"
                  step="1"
                  value={String(a.normalWorkingDaysPerMonth ?? 26)}
                  onChange={(e) => set('normalWorkingDaysPerMonth', e.target.value)}
                />
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Part month counted by
                <select
                  className="input"
                  value={a.incompleteMonthMethod ?? 'working_days'}
                  onChange={(e) => setA({ ...a, incompleteMonthMethod: e.target.value as 'working_days' | 's18A_calendar' })}
                >
                  <option value="working_days">Normal working days</option>
                  <option value="s18A_calendar">Calendar days (EA s.18A)</option>
                </select>
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Overtime base
                <select
                  className="input"
                  value={a.otRateBase ?? 'statutory'}
                  onChange={(e) => setA({ ...a, otRateBase: e.target.value as 'statutory' | 'fixed' })}
                >
                  <option value="statutory">Statutory (basic / 26 / normal hours)</option>
                  <option value="fixed">Fixed RM an hour (the higher of this and statutory is paid)</option>
                </select>
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Fixed base (RM an hour, e.g. 8.72)
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={String(a.otFixedBase ?? '')}
                  onChange={(e) => set('otFixedBase', e.target.value)}
                />
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Overtime rate rounding
                <select
                  className="input"
                  value={a.otRateRounding ?? 'exact'}
                  onChange={(e) => setA({ ...a, otRateRounding: e.target.value as 'rate_to_sen_first' | 'exact' })}
                >
                  <option value="rate_to_sen_first">Rate to the sen first (8.72 x 1.5 = 13.08)</option>
                  <option value="exact">Exact until the final sum</option>
                </select>
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Work on an extra OFF day
                <select
                  className="input"
                  value={a.restDayExtraTreatment ?? 'same_as_rest_day'}
                  onChange={(e) =>
                    setA({ ...a, restDayExtraTreatment: e.target.value as 'same_as_rest_day' | 'ordinary_ot' | 'ask_each_time' })
                  }
                >
                  <option value="same_as_rest_day">Paid like rest-day work</option>
                  <option value="ordinary_ot">Ordinary overtime</option>
                  <option value="ask_each_time">Held for a decision each time</option>
                </select>
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Rest-day normal hours paid at
                <select
                  className="input"
                  value={a.restDayNormalRateBase ?? 'statutory'}
                  onChange={(e) => setA({ ...a, restDayNormalRateBase: e.target.value as 'statutory' | 'fixed' })}
                >
                  <option value="statutory">Statutory</option>
                  <option value="fixed">The fixed base (higher of this and statutory)</option>
                </select>
              </label>
              <label className="small" style={{ display: 'grid', gap: 4 }}>
                Rest-day hours above normal (x base)
                <input
                  className="input"
                  type="number"
                  min="2"
                  step="0.1"
                  value={String(a.restDayOtMultiplier ?? a.otRestDayRate)}
                  onChange={(e) => set('restDayOtMultiplier', e.target.value)}
                />
              </label>
              {a.payMode === 'hourly' && (
                <label className="small" style={{ display: 'grid', gap: 4 }}>
                  Hourly rate (RM a normal hour)
                  <input
                    className="input"
                    type="number"
                    min="0"
                    step="0.01"
                    value={String(a.hourlyRate ?? '')}
                    onChange={(e) => set('hourlyRate', e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          <div className="small muted" data-epf-note>
            EPF is not charged on overtime or on pay for work on rest days and public holidays. SOCSO, EIS and LINDUNG count all of it.
          </div>
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <div className="small" style={{ fontWeight: 600 }}>
          Fixed allowances
        </div>
        {a.fixedAllowances.map((x, i) => (
          <div key={i} className="row" style={{ gap: 6, marginTop: 4 }}>
            <Named label="Allowance name">
              <input
                className="input"
                aria-label="Allowance name"

                value={x.label}
                onChange={(e) =>
                  setA({ ...a, fixedAllowances: a.fixedAllowances.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)) })
                }
              />
            </Named>
            <Named label="Allowance amount (RM)">
              <input
                className="input"
                aria-label="Allowance amount (RM)"
                type="number"
                min="0"
                step="0.01"
                value={String(x.amount)}
                onChange={(e) =>
                  setA({ ...a, fixedAllowances: a.fixedAllowances.map((y, j) => (j === i ? { ...y, amount: Number(e.target.value) } : y)) })
                }
              />
            </Named>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => setA({ ...a, fixedAllowances: a.fixedAllowances.filter((_, j) => j !== i) })}
            >
              Remove
            </button>
          </div>
        ))}
        {a.fixedAllowances.length < 10 && (
          <button
            className="btn btn-sm btn-ghost"
            style={{ marginTop: 4 }}
            onClick={() => setA({ ...a, fixedAllowances: [...a.fixedAllowances, { label: '', amount: 0 }] })}
          >
            Add allowance
          </button>
        )}
      </div>
      <label className="small" style={{ display: 'grid', gap: 4, marginTop: 8 }}>
        Reason (kept with the formula)
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this formula or change" />
      </label>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6, marginTop: 8 }}>
        <button className="btn btn-primary btn-sm" disabled={act.busy} onClick={save}>
          {director ? 'Set it live' : 'Send to the ACT Director'}
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
}

function Uses({ data }: { data: PayFormulaBoard }) {
  const [kind, setKind] = useState<Kind>('guard_shift');
  const [scope, setScope] = useState<Scope>('site');
  const [scopeId, setScopeId] = useState('');
  const [code, setCode] = useState('');
  const [month, setMonth] = useState(nextMonth(data.month));
  const [reason, setReason] = useState('');
  const act = useAction();
  const director = data.role === 'director' && data.ready;
  const places =
    scope === 'region'
      ? data.places.regions
      : scope === 'company'
        ? data.places.companies
        : scope === 'site'
          ? data.places.sites
          : scope === 'post'
            ? data.places.posts
            : [];
  const codes = [
    ...new Map(
      data.formulas.filter((r) => r.formula.status === 'live' && r.formula.kind === kind).map((r) => [r.formula.code, r.formula.name]),
    ).entries(),
  ];
  type Use = PayFormulaBoard['uses'][number];
  const statusOf = (u: Use) => (u.current ? (u.use.effectiveFrom > data.month ? `From ${u.use.effectiveFrom}` : 'Current') : 'Replaced');
  const formulaNames = new Map(
    data.uses.filter((u) => u.use.formulaCode).map((u) => [u.use.formulaCode as string, `${u.formulaName} (${u.use.formulaCode})`]),
  );
  const columns: DtColumn<Use>[] = [
    {
      id: 'place',
      label: 'Place',
      value: (u) => (u.use.scope === 'group' ? SCOPE.group : u.placeName),
      render: (u) => (
        <span style={{ fontWeight: 600 }}>
          {KIND[u.use.kind]} · {SCOPE[u.use.scope]}
          {u.use.scope === 'group' ? '' : `: ${u.placeName}`}
        </span>
      ),
      phone: 'title',
    },
    {
      id: 'formula',
      label: 'Formula',
      value: (u) => u.formulaName,
      render: (u) => (
        <>
          {u.formulaName}
          {u.use.formulaCode ? ` (${u.use.formulaCode})` : ''}
        </>
      ),
      phone: 'sub',
    },
    { id: 'from', label: 'From', value: (u) => u.use.effectiveFrom, sort: 'date', render: (u) => u.use.effectiveFrom },
    {
      id: 'setBy',
      label: 'Set by',
      value: (u) => u.use.setBy,
      render: (u) => (
        <span className="small">
          {u.use.setBy}, {dateTimeLabel(u.use.setAt)}
          <span className="muted">: {u.use.reason}</span>
        </span>
      ),
    },
    {
      id: 'status',
      label: 'Status',
      value: statusOf,
      translate: true,
      render: (u) => <Chip tone={u.current ? (u.use.effectiveFrom > data.month ? 'info' : 'ok') : 'info'}>{statusOf(u)}</Chip>,
    },
  ];
  const filters: DtFilter<Use>[] = [
    { id: 'kind', label: 'Kind of pay', value: (u) => u.use.kind, optionLabel: (v) => KIND[v as Kind] ?? v },
    { id: 'scope', label: 'Applies to', value: (u) => u.use.scope, optionLabel: (v) => SCOPE[v as Scope] ?? v },
    { id: 'formula', label: 'Formula', value: (u) => u.use.formulaCode ?? null, optionLabel: (v) => formulaNames.get(v) ?? v },
    // The old "Show earlier choices" button: current choices first, as before; Replaced or All on request.
    {
      id: 'when',
      label: 'Status',
      value: (u) => (u.current ? 'current' : 'replaced'),
      options: [
        { value: 'current', label: 'Current' },
        { value: 'replaced', label: 'Replaced' },
      ],
    },
  ];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Where each formula is used</h2>
      </div>
      {/* P107: a data table (search, kind, place type, formula and status filters, sort, pages; cards on a phone). The status
          filter starts on Current, as the list did before "Show earlier choices". */}
      <div className="panel-body">
        <DataTable
          label="Where each formula is used"
          stateKey="payformulas.uses"
          rows={data.uses}
          rowKey={(u) => u.use.id}
          searchText={(u) => `${u.use.formulaCode ?? ''} ${u.use.reason}`}
          columns={columns}
          filters={filters}
          defaults={{ f: { when: 'current' } }}
          empty={<div className="empty">Nothing chosen yet.</div>}
        />
      </div>
      {director && (
        <div style={{ marginTop: 10 }}>
          <div className="small" style={{ fontWeight: 600 }}>
            Choose the formula for a place
          </div>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', marginTop: 4 }}>
            <Named label="Kind of pay">
              <select
                className="input"
                aria-label="Kind of pay"
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as Kind;
                  setKind(k);
                  if (!SCOPES[k].includes(scope)) setScope('company');
                  setCode('');
                }}
              >
                <option value="guard_shift">{KIND.guard_shift}</option>
                <option value="driver_ot">{KIND.driver_ot}</option>
                <option value="staff_ot">{KIND.staff_ot}</option>
              </select>
            </Named>
            <Named label="Applies to">
              <Select
                className="input"
                aria-label="Applies to"
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value as Scope);
                  setScopeId('');
                }}
              >
                {SCOPES[kind].map((s) => (
                  <option key={s} value={s}>
                    {SCOPE[s]}
                  </option>
                ))}
              </Select>
            </Named>
            {scope === 'person' && (
              <Named label="Guard's staff number">
                <input
                  className="input"
                  aria-label="Guard's staff number"
                  placeholder="Staff number"
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value.trim())}
                />
              </Named>
            )}
            {scope !== 'group' && scope !== 'person' && (
              <Named label="Place">
                <Select className="input" aria-label="Place" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                  <option value="">Pick the {SCOPE[scope].toLowerCase()}</option>
                  {places.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Named>
            )}
            <Named label="Formula">
              <Select className="input" aria-label="Formula" value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">{scope === 'group' ? 'Pick the formula' : 'None: use the wider choice'}</option>
                {codes.map(([c, n]) => (
                  <option key={c} value={c}>
                    {n} ({c})
                  </option>
                ))}
              </Select>
            </Named>
            <Named label="Starts from (month)">
              <input
                className="input"
                aria-label="Starts from (month)"
                type="month"
                min={data.month}
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </Named>
          </div>
          <Named label="Reason">
            <input
              className="input"
              style={{ marginTop: 8, display: 'block', width: '100%', boxSizing: 'border-box' }}
              aria-label="Reason"
              placeholder="Reason (kept with the choice)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <ErrorNotice error={act.error} />
          <button
            className="btn btn-primary btn-sm"
            style={{ marginTop: 8, display: 'block' }}
            disabled={act.busy}
            onClick={() =>
              act
                .run(
                  () =>
                    api.setPayFormulaUse({
                      kind,
                      scope,
                      scopeId: scope === 'group' ? null : scopeId,
                      formulaCode: code || null,
                      effectiveFrom: month,
                      reason,
                    }),
                  'Saved.',
                )
                .then((r) => {
                  if (r) setReason('');
                })
            }
          >
            Save the choice
          </button>
        </div>
      )}
    </section>
  );
}

function Checker({ data }: { data: PayFormulaBoard }) {
  const [kind, setKind] = useState<Kind>('guard_shift');
  const [siteId, setSiteId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [month, setMonth] = useState(data.month);
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.payFormulaAt>> | null>(null);
  const act = useAction();
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Which formula pays here?</h2>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
        <Named label="Kind of pay">
          <select className="input" aria-label="Kind of pay" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="guard_shift">{KIND.guard_shift}</option>
            <option value="driver_ot">{KIND.driver_ot}</option>
            <option value="staff_ot">{KIND.staff_ot}</option>
          </select>
        </Named>
        <Named label="Company">
          <Select
            className="input"
            aria-label="Company"
            value={companyId}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setSiteId('');
            }}
          >
            <option value="">Any company</option>
            {data.places.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Named>
        {kind === 'guard_shift' && (
          <Named label="Site">
            <Select className="input" aria-label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Any site</option>
              {data.places.sites
                .filter((s) => !companyId || s.companyId === companyId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </Select>
          </Named>
        )}
        <Named label="Month">
          <input className="input" aria-label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </Named>
      </div>
      <button
        className="btn btn-sm"
        style={{ marginTop: 8 }}
        disabled={act.busy}
        onClick={() =>
          act
            .run(() =>
              api.payFormulaAt({ kind, siteId: kind === 'guard_shift' ? siteId || null : null, companyId: companyId || null, month }),
            )
            .then((r) => setResult(r ?? null))
        }
      >
        Check
      </button>
      <ErrorNotice error={act.error} />
      {result && (
        <div style={{ marginTop: 8 }}>
          {result.formula && result.use ? (
            <>
              <div className="small">
                <b>{result.formula.name}</b> ({result.formula.code} v{result.formula.version}), chosen for{' '}
                {result.use.scope === 'group' ? 'the whole group' : `this ${SCOPE[result.use.scope].toLowerCase()}`} from{' '}
                {result.use.effectiveFrom}.
              </div>
              {result.example && <Worked example={result.example} kind={result.formula.kind} />}
            </>
          ) : (
            <div className="small">No formula is set for this place and month.</div>
          )}
        </div>
      )}
    </section>
  );
}

type Law = PayFormulaBoard['law'];
const LAW_FIELDS: [keyof Law, string, string][] = [
  ['ordinaryRateDivisor', 'Days the basic is divided by (daily rate)', 'EA s.60I: 26'],
  ['minimumWage', 'Minimum wage a month (RM)', 'Minimum Wages Order'],
  ['otMinNormal', 'Lowest overtime rate, working day (x)', 'EA s.60A(3)'],
  ['otMinRestDay', 'Lowest overtime rate, rest day (x)', 'EA s.60(3)'],
  ['otMinPublicHoliday', 'Lowest overtime rate, public holiday (x)', 'EA s.60D(3)'],
  ['restDayDaysMin', "Least extra days' wages, rest day worked", 'EA s.60(3)'],
  ['publicHolidayDaysMin', "Least extra days' wages, public holiday worked", 'EA s.60D(3)'],
  ['otWageLimit', 'Overtime rules bind up to (RM a month)', 'First Schedule'],
  ['otMonthCap', 'Most overtime hours a month (drivers, staff)', 'Overtime Regulations'],
  ['normalHoursDayMax', 'Most normal hours a day (drivers, staff)', 'EA s.60A(1)'],
  ['normalHoursWeekMax', 'Most normal hours a week (drivers, staff)', 'EA s.60A(1)'],
  ['workDaysWeekMax', 'Most working days a week (drivers, staff)', 'EA s.59'],
];

/** Pay law settings (Fauzan, 6 Nov 2026): the CEO changes how pay is counted when a new law comes in. */
function LawSettings({ data }: { data: PayFormulaBoard }) {
  const [editing, setEditing] = useState(false);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [next, setNext] = useState({ from: '', amount: '', gazetted: false, salesM: '' });
  const [note, setNote] = useState('');
  const [month, setMonth] = useState(nextMonth(data.month));
  const [reason, setReason] = useState('');
  const act = useAction();
  const law = data.law;
  const start = () => {
    setVals(Object.fromEntries(LAW_FIELDS.map(([k]) => [k, String(law[k] ?? '')])));
    setNext({
      from: law.nextMinimumWage?.from ?? '',
      amount: law.nextMinimumWage ? String(law.nextMinimumWage.amount) : '',
      gazetted: !!law.nextMinimumWage?.gazetted,
      salesM: law.nextMinimumWage?.salesAtLeast ? String(law.nextMinimumWage.salesAtLeast / 1e6) : '',
    });
    setNote(law.lawNote);
    setEditing(true);
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Pay law settings</h2>
        <Chip tone="info">Set by the CEO</Chip>
      </div>
      <p className="muted small">
        How the base is counted and the legal minimums the formulas are checked against. When a new law comes in, the CEO sets the new
        figures from a month; formulas, worked months and the salary calculator follow them. Below a minimum is flagged to the CEO, never
        refused.
      </p>
      {!editing && (
        <>
          <table className="table small">
            <tbody>
              {LAW_FIELDS.map(([k, label, src]) => (
                <tr key={k}>
                  <td>{label}</td>
                  <td style={{ fontWeight: 600 }}>{String(law[k])}</td>
                  <td className="muted">{src}</td>
                </tr>
              ))}
              <tr>
                <td>Next minimum wage</td>
                <td style={{ fontWeight: 600 }}>
                  {law.nextMinimumWage
                    ? `RM${law.nextMinimumWage.amount} from ${law.nextMinimumWage.from}${law.nextMinimumWage.salesAtLeast ? `, companies with yearly sales of RM${law.nextMinimumWage.salesAtLeast / 1e6} million or more` : ''}`
                    : 'None'}
                </td>
                <td className="muted">
                  {law.nextMinimumWage ? (law.nextMinimumWage.gazetted ? 'Gazetted' : 'Announced, not gazetted') : ''}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="muted small">{law.lawNote}</div>
          {data.lawVersions.map((v) => (
            <div key={v.id} className="muted small">
              From {v.effectiveFrom}
              {v.replacedBy ? ' (replaced)' : ''}: {v.setBy}, {dateTimeLabel(v.setAt)}. {v.reason}
            </div>
          ))}
          {data.canSetLaw && data.ready && (
            <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={start}>
              Change the pay law settings
            </button>
          )}
        </>
      )}
      {editing && (
        <div>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
            {LAW_FIELDS.map(([k, label]) => (
              <label key={k} style={{ display: 'grid', gap: 2 }}>
                <span className="small">{label}</span>
                <input
                  className="input"
                  type="number"
                  step="any"
                  min={0}
                  value={vals[k] ?? ''}
                  onChange={(e) => setVals({ ...vals, [k]: e.target.value })}
                />
              </label>
            ))}
            <label style={{ display: 'grid', gap: 2 }}>
              <span className="small">Next minimum wage (RM)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={next.amount}
                onChange={(e) => setNext({ ...next, amount: e.target.value })}
              />
            </label>
            <label style={{ display: 'grid', gap: 2 }}>
              <span className="small">Next minimum wage from (month)</span>
              <input className="input" type="month" value={next.from} onChange={(e) => setNext({ ...next, from: e.target.value })} />
            </label>
            <label className="row small" style={{ gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={next.gazetted} onChange={(e) => setNext({ ...next, gazetted: e.target.checked })} /> Gazetted
            </label>
            <label style={{ display: 'grid', gap: 2 }}>
              <span className="small">Only companies with yearly sales of at least (RM million; blank: all)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={next.salesM}
                onChange={(e) => setNext({ ...next, salesM: e.target.value })}
              />
            </label>
            <label style={{ display: 'grid', gap: 2 }}>
              <span className="small">Starts from (month)</span>
              <input className="input" type="month" min={data.month} value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          </div>
          <Named label="What changed in the law">
            <input
              className="input"
              style={{ marginTop: 8, display: 'block', width: '100%', boxSizing: 'border-box' }}
              aria-label="What changed in the law"
              placeholder="What changed in the law (e.g. the gazette)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <Named label="Reason">
            <input
              className="input"
              style={{ marginTop: 8, display: 'block', width: '100%', boxSizing: 'border-box' }}
              aria-label="Reason"
              placeholder="Reason (kept with the settings)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() =>
                act
                  .run(
                    () =>
                      api.savePayLaw({
                        effectiveFrom: month,
                        reason,
                        settings: {
                          ...Object.fromEntries(LAW_FIELDS.map(([k]) => [k, Number(vals[k])])),
                          nextMinimumWage:
                            next.amount && next.from
                              ? {
                                  from: next.from,
                                  amount: Number(next.amount),
                                  gazetted: next.gazetted,
                                  salesAtLeast: next.salesM ? Number(next.salesM) * 1e6 : null,
                                }
                              : null,
                          lawNote: note,
                        },
                      }),
                    'Pay law settings saved.',
                  )
                  .then((r) => {
                    if (r) setEditing(false);
                  })
              }
            >
              Save the pay law settings
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setEditing(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Guard pay learnt from JA's salary file (Fauzan, 2 Dec 2026: "Calculate guard pay to learn it from uploaded ja document
 * monthly"). Each site's basic, overtime rate and allowances as most guards were paid, how many fit, who does not, what
 * moved since last month and how it compares with the site's formula. Prima never changes a formula by itself.
 */
function JaLearn() {
  const [companyId, setCompanyId] = useState('');
  const [month, setMonth] = useState('');
  const { data, error, reload } = useLoad(
    () => api.jaPayLearn({ companyId: companyId || undefined, month: month || undefined }),
    [companyId, month],
  );
  const [using, setUsing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [from, setFrom] = useState('');
  const act = useAction();
  if (error) return null;
  if (!data) return <Loading what="pay learnt from JA" />;
  type Site = JaPayLearn['sites'][number];
  const fig = (f: Site['proposal']['basic'], unit = '') => (f ? `${rm(f.value)}${unit} (${f.fits} of ${f.of})` : 'Not in the file');
  return (
    <section className="panel" data-anchor="ja-learn" data-testid="ja-pay-learn">
      <div className="panel-head">
        <h2>Gaji yang Prima pelajari dari fail JA / Pay learnt from JA</h2>
        <Help className="muted small">
          Each month Prima reads the guard lines in JA&apos;s uploaded salary file, site by site, and shows the basic, overtime rate per
          hour and allowances most guards were paid, beside the site&apos;s formula. A guard&apos;s site is where they clocked most days.
          Prima changes no formula by itself:
          {data.director
            ? ' you make a site’s figures its formula with a reason.'
            : data.canUse
              ? ' your formula goes to the ACT Director as a draft.'
              : ' ACT decides.'}
        </Help>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <select
          className="input"
          value={data.companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          style={{ maxWidth: 260 }}
          aria-label="Company"
        >
          {data.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input
          className="input"
          type="month"
          value={data.month}
          onChange={(e) => setMonth(e.target.value)}
          style={{ maxWidth: 160 }}
          aria-label="Month"
        />
      </div>
      {data.sites.length === 0 ? (
        <div className="empty">No JA salary file for {data.month} yet. The OM or the company office uploads it under JA uploads.</div>
      ) : (
        <p className="muted small">
          {data.guards} guard line(s) from JA for {data.month}
          {data.unmatched ? `; ${data.unmatched} line(s) match no guard in Prima` : ''}.
        </p>
      )}
      <div className="list">
        {data.sites.map((s) => (
          <div key={s.siteId ?? 'none'} className="card" data-testid="ja-learn-site">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <strong>{s.siteName}</strong>
              <Chip tone={s.differs.length ? 'warn' : 'ok'}>{s.differs.length ? 'Differs from the formula' : 'Same as the formula'}</Chip>
            </div>
            <div className="small">
              {s.proposal.guards} guard(s) · basic {fig(s.proposal.basic)} · overtime {fig(s.proposal.otRate, ' an hour')} · allowances{' '}
              {fig(s.proposal.allowances)}
            </div>
            <div className="muted small">
              {s.formula
                ? `Formula ${s.formula.code} v${s.formula.version} (${s.formula.name}): basic ${rm(s.formula.basic)}, overtime ${rm(s.formula.otRate)} an hour, allowances ${rm(s.formula.allowances)}`
                : 'No formula for this site yet.'}
            </div>
            {s.differs.map((d) => (
              <div key={d} className="small" data-tone="warn">
                {d}
              </div>
            ))}
            {s.changes.map((d) => (
              <div key={d} className="small muted">
                Since last month: {d}
              </div>
            ))}
            {s.notes.map((d) => (
              <div key={d} className="small muted">
                {d}
              </div>
            ))}
            {s.proposal.outliers.length > 0 && (
              <details className="small">
                <summary>{s.proposal.outliers.length} guard(s) do not fit</summary>
                {s.proposal.outliers.slice(0, 50).map((o) => (
                  <div key={o.staffNo}>
                    {o.staffNo} {o.name}: {o.why.join('; ')}
                  </div>
                ))}
              </details>
            )}
            {data.canUse && s.siteId && s.proposal.basic && s.differs.length > 0 && using !== s.siteId && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  setUsing(s.siteId);
                  setReason('');
                  setFrom(nextMonth(data.month));
                }}
              >
                {data.director ? 'Make this the site formula' : 'Prepare a formula from this'}
              </button>
            )}
            {using === s.siteId && (
              <div className="stack" style={{ gap: 6 }}>
                <label className="small">
                  Starts from{' '}
                  <input className="input" type="month" value={from} onChange={(e) => setFrom(e.target.value)} style={{ maxWidth: 160 }} />
                </label>
                <textarea
                  className="input"
                  rows={2}
                  placeholder="Why (at least 10 characters)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={act.busy || reason.trim().length < 10 || !from}
                    onClick={async () => {
                      const r = await act.run(
                        () =>
                          api.jaPayLearnUse({
                            companyId: data.companyId,
                            month: data.month,
                            siteId: s.siteId!,
                            effectiveFrom: from,
                            reason,
                          }),
                        data.director ? 'Formula set for the site' : 'Formula sent to the ACT Director',
                      );
                      if (r) {
                        setUsing(null);
                        reload();
                      }
                    }}
                  >
                    {data.director ? 'Set it' : 'Send to the ACT Director'}
                  </button>
                  <button className="btn btn-sm" onClick={() => setUsing(null)}>
                    Close
                  </button>
                </div>
                <ErrorNotice error={act.error} />
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
