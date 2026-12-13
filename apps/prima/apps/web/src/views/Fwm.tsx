import { Select } from '../SearchSelect';
import { Help } from '../help';
import { GuardNeedsButton } from './GuardNeeds';
import { Named } from '../named';
import { useState, useMemo } from 'react';
import {
  BellRingingIcon,
  ClipboardTextIcon,
  ClockCountdownIcon,
  GitDiffIcon,
  HandshakeIcon,
  HourglassIcon,
  PaperPlaneTiltIcon,
  QuestionIcon,
  SirenIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import { GroupHistoryPanel, HistoryLookupPanel } from './StaffHistory';
import { FWM_TASK_LABEL, FW_LEVEL_LABEL, type FwmTaskKind, type FwPaper, type ProofInput, FW_PAPERS } from '@prima/core';
import { api, type FwmBoard } from '../api';
import { useApp, useRouteTab } from '../App';
import { Avatar, Card, Empty, PageHead, Search, Stat, Stats, Steps, Toolbar, type StepState } from '../kit';
import { SopHelp } from '../sop/SopHelp';
import { Chip, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { CooNoticesPanel } from './CooNotices';
import { DocList, ProofPicker } from './Proof';
import { KeyIn } from '../KeyIn';
import { FwmWelfarePanel } from './FwmWelfare';
import { FwmRecruitmentPanel } from './FwmRecruitment';
import { FwAddMenu, NoAddNote } from './FwmAdd';
import { GuardPhoneCard } from './GuardPhoneOffice';
import '../styles/hrx.css';
import {
  FwBulkLoadPanel,
  FwCaseloadPanel,
  FwExitsPanel,
  FwHostelCertsPanel,
  FwMedicalPanel,
  FwQuotaPanel,
  FwTodoPanel,
  LevyForm,
} from './FwmGaps';
import { takeScreenTab } from '../screenTarget';

/**
 * Foreign Worker Management (Fauzan, 26 Oct 2026). FWM renews every foreign worker's papers and sends the OMs dated
 * tasks; reminders run at 120, 90, 60, 30 and 15 days (15 is urgent) and escalate FWM, Chief of Staff, COO, CEO, with
 * the CEO told 7 days before expiry. A renewal submitted with its receipt pauses the ladder.
 *
 * Real use in both Prima and the JA Group app (Fauzan, 5 Nov 2026): FWM records each paper from its copy, everyone
 * alerted at 30 days or less acknowledges within 1 working day, and the JA app's dates sit beside Prima's. Where they
 * differ the ladder counts to the earlier date until FWM settles it.
 */

type Item = FwmBoard['items'][number];
type TaskRow = FwmBoard['tasks'][number];
type Worker = FwmBoard['workers'][number];
type Alignment = NonNullable<FwmBoard['alignment']>;

const KINDS: FwmTaskKind[] = ['FOMEMA', 'JIM', 'TNG', 'BIOMETRIC', 'OTHER'];
const PAPERS: FwPaper[] = FW_PAPERS;
const PAGE = 100;

const SOURCE: Record<'prima' | 'ja' | 'typed' | 'list' | 'sample', { label: string; tone: Tone; title: string }> = {
  prima: { label: 'From the paper', tone: 'ok', title: 'Recorded in Prima from a copy of the paper' },
  typed: {
    label: 'Typed in',
    tone: 'warn',
    title: 'Typed by FWM from an old list or by hand; copy not seen in Prima. Record the paper to attach its copy.',
  },
  list: {
    label: 'From the list, copy not seen',
    tone: 'warn',
    title: "Loaded from FWM's own Excel or CSV list; record the copy (New paper received, same dates) to confirm it",
  },
  ja: { label: 'From JA', tone: 'info', title: 'Date taken from the JA Group app; copy not seen in Prima' },
  sample: { label: 'Sample data', tone: 'unknown', title: 'Sample data from the demo set; record the real paper' },
};

const JA_STATUS: Record<string, string> = {
  active: 'Active',
  home_leave: 'Home leave',
  exit_pending: 'Exit pending',
  exited: 'Exited',
  absconded: 'Absconded',
  other: 'Other',
};

function today(): string {
  return new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
}

function stageTone(i: Item): Tone {
  if (!i.stage) return 'unknown';
  if (i.stage.paused) return 'info';
  if (i.stage.step === 0 || i.stage.urgent) return 'crit';
  if ((i.stage.step ?? 999) <= 60) return 'warn';
  return 'neutral';
}

/** The stripe on a row: only warning tones colour it. */
const stripe = (t: Tone) => (t === 'crit' || t === 'warn' || t === 'unknown' ? t : undefined);

export function FwmView() {
  const { data, error } = useLoad(() => api.fwmBoard(), []);
  // P121: a link may open a tab (#fwm/recruit); 'auto' (or a tab this person does not have) opens their usual first tab.
  // Upstream (1 Dec 2026): a Home to-do line may also name the tab to open on (takeScreenTab, read once).
  type FwTab =
    | 'auto'
    | 'papers'
    | 'workers'
    | 'align'
    | 'year10'
    | 'tasks'
    | 'welfare'
    | 'recruit'
    | 'load'
    | 'exits'
    | 'quotas'
    | 'certs'
    | 'team'
    | 'medical';
  const [asked] = useState(() => takeScreenTab<FwTab>('fwm'));
  const [tab, setTab] = useRouteTab<FwTab>(asked ?? 'auto', [
    'papers',
    'workers',
    'align',
    'year10',
    'tasks',
    'welfare',
    'recruit',
    'load',
    'exits',
    'quotas',
    'certs',
    'team',
    'medical',
  ]);
  const { me } = useApp();
  const [mine, setMine] = useState(true);
  const [q, setQ] = useState('');
  const [company, setCompany] = useState('');
  const [paper, setPaper] = useState<FwPaper | ''>('');
  const [only, setOnly] = useState<'' | 'ack' | 'differ' | 'ja' | 'mine' | 'list'>('');
  const [shown, setShown] = useState(PAGE);
  const companies = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of data?.items ?? []) m.set(i.person.companyId, i.person.companyName);
    for (const w of data?.workers ?? []) m.set(w.companyId, w.companyName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="foreign workers" />
      </div>
    );
  const board = data.role !== 'om' && data.role !== 'despatch';
  const align0 = data.alignment;
  const has = {
    auto: false,
    papers: board,
    workers: data.canWork,
    align: board && !!align0,
    year10: board,
    tasks: true,
    welfare: board,
    recruit: board,
    // FWM check gaps (Fauzan, 23 Nov 2026).
    load: data.canWork,
    exits: data.role !== 'despatch',
    quotas: board,
    certs: board,
    team: data.canWork || data.role === 'escalation',
    medical: data.role !== 'despatch',
  };
  const view = has[tab] ? tab : board ? 'papers' : 'tasks';
  const forMeFirst = data.role === 'escalation' && mine;
  const text = q.trim().toLowerCase();
  const items = data.items.filter(
    (i) =>
      (!forMeFirst || i.forMe) &&
      (!company || i.person.companyId === company) &&
      (!paper || i.paper === paper) &&
      (!text || i.person.name.toLowerCase().includes(text) || i.person.staffNo.toLowerCase().includes(text)) &&
      (only !== 'ack' || i.acksOwed.length > 0) &&
      (only !== 'differ' || i.datesDiffer) &&
      (only !== 'ja' || i.jaOnly) &&
      (only !== 'mine' || i.owner?.execId === me.user.id) &&
      (only !== 'list' || i.source === 'list'),
  );
  const openTasks = data.tasks.filter((t) => t.task.status !== 'accepted').length;
  const tasksFound = text
    ? data.tasks.filter((t) =>
        `${t.person?.name ?? ''} ${t.person?.staffNo ?? ''} ${t.person?.companyName ?? ''} ${t.label} ${t.omName}`
          .toLowerCase()
          .includes(text),
      )
    : data.tasks;
  const yearFound = text
    ? data.year10.filter((y) => `${y.person.name} ${y.person.staffNo} ${y.person.companyName}`.toLowerCase().includes(text))
    : data.year10;
  const align = data.alignment;
  const alignCount = align ? align.datesDiffer.length + align.jaOnly.length + align.notInJa.length + align.statusDiffers.length : 0;
  const search = (v: string) => (setQ(v), setShown(PAGE));
  return (
    <div className="page">
      <PageHead
        title="Foreign workers"
        actions={
          <>
            <SopHelp id="fw" />
            {data.role !== 'om' && <GuardNeedsButton />}
            {data.canWork ? (
              <FwAddMenu branches={data.branches} onPapers={() => setTab('workers')} />
            ) : (
              <NoAddNote>Foreign workers are added by the FWM team. Ask them, or ask the owner to give you FWM access.</NoAddNote>
            )}
          </>
        }
        sub={
          data.role === 'om'
            ? 'Tasks from Foreign Worker Management: get the guard there, then send the proof.'
            : 'Foreign Worker Management renews permits, passports, FOMEMA and insurance, and sends the OMs dated tasks. The same board runs in the JA Group app; both dates are shown.'
        }
      />
      <CooNoticesPanel notices={data.cooNotices} />
      {data.canWork && <FwTodoPanel />}
      {data.longMc.length > 0 && (
        <Card
          title="Papers to plan while on SOCSO medical leave"
          sub="These workers are on a long SOCSO medical leave, and a paper runs out during it or within 60 days after. Plan the renewal with HR; the worker cannot be sent on an errand while on MC."
        >
          <ul className="list">
            {data.longMc.map((r) => (
              <li
                className="list-item"
                key={r.person.id ?? r.person.staffNo}
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}
              >
                <span>
                  <strong>{r.person.name}</strong> ({r.person.staffNo}) · {r.person.companyName} · on MC until {r.mcUntil} ({r.mcDays} days)
                </span>
                <span className="muted small">
                  {r.papers.map((p) => `${p.label} expires ${p.expiresOn}${p.beforeMcEnds ? ' (before the MC ends)' : ''}`).join('; ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {board ? (
        <Stats>
          {data.level && data.level !== 'FWM' && (
            <Stat
              label={`Reached ${FW_LEVEL_LABEL[data.level]}`}
              value={data.counts.forMe}
              tone={data.counts.forMe ? 'crit' : 'ok'}
              icon={<BellRingingIcon size={16} />}
              note="Papers escalated to you"
            />
          )}
          {data.level && (
            <Stat
              label="For you to acknowledge"
              value={data.counts.ackMine}
              tone={data.counts.ackMine ? 'warn' : 'ok'}
              note="Within 1 working day"
              icon={<HandshakeIcon size={16} />}
              onClick={() => (setTab('papers'), setOnly('ack'))}
            />
          )}
          <Stat
            label="Expired or urgent"
            value={data.counts.urgent}
            tone={data.counts.urgent ? 'crit' : 'ok'}
            note="15 days or less"
            icon={<SirenIcon size={16} />}
          />
          <Stat
            label="CEO alerted"
            value={data.counts.ceo}
            tone={data.counts.ceo ? 'crit' : 'ok'}
            note="7 days or less"
            icon={<WarningIcon size={16} />}
          />
          <Stat
            label="Acknowledgement late"
            value={data.counts.ackLate}
            tone={data.counts.ackLate ? 'crit' : 'ok'}
            note="Past 1 working day"
            icon={<ClockCountdownIcon size={16} />}
          />
          <Stat
            label="Renewal submitted"
            value={data.counts.submitted}
            note="Ladder paused"
            tone="info"
            icon={<PaperPlaneTiltIcon size={16} />}
          />
          <Stat
            label="No expiry on record"
            value={data.counts.missing}
            tone={data.counts.missing ? 'unknown' : 'ok'}
            note="Unknown, not green"
            icon={<QuestionIcon size={16} />}
          />
          <Stat
            label="Prima and JA differ"
            value={data.counts.datesDiffer}
            tone={data.counts.datesDiffer ? 'warn' : 'ok'}
            note="Counts to the earlier date"
            icon={<GitDiffIcon size={16} />}
            onClick={align ? () => setTab('align') : undefined}
          />
        </Stats>
      ) : (
        <Stats>
          <Stat
            label="Open tasks"
            value={openTasks}
            tone={openTasks ? 'warn' : 'ok'}
            note="Not yet accepted by FWM"
            icon={<ClipboardTextIcon size={16} />}
          />
          <Stat
            label="Overdue"
            value={data.tasks.filter((t) => t.overdue).length}
            tone={data.tasks.some((t) => t.overdue) ? 'crit' : 'ok'}
            note="Past the due date"
            icon={<ClockCountdownIcon size={16} />}
          />
          <Stat
            label="Sent back"
            value={data.tasks.filter((t) => t.task.status === 'returned').length}
            tone={data.tasks.some((t) => t.task.status === 'returned') ? 'crit' : 'ok'}
            note="FWM asked for more"
            icon={<HourglassIcon size={16} />}
          />
        </Stats>
      )}
      {board && data.counts.ackMine > 1 && (
        <AckAll ids={data.items.filter((i) => i.canAck && i.credentialId).map((i) => i.credentialId!)} />
      )}
      <div className="tabbar hx-tabs" role="tablist" aria-label="Foreign worker sections">
        {board && (
          <button role="tab" aria-selected={view === 'papers'} onClick={() => setTab('papers')}>
            Papers
          </button>
        )}
        {data.canWork && (
          <button role="tab" aria-selected={view === 'workers'} onClick={() => setTab('workers')}>
            Workers
          </button>
        )}
        {board && align && (
          <button role="tab" aria-selected={view === 'align'} onClick={() => setTab('align')}>
            Prima and JA
            {alignCount > 0 && <span className="tab-count">{alignCount}</span>}
          </button>
        )}
        {board && (
          <button role="tab" aria-selected={view === 'year10'} onClick={() => setTab('year10')}>
            Year 10
            {data.year10.length > 0 && <span className="tab-count">{data.year10.length}</span>}
          </button>
        )}
        <button role="tab" aria-selected={view === 'tasks'} onClick={() => setTab('tasks')}>
          Tasks
          {openTasks > 0 && <span className="tab-count">{openTasks}</span>}
        </button>
        {board && (
          <button role="tab" aria-selected={view === 'welfare'} onClick={() => setTab('welfare')}>
            Recruitment and welfare
          </button>
        )}
        {board && (
          <button role="tab" aria-selected={view === 'recruit'} onClick={() => setTab('recruit')}>
            Recruitment steps
          </button>
        )}
        {/* FWM check gaps (Fauzan, 23 Nov 2026). */}
        {data.canWork && (
          <button role="tab" aria-selected={view === 'load'} onClick={() => setTab('load')}>
            Load dates
          </button>
        )}
        {data.role !== 'despatch' && (
          <button role="tab" aria-selected={view === 'exits'} onClick={() => setTab('exits')}>
            {board ? 'Leavers and missing' : 'Missing worker'}
          </button>
        )}
        {board && (
          <button role="tab" aria-selected={view === 'quotas'} onClick={() => setTab('quotas')}>
            Quotas
          </button>
        )}
        {board && (
          <button role="tab" aria-selected={view === 'certs'} onClick={() => setTab('certs')}>
            Hostel certificates
          </button>
        )}
        {data.role !== 'despatch' && (
          <button role="tab" aria-selected={view === 'medical'} onClick={() => setTab('medical')}>
            Medical RM200
          </button>
        )}
        {(data.canWork || data.role === 'escalation') && (
          <button role="tab" aria-selected={view === 'team'} onClick={() => setTab('team')}>
            Who owns which company
          </button>
        )}
      </div>

      {view === 'welfare' && <FwmWelfarePanel />}
      {view === 'load' && <FwBulkLoadPanel />}
      {view === 'exits' && <FwExitsPanel />}
      {view === 'quotas' && <FwQuotaPanel />}
      {view === 'certs' && <FwHostelCertsPanel />}
      {view === 'team' && <FwCaseloadPanel />}
      {view === 'medical' && <FwMedicalPanel />}
      {view === 'recruit' && <FwmRecruitmentPanel />}

      {(view === 'papers' || view === 'year10' || view === 'tasks') && (
        <Toolbar
          end={
            view === 'papers' && data.role === 'escalation' ? (
              <div className="seg" role="group" aria-label="Which papers">
                <button aria-pressed={mine} onClick={() => setMine(true)}>
                  For me
                </button>
                <button aria-pressed={!mine} onClick={() => setMine(false)}>
                  All
                </button>
              </div>
            ) : undefined
          }
        >
          <Search value={q} onChange={search} placeholder="Name or staff no." label="Search name or staff number" />
          {view === 'papers' && (
            <>
              <Named label="Company">
                <Select
                  className="select hx-filter"
                  aria-label="Company"
                  value={company}
                  onChange={(e) => (setCompany(e.target.value), setShown(PAGE))}
                >
                  <option value="">All companies</option>
                  {companies.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Named>
              <Named label="Paper">
                <Select
                  className="select hx-filter"
                  aria-label="Paper"
                  value={paper}
                  onChange={(e) => (setPaper(e.target.value as FwPaper | ''), setShown(PAGE))}
                >
                  <option value="">All papers</option>
                  {PAPERS.map((p) => (
                    <option key={p} value={p}>
                      {data.items.find((i) => i.paper === p)?.label ?? p}
                    </option>
                  ))}
                </Select>
              </Named>
              <Named label="Show only">
                <select
                  className="select hx-filter"
                  aria-label="Show only"
                  value={only}
                  onChange={(e) => (setOnly(e.target.value as typeof only), setShown(PAGE))}
                >
                  <option value="">Everything</option>
                  <option value="ack">Acknowledgement owed</option>
                  <option value="differ">Prima and JA differ</option>
                  <option value="ja">In JA only</option>
                  <option value="list">From the list, copy not seen</option>
                  {data.canWork && <option value="mine">My companies ({data.counts.mine})</option>}
                </select>
              </Named>
            </>
          )}
        </Toolbar>
      )}

      {view === 'papers' && (
        <div className="hx-stack-tight">
          <Card
            title="Papers on the reminder ladder"
            sub="Reminders at 120, 90, 60, 30 and 15 days; a submitted renewal pauses the ladder."
            actions={
              <span className="hx-count">
                {items.length > shown ? `First ${shown} of ${items.length}` : `${items.length} paper${items.length === 1 ? '' : 's'}`}
              </span>
            }
            footer={
              items.length > shown ? (
                <button className="btn btn-sm" onClick={() => setShown(shown + PAGE)}>
                  Show more ({items.length - shown} left)
                </button>
              ) : undefined
            }
            flush
          >
            {items.length === 0 ? (
              <Empty title={forMeFirst ? 'Nothing has reached you.' : 'No paper within 120 days.'}>
                {text || company || paper || only ? 'No paper matches the search or filters.' : undefined}
              </Empty>
            ) : (
              <ul className="hx-rows">
                {items.slice(0, shown).map((i) => (
                  <PaperRow
                    key={`${i.person.id ?? i.person.staffNo}-${i.person.companyId}-${i.paper}`}
                    i={i}
                    canWork={data.canWork}
                    canRecord={data.canRecordPaper}
                    onAlign={() => setTab('align')}
                  />
                ))}
              </ul>
            )}
          </Card>
          <p className="hx-source">
            {data.rules.ladder.source} {data.rules.passport.source} {data.rules.ack.source}
          </p>
        </div>
      )}

      {view === 'workers' && data.canWork && <WorkersView workers={data.workers} canRecord={data.canRecordPaper} />}

      {view === 'align' && align && <AlignView a={align} canWork={data.canWork} branches={data.branches} note={data.rules.both.source} />}

      {view === 'year10' && (
        <div className="hx-stack-tight">
          <Card
            title={`Reaching year ${data.rules.cap.value} within a year`}
            actions={<span className="hx-count">{yearFound.length}</span>}
            flush
          >
            {yearFound.length === 0 ? (
              <Empty title={`Nobody reaches year ${data.rules.cap.value} within a year.`}>
                {text ? 'Nobody matches the search.' : undefined}
              </Empty>
            ) : (
              <ul className="hx-rows">
                {yearFound.map((y) => {
                  const tone = y.plan.daysToLeave < 0 ? 'crit' : y.plan.daysToLeave <= 120 ? 'warn' : 'info';
                  return (
                    <li key={y.person.id} className="hx-row fw-row" data-tone={tone === 'info' ? undefined : tone}>
                      <Avatar name={y.person.name} size={36} />
                      <div className="hx-row-main">
                        <span className="hx-row-title">{y.person.name}</span>
                        <span className="hx-row-meta">
                          {y.person.staffNo} · {y.person.companyName}
                        </span>
                      </div>
                      <div className="hx-row-side">
                        <Chip tone={tone}>
                          Year {y.plan.year} of {y.plan.cap}
                        </Chip>
                      </div>
                      <div className="hx-row-body">
                        <div className="fw-dates">
                          <span>
                            <span className="label">Goes home by</span>
                            <b>{dateLabel(y.plan.leaveBy)}</b>
                          </span>
                          <span>
                            <span className="label">Apply for the fresh permit from</span>
                            <b>{dateLabel(y.plan.applyFrom)}</b>
                          </span>
                          <span>
                            <span className="label">Back from</span>
                            <b>{dateLabel(y.plan.backFrom)}</b>
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <p className="hx-source">
            {data.rules.cap.source} Service is counted from the hire date until the first permit date is on record.
          </p>
        </div>
      )}

      {view === 'tasks' && (
        <Card title="Tasks to the OMs" actions={<span className="hx-count">{openTasks} open</span>} flush>
          {tasksFound.length === 0 ? (
            <Empty title="No task.">{text ? 'No task matches the search.' : undefined}</Empty>
          ) : (
            <ul className="hx-rows">
              {tasksFound.map((t) => (
                <TaskRowView key={t.task.id} t={t} reasonRequired={data.reasonRequired} />
              ))}
            </ul>
          )}
        </Card>
      )}
      {board && <HistoryLookupPanel />}
      {board && <GroupHistoryPanel />}
    </div>
  );
}

function PaperRow({ i, canWork, canRecord, onAlign }: { i: Item; canWork: boolean; canRecord: boolean; onAlign: () => void }) {
  const [mode, setMode] = useState<'renew' | 'task' | 'new' | 'ack' | 'levy' | null>(null);
  const act = useAction();
  const personId = i.person.id;
  const tone = stageTone(i);
  return (
    <li className="hx-row fw-row" data-tone={stripe(tone)}>
      <Avatar name={i.person.name} size={36} />
      <div className="hx-row-main">
        <span className="hx-row-title">
          {i.person.name} · {i.label}
        </span>
        <span className="hx-row-meta">
          {i.person.staffNo} · {i.person.companyName}
        </span>
      </div>
      <div className="hx-row-side">
        {i.jaOnly && <Chip tone="unknown">In JA only</Chip>}
        {i.source && (
          <Chip tone={SOURCE[i.source].tone} title={SOURCE[i.source].title}>
            {SOURCE[i.source].label}
          </Chip>
        )}
        {i.datesDiffer && <Chip tone="warn">Dates differ</Chip>}
        {i.acksOwed.some((a) => a.late) && <Chip tone="crit">Not acknowledged</Chip>}
        <Chip tone={tone}>
          {i.stage
            ? i.stage.paused
              ? 'Submitted'
              : `${i.daysLeft! < 0 ? 'Expired' : `${i.daysLeft} d`}${i.stage.priority ? ` · ${i.stage.priority}` : ''}`
            : 'Unknown'}
        </Chip>
      </div>
      <div className="hx-row-body">
        <div className="hx-meta-list">
          <span>
            {i.expiresOn ? (
              <>
                Expires <b>{dateLabel(i.expiresOn)}</b>
              </>
            ) : (
              'No expiry on record'
            )}
          </span>
          {i.paper === 'PASSPORT' && i.deadline && (
            <span>
              Renew by <b>{dateLabel(i.deadline)}</b> (12 months left for the PLKS)
            </span>
          )}
          {(i.datesDiffer || i.ja) && (
            <span>
              Prima: {i.primaExpiresOn ? dateLabel(i.primaExpiresOn) : 'none'} · JA app:{' '}
              {i.ja?.expiresOn ? dateLabel(i.ja.expiresOn) : 'none'}
              {i.ja?.stale ? ' (JA feed late, treat as unknown)' : ''}
              {i.datesDiffer ? ` · counting to the earlier date (${i.countedFrom === 'ja' ? 'JA' : 'Prima'}) until FWM settles it` : ''}
            </span>
          )}
          {i.owner && <span>FWM owner: {i.owner.execName}</span>}
          {i.stage && !i.stage.paused && <span>Alerted: {i.stage.alerted.map((l) => FW_LEVEL_LABEL[l]).join(', then ')}</span>}
          {i.acks.map((a) => (
            <span key={`${a.level}-${a.at}`}>
              Acknowledged by {a.by} ({FW_LEVEL_LABEL[a.level]}), {dateTimeLabel(a.at)}
              {a.note ? `: ${a.note}` : ''}
            </span>
          ))}
          {i.acksOwed.length > 0 && (
            <span>
              To acknowledge:{' '}
              {i.acksOwed.map((a) => `${FW_LEVEL_LABEL[a.level]} by ${dateLabel(a.dueOn)}${a.late ? ' (late)' : ''}`).join(' · ')}
            </span>
          )}
          {i.renewal && (
            <span>
              Submitted {dateLabel(i.renewal.submittedOn)} via {i.renewal.channel} by {i.renewal.by}
              {i.renewal.note ? ` · ${i.renewal.note}` : ''}. Record the new paper when it comes.
              {i.paper === 'PLKS_PERMIT' &&
                (i.renewal.levy ? (
                  <span>
                    {' '}
                    Levy RM{i.renewal.levy.amount.toFixed(2)} paid {dateLabel(i.renewal.levy.paidOn)} ({i.renewal.levy.ref}).
                  </span>
                ) : (
                  <span>
                    {' '}
                    <Chip tone="warn">Levy not recorded</Chip>
                  </span>
                ))}
            </span>
          )}
          {i.jaSubmitted && i.ja?.renewalSubmittedOn && (
            <span>The JA app says the renewal was submitted on {dateLabel(i.ja.renewalSubmittedOn)}.</span>
          )}
        </div>
        {!mode && (i.canAck || (canWork && (i.jaOnly || personId))) && (
          <div className="hx-row-actions">
            {i.canAck && (
              <button className="btn btn-sm btn-primary" onClick={() => setMode('ack')}>
                Acknowledge
              </button>
            )}
            {canWork && i.jaOnly && (
              <button className="btn btn-sm" onClick={onAlign}>
                Add to Prima
              </button>
            )}
            {canWork && personId && (
              <>
                {canRecord && (
                  <button className="btn btn-sm" onClick={() => setMode('new')}>
                    New paper received
                  </button>
                )}
                {i.primaExpiresOn && !i.renewal && !i.jaSubmitted && (
                  <button className="btn btn-sm" onClick={() => setMode('renew')}>
                    Renewal submitted
                  </button>
                )}
                {canRecord && i.ja?.expiresOn && i.ja.expiresOn !== i.primaExpiresOn && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(() => api.recordFwPaper(personId, i.paper, { mode: 'ja' }, []), 'The JA app date is now on record in Prima.')
                    }
                  >
                    Use the JA date
                  </button>
                )}
                <button className="btn btn-sm" onClick={() => setMode('task')}>
                  Send task to OM
                </button>
                {i.paper === 'PLKS_PERMIT' && i.renewal && (
                  <button className="btn btn-sm" onClick={() => setMode('levy')}>
                    {i.renewal.levy ? 'Change levy' : 'Record levy paid'}
                  </button>
                )}
              </>
            )}
          </div>
        )}
        <ErrorNotice error={act.error} />
        {mode === 'ack' && i.credentialId && <AckForm credentialId={i.credentialId} onDone={() => setMode(null)} />}
        {mode === 'new' && personId && <PaperForm personId={personId} paper={i.paper} mode="new" onDone={() => setMode(null)} />}
        {mode === 'renew' && personId && <RenewalForm personId={personId} paper={i.paper} onDone={() => setMode(null)} />}
        {mode === 'task' && personId && <TaskForm personId={personId} paper={i.paper} onDone={() => setMode(null)} />}
        {mode === 'levy' && i.renewal && <LevyForm renewalId={i.renewal.id} changing={!!i.renewal.levy} onDone={() => setMode(null)} />}
      </div>
    </li>
  );
}

/**
 * Staff ease recheck (29 Nov 2026): one press, one note, for every paper waiting on this person's acknowledgement. Each
 * paper is still acknowledged on its own record and audit line, exactly as the single Acknowledge does.
 */
function AckAll({ ids }: { ids: string[] }) {
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const act = useAction();
  if (!ids.length) return null;
  return (
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
      {!open ? (
        <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>{ids.length} papers wait for your acknowledgement.</span>
          <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
            {`Acknowledge all ${ids.length}`}
          </button>
        </div>
      ) : (
        <>
          <Named label="One note for all of them">
            <input
              className="input"
              aria-label="One note for all of them"
              placeholder="Note, such as what you asked FWM to do (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={async () => {
                const ok = await act.run(async () => {
                  for (const id of ids) await api.ackFwPaper(id, note);
                  return ids.length;
                }, `${ids.length} papers acknowledged.`);
                if (ok) setOpen(false);
              }}
            >
              {`Acknowledge all ${ids.length}`}
            </button>
            <button className="btn btn-sm" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function AckForm({ credentialId, onDone }: { credentialId: string; onDone: () => void }) {
  const [note, setNote] = useState('');
  const act = useAction();
  return (
    <div className="hx-form">
      <h3 className="hx-form-title">Acknowledge</h3>
      <label className="field">
        <span className="label">Note</span>
        <input
          className="input"
          aria-label="Acknowledgement note"
          placeholder="Note, such as what you asked FWM to do (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <ErrorNotice error={act.error} />
      <div className="hx-form-actions">
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={async () => {
            const ok = await act.run(() => api.ackFwPaper(credentialId, note), 'Acknowledged.');
            if (ok) onDone();
          }}
        >
          Acknowledge
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Record a paper from its copy, or correct a mistake on the one on record (with a reason). */
function PaperForm({
  personId,
  paper,
  mode,
  current,
  onDone,
}: {
  personId: string;
  paper: FwPaper;
  mode: 'new' | 'correct';
  current?: { number: string | null; issuedOn: string | null; expiresOn: string | null };
  onDone: () => void;
}) {
  const [number, setNumber] = useState(mode === 'correct' ? (current?.number ?? '') : '');
  const [issuedOn, setIssuedOn] = useState(mode === 'correct' ? (current?.issuedOn ?? today()) : today());
  const [expiresOn, setExpiresOn] = useState(mode === 'correct' ? (current?.expiresOn ?? '') : '');
  const [reason, setReason] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  // "Isi automatik" (rule KEY-IN): the dates are read from the paper and wait for the person's check. Permits and
  // KDN letters may use the online reader for a date the device could not find; insurance papers too; a passport or
  // a FOMEMA (medical) paper is read on the device only.
  const [checked, setChecked] = useState(true);
  const [issuedTouched, setIssuedTouched] = useState(mode === 'correct');
  const keyInPaper =
    paper === 'PLKS_PERMIT' || paper === 'KDN_LETTER' ? 'permit' : paper === 'FW_INSURANCE' || paper === 'SPIKPA' ? 'insurance' : 'other';
  // A correction that moves the expiry later needs the copy too (the server refuses it otherwise).
  const needsCopy = mode === 'new' || (!!current?.expiresOn && !!expiresOn && expiresOn > current.expiresOn);
  const ready =
    checked &&
    number.trim().length >= 3 &&
    !!issuedOn &&
    !!expiresOn &&
    (!needsCopy || proof.length > 0) &&
    (mode === 'new' || reason.trim().length >= 5);
  return (
    <div className="hx-form">
      <h3 className="hx-form-title">{mode === 'new' ? 'Record the paper from its copy' : 'Correct a mistake'}</h3>
      <div className="hx-form-grid">
        <label className="field">
          <span className="label">{paper === 'PASSPORT' ? 'Passport number (last 4 kept)' : 'Number'}</span>
          <input className="input" aria-label="Paper number" value={number} onChange={(e) => setNumber(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Issued on</span>
          <input
            className="input"
            type="date"
            aria-label="Issued on"
            value={issuedOn}
            onChange={(e) => (setIssuedTouched(true), setIssuedOn(e.target.value))}
          />
        </label>
        <label className="field">
          <span className="label">Expires on</span>
          <input className="input" type="date" aria-label="Expires on" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
        </label>
        {mode === 'correct' && (
          <label className="field hx-form-wide">
            <span className="label">What was wrong</span>
            <input
              className="input"
              aria-label="Correction reason"
              placeholder="What was wrong (needed)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
      </div>
      <KeyIn
        paper={keyInPaper}
        typed={{ expiresOn, [keyInPaper === 'insurance' ? 'startsOn' : 'issuedOn']: issuedTouched ? issuedOn : '' }}
        onFields={(read, ok) => {
          setChecked(ok);
          for (const f of read) {
            if (typeof f.value !== 'string' || !f.value) continue;
            if (f.name === 'expiresOn') setExpiresOn(f.value);
            if (f.name === 'issuedOn' || f.name === 'startsOn') (setIssuedTouched(true), setIssuedOn(f.value));
          }
        }}
      />
      <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required={needsCopy} />
      <ErrorNotice error={act.error} />
      <div className="hx-form-actions">
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !ready}
          onClick={async () => {
            const ok = await act.run(
              () => api.recordFwPaper(personId, paper, { mode, number, issuedOn, expiresOn, reason }, proof),
              mode === 'new' ? 'Recorded. The ladder now counts to the new date.' : 'Corrected. The old values are kept.',
            );
            if (ok) onDone();
          }}
        >
          Save
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function WorkersView({ workers, canRecord }: { workers: Worker[]; canRecord: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const text = q.trim().toLowerCase();
  const found =
    text.length >= 2
      ? workers.filter((w) => w.name.toLowerCase().includes(text) || w.staffNo.toLowerCase().includes(text)).slice(0, 30)
      : [];
  return (
    <>
      <Toolbar>
        <Search value={q} onChange={setQ} placeholder="Type a name or staff number" label="Find a worker" />
      </Toolbar>
      <Card
        title={canRecord ? 'Record a worker’s papers' : 'Workers in Prima'}
        sub="Old paper dates from another system: Import from file, at the top. Each shows as Typed in until the paper is recorded from its copy."
        actions={<span className="hx-count">{workers.length} in Prima</span>}
        flush
      >
        {text.length < 2 ? (
          <Empty title={`${workers.length} foreign workers in Prima.`}>Type at least 2 letters to find one.</Empty>
        ) : found.length === 0 ? (
          <Empty title="Nobody matches." />
        ) : (
          <ul className="hx-rows">
            {found.map((w) => (
              <li key={w.id} className="hx-row fw-row">
                <Avatar name={w.name} size={36} />
                <div className="hx-row-main">
                  <span className="hx-row-title">{w.name}</span>
                  <span className="hx-row-meta">
                    {w.staffNo} · {w.companyName} · {w.branch}
                  </span>
                </div>
                <div className="hx-row-side">
                  {w.jaStatus && w.jaStatus !== 'active' && <Chip tone="warn">JA: {JA_STATUS[w.jaStatus] ?? w.jaStatus}</Chip>}
                  <PhoneChip p={w.phone} />
                  <button className="btn btn-sm" aria-expanded={open === w.id} onClick={() => setOpen(open === w.id ? null : w.id)}>
                    {open === w.id ? 'Close' : 'Papers'}
                  </button>
                </div>
                {open === w.id && (
                  <div className="hx-row-body">
                    <ul className="hx-rows">
                      {w.papers.map((p) => (
                        <WorkerPaper key={p.paper} personId={w.id} p={p} canRecord={canRecord} />
                      ))}
                    </ul>
                    <WorkerPhone w={w} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/**
 * P93: foreign workers are guard records, so their own sign-in is the guard phone (face plus PIN, own data only). The
 * chip says how far it is set up; the people who set PINs (the company office or HR) enrol it here or on the Guards screen.
 */
function phoneText(p: Worker['phone']): { label: string; tone: Tone; title: string } {
  if (p.state === 'active')
    return { label: 'Phone sign-in ready', tone: 'ok', title: 'The worker signs in on their own phone with face plus PIN.' };
  if (p.state === 'issued')
    return { label: 'Phone code sent', tone: 'info', title: 'A one-time enrolment code is waiting to be used on the worker’s phone.' };
  if (!p.login)
    return {
      label: 'No guard sign-in yet',
      tone: 'unknown',
      title: 'IT creates the guard sign-in first; then a PIN is set and the phone enrolled.',
    };
  if (!p.pin) return { label: 'No PIN yet', tone: 'unknown', title: 'HR or the company office sets the PIN, then enrols the phone.' };
  return { label: 'Phone not enrolled', tone: 'neutral', title: 'HR or the company office enrols the phone with a one-time code.' };
}

function PhoneChip({ p }: { p: Worker['phone'] }) {
  const t = phoneText(p);
  return (
    <Chip tone={t.tone} title={t.title}>
      {t.label}
    </Chip>
  );
}

function WorkerPhone({ w }: { w: Worker }) {
  const t = phoneText(w.phone);
  return (
    <div className="hx-form fw-phone">
      <h3 className="hx-form-title">Own phone sign-in</h3>
      <p className="muted small">
        The worker sees their own shifts, clock-ins, papers running out and SOS on their own phone, with face plus PIN. Clocking in stays on
        the site device.
      </p>
      {w.phone.canEnrol && w.phone.login ? (
        <GuardPhoneCard personId={w.id} companyId={w.companyId} />
      ) : (
        <p className="muted small">
          {w.phone.login
            ? 'HR or the company office sets the PIN and enrols the phone, here or on the Guards screen.'
            : 'Ask IT to create the worker’s guard sign-in; then HR or the company office sets the PIN and enrols the phone.'}
        </p>
      )}
    </div>
  );
}

function WorkerPaper({ personId, p, canRecord }: { personId: string; p: Worker['papers'][number]; canRecord: boolean }) {
  const [mode, setMode] = useState<'new' | 'correct' | null>(null);
  const act = useAction();
  return (
    <li className="hx-row" data-tone={!p.expiresOn ? 'unknown' : p.datesDiffer ? 'warn' : undefined}>
      <div className="hx-row-main">
        <span className="hx-row-title">{p.label}</span>
        <span className="hx-row-meta">
          {p.expiresOn
            ? `${canRecord ? `${p.number || 'no number'} · ` : ''}issued ${p.issuedOn ? dateLabel(p.issuedOn) : '?'} · expires ${dateLabel(p.expiresOn)}`
            : 'Not on record in Prima'}
          {p.jaExpiresOn ? ` · JA app: ${dateLabel(p.jaExpiresOn)}` : ''}
        </span>
      </div>
      <div className="hx-row-side">
        {p.source && (
          <Chip tone={SOURCE[p.source].tone} title={SOURCE[p.source].title}>
            {SOURCE[p.source].label}
          </Chip>
        )}
        {p.datesDiffer && <Chip tone="warn">Dates differ</Chip>}
        {!p.expiresOn && <Chip tone="unknown">Unknown</Chip>}
      </div>
      <div className="hx-row-body">
        {!mode && canRecord && (
          <div className="hx-row-actions">
            <button className="btn btn-sm" onClick={() => setMode('new')}>
              {p.expiresOn ? 'New paper received' : 'Record from the paper'}
            </button>
            {p.credentialId && (
              <button className="btn btn-sm" onClick={() => setMode('correct')}>
                Correct a mistake
              </button>
            )}
            {p.jaExpiresOn && p.jaExpiresOn !== p.expiresOn && (
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  act.run(() => api.recordFwPaper(personId, p.paper, { mode: 'ja' }, []), 'The JA app date is now on record in Prima.')
                }
              >
                Use the JA date
              </button>
            )}
          </div>
        )}
        <ErrorNotice error={act.error} />
        {mode && <PaperForm personId={personId} paper={p.paper} mode={mode} current={p} onDone={() => setMode(null)} />}
      </div>
    </li>
  );
}

function AlignView({ a, canWork, branches, note }: { a: Alignment; canWork: boolean; branches: FwmBoard['branches']; note: string }) {
  const late = a.feeds.filter((f) => f.state !== 'ok');
  return (
    <div className="hx-stack-tight">
      <Card title="JA app feed by company" flush>
        {late.length === 0 ? (
          <Empty title="Every company’s JA foreign-worker feed is current." />
        ) : (
          <ul className="hx-rows">
            {late.map((f) => (
              <li key={f.companyId} className="hx-row" data-tone="unknown">
                <div className="hx-row-main">
                  <span className="hx-row-title">{f.companyName}</span>
                  <span className="hx-row-meta">
                    {f.lastAt ? `Last delivery ${dateTimeLabel(f.lastAt)}` : 'Nothing received from the JA app yet'}
                  </span>
                </div>
                <div className="hx-row-side">
                  <Chip tone="unknown">{f.state === 'none' ? 'No feed' : 'Feed late'}</Chip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Dates differ" actions={<span className="hx-count">{a.datesDiffer.length}</span>} flush>
        {canWork && <UseJaForPassed rows={a.datesDiffer} />}
        {a.datesDiffer.length === 0 ? (
          <Empty title="Prima and the JA app agree on every date they both hold." />
        ) : (
          <ul className="hx-rows">
            {a.datesDiffer.slice(0, 200).map((d) => (
              <li key={`${d.person.id}-${d.paper}`} className="hx-row" data-tone="warn">
                <div className="hx-row-main">
                  <span className="hx-row-title">
                    {d.person.name} · {d.label}
                  </span>
                  <span className="hx-row-meta">
                    {d.person.staffNo} · {d.person.companyName} · Prima {d.prima ? dateLabel(d.prima) : 'none'} · JA{' '}
                    {d.ja ? dateLabel(d.ja) : 'none'}
                  </span>
                </div>
                <div className="hx-row-side">{canWork && d.person.id && <UseJaButton personId={d.person.id} paper={d.paper} />}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="In the JA app, not in Prima" actions={<span className="hx-count">{a.jaOnly.length}</span>} flush>
        {a.jaOnly.length === 0 ? (
          <Empty title="Every worker the JA app sent is in Prima." />
        ) : (
          <ul className="hx-rows">
            {a.jaOnly.slice(0, 200).map((w) => (
              <JaOnlyRow key={w.recordId} w={w} canWork={canWork} branches={branches.filter((b) => b.companyId === w.companyId)} />
            ))}
          </ul>
        )}
      </Card>
      <Card title="In Prima, missing from the JA app" actions={<span className="hx-count">{a.notInJa.length}</span>} flush>
        {a.notInJa.length === 0 ? (
          <Empty title="None (only companies whose JA feed is current are checked)." />
        ) : (
          <ul className="hx-rows">
            {a.notInJa.slice(0, 200).map((p) => (
              <li key={p.id ?? p.staffNo} className="hx-row">
                <div className="hx-row-main">
                  <span className="hx-row-title">{p.name}</span>
                  <span className="hx-row-meta">
                    {p.staffNo} · {p.companyName}
                  </span>
                </div>
                <div className="hx-row-side">
                  <Chip tone="warn">Ask JA</Chip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card
        title="JA status needs a look"
        actions={<span className="hx-count">{a.statusDiffers.length}</span>}
        footer={
          <p className="hx-source">
            Prima never changes a worker’s status from the JA app by itself. Check with the company and record the change in the worker’s
            file.
          </p>
        }
        flush
      >
        {a.statusDiffers.length === 0 ? (
          <Empty title="No worker is on home leave, exiting, exited or absconded in the JA app." />
        ) : (
          <ul className="hx-rows">
            {a.statusDiffers.slice(0, 200).map((p) => (
              <li key={p.id ?? p.staffNo} className="hx-row">
                <div className="hx-row-main">
                  <span className="hx-row-title">{p.name}</span>
                  <span className="hx-row-meta">
                    {p.staffNo} · {p.companyName} · Prima: {p.primaStatus}
                  </span>
                </div>
                <div className="hx-row-side">
                  <Chip tone={p.jaStatus === 'absconded' || p.jaStatus === 'exited' ? 'crit' : 'warn'}>
                    JA: {JA_STATUS[p.jaStatus] ?? p.jaStatus}
                  </Chip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="hx-source">{note}</p>
    </div>
  );
}

/**
 * Staff ease recheck (29 Nov 2026): where Prima's date has already passed and the JA app holds a later one, the paper was
 * most likely renewed and Prima missed it. Prima suggests the JA date for those and FWM takes them in one press; each is
 * recorded exactly as "Use the JA date" does. Every other difference stays on the earlier date for FWM to settle.
 */
export function jaDateSuggestions<T extends { person: { id: string | null }; prima: string | null; ja: string | null }>(
  rows: T[],
  today: string,
): T[] {
  return rows.filter((d) => !!d.person.id && !!d.prima && !!d.ja && d.prima < today && d.ja > d.prima);
}

function UseJaForPassed({ rows }: { rows: Alignment['datesDiffer'] }) {
  const act = useAction();
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const pick = jaDateSuggestions(rows, today);
  if (!pick.length) return null;
  return (
    <div className="notice" role="status" style={{ margin: '8px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>
        {`Prima suggests the JA date for ${pick.length} paper${pick.length === 1 ? '' : 's'}: Prima's date has passed and the JA app has a later one, so the paper was most likely renewed. The rest stay on the earlier date.`}
      </span>
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy}
        onClick={() =>
          act.run(async () => {
            for (const d of pick) await api.recordFwPaper(d.person.id!, d.paper, { mode: 'ja' }, []);
            return pick.length;
          }, `The JA date is now on record for ${pick.length} papers.`)
        }
      >
        {`Use the JA date for these ${pick.length}`}
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function UseJaButton({ personId, paper }: { personId: string; paper: FwPaper }) {
  const act = useAction();
  return (
    <>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() => act.run(() => api.recordFwPaper(personId, paper, { mode: 'ja' }, []), 'The JA app date is now on record in Prima.')}
      >
        Use the JA date
      </button>
      <ErrorNotice error={act.error} />
    </>
  );
}

function JaOnlyRow({ w, canWork, branches }: { w: Alignment['jaOnly'][number]; canWork: boolean; branches: FwmBoard['branches'] }) {
  const [adding, setAdding] = useState(false);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [hiredOn, setHiredOn] = useState('');
  const [dob, setDob] = useState('');
  const act = useAction();
  return (
    <li className="hx-row" data-tone={w.status === 'absconded' ? 'crit' : undefined}>
      <div className="hx-row-main">
        <span className="hx-row-title">{w.name}</span>
        <span className="hx-row-meta">
          {w.staffNo} · {w.companyName} · {w.nationality}
          {w.siteCode ? ` · site ${w.siteCode}` : ''} · received {dateTimeLabel(w.receivedAt)}
        </span>
      </div>
      <div className="hx-row-side">
        <Chip tone={w.status === 'absconded' ? 'crit' : w.status === 'active' ? 'unknown' : 'warn'}>
          JA: {JA_STATUS[w.status] ?? w.status}
        </Chip>
      </div>
      {((canWork && !adding && w.status !== 'absconded') || adding) && (
        <div className="hx-row-body">
          {canWork && !adding && w.status !== 'absconded' && (
            <div className="hx-row-actions">
              <button className="btn btn-sm" onClick={() => setAdding(true)}>
                Add to Prima
              </button>
            </div>
          )}
          {adding && (
            <div className="hx-form">
              <h3 className="hx-form-title">Add to Prima</h3>
              <div className="hx-form-grid">
                <label className="field">
                  <span className="label">Branch</span>
                  <Select className="select" aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="field">
                  <span className="label">Hire date</span>
                  <input
                    className="input"
                    type="date"
                    aria-label="Hire date"
                    value={hiredOn}
                    onChange={(e) => setHiredOn(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="label">Date of birth (passport)</span>
                  <input className="input" type="date" aria-label="Date of birth" value={dob} onChange={(e) => setDob(e.target.value)} />
                </label>
              </div>
              <Help className="hx-source">
                Name, staff number and paper dates come from the JA app. Record each paper from its copy afterwards.
              </Help>
              <ErrorNotice error={act.error} />
              <div className="hx-form-actions">
                <button
                  className="btn btn-primary btn-sm"
                  disabled={act.busy || !branchId || !hiredOn || !dob}
                  onClick={async () => {
                    const ok = await act.run(() => api.addFwWorkerFromJa(w.recordId, { branchId, hiredOn, dob }), 'Added to Prima.');
                    if (ok) setAdding(false);
                  }}
                >
                  Add
                </button>
                <button className="btn btn-sm" onClick={() => setAdding(false)}>
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function RenewalForm({ personId, paper, onDone }: { personId: string; paper: FwPaper; onDone: () => void }) {
  const [submittedOn, setSubmittedOn] = useState(today());
  const [channel, setChannel] = useState(
    paper === 'PLKS_PERMIT'
      ? 'FWCMS'
      : paper === 'KDN_LETTER'
        ? 'eSIMS'
        : paper === 'FOMEMA'
          ? 'FOMEMA'
          : paper === 'PASSPORT'
            ? 'Embassy of Nepal'
            : 'Insurer',
  );
  const [note, setNote] = useState('');
  const [levyAmount, setLevyAmount] = useState('');
  const [levyOn, setLevyOn] = useState(today());
  const [levyRef, setLevyRef] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  return (
    <div className="hx-form">
      <h3 className="hx-form-title">Renewal submitted</h3>
      <div className="hx-form-grid">
        {paper === 'PLKS_PERMIT' && (
          <>
            <label className="field">
              <span className="label">Levy paid (RM)</span>
              <input
                className="input"
                inputMode="decimal"
                aria-label="Levy paid"
                placeholder="1850.00"
                value={levyAmount}
                onChange={(e) => setLevyAmount(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="label">Levy paid on</span>
              <input className="input" type="date" aria-label="Levy paid on" value={levyOn} onChange={(e) => setLevyOn(e.target.value)} />
            </label>
            <label className="field hx-form-wide">
              <span className="label">Levy receipt or FWCMS reference</span>
              <input className="input" aria-label="Levy reference" value={levyRef} onChange={(e) => setLevyRef(e.target.value)} />
            </label>
          </>
        )}
        <label className="field">
          <span className="label">Submitted on</span>
          <input
            className="input"
            type="date"
            aria-label="Submitted on"
            value={submittedOn}
            onChange={(e) => setSubmittedOn(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="label">Where</span>
          <input className="input" aria-label="Where submitted" value={channel} onChange={(e) => setChannel(e.target.value)} />
        </label>
        <label className="field hx-form-wide">
          <span className="label">Note</span>
          <input
            className="input"
            aria-label="Renewal note"
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
      <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required />
      <ErrorNotice error={act.error} />
      <div className="hx-form-actions">
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !proof.length || channel.trim().length < 3}
          onClick={async () => {
            const ok = await act.run(
              () =>
                api.submitFwRenewal(
                  personId,
                  paper,
                  {
                    submittedOn,
                    channel,
                    note,
                    levy:
                      paper === 'PLKS_PERMIT' && (levyAmount.trim() || levyRef.trim())
                        ? { amount: Number(levyAmount), paidOn: levyOn, ref: levyRef }
                        : null,
                  },
                  proof,
                ),
              'Recorded. The reminders pause until the new date is on record.',
            );
            if (ok) onDone();
          }}
        >
          Save
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function TaskForm({ personId, paper, onDone }: { personId: string; paper: FwPaper; onDone: () => void }) {
  const [kind, setKind] = useState<FwmTaskKind>(
    paper === 'FOMEMA' ? 'FOMEMA' : paper === 'PLKS_PERMIT' || paper === 'PASSPORT' ? 'JIM' : 'OTHER',
  );
  const [what, setWhat] = useState('');
  const [place, setPlace] = useState('');
  const [dueOn, setDueOn] = useState(today());
  const act = useAction();
  return (
    <div className="hx-form">
      <h3 className="hx-form-title">Send a task to the OM</h3>
      <div className="hx-form-grid">
        <label className="field">
          <span className="label">Task</span>
          <Select className="select" aria-label="Task kind" value={kind} onChange={(e) => setKind(e.target.value as FwmTaskKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {FWM_TASK_LABEL[k]}
              </option>
            ))}
          </Select>
        </label>
        <label className="field">
          <span className="label">Due</span>
          <input className="input" type="date" aria-label="Due" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <label className="field hx-form-wide">
          <span className="label">What the OM must do</span>
          <input
            className="input"
            aria-label="What the OM must do"
            placeholder="What the OM must get done"
            value={what}
            onChange={(e) => setWhat(e.target.value)}
          />
        </label>
        <label className="field hx-form-wide">
          <span className="label">Place</span>
          <input
            className="input"
            aria-label="Place"
            placeholder="Where, such as the FOMEMA clinic"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="hx-form-actions">
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || what.trim().length < 5}
          onClick={async () => {
            const ok = await act.run(() => api.createFwmTask(personId, { kind, what, place, dueOn }), 'Task sent to the OM.');
            if (ok) onDone();
          }}
        >
          Send
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const STATUS: Record<TaskRow['task']['status'], { label: string; tone: Tone }> = {
  open: { label: 'Waiting for the OM', tone: 'warn' },
  returned: { label: 'Sent back to the OM', tone: 'crit' },
  done: { label: 'Done, FWM to check', tone: 'info' },
  accepted: { label: 'Accepted', tone: 'ok' },
};

/** Where a task is: sent, the OM's proof, FWM's check. */
function taskSteps(t: TaskRow): { label: string; state: StepState; note?: string }[] {
  const s = t.task.status;
  return [
    { label: 'Task sent', state: 'done', note: `due ${dateLabel(t.task.dueOn)}` },
    {
      label: 'OM sends proof',
      state: s === 'open' ? 'now' : s === 'returned' ? 'stopped' : 'done',
      note: s === 'returned' ? 'Sent back' : t.task.doneBy ? t.task.doneBy : undefined,
    },
    { label: 'FWM checks', state: s === 'accepted' ? 'done' : s === 'done' ? 'now' : 'todo' },
  ];
}

function TaskRowView({ t, reasonRequired }: { t: TaskRow; reasonRequired: boolean }) {
  const [mode, setMode] = useState<'done' | 'review' | null>(null);
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const docs = useLoad(
    () => (mode === 'review' || t.task.status === 'accepted' ? api.fwmDocs(t.task.id) : Promise.resolve([])),
    [mode, t.task.id, t.task.status],
  );
  const s = STATUS[t.task.status];
  return (
    <li className="hx-row fw-row" data-tone={t.overdue || t.task.status === 'returned' ? 'crit' : undefined}>
      <Avatar name={t.person?.name ?? t.label} size={36} />
      <div className="hx-row-main">
        <span className="hx-row-title">
          {t.label} · {t.person?.name ?? ''}
        </span>
        <span className="hx-row-meta">
          {t.person?.staffNo} · {t.person?.companyName} · due {dateLabel(t.task.dueOn)}
          {t.task.place ? ` · ${t.task.place}` : ''}
        </span>
      </div>
      <div className="hx-row-side">
        {t.overdue && <Chip tone="crit">Overdue</Chip>}
        <Chip tone={s.tone}>{s.label}</Chip>
      </div>
      <div className="hx-row-body">
        <p className="hx-row-text">{t.task.what}</p>
        <Steps steps={taskSteps(t)} />
        <div className="hx-meta-list">
          <span>
            From {t.task.createdBy} to {t.omName}
          </span>
          {t.task.doneBy && (
            <span>
              Done by {t.task.doneBy}, {dateTimeLabel(t.task.doneAt!)}
              {t.task.doneNote ? `: ${t.task.doneNote}` : ''}
            </span>
          )}
          {t.task.reviewNote && <span>FWM: {t.task.reviewNote}</span>}
        </div>
        {t.task.status === 'accepted' && docs.data && <DocList docs={docs.data} />}
        {!mode && (t.canDo || t.canReview) && (
          <div className="hx-row-actions">
            <button className="btn btn-primary btn-sm" onClick={() => setMode(t.canDo ? 'done' : 'review')}>
              {t.canDo ? 'Done, send proof' : 'Check the proof'}
            </button>
          </div>
        )}
        {mode === 'done' && (
          <div className="hx-form">
            <h3 className="hx-form-title">Send the proof to FWM</h3>
            <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required />
            <label className="field">
              <span className="label">Note</span>
              <input className="input" aria-label="Done note" placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <ErrorNotice error={act.error} />
            <div className="hx-form-actions">
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || !proof.length}
                onClick={async () => {
                  const ok = await act.run(() => api.doneFwmTask(t.task.id, note, proof), 'Sent to FWM to check.');
                  if (ok) setMode(null);
                }}
              >
                Send
              </button>
              <button className="btn btn-sm" onClick={() => setMode(null)}>
                Close
              </button>
            </div>
          </div>
        )}
        {mode === 'review' && (
          <div className="hx-form">
            <h3 className="hx-form-title">Check the proof</h3>
            {docs.data ? <DocList docs={docs.data} /> : <Loading what="proof" />}
            {reasonRequired && (
              <p className="notice" data-tone="info">
                You are checking in place of FWM: give the reason (a short one is fine). The FWM Manager, Deputy and the officer who sent it
                are told.
              </p>
            )}
            <label className="field">
              <span className="label">{reasonRequired ? 'Reason' : 'Comment'}</span>
              <input
                className="input"
                aria-label="Review note"
                placeholder={reasonRequired ? 'Reason (needed to accept or send back)' : 'Comment (needed to accept or send back)'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <ErrorNotice error={act.error} />
            <div className="hx-form-actions">
              <button
                className="btn btn-primary btn-sm btn-decide-yes"
                disabled={act.busy || !note.trim()}
                onClick={() => act.run(() => api.reviewFwmTask(t.task.id, true, note), 'Accepted.')}
              >
                Accept
              </button>
              <button
                className="btn btn-sm btn-decide-no"
                disabled={act.busy || note.trim().length < 5}
                onClick={() => act.run(() => api.reviewFwmTask(t.task.id, false, note), 'Sent back to the OM.')}
              >
                Send back
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}
