import { Help } from '../help';
import { GuardNeedsButton } from './GuardNeeds';
import { Named } from '../named';
import { useState, useMemo } from 'react';
import { GroupHistoryPanel, HistoryLookupPanel } from './StaffHistory';
import { FWM_TASK_LABEL, FW_LEVEL_LABEL, type FwmTaskKind, type FwPaper, type ProofInput, FW_PAPERS } from '@prima/core';
import { api, type FwmBoard } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { CooNoticesPanel } from './CooNotices';
import { DocList, ProofPicker } from './Proof';
import { KeyIn } from '../KeyIn';
import { FwmWelfarePanel } from './FwmWelfare';
import { FwmRecruitmentPanel } from './FwmRecruitment';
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
import { useApp } from '../App';
import { Kpis } from '../kpis';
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

const SOURCE: Record<'prima' | 'ja' | 'list' | 'sample', { label: string; tone: Tone; title: string }> = {
  prima: { label: 'From the paper', tone: 'ok', title: 'Recorded in Prima from a copy of the paper' },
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

export function FwmView() {
  const { data, error } = useLoad(() => api.fwmBoard(), []);
  const [tab, setTab] = useState<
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
    | 'medical'
    | null
  >(() => takeScreenTab('fwm'));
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
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="foreign workers" />;
  const board = data.role !== 'om' && data.role !== 'despatch';
  const view = tab ?? (board ? 'papers' : 'tasks');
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
  const align = data.alignment;
  const alignCount = align ? align.datesDiffer.length + align.jaOnly.length + align.notInJa.length + align.statusDiffers.length : 0;
  return (
    <div className="page">
      <div className="page-head">
        <h1>Foreign workers</h1>
        {data.role !== 'om' && <GuardNeedsButton />}
        <Help className="muted">
          {data.role === 'om'
            ? 'Tasks from Foreign Worker Management: get the guard there, then send the proof.'
            : 'Foreign Worker Management renews permits, passports, FOMEMA and insurance, and sends the OMs dated tasks. The same board runs in the JA Group app; both dates are shown.'}
        </Help>
      </div>
      <CooNoticesPanel notices={data.cooNotices} />
      {data.canWork && <FwTodoPanel />}
      {data.longMc.length > 0 && (
        <div className="panel">
          <h3>Papers to plan while on SOCSO medical leave</h3>
          <Help className="muted">
            These workers are on a long SOCSO medical leave, and a paper runs out during it or within 60 days after. Plan the renewal with
            HR; the worker cannot be sent on an errand while on MC.
          </Help>
          {data.longMc.map((r) => (
            <div className="item" key={r.person.id ?? r.person.staffNo}>
              <strong>{r.person.name}</strong> ({r.person.staffNo}) · {r.person.companyName} · on MC until {r.mcUntil} ({r.mcDays} days)
              <div className="muted">
                {r.papers.map((p) => `${p.label} expires ${p.expiresOn}${p.beforeMcEnds ? ' (before the MC ends)' : ''}`).join('; ')}
              </div>
            </div>
          ))}
        </div>
      )}
      {board && (
        <Kpis>
          {data.level && data.level !== 'FWM' && (
            <Kpi label={`Reached ${FW_LEVEL_LABEL[data.level]}`} value={data.counts.forMe} tone={data.counts.forMe ? 'crit' : 'ok'} />
          )}
          {data.level && (
            <Kpi
              label="For you to acknowledge"
              value={data.counts.ackMine}
              tone={data.counts.ackMine ? 'warn' : 'ok'}
              note="Within 1 working day"
            />
          )}
          <Kpi label="Expired or urgent" value={data.counts.urgent} tone={data.counts.urgent ? 'crit' : 'ok'} note="15 days or less" />
          <Kpi label="CEO alerted" value={data.counts.ceo} tone={data.counts.ceo ? 'crit' : 'ok'} note="7 days or less" />
          <Kpi
            label="Acknowledgement late"
            value={data.counts.ackLate}
            tone={data.counts.ackLate ? 'crit' : 'ok'}
            note="Past 1 working day"
          />
          <Kpi label="Renewal submitted" value={data.counts.submitted} note="Ladder paused" />
          <Kpi
            label="No expiry on record"
            value={data.counts.missing}
            tone={data.counts.missing ? 'unknown' : 'ok'}
            note="Unknown, not green"
          />
          <Kpi
            label="Prima and JA differ"
            value={data.counts.datesDiffer}
            tone={data.counts.datesDiffer ? 'warn' : 'ok'}
            note="Counts to the earlier date"
          />
        </Kpis>
      )}
      {board && data.counts.ackMine > 1 && (
        <AckAll ids={data.items.filter((i) => i.canAck && i.credentialId).map((i) => i.credentialId!)} />
      )}
      <div className="tabbar" role="tablist" aria-label="Foreign worker sections">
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

      {view === 'papers' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Papers on the reminder ladder</h2>
            {data.role === 'escalation' && (
              <div className="tabbar" role="tablist" aria-label="Which papers">
                <button role="tab" aria-selected={mine} onClick={() => setMine(true)}>
                  For me
                </button>
                <button role="tab" aria-selected={!mine} onClick={() => setMine(false)}>
                  All
                </button>
              </div>
            )}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', padding: '0 12px 8px' }}>
            <input
              className="input"
              aria-label="Search name or staff number"
              placeholder="Name or staff no."
              value={q}
              onChange={(e) => (setQ(e.target.value), setShown(PAGE))}
              style={{ minWidth: 160, flex: 1 }}
            />
            <Named label="Company">
              <select
                className="select"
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
              </select>
            </Named>
            <Named label="Paper">
              <select
                className="select"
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
              </select>
            </Named>
            <Named label="Show only">
              <select
                className="select"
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
          </div>
          <div className="list">
            {items.length === 0 && <div className="empty">{forMeFirst ? 'Nothing has reached you.' : 'No paper within 120 days.'}</div>}
            {items.slice(0, shown).map((i) => (
              <PaperRow
                key={`${i.person.id ?? i.person.staffNo}-${i.person.companyId}-${i.paper}`}
                i={i}
                canWork={data.canWork}
                onAlign={() => setTab('align')}
              />
            ))}
          </div>
          {items.length > shown && (
            <div style={{ padding: '8px 12px' }}>
              <button className="btn btn-sm" onClick={() => setShown(shown + PAGE)}>
                Show more ({items.length - shown} left)
              </button>
            </div>
          )}
          <p className="muted small" style={{ padding: '8px 12px' }}>
            {data.rules.ladder.source} {data.rules.passport.source} {data.rules.ack.source}
          </p>
        </section>
      )}

      {view === 'workers' && data.canWork && <WorkersView workers={data.workers} />}

      {view === 'align' && align && <AlignView a={align} canWork={data.canWork} branches={data.branches} note={data.rules.both.source} />}

      {view === 'year10' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Reaching year {data.rules.cap.value} within a year</h2>
          </div>
          <div className="list">
            {data.year10.length === 0 && <div className="empty">Nobody reaches year {data.rules.cap.value} within a year.</div>}
            {data.year10.map((y) => (
              <div key={y.person.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ fontWeight: 600 }}>{y.person.name}</div>
                  <Chip tone={y.plan.daysToLeave < 0 ? 'crit' : y.plan.daysToLeave <= 120 ? 'warn' : 'info'}>
                    Year {y.plan.year} of {y.plan.cap}
                  </Chip>
                </div>
                <div className="muted small">
                  {y.person.staffNo} · {y.person.companyName}
                </div>
                <div className="small">
                  Goes home by {dateLabel(y.plan.leaveBy)}. Apply for the fresh permit from {dateLabel(y.plan.applyFrom)}; back from{' '}
                  {dateLabel(y.plan.backFrom)}.
                </div>
              </div>
            ))}
          </div>
          <p className="muted small" style={{ padding: '8px 12px' }}>
            {data.rules.cap.source} Service is counted from the hire date until the first permit date is on record.
          </p>
        </section>
      )}

      {view === 'tasks' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Tasks to the OMs</h2>
          </div>
          <div className="list">
            {data.tasks.length === 0 && <div className="empty">No task.</div>}
            {data.tasks.map((t) => (
              <TaskRowView key={t.task.id} t={t} reasonRequired={data.reasonRequired} />
            ))}
          </div>
        </section>
      )}
      {board && <HistoryLookupPanel />}
      {board && <GroupHistoryPanel />}
    </div>
  );
}

