import { Help } from '../help';
import { WatchWordsPanel } from './WatchWords';
import { Named } from '../named';
import { useState } from 'react';
import { PoliceHelpPanel } from './PoliceHelp';
import { api, type Cms, type CmsSettingsPatch, type CmsVisits } from '../api';
import { useApp } from '../App';
import { ATTENDANCE_ISSUE_LABEL, CMS_SERVICE_KINDS, type AttendanceIssueView } from '@prima/core';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, hhmm, useAction, useLoad, type Tone } from '../ui';
import { AlertState, FollowUpDrawer } from './FollowUp';
import { RecordButton } from './RecordForm';
import { CmsDevicesTab } from './SiteDispatch';
import { GuardPhonesBoard } from './GuardPhoneOffice';
import { parseCsv } from './JaSwitch';
import { mapColumns } from './JaUploads';
import { Kpis } from '../kpis';

type Tab =
  | 'now'
  | 'emergencies'
  | 'devices'
  | 'sites'
  | 'visits'
  | 'roster'
  | 'phones'
  | 'guardphones'
  | 'settings'
  | 'duties'
  | 'staff'
  | 'commissioning';

const TABS: { id: Tab; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'emergencies', label: 'Emergencies and incidents' },
  { id: 'devices', label: 'Site devices' },
  { id: 'sites', label: 'Sites' },
  { id: 'visits', label: 'Officer visits' },
  { id: 'phones', label: 'Phone desk' },
  { id: 'guardphones', label: 'Guard phones' },
  { id: 'roster', label: 'Roster' },
  { id: 'settings', label: 'Settings' },
  { id: 'duties', label: 'What CMS does' },
  { id: 'staff', label: 'Staff' },
  { id: 'commissioning', label: 'Commissioning' },
];

const POST: Record<Cms['staff'][number]['posts'][number], string> = {
  HEAD_CONTROL: 'Head Control',
  MONITOR_OFFICER: 'Monitor Officer',
};

const SEAT: Record<Cms['roster'][number]['seats'][number]['state'], { label: string; tone: Tone }> = {
  on_duty: { label: 'On duty', tone: 'ok' },
  awaiting: { label: 'Starting', tone: 'info' },
  no_show: { label: 'Not clocked in', tone: 'crit' },
  uncovered: { label: 'Nobody rostered', tone: 'crit' },
  later: { label: 'Rostered', tone: 'neutral' },
  done: { label: 'Done', tone: 'neutral' },
};

const DUTY: Record<Cms['duties'][number]['status'], { label: string; tone: Tone }> = {
  in_app: { label: 'In the app', tone: 'ok' },
  mock_feed: { label: 'In the app, feed not connected', tone: 'info' },
  planned: { label: 'Planned', tone: 'neutral' },
  off: { label: 'Off by policy', tone: 'unknown' },
};

/**
 * CMS management (Fauzan, 25 Oct 2026). Arms Control sets the roster and the CMS parameters; every
 * shift has 1 Head Control and 1 Monitor Officer. CMS is also the focal point for every company's
 * IP phones. CMS monitors and escalates; each company still decides (V13 s.2).
 */
export function CmsView() {
  const [tab, setTab] = useState<Tab>('now');
  const { data, error } = useLoad(() => api.cms(), []);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="CMS" />
      </div>
    );
  const t = data.tiles;
  const o = data.ops.tiles;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>CMS command centre</h1>
          <Help>
            The 24-hour centre that watches every site of every company: guards' attendance and patrols, CCTV linked from sites, emergencies
            and incidents, arms out of the vault and vault watch, and every company's IP phones. Each shift has at least{' '}
            {data.minimum.headControl} Head Control and {data.minimum.monitorOfficers} Monitor Officer. Arms Control sets the roster and the
            settings. CMS monitors and escalates; the company decides.
          </Help>
        </div>
      </div>
      {/* Watch words (idea 6, 12 Dec 2026): new text with a listed word, until CMS marks it seen. */}
      <WatchWordsPanel />
      <Kpis>
        <Kpi
          label="Emergencies not acknowledged"
          value={o.alarmsNotAcked}
          tone={o.alarmsLate ? 'crit' : o.alarmsNotAcked ? 'warn' : 'ok'}
          note={`Acknowledge within ${data.settings.alarmAckSec} s`}
        />
        <Kpi
          label="Guards on post now"
          value={`${o.guardsOnDuty} of ${o.guardsExpected}`}
          tone={o.noShow + o.uncovered ? 'crit' : o.late ? 'warn' : 'ok'}
          note={`${o.noShow} not clocked in, ${o.uncovered} posts empty`}
        />
        <Kpi
          label="Patrols missed"
          value={o.patrolMissedSites}
          tone={o.patrolMissedSites ? 'warn' : 'ok'}
          note="Sites with a checkpoint not tapped in time"
        />
        <Kpi
          label="Open incidents"
          value={o.incidentsOpen}
          tone={o.p1Open ? 'crit' : o.incidentsOpen ? 'warn' : 'ok'}
          note={`${o.p1Open} P1`}
        />
        <Kpi
          label="CCTV live"
          value={`${o.cctvLive} of ${o.sites}`}
          tone={o.cctvFaults ? 'crit' : 'ok'}
          note={`${o.cctvFaults} faults, ${o.notLinked} sites not linked`}
        />
        <Kpi
          label="CMS on shift"
          value={`${t.onShiftNow} of ${t.seatsNow}`}
          tone={t.seatsNow && t.onShiftNow === t.seatsNow ? 'ok' : 'crit'}
          note={`${t.rosterGaps} empty seats ahead`}
        />
        <Kpi
          label="To call back"
          value={t.awaitingCallback}
          tone={t.lateCallbacks ? 'crit' : t.awaitingCallback ? 'warn' : 'ok'}
          note={`${t.lateCallbacks} late`}
        />
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="CMS sections">
        {/* Leaders who watch CMS do not run the desk: Commissioning is a desk tool (workflow check, 12 Dec 2026). */}
        {TABS.filter((x) => x.id !== 'commissioning' || data.canDesk).map((x) => (
          <button key={x.id} role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}>
            {x.label}
            {x.id === 'now' && data.alerts.length > 0 && <span className="tab-count">{data.alerts.length}</span>}
            {x.id === 'phones' && t.awaitingCallback > 0 && <span className="tab-count">{t.awaitingCallback}</span>}
            {x.id === 'emergencies' && o.alarmsNotAcked > 0 && <span className="tab-count">{o.alarmsNotAcked}</span>}
          </button>
        ))}
      </div>
      {tab === 'now' && <Now data={data} />}
      {/* CMS monitors police help requests (Fauzan, 3 Nov 2026: Arms Control coordinates, company authorises, CMS monitors). */}
      {tab === 'now' && <PoliceHelpPanel />}
      {tab === 'emergencies' && <Emergencies data={data} />}
      {tab === 'devices' && <CmsDevicesTab />}
      {tab === 'sites' && (
        <>
          <AttendanceAlertsPanel data={data} />
          <Sites data={data} />
        </>
      )}
      {tab === 'visits' && (
        <>
          <OfficerVisits />
          {data.canDesk && <PrimaHomeGateOpenings />}
        </>
      )}
      {tab === 'roster' && <RosterTab data={data} />}
      {tab === 'phones' && <Phones data={data} />}
      {tab === 'guardphones' && <GuardPhonesBoard />}
      {tab === 'settings' && <Settings data={data} />}
      {tab === 'duties' && <Duties data={data} />}
      {tab === 'staff' && <Staff data={data} />}
      {tab === 'staff' && data.canManage && <CmsOvertimePanel />}
      {tab === 'commissioning' && <Commissioning />}
    </div>
  );
}

