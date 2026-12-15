import { Help } from '../help';
import { Named } from '../named';
import { useMemo, useState } from 'react';
import { myt } from '@prima/core';
import { api, type Meetings } from '../api';
import { useApp } from '../App';
import { ToolboxPanel } from './Toolbox';
import { GroupMonthlyPanel } from './GroupMonthly';
import { saveFile } from '../save';
import { tr, useLang } from '../i18n';
import { Chip, notify, Drawer, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, hhmm, useAction, useLoad, type Tone } from '../ui';
import { Kpis } from '../kpis';
import { takeScreenTab } from '../screenTarget';

type Row = Meetings['rows'][number];
type Deadline = Meetings['deadlines'][number];
type Person = Meetings['people'][number];
type Section = NonNullable<Meetings['sections']>[number];

const KIND: Record<Deadline['kind'], { label: string; tone: Tone }> = {
  meeting: { label: 'Meeting', tone: 'info' },
  action: { label: 'Action', tone: 'warn' },
  tender: { label: 'Tender', tone: 'neutral' },
  report: { label: 'Report', tone: 'neutral' },
};

const MEETING_KIND = {
  board: 'Board',
  management: 'Management',
  operations: 'Operations',
  department: 'Department',
  client: 'Client',
  toolbox: 'Toolbox talk',
  other: 'Other',
} as const;
const REPEAT = {
  '': 'One time',
  weekly: 'Every week',
  fortnightly: 'Every 2 weeks',
  monthly: 'Every month',
  quarterly: 'Every quarter',
  yearly: 'Every year',
} as const;

const ANSWER: Record<'yes' | 'no' | 'maybe', [Tone, string]> = {
  yes: ['ok', 'Attending'],
  no: ['crit', 'Not attending'],
  maybe: ['warn', 'Not sure'],
};

const SECTION_STATE: Record<Section['state'], [Tone, string]> = {
  held: ['ok', 'Held, minutes in'],
  minutes_due: ['warn', 'Held, minutes due'],
  scheduled: ['info', 'Set, coming up'],
  none: ['neutral', 'Not set'],
};

