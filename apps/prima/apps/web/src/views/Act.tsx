import { Select } from '../SearchSelect';
import { Help } from '../help';
import { Named } from '../named';
import { useState, type ReactNode } from 'react';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import {
  BinocularsIcon,
  BriefcaseIcon,
  ChartLineUpIcon,
  ClipboardTextIcon,
  ClockCountdownIcon,
  FlagIcon,
  MagnifyingGlassIcon,
  PhoneCallIcon,
  PlusIcon,
  SealCheckIcon,
  SirenIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react';
import { api, type ActBoard, type ActFindingInput, type ActMonthSummary } from '../api';
import { Card, Empty, PageHead, Person, Stat, Stats, Steps, type StepState } from '../kit';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { actGuide, type ActGuideCtx, type ActGuideKind } from '../act-guide/guide';
import { useLang } from '../i18n';
import '../styles/gov.css';
import { useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
import { takeScreenTab } from '../screenTarget';

/** Read-only guide card for the task in front of this person (BM with English); names only people on the record. */
function GuideCard({ kind, ctx }: { kind: ActGuideKind | null; ctx: ActGuideCtx }) {
  const { lang } = useLang();
  if (!kind) return null;
  const g = actGuide(kind, ctx);
  // P80: the guide's labels in the chosen language; both only in BM + English.
  const L = (bm: string, en: string) => (lang === 'en' ? en : lang === 'ms' ? bm : `${bm} / ${en}`);
  return (
    <details className="gv-details small" data-testid={`act-guide-${kind}`}>
      <summary>
        {L('Panduan', 'Guide')}: {g.title}
      </summary>
      <div className="gv-details-body">
        <div>{L('Masukkan', 'Enter')}:</div>
        <ul>
          {g.enter.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <div>{L('Dokumen', 'Documents')}:</div>
        <ul>
          {g.documents.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <div>
          {L('Di mana', 'Where')}: {g.where}
        </div>
        <div>
          {L('Tanya', 'Ask')}: {g.ask}
        </div>
      </div>
    </details>
  );
}

/**
 * ACT, Audit, Compliance and Transformation (Fauzan, 27 Oct and 2 Nov 2026). 1 Director and 2 teams, each with 1
 * Auditor and 1 Enforcement officer. ACT monitors all compliance, audits every workflow, checks discrepancies, finds the
 * solution and leads the improvement. The owner fixes, the Auditor verifies, Enforcement follows up. Overdue findings
 * are shown to the next level, never punished.
 */

type Tab = 'monitor' | 'work' | 'reports' | 'findings' | 'plan' | 'timing' | 'improvements' | 'fraud' | 'summary';
/** P121: every ACT tab a link may ask for (#act/findings); the screen still opens only the tabs this person has. */
const ACT_TABS: readonly (Tab | '')[] = ['monitor', 'work', 'reports', 'findings', 'plan', 'timing', 'improvements', 'fraud', 'summary'];
type FindingRow = ActBoard['findings'][number];
type Prefill = Partial<ActFindingInput> | null;

const SEVERITY = { high: 'High', medium: 'Medium', low: 'Low' } as const;
const SEVERITY_TONE = { high: 'crit', medium: 'warn', low: 'neutral' } as const;
const STATUS: Record<FindingRow['finding']['status'], string> = {
  open: 'Owner to plan the fix',
  planned: 'Owner fixing',
  fixed: 'ACT to check',
  closed: 'Closed',
};
const SOURCE = { monitor: 'Compliance monitor', workflow_audit: 'Workflow audit', speak_up: 'Speak up', manual: 'Other' } as const;
const ROLE = { lead: 'Director', manager: 'ACT Manager', auditor: 'Auditor', enforcement: 'Enforcement officer' } as const;
const FOLLOW = { overdue: 'Past the due date', reopened: 'Fix failed the check', no_plan: 'No plan from the owner yet' } as const;
const METHOD = { call: 'Phone call', message: 'Message', email: 'Email', visit: 'Visit', meeting: 'Meeting', memo: 'Memo' } as const;
const toneOf = (t: string) => (t === 'crit' ? 'crit' : t === 'warn' ? 'warn' : undefined);

/**
 * P107: ACT's long lists as tables. A row opens its full card (steps, notes and the forms for the next step) in a drawer,
 * the same card the list showed inline before; the row is looked up again after each step, so the drawer stays current.
 */
function ActTable<T>(p: {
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
  rowEnd?: (r: T) => ReactNode;
  empty?: ReactNode;
  searchText?: (r: T) => string;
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
          searchText={p.searchText}
          onRowClick={(r) => setOpenId(p.rowKey(r))}
          rowTone={p.rowTone}
          rowEnd={p.rowEnd}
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

export function ActView() {
  const { data, error } = useLoad(() => api.actBoard(), []);
  // A Home to-do line can ask for a tab (upstream #243); a #view/tab link still wins.
  const [screenTab] = useState(() => takeScreenTab<Tab>('act'));
  const [tab, setTab] = useRouteTab<Tab | ''>(screenTab ?? '', ACT_TABS);
  const [prefill, setPrefill] = useState<Prefill>(null);
  const [drawer, setDrawer] = useState<'' | 'finding' | 'audit'>('');
  if (error)
    return (
      <div className="page gv-page">
        <PageHead title="ACT" sub="No ACT findings or improvements are assigned to you." />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="ACT" />
      </div>
    );
  const act = data.role === 'act';
  const watch = !!data.role;
  const fallback: Tab = watch ? 'monitor' : 'findings';
  const k = data.kpis;
  const tabs: [Tab, string][] = watch
    ? [
        ['monitor', 'Compliance monitor'],
        ...(act ? ([['work', 'Team work']] as [Tab, string][]) : []),
        ['reports', 'Monthly reports'],
        ['findings', 'Findings'],
        ['plan', 'Workflow audits'],
        ['timing', 'Workflow timing'],
        ['improvements', 'Improvements'],
        ...(act && data.job ? ([['fraud', 'Patterns and investigations']] as [Tab, string][]) : []),
        ['summary', 'Month summary'],
      ]
    : [
        ['findings', 'My findings'],
        ['improvements', 'Improvements'],
      ];
  const current: Tab = tab && tabs.some(([t]) => t === tab) ? tab : fallback;
  return (
    <div className="page gv-page">
      <PageHead
        title="ACT: Audit, Compliance and Transformation"
        sub={
          watch
            ? 'ACT watches compliance in every company and department, audits each workflow, records each discrepancy with an owner, checks the fix, and leads the improvement. Overdue findings are shown to the Chief of Staff, then the COO and the CEO. Nothing here is automatic discipline.'
            : 'ACT found these in your area. Give the cause and the fix, do it, then mark it fixed with the proof. ACT checks it before it closes.'
        }
        actions={
          // P91: ACT staff also see Raise a finding and Record an audit at the top, next to their role.
          (act && data.actRole) || data.canRaise || data.canRecordAudit ? (
            <>
              <SopHelp id={watch ? 'gov' : 'gov-act-finding'} />
              {act && data.actRole && (
                <Chip tone="info">
                  You are the ACT {ROLE[data.actRole]}
                  {data.myTeam ? `, Team ${data.myTeam}` : ''}.
                </Chip>
              )}
              {data.canRecordAudit && (
                <button className="btn" onClick={() => setDrawer('audit')}>
                  <PlusIcon size={16} /> Record an audit
                </button>
              )}
              {data.canRaise && (
                <button className="btn btn-primary" onClick={() => setDrawer('finding')}>
                  <PlusIcon size={16} /> Raise a finding
                </button>
              )}
            </>
          ) : (
            <SopHelp id="gov-act-finding" />
          )
        }
      >
        <p className="notice" data-tone="info">
          Test data. Due dates, escalation steps and audit frequency confirmed by the CEO. Both teams cover every workflow. Follow-up timing
          is a proposal.
        </p>
      </PageHead>
      <Stats>
        <Stat
          label="Findings open"
          value={k.open}
          tone={k.open ? 'warn' : 'ok'}
          note={`${k.high} high`}
          icon={<FlagIcon size={16} />}
          onClick={() => setTab('findings')}
        />
        <Stat
          label="Overdue"
          value={k.overdue}
          tone={k.overdue ? 'crit' : 'ok'}
          icon={<ClockCountdownIcon size={16} />}
          onClick={() => setTab('findings')}
        />
        <Stat
          label="Fixes to check"
          value={k.toVerify}
          tone={k.toVerify ? 'warn' : 'ok'}
          icon={<SealCheckIcon size={16} />}
          onClick={() => setTab('findings')}
        />
        {watch && (
          <Stat
            label="Workflows due or never audited"
            value={k.plansOverdue}
            tone={k.plansOverdue ? 'warn' : 'ok'}
            icon={<ClipboardTextIcon size={16} />}
            onClick={() => setTab('plan')}
          />
        )}
        {watch && (
          <Stat
            label="Field checks due or never done"
            value={k.fieldChecksDue}
            tone={k.fieldChecksDue ? 'warn' : 'ok'}
            icon={<BinocularsIcon size={16} />}
            onClick={() => setTab('timing')}
          />
        )}
        {act && (
          <Stat
            label="Work given to teams"
            value={k.workOpen}
            tone={k.workOverdue ? 'crit' : k.workOpen ? 'info' : 'ok'}
            note={`${k.workOverdue} overdue`}
            icon={<BriefcaseIcon size={16} />}
            onClick={() => setTab('work')}
          />
        )}
        {data.canAssign && (
          <Stat label="Findings to give a team" value={k.toAssign} tone={k.toAssign ? 'warn' : 'ok'} icon={<UsersThreeIcon size={16} />} />
        )}
        {watch && (
          <Stat
            label="Monthly reports not in"
            value={k.reportsProblem}
            tone={k.reportsProblem ? 'warn' : 'ok'}
            icon={<ChartLineUpIcon size={16} />}
            onClick={() => setTab('reports')}
          />
        )}
        {act && (
          <Stat label="Follow-ups due" value={k.followUpsDue} tone={k.followUpsDue ? 'warn' : 'ok'} icon={<PhoneCallIcon size={16} />} />
        )}
        {act && data.job && (
          <Stat
            label="Patterns not yet checked"
            value={k.anomaliesOpen}
            tone={k.anomaliesOpen ? 'warn' : 'ok'}
            note={`${k.investigationsOpen} investigations open`}
            icon={<MagnifyingGlassIcon size={16} />}
            onClick={() => setTab('fraud')}
          />
        )}
        {act && (
          <Stat
            label="Signals with no finding"
            value={k.signalsUncovered}
            tone={k.signalsUncovered ? 'warn' : 'ok'}
            icon={<SirenIcon size={16} />}
            onClick={() => setTab('monitor')}
          />
        )}
      </Stats>
      <div className="tabbar" role="tablist" aria-label="ACT">
        {tabs.map(([t, l]) => (
          <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)}>
            {l}
          </button>
        ))}
      </div>
      {current === 'monitor' && (
        <Monitor
          data={data}
          onRaise={(p) => {
            setPrefill(p);
            setTab('findings');
          }}
        />
      )}
      {current === 'work' && <Work data={data} />}
      {current === 'reports' && <Reports data={data} />}
      {current === 'findings' && <Findings data={data} prefill={prefill} clearPrefill={() => setPrefill(null)} />}
      {current === 'plan' && <Plan data={data} />}
      {current === 'timing' && <Timing data={data} />}
      {current === 'improvements' && <Improvements data={data} />}
      {current === 'fraud' && <Fraud data={data} />}
      {current === 'summary' && <MonthSummary />}
      {data.structure && <Structure data={data} />}
      {drawer === 'finding' && (
        <Drawer
          title="Raise a finding"
          sub="ACT gives it to a team, the owner fixes it, and ACT checks the fix."
          onClose={() => setDrawer('')}
        >
          <NewFinding data={data} prefill={null} onDone={() => setDrawer('')} />
        </Drawer>
      )}
      {drawer === 'audit' && (
        <Drawer
          title="Record an audit done"
          sub="A workflow audit already carried out, with what was checked."
          onClose={() => setDrawer('')}
        >
          <AuditForm data={data} onDone={() => setDrawer('')} />
        </Drawer>
      )}
    </div>
  );
}

const ESCALATED_TONE = { 'Chief of Staff': 'warn', COO: 'crit', CEO: 'crit' } as const;
const SOURCE_SHORT = { monitor: 'compliance monitor', workflow_audit: 'workflow audits', speak_up: 'speak up', manual: 'other' } as const;

/** The ACT Director's one page a month for the CEO. Worked out from ACT's records when opened; nothing is typed. */
function MonthSummary() {
  const [month, setMonth] = useState('');
  const { data, error } = useLoad<ActMonthSummary>(() => api.actMonthSummary(month || undefined), [month]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="the month summary" />;
  const r = data.reports;
  const f = data.findings;
  const line = (label: string, value: string | number, note?: string) => (
    <div className="list-item" style={{ justifyContent: 'space-between', gap: 8 }}>
      <span>{label}</span>
      <span style={{ fontWeight: 600, textAlign: 'right' }}>
        {value}
        {note ? <span className="muted small"> {note}</span> : null}
      </span>
    </div>
  );
  return (
    <Card
      title={`ACT month summary for the CEO: ${data.month}`}
      sub={`One page, worked out from ACT's own records on ${dateLabel(data.madeOn)}. Nobody types it. Investigations are ACT's own work and are not on this page. Figures marked "now" are as of today.`}
      actions={
        <label className="field" style={{ margin: 0 }}>
          <span className="label">Month</span>
          <input
            className="input"
            type="month"
            value={month || data.month}
            max={data.madeOn.slice(0, 7)}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
      }
    >
      <h4>Monthly reports{r.period ? ` (${r.period}, the last month due)` : ''}</h4>
      <div className="list">
        {line('Reports expected', r.total)}
        {line('On time', r.onTime)}
        {line('Late', r.late)}
        {line('Missing', r.missing)}
        {line('Incomplete', r.incomplete)}
        {line('No monthly report set', r.noReport)}
        {line('Not due yet or no date', r.notDue)}
        {line('Reviewed by ACT', r.reviewed)}
      </div>
      <h4>ACT work done in {data.month}</h4>
      <div className="list">
        {line('Workflow audits', data.work.workflowAudits)}
        {line('Report reviews', data.work.reportReviews)}
        {line('Field checks', data.work.fieldChecks)}
        {line('Workflow timings set', data.work.timingsSet)}
      </div>
      <h4>Findings</h4>
      <div className="list">
        {line(`Opened in ${data.month}`, f.opened, f.openedHigh ? `(${f.openedHigh} high)` : undefined)}
        {line(`Closed in ${data.month}`, f.closed)}
        {line('Open now', f.openNow, f.highOpenNow ? `(${f.highOpenNow} high)` : undefined)}
        {line('Overdue now', f.overdueNow)}
      </div>
      <p className="small muted">
        Opened from:{' '}
        {f.bySource
          .filter((x) => x.opened)
          .map((x) => `${SOURCE_SHORT[x.source]} ${x.opened}`)
          .join(', ') || 'none'}
        .
      </p>
      <h4>Escalated now</h4>
      <div className="list">
        {!data.escalated.length && <div className="empty">Nothing escalated.</div>}
        {data.escalated.map((e) => (
          <div key={e.id} className="list-item" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {e.ref}: {e.title}
              </div>
              <div className="muted small">
                {e.companyName} · owner {e.ownerName} · {e.severity} · {e.overdueDays} days overdue
              </div>
            </div>
            <Chip tone={ESCALATED_TONE[e.escalatedTo]}>{e.escalatedTo}</Chip>
          </div>
        ))}
      </div>
      <h4>Improvements and signals</h4>
      <div className="list">
        {line(`Improvements approved in ${data.month}`, data.improvements.approved)}
        {line(`Improvements completed in ${data.month}`, data.improvements.completed)}
        {line('Improvements past their target now', data.improvements.lateNow)}
        {line('Compliance signals breaking a rule now', `${data.signals.breaking} of ${data.signals.total}`)}
        {line('Of those, with no finding yet', data.signals.uncovered)}
      </div>
    </Card>
  );
}

function Structure({ data }: { data: ActBoard }) {
  const s = data.structure!;
  return (
    <Card title="Who is in ACT" sub="One Director and two teams, each with an Auditor and an Enforcement officer.">
      <div className="gv-team">
        <div className="gv-team-card">
          <h3>Director</h3>
          {s.director ? <Person name={s.director.name} /> : <span className="muted small">not assigned</span>}
          <p>Covers every workflow, closes high findings, reports to the CEO.</p>
        </div>
        <div className="gv-team-card">
          <h3>ACT Manager</h3>
          {s.manager ? <Person name={s.manager.name} /> : <span className="muted small">not assigned</span>}
          <p>Reports to the ACT Director. Leads both teams' work and second-checks each fix the Auditor checked (never their own).</p>
        </div>
        {s.teams.map((t) => (
          <div key={t.id} className="gv-team-card">
            <h3>{t.name}</h3>
            {t.auditor ? <Person name={t.auditor.name} sub="Auditor" /> : <span className="muted small">Auditor: not assigned</span>}
            {t.enforcement ? (
              <Person name={t.enforcement.name} sub="Enforcement" />
            ) : (
              <span className="muted small">Enforcement: not assigned</span>
            )}
            <p>Covers every workflow; keeps each finding it raises until it closes.</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Monitor({ data, onRaise }: { data: ActBoard; onRaise: (p: Prefill) => void }) {
  return (
    <Card
      title="Compliance monitor"
      sub="Each line counts records across the group that break a rule today, read straight from what each department already keeps. Open the screen to see them, or raise a finding with an owner: the count and date are filled in for you."
      flush
    >
      {!data.signals.length && <Empty title="No signals." />}
      <ul className="gv-list">
        {data.signals.map((s) => (
          <li key={s.key} className="gv-item" data-tone={s.count > 0 ? toneOf(s.tone) : undefined}>
            <div className="gv-item-head">
              <div className="gv-item-main">
                <div className="gv-item-title">{s.label}</div>
                <div className="gv-item-meta">
                  {data.rule.areas.find((a) => a.id === s.area)?.name}
                  {s.coveredBy.length ? ` · followed in ${s.coveredBy.join(', ')}` : ''}
                </div>
              </div>
              <div className="gv-item-state">
                {s.count > 0 && (
                  <>
                    <a className="btn btn-sm" href={`#${s.view}`}>
                      Open
                    </a>
                    {data.canRaise && !s.coveredBy.length && (
                      <button
                        className="btn btn-sm"
                        onClick={() => onRaise({ area: s.area, source: 'monitor', title: s.label, evidence: '', signalKey: s.key })}
                      >
                        Raise a finding
                      </button>
                    )}
                  </>
                )}
                <Chip tone={s.tone}>{s.count === 0 ? 'None' : String(s.count)}</Chip>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Findings({ data, prefill, clearPrefill }: { data: ActBoard; prefill: Prefill; clearPrefill: () => void }) {
  const [all, setAll] = useState(false);
  const [form, setForm] = useState(false);
  const [teamOnly, setTeamOnly] = useState(!!data.myTeam);
  const rows = data.findings.filter(
    (r) => (all || r.finding.status !== 'closed') && (!teamOnly || !data.myTeam || !r.team || r.team === data.myTeam),
  );
  const showForm = data.canRaise && (form || !!prefill);
  return (
    <Card
      title="Findings"
      sub={`${rows.length} shown${all ? '' : ', closed ones hidden'}`}
      flush
      actions={
        <>
          {!!data.myTeam && (
            <button className="btn btn-sm" aria-pressed={teamOnly} onClick={() => setTeamOnly(!teamOnly)}>
              {teamOnly ? 'Show both teams' : 'My team only'}
            </button>
          )}
          <button className="btn btn-sm" aria-pressed={all} onClick={() => setAll(!all)}>
            {all ? 'Hide closed' : 'Show closed'}
          </button>
          {data.canRaise && (
            <button
              className="btn btn-sm btn-primary"
              aria-expanded={showForm}
              onClick={() => {
                setForm(!showForm);
                clearPrefill();
              }}
            >
              Raise a finding
            </button>
          )}
        </>
      }
    >
      <Help>
        Fix within {data.rule.dueDays.high} days for high, {data.rule.dueDays.medium} for medium and {data.rule.dueDays.low} for low. The
        Auditor checks every fix; a high finding is closed only by the ACT Director. Enforcement follows up owners who are late.
      </Help>
      <div className="gv-card-intro">
        {showForm && (
          <NewFinding
            key={JSON.stringify(prefill)}
            data={data}
            prefill={prefill}
            onDone={() => {
              setForm(false);
              clearPrefill();
            }}
          />
        )}
      </div>
      <ActTable
        label="Findings"
        stateKey="gov.act.findings"
        rows={rows}
        rowKey={(r) => r.finding.id}
        columns={FINDING_COLUMNS}
        filters={FINDING_FILTERS}
        searchText={(r) => `${r.finding.ownerName} ${r.finding.raisedBy}`}
        title={(r) => `${r.finding.ref}: ${r.finding.title}`}
        sub={(r) => `${r.companyName} · ${r.areaName}`}
        card={(r) => <FindingLine r={r} data={data} />}
        rowTone={(r) => (r.overdueDays ? 'crit' : r.finding.severity === 'high' && r.finding.status !== 'closed' ? 'warn' : undefined)}
        empty={<Empty title="No open findings." />}
      />
    </Card>
  );
}

const findingLabel = (r: FindingRow) =>
  r.finding.status === 'closed' ? 'Closed' : r.overdueDays ? `${r.overdueDays} days overdue` : STATUS[r.finding.status];
const FINDING_COLUMNS: DtColumn<FindingRow>[] = [
  {
    id: 'ref',
    label: 'Reference',
    value: (r) => r.finding.ref,
    render: (r) => <span className="mono">{r.finding.ref}</span>,
    phone: 'sub',
    width: '7rem',
  },
  { id: 'title', label: 'Finding', value: (r) => r.finding.title, render: (r) => <strong>{r.finding.title}</strong>, phone: 'title' },
  { id: 'company', label: 'Company', value: (r) => r.companyName, hideBelow: 1200 },
  { id: 'area', label: 'Area', value: (r) => r.areaName, hideBelow: 1000 },
  {
    id: 'severity',
    label: 'Severity',
    value: (r) => ({ high: 3, medium: 2, low: 1 })[r.finding.severity],
    sort: 'number',
    search: false,
    render: (r) => <Chip tone={SEVERITY_TONE[r.finding.severity]}>{SEVERITY[r.finding.severity]}</Chip>,
  },
  { id: 'owner', label: 'Owner', value: (r) => r.finding.ownerName, hideBelow: 1100 },
  { id: 'due', label: 'Due', value: (r) => r.finding.dueOn, sort: 'date' },
  {
    id: 'status',
    label: 'Status',
    value: (r) => findingLabel(r),
    translate: true,
    render: (r) => (
      <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        {r.followUp && <Chip tone="warn">Follow up: {FOLLOW[r.followUp]}</Chip>}
        <Chip tone={r.tone}>{findingLabel(r)}</Chip>
      </span>
    ),
  },
];
const FINDING_FILTERS: DtFilter<FindingRow>[] = [
  {
    id: 'status',
    label: 'Status',
    value: (r) => (r.overdueDays && r.finding.status !== 'closed' ? [r.finding.status, 'overdue'] : r.finding.status),
    options: [...Object.entries(STATUS).map(([value, label]) => ({ value, label })), { value: 'overdue', label: 'Overdue' }],
  },
  {
    id: 'severity',
    label: 'Severity',
    value: (r) => r.finding.severity,
    options: Object.entries(SEVERITY).map(([value, label]) => ({ value, label })),
  },
  {
    id: 'team',
    label: 'Team',
    value: (r) => (r.team ? String(r.team) : 'none'),
    optionLabel: (v) => (v === 'none' ? 'No team yet' : `Team ${v}`),
  },
  { id: 'area', label: 'Area', value: (r) => r.areaName },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
  {
    id: 'source',
    label: 'Source',
    value: (r) => r.finding.source,
    options: Object.entries(SOURCE).map(([value, label]) => ({ value, label })),
  },
];

function FindingLine({ r, data }: { r: FindingRow; data: ActBoard }) {
  const act = useAction();
  const f = r.finding;
  const [g, setG] = useState({
    rootCause: '',
    solution: '',
    targetOn: '',
    containment: '',
    similarWhere: '',
    effectiveWhen: '',
    proof: '',
    note: '',
    method: 'call',
    followNote: '',
    nextOn: '',
  });
  const follows = f.followUps ?? [];
  // Auditors and Enforcement act only on their own team's findings; the Director on any (server enforces the same).
  const onTeam = data.job === 'director' || data.job === 'manager' || (!!r.team && r.team === data.myTeam);
  const highForDirector = f.severity === 'high' && !data.canCloseHigh;
  const full = f.origin === 'quality';
  const label = f.status === 'closed' ? 'Closed' : r.overdueDays ? `${r.overdueDays} days overdue` : STATUS[f.status];
  const last = f.checks[f.checks.length - 1];
  const live = f.status === 'open' || f.status === 'planned';
  const guideKind: ActGuideKind | null =
    r.mine && live
      ? !f.plan || f.status === 'open'
        ? 'owner_plan'
        : 'owner_fix'
      : data.canCheck && onTeam && f.status === 'fixed'
        ? 'act_check'
        : data.canRaise && onTeam && live && (r.followUp || data.job === 'enforcement')
          ? 'act_follow'
          : null;
  const guideCtx: ActGuideCtx = {
    ref: f.ref,
    owner: f.ownerName,
    raisedBy: f.raisedBy,
    team: r.team ?? null,
    director: data.structure?.director?.name ?? null,
    evidence: f.evidence,
    screen: r.areaName,
  };
  const order = ['open', 'planned', 'fixed', 'closed'] as const;
  const at = order.indexOf(f.status);
  const st = (i: number): StepState => (at > i ? 'done' : at === i ? (r.overdueDays ? 'stopped' : 'now') : 'todo');
  const lastFollow = follows[follows.length - 1];
  return (
    <div
      className="gv-item"
      data-tone={r.overdueDays ? 'crit' : f.severity === 'high' && f.status !== 'closed' ? 'warn' : undefined}
      data-mine={r.mine && live ? 'true' : undefined}
    >
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="gv-co mono">{f.ref}:</span> {f.title}
          </div>
          <div className="gv-item-meta">
            {r.companyName} · {r.areaName}
            {r.team ? ` · Team ${r.team}` : ''} · {SEVERITY[f.severity]} · {SOURCE[f.source]} · raised by {f.raisedBy}{' '}
            {dateLabel(f.raisedAt.slice(0, 10))}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={SEVERITY_TONE[f.severity]}>{SEVERITY[f.severity]}</Chip>
          {r.followUp && <Chip tone="warn">Follow up: {FOLLOW[r.followUp]}</Chip>}
          <Chip tone={r.tone}>{label}</Chip>
        </div>
      </div>
      <div className="gv-inline">
        <Person
          name={f.ownerName}
          sub={`Owner · due ${dateLabel(f.dueOn)}${r.escalatedTo ? ` · shown to the ${r.escalatedTo}` : ''}`}
          size={32}
        />
      </div>
      <Steps
        steps={[
          { label: 'Raised', state: 'done', note: f.raisedBy },
          { label: 'Owner plans the fix', state: st(0), note: f.plan ? `by ${dateLabel(f.plan.targetOn)}` : undefined },
          { label: 'Owner fixes', state: st(1) },
          { label: 'ACT checks', state: st(2), note: last ? last.by : undefined },
          { label: 'Closed', state: f.status === 'closed' ? 'done' : 'todo' },
        ]}
      />
      <div className="gv-lines">
        <div>
          <span className="gv-k">Evidence</span>
          {f.evidence}
        </div>
        {f.detail && <div>{f.detail}</div>}
        {f.plan && (
          <div>
            <span className="gv-k">Plan</span>
            Cause: {f.plan.rootCause} · Fix: {f.plan.solution} · by {dateLabel(f.plan.targetOn)}
          </div>
        )}
        {f.plan?.containment && (
          <div>
            <span className="gv-k">Meanwhile</span>
            {f.plan.containment}
          </div>
        )}
        {f.plan?.similarWhere && (
          <div>
            <span className="gv-k">Elsewhere</span>
            {f.plan.similarWhere}
          </div>
        )}
        {f.plan?.effectiveWhen && (
          <div>
            <span className="gv-k">Worked when</span>
            {f.plan.effectiveWhen}
          </div>
        )}
        {f.fix && (
          <div>
            <span className="gv-k">Fix</span>
            Marked fixed {dateTimeLabel(f.fix.at)}: {f.fix.proof}
          </div>
        )}
        {f.status === 'fixed' && f.firstCheck && (
          <div>
            <span className="gv-k">First check</span>
            First check by {f.firstCheck.by}: {f.firstCheck.note}. Waiting for the ACT Manager's second check.
          </div>
        )}
        {last && (
          <div>
            <span className="gv-k">Check</span>
            {last.ok ? 'Checked and closed' : 'Check failed'} by {last.by}: {last.note}
          </div>
        )}
        {lastFollow && (
          <div>
            <span className="gv-k">Follow-up</span>
            {follows.length} follow-up{follows.length > 1 ? 's' : ''}; last {METHOD[lastFollow.method].toLowerCase()} by {lastFollow.by}{' '}
            {dateTimeLabel(lastFollow.at)}: {lastFollow.note}
            {lastFollow.nextOn ? ` · next ${dateLabel(lastFollow.nextOn)}` : ''}
          </div>
        )}
      </div>
      <GuideCard kind={guideKind} ctx={guideCtx} />
      {r.mine && (f.status === 'open' || f.status === 'planned') && (
        <div className="gv-box">
          {!f.plan || f.status === 'open' ? (
            <>
              <div className="gv-box-title">Your plan for the fix</div>
              <div className="gv-form">
                <label className="field gv-span">
                  <span className="label">Why it happened</span>
                  <input
                    className="input"
                    aria-label="Cause"
                    placeholder="Why it happened"
                    value={g.rootCause}
                    onChange={(e) => setG({ ...g, rootCause: e.target.value })}
                  />
                </label>
                <label className="field gv-span">
                  <span className="label">What you will change</span>
                  <input
                    className="input"
                    aria-label="Fix"
                    placeholder="What you will change"
                    value={g.solution}
                    onChange={(e) => setG({ ...g, solution: e.target.value })}
                  />
                </label>
                <label className="field gv-span">
                  <span className="label">Meanwhile{full ? '' : ' (optional)'}</span>
                  <input
                    className="input"
                    aria-label="Meanwhile"
                    placeholder="What was done meanwhile to stop it getting worse"
                    value={g.containment}
                    onChange={(e) => setG({ ...g, containment: e.target.value })}
                  />
                </label>
                <label className="field gv-span">
                  <span className="label">Elsewhere{full ? '' : ' (optional)'}</span>
                  <input
                    className="input"
                    aria-label="Elsewhere"
                    placeholder="Could it happen elsewhere? Where did you check"
                    value={g.similarWhere}
                    onChange={(e) => setG({ ...g, similarWhere: e.target.value })}
                  />
                </label>
                <label className="field gv-span">
                  <span className="label">How we know it worked{full ? '' : ' (optional)'}</span>
                  <input
                    className="input"
                    aria-label="How we know it worked"
                    placeholder="How we will know the fix worked"
                    value={g.effectiveWhen}
                    onChange={(e) => setG({ ...g, effectiveWhen: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="label">Done by</span>
                  <input className="input" type="date" value={g.targetOn} onChange={(e) => setG({ ...g, targetOn: e.target.value })} />
                </label>
              </div>
              <div className="gv-form-foot">
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy}
                  onClick={() =>
                    act.run(
                      () =>
                        api.actFindingStep(f.id, 'plan', {
                          rootCause: g.rootCause,
                          solution: g.solution,
                          targetOn: g.targetOn,
                          containment: g.containment,
                          similarWhere: g.similarWhere,
                          effectiveWhen: g.effectiveWhen,
                        }),
                      'Plan saved.',
                    )
                  }
                >
                  Save the plan
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="gv-box-title">Mark it fixed</div>
              <div className="gv-inline">
                <Named label="Proof">
                  <input
                    className="input"
                    aria-label="Proof"
                    placeholder="Proof it is fixed (records, photos, new procedure)"
                    value={g.proof}
                    onChange={(e) => setG({ ...g, proof: e.target.value })}
                  />
                </Named>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy}
                  onClick={() => act.run(() => api.actFindingStep(f.id, 'fixed', { proof: g.proof }), 'Sent to ACT to check.')}
                >
                  Mark fixed
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {data.canAssign && f.status !== 'closed' && (
        <div className="gv-btns">
          <span className="small muted">{r.team ? `With Team ${r.team}.` : 'Not yet given to a team.'}</span>
          {([1, 2] as const)
            .filter((t) => t !== r.team)
            .map((t) => (
              <button
                key={t}
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => act.run(() => api.actFindingStep(f.id, 'assign', { team: t }), `Given to Team ${t}.`)}
              >
                Give to Team {t}
              </button>
            ))}
        </div>
      )}
      {data.canRaise && onTeam && (f.status === 'open' || f.status === 'planned') && (r.followUp || data.job === 'enforcement') && (
        <div className="gv-box">
          <div className="gv-box-title">Record a follow-up</div>
          <div className="gv-form">
            <label className="field">
              <span className="label">How you followed up</span>
              <Select
                className="select"
                aria-label="How you followed up"
                value={g.method}
                onChange={(e) => setG({ ...g, method: e.target.value })}
              >
                {Object.entries(METHOD).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              <span className="label">Next follow-up</span>
              <input className="input" type="date" value={g.nextOn} onChange={(e) => setG({ ...g, nextOn: e.target.value })} />
            </label>
            <label className="field gv-span">
              <span className="label">What the owner said</span>
              <input
                className="input"
                aria-label="What the owner said"
                placeholder="What the owner said or promised"
                value={g.followNote}
                onChange={(e) => setG({ ...g, followNote: e.target.value })}
              />
            </label>
          </div>
          <div className="gv-form-foot">
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() =>
                act.run(
                  () => api.actFindingStep(f.id, 'follow_up', { method: g.method, note: g.followNote, nextOn: g.nextOn || undefined }),
                  'Follow-up recorded.',
                )
              }
            >
              Record follow-up
            </button>
          </div>
        </div>
      )}
      {data.canCheck && onTeam && f.status === 'fixed' && (
        <div className="gv-box">
          <div className="gv-box-title">Check the fix</div>
          {highForDirector && <span className="small">High finding: you can send it back, but only the ACT Director closes it.</span>}
          <Named label="What you checked">
            <input className="input" aria-label="What you checked" value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} />
          </Named>
          <div className="gv-btns">
            {!highForDirector && (
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy}
                onClick={() => act.run(() => api.actFindingStep(f.id, 'check', { ok: true, note: g.note }), 'Closed.')}
              >
                Fix works, close
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() => act.run(() => api.actFindingStep(f.id, 'check', { ok: false, note: g.note }), 'Sent back to the owner.')}
            >
              Not fixed
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NewFinding({ data, prefill, onDone }: { data: ActBoard; prefill: Prefill; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState<ActFindingInput>({
    companyId: null,
    area: prefill?.area ?? data.rule.areas[0].id,
    source: prefill?.source ?? 'workflow_audit',
    title: prefill?.title ?? '',
    detail: '',
    severity: 'medium',
    evidence: prefill?.evidence ?? '',
    ownerUserId: data.owners.find((o) => o.central)?.id ?? '',
    signalKey: prefill?.signalKey ?? null,
  });
  const owners = data.owners.filter((o) => o.central || (!!f.companyId && o.companyIds.includes(f.companyId)));
  return (
    <div className="gv-box" aria-label="Raise a finding">
      <div className="gv-box-title">Raise a finding</div>
      {f.signalKey && (
        <p className="small muted">From the compliance monitor: the workflow, today's count and date are added by the system.</p>
      )}
      <div className="gv-form">
        <label className="field">
          <span className="label">Company</span>
          <Select
            className="select"
            aria-label="Company"
            value={f.companyId ?? ''}
            onChange={(e) => {
              const companyId = e.target.value || null;
              const fits = data.owners.filter((o) => o.central || (!!companyId && o.companyIds.includes(companyId)));
              setF({ ...f, companyId, ownerUserId: fits.some((o) => o.id === f.ownerUserId) ? f.ownerUserId : (fits[0]?.id ?? '') });
            }}
          >
            <option value="">PWVSB department</option>
            {data.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Workflow</span>
          <Select
            className="select"
            aria-label="Workflow"
            value={f.area}
            disabled={!!f.signalKey}
            onChange={(e) => setF({ ...f, area: e.target.value })}
          >
            {data.rule.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="field gv-span">
          <span className="label">What is wrong</span>
          <input
            className="input"
            aria-label="What is wrong"
            placeholder="What is wrong"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </label>
        <label className="field gv-span">
          <span className="label">Evidence</span>
          <input
            className="input"
            aria-label="Evidence"
            placeholder={f.signalKey ? 'Anything else you saw (optional)' : 'What you saw (records, sample, photos)'}
            value={f.evidence}
            onChange={(e) => setF({ ...f, evidence: e.target.value })}
          />
        </label>
        <label className="field gv-span">
          <span className="label">Detail</span>
          <input
            className="input"
            aria-label="Detail"
            placeholder="More detail (optional)"
            value={f.detail}
            onChange={(e) => setF({ ...f, detail: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Severity</span>
          <select
            className="select"
            aria-label="Severity"
            value={f.severity}
            onChange={(e) => setF({ ...f, severity: e.target.value as ActFindingInput['severity'] })}
          >
            <option value="high">High: fix in {data.rule.dueDays.high} days</option>
            <option value="medium">Medium: fix in {data.rule.dueDays.medium} days</option>
            <option value="low">Low: fix in {data.rule.dueDays.low} days</option>
          </select>
        </label>
        <label className="field">
          <span className="label">Owner</span>
          <Select className="select" aria-label="Owner" value={f.ownerUserId} onChange={(e) => setF({ ...f, ownerUserId: e.target.value })}>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.title})
              </option>
            ))}
          </Select>
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(() => api.raiseActFinding(f), 'Finding raised and sent to the owner.')
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Raise finding
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Plan({ data }: { data: ActBoard }) {
  const STATE = {
    never: ['warn', 'Never audited'],
    overdue: ['crit', 'Audit overdue'],
    due_soon: ['warn', 'Due soon'],
    ok: ['ok', 'Audited'],
  } as const;
  return (
    <div className="gv-stack">
      <Card
        title="Workflow audit plan"
        sub="Every workflow is audited on a cycle: high-risk ones every 6 months, the rest every year. A workflow never audited is not green."
        flush
      >
        <ul className="gv-list">
          {data.plan.map((p) => (
            <li key={p.area.id} className="gv-item" data-tone={toneOf(STATE[p.state][0])}>
              <div className="gv-item-head">
                <div className="gv-item-main">
                  <div className="gv-item-title">{p.area.name}</div>
                  <div className="gv-item-meta">
                    Every {p.area.months} months ·{' '}
                    {p.last ? `last ${dateLabel(p.last.doneOn)} by ${p.last.by} (${p.last.result})` : 'no audit yet'}
                    {p.dueOn ? ` · next by ${dateLabel(p.dueOn)}` : ''}
                    {p.open ? ` · ${p.open} findings open` : ''}
                    {p.assignedTo ? ` · given to Team ${p.assignedTo.team}, due ${dateLabel(p.assignedTo.dueOn ?? '')}` : ''}
                  </div>
                </div>
                <div className="gv-item-state">
                  <Chip tone={STATE[p.state][0]}>{STATE[p.state][1]}</Chip>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {data.canRecordAudit && (
        <Card title="Record an audit done">
          <AuditForm data={data} />
        </Card>
      )}
    </div>
  );
}

/** Record a workflow audit already done: ACT's Auditor or Director, or the owner (P78). Work given to a team is recorded on the team's list. */
function AuditForm({ data, onDone }: { data: ActBoard; onDone?: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ area: data.rule.areas[0].id, companyId: '', doneOn: '', result: 'clean' as 'clean' | 'findings', note: '' });
  return (
    <div className="gv-stack-sm">
      <div className="gv-form">
        <label className="field">
          <span className="label">Workflow audited</span>
          <Select className="select" aria-label="Workflow audited" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>
            {data.rule.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Company audited</span>
          <Select
            className="select"
            aria-label="Company audited"
            value={f.companyId}
            onChange={(e) => setF({ ...f, companyId: e.target.value })}
          >
            <option value="">PWVSB or group-wide</option>
            {data.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Audited on</span>
          <input className="input" type="date" value={f.doneOn} onChange={(e) => setF({ ...f, doneOn: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Result</span>
          <select
            className="select"
            aria-label="Result"
            value={f.result}
            onChange={(e) => setF({ ...f, result: e.target.value as 'clean' | 'findings' })}
          >
            <option value="clean">Clean</option>
            <option value="findings">Findings raised</option>
          </select>
        </label>
        <label className="field gv-span">
          <span className="label">What was checked</span>
          <input
            className="input"
            aria-label="What was checked"
            placeholder="What was checked (sample, period)"
            value={f.note}
            onChange={(e) => setF({ ...f, note: e.target.value })}
          />
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || !f.doneOn || !f.note.trim()}
          onClick={() =>
            act
              .run(() => api.recordActAudit({ ...f, companyId: f.companyId || null }), 'Audit recorded.')
              .then((x) => {
                if (x) onDone?.();
              })
          }
        >
          {act.busy ? 'Saving...' : 'Save audit'}
        </button>
        {(!f.doneOn || !f.note.trim()) && <span className="help">Give the date and what was checked.</span>}
      </div>
    </div>
  );
}

function Improvements({ data }: { data: ActBoard }) {
  const [form, setForm] = useState(false);
  return (
    <Card
      title="Improvements"
      flush
      actions={
        data.canRaise && (
          <button className="btn btn-sm btn-primary" aria-expanded={form} onClick={() => setForm(!form)}>
            Propose an improvement
          </button>
        )
      }
    >
      <Help>
        ACT finds the cause and leads the change. The COO or CEO approves, the owner carries out each step, and ACT records whether the
        benefit came.
      </Help>
      <div className="gv-card-intro">{form && <NewImprovement data={data} onDone={() => setForm(false)} />}</div>
      <ActTable
        label="Improvements"
        stateKey="gov.act.improvements"
        rows={data.improvements}
        rowKey={(r) => r.improvement.id}
        columns={IMPROVEMENT_COLUMNS}
        filters={[{ id: 'state', label: 'Status', value: (r) => improvementState(r)[2], options: IMPROVEMENT_STATES }]}
        title={(r) => `${r.improvement.ref}: ${r.improvement.title}`}
        sub={(r) => `Owner ${r.improvement.ownerName}`}
        card={(r) => <ImprovementLine r={r} data={data} />}
        rowTone={(r) => toneOf(improvementState(r)[0])}
        empty={<Empty title="No improvements yet." />}
      />
    </Card>
  );
}

type ImprovementRow = ActBoard['improvements'][number];
const improvementState = (r: ImprovementRow): ['ok' | 'crit' | 'warn' | 'info', string, string] => {
  const i = r.improvement;
  if (i.result) return ['ok', 'Done', 'done'];
  if (r.late) return ['crit', 'Past target', 'late'];
  if (!i.approved) return ['warn', 'Waiting for approval', 'approval'];
  return ['info', `${r.done} of ${i.steps.length} steps`, 'progress'];
};
const IMPROVEMENT_STATES = [
  { value: 'approval', label: 'Waiting for approval' },
  { value: 'progress', label: 'In progress' },
  { value: 'late', label: 'Past target' },
  { value: 'done', label: 'Done' },
];
const IMPROVEMENT_COLUMNS: DtColumn<ImprovementRow>[] = [
  {
    id: 'ref',
    label: 'Reference',
    value: (r) => r.improvement.ref,
    render: (r) => <span className="mono">{r.improvement.ref}</span>,
    phone: 'sub',
    width: '7rem',
  },
  {
    id: 'title',
    label: 'Improvement',
    value: (r) => r.improvement.title,
    render: (r) => <strong>{r.improvement.title}</strong>,
    phone: 'title',
  },
  { id: 'benefit', label: 'Benefit', value: (r) => r.improvement.benefit, sort: false, hideBelow: 1200 },
  { id: 'owner', label: 'Owner', value: (r) => r.improvement.ownerName },
  { id: 'led', label: 'Led by', value: (r) => r.improvement.ledBy, hideBelow: 1100 },
  { id: 'target', label: 'Target', value: (r) => r.improvement.targetOn, sort: 'date' },
  {
    id: 'state',
    label: 'Status',
    value: (r) => improvementState(r)[1],
    translate: true,
    render: (r) => <Chip tone={improvementState(r)[0]}>{improvementState(r)[1]}</Chip>,
  },
];

function ImprovementLine({ r, data }: { r: ActBoard['improvements'][number]; data: ActBoard }) {
  const act = useAction();
  const i = r.improvement;
  const [note, setNote] = useState('');
  const canTick = !!i.approved && !i.result && (r.mine || data.role === 'act');
  const tone = i.result ? 'ok' : r.late ? 'crit' : !i.approved ? 'warn' : 'info';
  const label = i.result ? 'Done' : r.late ? 'Past target' : !i.approved ? 'Waiting for approval' : `${r.done} of ${i.steps.length} steps`;
  return (
    <div className="gv-item" data-tone={toneOf(tone)}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="gv-co mono">{i.ref}:</span> {i.title}
          </div>
          <div className="gv-item-meta">
            Benefit: {i.benefit} · owner {i.ownerName} · led by {i.ledBy} · target {dateLabel(i.targetOn)}
            {i.approved ? ` · approved by ${i.approved.by}${i.approved.note ? `: ${i.approved.note}` : ''}` : ''}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={tone}>{label}</Chip>
        </div>
      </div>
      {i.steps.length > 0 && (
        <ol className="gv-ol">
          {i.steps.map((s, n) => (
            <li key={n} data-done={s.doneOn ? 'true' : undefined}>
              <span>
                {s.text}
                <span className="gv-ol-sub">{s.doneOn ? `done ${dateLabel(s.doneOn)} by ${s.by}` : 'to do'}</span>
              </span>
              {!s.doneOn && canTick && (
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() => act.run(() => api.actImprovementStep(i.id, 'step', { index: n }), 'Step done.')}
                >
                  Done
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {i.result && (
        <div className="gv-lines">
          <div>
            <span className="gv-k">Result</span>
            {i.result.note}
          </div>
        </div>
      )}
      {!i.approved && r.canApprove && (
        <div className="gv-box">
          <div className="gv-inline">
            <Named label="Approval comment">
              <input
                className="input"
                aria-label="Approval comment"
                placeholder="Comment (needed to approve; a short one is fine)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
            <button
              className="btn btn-sm btn-primary btn-decide-yes"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.actImprovementStep(i.id, 'approve', { note }), 'Approved.')}
            >
              Approve
            </button>
          </div>
        </div>
      )}
      {data.role === 'act' && !i.result && r.done === i.steps.length && (
        <div className="gv-box">
          <div className="gv-inline">
            <Named label="Result">
              <input
                className="input"
                aria-label="Result"
                placeholder="What changed and the benefit seen"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy}
              onClick={() => act.run(() => api.actImprovementStep(i.id, 'result', { note }), 'Result recorded.')}
            >
              Record result
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NewImprovement({ data, onDone }: { data: ActBoard; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({
    title: '',
    benefit: '',
    ownerUserId: data.owners[0]?.id ?? '',
    targetOn: '',
    steps: '',
    findingIds: [] as string[],
  });
  const open = data.findings.filter((r) => r.finding.status !== 'closed');
  return (
    <div className="gv-box" aria-label="Propose an improvement">
      <div className="gv-form">
        <label className="field gv-span">
          <span className="label">The improvement</span>
          <input
            className="input"
            aria-label="Improvement"
            placeholder="The improvement"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </label>
        <label className="field gv-span">
          <span className="label">Benefit expected</span>
          <input
            className="input"
            aria-label="Benefit"
            placeholder="Benefit expected"
            value={f.benefit}
            onChange={(e) => setF({ ...f, benefit: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Owner</span>
          <Select className="select" aria-label="Owner" value={f.ownerUserId} onChange={(e) => setF({ ...f, ownerUserId: e.target.value })}>
            {data.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.title})
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Target date</span>
          <input className="input" type="date" value={f.targetOn} onChange={(e) => setF({ ...f, targetOn: e.target.value })} />
        </label>
        <label className="field gv-span">
          <span className="label">Steps, one per line</span>
          <textarea
            className="textarea"
            aria-label="Steps"
            placeholder="Steps, one per line"
            rows={3}
            value={f.steps}
            onChange={(e) => setF({ ...f, steps: e.target.value })}
          />
        </label>
        {open.length > 0 && (
          <label className="field gv-span">
            <span className="label">From findings</span>
            <select
              className="select"
              aria-label="From findings"
              multiple
              value={f.findingIds}
              onChange={(e) => setF({ ...f, findingIds: [...e.target.selectedOptions].map((o) => o.value) })}
            >
              {open.map((r) => (
                <option key={r.finding.id} value={r.finding.id}>
                  {r.finding.ref} {r.finding.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(() => api.addActImprovement({ ...f, steps: f.steps.split('\n') }), 'Proposed. The COO or CEO approves it.')
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Propose
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type WorkRow = ActBoard['work'][number];
type ReportRow = ActBoard['reports'][number];
const REPORT_STATUS: Record<ReportRow['status'], ['ok' | 'warn' | 'crit' | 'info', string]> = {
  on_time: ['ok', 'On time'],
  late: ['warn', 'Late'],
  missing: ['crit', 'Missing'],
  unknown: ['info', 'Not on the app yet'],
  not_due: ['info', 'Not due'],
  no_report: ['warn', 'No monthly report set'],
  incomplete: ['warn', 'Incomplete'],
};

/** The Director distributes audits and report reviews to the two teams; each team's Auditor records them done. */
function Work({ data }: { data: ActBoard }) {
  const [mineOnly, setMineOnly] = useState(!!data.myTeam);
  const rows = data.work.filter((w) => !mineOnly || w.mine);
  return (
    <Card
      title="Work given to the teams"
      flush
      actions={
        !!data.myTeam && (
          <button className="btn btn-sm" aria-pressed={mineOnly} onClick={() => setMineOnly(!mineOnly)}>
            {mineOnly ? 'Show both teams' : 'My team only'}
          </button>
        )
      }
    >
      <Help>
        Both teams cover every workflow. The ACT Director decides who does what: workflow audits, monthly report reviews and findings. The
        team&apos;s Auditor records the work done; anything wrong becomes a finding.
      </Help>
      <div className="gv-card-intro">{data.canAssign && <AssignWork data={data} />}</div>
      <ActTable
        label="Work given to the teams"
        stateKey="gov.act.work"
        rows={rows}
        rowKey={(w) => w.audit.id}
        columns={WORK_COLUMNS}
        filters={WORK_FILTERS}
        title={(w) => w.label}
        sub={(w) => `Team ${w.audit.team}`}
        card={(w) => <WorkLine w={w} data={data} />}
        rowTone={(w) => (w.overdue ? 'crit' : undefined)}
        empty={<Empty title="No open work." />}
      />
    </Card>
  );
}

const WORK_COLUMNS: DtColumn<WorkRow>[] = [
  { id: 'label', label: 'Work', value: (w) => w.label, render: (w) => <strong>{w.label}</strong>, phone: 'title' },
  {
    id: 'kind',
    label: 'Kind',
    value: (w) => (w.audit.kind === 'report_review' ? 'Report review' : 'Workflow audit'),
    translate: true,
    phone: 'sub',
  },
  { id: 'team', label: 'Team', value: (w) => (w.audit.team ? `Team ${w.audit.team}` : '') },
  { id: 'due', label: 'Due', value: (w) => w.audit.dueOn, sort: 'date' },
  { id: 'by', label: 'Given by', value: (w) => w.audit.assigned?.by, hideBelow: 1000 },
  {
    id: 'state',
    label: 'Status',
    value: (w) => (w.overdue ? 'Overdue' : 'Open'),
    translate: true,
    render: (w) => <Chip tone={w.overdue ? 'crit' : 'info'}>{w.overdue ? 'Overdue' : 'Open'}</Chip>,
  },
];
const WORK_FILTERS: DtFilter<WorkRow>[] = [
  { id: 'team', label: 'Team', value: (w) => (w.audit.team ? String(w.audit.team) : ''), optionLabel: (v) => `Team ${v}` },
  {
    id: 'kind',
    label: 'Kind',
    value: (w) => (w.audit.kind === 'report_review' ? 'report_review' : 'audit'),
    options: [
      { value: 'audit', label: 'Workflow audit' },
      { value: 'report_review', label: 'Report review' },
    ],
  },
  {
    id: 'state',
    label: 'Status',
    value: (w) => (w.overdue ? 'overdue' : 'open'),
    options: [
      { value: 'overdue', label: 'Overdue' },
      { value: 'open', label: 'Open' },
    ],
  },
];

function WorkLine({ w, data }: { w: WorkRow; data: ActBoard }) {
  const act = useAction();
  const [g, setG] = useState({ doneOn: '', result: 'clean' as 'clean' | 'findings', note: '' });
  const canDo = data.canAssign || (data.canCheck && w.mine);
  return (
    <div className="gv-item" data-tone={w.overdue ? 'crit' : undefined}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">{w.label}</div>
          <div className="gv-item-meta">
            Team {w.audit.team} · due {dateLabel(w.audit.dueOn ?? '')} · given by {w.audit.assigned?.by}
            {w.audit.assigned?.note ? ` · ${w.audit.assigned.note}` : ''}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={w.overdue ? 'crit' : 'info'}>{w.overdue ? 'Overdue' : 'Open'}</Chip>
        </div>
      </div>
      <GuideCard
        kind={canDo ? (w.audit.kind === 'report_review' ? 'report_review' : 'audit') : null}
        ctx={{ ref: w.label, team: w.audit.team ?? null, director: data.structure?.director?.name ?? null }}
      />
      {canDo && (
        <div className="gv-box">
          <div className="gv-form">
            <label className="field">
              <span className="label">Done on</span>
              <input className="input" type="date" value={g.doneOn} onChange={(e) => setG({ ...g, doneOn: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">Result</span>
              <select
                className="select"
                aria-label="Result"
                value={g.result}
                onChange={(e) => setG({ ...g, result: e.target.value as 'clean' | 'findings' })}
              >
                <option value="clean">Clean</option>
                <option value="findings">Findings raised</option>
              </select>
            </label>
            <label className="field gv-span">
              <span className="label">What was checked</span>
              <input
                className="input"
                aria-label="What was checked"
                placeholder="What was checked (sample, figures compared)"
                value={g.note}
                onChange={(e) => setG({ ...g, note: e.target.value })}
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
                    api.recordActAudit({
                      area: w.audit.area,
                      companyId: w.audit.companyId,
                      doneOn: g.doneOn,
                      result: g.result,
                      note: g.note,
                      assignmentId: w.audit.id,
                    }),
                  'Recorded.',
                )
              }
            >
              Record done
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function AssignWork({
  data,
  preset,
  onDone,
}: {
  data: ActBoard;
  preset?: Partial<Parameters<typeof api.assignActWork>[0]>;
  onDone?: () => void;
}) {
  const act = useAction();
  const reports = data.reports.filter((r) => r.defId && r.period);
  const [f, setF] = useState({
    kind: (preset?.kind ?? 'workflow') as 'workflow' | 'report_review',
    team: preset?.team ?? 1,
    area: preset?.area ?? data.rule.areas[0].id,
    companyId: preset?.companyId ?? '',
    reportKey: reports[0]?.key ?? '',
    dueOn: '',
    note: '',
  });
  const report = reports.find((r) => r.key === f.reportKey);
  return (
    <div className="gv-box" aria-label="Give work to a team">
      <div className="gv-box-title">Give work to a team</div>
      <div className="gv-form">
        <label className="field">
          <span className="label">Kind of work</span>
          <select
            className="select"
            aria-label="Kind of work"
            value={f.kind}
            onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}
          >
            <option value="workflow">Workflow audit</option>
            <option value="report_review">Monthly report review</option>
          </select>
        </label>
        {f.kind === 'workflow' ? (
          <>
            <label className="field">
              <span className="label">Workflow</span>
              <Select className="select" aria-label="Workflow" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>
                {data.rule.areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              <span className="label">Company</span>
              <Select
                className="select"
                aria-label="Company"
                value={f.companyId}
                onChange={(e) => setF({ ...f, companyId: e.target.value })}
              >
                <option value="">PWVSB or group-wide</option>
                {data.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
          </>
        ) : (
          <label className="field">
            <span className="label">Report</span>
            <Select className="select" aria-label="Report" value={f.reportKey} onChange={(e) => setF({ ...f, reportKey: e.target.value })}>
              {reports.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.sender}: {r.report} ({r.period})
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="field">
          <span className="label">Team</span>
          <select className="select" aria-label="Team" value={f.team} onChange={(e) => setF({ ...f, team: Number(e.target.value) })}>
            <option value={1}>Team 1</option>
            <option value={2}>Team 2</option>
          </select>
        </label>
        <label className="field">
          <span className="label">Due (blank: {data.rule.assignDays} days)</span>
          <input className="input" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} />
        </label>
        <label className="field gv-span">
          <span className="label">Instruction</span>
          <input
            className="input"
            aria-label="Instruction"
            placeholder="Instruction to the team (optional)"
            value={f.note}
            onChange={(e) => setF({ ...f, note: e.target.value })}
          />
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () =>
                  api.assignActWork(
                    f.kind === 'workflow'
                      ? {
                          kind: 'workflow',
                          team: f.team,
                          area: f.area,
                          companyId: f.companyId || null,
                          dueOn: f.dueOn || null,
                          note: f.note,
                        }
                      : {
                          kind: 'report_review',
                          team: f.team,
                          defId: report?.defId ?? null,
                          period: report?.period ?? null,
                          companyId: report?.companyId ?? null,
                          dueOn: f.dueOn || null,
                          note: f.note,
                        },
                  ),
                `Given to Team ${f.team}.`,
              )
              .then((x) => {
                if (x && onDone) onDone();
              })
          }
        >
          Give to Team {f.team}
        </button>
      </div>
    </div>
  );
}

/** Monthly reports of every department and company, read from the Director Office list; ACT checks each one. */
function Reports({ data }: { data: ActBoard }) {
  const [kind, setKind] = useState<'department' | 'company'>('department');
  const rows = data.reports.filter((r) => r.senderKind === kind);
  return (
    <Card
      title="Monthly reports"
      flush
      actions={
        <div className="seg" role="group" aria-label="Who sends the report">
          <button aria-pressed={kind === 'department'} onClick={() => setKind('department')}>
            Departments
          </button>
          <button aria-pressed={kind === 'company'} onClick={() => setKind('company')}>
            Companies
          </button>
        </div>
      }
    >
      <Help>
        Each department sends its monthly report once, through the Director Office report list; ACT reads it here, nothing is sent twice.
        ACT checks it is on time, complete and true against the records in Prima. A department with no monthly report set is not green. Due
        on the {data.standardForm.dueDay}th of the next month.
      </Help>
      <div className="gv-card-intro">{kind === 'department' && <Forms data={data} />}</div>
      {/* P107: the senders as a table (search, status and review filters); the review buttons stay on each row. */}
      <div className="gv-card-intro">
        <DataTable
          label="Monthly reports"
          stateKey={`gov.act.reports.${kind}`}
          rows={rows}
          rowKey={(r) => r.key}
          columns={REPORT_COLUMNS}
          filters={REPORT_FILTERS}
          rowTone={(r) => toneOf(REPORT_STATUS[r.status][0])}
          rowEnd={(r) =>
            data.canAssign && r.defId && !r.review ? (
              <span className="gv-btns">
                {([1, 2] as const).map((t) => (
                  <QuickAssign key={t} team={t} r={r} />
                ))}
              </span>
            ) : null
          }
          empty={<Empty title="No monthly reports set." />}
        />
      </div>
    </Card>
  );
}

const reviewText = (r: ReportRow) =>
  !r.review
    ? 'not given to a team'
    : r.review.status === 'assigned'
      ? `with Team ${r.review.team}, due ${dateLabel(r.review.dueOn ?? '')}`
      : `${r.review.result === 'clean' ? 'clean' : 'findings raised'} (${r.review.by}): ${r.review.note}`;
const REPORT_COLUMNS: DtColumn<ReportRow>[] = [
  { id: 'sender', label: 'Sender', value: (r) => r.sender, render: (r) => <strong>{r.sender}</strong>, phone: 'title' },
  { id: 'report', label: 'Report', value: (r) => r.report, phone: 'sub' },
  {
    id: 'due',
    label: 'Due',
    value: (r) => r.due,
    sort: 'date',
    render: (r) => (r.period ? `${r.period}, ${dateLabel(r.due ?? '')}` : '–'),
  },
  {
    id: 'sent',
    label: 'Sent',
    value: (r) => r.sent?.at,
    sort: 'date',
    render: (r) => (r.sent ? `${r.sent.by} ${dateTimeLabel(r.sent.at)}` : '–'),
    hideBelow: 1100,
  },
  {
    id: 'form',
    label: 'Form',
    value: (r) => (r.form ? r.form.covered / Math.max(1, r.form.total) : null),
    sort: 'number',
    search: false,
    render: (r) =>
      r.form ? (
        <span title={r.form.missing.length ? `missing: ${r.form.missing.join('; ')}` : undefined}>
          {r.form.covered} of {r.form.total} sections
        </span>
      ) : (
        '–'
      ),
    hideBelow: 1200,
  },
  { id: 'review', label: 'ACT review', value: (r) => reviewText(r), sort: false, hideBelow: 1000 },
  {
    id: 'status',
    label: 'Status',
    value: (r) => REPORT_STATUS[r.status][1],
    translate: true,
    render: (r) => <Chip tone={REPORT_STATUS[r.status][0]}>{REPORT_STATUS[r.status][1]}</Chip>,
  },
];
const REPORT_FILTERS: DtFilter<ReportRow>[] = [
  {
    id: 'status',
    label: 'Status',
    value: (r) => r.status,
    options: Object.entries(REPORT_STATUS).map(([value, [, label]]) => ({ value, label })),
  },
  {
    id: 'review',
    label: 'ACT review',
    value: (r) => (!r.review ? 'none' : r.review.status === 'assigned' ? `team${r.review.team}` : 'done'),
    options: [
      { value: 'none', label: 'Not given to a team' },
      { value: 'team1', label: 'With Team 1' },
      { value: 'team2', label: 'With Team 2' },
      { value: 'done', label: 'Reviewed' },
    ],
  },
];

function QuickAssign({ team, r }: { team: 1 | 2; r: ReportRow }) {
  const act = useAction();
  return (
    <>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() =>
          act.run(
            () =>
              api.assignActWork({
                kind: 'report_review',
                team,
                defId: r.defId,
                period: r.period,
                companyId: r.companyId,
                dueOn: null,
                note: '',
              }),
            `Review given to Team ${team}.`,
          )
        }
      >
        Review: Team {team}
      </button>
      <ErrorNotice error={act.error} />
    </>
  );
}

/** The ACT Director decides what each department's monthly report covers, starting from the proposed standard form. */
function Forms({ data }: { data: ActBoard }) {
  const [open, setOpen] = useState<string | null>(null);
  const depts = [...new Set(data.reports.filter((r) => r.senderKind === 'department').map((r) => r.department!))];
  return (
    <details className="gv-details">
      <summary>
        Monthly report forms ({data.reportForms.length} departments){data.canAssign ? ': the Director decides what each must cover' : ''}
      </summary>
      <ul className="gv-list">
        {depts.map((d) => {
          const f = data.reportForms.find((x) => x.department === d);
          const name = data.reports.find((r) => r.department === d)?.sender ?? d;
          return (
            <li key={d} className="gv-item">
              <div className="gv-item-head">
                <div className="gv-item-main">
                  <div className="gv-item-title">{name}</div>
                  <div className="gv-item-meta">
                    {f
                      ? `${f.sections.length} sections, ${f.checks.length} ACT checks${f.formBy ? ` · set by ${f.formBy.by}` : ' · proposed form'}`
                      : 'No monthly report set'}
                  </div>
                </div>
                {data.canAssign && (
                  <div className="gv-item-state">
                    <button className="btn btn-sm" aria-expanded={open === d} onClick={() => setOpen(open === d ? null : d)}>
                      {f ? 'Change form' : 'Set the form'}
                    </button>
                  </div>
                )}
              </div>
              {open === d && (
                <FormEditor
                  department={d}
                  sections={f?.sections.length ? f.sections : data.standardForm.sections}
                  checks={f?.checks.length ? f.checks : (data.standardForm.checks[d] ?? [])}
                  onDone={() => setOpen(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function FormEditor({
  department,
  sections,
  checks,
  onDone,
}: {
  department: string;
  sections: string[];
  checks: string[];
  onDone: () => void;
}) {
  const act = useAction();
  const [f, setF] = useState({ sections: sections.join('\n'), checks: checks.join('\n'), note: '' });
  const lines = (x: string) =>
    x
      .split('\n')
      .map((y) => y.trim())
      .filter(Boolean);
  return (
    <div className="gv-box">
      <div className="gv-form">
        <label className="field gv-span">
          <span className="label">Sections the report must cover (one per line)</span>
          <textarea className="textarea" rows={6} value={f.sections} onChange={(e) => setF({ ...f, sections: e.target.value })} />
        </label>
        <label className="field gv-span">
          <span className="label">Figures ACT compares with Prima (one per line)</span>
          <textarea className="textarea" rows={3} value={f.checks} onChange={(e) => setF({ ...f, checks: e.target.value })} />
        </label>
        <label className="field gv-span">
          <span className="label">Why</span>
          <input
            className="input"
            aria-label="Why"
            placeholder="Why the form is set or changed"
            value={f.note}
            onChange={(e) => setF({ ...f, note: e.target.value })}
          />
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () => api.setActReportForm({ department, sections: lines(f.sections), checks: lines(f.checks), note: f.note }),
                'Form saved.',
              )
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Save form
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type PlanRow = ActBoard['plan'][number];
const FIELD_STATE = {
  never: ['warn', 'Never checked in the field'],
  overdue: ['crit', 'Field check overdue'],
  due_soon: ['warn', 'Field check due soon'],
  ok: ['ok', 'Field checked'],
} as const;
const unitLabel = (n: number, u: 'hours' | 'days') =>
  `${n} ${u === 'hours' ? (n === 1 ? 'hour' : 'hours') : n === 1 ? 'working day' : 'working days'}`;

/**
 * Workflow timing (Fauzan, 2 Nov 2026): after reviewing a workflow, the ACT Director sets the time each step may take;
 * ACT sees every step, a walk-through of how it should run, and checks in the field every 6 months what really happens.
 */
function Timing({ data }: { data: ActBoard }) {
  return (
    <Card title="Workflow timing" flush>
      <Help>
        After ACT reviews a workflow, the ACT Director sets how often it is audited and the time each step may take, timed from when the
        work reaches the person. The walk-through shows when each step falls due on a working day ({data.rule.workDay.start} to{' '}
        {data.rule.workDay.end}, Monday to Friday). Every {data.rule.fieldCheckMonths} months ACT checks in the field what actually happens.
        A workflow with no timing or no field check is not green.
      </Help>
      <ul className="gv-list">
        {data.plan.map((p) => (
          <li key={p.area.id}>
            <TimingLine p={p} data={data} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TimingLine({ p, data }: { p: PlanRow; data: ActBoard }) {
  const [open, setOpen] = useState<'edit' | 'field' | null>(null);
  const t = p.timing;
  const f = p.field;
  const last = f.last;
  return (
    <div className="gv-item" data-tone={toneOf(FIELD_STATE[f.state][0]) ?? (t ? undefined : 'warn')}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">{p.area.name}</div>
          <div className="gv-item-meta">
            {t
              ? `Audit every ${t.auditMonths} months (default ${t.defaultMonths}) · ${t.segments.length} steps timed · set by ${t.setBy} ${dateLabel(t.setOn ?? '')}: ${t.reason}`
              : 'No timing set yet: steps are not timed.'}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={t ? 'ok' : 'warn'}>{t ? 'Timed' : 'Not timed'}</Chip>
          <Chip tone={FIELD_STATE[f.state][0]}>{FIELD_STATE[f.state][1]}</Chip>
        </div>
      </div>
      {p.walkthrough.length > 0 && (
        <ol className="gv-ol">
          {p.walkthrough.map((w, i) => (
            <li key={i}>
              <span>
                {w.step}: {unitLabel(w.target, w.unit)}
                <span className="gv-ol-sub">
                  if work arrives {w.startsAt.replace('T', ' ')}, due {w.dueAt.replace('T', ' ')}
                  {t?.segments[i]?.key ? ` · key ${t.segments[i].key}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {last && (
        <div className="gv-lines">
          <div>
            <span className="gv-k">Field check</span>
            {dateLabel(last.doneOn)} at {last.where} by {last.by} ({last.result === 'clean' ? 'clean' : 'findings raised'}):{' '}
            {last.observed
              .map(
                (o) =>
                  `${o.step} ${unitLabel(o.actual, o.unit)}${o.target != null ? (o.actual > o.target ? ` (slower than ${o.target})` : ' (within time)') : ' (no timing)'}`,
              )
              .join('; ')}
            {f.dueOn ? ` · next by ${dateLabel(f.dueOn)}` : ''}
          </div>
        </div>
      )}
      {(data.canAssign || data.canRaise) && (
        <div className="gv-btns">
          {data.canAssign && (
            <button className="btn btn-sm" aria-pressed={open === 'edit'} onClick={() => setOpen(open === 'edit' ? null : 'edit')}>
              {t ? 'Change timing' : 'Set timing'}
            </button>
          )}
          {data.canRaise && (
            <button className="btn btn-sm" aria-pressed={open === 'field'} onClick={() => setOpen(open === 'field' ? null : 'field')}>
              Record field check
            </button>
          )}
        </div>
      )}
      {open && (
        <GuideCard
          kind={open === 'edit' ? 'timing' : 'field_check'}
          ctx={{ ref: p.area.name, director: data.structure?.director?.name ?? null }}
        />
      )}
      {open === 'edit' && <TimingEditor p={p} data={data} onDone={() => setOpen(null)} />}
      {open === 'field' && <FieldCheckForm p={p} onDone={() => setOpen(null)} />}
    </div>
  );
}

type Seg = { step: string; target: string; unit: 'hours' | 'days'; key: string };

function TimingEditor({ p, data, onDone }: { p: PlanRow; data: ActBoard; onDone: () => void }) {
  const act = useAction();
  const reviews = data.reviews.filter((r) => r.area === p.area.id).sort((a, b) => b.doneOn.localeCompare(a.doneOn));
  const [months, setMonths] = useState(String(p.timing?.auditMonths ?? p.area.months));
  const [reviewId, setReviewId] = useState(reviews[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const [segs, setSegs] = useState<Seg[]>(
    p.timing?.segments.map((x) => ({ step: x.step, target: String(x.target), unit: x.unit, key: x.key ?? '' })) ?? [
      { step: '', target: '', unit: 'hours', key: '' },
    ],
  );
  const put = (i: number, patch: Partial<Seg>) => setSegs(segs.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  if (!reviews.length)
    return (
      <p className="notice" data-tone="info">
        Review this workflow first: record a finished ACT audit of it, then set its timing.
      </p>
    );
  return (
    <div className="gv-box">
      <div className="gv-form">
        <label className="field">
          <span className="label">Based on the review</span>
          <Select className="select" value={reviewId} onChange={(e) => setReviewId(e.target.value)}>
            {reviews.map((r) => (
              <option key={r.id} value={r.id}>
                {dateLabel(r.doneOn)} by {r.by} ({r.result})
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Audit every (months)</span>
          <input className="input" type="number" min={1} max={36} value={months} onChange={(e) => setMonths(e.target.value)} />
        </label>
      </div>
      <div className="gv-box-title">Steps and the time each may take</div>
      {segs.map((x, i) => (
        <div key={i} className="gv-form">
          <Named label={`Step ${i + 1}`}>
            <input
              className="input"
              aria-label={`Step ${i + 1}`}
              placeholder={`Step ${i + 1}`}
              value={x.step}
              onChange={(e) => put(i, { step: e.target.value })}
            />
          </Named>
          <Named label="Time">
            <input
              className="input"
              aria-label="Time"
              type="number"
              min={0.1}
              step={0.5}
              placeholder="Time"
              value={x.target}
              onChange={(e) => put(i, { target: e.target.value })}
            />
          </Named>
          <Named label="Unit">
            <select className="select" aria-label="Unit" value={x.unit} onChange={(e) => put(i, { unit: e.target.value as Seg['unit'] })}>
              <option value="hours">hours</option>
              <option value="days">working days</option>
            </select>
          </Named>
          <Named label="Work key (optional)">
            <input className="input" aria-label="Work key (optional)" value={x.key} onChange={(e) => put(i, { key: e.target.value })} />
          </Named>
          <button className="btn btn-sm btn-ghost" onClick={() => setSegs(segs.filter((_, n) => n !== i))}>
            Remove
          </button>
        </div>
      ))}
      <div className="gv-btns">
        <button className="btn btn-sm" onClick={() => setSegs([...segs, { step: '', target: '', unit: 'hours', key: '' }])}>
          Add a step
        </button>
      </div>
      <label className="field">
        <span className="label">Why this timing</span>
        <input
          className="input"
          aria-label="Why"
          placeholder="Why this timing (what the review showed)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () =>
                  api.setActTiming({
                    area: p.area.id,
                    auditMonths: Number(months),
                    reviewId,
                    reason,
                    segments: segs
                      .filter((x) => x.step.trim())
                      .map((x) => ({ step: x.step, target: Number(x.target), unit: x.unit, key: x.key.trim() || null })),
                  }),
                'Timing saved.',
              )
              .then((r) => {
                if (r) onDone();
              })
          }
        >
          Save timing
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function FieldCheckForm({ p, onDone }: { p: PlanRow; onDone: () => void }) {
  const act = useAction();
  const steps = p.timing?.segments ?? [];
  const [g, setG] = useState({ doneOn: '', where: '', note: '', result: 'clean' as 'clean' | 'findings' });
  const [obs, setObs] = useState(
    (steps.length ? steps : [{ step: '', unit: 'hours' as const }]).map((x) => ({
      step: x.step,
      actual: '',
      unit: x.unit as 'hours' | 'days',
      note: '',
    })),
  );
  const put = (i: number, patch: Partial<(typeof obs)[number]>) => setObs(obs.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  return (
    <div className="gv-box">
      <div className="gv-form">
        <label className="field">
          <span className="label">Visited on</span>
          <input className="input" type="date" value={g.doneOn} onChange={(e) => setG({ ...g, doneOn: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Where</span>
          <input
            className="input"
            aria-label="Where"
            placeholder="Where (site, branch or office)"
            value={g.where}
            onChange={(e) => setG({ ...g, where: e.target.value })}
          />
        </label>
      </div>
      <div className="gv-box-title">What each step really took</div>
      {obs.map((o, i) => (
        <div key={i} className="gv-form">
          <Named label={`Step ${i + 1}`}>
            <input
              className="input"
              aria-label={`Step ${i + 1}`}
              placeholder="Step"
              value={o.step}
              onChange={(e) => put(i, { step: e.target.value })}
            />
          </Named>
          <Named label="Time seen">
            <input
              className="input"
              aria-label="Time seen"
              type="number"
              min={0}
              step={0.5}
              placeholder="Seen"
              value={o.actual}
              onChange={(e) => put(i, { actual: e.target.value })}
            />
          </Named>
          <Named label="Unit">
            <select
              className="select"
              aria-label="Unit"
              value={o.unit}
              onChange={(e) => put(i, { unit: e.target.value as 'hours' | 'days' })}
            >
              <option value="hours">hours</option>
              <option value="days">working days</option>
            </select>
          </Named>
          <Named label="What you saw">
            <input className="input" aria-label="What you saw" value={o.note} onChange={(e) => put(i, { note: e.target.value })} />
          </Named>
        </div>
      ))}
      <div className="gv-btns">
        <button className="btn btn-sm" onClick={() => setObs([...obs, { step: '', actual: '', unit: 'hours', note: '' }])}>
          Add a step
        </button>
      </div>
      <div className="gv-form">
        <label className="field">
          <span className="label">Result</span>
          <select
            className="select"
            aria-label="Result"
            value={g.result}
            onChange={(e) => setG({ ...g, result: e.target.value as 'clean' | 'findings' })}
          >
            <option value="clean">Works as timed</option>
            <option value="findings">Findings raised</option>
          </select>
        </label>
        <label className="field">
          <span className="label">Summary</span>
          <input
            className="input"
            aria-label="Summary"
            placeholder="What actually happens, in short"
            value={g.note}
            onChange={(e) => setG({ ...g, note: e.target.value })}
          />
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="gv-form-foot">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () =>
                  api.recordActFieldCheck({
                    area: p.area.id,
                    doneOn: g.doneOn,
                    where: g.where,
                    note: g.note,
                    result: g.result,
                    observed: obs
                      .filter((o) => o.step.trim() && o.actual !== '')
                      .map((o) => ({ step: o.step, actual: Number(o.actual), unit: o.unit, note: o.note })),
                  }),
                'Field check recorded.',
              )
              .then((r) => {
                if (r) onDone();
              })
          }
        >
          Save field check
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------- Record patterns (fraud-risk checks) and investigations (masterplan item 241, Fauzan 3 Nov 2026) ----------

type Inv = ActBoard['investigations'][number];
const OUTCOME = { substantiated: 'Substantiated', not_substantiated: 'Not substantiated', referred: 'Referred' } as const;

function readFile(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(f);
  });
}

function Fraud({ data }: { data: ActBoard }) {
  const act = useAction();
  const canOpen = data.job === 'director' || data.job === 'auditor';
  const [team, setTeam] = useState<1 | 2>(1);
  return (
    <div className="gv-stack">
      <Card
        title="Record patterns to check"
        flush
        actions={
          canOpen &&
          data.job === 'director' && (
            <label className="gv-check">
              <span className="small">New investigations go to</span>
              <select
                className="select"
                aria-label="Team for new investigations"
                value={team}
                onChange={(e) => setTeam(Number(e.target.value) as 1 | 2)}
              >
                <option value={1}>Team 1</option>
                <option value={2}>Team 2</option>
              </select>
            </label>
          )
        }
      >
        <p className="gv-card-intro">
          Fixed checks on records Prima already keeps; dated checks look back {data.fraudRule.value.lookBackDays} days. A match is for ACT
          to check, not proof. Only ACT sees this tab.
        </p>
        {!data.anomalies.length && <Empty title="No checks set." />}
        <ul className="gv-list">
          {data.anomalies.map((r) => (
            <li key={r.key} className="gv-item" data-tone={r.items.length ? 'warn' : undefined}>
              <div className="gv-item-head">
                <div className="gv-item-main">
                  <div className="gv-item-title">{r.title}</div>
                  <div className="gv-item-meta">{r.why}</div>
                </div>
                <div className="gv-item-state">
                  <Chip tone={r.items.length ? 'warn' : 'ok'}>{r.items.length ? `${r.items.length} found` : 'None found'}</Chip>
                </div>
              </div>
              {r.items.length > 0 && (
                <div>
                  {r.items.map((i) => (
                    <div key={i.key} className="gv-match">
                      <span>
                        {dateLabel(i.at)}: {i.text} <span className="muted">({i.ref})</span>
                      </span>
                      {i.investigation ? (
                        <Chip tone="info">
                          {i.investigation.ref} {i.investigation.state}
                        </Chip>
                      ) : (
                        canOpen && (
                          <button
                            className="btn btn-sm"
                            disabled={act.busy}
                            onClick={() =>
                              act.run(
                                () =>
                                  api.openActInvestigation({
                                    title: r.title,
                                    note: i.text,
                                    anomalyKey: i.key,
                                    team: data.job === 'director' ? team : undefined,
                                  }),
                                'Investigation opened.',
                              )
                            }
                          >
                            Open investigation
                          </button>
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        {act.error && (
          <div className="gv-card-intro">
            <ErrorNotice error={act.error} />
          </div>
        )}
      </Card>
      <Card title="Investigations" flush>
        <Help>
          Seen only by the ACT Director and the team it is given to. Evidence is kept with its SHA-256 and checked again each time it is
          opened; every open, add, view and close is in the custody log. Only the Director closes, with a reason; a referral goes to HR or
          Legal, who decide any action.
        </Help>
        <div className="gv-card-intro">{canOpen && <NewInvestigation team={data.job === 'director' ? team : undefined} />}</div>
        <ActTable
          label="Investigations"
          stateKey="gov.act.investigations"
          rows={data.investigations}
          rowKey={(v) => v.id}
          columns={INVESTIGATION_COLUMNS}
          filters={INVESTIGATION_FILTERS}
          title={(v) => `${v.ref}: ${v.title}`}
          sub={(v) => (v.team ? `Team ${v.team}` : 'Not yet given to a team')}
          card={(v) => <InvestigationLine v={v} data={data} />}
          rowTone={(v) => (v.state === 'open' ? 'warn' : undefined)}
          empty={<Empty title="No investigations." />}
        />
      </Card>
    </div>
  );
}

const invState = (v: Inv) => (v.state === 'open' ? 'Open' : `Closed: ${OUTCOME[v.conclusion!.outcome]}`);
const INVESTIGATION_COLUMNS: DtColumn<Inv>[] = [
  { id: 'ref', label: 'Reference', value: (v) => v.ref, render: (v) => <span className="mono">{v.ref}</span>, phone: 'sub', width: '7rem' },
  { id: 'title', label: 'Investigation', value: (v) => v.title, render: (v) => <strong>{v.title}</strong>, phone: 'title' },
  { id: 'team', label: 'Team', value: (v) => (v.team ? `Team ${v.team}` : 'Not yet given to a team') },
  { id: 'basis', label: 'What started it', value: (v) => v.basis.note, sort: false, hideBelow: 1000 },
  {
    id: 'state',
    label: 'Status',
    value: (v) => invState(v),
    translate: true,
    render: (v) => <Chip tone={v.state === 'open' ? 'warn' : 'ok'}>{invState(v)}</Chip>,
  },
];
const INVESTIGATION_FILTERS: DtFilter<Inv>[] = [
  {
    id: 'state',
    label: 'Status',
    value: (v) => (v.state === 'open' ? 'open' : 'closed'),
    options: [
      { value: 'open', label: 'Open' },
      { value: 'closed', label: 'Closed' },
    ],
  },
  {
    id: 'team',
    label: 'Team',
    value: (v) => (v.team ? String(v.team) : 'none'),
    optionLabel: (x) => (x === 'none' ? 'Not yet given to a team' : `Team ${x}`),
  },
  {
    id: 'outcome',
    label: 'Outcome',
    value: (v) => v.conclusion?.outcome ?? null,
    options: Object.entries(OUTCOME).map(([value, label]) => ({ value, label })),
  },
];

function NewInvestigation({ team }: { team?: 1 | 2 }) {
  const act = useAction();
  const [g, setG] = useState({ title: '', note: '' });
  return (
    <div className="gv-box" aria-label="Open an investigation">
      <div className="gv-form">
        <label className="field">
          <span className="label">Title</span>
          <input
            className="input"
            aria-label="Investigation title"
            placeholder="Title (no names needed)"
            value={g.title}
            onChange={(e) => setG({ ...g, title: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">What started it</span>
          <input
            className="input"
            aria-label="What started it"
            placeholder="What started it"
            value={g.note}
            onChange={(e) => setG({ ...g, note: e.target.value })}
          />
        </label>
        <button
          className="btn btn-sm"
          disabled={act.busy}
          onClick={() => act.run(() => api.openActInvestigation({ title: g.title, note: g.note, team }), 'Investigation opened.')}
        >
          Open investigation
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function InvestigationLine({ v, data }: { v: Inv; data: ActBoard }) {
  const act = useAction();
  const [g, setG] = useState({
    note: '',
    source: '',
    outcome: 'not_substantiated' as 'substantiated' | 'not_substantiated' | 'referred',
    conclusion: '',
    referredTo: '',
  });
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [shown, setShown] = useState<{ name: string; intact: boolean } | null>(null);
  const open = v.state === 'open';
  return (
    <div className="gv-item" data-tone={open ? 'warn' : undefined}>
      <div className="gv-item-head">
        <div className="gv-item-main">
          <div className="gv-item-title">
            <span className="gv-co mono">{v.ref}:</span> {v.title}
          </div>
          <div className="gv-item-meta">
            {v.team ? `Team ${v.team}` : 'Not yet given to a team'} · {v.basis.note}
          </div>
        </div>
        <div className="gv-item-state">
          <Chip tone={open ? 'warn' : 'ok'}>{open ? 'Open' : `Closed: ${OUTCOME[v.conclusion!.outcome]}`}</Chip>
        </div>
      </div>
      <GuideCard
        kind={open ? 'investigation' : null}
        ctx={{ ref: v.ref, team: v.team, director: data.structure?.director?.name ?? null, evidence: v.basis.note }}
      />
      {v.conclusion && (
        <div className="gv-lines">
          <div>
            <span className="gv-k">Conclusion</span>
            by {v.conclusion.by} {dateTimeLabel(v.conclusion.at)}: {v.conclusion.summary}
            {v.conclusion.referredTo ? ` · referred to ${v.conclusion.referredTo}` : ''}
          </div>
        </div>
      )}
      {v.evidence.length > 0 && (
        <div className="gv-stack-sm">
          {v.evidence.map((e) => (
            <div key={e.id} className="gv-ev-file">
              <span>
                {e.name} · {Math.round(e.bytes / 1024)} KB · SHA-256 <span className="mono">{e.sha256.slice(0, 16)}…</span> · from{' '}
                {e.source} · added by {e.addedBy}
              </span>
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  act.run(async () => {
                    const r = await api.actEvidence(v.id, e.id);
                    setShown({ name: r.evidence.name, intact: r.intact });
                    const a = document.createElement('a');
                    a.href = r.evidence.data;
                    a.download = r.evidence.name;
                    a.click();
                  }, 'Opened; the viewing is logged.')
                }
              >
                Open file
              </button>
            </div>
          ))}
        </div>
      )}
      {shown && (
        <div className="gv-chips">
          <Chip tone={shown.intact ? 'ok' : 'crit'}>
            {shown.intact ? `${shown.name}: hash matches` : `${shown.name}: HASH DOES NOT MATCH`}
          </Chip>
        </div>
      )}
      {v.notes.length > 0 && (
        <ul className="gv-notes">
          {v.notes.map((n, i) => (
            <li key={i}>
              <span className="gv-notes-when">
                {dateTimeLabel(n.at)} {n.by}
              </span>
              <span>{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="gv-details">
        <summary>Custody log ({v.custody.length})</summary>
        <div className="gv-details-body">
          <ul>
            {v.custody.map((c, i) => (
              <li key={i}>
                {dateTimeLabel(c.at)} · {c.by} · {c.action.replace('_', ' ')} · {c.detail}
              </li>
            ))}
          </ul>
        </div>
      </details>
      {open && (
        <div className="gv-box">
          <div className="gv-box-title">Add evidence</div>
          <div className="gv-form">
            <input
              className="input"
              type="file"
              aria-label="Evidence file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setFile({ name: f.name, data: await readFile(f) });
              }}
            />
            <Named label="Where it came from">
              <input
                className="input"
                aria-label="Where it came from"
                value={g.source}
                onChange={(e) => setG({ ...g, source: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-sm"
              disabled={act.busy || !file}
              onClick={() =>
                act.run(() => api.addActEvidence(v.id, { name: file!.name, data: file!.data, source: g.source }), 'Evidence added.')
              }
            >
              Add evidence
            </button>
          </div>
          <div className="gv-box-title">Working note</div>
          <div className="gv-inline">
            <input
              className="input"
              aria-label="Note"
              placeholder="Working note"
              value={g.note}
              onChange={(e) => setG({ ...g, note: e.target.value })}
            />
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() => act.run(() => api.actInvestigationStep(v.id, { action: 'note', text: g.note }), 'Note added.')}
            >
              Add note
            </button>
          </div>
          {data.canAssign && (
            <>
              <div className="gv-box-title">Give to a team or close</div>
              <div className="gv-btns">
                {([1, 2] as const)
                  .filter((t) => t !== v.team)
                  .map((t) => (
                    <button
                      key={t}
                      className="btn btn-sm"
                      disabled={act.busy}
                      onClick={() => act.run(() => api.actInvestigationStep(v.id, { action: 'assign', team: t }), `Given to Team ${t}.`)}
                    >
                      Give to Team {t}
                    </button>
                  ))}
              </div>
              <div className="gv-form">
                <label className="field">
                  <span className="label">Outcome</span>
                  <Select
                    className="select"
                    aria-label="Outcome"
                    value={g.outcome}
                    onChange={(e) => setG({ ...g, outcome: e.target.value as typeof g.outcome })}
                  >
                    {Object.entries(OUTCOME).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </label>
                {g.outcome === 'referred' && (
                  <label className="field">
                    <span className="label">Referred to</span>
                    <input
                      className="input"
                      aria-label="Referred to"
                      placeholder="Referred to (e.g. HR or Legal)"
                      value={g.referredTo}
                      onChange={(e) => setG({ ...g, referredTo: e.target.value })}
                    />
                  </label>
                )}
                <label className="field gv-span">
                  <span className="label">Conclusion and reason</span>
                  <input
                    className="input"
                    aria-label="Conclusion"
                    placeholder="Conclusion and reason"
                    value={g.conclusion}
                    onChange={(e) => setG({ ...g, conclusion: e.target.value })}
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
                        api.actInvestigationStep(v.id, {
                          action: 'close',
                          outcome: g.outcome,
                          text: g.conclusion,
                          referredTo: g.referredTo || null,
                        }),
                      'Investigation closed.',
                    )
                  }
                >
                  Close investigation
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}
