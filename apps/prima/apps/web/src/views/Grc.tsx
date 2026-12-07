import { Select } from '../SearchSelect';
import { Named } from '../named';
import { useState, type ReactNode } from 'react';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import { FirstAidKitIcon, GiftIcon, MegaphoneIcon, PlusIcon, QuestionIcon, ShieldWarningIcon, StampIcon } from '@phosphor-icons/react';
import type { GrcStream } from '@prima/core';
import { api, type GiftInput, type GrcBoard, type WhistleInput } from '../api';
import { useApp, useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
import { Card, Empty, PageHead, Stat, Stats, Steps, Toolbar, type StepState } from '../kit';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { ImportButton } from './ImportDrawer';
import '../styles/gov.css';
import { takeScreenTab } from '../screenTarget';

/**
 * Speak up and assurance (V15). Everyone can report wrongdoing (anonymously if they wish) and declare gifts. Each
 * company proves its obligations and internal audit checks the proof; no proof is unknown, never green. A report
 * never reaches anyone it names.
 */

type Tab = 'speak' | 'gifts' | 'obligations' | 'osh' | 'reports' | 'hr';
/** P121: the tabs a link may ask for (#grc/gifts); a tab this person does not have falls back to Speak up. */
const GRC_TABS: readonly Tab[] = ['speak', 'gifts', 'obligations', 'osh', 'reports', 'hr'];
type Obl = GrcBoard['obligations'][number];

const STREAM: Record<GrcStream, string> = {
  OSH: 'Safety and health',
  EMPLOYEE_RELATIONS: 'Employee relations',
  ANTI_BRIBERY: 'Anti-bribery',
  TAX: 'Tax',
  CONTINUITY: 'Continuity',
  PRIVACY: 'Privacy',
  INTERNAL_AUDIT: 'Internal audit',
  SUPPLIER: 'Suppliers',
  WELFARE: 'Worker welfare',
  FRAUD: 'Fraud checks',
};
const STATE: Record<Obl['state'], ['ok' | 'warn' | 'crit' | 'info', string]> = {
  ok: ['ok', 'Proven and checked'],
  due_soon: ['info', 'Due soon'],
  unchecked: ['warn', 'Proof not checked'],
  unknown: ['warn', 'Unknown: no proof'],
  overdue: ['crit', 'Overdue'],
  failed: ['crit', 'Proof rejected'],
};
const CATEGORY: Record<WhistleInput['category'], string> = {
  BRIBERY: 'Bribery or kickbacks',
  FRAUD: 'Fraud or theft',
  SAFETY: 'Safety danger',
  HARASSMENT: 'Harassment',
  MISCONDUCT: 'Other misconduct',
  OTHER: 'Something else',
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const toneOf = (t: string) => (t === 'crit' ? 'crit' : t === 'warn' ? 'warn' : undefined);

/**
 * P107: the long GRC lists as tables. A row opens its full card (steps, notes and the forms for the next step) in a
 * drawer, the same card the list showed inline before; the row is looked up again after each step.
 */
function GrcTable<T>(p: {
  label: string;
  stateKey: string;
  rows: T[];
  rowKey: (r: T) => string;
  columns: DtColumn<T>[];
  filters?: DtFilter<T>[];
  title: (r: T) => string;
  sub?: (r: T) => string;
  card: (r: T) => ReactNode;
  rowTone?: (r: T) => 'warn' | 'crit' | 'info' | undefined;
  empty?: ReactNode;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = openId ? p.rows.find((r) => p.rowKey(r) === openId) : undefined;
  return (
    <>
      <div className="gv-card-intro">
        <DataTable
          label={p.label}
          stateKey={p.stateKey}
          rows={p.rows}
          rowKey={p.rowKey}
          columns={p.columns}
          filters={p.filters}
          onRowClick={(r) => setOpenId(p.rowKey(r))}
          rowTone={p.rowTone}
          empty={p.empty}
        />
      </div>
      {opened && (
        <Drawer title={p.title(opened)} sub={p.sub?.(opened)} onClose={() => setOpenId(null)}>
          {p.card(opened)}
        </Drawer>
      )}
    </>
  );
}

type GiftRow = GrcBoard['gifts'][number];
type OshRow = GrcBoard['osh'][number];
type Handled = GrcBoard['handled'][number];
type HrRead = NonNullable<Awaited<ReturnType<typeof api.grcBoard>>['hrReads']>[number];
const giftState = (row: GiftRow): ['ok' | 'info' | 'warn', string] => {
  const g = row.gift;
  return [
    g.decision ? (g.decision.outcome === 'approved' ? 'ok' : 'info') : g.needsDecision ? 'warn' : 'ok',
    g.decision ? `Decided: ${g.decision.outcome}` : g.needsDecision ? 'Decision needed' : 'Recorded',
  ];
};
const GIFT_COLUMNS: DtColumn<GiftRow>[] = [
  {
    id: 'who',
    label: 'Declared by',
    value: (r) => r.gift.declarantName,
    render: (r) => <strong>{r.gift.declarantName}</strong>,
    phone: 'sub',
  },
  { id: 'what', label: 'Gift', value: (r) => r.gift.description, phone: 'title' },
  {
    id: 'direction',
    label: 'Direction',
    value: (r) => (r.gift.direction === 'received' ? 'Received' : 'Given'),
    translate: true,
    hideBelow: 1100,
  },
  {
    id: 'party',
    label: 'From or to',
    value: (r) => r.gift.counterparty,
    render: (r) => (
      <span>
        {r.gift.counterparty} <span className="muted small">({r.gift.counterpartyKind.toLowerCase().replace('_', ' ')})</span>
      </span>
    ),
    hideBelow: 1000,
  },
  { id: 'value', label: 'Value', value: (r) => r.gift.value, sort: 'money' },
  { id: 'on', label: 'Date', value: (r) => r.gift.on, sort: 'date' },
  { id: 'company', label: 'Company', value: (r) => r.companyName, hideBelow: 1200 },
  {
    id: 'state',
    label: 'Status',
    value: (r) => giftState(r)[1],
    translate: true,
    render: (r) => (
      <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        {r.gift.cash && <Chip tone="crit">Cash</Chip>}
        <Chip tone={giftState(r)[0]}>{giftState(r)[1]}</Chip>
      </span>
    ),
  },
];
const GIFT_FILTERS: DtFilter<GiftRow>[] = [
  {
    id: 'state',
    label: 'Status',
    value: (r) => (r.gift.decision ? 'decided' : r.gift.needsDecision ? 'needed' : 'recorded'),
    options: [
      { value: 'needed', label: 'Decision needed' },
      { value: 'decided', label: 'Decided' },
      { value: 'recorded', label: 'Recorded' },
    ],
  },
  {
    id: 'direction',
    label: 'Direction',
    value: (r) => r.gift.direction,
    options: [
      { value: 'received', label: 'Received' },
      { value: 'given', label: 'Given' },
    ],
  },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
  {
    id: 'cash',
    label: 'Cash',
    value: (r) => (r.gift.cash ? 'yes' : 'no'),
    options: [
      { value: 'yes', label: 'Cash' },
      { value: 'no', label: 'Not cash' },
    ],
  },
];
const OBL_COLUMNS: DtColumn<Obl>[] = [
  { id: 'company', label: 'Company', value: (r) => r.companyName, phone: 'sub' },
  { id: 'title', label: 'Obligation', value: (r) => r.item.title, render: (r) => <strong>{r.item.title}</strong>, phone: 'title' },
  { id: 'stream', label: 'Workstream', value: (r) => STREAM[r.item.stream], translate: true, hideBelow: 1000 },
  { id: 'every', label: 'Every (months)', value: (r) => r.item.everyMonths, sort: 'number', hideBelow: 1200 },
  { id: 'basis', label: 'Basis', value: (r) => r.item.basis, sort: false, hideBelow: 1300 },
  { id: 'due', label: 'Next due', value: (r) => r.dueOn, sort: 'date' },
  {
    id: 'state',
    label: 'Status',
    value: (r) => STATE[r.state][1],
    translate: true,
    render: (r) => <Chip tone={STATE[r.state][0]}>{STATE[r.state][1]}</Chip>,
  },
];
const OBL_FILTERS: DtFilter<Obl>[] = [
  {
    id: 'stream',
    label: 'Workstream',
    value: (r) => r.item.stream,
    options: Object.entries(STREAM).map(([value, label]) => ({ value, label })),
    allLabel: 'All workstreams',
  },
  { id: 'state', label: 'Status', value: (r) => r.state, options: Object.entries(STATE).map(([value, [, label]]) => ({ value, label })) },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
];
const OSH_LABEL = { ok: 'Current', due_soon: 'Review soon', overdue: 'Review overdue', unknown: 'Unknown: none on file' } as const;
const oshTone = (s: OshRow) => (s.state === 'ok' ? 'ok' : s.state === 'due_soon' ? 'info' : s.state === 'overdue' ? 'crit' : 'warn');
const OSH_COLUMNS: DtColumn<OshRow>[] = [
  { id: 'site', label: 'Site', value: (s) => s.siteName, render: (s) => <strong>{s.siteName}</strong>, phone: 'title' },
  { id: 'company', label: 'Company', value: (s) => s.companyName, phone: 'sub' },
  { id: 'assessed', label: 'Assessed', value: (s) => s.last?.assessedOn, sort: 'date' },
  { id: 'hazards', label: 'Hazards', value: (s) => s.last?.hazards, sort: 'number', hideBelow: 1000 },
  { id: 'high', label: 'High risks', value: (s) => s.last?.highRisks, sort: 'number', hideBelow: 1000 },
  { id: 'review', label: 'Review by', value: (s) => s.last?.nextReviewOn, sort: 'date' },
  {
    id: 'state',
    label: 'Status',
    value: (s) => OSH_LABEL[s.state],
    translate: true,
    render: (s) => <Chip tone={oshTone(s)}>{OSH_LABEL[s.state]}</Chip>,
  },
];
const OSH_FILTERS: DtFilter<OshRow>[] = [
  { id: 'state', label: 'Status', value: (s) => s.state, options: Object.entries(OSH_LABEL).map(([value, label]) => ({ value, label })) },
  { id: 'company', label: 'Company', value: (s) => s.companyName },
];
const handledLabel = (h: Handled) =>
  h.retaliation
    ? 'Retaliation reported'
    : h.ackLate
      ? 'Acknowledge now'
      : h.replyWaiting
        ? 'Reporter wrote'
        : h.updateDue
          ? 'Update the reporter'
          : h.report.status;
const handledTone = (h: Handled) => (h.ackLate || h.retaliation ? 'crit' : h.report.status === 'closed' && !h.replyWaiting ? 'ok' : 'warn');
const HANDLED_COLUMNS: DtColumn<Handled>[] = [
  {
    id: 'code',
    label: 'Code',
    value: (h) => h.report.code,
    render: (h) => <span className="mono">{h.report.code}</span>,
    phone: 'sub',
    width: '8rem',
  },
  {
    id: 'category',
    label: 'Category',
    value: (h) => CATEGORY[h.report.category],
    translate: true,
    render: (h) => <strong>{CATEGORY[h.report.category]}</strong>,
    phone: 'title',
  },
  { id: 'company', label: 'Company', value: (h) => h.companyName },
  { id: 'at', label: 'Received', value: (h) => h.report.at, sort: 'date' },
  { id: 'from', label: 'From', value: (h) => (h.report.anonymous ? 'Anonymous' : h.report.reporterName), hideBelow: 1100 },
  {
    id: 'state',
    label: 'Status',
    value: (h) => handledLabel(h),
    translate: true,
    render: (h) => <Chip tone={handledTone(h)}>{handledLabel(h)}</Chip>,
  },
];
const HANDLED_FILTERS: DtFilter<Handled>[] = [
  { id: 'status', label: 'Status', value: (h) => h.report.status },
  {
    id: 'category',
    label: 'Category',
    value: (h) => h.report.category,
    options: Object.entries(CATEGORY).map(([value, label]) => ({ value, label })),
  },
  { id: 'company', label: 'Company', value: (h) => h.companyName },
];
const HR_COLUMNS: DtColumn<HrRead>[] = [
  { id: 'code', label: 'Code', value: (r) => r.code, render: (r) => <span className="mono">{r.code}</span>, phone: 'sub', width: '8rem' },
  {
    id: 'category',
    label: 'Category',
    value: (r) => CATEGORY[r.category as WhistleInput['category']] ?? r.category,
    translate: true,
    phone: 'title',
  },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
  { id: 'handler', label: 'Handled by', value: (r) => r.handlerName, hideBelow: 1000 },
  { id: 'from', label: 'From', value: (r) => (r.anonymous ? 'Anonymous' : (r.reporterName ?? 'not given')), hideBelow: 1100 },
  { id: 'at', label: 'Date', value: (r) => r.at.slice(0, 10), sort: 'date' },
  { id: 'status', label: 'Status', value: (r) => r.status, translate: true, render: (r) => <Chip tone="info">{r.status}</Chip> },
];
const HR_FILTERS: DtFilter<HrRead>[] = [
  { id: 'status', label: 'Status', value: (r) => r.status },
  { id: 'category', label: 'Category', value: (r) => r.category, optionLabel: (v) => CATEGORY[v as WhistleInput['category']] ?? v },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
];

export function GrcView() {
  const { data, error } = useLoad(() => api.grcBoard(), []);
  // Upstream (1 Dec 2026): a Home to-do line may name the tab to open on (read once); a #grc/<tab> link still wins.
  const [asked] = useState(() => takeScreenTab<Tab>('grc'));
  const [tabPick, setTab] = useRouteTab<Tab>(asked ?? 'speak', GRC_TABS);
  const [adding, setAdding] = useState(false);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="speak up and assurance" />
      </div>
    );
  const k = data.kpis;
  const sees = data.roles.length > 0;
  const tabs: [Tab, string][] = [
    ['speak', 'Speak up'],
    ['gifts', 'Gifts'],
  ];
  if (sees) tabs.push(['obligations', 'Obligations'], ['osh', 'Site safety']);
  if (data.handled.length || data.toReview.length) tabs.push(['reports', `Reports to handle (${k.reportsToHandle})`]);
  if (data.hrReads?.length) tabs.push(['hr', `Reports for HR (${data.hrReads.length})`]);
  const tab: Tab = tabs.some(([t]) => t === tabPick) ? tabPick : 'speak';
  return (
    <div className="page gv-page">
      <PageHead
        title="Speak up and assurance"
        sub="Report wrongdoing safely, declare gifts, and see what each company must prove. A report never goes to anyone it names, and you can stay anonymous."
        actions={
          data.obligationCompanies.length > 0 ? (
            <>
              <SopHelp
                id={tab === 'gifts' ? 'gov-gift' : tab === 'obligations' || tab === 'osh' ? 'gov-obligation-proof' : 'gov-speak-up'}
              />
              <button className="btn btn-primary" onClick={() => setAdding(true)}>
                <PlusIcon size={16} /> Add obligation
              </button>
              <ImportButton
                kind="grcObligation"
                label="Import obligations"
                choices={data.obligationCompanies.map((id): [string, string] => [id, data.companies.find((c) => c.id === id)?.name ?? id])}
              />
            </>
          ) : (
            <SopHelp id={tab === 'gifts' ? 'gov-gift' : 'gov-speak-up'} />
          )
        }
      >
        <p className="notice" data-tone="info">
          Test data. The gift limit, acknowledgement time and who handles reports are proposals.
        </p>
      </PageHead>
      {sees && (
        <Stats>
          <Stat
            label="Proof rejected or overdue"
            value={k.failed + k.overdue}
            tone={k.failed + k.overdue ? 'crit' : 'ok'}
            icon={<ShieldWarningIcon size={16} />}
            onClick={() => setTab('obligations')}
          />
          <Stat
            label="Unknown, no proof"
            value={k.unknown}
            tone={k.unknown ? 'warn' : 'ok'}
            icon={<QuestionIcon size={16} />}
            onClick={() => setTab('obligations')}
          />
          <Stat
            label="Proof not checked"
            value={k.unchecked}
            tone={k.unchecked ? 'warn' : 'ok'}
            icon={<StampIcon size={16} />}
            onClick={() => setTab('obligations')}
          />
          <Stat
            label="Sites without a current risk assessment"
            value={k.oshUnknown}
            tone={k.oshUnknown ? 'warn' : 'ok'}
            icon={<FirstAidKitIcon size={16} />}
            onClick={() => setTab('osh')}
          />
          {data.whistleStats && (
            <Stat
              label="Speak-up reports open"
              value={data.whistleStats.open}
              tone={data.whistleStats.ackLate ? 'crit' : 'ok'}
              note={
                data.whistleStats.ackLate ? `${data.whistleStats.ackLate} not acknowledged in ${data.rule.whistleAckDays} days` : undefined
              }
              icon={<MegaphoneIcon size={16} />}
            />
          )}
          {k.giftsToDecide > 0 && (
            <Stat
              label="Gifts to decide"
              value={k.giftsToDecide}
              tone="warn"
              icon={<GiftIcon size={16} />}
              onClick={() => setTab('gifts')}
            />
          )}
        </Stats>
      )}
      <div className="tabbar" role="tablist" aria-label="Speak up and assurance">
        {tabs.map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'speak' && <SpeakUp data={data} />}
      {tab === 'gifts' && <Gifts data={data} />}
      {tab === 'obligations' && <Obligations data={data} />}
      {tab === 'osh' && <Osh data={data} />}
      {tab === 'reports' && <Reports data={data} />}
      {tab === 'hr' && <HrReads rows={data.hrReads ?? []} />}
      {adding && (
        <Drawer
          title="Add an obligation"
          sub="Something a company must prove it does, how often, and the law or policy behind it."
          onClose={() => setAdding(false)}
        >
          <NewObligation
            data={data}
            onDone={(ok) => {
              setAdding(false);
              if (ok) setTab('obligations');
            }}
          />
        </Drawer>
      )}
    </div>
  );
}

function SpeakUp({ data }: { data: GrcBoard }) {
  const { me } = useApp();
  const act = useAction();
  const companies = me.companies.length ? me.companies : data.companies;
  const [f, setF] = useState<WhistleInput>({
    anonymous: true,
    companyId: null,
    category: 'MISCONDUCT',
    summary: '',
    implicatedUserIds: [],
  });
  const [receipt, setReceipt] = useState<{ code: string; handledBy: string } | null>(null);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.whistleStatus>> | null>(null);
  const check = useAction();
  return (
    <div className="gv-two">
      <Card title="Report wrongdoing" sub="Only the people who handle reports see it. You can stay anonymous.">
        {receipt ? (
          <div className="notice" data-tone="info">
            Your report is in. Keep this code to check on it: <strong>{receipt.code}</strong>. It went to {receipt.handledBy}.
            <div className="gv-btns gv-mt">
              <button className="btn btn-sm" onClick={() => setReceipt(null)}>
                Make another report
              </button>
            </div>
          </div>
        ) : (
          <div className="gv-stack-sm">
            <div className="gv-form">
              <label className="field">
                <span className="label">What is it about</span>
                <Select
                  className="select"
                  aria-label="What is it about"
                  value={f.category}
                  onChange={(e) => setF({ ...f, category: e.target.value as WhistleInput['category'] })}
                >
                  {Object.entries(CATEGORY).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="field">
                <span className="label">Which company</span>
                <Select
                  className="select"
                  aria-label="Which company"
                  value={f.companyId ?? ''}
                  onChange={(e) => setF({ ...f, companyId: e.target.value || null })}
                >
                  <option value="">Company (optional)</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="field gv-span">
                <span className="label">What happened</span>
                <textarea
                  className="textarea"
                  rows={5}
                  aria-label="What happened"
                  placeholder="What happened, when, where, and who was involved"
                  value={f.summary}
                  onChange={(e) => setF({ ...f, summary: e.target.value })}
                />
              </label>
            </div>
            {data.handlers.length > 0 && (
              <fieldset className="gv-fieldset">
                <legend className="label">Is any of these people involved? Your report will not go to them.</legend>
                <div className="gv-checks">
                  {data.handlers.map((h) => (
                    <label key={h.id} className="gv-check">
                      <input
                        type="checkbox"
                        checked={f.implicatedUserIds.includes(h.id)}
                        onChange={(e) =>
                          setF({
                            ...f,
                            implicatedUserIds: e.target.checked
                              ? [...f.implicatedUserIds, h.id]
                              : f.implicatedUserIds.filter((x) => x !== h.id),
                          })
                        }
                      />
                      <span>
                        {h.name}, {h.title}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="gv-check">
              <input type="checkbox" checked={f.anonymous} onChange={(e) => setF({ ...f, anonymous: e.target.checked })} /> Do not record my
              name
            </label>
            <ErrorNotice error={act.error} />
            <div className="gv-form-foot">
              <button
                className="btn btn-primary"
                disabled={act.busy || f.summary.trim().length < 20}
                onClick={() =>
                  act
                    .run(() => api.submitWhistle(f))
                    .then((r) => {
                      if (r) {
                        setReceipt(r);
                        setF({ anonymous: true, companyId: null, category: 'MISCONDUCT', summary: '', implicatedUserIds: [] });
                      }
                    })
                }
              >
                Send report
              </button>
              {f.summary.trim().length < 20 && <span className="muted small">Write at least 20 characters.</span>}
            </div>
          </div>
        )}
      </Card>
      <div className="gv-stack">
        <Card title="Check a report" sub="Use the receipt code you were given.">
          <div className="gv-stack-sm">
            <div className="gv-inline">
              <Named label="Receipt code">
                <input
                  className="input"
                  aria-label="Receipt code"
                  placeholder="Receipt code, e.g. SU-0001-K7Q"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Named>
              <button
                className="btn btn-sm"
                disabled={check.busy || !code.trim()}
                onClick={() => check.run(() => api.whistleStatus(code)).then((r) => r && setStatus(r))}
              >
                Check
              </button>
            </div>
            {status && <ReporterThread s={status} onChanged={() => api.whistleStatus(status.code).then(setStatus, () => undefined)} />}
            <ErrorNotice error={check.error} />
          </div>
        </Card>
        {data.mine.length > 0 && (
          <Card title="Your reports" flush>
            <ul className="gv-list">
              {data.mine.map((m) => (
                <li key={m.code} className="gv-item">
                  <div className="gv-item-head">
                    <div className="gv-item-main">
                      <div className="gv-item-title mono">{m.code}</div>
                      <div className="gv-item-meta">
                        {CATEGORY[m.category]} · sent {dateTimeLabel(m.at)}
                      </div>
                    </div>
                    <div className="gv-item-state">
                      <Chip tone={m.status === 'closed' ? 'ok' : 'info'}>{m.status}</Chip>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Gifts({ data }: { data: GrcBoard }) {
  const act = useAction();
  const [f, setF] = useState<GiftInput>({
    companyId: null,
    direction: 'received',
    counterparty: '',
    counterpartyKind: 'CLIENT',
    description: '',
    value: 0,
    on: '',
    cash: false,
  });
  const [form, setForm] = useState(false);
  return (
    <Card
      title="Gifts and hospitality"
      flush
      actions={
        <button className="btn btn-sm btn-primary" aria-expanded={form} onClick={() => setForm(!form)}>
          Declare a gift
        </button>
      }
    >
      <div className="gv-card-intro">
        <p>
          Declare every gift or hospitality given or received. Above RM{data.rule.giftDecisionAbove}, anything with a public official, and
          any cash need a decision by the Chief of Staff or Deputy. Cash is never kept.
        </p>
        {form && (
          <div className="gv-box" aria-label="Declare a gift">
            <div className="gv-form">
              <label className="field">
                <span className="label">Given or received</span>
                <select
                  className="select"
                  aria-label="Given or received"
                  value={f.direction}
                  onChange={(e) => setF({ ...f, direction: e.target.value as GiftInput['direction'] })}
                >
                  <option value="received">Received</option>
                  <option value="given">Given</option>
                </select>
              </label>
              <label className="field">
                <span className="label">With whom</span>
                <input
                  className="input"
                  aria-label="With whom"
                  placeholder="With whom (company or person)"
                  value={f.counterparty}
                  onChange={(e) => setF({ ...f, counterparty: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="label">Who they are</span>
                <select
                  className="select"
                  aria-label="Who they are"
                  value={f.counterpartyKind}
                  onChange={(e) => setF({ ...f, counterpartyKind: e.target.value as GiftInput['counterpartyKind'] })}
                >
                  <option value="CLIENT">Client</option>
                  <option value="SUPPLIER">Supplier</option>
                  <option value="PUBLIC_OFFICIAL">Public official</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label className="field gv-span">
                <span className="label">What it was</span>
                <input
                  className="input"
                  aria-label="What it was"
                  placeholder="What it was"
                  value={f.description}
                  onChange={(e) => setF({ ...f, description: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="label">Value RM</span>
                <input
                  className="input"
                  aria-label="Value RM"
                  placeholder="Value RM (estimate)"
                  inputMode="decimal"
                  value={f.value || ''}
                  onChange={(e) => setF({ ...f, value: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                <span className="label">Date</span>
                <input className="input" type="date" aria-label="Date" value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} />
              </label>
            </div>
            <label className="gv-check">
              <input type="checkbox" checked={f.cash} onChange={(e) => setF({ ...f, cash: e.target.checked })} /> It was cash or a cash
              voucher
            </label>
            <ErrorNotice error={act.error} />
            <div className="gv-form-foot">
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy}
                onClick={() =>
                  act
                    .run(() => api.declareGift(f), 'Declared.')
                    .then((x) => {
                      if (x) setForm(false);
                    })
                }
              >
                Declare
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => setForm(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      <GrcTable
        label="Gifts"
        stateKey="gov.grc.gifts"
        rows={data.gifts}
        rowKey={(g) => g.gift.id}
        columns={GIFT_COLUMNS}
        filters={GIFT_FILTERS}
        title={(g) => `${g.gift.declarantName}: ${g.gift.description}`}
        sub={(g) => g.companyName}
        card={(g) => <GiftLine g={g} />}
        rowTone={(g) => (giftState(g)[0] === 'warn' ? 'warn' : undefined)}
        empty={<Empty title="No declarations." />}
      />
    </Card>
  );
}

function GiftLine({ g: row }: { g: GrcBoard['gifts'][number] }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const g = row.gift;
  const tone = g.decision ? (g.decision.outcome === 'approved' ? 'ok' : 'info') : g.needsDecision ? 'warn' : 'ok';
  const label = g.decision ? `Decided: ${g.decision.outcome}` : g.needsDecision ? 'Decision needed' : 'Recorded';
  return (
    <div className="gv-item" data-tone={tone === 'warn' ? 'warn' : undefined}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="gv-co">{g.declarantName}:</span> {g.description}
          </div>
          <div className="gv-item-meta">
            {g.direction === 'received' ? 'Received from' : 'Given to'} {g.counterparty} (
            {g.counterpartyKind.toLowerCase().replace('_', ' ')}) · RM
            {g.value.toFixed(2)}
            {g.cash ? ' · cash' : ''} · {dateLabel(g.on)} · {row.companyName}
            {g.decision ? ` · ${g.decision.by}${g.decision.note ? `: ${g.decision.note}` : ''}` : ''}
          </div>
        </div>
        <div className="gv-item-state">
          {g.cash && <Chip tone="crit">Cash</Chip>}
          <Chip tone={tone}>{label}</Chip>
        </div>
      </div>
      {row.canDecide && (
        <div className="gv-box">
          <div className="gv-box-title">Decide</div>
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Comment (needed to let them keep it)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="gv-btns">
            {(['approved', 'return', 'donate', 'refused'] as const)
              .filter((o) => o !== 'approved' || (!g.cash && g.counterpartyKind !== 'PUBLIC_OFFICIAL'))
              .map((o) => (
                <button
                  key={o}
                  className="btn btn-sm"
                  disabled={act.busy || (o === 'approved' && !note.trim())}
                  onClick={() => act.run(() => api.decideGift(g.id, o, note), 'Decision recorded.')}
                >
                  {{ approved: 'May keep', return: 'Return it', donate: 'Donate it', refused: 'Refuse' }[o]}
                </button>
              ))}
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function Obligations({ data }: { data: GrcBoard }) {
  const [all, setAll] = useState(false);
  // P107: every obligation in a table (was the first 150); the workstream pick-list is now the table's filter.
  const rows = data.obligations.filter((o) => all || o.state !== 'ok');
  return (
    <div className="gv-stack-sm">
      <Card
        title="What each company must prove"
        sub="The company records the proof; internal audit checks it. Only checked, current proof is green."
        flush
        actions={
          <button className="btn btn-sm" aria-pressed={all} onClick={() => setAll(!all)}>
            {all ? 'Hide proven' : 'Show proven'}
          </button>
        }
      >
        <GrcTable
          label="What each company must prove"
          stateKey="gov.grc.obligations"
          rows={rows}
          rowKey={(o) => o.item.id}
          columns={OBL_COLUMNS}
          filters={OBL_FILTERS}
          title={(o) => `${o.companyName}: ${o.item.title}`}
          sub={(o) => STREAM[o.item.stream]}
          card={(o) => <OblLine o={o} />}
          rowTone={(o) => toneOf(STATE[o.state][0])}
          empty={
            <Empty title="Nothing open.">
              {data.obligationCompanies.length ? 'List what a company must prove with "Add obligation" at the top.' : undefined}
            </Empty>
          }
        />
      </Card>
    </div>
  );
}

function OblLine({ o: row }: { o: Obl }) {
  const act = useAction();
  const [on, setOn] = useState('');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const o = row.item;
  const [tone, label] = STATE[row.state];
  // Overdue: the proof on file is for an earlier period, so this period's proof is late.
  const late = row.state === 'overdue';
  const proof: StepState = late ? 'stopped' : o.evidence ? 'done' : 'now';
  const checked: StepState = late ? 'todo' : o.checked ? (o.checked.ok ? 'done' : 'stopped') : o.evidence ? 'now' : 'todo';
  return (
    <div className="gv-item" data-tone={toneOf(tone)}>
      <div className={row.dueOn ? 'gv-item-head gv-with-date' : 'gv-item-head'}>
        {row.dueOn && (
          <span className="gv-date" data-tone={toneOf(tone)} aria-label={`Next due ${dateLabel(row.dueOn)}`}>
            <b>{Number(row.dueOn.slice(8, 10))}</b>
            <span>{MON[Number(row.dueOn.slice(5, 7)) - 1]}</span>
          </span>
        )}
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="gv-co">{row.companyName}:</span> {o.title}
          </div>
          <div className="gv-item-meta">
            {STREAM[o.stream]} · every {o.everyMonths} month
            {o.everyMonths === 1 ? '' : 's'} · {o.basis}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={tone}>{label}</Chip>
        </div>
      </div>
      <Steps
        steps={[
          {
            label: 'Proof recorded',
            state: proof,
            note: late ? `Due ${dateLabel(row.dueOn)}` : o.evidence ? `${o.evidence.ref}, ${dateLabel(o.evidence.on)}` : 'By the company',
          },
          {
            label: 'Checked by internal audit',
            state: checked,
            note: !late && o.checked ? `${o.checked.ok ? 'accepted' : 'rejected'} by ${o.checked.by}` : undefined,
          },
        ]}
      />
      <div className="gv-lines">
        <div>
          {o.evidence ? `Proof ${o.evidence.ref}, dated ${dateLabel(o.evidence.on)}, by ${o.evidence.by}` : 'No proof recorded'}
          {row.dueOn ? ` · next due ${dateLabel(row.dueOn)}` : ''}
          {o.checked ? ` · ${o.checked.ok ? 'accepted' : 'rejected'} by ${o.checked.by}${o.checked.note ? `: ${o.checked.note}` : ''}` : ''}
        </div>
      </div>
      {row.canProve && (
        <div className="gv-box">
          <div className="gv-box-title">Record proof</div>
          <div className="gv-form">
            <label className="field">
              <span className="label">Done on</span>
              <input className="input" type="date" aria-label="Done on" value={on} onChange={(e) => setOn(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Document or reference</span>
              <input
                className="input"
                aria-label="Proof reference"
                placeholder="Document or reference"
                value={ref}
                onChange={(e) => setRef(e.target.value)}
              />
            </label>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || !on || !ref.trim()}
              onClick={() => act.run(() => api.grcEvidence(o.id, on, ref), 'Proof recorded.')}
            >
              Record proof
            </button>
          </div>
        </div>
      )}
      {row.role === 'auditor' && o.evidence && !o.checked && (
        <div className="gv-box">
          <div className="gv-box-title">Check the proof</div>
          <Named label="Check note">
            <input
              className="input"
              aria-label="Check note"
              placeholder="Comment (needed to approve or reject)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="gv-btns">
            <button
              className="btn btn-sm btn-primary btn-decide-yes"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.grcCheck(o.id, true, note), 'Proof accepted.')}
            >
              Accept proof
            </button>
            <button
              className="btn btn-sm btn-decide-no"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.grcCheck(o.id, false, note), 'Proof rejected.')}
            >
              Reject
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function Osh({ data }: { data: GrcBoard }) {
  const [all, setAll] = useState(false);
  const rows = data.osh.filter((s) => all || s.state !== 'ok');
  return (
    <Card
      title="Site risk assessments (HIRARC)"
      sub={`OSHA 1994 s.18B: every site has a risk assessment, reviewed every ${data.rule.oshReviewMonths} months. A site with none is unknown.`}
      flush
      actions={
        <button className="btn btn-sm" aria-pressed={all} onClick={() => setAll(!all)}>
          {all ? 'Hide current' : 'Show current'}
        </button>
      }
    >
      <GrcTable
        label="Site risk assessments"
        stateKey="gov.grc.osh"
        rows={rows}
        rowKey={(s) => s.siteId}
        columns={OSH_COLUMNS}
        filters={OSH_FILTERS}
        title={(s) => s.siteName}
        sub={(s) => s.companyName}
        card={(s) => <OshLine s={s} />}
        rowTone={(s) => toneOf(oshTone(s))}
        empty={<Empty title="Every site has a current assessment." />}
      />
    </Card>
  );
}

function OshLine({ s }: { s: GrcBoard['osh'][number] }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ assessedOn: '', hazards: '', highRisks: '', controlsRef: '' });
  const tone = s.state === 'ok' ? 'ok' : s.state === 'due_soon' ? 'info' : s.state === 'overdue' ? 'crit' : 'warn';
  const label = {
    ok: 'Current',
    due_soon: 'Review soon',
    overdue: 'Review overdue',
    unknown: 'Unknown: none on file',
  }[s.state];
  return (
    <div className="gv-item" data-tone={toneOf(tone)}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">{s.siteName}</div>
          <div className="gv-item-meta">
            {s.companyName}
            {s.last
              ? ` · assessed ${dateLabel(s.last.assessedOn)}, ${s.last.hazards} hazards, ${s.last.highRisks} high · review by ${dateLabel(s.last.nextReviewOn)}`
              : ''}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={tone}>{label}</Chip>
          {s.canRecord && (
            <button className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              Record
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="gv-box">
          <div className="gv-form">
            <label className="field">
              <span className="label">Assessed on</span>
              <input
                className="input"
                type="date"
                aria-label="Assessed on"
                value={f.assessedOn}
                onChange={(e) => setF({ ...f, assessedOn: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">Hazards found</span>
              <input
                className="input"
                aria-label="Hazards"
                placeholder="Hazards found"
                inputMode="numeric"
                value={f.hazards}
                onChange={(e) => setF({ ...f, hazards: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">High risk</span>
              <input
                className="input"
                aria-label="High risks"
                placeholder="High risk"
                inputMode="numeric"
                value={f.highRisks}
                onChange={(e) => setF({ ...f, highRisks: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">HIRARC reference</span>
              <input
                className="input"
                aria-label="HIRARC reference"
                placeholder="HIRARC reference"
                value={f.controlsRef}
                onChange={(e) => setF({ ...f, controlsRef: e.target.value })}
              />
            </label>
          </div>
          <div className="gv-form-foot">
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy}
              onClick={() =>
                act.run(
                  () =>
                    api.recordOshAssessment(s.siteId, {
                      assessedOn: f.assessedOn,
                      hazards: Number(f.hazards),
                      highRisks: Number(f.highRisks),
                      controlsRef: f.controlsRef,
                    }),
                  'Risk assessment recorded.',
                )
              }
            >
              Save
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function Reports({ data }: { data: GrcBoard }) {
  return (
    <div className="gv-stack">
      <Card
        title="Reports you handle"
        sub={`Acknowledge within ${data.rule.whistleAckDays} days. Keep the reporter's identity confidential; never share the report with anyone it names.`}
        flush
      >
        <GrcTable
          label="Reports you handle"
          stateKey="gov.grc.handled"
          rows={data.handled}
          rowKey={(h) => h.report.id}
          columns={HANDLED_COLUMNS}
          filters={HANDLED_FILTERS}
          title={(h) => `${h.report.code}: ${CATEGORY[h.report.category]}`}
          sub={(h) => h.companyName}
          card={(h) => <ReportLine h={h} />}
          rowTone={(h) => toneOf(handledTone(h))}
          empty={<Empty title="No reports to handle." />}
        />
      </Card>
      {data.toReview.length > 0 && (
        <Card title="Closures for a second handler to agree" flush>
          <ul className="gv-list">
            {data.toReview.map((t) => (
              <li key={t.report.id}>
                <ReviewLine t={t} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** The notes on a report, oldest first, as a small timeline. */
function Notes({ notes }: { notes: { at: string; by: string; text: string }[] }) {
  if (!notes.length) return null;
  return (
    <ul className="gv-notes">
      {notes.map((n, i) => (
        <li key={i}>
          <span className="gv-notes-when">
            {dateTimeLabel(n.at)} · {n.by}
          </span>
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ReviewLine({ t }: { t: GrcBoard['toReview'][number] }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const r = t.report;
  return (
    <div className="gv-item" data-tone="warn">
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="mono">{r.code}</span>: {CATEGORY[r.category]} · {t.companyName}
          </div>
        </div>
      </div>
      <blockquote className="gv-quote">{r.summary}</blockquote>
      <Notes notes={r.notes} />
      <div className="gv-lines">
        <div>
          <span className="gv-k">Proposed outcome</span>
          {r.proposedOutcome}
        </div>
      </div>
      <div className="gv-box">
        <input
          className="input"
          aria-label="Review note"
          placeholder="Comment (needed to agree or send it back)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="gv-btns">
          <button
            className="btn btn-sm btn-primary btn-decide-yes"
            disabled={act.busy || !note.trim()}
            onClick={() => act.run(() => api.whistleReview(r.id, true, note), 'Agreed and closed.')}
          >
            Agree and close
          </button>
          <button
            className="btn btn-sm btn-decide-no"
            disabled={act.busy || note.trim().length < 3}
            onClick={() => act.run(() => api.whistleReview(r.id, false, note), 'Sent back for more investigation.')}
          >
            Send back
          </button>
        </div>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/**
 * What the reporter sees with the receipt code: where the report stands, the handler's messages, a way to answer, and
 * a way to report retaliation, also after closing (RBA reporter follow-up, 8 Nov 2026). Their name is never asked.
 */
function ReporterThread({ s, onChanged }: { s: Awaited<ReturnType<typeof api.whistleStatus>>; onChanged: () => void }) {
  const act = useAction();
  const [text, setText] = useState('');
  const closed = s.status === 'closed';
  return (
    <div className="gv-stack-sm">
      <p className="notice" data-tone="info">
        <strong className="mono">{s.code}</strong>: {s.status}
        {s.outcome ? `. Outcome: ${s.outcome}` : ''}
      </p>
      {s.messages.length > 0 && (
        <ul className="gv-notes">
          {s.messages.map((m, i) => (
            <li key={i}>
              <span className="gv-notes-when">
                {dateTimeLabel(m.at)} · {m.from === 'handler' ? 'Handler' : m.retaliation ? 'You (retaliation)' : 'You'}
              </span>
              <span>{m.text}</span>
            </li>
          ))}
        </ul>
      )}
      {s.canWrite && (
        <>
          <Named label="Your answer">
            <textarea
              className="input"
              rows={2}
              aria-label="Your answer"
              placeholder={
                closed ? 'Treated badly for reporting? Say what happened and when.' : 'Answer the handler, or add something you remember'
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Named>
          <div className="gv-btns">
            {!closed && (
              <button
                className="btn btn-sm"
                disabled={act.busy || text.trim().length < 10}
                onClick={() =>
                  act
                    .run(() => api.whistleReply(s.code, text, false), 'Sent. Your name is not recorded.')
                    .then((r) => r && (setText(''), onChanged()))
                }
              >
                Send answer
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={act.busy || text.trim().length < 10}
              onClick={() =>
                act
                  .run(() => api.whistleReply(s.code, text, true), 'Retaliation reported. The handler looks into it now.')
                  .then((r) => r && (setText(''), onChanged()))
              }
            >
              Report retaliation
            </button>
          </div>
          <span className="muted small">
            Nobody may punish you for reporting. You can report retaliation with this code for {s.afterCloseDays} days after the report
            closes.
          </span>
        </>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ReportLine({ h }: { h: GrcBoard['handled'][number] }) {
  const act = useAction();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const r = h.report;
  const order = ['received', 'acknowledged', 'investigating', 'closing', 'closed'] as const;
  const at = order.indexOf(r.status);
  const st = (i: number): StepState => (at > i || r.status === 'closed' ? 'done' : at === i ? 'now' : 'todo');
  return (
    <div
      className="gv-item"
      data-tone={h.ackLate || h.retaliation ? 'crit' : r.status === 'closed' && !h.replyWaiting ? undefined : 'warn'}
    >
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="mono">{r.code}</span>: {CATEGORY[r.category]}
          </div>
          <div className="gv-item-meta">
            {h.companyName} · received {dateTimeLabel(r.at)} · {r.anonymous ? 'anonymous' : `from ${r.reporterName}`}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={h.ackLate || h.retaliation ? 'crit' : r.status === 'closed' && !h.replyWaiting ? 'ok' : 'warn'}>
            {h.retaliation
              ? 'Retaliation reported'
              : h.ackLate
                ? 'Acknowledge now'
                : h.replyWaiting
                  ? 'Reporter wrote'
                  : h.updateDue
                    ? 'Update the reporter'
                    : r.status}
          </Chip>
        </div>
      </div>
      <Steps
        steps={[
          { label: 'Received', state: 'done', note: dateLabel(r.at) },
          { label: 'Acknowledged', state: h.ackLate ? 'stopped' : st(1), note: h.ackLate ? 'Late' : undefined },
          { label: 'Investigating', state: st(2) },
          { label: 'Second handler agrees', state: st(3) },
          { label: 'Closed', state: r.status === 'closed' ? 'done' : 'todo' },
        ]}
      />
      <blockquote className="gv-quote">{r.summary}</blockquote>
      <Notes notes={r.notes} />
      {(r.messages ?? []).length > 0 && (
        <ul className="gv-notes">
          {(r.messages ?? []).map((m, i) => (
            <li key={i}>
              <span className="gv-notes-when">
                {dateTimeLabel(m.at)} ·{' '}
                {m.from === 'handler' ? 'You to the reporter' : m.retaliation ? 'Reporter: RETALIATION' : 'Reporter'}
              </span>
              <span>{m.text}</span>
            </li>
          ))}
        </ul>
      )}
      {(r.status !== 'closed' || h.replyWaiting) && (
        <div className="gv-inline">
          <Named label="Message to the reporter">
            <input
              className="input"
              aria-label="Message to the reporter"
              placeholder="Message to the reporter (a question, or where it stands)"
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || msg.trim().length < 10}
            onClick={() => act.run(() => api.whistleMessage(r.id, msg), 'Sent to the reporter.').then((x) => x && setMsg(''))}
          >
            Send to reporter
          </button>
        </div>
      )}
      {r.outcome && (
        <div className="gv-lines">
          <div>
            <span className="gv-k">Outcome</span>
            {r.outcome}
          </div>
        </div>
      )}
      {r.status === 'closing' && (
        <div className="gv-lines">
          <div>Proposed outcome: {r.proposedOutcome}. Waiting for a second handler to agree.</div>
        </div>
      )}
      {r.status !== 'closed' && r.status !== 'closing' && (
        <div className="gv-box">
          <label className="field">
            <span className="label">Note, or the outcome when closing</span>
            <input
              className="input"
              aria-label="Note or outcome"
              placeholder="Note, or the outcome when closing"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="gv-btns">
            {r.status === 'received' && (
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy}
                onClick={() => act.run(() => api.whistleStep(r.id, 'acknowledge', ''), 'Acknowledged.')}
              >
                Acknowledge
              </button>
            )}
            {r.status !== 'investigating' && (
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => act.run(() => api.whistleStep(r.id, 'investigate', ''), 'Investigation opened.')}
              >
                Investigate
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={act.busy || !text.trim()}
              onClick={() => act.run(() => api.whistleStep(r.id, 'note', text), 'Note added.')}
            >
              Add note
            </button>
            <button
              className="btn btn-sm"
              disabled={act.busy || !text.trim()}
              onClick={() => act.run(() => api.whistleStep(r.id, 'close', text), 'Sent to a second handler to agree.')}
            >
              Propose closing
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NewObligation({ data, onDone }: { data: GrcBoard; onDone: (saved: boolean) => void }) {
  const act = useAction();
  const companies = data.companies.filter((c) => data.obligationCompanies.includes(c.id));
  const [f, setF] = useState({ companyId: companies[0]?.id ?? '', stream: 'OSH' as GrcStream, title: '', basis: '', everyMonths: '12' });
  const months = Number(f.everyMonths);
  const missing = !f.companyId
    ? 'Choose the company.'
    : f.title.trim().length < 3
      ? 'Say what must be done.'
      : f.basis.trim().length < 3
        ? 'Give the law or policy behind it.'
        : !(Number.isInteger(months) && months >= 1 && months <= 60)
          ? 'Say how often, every 1 to 60 months.'
          : '';
  return (
    <div className="gv-stack-sm" aria-label="Add an obligation">
      <label className="field">
        <span className="label">Company</span>
        <Select className="select" aria-label="Company" value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="field">
        <span className="label">Workstream</span>
        <Select
          className="select"
          aria-label="Workstream"
          value={f.stream}
          onChange={(e) => setF({ ...f, stream: e.target.value as GrcStream })}
        >
          {Object.entries(STREAM).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </label>
      <label className="field">
        <span className="label">What must be done</span>
        <input
          className="input"
          aria-label="What must be done"
          placeholder="For example, fire drill at head office"
          value={f.title}
          onChange={(e) => setF({ ...f, title: e.target.value })}
        />
      </label>
      <label className="field">
        <span className="label">Law or policy behind it</span>
        <input
          className="input"
          aria-label="Law or policy"
          placeholder="For example, OSHA 1994 s.15"
          value={f.basis}
          onChange={(e) => setF({ ...f, basis: e.target.value })}
        />
      </label>
      <label className="field">
        <span className="label">How often (months)</span>
        <input
          className="input"
          aria-label="How often in months"
          inputMode="numeric"
          value={f.everyMonths}
          onChange={(e) => setF({ ...f, everyMonths: e.target.value })}
        />
        <span className="help">It shows as unknown until the company records proof; internal audit then checks it.</span>
      </label>
      {missing && <p className="help">{missing}</p>}
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-primary"
          disabled={act.busy || !!missing}
          onClick={() =>
            act
              .run(
                () => api.addGrcObligation(f.companyId, { stream: f.stream, title: f.title, basis: f.basis, everyMonths: months }),
                'Obligation added.',
              )
              .then((x) => {
                if (x) onDone(true);
              })
          }
        >
          {act.busy ? 'Saving...' : 'Add obligation'}
        </button>
        <button className="btn btn-ghost" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** HR reads speak-up reports (Fauzan, 11 Nov 2026), never one that names them. Read only: the handler decides. */
function HrReads({ rows }: { rows: NonNullable<Awaited<ReturnType<typeof api.grcBoard>>['hrReads']> }) {
  return (
    <Card
      title="Reports for HR"
      sub="Read only. The handler decides and talks to the reporter. Reports that name you are not shown. An anonymous reporter is never identified."
      flush
    >
      <GrcTable
        label="Reports for HR"
        stateKey="gov.grc.hr"
        rows={rows}
        rowKey={(r) => r.code}
        columns={HR_COLUMNS}
        filters={HR_FILTERS}
        title={(r) => `${r.code} · ${CATEGORY[r.category as WhistleInput['category']] ?? r.category}`}
        sub={(r) => r.companyName}
        card={(r) => <HrReadLine r={r} />}
        empty={<Empty title="No reports for HR." />}
      />
    </Card>
  );
}

function HrReadLine({ r }: { r: HrRead }) {
  return (
    <ul className="gv-list">
      <li className="gv-item">
        <div className="gv-item-head">
          <div className="gv-item-main">
            <div className="gv-item-title">
              <span className="gv-co mono">{r.code}</span> · {CATEGORY[r.category as WhistleInput['category']] ?? r.category}
            </div>
            <div className="gv-item-meta">
              {r.companyName} · handled by {r.handlerName} · {r.anonymous ? 'Anonymous' : `From ${r.reporterName ?? 'not given'}`},{' '}
              {dateLabel(r.at.slice(0, 10))}
            </div>
          </div>
          <div className="gv-item-state">
            <Chip tone="info">{r.status}</Chip>
          </div>
        </div>
        <div className="gv-lines">
          <div>{r.summary}</div>
          {r.outcome && (
            <div>
              <span className="gv-k">Outcome</span>
              {r.outcome}
            </div>
          )}
        </div>
      </li>
    </ul>
  );
}