function PaperRow({ i, canWork, onAlign }: { i: Item; canWork: boolean; onAlign: () => void }) {
  const [mode, setMode] = useState<'renew' | 'task' | 'new' | 'ack' | 'levy' | null>(null);
  const act = useAction();
  const personId = i.person.id;
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>
            {i.person.name} · {i.label}
          </div>
          <div className="muted small">
            {i.person.staffNo} · {i.person.companyName}
            {i.expiresOn ? ` · expires ${dateLabel(i.expiresOn)}` : ' · no expiry on record'}
            {i.paper === 'PASSPORT' && i.deadline ? ` · renew by ${dateLabel(i.deadline)} (12 months left for the PLKS)` : ''}
          </div>
          {(i.datesDiffer || i.ja) && (
            <div className="small">
              Prima: {i.primaExpiresOn ? dateLabel(i.primaExpiresOn) : 'none'} · JA app:{' '}
              {i.ja?.expiresOn ? dateLabel(i.ja.expiresOn) : 'none'}
              {i.ja?.stale ? ' (JA feed late, treat as unknown)' : ''}
              {i.datesDiffer ? ` · counting to the earlier date (${i.countedFrom === 'ja' ? 'JA' : 'Prima'}) until FWM settles it` : ''}
            </div>
          )}
          {i.owner && <div className="muted small">FWM owner: {i.owner.execName}</div>}
          {i.stage && !i.stage.paused && (
            <div className="small">Alerted: {i.stage.alerted.map((l) => FW_LEVEL_LABEL[l]).join(', then ')}</div>
          )}
          {i.acks.map((a) => (
            <div key={`${a.level}-${a.at}`} className="muted small">
              Acknowledged by {a.by} ({FW_LEVEL_LABEL[a.level]}), {dateTimeLabel(a.at)}
              {a.note ? `: ${a.note}` : ''}
            </div>
          ))}
          {i.acksOwed.length > 0 && (
            <div className="small">
              To acknowledge:{' '}
              {i.acksOwed.map((a) => `${FW_LEVEL_LABEL[a.level]} by ${dateLabel(a.dueOn)}${a.late ? ' (late)' : ''}`).join(' · ')}
            </div>
          )}
          {i.renewal && (
            <div className="small">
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
            </div>
          )}
          {i.jaSubmitted && i.ja?.renewalSubmittedOn && (
            <div className="small">The JA app says the renewal was submitted on {dateLabel(i.ja.renewalSubmittedOn)}.</div>
          )}
        </div>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {i.jaOnly && <Chip tone="unknown">In JA only</Chip>}
          {i.source && (
            <Chip tone={SOURCE[i.source].tone} title={SOURCE[i.source].title}>
              {SOURCE[i.source].label}
            </Chip>
          )}
          {i.datesDiffer && <Chip tone="warn">Dates differ</Chip>}
          {i.acksOwed.some((a) => a.late) && <Chip tone="crit">Not acknowledged</Chip>}
          <Chip tone={stageTone(i)}>
            {i.stage
              ? i.stage.paused
                ? 'Submitted'
                : `${i.daysLeft! < 0 ? 'Expired' : `${i.daysLeft} d`}${i.stage.priority ? ` · ${i.stage.priority}` : ''}`
              : 'Unknown'}
          </Chip>
        </div>
      </div>
      {!mode && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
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
              <button className="btn btn-sm" onClick={() => setMode('new')}>
                New paper received
              </button>
              {i.primaExpiresOn && !i.renewal && !i.jaSubmitted && (
                <button className="btn btn-sm" onClick={() => setMode('renew')}>
                  Renewal submitted
                </button>
              )}
              {i.ja?.expiresOn && i.ja.expiresOn !== i.primaExpiresOn && (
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
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Named label="Acknowledgement note">
        <input
          className="input"
          aria-label="Acknowledgement note"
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
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="grid-2">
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
      {mode === 'correct' && (
        <Named label="Correction reason">
          <input
            className="input"
            aria-label="Correction reason"
            placeholder="What was wrong (needed)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Named>
      )}
      <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required={needsCopy} />
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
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

function WorkersView({ workers }: { workers: Worker[] }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const text = q.trim().toLowerCase();
  const found =
    text.length >= 2
      ? workers.filter((w) => w.name.toLowerCase().includes(text) || w.staffNo.toLowerCase().includes(text)).slice(0, 30)
      : [];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Record a worker’s papers</h2>
      </div>
      <div style={{ padding: '0 12px 8px' }}>
        <input
          className="input"
          aria-label="Find a worker"
          placeholder="Type a name or staff number"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="list">
        {text.length < 2 && <div className="empty">{workers.length} foreign workers in Prima. Type at least 2 letters to find one.</div>}
        {text.length >= 2 && found.length === 0 && <div className="empty">Nobody matches.</div>}
        {found.map((w) => (
          <div key={w.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <button
              className="row"
              style={{ justifyContent: 'space-between', background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer' }}
              onClick={() => setOpen(open === w.id ? null : w.id)}
            >
              <span>
                <span style={{ fontWeight: 600 }}>{w.name}</span>
                <span className="muted small">
                  {' '}
                  · {w.staffNo} · {w.companyName} · {w.branch}
                </span>
              </span>
              {w.jaStatus && w.jaStatus !== 'active' && <Chip tone="warn">JA: {JA_STATUS[w.jaStatus] ?? w.jaStatus}</Chip>}
            </button>
            {open === w.id && w.papers.map((p) => <WorkerPaper key={p.paper} personId={w.id} p={p} />)}
          </div>
        ))}
      </div>
    </section>
  );
}

function WorkerPaper({ personId, p }: { personId: string; p: Worker['papers'][number] }) {
  const [mode, setMode] = useState<'new' | 'correct' | null>(null);
  const act = useAction();
  return (
    <div className="panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{p.label}</div>
          <div className="muted small">
            {p.expiresOn
              ? `${p.number || 'no number'} · issued ${p.issuedOn ? dateLabel(p.issuedOn) : '?'} · expires ${dateLabel(p.expiresOn)}`
              : 'Not on record in Prima'}
            {p.jaExpiresOn ? ` · JA app: ${dateLabel(p.jaExpiresOn)}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 4 }}>
          {p.source && (
            <Chip tone={SOURCE[p.source].tone} title={SOURCE[p.source].title}>
              {SOURCE[p.source].label}
            </Chip>
          )}
          {p.datesDiffer && <Chip tone="warn">Dates differ</Chip>}
          {!p.expiresOn && <Chip tone="unknown">Unknown</Chip>}
        </div>
      </div>
      {!mode && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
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
  );
}

function AlignView({ a, canWork, branches, note }: { a: Alignment; canWork: boolean; branches: FwmBoard['branches']; note: string }) {
  const late = a.feeds.filter((f) => f.state !== 'ok');
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>JA app feed by company</h2>
        </div>
        <div className="list">
          {late.length === 0 && <div className="empty">Every company’s JA foreign-worker feed is current.</div>}
          {late.map((f) => (
            <div key={f.companyId} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{f.companyName}</div>
                <div className="muted small">
                  {f.lastAt ? `Last delivery ${dateTimeLabel(f.lastAt)}` : 'Nothing received from the JA app yet'}
                </div>
              </div>
              <Chip tone="unknown">{f.state === 'none' ? 'No feed' : 'Feed late'}</Chip>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Dates differ ({a.datesDiffer.length})</h2>
        </div>
        {canWork && <UseJaForPassed rows={a.datesDiffer} />}
        <div className="list">
          {a.datesDiffer.length === 0 && <div className="empty">Prima and the JA app agree on every date they both hold.</div>}
          {a.datesDiffer.slice(0, 200).map((d) => (
            <div key={`${d.person.id}-${d.paper}`} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {d.person.name} · {d.label}
                </div>
                <div className="muted small">
                  {d.person.staffNo} · {d.person.companyName} · Prima {d.prima ? dateLabel(d.prima) : 'none'} · JA{' '}
                  {d.ja ? dateLabel(d.ja) : 'none'}
                </div>
              </div>
              {canWork && d.person.id && <UseJaButton personId={d.person.id} paper={d.paper} />}
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>In the JA app, not in Prima ({a.jaOnly.length})</h2>
        </div>
        <div className="list">
          {a.jaOnly.length === 0 && <div className="empty">Every worker the JA app sent is in Prima.</div>}
          {a.jaOnly.slice(0, 200).map((w) => (
            <JaOnlyRow key={w.recordId} w={w} canWork={canWork} branches={branches.filter((b) => b.companyId === w.companyId)} />
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>In Prima, missing from the JA app ({a.notInJa.length})</h2>
        </div>
        <div className="list">
          {a.notInJa.length === 0 && <div className="empty">None (only companies whose JA feed is current are checked).</div>}
          {a.notInJa.slice(0, 200).map((p) => (
            <div key={p.id ?? p.staffNo} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div className="muted small">
                  {p.staffNo} · {p.companyName}
                </div>
              </div>
              <Chip tone="warn">Ask JA</Chip>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>JA status needs a look ({a.statusDiffers.length})</h2>
        </div>
        <div className="list">
          {a.statusDiffers.length === 0 && (
            <div className="empty">No worker is on home leave, exiting, exited or absconded in the JA app.</div>
          )}
          {a.statusDiffers.slice(0, 200).map((p) => (
            <div key={p.id ?? p.staffNo} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div className="muted small">
                  {p.staffNo} · {p.companyName} · Prima: {p.primaStatus}
                </div>
              </div>
              <Chip tone={p.jaStatus === 'absconded' || p.jaStatus === 'exited' ? 'crit' : 'warn'}>
                JA: {JA_STATUS[p.jaStatus] ?? p.jaStatus}
              </Chip>
            </div>
          ))}
        </div>
        <p className="muted small" style={{ padding: '8px 12px' }}>
          Prima never changes a worker’s status from the JA app by itself. Check with the company and record the change in the worker’s
          file.
        </p>
      </section>
      <p className="muted small" style={{ padding: '8px 12px' }}>
        {note}
      </p>
    </>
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
    <div>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() => act.run(() => api.recordFwPaper(personId, paper, { mode: 'ja' }, []), 'The JA app date is now on record in Prima.')}
      >
        Use the JA date
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function JaOnlyRow({ w, canWork, branches }: { w: Alignment['jaOnly'][number]; canWork: boolean; branches: FwmBoard['branches'] }) {
  const [adding, setAdding] = useState(false);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [hiredOn, setHiredOn] = useState('');
  const [dob, setDob] = useState('');
  const act = useAction();
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{w.name}</div>
          <div className="muted small">
            {w.staffNo} · {w.companyName} · {w.nationality}
            {w.siteCode ? ` · site ${w.siteCode}` : ''} · received {dateTimeLabel(w.receivedAt)}
          </div>
        </div>
        <Chip tone={w.status === 'absconded' ? 'crit' : w.status === 'active' ? 'unknown' : 'warn'}>
          JA: {JA_STATUS[w.status] ?? w.status}
        </Chip>
      </div>
      {canWork && !adding && w.status !== 'absconded' && (
        <div>
          <button className="btn btn-sm" onClick={() => setAdding(true)}>
            Add to Prima
          </button>
        </div>
      )}
      {adding && (
        <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="grid-2">
            <label className="field">
              <span className="label">Branch</span>
              <select className="select" aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Hire date</span>
              <input className="input" type="date" aria-label="Hire date" value={hiredOn} onChange={(e) => setHiredOn(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Date of birth (passport)</span>
              <input className="input" type="date" aria-label="Date of birth" value={dob} onChange={(e) => setDob(e.target.value)} />
            </label>
          </div>
          <Help className="muted small">
            Name, staff number and paper dates come from the JA app. Record each paper from its copy afterwards.
          </Help>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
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
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {paper === 'PLKS_PERMIT' && (
        <div className="grid-2">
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
          <label className="field">
            <span className="label">Levy receipt or FWCMS reference</span>
            <input className="input" aria-label="Levy reference" value={levyRef} onChange={(e) => setLevyRef(e.target.value)} />
          </label>
        </div>
      )}
      <div className="grid-2">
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
      </div>
      <Named label="Renewal note">
        <input
          className="input"
          aria-label="Renewal note"
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Named>
      <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required />
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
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
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="grid-2">
        <label className="field">
          <span className="label">Task</span>
          <select className="select" aria-label="Task kind" value={kind} onChange={(e) => setKind(e.target.value as FwmTaskKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {FWM_TASK_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Due</span>
          <input className="input" type="date" aria-label="Due" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
      </div>
      <Named label="What the OM must do">
        <input
          className="input"
          aria-label="What the OM must do"
          placeholder="What the OM must get done"
          value={what}
          onChange={(e) => setWhat(e.target.value)}
        />
      </Named>
      <Named label="Place">
        <input
          className="input"
          aria-label="Place"
          placeholder="Where, such as the FOMEMA clinic"
          value={place}
          onChange={(e) => setPlace(e.target.value)}
        />
      </Named>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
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
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>
            {t.label} · {t.person?.name ?? ''}
          </div>
          <div className="muted small">
            {t.person?.staffNo} · {t.person?.companyName} · due {dateLabel(t.task.dueOn)}
            {t.task.place ? ` · ${t.task.place}` : ''}
          </div>
          <div className="small">{t.task.what}</div>
          <div className="muted small">
            From {t.task.createdBy} to {t.omName}
            {t.task.doneBy
              ? ` · done by ${t.task.doneBy}, ${dateTimeLabel(t.task.doneAt!)}${t.task.doneNote ? `: ${t.task.doneNote}` : ''}`
              : ''}
            {t.task.reviewNote ? ` · FWM: ${t.task.reviewNote}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {t.overdue && <Chip tone="crit">Overdue</Chip>}
          <Chip tone={s.tone}>{s.label}</Chip>
        </div>
      </div>
      {t.task.status === 'accepted' && docs.data && <DocList docs={docs.data} />}
      {!mode && (t.canDo || t.canReview) && (
        <div>
          <button className="btn btn-sm" onClick={() => setMode(t.canDo ? 'done' : 'review')}>
            {t.canDo ? 'Done, send proof' : 'Check the proof'}
          </button>
        </div>
      )}
      {mode === 'done' && (
        <>
          <ProofPicker site={null} refText="FWM" items={proof} onChange={setProof} documentsOnly required />
          <Named label="Done note">
            <input className="input" aria-label="Done note" placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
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
        </>
      )}
      {mode === 'review' && (
        <>
          {docs.data ? <DocList docs={docs.data} /> : <Loading what="proof" />}
          {reasonRequired && (
            <div className="muted small">
              You are checking in place of FWM: give the reason (a short one is fine). The FWM Manager, Deputy and the officer who sent it
              are told.
            </div>
          )}
          <Named label="Review note">
            <input
              className="input"
              aria-label="Review note"
              placeholder={reasonRequired ? 'Reason (needed to accept or send back)' : 'Comment (needed to accept or send back)'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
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
        </>
      )}
    </div>
  );
}