function Now({ data }: { data: Cms }) {
  const c = data.current;
  // In the last hour of a shift, the handover to the next shift is shown too.
  const next = data.roster.find((r) => !r.live && !r.done && Date.parse(r.start) - Date.parse(data.now) <= 60 * 60_000) ?? null;
  return (
    <>
      <MyDesk data={data} />
      <section className="panel">
        <div className="panel-head">
          <h2>On shift now</h2>
          {c && (
            <span className="muted small">
              {dateLabel(c.date)} {hhmm(c.start)}–{hhmm(c.end)}
            </span>
          )}
        </div>
        <div className="list">
          {!c && <div className="empty">No shift is planned for now. Plan the roster.</div>}
          {c?.seats.map((s) => (
            <div key={s.shift.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{s.shift.staffName ?? 'Nobody rostered'}</div>
                <div className="muted small">
                  {POST[s.shift.post]}
                  {s.shift.clockIn ? ` · in ${hhmm(s.shift.clockIn)}` : ''}
                </div>
              </div>
              <Chip tone={SEAT[s.state].tone}>{SEAT[s.state].label}</Chip>
            </div>
          ))}
          {c?.handover && <HandoverView h={c.handover} />}
          {next?.handover && <HandoverView h={next.handover} title={`Handover to the ${hhmm(next.start)} shift`} />}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>To act on</h2>
          <span className="muted small">Most urgent first. Arms alerts are on the Arms control board.</span>
        </div>
        <div className="list">
          {data.alerts.length === 0 && <div className="empty">Nothing to act on.</div>}
          {data.alerts.map((a, i) => (
            <div key={i} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{a.title}</div>
                <div className="muted small">{a.detail}</div>
              </div>
              <Chip tone={a.tone}>{a.kind}</Chip>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

type Handover = NonNullable<Cms['roster'][number]['handover']>;

/** The two steps of a shift handover, as everyone on the board sees them. */
function HandoverView({ h, title = 'Shift handover' }: { h: Handover; title?: string }) {
  const out = h.outgoing?.written ?? null;
  const tone: Tone = h.disputed ? 'crit' : h.at ? 'ok' : 'warn';
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        <Chip tone={tone}>{h.disputed ? 'Not agreed' : h.at ? 'Taken' : 'Open'}</Chip>
      </div>
      <div className="small">
        <span className="muted">1. Handed over by: </span>
        {out
          ? `${out.by} at ${hhmm(out.at)}${out.via === 'cms_app' ? ' (CMS desk)' : ''}: ${out.note}`
          : h.outgoing
            ? `${h.outgoing.name} has not written it yet`
            : 'No Head Control on the shift before'}
      </div>
      {out && out.openItems.length > 0 && (
        <ul className="small" style={{ margin: '0 0 0 18px', padding: 0 }}>
          {out.openItems.slice(0, 12).map((i) => (
            <li key={i.kind + i.ref}>{i.label}</li>
          ))}
          {out.openItems.length > 12 && <li>and {out.openItems.length - 12} more</li>}
        </ul>
      )}
      {out && out.openItems.length === 0 && <div className="muted small">Nothing open on the board when it was written.</div>}
      <div className="small">
        <span className="muted">2. Taken by: </span>
        {h.at
          ? `${h.takenBy} at ${hhmm(h.at)}${h.via === 'cms_app' ? ' (CMS desk)' : ''}: ${h.note}`
          : `${h.takenBy ?? 'Head Control'} has not taken it yet`}
      </div>
    </div>
  );
}

/**
 * The signed-in CMS officer's own seats: clock in, write the handover at the end of the shift (Head Control), take
 * the handover at the start of the next one, and clock out. Each action is checked again on the server.
 */
function MyDesk({ data }: { data: Cms }) {
  const { run, busy, error } = useAction();
  const [text, setText] = useState<Record<string, string>>({});
  const nowMs = Date.parse(data.now);
  const mine = data.roster
    .flatMap((r) => r.seats.filter((s) => s.mine).map((s) => ({ r, s })))
    .filter(({ r }) => Date.parse(r.start) - nowMs < 60 * 60_000 || r.live);
  if (!data.canDesk || mine.length === 0) return null;
  const val = (k: string) => text[k] ?? '';
  const set = (k: string, v: string) => setText({ ...text, [k]: v });
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>My seat</h2>
        <span className="muted small">Head Control stays on the desk until the next Head Control takes the handover.</span>
      </div>
      <ErrorNotice error={error} />
      <div className="list">
        {mine.map(({ r, s }) => {
          const sh = s.shift;
          const hc = sh.post === 'HEAD_CONTROL';
          const endMs = Date.parse(r.end);
          const startMs = Date.parse(r.start);
          const canIn = !sh.clockIn && nowMs >= startMs - 30 * 60_000 && nowMs < endMs;
          const onDesk = !!sh.clockIn && !sh.clockOut;
          const writeOut = hc && onDesk && !r.handoverOut && nowMs >= endMs - 60 * 60_000;
          const take = hc && !!sh.clockIn && r.handover && !r.handover.at;
          const early = nowMs < endMs - data.restRules.earlyGraceMin * 60_000;
          const k = sh.id;
          return (
            <div key={k} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {POST[sh.post]} · {dateLabel(r.date)} {hhmm(r.start)}–{hhmm(r.end)}
                  </div>
                  <div className="muted small">
                    {sh.clockIn ? `In ${hhmm(sh.clockIn)}` : 'Not clocked in'}
                    {sh.clockOut ? ` · out ${hhmm(sh.clockOut)}` : ''}
                  </div>
                </div>
                <Chip tone={SEAT[s.state].tone}>{SEAT[s.state].label}</Chip>
              </div>
              {canIn && (
                <div>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => run(() => api.cmsSeatClockIn(sh.id), 'Clocked in')}
                  >
                    Clock in
                  </button>
                </div>
              )}
              {take && (
                <>
                  <div className="small" style={{ fontWeight: 600 }}>
                    Take the handover
                  </div>
                  <HandoverView h={r.handover!} />
                  <Named label="Handover taken, note">
                    <textarea
                      className="textarea"
                      aria-label="Handover taken, note"
                      placeholder="What you checked and what is still open, or the part you do not agree with"
                      value={val(k + ':in')}
                      onChange={(e) => set(k + ':in', e.target.value)}
                    />
                  </Named>
                  <div className="row">
                    <button
                      className="btn btn-primary btn-sm btn-decide-yes"
                      disabled={busy}
                      onClick={() => run(() => api.recordCmsHandover(sh.id, val(k + ':in'), true), 'Handover taken')}
                    >
                      Agree and take over
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => api.recordCmsHandover(sh.id, val(k + ':in'), false),
                          'Handover taken as not agreed. Arms Control is told.',
                        )
                      }
                    >
                      Take over, not agreed
                    </button>
                  </div>
                </>
              )}
              {writeOut && (
                <>
                  <div className="small" style={{ fontWeight: 600 }}>
                    Write the handover for the next Head Control
                  </div>
                  <div className="muted small">Open alarms, false alarms to review and calls to return are added from the board.</div>
                  <Named label="Handover for the next shift">
                    <textarea
                      className="textarea"
                      aria-label="Handover for the next shift"
                      placeholder="Arms still out, alarms open, calls to return, anything to watch"
                      value={val(k + ':out')}
                      onChange={(e) => set(k + ':out', e.target.value)}
                    />
                  </Named>
                  <div>
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => run(() => api.giveCmsHandover(sh.id, val(k + ':out')), 'Handover written')}
                    >
                      Write handover
                    </button>
                  </div>
                </>
              )}
              {hc && r.handoverOut && (
                <div className="muted small">
                  Handover written at {hhmm(r.handoverOut.at)}. Wait for the next Head Control to take it, then clock out.
                </div>
              )}
              {onDesk && (
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  {early && (
                    <Named label="Why you are leaving early">
                      <input
                        className="input"
                        aria-label="Why you are leaving early"
                        placeholder="Leaving before the shift ends: why"
                        value={val(k + ':outnote')}
                        onChange={(e) => set(k + ':outnote', e.target.value)}
                      />
                    </Named>
                  )}
                  <button
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => run(() => api.cmsSeatClockOut(sh.id, val(k + ':outnote')), 'Clocked out')}
                  >
                    Clock out
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const CMS_ROSTER_COLUMNS = ['date', 'start', 'post', 'seat', 'staff'];

/**
 * B4 (Fauzan, 23 Nov 2026): upload a CMS roster from Excel saved as CSV. One line per seat: date (YYYY-MM-DD), start
 * (08:00), post (HC or MO), seat (1, 2; empty means 1) and staff (name or staff id). Plan the days first; every line
 * goes through the same checks as the roster screen and refused lines come back with the reason.
 */
function CmsRosterUpload() {
  const { run, busy, error } = useAction();
  const [file, setFile] = useState<{ name: string; rows: Record<string, string>[] } | null>(null);
  const [result, setResult] = useState<{ assigned: number; rejected: { line: number; staff: string; reason: string }[] } | null>(null);
  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(CMS_ROSTER_COLUMNS.join(',') + '\n')}`;
  return (
    <div style={{ padding: '10px 16px 0' }}>
      <strong>Upload roster</strong>
      <div className="muted small">
        Excel saved as CSV, columns {CMS_ROSTER_COLUMNS.join(', ')} (post HC or MO; seat empty means 1; staff by name or staff id). Plan the
        days first.{' '}
        <a href={template} download="cms-roster-template.csv">
          Template
        </a>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        <input
          className="input"
          type="file"
          accept=".csv,text/csv"
          aria-label="CMS roster file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setResult(null);
            setFile(f ? { name: f.name, rows: mapColumns(parseCsv(await f.text()), CMS_ROSTER_COLUMNS) } : null);
          }}
        />
        <button
          className="btn btn-sm btn-primary"
          disabled={busy || !file}
          onClick={async () => {
            const r = await run(() => api.uploadCmsRoster({ fileName: file!.name, rows: file!.rows }), 'Roster uploaded');
            if (r) setResult(r);
          }}
        >
          Upload roster
        </button>
      </div>
      {file && (
        <div className="muted small">
          {file.rows.length} line(s) read from {file.name}.
        </div>
      )}
      <ErrorNotice error={error} />
      {result && (
        <div className="small" style={{ marginTop: 6 }}>
          {result.assigned} seat(s) set.{' '}
          {result.rejected.length > 0 && (
            <ul style={{ margin: '4px 0' }}>
              {result.rejected.map((x) => (
                <li key={x.line}>
                  Line {x.line} {x.staff}: {x.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function RosterTab({ data }: { data: Cms }) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const { run, busy, error } = useAction();
  const active = data.staff.filter((s) => s.active);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Roster</h2>
        <div className="row">
          <span className="muted small">Planned to {data.tiles.plannedTo ? dateLabel(data.tiles.plannedTo) : '–'}</span>
          {data.canManage && (
            <button
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => run(() => api.planCmsRoster(7), 'Next week added. Put someone on each seat.')}
            >
              Plan next week
            </button>
          )}
        </div>
      </div>
      <ErrorNotice error={error} />
      {data.canManage && <CmsRosterUpload />}
      <Help className="muted small" style={{ padding: '10px 16px 0' }}>
        {data.settings.shiftPattern === '2x12' ? 'Two 12-hour shifts' : 'Three 8-hour shifts'} from {data.settings.firstShiftStart}, with{' '}
        {data.settings.headControlPerShift} Head Control and {data.settings.monitorOfficersPerShift} Monitor Officer
        {data.settings.monitorOfficersPerShift === 1 ? '' : 's'}. Nobody works more than {data.restRules.maxHours} hours in a row, everyone
        has at least {data.restRules.minRestHours} hours' rest between stretches (Arms Control setting) and a rest day after{' '}
        {data.restRules.maxDaysInRow} days in a row, and nobody is put on a seat during approved leave.
      </Help>
      <div className="list">
        {data.roster.map((r) => (
          <div key={r.start} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <div style={{ fontWeight: 600 }}>
                {dateLabel(r.date)} {hhmm(r.start)}–{hhmm(r.end)}
              </div>
              <Chip tone={r.short.headControl + r.short.monitorOfficers ? 'crit' : r.live ? 'info' : 'ok'}>
                {r.short.headControl + r.short.monitorOfficers
                  ? `${r.short.headControl + r.short.monitorOfficers} empty`
                  : r.live
                    ? 'Now'
                    : 'Full'}
              </Chip>
            </div>
            {r.seats.map((s) => {
              const can = data.canManage && !r.done && (s.state === 'uncovered' || s.state === 'later' || s.state === 'no_show');
              const who = active.filter((p) => p.posts.includes(s.shift.post));
              return (
                <div key={s.shift.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <div className="small">
                    <span className="muted">{POST[s.shift.post]}:</span>{' '}
                    {s.shift.staffName ?? <span style={{ color: 'var(--crit)' }}>nobody</span>}
                    {s.state === 'no_show' ? <span style={{ color: 'var(--crit)' }}> · not clocked in</span> : null}
                    {s.shift.replacementOf ? (
                      <span className="muted"> · replacement for the rest of the shift ({s.shift.replacementReason})</span>
                    ) : null}
                    {s.shift.clockOut && !s.shift.replacementOf ? <span className="muted"> · left {hhmm(s.shift.clockOut)}</span> : null}
                    {s.shift.released?.length ? (
                      <span className="muted">
                        {' '}
                        · taken off: {s.shift.released[s.shift.released.length - 1].name} (
                        {s.shift.released[s.shift.released.length - 1].reason})
                      </span>
                    ) : null}
                  </div>
                  {data.canManage && s.shift.staffName && !s.shift.clockIn && !r.done && (
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                      <Named label={`Why take ${s.shift.staffName} off ${s.shift.id}`}>
                        <input
                          className="input"
                          aria-label={`Why take ${s.shift.staffName} off ${s.shift.id}`}
                          placeholder="Sick, leave, emergency…"
                          value={why[s.shift.id] ?? ''}
                          onChange={(e) => setWhy({ ...why, [s.shift.id]: e.target.value })}
                        />
                      </Named>
                      <button
                        className="btn btn-sm"
                        disabled={busy || (why[s.shift.id] ?? '').trim().length < 3}
                        onClick={() =>
                          run(() => api.releaseCmsSeat(s.shift.id, why[s.shift.id] ?? ''), 'Taken off the seat. Put someone else on it.')
                        }
                      >
                        Take off
                      </button>
                    </div>
                  )}
                  {data.canManage &&
                    !r.done &&
                    !!s.shift.clockIn &&
                    !!s.shift.clockOut &&
                    Date.parse(s.shift.end) - Date.now() > 15 * 60_000 && (
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <Named label={`Replacement for ${s.shift.id}`}>
                          <select
                            className="select"
                            aria-label={`Replacement for ${s.shift.id}`}
                            value={pick[`r:${s.shift.id}`] ?? ''}
                            onChange={(e) => setPick({ ...pick, [`r:${s.shift.id}`]: e.target.value })}
                          >
                            <option value="">Replacement…</option>
                            {who.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </Named>
                        <Named label={`Why a replacement for ${s.shift.id}`}>
                          <input
                            className="input"
                            aria-label={`Why a replacement for ${s.shift.id}`}
                            placeholder="Why (sick, emergency…)"
                            value={why[`r:${s.shift.id}`] ?? ''}
                            onChange={(e) => setWhy({ ...why, [`r:${s.shift.id}`]: e.target.value })}
                          />
                        </Named>
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={busy || !pick[`r:${s.shift.id}`] || (why[`r:${s.shift.id}`] ?? '').trim().length < 3}
                          onClick={() =>
                            run(
                              () => api.replaceCmsSeat(s.shift.id, pick[`r:${s.shift.id}`], why[`r:${s.shift.id}`] ?? ''),
                              'Replacement on the seat for the rest of the shift.',
                            )
                          }
                        >
                          Replace for the rest
                        </button>
                      </div>
                    )}
                  {can && (
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                      <Named label={`Who sits ${POST[s.shift.post]} ${s.shift.id}`}>
                        <select
                          className="select"
                          aria-label={`Who sits ${POST[s.shift.post]} ${s.shift.id}`}
                          value={pick[s.shift.id] ?? ''}
                          onChange={(e) => setPick({ ...pick, [s.shift.id]: e.target.value })}
                        >
                          <option value="">{s.shift.staffName ? 'Replace…' : 'Choose…'}</option>
                          {who.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </Named>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={busy || !pick[s.shift.id]}
                        onClick={() =>
                          run(
                            () => api.assignCmsShift(s.shift.id, pick[s.shift.id]),
                            `${who.find((p) => p.id === pick[s.shift.id])?.name ?? 'Staff member'} is on the seat`,
                          )
                        }
                      >
                        Set
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

const ISSUE: Record<NonNullable<Cms['extensions'][number]['issue']>, { label: string; tone: Tone }> = {
  not_forwarding: { label: 'Not forwarding to CMS', tone: 'warn' },
  offline: { label: 'Offline', tone: 'crit' },
  unknown: { label: 'Not confirmed', tone: 'unknown' },
  ring_mismatch: { label: 'Ring time differs', tone: 'warn' },
};

function Phones({ data }: { data: Cms }) {
  const { run, busy, error } = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>Call back</h2>
          <span className="muted small">
            Calls forwarded to CMS that nobody answered. Call back within {data.settings.callbackWithinMin} minutes.
          </span>
        </div>
        <ErrorNotice error={error} />
        <div className="list">
          {data.callbacks.length === 0 && <div className="empty">No calls waiting.</div>}
          {data.callbacks.map((c) => (
            <div key={c.call.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              <div
                className="row"
                style={{
                  justifyContent: 'space-between',
                  flexWrap: 'nowrap',
                  alignItems: 'flex-start',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {c.call.caller} · {hhmm(c.call.at)}
                  </div>
                  <div className="muted small">
                    {c.extLabel} · {c.companyName}
                  </div>
                </div>
                <Chip tone={c.late ? 'crit' : 'warn'}>{c.waited} min</Chip>
              </div>
              {data.canDesk && (
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <Named label={`Call-back note ${c.call.id}`}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      aria-label={`Call-back note ${c.call.id}`}
                      placeholder="What they needed, passed to whom"
                      value={notes[c.call.id] ?? ''}
                      onChange={(e) => setNotes({ ...notes, [c.call.id]: e.target.value })}
                    />
                  </Named>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={() => run(() => api.logCallback(c.call.id, notes[c.call.id] ?? ''), 'Call-back recorded')}
                  >
                    Called back
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Today by company</h2>
          <span className="muted small">{data.tiles.companiesWithoutPhones} companies have no phones linked yet: Unknown</span>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th className="num">Calls</th>
                <th className="num">To CMS</th>
                <th className="num">CMS answered</th>
                <th className="num">Missed</th>
                <th className="num hide-sm">Phones</th>
              </tr>
            </thead>
            <tbody>
              {data.phoneByCompany.map((p) => (
                <tr key={p.company.id}>
                  <td>{p.company.name}</td>
                  <td className="num">{p.calls}</td>
                  <td className="num">{p.forwarded}</td>
                  <td className="num">{p.cmsAnswered}</td>
                  <td className="num" style={p.awaitingCallback ? { color: 'var(--crit)', fontWeight: 600 } : undefined}>
                    {p.missed}
                  </td>
                  <td className="num hide-sm">
                    {p.extensions}
                    {p.extensionIssues ? ` (${p.extensionIssues} problem${p.extensionIssues === 1 ? '' : 's'})` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Company extensions</h2>
          <span className="muted small">
            Forward to CMS after {data.settings.forwardAfterSec} seconds of ringing; set in each phone system
          </span>
          <RecordButton kind="phoneExtension" label="Add extension" />
        </div>
        <div className="list">
          {data.extensions.map((x) => (
            <div key={x.ext.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {x.ext.label} · ext {x.ext.ext}
                </div>
                <div className="muted small">
                  {x.ext.forwardToCms ? `Forwards after ${x.ext.forwardAfterSec ?? '?'} s` : 'Does not forward'} · {x.ext.status}
                  {x.ext.lastSeenAt ? `, seen ${hhmm(x.ext.lastSeenAt)}` : ''}
                </div>
                <div className="small">{x.companyName}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Chip tone={x.issue ? ISSUE[x.issue].tone : 'ok'}>{x.issue ? ISSUE[x.issue].label : 'OK'}</Chip>
                <RecordButton kind="phoneExtension" id={x.ext.id} />
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Calls today</h2>
          <span className="muted small">Latest first, from the phone system's call records</span>
        </div>
        <div className="list">
          {data.calls.map((c) => (
            <div key={c.call.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {hhmm(c.call.at)} · {c.call.caller}
                </div>
                <div className="muted small">
                  {c.extLabel} · {c.companyName}
                </div>
                {c.call.answeredBy && <div className="muted small">Answered at CMS by {c.call.answeredBy}</div>}
                {c.call.callbackAt && (
                  <div className="muted small">
                    Called back {hhmm(c.call.callbackAt)}
                    {c.call.callbackBy ? ` by ${c.call.callbackBy}` : ''}
                  </div>
                )}
              </div>
              <Chip
                tone={
                  c.call.outcome === 'answered'
                    ? 'neutral'
                    : c.call.outcome === 'forwarded_answered'
                      ? 'ok'
                      : c.call.callbackAt
                        ? 'neutral'
                        : 'crit'
                }
              >
                {c.call.outcome === 'answered'
                  ? `Answered ${c.call.answerSec} s`
                  : c.call.outcome === 'forwarded_answered'
                    ? `CMS ${c.call.answerSec} s`
                    : c.call.callbackAt
                      ? 'Missed, called back'
                      : 'Missed'}
              </Chip>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

type NumKey =
  | 'headControlPerShift'
  | 'monitorOfficersPerShift'
  | 'clockInGraceMin'
  | 'handoverWithinMin'
  | 'vaultWatchCheckMin'
  | 'forwardAfterSec'
  | 'answerTargetSec'
  | 'callbackWithinMin'
  | 'alarmAckSec'
  | 'minRestHours';

const NUM_FIELDS: { key: NumKey; label: string; help: string }[] = [
  {
    key: 'headControlPerShift',
    label: 'Head Control per shift',
    help: 'At least 1',
  },
  {
    key: 'minRestHours',
    label: 'Rest between shifts, hours',
    help: 'Least rest between one stretch of work and the next. HR can view it.',
  },
  {
    key: 'monitorOfficersPerShift',
    label: 'Monitor Officers per shift',
    help: 'At least 1',
  },
  {
    key: 'clockInGraceMin',
    label: 'Clock-in grace, minutes',
    help: 'After this a seat counts as a no-show',
  },
  {
    key: 'handoverWithinMin',
    label: 'Handover within, minutes',
    help: 'From the start of the shift',
  },
  {
    key: 'vaultWatchCheckMin',
    label: 'Vault watch check-in, minutes',
    help: 'Each vault watch checks in with CMS this often',
  },
  {
    key: 'forwardAfterSec',
    label: 'Forward to CMS after, seconds',
    help: 'Ring time at the company extension',
  },
  {
    key: 'answerTargetSec',
    label: 'CMS answers within, seconds',
    help: 'After the call reaches CMS',
  },
  {
    key: 'callbackWithinMin',
    label: 'Call back within, minutes',
    help: 'For a forwarded call nobody answered',
  },
  {
    key: 'alarmAckSec',
    label: 'Acknowledge alarms within, seconds',
    help: 'Guard SOS, panic, intrusion and fire',
  },
];

function Settings({ data }: { data: Cms }) {
  const s = data.settings;
  const [form, setForm] = useState<CmsSettingsPatch>({});
  const { run, busy, error } = useAction();
  const val = <K extends keyof CmsSettingsPatch>(k: K) => (form[k] ?? s[k as keyof typeof s]) as NonNullable<CmsSettingsPatch[K]>;
  const dirty = Object.keys(form).length > 0;
  const off = !data.canManage;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>CMS settings</h2>
        <span className="muted small">
          {s.updatedAt ? `Last changed ${dateLabel(s.updatedAt.slice(0, 10))} ${hhmm(s.updatedAt)} by ${s.updatedBy}` : 'Default settings'}
        </span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {off && <div className="notice">Only Arms Control can change these.</div>}
        <ErrorNotice error={error} />
        <div className="grid-2">
          <label className="field">
            <span className="small">Shift pattern</span>
            <select
              className="select"
              disabled={off}
              value={val('shiftPattern')}
              onChange={(e) =>
                setForm({
                  ...form,
                  shiftPattern: e.target.value as '2x12' | '3x8',
                })
              }
            >
              <option value="2x12">Two 12-hour shifts</option>
              <option value="3x8">Three 8-hour shifts</option>
            </select>
          </label>
          <label className="field">
            <span className="small">First shift starts</span>
            <input
              className="input"
              disabled={off}
              type="time"
              step={1800}
              value={val('firstShiftStart')}
              onChange={(e) => setForm({ ...form, firstShiftStart: e.target.value })}
            />
          </label>
          {NUM_FIELDS.map((f) => (
            <label key={f.key} className="field">
              <span className="small">{f.label}</span>
              <input
                className="input"
                disabled={off}
                type="number"
                min={data.limits[f.key].min}
                max={data.limits[f.key].max}
                value={val(f.key)}
                onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
              />
              <span className="muted small">
                {f.help} ({data.limits[f.key].min} to {data.limits[f.key].max})
              </span>
            </label>
          ))}
        </div>
        <Help className="muted small">
          A change to the shift pattern or staffing applies from tomorrow's first shift. Seats that no longer fit are cancelled and listed
          in the audit trail so they can be rostered again. The ring time is set in each company's phone system; CMS flags any extension
          that differs.
        </Help>
        {!off && (
          <div className="row">
            <button
              className="btn btn-primary"
              disabled={busy || !dirty}
              onClick={async () => {
                const r = (await run(() => api.updateCmsSettings(form), 'CMS settings saved')) as { changes: string[] } | undefined;
                if (r) setForm({});
              }}
            >
              Save settings
            </button>
            {dirty && (
              <button className="btn" onClick={() => setForm({})}>
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const VISIT_STATE: Record<CmsVisits['rows'][number]['state'], { label: string; tone: Tone }> = {
  missed: { label: 'Missed', tone: 'crit' },
  due: { label: 'Due now', tone: 'warn' },
  late: { label: 'Late', tone: 'warn' },
  upcoming: { label: 'To come', tone: 'info' },
  done: { label: 'Done', tone: 'ok' },
};

/**
 * Patrol officer visits on today's routes against the site visits they started (Fauzan, 2 Dec 2026: "Built"; rule
 * CMS-VISIT-WATCH). CMS calls the officer and the OM who published the route about a missed visit; it changes nothing.
 */
/** Prima Home gate openings at the companies CMS watches (rule GATE-OPEN-CONSENT). CMS watches; the company decides. */
function PrimaHomeGateOpenings() {
  const { data, error } = useLoad(() => api.cmsGateOpenings(), []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="gate openings" />;
  return (
    <section className="panel" data-cms-gate-openings>
      <div className="panel-head">
        <h2>Prima Home gate openings</h2>
        <span className="muted small">
          {data.installed ? `${data.companiesOn} companies have confirmed signed consent` : 'Not switched on yet'}
        </span>
      </div>
      <div className="list">
        {data.rows.length === 0 && <div className="empty">No requests from Prima Home.</div>}
        {data.rows.map((x) => (
          <div key={x.id} className="list-item">
            <div>
              <div>
                {x.gate} at {x.siteName} · {x.companyName}
              </div>
              <div className="muted small">
                {x.receivedAt.slice(0, 16).replace('T', ' ')} · {x.askedBy} · visit {x.visitRef} · {x.why}
              </div>
            </div>
            <Chip tone={x.decision === 'allowed' ? 'ok' : 'warn'}>{x.decision === 'allowed' ? 'Allowed' : 'Refused'}</Chip>
          </div>
        ))}
      </div>
    </section>
  );
}

function OfficerVisits() {
  const { data, error } = useLoad(() => api.cmsVisits(), []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="officer visits" />;
  const c = data.counts;
  return (
    <section className="panel" data-cms-visits>
      <div className="panel-head">
        <h2>Officer visits today</h2>
        <span className="muted small">
          Each visit on the routes the OMs published, against the site visit the officer started in Prima. A visit is missed{' '}
          {data.rule.value.graceMin} minutes after its planned end. Call the officer and the OM; CMS changes nothing.
        </span>
      </div>
      <p className="small">
        {c.planned} planned for {c.officers} officer{c.officers === 1 ? '' : 's'}: {c.done} done, {c.late} late, {c.due} due now, {c.missed}{' '}
        missed, {c.upcoming} to come. {c.offPlan} visit{c.offPlan === 1 ? '' : 's'} off the plan.
      </p>
      {data.rows.length === 0 ? (
        <p className="muted">No officer route is published for today.</p>
      ) : (
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Planned</th>
                <th>Officer</th>
                <th>Site</th>
                <th>State</th>
                <th>Checked in</th>
                <th>Route by</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.taskId}>
                  <td>
                    {hhmm(r.start)}–{hhmm(r.end)}
                  </td>
                  <td>{r.officerName}</td>
                  <td>
                    {r.siteName}
                    <div className="muted small">{r.companyName}</div>
                  </td>
                  <td>
                    <Chip tone={VISIT_STATE[r.state].tone}>{VISIT_STATE[r.state].label}</Chip>
                  </td>
                  <td>{r.visit ? `${hhmm(r.visit.startedAt)} · ${r.visit.distanceM} m from the site` : '—'}</td>
                  <td>{r.publishedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.offPlan.length > 0 && (
        <>
          <h3>Visits off the plan</h3>
          <div className="list">
            {data.offPlan.map((v) => (
              <div key={v.id} className="list-item">
                <div>
                  {v.siteName} <span className="muted small">{v.companyName}</span>
                </div>
                <span className="small">{hhmm(v.startedAt)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Duties({ data }: { data: Cms }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>What CMS does</h2>
        <span className="muted small">Not shown as done until it works at a site.</span>
      </div>
      <div className="list">
        {data.duties.map((d, i) => (
          <div key={i} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{d.duty}</div>
            </div>
            <Chip tone={DUTY[d.status].tone}>{DUTY[d.status].label}</Chip>
          </div>
        ))}
      </div>
    </section>
  );
}

function Staff({ data }: { data: Cms }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>CMS staff</h2>
        <span className="muted small">Head Control staff can also sit as Monitor Officer</span>
        <RecordButton kind="cmsStaff" label="Add CMS staff" />
      </div>
      <div className="list">
        {data.staff.map((p) => (
          <div key={p.id} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{p.name}</div>
              <div className="muted small">
                {p.posts.map((x) => POST[x]).join(', ')} · console ext {p.ext}
              </div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <Chip tone={p.linked ? 'ok' : 'warn'}>{p.linked ? 'Prima account linked' : 'No Prima account: cannot clock in'}</Chip>
              <Chip tone={p.active ? 'ok' : 'neutral'}>{p.active ? 'Active' : 'Inactive'}</Chip>
              <RecordButton kind="cmsStaff" id={p.id} />
            </div>
          </div>
        ))}
      </div>
      {data.hours && (
        <>
          <div className="panel-head">
            <h2>Hours this month</h2>
            <span className="muted small">From clock-in to clock-out. This is the hours record for HR, not a payslip.</span>
          </div>
          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Seats</th>
                  <th>Worked</th>
                  <th>Hours</th>
                  <th>Late in</th>
                  <th>Left early</th>
                  <th>No clock-out</th>
                  <th>Missed</th>
                  <th>Taken off</th>
                </tr>
              </thead>
              <tbody>
                {data.hours.map((h) => (
                  <tr key={h.staffId}>
                    <td>{h.name}</td>
                    <td>{h.seats}</td>
                    <td>{h.worked}</td>
                    <td>{h.hours}</td>
                    <td>{h.late}</td>
                    <td>{h.early}</td>
                    <td>{h.noClockOut}</td>
                    <td>{h.missed}</td>
                    <td>{h.takenOff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

const ALARM: Record<Cms['ops']['alarms'][number]['alarm']['kind'], string> = {
  GUARD_SOS: 'Guard SOS',
  PANIC: 'Panic button',
  INTRUSION: 'Intrusion alarm',
  FIRE: 'Fire alarm',
  CAMERA_TAMPER: 'Camera tamper',
  LINK_LOST: 'Site link lost',
  AI_CCTV: 'AI on CCTV',
  AI_SENSOR: 'AI on sensor',
  VEHICLE_WATCH: 'Vehicle on watch at gate',
  CMS_EVENT: 'CMS event',
};

const secs = (n: number) => (n < 120 ? `${n} s` : n < 7200 ? `${Math.floor(n / 60)} min` : `${Math.floor(n / 3600)} h`);

function Emergencies({ data }: { data: Cms }) {
  const { run, busy, error } = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const { setCompanyId, go } = useApp();
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>Emergencies and alarms</h2>
          <span className="muted small">
            Guard SOS, panic, intrusion, fire, camera tamper. Acknowledge within {data.settings.alarmAckSec} s, check, then close.
          </span>
        </div>
        <ErrorNotice error={error} />
        <div className="list">
          {data.ops.alarms.length === 0 && <div className="empty">No alarms today.</div>}
          {data.ops.alarms.map((a) => {
            const x = a.alarm;
            const tone: Tone =
              x.status === 'new'
                ? a.late
                  ? 'crit'
                  : 'warn'
                : x.status === 'acknowledged'
                  ? 'info'
                  : x.verdict === 'real'
                    ? 'crit'
                    : 'neutral';
            const label =
              x.status === 'new'
                ? `Waiting ${secs(a.waitedSec)}`
                : x.status === 'acknowledged'
                  ? 'Being checked'
                  : x.verdict === 'real'
                    ? 'Real, incident opened'
                    : 'False alarm';
            return (
              <div
                key={x.id}
                className="list-item"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 6,
                }}
              >
                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'nowrap',
                    alignItems: 'flex-start',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {ALARM[x.kind]} · {hhmm(x.at)}
                    </div>
                    <div className="muted small">
                      {a.siteName} · {x.source}
                    </div>
                    {x.ackAt && (
                      <div className="muted small">
                        Acknowledged by {x.ackBy} after {secs(a.ackSec ?? 0)}
                        {a.late && x.status !== 'new' ? ' (late)' : ''}
                      </div>
                    )}
                    {x.note && <div className="muted small">{x.note}</div>}
                    <div className="small">{a.companyName}</div>
                  </div>
                  <Chip tone={tone}>{label}</Chip>
                </div>
                {data.canDesk && x.status === 'new' && (
                  <div>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => run(() => api.acknowledgeAlarm(x.id), 'Acknowledged. Check the camera and call the guard.')}
                    >
                      Acknowledge
                    </button>
                  </div>
                )}
                {data.canDesk && x.status === 'acknowledged' && (
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Named label={`What was checked ${x.id}`}>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 180 }}
                        aria-label={`What was checked ${x.id}`}
                        placeholder="What was checked: camera, guard, call"
                        value={notes[x.id] ?? ''}
                        onChange={(e) => setNotes({ ...notes, [x.id]: e.target.value })}
                      />
                    </Named>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={busy}
                      onClick={() => run(() => api.closeAlarm(x.id, 'real', notes[x.id] ?? ''), 'Incident opened for the company')}
                    >
                      Real: open incident
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => run(() => api.closeAlarm(x.id, 'false', notes[x.id] ?? ''), 'Recorded as a false alarm')}
                    >
                      False alarm
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
      {data.ops.falseToReview.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>False alarms for Head Control to review</h2>
            <span className="muted small">Another person checks every false alarm. Not agreeing opens the incident for the company.</span>
          </div>
          <div className="list">
            {data.ops.falseToReview.map((f) => (
              <div
                key={f.alarm.id}
                className="list-item"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 6,
                }}
              >
                <div style={{ fontWeight: 600 }}>
                  {ALARM[f.alarm.kind]} · {hhmm(f.alarm.at)} · {f.siteName}
                </div>
                <div className="muted small">
                  Closed as false by {f.alarm.closedBy ?? 'CMS'}
                  {f.alarm.note ? `: ${f.alarm.note}` : ''}
                </div>
                {data.canDesk && (
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Named label={`Review note ${f.alarm.id}`}>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 180 }}
                        aria-label={`Review note ${f.alarm.id}`}
                        placeholder="What you checked (always needed; a short note is fine)"
                        value={notes[f.alarm.id] ?? ''}
                        onChange={(e) => setNotes({ ...notes, [f.alarm.id]: e.target.value })}
                      />
                    </Named>
                    <button
                      className="btn btn-sm btn-decide-yes"
                      disabled={busy || !(notes[f.alarm.id] ?? '').trim()}
                      onClick={() => run(() => api.reviewFalseAlarm(f.alarm.id, true, notes[f.alarm.id] ?? ''), 'Agreed: false alarm.')}
                    >
                      Agree, false
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => api.reviewFalseAlarm(f.alarm.id, false, notes[f.alarm.id] ?? ''),
                          'It was real: incident opened for the company.',
                        )
                      }
                    >
                      It was real
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h2>Open incidents at sites</h2>
          <span className="muted small">The company decides the response and closes the case; CMS follows it</span>
        </div>
        <div className="list">
          {data.ops.incidents.length === 0 && <div className="empty">No open incidents.</div>}
          {data.ops.incidents.map((k) => (
            <button
              key={k.case.id}
              className="list-item"
              disabled={!data.canManage}
              onClick={() => {
                if (!data.canManage) return;
                setCompanyId(k.case.companyId);
                go({ view: 'cases', caseId: k.case.id });
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  {k.case.severity} {k.case.title}
                </div>
                <div className="muted small">
                  {k.case.ref} · {k.siteName} · opened {hhmm(k.case.openedAt)} · {k.case.status}
                </div>
                <div className="small">{k.companyName}</div>
              </div>
              <Chip
                tone={
                  k.case.sla === 'breached' ? 'crit' : k.case.severity === 'P1' ? 'crit' : k.case.severity === 'P2' ? 'warn' : 'neutral'
                }
              >
                {k.case.sla === 'breached' ? 'Response late' : k.case.sla === 'met' ? 'Responded' : 'Clock running'}
              </Chip>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

const MONITORING: Record<Cms['ops']['sites'][number]['monitoring'], { label: string; tone: Tone }> = {
  live: { label: 'CCTV live', tone: 'ok' },
  partial: { label: 'CCTV partial', tone: 'warn' },
  offline: { label: 'CCTV offline', tone: 'crit' },
  not_linked: { label: 'Not linked', tone: 'unknown' },
};

const CONTACT_ROLE: Record<string, string> = {
  site_supervisor: 'Site supervisor',
  company_manager: 'Company manager',
  regional_om: 'Regional OM',
};

/**
 * Masterplan §191: CMS operators verify each call-out contact with a test call; Arms Control accepts the service once
 * every contact is verified and the sites are linked. The company records the signed scope and the client's acceptance.
 */
function Commissioning() {
  const { data, error } = useLoad(() => api.cmsCommissioning(), []);
  const act = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="commissioning" />;
  const key = (id: string, i: number | 'accept') => `${id}:${i}`;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Commissioning: signed CMS service per contract</h2>
        <span className="muted small">
          Verify each contact by a test call and record a test of each signed service at each site. CCTV and alarm tests are checked against
          Prima&apos;s records; attendance and patrol run in the JA app, so the operator attests them. Accepting needs all of these.
        </span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <ErrorNotice error={act.error} />
        {data.rows.length === 0 && <p className="muted">No contract has a signed CMS scope yet.</p>}
        {data.rows.map((r) => {
          const svc = r.service;
          return (
            <div key={r.contractId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              <div
                className="row"
                style={{
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 6,
                }}
              >
                <b>
                  {r.ref} · {r.clientName} · {r.companyName}
                </b>
                <Chip tone={r.gaps.length ? 'warn' : 'ok'}>{r.gaps.length ? `${r.gaps.length} to do` : 'Commissioned'}</Chip>
              </div>
              <div className="muted small">
                Scope v{svc.version}, signed {dateLabel(svc.signedOn)} by {svc.clientSignatory} (ref {svc.signedRef}).{' '}
                {r.siteNames.map((x) => `${x.name} ${x.from}-${x.to}`).join('; ')}
              </div>
              {svc.contacts.map((c, i) => (
                <div key={i} className="row small" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ minWidth: 220 }}>
                    {CONTACT_ROLE[c.role]}: {c.name}
                  </span>
                  {c.verifiedAt ? (
                    <Chip tone="ok">Verified by {c.verifiedBy}</Chip>
                  ) : c.userId === data.userId ? (
                    <span className="muted">Another operator verifies your number</span>
                  ) : (
                    <>
                      <Named label={`How ${c.name} was verified`}>
                        <input
                          className="input"
                          aria-label={`How ${c.name} was verified`}
                          placeholder="Test call answered, number confirmed"
                          value={notes[key(r.contractId, i)] ?? ''}
                          onChange={(e) =>
                            setNotes({
                              ...notes,
                              [key(r.contractId, i)]: e.target.value,
                            })
                          }
                        />
                      </Named>
                      <button
                        className="btn btn-sm"
                        disabled={act.busy}
                        onClick={() =>
                          act.run(
                            () => api.verifyCmsContact(r.contractId, i, svc.version, notes[key(r.contractId, i)] ?? ''),
                            'Contact verified.',
                          )
                        }
                      >
                        Mark verified
                      </button>
                    </>
                  )}
                </div>
              ))}
              {svc.services.flatMap((service) =>
                r.siteNames.map((site) => {
                  const done = (svc.tests ?? []).find((t) => t.service === service && t.siteId === site.siteId);
                  const k = `${r.contractId}:test:${service}:${site.siteId}`;
                  return (
                    <div key={k} className="row small" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span style={{ minWidth: 220 }}>
                        Test: {CMS_SERVICE_KINDS[service]}, {site.name}
                      </span>
                      {done ? (
                        <Chip tone={done.basis === 'prima_record' ? 'ok' : 'warn'}>
                          {done.basis === 'prima_record' ? `Checked in Prima, by ${done.by}` : `Operator attested, by ${done.by}`}
                        </Chip>
                      ) : (
                        <>
                          <Named label={`Test of ${CMS_SERVICE_KINDS[service]} at ${site.name}`}>
                            <input
                              className="input"
                              aria-label={`Test of ${CMS_SERVICE_KINDS[service]} at ${site.name}`}
                              placeholder="What was tested and what CMS saw"
                              value={notes[k] ?? ''}
                              onChange={(e) => setNotes({ ...notes, [k]: e.target.value })}
                            />
                          </Named>
                          <button
                            className="btn btn-sm"
                            disabled={act.busy}
                            onClick={() =>
                              act.run(
                                () => api.recordCmsTest(r.contractId, svc.version, service, site.siteId, notes[k] ?? ''),
                                'Test recorded.',
                              )
                            }
                          >
                            Record test
                          </button>
                        </>
                      )}
                    </div>
                  );
                }),
              )}
              {r.gaps.length > 0 && (
                <ul className="small" style={{ margin: 0 }}>
                  {r.gaps.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              )}
              {data.canAccept && !svc.operatorAcceptance && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <Named label="Reason for accepting">
                    <input
                      className="input"
                      aria-label="Reason for accepting"
                      placeholder="Reason for accepting for CMS"
                      value={notes[key(r.contractId, 'accept')] ?? ''}
                      onChange={(e) =>
                        setNotes({
                          ...notes,
                          [key(r.contractId, 'accept')]: e.target.value,
                        })
                      }
                    />
                  </Named>
                  <button
                    className="btn btn-sm btn-decide-yes"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(
                        () =>
                          api.acceptCmsService(r.contractId, 'operator', svc.version, { note: notes[key(r.contractId, 'accept')] ?? '' }),
                        'Accepted for CMS.',
                      )
                    }
                  >
                    Accept for CMS
                  </button>
                </div>
              )}
              {svc.operatorAcceptance && (
                <div className="small">
                  Accepted for CMS by {svc.operatorAcceptance.by}.{' '}
                  {svc.clientAcceptance
                    ? `Client accepted (${svc.clientAcceptance.clientName}, ref ${svc.clientAcceptance.ref}).`
                    : "Waiting for the company to record the client's acceptance."}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const kpiTime = (sec: number | null) => (sec === null ? '-' : sec < 120 ? `${sec} s` : `${Math.round(sec / 6) / 10} min`);

/** Masterplan §195: how fast alarms are acknowledged, and how much of the linked site equipment CMS can actually see. */
function CmsResponseKpis({ k }: { k: Cms['ops']['kpis'] }) {
  const cov = k.coverage;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Response and coverage, last 24 hours</h2>
        <span className="muted small">Target: acknowledge within {k.targetSec} s (CMS setting). Unknown is never counted as online.</span>
      </div>
      <div className="panel-body">
        <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
          <span>Alarms: {k.all.alarms}</span>
          <span>Acknowledge, median: {kpiTime(k.all.ackMedianSec)}</span>
          <span>90% within: {kpiTime(k.all.ackP90Sec)}</span>
          <span style={k.all.ackOverTarget ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>
            Over target: {k.all.ackOverTarget}
          </span>
          <span style={k.all.waitingOverTarget ? { color: 'var(--crit)', fontWeight: 600 } : undefined}>
            Waiting over target now: {k.all.waitingOverTarget}
          </span>
          <span>
            False alarms: {k.all.falseAlarms}
            {k.all.falseRatePct === null ? '' : ` (${k.all.falseRatePct}%)`}
          </span>
        </div>
        <p className="small" style={{ marginBottom: 0 }}>
          Linked systems: {cov.online} online, {cov.offline} offline, <b>{cov.unknown} unknown</b>
          {cov.unknownPct === null ? '' : ` (${cov.unknownPct}%)`} of {cov.linkedSystems}. Sites not linked to CMS: {cov.sitesNotLinked}.
        </p>
        <Help className="small" style={{ marginBottom: 0 }}>
          Contracted monitoring: {k.contracted.contractedMin} min signed, {k.contracted.reachableMin} min with CMS evidence a linked system
          was up, {k.contracted.downMin} min down, <b>{k.contracted.unknownMin} min unknown</b>
          {k.contracted.reachablePct === null ? '' : ` (${k.contracted.reachablePct}% of signed minutes)`}.
          {k.contracted.contractsWithoutScope > 0 &&
            ` ${k.contracted.contractsWithoutScope} live or mobilising contract(s) have no signed CMS scope.`}
        </Help>
        <Help className="muted small" style={{ marginBottom: 0 }}>
          These counts are each system&apos;s last reported status and Prima&apos;s own alarm records. Contracted minutes count as up only
          while the CMS app&apos;s reports (sent every 5 minutes, each good for 15) show a linked system up; time with no report is unknown.
          None of this shows guards on post, or that recordings are complete and intact.
        </Help>
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th className="num">Alarms</th>
              <th className="num">Acknowledge, median</th>
              <th className="num">Over target</th>
              <th className="num">Waiting now</th>
              <th className="num">False rate</th>
              <th className="num">Systems unknown</th>
              <th className="num">Sites not linked</th>
            </tr>
          </thead>
          <tbody>
            {k.byCompany.map((c) => (
              <tr key={c.companyId}>
                <td>{c.companyName}</td>
                <td className="num">{c.alarms}</td>
                <td className="num">{kpiTime(c.ackMedianSec)}</td>
                <td className="num">{c.ackOverTarget}</td>
                <td className="num">{c.waitingOverTarget}</td>
                <td className="num">{c.falseRatePct === null ? '-' : `${c.falseRatePct}%`}</td>
                <td className="num">
                  {c.coverage.unknown} of {c.coverage.linkedSystems}
                </td>
                <td className="num">{c.coverage.sitesNotLinked}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Sites({ data }: { data: Cms }) {
  const [all, setAll] = useState(false);
  const [company, setCompany] = useState('');
  const rows = data.ops.sites.filter((s) => (all || s.worst !== 'ok') && (!company || s.companyId === company));
  const companies = [...new Map(data.ops.sites.map((s) => [s.companyId, s.companyName])).entries()];
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>By company, now</h2>
          <span className="muted small">{data.ops.tiles.companiesWithoutSites} companies have no site data yet: Unknown</span>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th className="num">Not clocked in</th>
                <th className="num">Posts empty</th>
                <th className="num">Patrols missed</th>
              </tr>
            </thead>
            <tbody>
              {data.ops.byCompany.map((c) => (
                <tr key={c.companyId}>
                  <td>{c.companyName}</td>
                  <td className="num" style={c.noShow ? { color: 'var(--crit)', fontWeight: 600 } : undefined}>
                    {c.noShow}
                  </td>
                  <td className="num" style={c.uncovered ? { color: 'var(--crit)', fontWeight: 600 } : undefined}>
                    {c.uncovered}
                  </td>
                  <td className="num">{c.patrolMissedSites}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <CmsResponseKpis k={data.ops.kpis} />
      <section className="panel">
        <div className="panel-head">
          <h2>Sites</h2>
          <div className="row">
            <Named label="Company">
              <select className="select" aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)}>
                <option value="">All companies</option>
                {companies.map(([id, n]) => (
                  <option key={id} value={id}>
                    {n}
                  </option>
                ))}
              </select>
            </Named>
            <div className="seg">
              <button aria-pressed={!all} onClick={() => setAll(false)}>
                Needs attention
              </button>
              <button aria-pressed={all} onClick={() => setAll(true)}>
                All {data.ops.tiles.sites}
              </button>
            </div>
          </div>
        </div>
        <div className="list">
          {rows.length === 0 && <div className="empty">Every site is fine.</div>}
          {rows.map((s) => {
            const m = MONITORING[s.monitoring];
            const cctv = s.cctv;
            return (
              <div
                key={s.site.id}
                className="list-item"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 4,
                }}
              >
                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'nowrap',
                    alignItems: 'flex-start',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{s.site.name}</div>
                    <div className="muted small">
                      {s.site.code} · {s.site.client} · {s.site.risk} risk
                      {s.site.armed ? ' · armed' : ''}
                    </div>
                    <div className="small">{s.companyName}</div>
                  </div>
                  <Chip tone={s.worst === 'crit' ? 'crit' : s.worst === 'warn' ? 'warn' : 'ok'}>
                    {s.worst === 'ok' ? 'Fine' : s.worst === 'crit' ? 'Act now' : 'Check'}
                  </Chip>
                </div>
                <div className="small">
                  <span className="muted">Attendance:</span>{' '}
                  {s.manning.expected === 0 ? (
                    'no shift now'
                  ) : (
                    <>
                      {s.manning.onDuty} of {s.manning.expected} on post
                      {s.manning.late ? `, ${s.manning.late} late` : ''}
                      {s.manning.noShow ? <span style={{ color: 'var(--crit)' }}>, {s.manning.noShow} not clocked in</span> : null}
                      {s.manning.uncovered ? <span style={{ color: 'var(--crit)' }}>, {s.manning.uncovered} post empty</span> : null}
                    </>
                  )}
                </div>
                <div className="small">
                  <span className="muted">Patrol:</span>{' '}
                  {s.patrolMissed.length ? (
                    <span style={{ color: 'var(--warn)' }}>
                      {s.patrolMissed.join(', ')} not tapped in {s.patrolIntervalMin} min
                    </span>
                  ) : s.manning.onDuty ? (
                    'on time'
                  ) : (
                    'no guard on post'
                  )}
                </div>
                <div className="row small" style={{ gap: 6 }}>
                  <Chip tone={m.tone}>{m.label}</Chip>
                  {cctv?.linked && cctv.cameras !== null && (
                    <span className="muted">
                      {cctv.camerasOnline ?? 0}/{cctv.cameras} cameras
                      {cctv.status === 'not_recording' ? ', not recording' : ''}
                    </span>
                  )}
                  {s.alarmPanel && <span className="muted">· alarm panel {s.alarmPanel.status}</span>}
                  {s.openAlarms > 0 && <Chip tone="crit">{s.openAlarms} alarm open</Chip>}
                  {s.openIncidents > 0 && <Chip tone="crit">{s.openIncidents} incident</Chip>}
                </div>
                <div className="row small" style={{ gap: 6 }}>
                  {cctv && <RecordButton kind="siteSystem" id={cctv.id} label="Edit CCTV" />}
                  {s.alarmPanel && <RecordButton kind="siteSystem" id={s.alarmPanel.id} label="Edit alarm panel" />}
                  <RecordButton kind="siteSystem" companyId={s.site.companyId} label="Add CCTV or alarm" />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

/** Attendance alerts going to each company's PIC (Shahirah, 25 Oct 2026). CMS can call the guard; the company does the rest. */
function AttendanceAlertsPanel({ data }: { data: Cms }) {
  const [open, setOpen] = useState<AttendanceIssueView | null>(null);
  const items = data.attendanceAlerts;
  return (
    <section className="panel" aria-label="Attendance alerts">
      <div className="panel-head">
        <h2>Attendance alerts to the PIC</h2>
        <span className="muted small">
          Repeating every {data.attendanceRepeatMin} min until acted on. CMS may call the guard; the company sends the replacement.
        </span>
      </div>
      <div className="list">
        {items.length === 0 && <div className="empty">No attendance alerts running.</div>}
        {items.slice(0, 40).map((i) => (
          <button key={i.key} className="list-item" onClick={() => setOpen(i)}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {ATTENDANCE_ISSUE_LABEL[i.issue]}: {i.personName ?? i.postName}
              </div>
              <div className="muted small">
                {i.siteName} · {i.companyName} · PIC {i.pic.name}
              </div>
            </div>
            <AlertState i={i} every={data.attendanceRepeatMin} />
          </button>
        ))}
      </div>
      {open && (
        <FollowUpDrawer
          i={open}
          canFollowUp={false}
          canDiscipline={false}
          canReplace={false}
          canDesk={data.canDesk}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

// C12 (Fauzan, 11 Nov 2026): overtime on CMS seats goes into the staff payroll once Arms Control approves the month.
function CmsOvertimePanel() {
  const last = (() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })();
  const [period, setPeriod] = useState(last);
  const { data, error, reload } = useLoad(() => api.cmsOvertime(period), [period]);
  const [why, setWhy] = useState<Record<string, string>>({});
  const act = useAction();
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>CMS overtime</h2>
        <Named label="Month">
          <input className="input" type="month" aria-label="Month" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Named>
      </div>
      {error && <ErrorNotice error={error} />}
      {!data && !error && <Loading what="CMS overtime" />}
      {data && (
        <>
          <p className="muted small">{data.rule}</p>
          {data.rows.length === 0 && <p className="muted small">No overtime on CMS seats this month.</p>}
          <div className="list">
            {data.rows.map((r) => (
              <div key={r.staffId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{r.name}</strong>
                  <span>
                    {r.hours} hours on {r.seats} seat{r.seats === 1 ? '' : 's'}
                  </span>
                </div>
                {r.approved ? (
                  <div className="small">
                    Approved by {r.approved.by}: {r.approved.reason}
                  </div>
                ) : !r.linked ? (
                  <div className="muted small">Link this person to their Prima account first.</div>
                ) : r.canApprove ? (
                  <div className="row" style={{ gap: 6 }}>
                    <Named label="Why">
                      <input
                        className="input"
                        aria-label="Why"
                        placeholder="Why (needed)"
                        value={why[r.staffId] ?? ''}
                        onChange={(e) => setWhy({ ...why, [r.staffId]: e.target.value })}
                      />
                    </Named>
                    <button
                      className="btn btn-sm btn-decide-yes"
                      disabled={act.busy || (why[r.staffId] ?? '').trim().length < 3}
                      onClick={() =>
                        act
                          .run(
                            () => api.approveCmsOvertime({ period, staffId: r.staffId, reason: why[r.staffId] ?? '' }),
                            'Overtime approved.',
                          )
                          .then((x) => x !== undefined && reload())
                      }
                    >
                      Approve
                    </button>
                  </div>
                ) : (
                  <div className="muted small">Someone else approves this.</div>
                )}
              </div>
            ))}
          </div>
          <ErrorNotice error={act.error} />
        </>
      )}
    </section>
  );
}