/** Calendar file Outlook opens; production syncs with the Outlook calendar through Microsoft 365. */
function icsFor(items: Deadline[]): string {
  const stamp = (t: string) =>
    new Date(t)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Prima Secure App//Director Office//EN', 'CALSCALE:GREGORIAN'];
  items.forEach((d, i) => {
    lines.push('BEGIN:VEVENT', `UID:prima-${d.kind}-${d.date}-${i}@prima-secure-app`, `DTSTAMP:${stamp(new Date().toISOString())}`);
    if (d.start && d.end) lines.push(`DTSTART:${stamp(d.start)}`, `DTEND:${stamp(d.end)}`);
    else lines.push(`DTSTART;VALUE=DATE:${d.date.replace(/-/g, '')}`);
    lines.push(
      `SUMMARY:${esc(`${KIND[d.kind].label}: ${d.title}`)}`,
      `DESCRIPTION:${esc(d.detail)}`,
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(d.title)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

async function download(items: Deadline[], name: string) {
  const problem = await saveFile(name, new Blob([icsFor(items)], { type: 'text/calendar' }));
  if (problem) notify(problem);
}

const monthLabel = (d = new Date()) => d.toLocaleDateString('en-MY', { month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });

type Draft = {
  sectionKey?: string;
  seriesKey?: string;
  companyId?: string | null;
  title?: string;
  agenda?: string;
  kind?: keyof typeof MEETING_KIND;
  invite?: string[];
  group?: boolean;
};
type PlanRow = Meetings['plan'][number];

const EVERY: Record<PlanRow['every'], string> = {
  fortnight: 'Every two weeks',
  month: 'Every month',
  bimonth: 'Every two months',
  quarter: 'Every quarter',
  year: 'Once a year',
};

/** Meetings across the group: invitations, agenda, pre-brief, minutes, action items and every deadline (Fauzan, 25 Oct and 5 Nov 2026). */
export function MeetingsView() {
  const { lang } = useLang();
  const { data, error } = useLoad(() => api.meetings(), []);
  const [tab, setTab] = useState<'calendar' | 'meetings' | 'mine' | 'plan' | 'sections' | 'toolbox' | 'monthly'>(
    () => takeScreenTab<'calendar' | 'meetings' | 'mine' | 'plan' | 'sections' | 'toolbox' | 'monthly'>('meetings') ?? 'meetings',
  );
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState<Draft | null>(null);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="meetings" />
      </div>
    );
  const row = data.rows.find((r) => r.meeting.id === open);
  const toCheck = data.rows.filter((r) => r.canCheck).length;
  const noMinutes = data.rows.filter((r) => r.minutesLateDays > 0).length;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Meetings</h1>
          <Help>
            Invitations, agenda, pre-briefing checklist, minutes and action items, and the dates that matter: meetings, actions, tender
            closing dates and reports due.
          </Help>
        </div>
        {data.canSchedule && (
          <button className="btn btn-primary" onClick={() => setCreating({})}>
            New meeting
          </button>
        )}
      </div>
      <Kpis>
        <Kpi label="Invitations to answer" value={data.toAnswer} tone={data.toAnswer ? 'warn' : 'ok'} />
        <Kpi
          label="My action items"
          value={data.myActions.length}
          tone={data.myActions.some((a) => a.overdue) ? 'crit' : data.myActions.length ? 'warn' : 'ok'}
        />
        <Kpi label="Action items overdue" value={data.overdueActions.length} tone={data.overdueActions.length ? 'crit' : 'ok'} />
        <Kpi label="Held, minutes late" value={noMinutes} tone={noMinutes ? 'warn' : 'ok'} />
        <Kpi label="Within 24 hours, pre-brief not done" value={data.prepNotReady} tone={data.prepNotReady ? 'crit' : 'ok'} />
        {data.doa && <Kpi label="Summaries to check" value={toCheck} tone={toCheck ? 'warn' : 'ok'} />}
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="Meetings sections">
        <button role="tab" aria-selected={tab === 'meetings'} onClick={() => setTab('meetings')}>
          Meetings and minutes
        </button>
        <button role="tab" aria-selected={tab === 'plan'} onClick={() => setTab('plan')}>
          Regular meetings
        </button>
        <button role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>
          My action items
        </button>
        {data.sections && (
          <button role="tab" aria-selected={tab === 'sections'} onClick={() => setTab('sections')}>
            Monthly operations
          </button>
        )}
        <button role="tab" aria-selected={tab === 'toolbox'} onClick={() => setTab('toolbox')}>
          Toolbox
        </button>
        <button role="tab" aria-selected={tab === 'monthly'} onClick={() => setTab('monthly')}>
          Mesyuarat bulanan JA Group
        </button>
        <button role="tab" aria-selected={tab === 'calendar'} onClick={() => setTab('calendar')}>
          Calendar
        </button>
      </div>
      {tab === 'toolbox' && <ToolboxPanel meetings={data.rows.map((r) => r.meeting)} />}
      {tab === 'monthly' && <GroupMonthlyPanel />}
      {tab === 'calendar' && <Calendar data={data} />}
      {tab === 'meetings' && (
        <section className="panel">
          <div className="list">
            {data.rows.length === 0 && <div className="empty">No meetings yet.</div>}
            {data.rows.map((r) => (
              <button key={r.meeting.id} className="list-item list-button" onClick={() => setOpen(r.meeting.id)}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{r.meeting.title}</div>
                  <div className="muted small">
                    {dateLabel(r.meeting.start.slice(0, 10))} {hhmm(r.meeting.start)} · {r.sectionLabel ?? r.companyName} ·{' '}
                    {MEETING_KIND[r.meeting.kind]}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                  <MeetingChip r={r} />
                  {r.myInvite && r.meeting.status === 'scheduled' && !r.myInvite.answer && <Chip tone="warn">Answer the invitation</Chip>}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
      {tab === 'mine' && <MyActions data={data} onOpen={setOpen} />}
      {tab === 'plan' && (
        <Plan
          plan={data.plan}
          onOpen={setOpen}
          onSet={(p) =>
            setCreating({
              seriesKey: p.seriesKey,
              companyId: p.companyId,
              group: !p.companyId,
              kind: p.kind,
              title: `${p.title} (${p.period})`,
              agenda: p.agenda.map((a, i) => `${i + 1}. ${tr(a, lang)}`).join('\n'),
              invite: p.inviteeIds,
            })
          }
        />
      )}
      {tab === 'sections' && data.sections && (
        <Sections
          companies={data.companyMeetings}
          sections={data.sections}
          canSet={data.canSetSection}
          rule={data.sectionRule}
          onOpen={setOpen}
          onSet={(s) =>
            setCreating({
              sectionKey: s.key,
              kind: 'operations',
              group: true,
              title: `Mesyuarat Operasi Bulanan: ${s.label}`,
              agenda: data.sectionRule.agenda.map((a, i) => `${i + 1}. ${a}`).join('\n'),
              invite: s.heads,
            })
          }
        />
      )}
      {row && <MeetingDrawer r={row} people={data.people} onClose={() => setOpen(null)} />}
      {creating && <MeetingForm doa={data.doa} people={data.people} draft={creating} onClose={() => setCreating(null)} />}
    </div>
  );
}

function Calendar({ data }: { data: Meetings }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Next 60 days</h3>
        <button className="btn btn-sm" disabled={!data.deadlines.length} onClick={() => download(data.deadlines, 'prima-deadlines.ics')}>
          Add all to Outlook
        </button>
      </div>
      <div className="list">
        {data.deadlines.length === 0 && <div className="empty">Nothing in the next 60 days.</div>}
        {data.deadlines.map((d, i) => (
          <div key={i} className="list-item" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{d.title}</div>
              <div className="muted small">
                {dateLabel(d.date)}
                {d.start ? ` · ${hhmm(d.start)}–${hhmm(d.end)}` : ''} · {d.detail}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
              <Chip tone={KIND[d.kind].tone}>{KIND[d.kind].label}</Chip>
              <button className="btn btn-sm" aria-label={`Add ${d.title} to Outlook`} onClick={() => download([d], 'prima-date.ics')}>
                Outlook
              </button>
            </div>
          </div>
        ))}
      </div>
      <Help className="muted small" style={{ padding: '8px 12px' }}>
        Opens as a calendar file in Outlook, with a reminder the day before. Prima does not send Outlook invitations or emails yet; invited
        staff see the meeting and their reminders here.
      </Help>
    </section>
  );
}

/** The regular meetings this person sets or attends, with this period's state (rule MTG-PLAN). */
function Plan({ plan, onOpen, onSet }: { plan: PlanRow[]; onOpen: (id: string) => void; onSet: (p: PlanRow) => void }) {
  const [only, setOnly] = useState(false);
  const shown = only ? plan.filter((p) => p.state !== 'held') : plan;
  const mine = plan.filter((p) => p.iSet && p.state === 'none').length;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Regular meetings</h3>
          <div className="muted small">
            {`The meetings your job needs. If you set the meeting, tap "Set it": the title, invitations and agenda are filled in for you, with what is important now at the top.${mine ? ` ${mine} to set now.` : ''}`}
          </div>
        </div>
        <button className="btn btn-sm" aria-pressed={only} onClick={() => setOnly(!only)}>
          {only ? 'Show all' : 'Only not done'}
        </button>
      </div>
      <div className="list">
        {shown.length === 0 && <div className="empty">No regular meetings for your job.</div>}
        {shown.map((p) => (
          <div key={p.seriesKey} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{p.title}</div>
              <div className="muted small">
                {EVERY[p.every]} · {p.start ? `${dateLabel(p.start.slice(0, 10))} ${hhmm(p.start)}` : 'not set for this period'} ·{' '}
                {p.iSet ? 'You set it' : 'You attend'}
              </div>
              <div className="muted small">{p.who}</div>
              {p.iSet && p.important.length > 0 && (
                <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {p.important.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
              <Chip tone={p.late ? 'crit' : SECTION_STATE[p.state][0]}>
                {SECTION_STATE[p.state][1]}
                {p.late ? ' (late)' : ''}
              </Chip>
              {p.meetingId ? (
                <button className="btn btn-sm" onClick={() => onOpen(p.meetingId!)}>
                  Open
                </button>
              ) : (
                p.iSet && (
                  <button className="btn btn-sm btn-primary" onClick={() => onSet(p)}>
                    Set it
                  </button>
                )
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function MyActions({ data, onOpen }: { data: Meetings; onOpen: (id: string) => void }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Action items given to you</h3>
      </div>
      <div className="list">
        {data.myActions.length === 0 && <div className="empty">No open action items for you.</div>}
        {data.myActions.map((a) => (
          <button key={`${a.meetingId}-${a.index}`} className="list-item list-button" onClick={() => onOpen(a.meetingId)}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{a.text}</div>
              <div className="muted small">
                From {a.meeting}
                {a.due ? ` · by ${dateLabel(a.due)}` : ''}
              </div>
            </div>
            <Chip tone={a.overdue ? 'crit' : 'warn'}>{a.overdue ? 'Overdue' : 'Open'}</Chip>
          </button>
        ))}
      </div>
    </section>
  );
}

const COMPANY_STATE: Record<Meetings['companyMeetings'][number]['state'], [Tone, string]> = {
  held: ['ok', 'Held, minutes in'],
  scheduled: ['info', 'Set, coming up'],
  none: ['neutral', 'Not set'],
};

function Sections({
  companies,
  sections,
  canSet,
  rule,
  onOpen,
  onSet,
}: {
  companies: Meetings['companyMeetings'];
  sections: Section[];
  canSet: boolean;
  rule: Meetings['sectionRule'];
  onOpen: (id: string) => void;
  onSet: (s: Section) => void;
}) {
  const done = sections.filter((s) => s.state === 'held').length;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>{`COO monthly operations meetings, ${monthLabel()}: ${done} of ${sections.length} done`}</h3>
          <div className="muted small">
            {`One meeting a month with each operations section. Set it by day ${rule.scheduleByDay} of the month; file the minutes within ${rule.minutesWithinDays} days. Reminders stay on the COO's home until the minutes are in.`}
          </div>
        </div>
      </div>
      <div className="list">
        {sections.map((s) => (
          <div key={s.key} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{s.label}</div>
              <div className="muted small">
                {s.start ? `${dateLabel(s.start.slice(0, 10))} ${hhmm(s.start)}` : 'No meeting this month yet'}
              </div>
            </div>
            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
              <Chip tone={s.late ? 'crit' : SECTION_STATE[s.state][0]}>
                {s.late ? `${SECTION_STATE[s.state][1]}, late` : SECTION_STATE[s.state][1]}
              </Chip>
              {s.meetingId ? (
                <button className="btn btn-sm" onClick={() => onOpen(s.meetingId!)}>
                  Open
                </button>
              ) : (
                canSet && (
                  <button className="btn btn-sm btn-primary" onClick={() => onSet(s)}>
                    Set this month's meeting
                  </button>
                )
              )}
            </div>
          </div>
        ))}
      </div>
      {companies.length > 0 && (
        <>
          <div className="panel-head">
            <div>
              <h3>Each company's operations</h3>
              <div className="muted small">The company office sets its own monthly operations meeting (kind Operations) in Meetings.</div>
            </div>
          </div>
          <div className="list">
            {companies.map((c) => (
              <div key={c.companyId} className="list-item">
                <div>{c.companyName}</div>
                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <Chip tone={COMPANY_STATE[c.state][0]}>{COMPANY_STATE[c.state][1]}</Chip>
                  {c.meetingId && (
                    <button className="btn btn-sm" onClick={() => onOpen(c.meetingId!)}>
                      Open
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function MeetingChip({ r }: { r: Row }) {
  const m = r.meeting;
  if (m.status === 'cancelled') return <Chip tone="neutral">Cancelled</Chip>;
  if (m.status === 'scheduled' && m.end > new Date().toISOString()) {
    const done = r.prep.filter((x) => x.done).length;
    if (r.prepState === 'ready') return <Chip tone="ok">Pre-brief ready</Chip>;
    return <Chip tone={r.prepState === 'late' ? 'crit' : 'info'}>{`Pre-brief ${done} of ${r.prep.length}`}</Chip>;
  }
  if (!m.minutes)
    return (
      <Chip tone={r.minutesLateDays ? 'crit' : 'warn'}>{r.minutesLateDays ? `Minutes ${r.minutesLateDays} days late` : 'Minutes due'}</Chip>
    );
  if (m.summary && !m.summary.checkedBy) return <Chip tone="warn">Summary to check</Chip>;
  return <Chip tone="ok">Minutes in</Chip>;
}

function MeetingDrawer({ r, people, onClose }: { r: Row; people: Person[]; onClose: () => void }) {
  const m = r.meeting;
  const [mode, setMode] = useState<'view' | 'change' | 'cancel'>('view');
  const past = m.start <= new Date().toISOString();
  if (mode === 'change') return <MeetingForm doa={false} people={people} edit={r} onClose={() => setMode('view')} />;
  return (
    <Drawer title={m.title} sub={`${r.sectionLabel ?? r.companyName} · ${dateTimeLabel(m.start)} · ${m.location}`} onClose={onClose}>
      {m.status === 'cancelled' && m.cancelled && (
        <div className="notice" data-tone="warn">
          Cancelled by {m.cancelled.by}, {dateTimeLabel(m.cancelled.at)}: {m.cancelled.reason}
        </div>
      )}
      <section>
        <div className="muted small">Organised by {m.organiser}</div>
        {r.myInvite && m.status === 'scheduled' && !past && <MyAnswer r={r} />}
        <h3>Invited</h3>
        {r.invited.length === 0 && m.attendees.length === 0 && <div className="empty">Nobody invited on record.</div>}
        <div className="list">
          {r.invited.map((p) => (
            <div key={p.userId} className="list-item">
              <div>
                <div>{p.name}</div>
                {p.note && <div className="muted small">{p.note}</div>}
              </div>
              {p.answer ? <Chip tone={ANSWER[p.answer][0]}>{ANSWER[p.answer][1]}</Chip> : <Chip tone="neutral">No answer yet</Chip>}
            </div>
          ))}
        </div>
        {m.attendees.length > 0 && <div className="small">Guests and others: {m.attendees.join(', ')}</div>}
      </section>
      {r.carried.length > 0 && (
        <section>
          <h3>Open actions from the last meeting</h3>
          <ul className="small" style={{ margin: 0, paddingLeft: 20 }}>
            {r.carried.map((a, i) => (
              <li key={i}>
                {a.text} · {a.owner}
                {a.due ? ` · due ${a.due}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>Agenda</h3>
        {r.agendaItems.length === 0 ? (
          <div className="empty">No agenda given.</div>
        ) : (
          <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
            {r.agendaItems.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ol>
        )}
      </section>
      {r.carried.length > 0 && (
        <section>
          <h3>Still open from the last meeting</h3>
          <div className="list">
            {r.carried.map((a) => (
              <div key={`${a.meetingId}-${a.index}`} className="list-item">
                <div>
                  <div
                    style={{
                      textDecoration: a.done ? 'line-through' : undefined,
                    }}
                  >
                    {a.text}
                  </div>
                  <div className="muted small">
                    {a.owner}
                    {a.due ? ` · by ${dateLabel(a.due)}` : ''} · {dateLabel(a.meetingStart.slice(0, 10))}
                  </div>
                </div>
                <Chip tone="warn">Open</Chip>
              </div>
            ))}
          </div>
        </section>
      )}
      {m.status === 'scheduled' && !past && <PrepChecklist r={r} />}
      {m.summary && <Summary r={r} people={people} />}
      {m.attendance && m.attendance.length > 0 && (
        <section>
          <h3>Attendance</h3>
          <div className="small">
            {(['present', 'apology', 'absent'] as const).map((st) => {
              const names = m.attendance!.filter((a) => a.state === st).map((a) => a.name);
              return names.length ? (
                <div key={st}>
                  {st === 'present' ? 'Present' : st === 'apology' ? 'Apology' : 'Absent'}: {names.join(', ')}
                </div>
              ) : null;
            })}
          </div>
        </section>
      )}
      {m.minutes && (
        <section>
          <h3>Minutes</h3>
          <div className="muted small">
            {m.minutes.by}, {dateTimeLabel(m.minutes.at)}
          </div>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
            {m.minutes.text}
          </pre>
        </section>
      )}
      {r.canRun && past && m.status !== 'cancelled' && (!m.minutes || !m.summary?.checkedBy) && <AddMinutes r={r} />}
      {!m.minutes && !past && m.status === 'scheduled' && <p className="muted">Minutes are added after the meeting.</p>}
      {(m.changes ?? []).length > 0 && (
        <section>
          <h3>Changes</h3>
          <div className="list">
            {m.changes!.map((c, i) => (
              <div key={i} className="list-item">
                <div>
                  <div className="small">
                    {c.what}: {c.reason}
                  </div>
                  <div className="muted small">
                    {c.by}, {dateTimeLabel(c.at)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {r.canChange && mode === 'view' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={() => setMode('change')}>
            Change date, place, agenda or invitees
          </button>
          <button data-no-confirm="" className="btn btn-sm" onClick={() => setMode('cancel')}>
            Cancel the meeting
          </button>
        </div>
      )}
      {mode === 'cancel' && <CancelMeeting r={r} onDone={() => setMode('view')} />}
    </Drawer>
  );
}

function MyAnswer({ r }: { r: Row }) {
  const act = useAction();
  const [no, setNo] = useState(false);
  const [why, setWhy] = useState('');
  const mine = r.myInvite?.answer ?? null;
  return (
    <div className="notice" data-tone={mine ? 'info' : 'warn'} style={{ marginTop: 8 }}>
      <div style={{ fontWeight: 600 }}>{mine ? `Your answer: ${ANSWER[mine][1]}` : 'You are invited. Are you attending?'}</div>
      <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy}
          onClick={() => act.run(() => api.answerMeeting(r.meeting.id, 'yes', ''), 'Answer saved.')}
        >
          Attending
        </button>
        <button className="btn btn-sm" disabled={act.busy} onClick={() => setNo(true)}>
          Not attending
        </button>
        <button
          className="btn btn-sm"
          disabled={act.busy}
          onClick={() => act.run(() => api.answerMeeting(r.meeting.id, 'maybe', ''), 'Answer saved.')}
        >
          Not sure yet
        </button>
      </div>
      {no && (
        <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          <Named label="Reason for not attending">
            <input
              className="input"
              aria-label="Reason for not attending"
              placeholder="Why you cannot attend"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || why.trim().length < 3}
            onClick={() =>
              act
                .run(() => api.answerMeeting(r.meeting.id, 'no', why), 'Answer saved.')
                .then((x) => {
                  if (x) setNo(false);
                })
            }
          >
            Send
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function CancelMeeting({ r, onDone }: { r: Row; onDone: () => void }) {
  const act = useAction();
  const [why, setWhy] = useState('');
  return (
    <section>
      <h3>Cancel the meeting</h3>
      <textarea
        className="input"
        rows={2}
        aria-label="Reason for cancelling"
        placeholder="Why it is cancelled"
        value={why}
        onChange={(e) => setWhy(e.target.value)}
      />
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button
          data-step="final"
          className="btn btn-sm btn-danger"
          disabled={act.busy || why.trim().length < 5}
          onClick={() =>
            act
              .run(() => api.cancelMeeting(r.meeting.id, why), 'Meeting cancelled.')
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Cancel it
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Keep the meeting
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </section>
  );
}

function Summary({ r, people }: { r: Row; people: Person[] }) {
  const m = r.meeting;
  const s = m.summary!;
  const act = useAction();
  const { me } = useApp();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<Record<number, string>>({});
  return (
    <section>
      <h3>Summary {s.checkedBy ? <Chip tone="ok">Checked by {s.checkedBy}</Chip> : <Chip tone="warn">Not checked yet</Chip>}</h3>
      <p>{s.text}</p>
      <div className="muted small">Drafted automatically from the minutes; the Director Office checks it.</div>
      <h3>Action items</h3>
      {editing ? (
        <EditActions r={r} people={people} onDone={() => setEditing(false)} />
      ) : (
        <div className="list">
          {s.actions.length === 0 && <div className="empty">No action items found.</div>}
          {s.actions.map((a, i) => {
            const mine = a.ownerId === me.user.id;
            return (
              <div key={i} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ textDecoration: a.done ? 'line-through' : undefined }}>{a.text}</div>
                  <div className="muted small">
                    {a.owner}
                    {a.ownerId ? '' : ' (not linked to a staff account)'}
                    {a.due ? ` · by ${dateLabel(a.due)}` : ''}
                    {a.done && a.doneBy ? ` · done by ${a.doneBy}${a.doneNote ? `: ${a.doneNote}` : ''}` : ''}
                  </div>
                </div>
                {r.canRun || mine ? (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {!a.done && (
                      <Named label={`What was done: ${a.text}`}>
                        <input
                          className="input"
                          aria-label={`What was done: ${a.text}`}
                          placeholder="What was done (optional)"
                          value={note[i] ?? ''}
                          onChange={(e) => setNote({ ...note, [i]: e.target.value })}
                        />
                      </Named>
                    )}
                    <button
                      className="btn btn-sm"
                      disabled={act.busy}
                      onClick={() =>
                        act.run(() => api.setMeetingAction(m.id, i, !a.done, note[i] ?? ''), a.done ? 'Reopened.' : 'Marked done.')
                      }
                    >
                      {a.done ? 'Reopen' : 'Done'}
                    </button>
                  </div>
                ) : (
                  <Chip tone={a.done ? 'ok' : 'warn'}>{a.done ? 'Done' : 'Open'}</Chip>
                )}
              </div>
            );
          })}
        </div>
      )}
      {r.canCheck && !editing && (
        <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.checkMeetingSummary(m.id, {}), 'Summary checked.')}
          >
            Summary is right
          </button>
          <button className="btn btn-sm" onClick={() => setEditing(true)}>
            Correct the action items
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

function EditActions({ r, people, onDone }: { r: Row; people: Person[]; onDone: () => void }) {
  const act = useAction();
  const s = r.meeting.summary!;
  const [rows, setRows] = useState(s.actions.map((a) => ({ text: a.text, owner: a.owner, ownerId: a.ownerId ?? '', due: a.due ?? '' })));
  const choices = useMemo(() => {
    const invited = r.invited.map((p) => ({ id: p.userId, name: p.name }));
    const extra = people.filter((p) => !invited.some((x) => x.id === p.id)).map((p) => ({ id: p.id, name: p.name }));
    return [...invited, ...extra];
  }, [r.invited, people]);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="list">
      {rows.map((a, i) => (
        <div key={i} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
          <Named label={`Action ${i + 1}`}>
            <input className="input" aria-label={`Action ${i + 1}`} value={a.text} onChange={(e) => set(i, { text: e.target.value })} />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label={`Owner of action ${i + 1}`}>
              <select
                className="select"
                aria-label={`Owner of action ${i + 1}`}
                value={a.ownerId}
                onChange={(e) => set(i, { ownerId: e.target.value })}
              >
                <option value="">{a.owner || 'Not named'} (not linked)</option>
                {choices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Named>
            <Named label={`Due date of action ${i + 1}`}>
              <input
                className="input"
                type="date"
                aria-label={`Due date of action ${i + 1}`}
                value={a.due}
                onChange={(e) => set(i, { due: e.target.value })}
              />
            </Named>
            <button className="btn btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', padding: 8 }}>
        <button className="btn btn-sm" onClick={() => setRows([...rows, { text: '', owner: '', ownerId: '', due: '' }])}>
          Add an action
        </button>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || rows.some((x) => !x.text.trim())}
          onClick={() =>
            act
              .run(
                () =>
                  api.checkMeetingSummary(r.meeting.id, {
                    actions: rows.map((x) => ({ text: x.text, owner: x.owner, ownerId: x.ownerId || null, due: x.due || null })),
                  }),
                'Summary checked with your corrections.',
              )
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Save and mark checked
        </button>
        <button className="btn btn-sm" onClick={onDone}>
          Back
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function AddMinutes({ r }: { r: Row }) {
  const m = r.meeting;
  const act = useAction();
  const [minutes, setMinutes] = useState(m.minutes?.text ?? '');
  const [states, setStates] = useState<Record<string, 'present' | 'apology' | 'absent'>>(() =>
    Object.fromEntries(r.invited.map((p) => [p.userId, p.answer === 'no' ? 'apology' : 'present'])),
  );
  const [guests, setGuests] = useState(m.attendees.join(', '));
  return (
    <section>
      <h3>{m.minutes ? 'Correct the minutes' : 'Add the minutes'}</h3>
      {r.invited.length > 0 && (
        <fieldset style={{ border: 0, padding: 0, margin: '0 0 8px' }}>
          <legend className="small" style={{ fontWeight: 600 }}>
            Who was there
          </legend>
          {r.invited.map((p) => (
            <div key={p.userId} className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ minWidth: 160 }}>{p.name}</span>
              {(['present', 'apology', 'absent'] as const).map((st) => (
                <label key={st}>
                  <input
                    type="radio"
                    name={`att-${p.userId}`}
                    checked={states[p.userId] === st}
                    onChange={() => setStates({ ...states, [p.userId]: st })}
                  />{' '}
                  {st === 'present' ? 'Present' : st === 'apology' ? 'Apology' : 'Absent'}
                </label>
              ))}
            </div>
          ))}
        </fieldset>
      )}
      <label className="field">
        <span className="label">Guests present (names, separated by commas)</span>
        <input className="input" aria-label="Guests present" value={guests} onChange={(e) => setGuests(e.target.value)} />
      </label>
      <Named label="Minutes">
        <textarea
          className="input"
          rows={8}
          aria-label="Minutes"
          placeholder={'Paste the minutes. Start action items with "Action:" and end with (Owner, by YYYY-MM-DD).'}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </Named>
      <Help className="muted small">
        A draft summary and the action items are made from the "Action:" lines. Owners who are invited staff are linked so they can mark
        their items done. The Director Office checks the summary.
      </Help>
      <button
        className="btn btn-primary btn-sm"
        style={{ marginTop: 8 }}
        disabled={act.busy || minutes.trim().length < 20}
        onClick={() =>
          act.run(
            () =>
              api.addMinutes(m.id, minutes, [
                ...r.invited.map((p) => ({ userId: p.userId, state: states[p.userId] ?? 'present' })),
                ...guests
                  .split(',')
                  .map((g) => g.trim())
                  .filter(Boolean)
                  .map((name) => ({ userId: null, name, state: 'present' as const })),
              ]),
            'Minutes saved.',
          )
        }
      >
        Save minutes
      </button>
      <ErrorNotice error={act.error} />
    </section>
  );
}

function PrepChecklist({ r }: { r: Row }) {
  const act = useAction();
  const [add, setAdd] = useState('');
  const m = r.meeting;
  const done = r.prep.filter((x) => x.done).length;
  return (
    <section>
      <h3>
        Pre-briefing checklist{' '}
        <Chip tone={r.prepState === 'ready' ? 'ok' : r.prepState === 'late' ? 'crit' : 'warn'}>
          {done} of {r.prep.length} done
        </Chip>
      </h3>
      {r.prepState === 'late' && (
        <div className="notice" data-tone="warn">
          The meeting is within 24 hours and the pre-brief is not finished.
        </div>
      )}
      <div className="list">
        {r.prep.map((x, i) => (
          <label
            key={i}
            className="list-item"
            style={{
              gap: 8,
              justifyContent: 'flex-start',
              alignItems: 'flex-start',
            }}
          >
            <input
              type="checkbox"
              checked={x.done}
              disabled={!r.canRun || act.busy}
              onChange={(e) =>
                act.run(
                  () =>
                    api.setMeetingPrep(m.id, {
                      index: i,
                      done: e.target.checked,
                    }),
                  e.target.checked ? 'Ticked.' : 'Unticked.',
                )
              }
            />
            <div style={{ minWidth: 0 }}>
              <div>{x.label}</div>
              {x.done && x.by && (
                <div className="muted small">
                  {x.by}
                  {x.at ? `, ${dateTimeLabel(x.at)}` : ''}
                </div>
              )}
            </div>
          </label>
        ))}
      </div>
      {r.canRun && (
        <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          <Named label="Add a checklist item">
            <input
              className="input"
              aria-label="Add a checklist item"
              placeholder="Add your own item"
              value={add}
              onChange={(e) => setAdd(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || !add.trim()}
            onClick={() =>
              act
                .run(() => api.setMeetingPrep(m.id, { add }), 'Item added.')
                .then((x) => {
                  if (x) setAdd('');
                })
            }
          >
            Add
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/** Pick invited staff by name; the list holds names and job titles only. */
function InvitePicker({ people, value, onChange }: { people: Person[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const shown = people
    .filter((p) => value.includes(p.id) || (q.trim().length >= 2 && `${p.name} ${p.title}`.toLowerCase().includes(q.trim().toLowerCase())))
    // Those already chosen first, so the organiser sees them without scrolling.
    .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)))
    .slice(0, 30);
  return (
    <div className="field">
      <span className="label">Invite staff ({value.length} chosen)</span>
      <input
        className="input"
        aria-label="Search staff to invite"
        placeholder="Type a name or job to search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="list" style={{ maxHeight: 220, overflowY: 'auto' }}>
        {shown.map((p) => (
          <label key={p.id} className="list-item" style={{ gap: 8, justifyContent: 'flex-start' }}>
            <input
              type="checkbox"
              checked={value.includes(p.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, p.id] : value.filter((x) => x !== p.id))}
            />
            <div style={{ minWidth: 0 }}>
              <div>{p.name}</div>
              <div className="muted small">{p.title}</div>
            </div>
          </label>
        ))}
        {shown.length === 0 && <div className="empty small">Type at least two letters to find staff.</div>}
      </div>
    </div>
  );
}

/** Set a new meeting, or change a coming one (with the reason). */
function MeetingForm({
  doa,
  people,
  draft,
  edit,
  onClose,
}: {
  doa: boolean;
  people: Person[];
  draft?: Draft;
  edit?: Row;
  onClose: () => void;
}) {
  const { companyId, company, me } = useApp();
  const m = edit?.meeting;
  const isCompanyUser = me.user.role === 'company_manager' || me.user.role === 'admin_exec';
  const [forCompany, setForCompany] = useState(draft?.group ? false : isCompanyUser);
  const [title, setTitle] = useState(m?.title ?? draft?.title ?? '');
  const [kind, setKind] = useState<keyof typeof MEETING_KIND>(m?.kind ?? draft?.kind ?? 'management');
  const startLocal = (t: string) => new Date(Date.parse(t) + 8 * 3_600_000).toISOString();
  const [date, setDate] = useState(
    m ? startLocal(m.start).slice(0, 10) : new Date(Date.now() + 8 * 3_600_000 + 86_400_000).toISOString().slice(0, 10),
  );
  const [from, setFrom] = useState(m ? startLocal(m.start).slice(11, 16) : '10:00');
  const [to, setTo] = useState(m ? startLocal(m.end).slice(11, 16) : '11:00');
  const [location, setLocation] = useState(m?.location ?? '');
  const [invite, setInvite] = useState<string[]>(m?.attendeeIds ?? draft?.invite ?? []);
  const [guests, setGuests] = useState(m?.attendees.join(', ') ?? '');
  const [agenda, setAgenda] = useState(m?.agenda ?? draft?.agenda ?? '');
  const [reason, setReason] = useState('');
  const [repeat, setRepeat] = useState<keyof typeof REPEAT>('');
  const [times, setTimes] = useState('');
  const act = useAction();
  const section = !!draft?.sectionKey || !!draft?.seriesKey;
  const guestList = guests
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const save = async () => {
    if (m) {
      return act.run(
        () =>
          api.changeMeeting(m.id, {
            title,
            start: myt(date, from),
            end: myt(date, to),
            location,
            agenda,
            attendeeIds: invite,
            attendees: guestList,
            reason,
          }),
        'Meeting changed.',
      );
    }
    return act.run(
      () =>
        api.scheduleMeeting({
          companyId: draft?.seriesKey ? (draft.companyId ?? null) : forCompany ? companyId : null,
          kind,
          title,
          start: myt(date, from),
          end: myt(date, to),
          location,
          attendees: guestList,
          agenda,
          attendeeIds: invite,
          repeat: repeat || null,
          ...(repeat && times ? { times: Number(times) } : {}),
          sectionKey: draft?.sectionKey ?? null,
          seriesKey: draft?.seriesKey ?? null,
        }),
      'Meeting set. Invited staff see it on their home screen.',
    );
  };
  return (
    <Drawer
      title={
        m
          ? `Change: ${m.title}`
          : draft?.seriesKey
            ? 'Set a regular meeting'
            : section
              ? "Set this month's operations meeting"
              : 'New meeting'
      }
      onClose={onClose}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {doa && !m && !section && (
          <label className="field">
            <span className="label">For</span>
            <select
              className="select"
              value={forCompany ? 'company' : 'group'}
              onChange={(e) => setForCompany(e.target.value === 'company')}
              aria-label="For"
            >
              <option value="group">The group (Director Office)</option>
              <option value="company">{company?.name ?? 'This company'}</option>
            </select>
          </label>
        )}
        <label className="field">
          <span className="label">Title</span>
          <input className="input" aria-label="Meeting title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Kind</span>
          <select
            className="select"
            aria-label="Kind of meeting"
            value={kind}
            onChange={(e) => {
              const k = e.target.value as keyof typeof MEETING_KIND;
              setKind(k);
              if (k === 'toolbox' && !repeat) setRepeat('fortnightly');
            }}
          >
            {Object.entries(MEETING_KIND).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div className="grid-2">
          <label className="field">
            <span className="label">Date</span>
            <input className="input" type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <div className="row" style={{ gap: 6 }}>
            <label className="field">
              <span className="label">From</span>
              <input className="input" type="time" aria-label="Start time" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">To</span>
              <input className="input" type="time" aria-label="End time" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <label className="field">
            <span className="label">Repeats</span>
            <select
              className="select"
              aria-label="Repeats"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value as keyof typeof REPEAT)}
            >
              {Object.entries(REPEAT).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {repeat && (
            <label className="field">
              <span className="label">How many meetings</span>
              <input
                className="input"
                type="number"
                min={2}
                max={26}
                aria-label="How many meetings"
                placeholder="Default"
                value={times}
                onChange={(e) => setTimes(e.target.value)}
              />
            </label>
          )}
        </div>
        <label className="field">
          <span className="label">Where</span>
          <input
            className="input"
            aria-label="Location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Room, office or Teams"
          />
        </label>
        <InvitePicker people={people} value={invite} onChange={setInvite} />
        <label className="field">
          <span className="label">Guests without a Prima account</span>
          <input
            className="input"
            aria-label="Guests"
            value={guests}
            onChange={(e) => setGuests(e.target.value)}
            placeholder="Names, separated by commas"
          />
        </label>
        <label className="field">
          <span className="label">Agenda, one item per line</span>
          <textarea
            className="input"
            rows={section ? 7 : 4}
            aria-label="Agenda"
            placeholder={'1. Actions from the last meeting\n2. …'}
            value={agenda}
            onChange={(e) => setAgenda(e.target.value)}
          />
        </label>
        {m ? (
          <label className="field">
            <span className="label">Reason for the change</span>
            <input className="input" aria-label="Reason for the change" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : (
          <p className="muted small">
            A pre-briefing checklist for this kind of meeting is added when you save. Tick it off before the meeting.
          </p>
        )}
        {m && <p className="muted small">A new date or time clears the answers already given, so invited staff answer again.</p>}
        <ErrorNotice error={act.error} />
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-primary"
            disabled={act.busy || !title.trim() || !agenda.trim() || (!!m && reason.trim().length < 5)}
            onClick={async () => {
              const r = await save();
              if (r) onClose();
            }}
          >
            {m ? 'Save the change' : 'Save meeting'}
          </button>
          <button className="btn" onClick={onClose}>
            Back
          </button>
        </div>
      </div>
    </Drawer>
  );
}
