import { Named } from '../named';
import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { DisciplineAppealBox } from './People';
import { Chip, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';

/**
 * HR Phase 3, slice 3E (Fauzan, 2 Nov 2026): each staff member's HR file. Misconduct with the right to be heard,
 * the sexual harassment inquiry (Employment Act Part XVA, confidential), grievances and performance. HR records,
 * the HR Director records a serious outcome, and the app never decides.
 */
const KIND_LABEL = {
  misconduct: 'Misconduct',
  sexual_harassment: 'Sexual harassment complaint',
  grievance: 'Grievance',
  performance: 'Performance',
} as const;
const STEP_LABEL = {
  note: 'Note',
  verbal_warning: 'Verbal warning',
  written_warning: 'Written warning',
  final_warning: 'Final warning',
  show_cause: 'Show-cause letter',
  reply: "Staff member's reply",
  suspension_pending_inquiry: 'Suspension before the inquiry',
  inquiry_set: 'Inquiry panel set',
  inquiry_held: 'Inquiry held',
  refuse_inquiry: 'Inquiry refused (written reasons)',
  outcome: 'Outcome',
  appeal: 'Appeal lodged',
  appeal_decided: 'Appeal decided',
  closed: 'Closed',
} as const;
const APPEAL_RESULT = { upheld: 'Upheld', varied: 'Varied to a lighter decision', overturned: 'Overturned' } as const;
const VARIED_TO = {
  no_action: 'No action',
  verbal_warning: 'Verbal warning',
  written_warning: 'Written warning',
  final_warning: 'Final warning',
  suspension: 'Suspension without wages',
  downgrade: 'Downgrade',
} as const;
/** Languages an appeal letter may be in; HR picks the one the staff member wrote in. */
const APPEAL_LANGS = {
  ms: 'Bahasa Melayu',
  en: 'English',
  ne: 'Nepali',
  bn: 'Bengali',
  my: 'Burmese',
  hi: 'Hindi',
  ur: 'Urdu',
  id: 'Bahasa Indonesia',
  ta: 'Tamil',
  zh: 'Chinese',
} as const;
type StepKind = keyof typeof STEP_LABEL;
type Outcome = 'no_action' | 'warning' | 'suspension' | 'downgrade' | 'dismissal';

function keepsHr(u: { role: string; department?: string | null; leadership?: string | null }) {
  return (u.role === 'pwvsb_officer' && u.department === 'hr') || u.leadership === 'cos' || u.leadership === 'deputy_cos';
}

export function HrCasesPanel() {
  const { me } = useApp();
  const u = me.user;
  const allowed = keepsHr(u) || u.opsTier === 'ceo' || u.role === 'company_manager';
  const list = useLoad(() => (allowed ? api.hrCases() : Promise.resolve(null)), [allowed]);
  const staff = useLoad(() => (keepsHr(u) ? api.hrLeaveSettings() : Promise.resolve(null)), [u.id]);
  const act = useAction();
  const [opening, setOpening] = useState(false);
  const [f, setF] = useState({
    personId: '',
    kind: 'misconduct' as keyof typeof KIND_LABEL,
    title: '',
    complainantId: '',
    receivedOn: '',
    note: '',
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [st, setSt] = useState({
    kind: 'note' as StepKind,
    note: '',
    panelIds: '',
    hearingOn: '',
    proven: '',
    outcome: '' as '' | Outcome,
    days: '',
  });
  if (!allowed) return null;
  if (list.error) return <ErrorNotice error={list.error} />;
  if (!list.data) return <Loading what="HR cases" />;
  const d = list.data;
  const people = staff.data?.staff ?? [];
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Staff HR files</h2>
          <div className="muted small">
            What happened with each staff member. The staff member is told the charge in writing and heard before any inquiry. Sexual
            harassment complaints are confidential to HR, the HR Director and the CEO.
          </div>
        </div>
        <Chip tone="info">{d.rows.filter((r) => r.status === 'open').length} open</Chip>
      </div>
      <div className="list">
        {d.rows.length === 0 && <div className="empty">No cases.</div>}
        {d.rows.slice(0, 40).map((c) => (
          <div key={c.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {c.person?.name ?? c.personId} · {KIND_LABEL[c.kind]}
                </div>
                <div className="muted small">
                  {c.title} · received {dateLabel(c.receivedOn)}
                  {c.shAnswerBy ? ` · inquire or answer in writing by ${dateLabel(c.shAnswerBy)}` : ''}
                  {c.replyOverdue ? ' · reply overdue' : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {c.confidential && <Chip tone="crit">confidential</Chip>}
                <Chip tone={c.status === 'open' ? 'warn' : 'neutral'}>{c.status}</Chip>
                <button className="btn btn-sm" onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                  {openId === c.id ? 'Close' : 'File'}
                </button>
              </div>
            </div>
            {openId === c.id && (
              <>
                <ol style={{ margin: '0 0 0 18px' }} className="small">
                  {c.steps.map((s, i) => (
                    <li key={i}>
                      <b>{STEP_LABEL[s.kind]}</b> · {dateTimeLabel(s.at)} · {s.by}: {s.note}
                      {s.replyDue ? ` (reply by ${dateLabel(s.replyDue)})` : ''}
                      {s.panel ? ` (panel: ${s.panel.join(', ')}, hearing ${s.hearingOn ? dateLabel(s.hearingOn) : ''})` : ''}
                      {s.proven != null ? ` (${s.proven ? 'proven' : 'not proven'})` : ''}
                      {s.outcome ? ` (${s.outcome.replace('_', ' ')}${s.suspensionDays ? `, ${s.suspensionDays} days` : ''})` : ''}
                      {s.appealResult
                        ? ` (${APPEAL_RESULT[s.appealResult]}${s.variedTo ? `: ${VARIED_TO[s.variedTo as keyof typeof VARIED_TO] ?? s.variedTo}` : ''})`
                        : ''}
                      {s.kind === 'appeal' && s.lang ? ` (letter in ${APPEAL_LANGS[s.lang as keyof typeof APPEAL_LANGS] ?? s.lang})` : ''}
                    </li>
                  ))}
                </ol>
                {(c.canAct || c.canDecideOutcome) && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Named label="Step">
                        <select
                          className="select"
                          value={st.kind}
                          onChange={(e) => setSt({ ...st, kind: e.target.value as StepKind })}
                          aria-label="Step"
                        >
                          {(Object.keys(STEP_LABEL) as StepKind[])
                            .filter(
                              (k) =>
                                k !== 'appeal' &&
                                k !== 'appeal_decided' &&
                                (k === 'outcome' ? c.canDecideOutcome : c.canAct) &&
                                (k !== 'refuse_inquiry' || c.kind === 'sexual_harassment'),
                            )
                            .map((k) => (
                              <option key={k} value={k}>
                                {STEP_LABEL[k]}
                              </option>
                            ))}
                        </select>
                      </Named>
                      {st.kind === 'inquiry_set' && (
                        <>
                          <Named label="Inquiry panel">
                            <select
                              className="select"
                              multiple
                              aria-label="Inquiry panel"
                              value={st.panelIds ? st.panelIds.split(',') : []}
                              onChange={(e) =>
                                setSt({
                                  ...st,
                                  panelIds: Array.from(e.target.selectedOptions, (o) => o.value).join(','),
                                })
                              }
                            >
                              {people
                                .filter((p) => p.personId !== c.personId && p.personId !== c.complainantId)
                                .map((p) => (
                                  <option key={p.personId} value={p.personId}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                          </Named>
                          <Named label="Hearing day">
                            <input
                              className="input"
                              type="date"
                              aria-label="Hearing day"
                              value={st.hearingOn}
                              onChange={(e) => setSt({ ...st, hearingOn: e.target.value })}
                            />
                          </Named>
                        </>
                      )}
                      {st.kind === 'inquiry_held' && (
                        <Named label="Proven">
                          <select
                            className="select"
                            value={st.proven}
                            onChange={(e) => setSt({ ...st, proven: e.target.value })}
                            aria-label="Proven"
                          >
                            <option value="">Proven?</option>
                            <option value="yes">Proven</option>
                            <option value="no">Not proven</option>
                          </select>
                        </Named>
                      )}
                      {st.kind === 'outcome' && (
                        <Named label="Outcome">
                          <select
                            className="select"
                            value={st.outcome}
                            onChange={(e) => setSt({ ...st, outcome: e.target.value as Outcome })}
                            aria-label="Outcome"
                          >
                            <option value="">Outcome</option>
                            <option value="no_action">No action</option>
                            <option value="warning">Warning</option>
                            <option value="suspension">Suspension without wages</option>
                            <option value="downgrade">Downgrade</option>
                            <option value="dismissal">Dismissal</option>
                          </select>
                        </Named>
                      )}
                      {(st.kind === 'suspension_pending_inquiry' || st.outcome === 'suspension') && (
                        <Named label="Days">
                          <input
                            className="input"
                            style={{ width: 90 }}
                            inputMode="numeric"

                            aria-label="Days"
                            value={st.days}
                            onChange={(e) => setSt({ ...st, days: e.target.value })}
                          />
                        </Named>
                      )}
                    </div>
                    <Named label="What happened">
                      <input
                        className="input"
                        placeholder="What happened (needed)"
                        aria-label="What happened"
                        value={st.note}
                        onChange={(e) => setSt({ ...st, note: e.target.value })}
                      />
                    </Named>
                    <button
                      className="btn btn-sm btn-primary"
                      style={{ alignSelf: 'flex-start' }}
                      disabled={act.busy || !st.note.trim()}
                      onClick={async () => {
                        const r = await act.run(
                          () =>
                            api.hrCaseStep(c.id, {
                              kind: st.kind,
                              note: st.note,
                              panelIds: st.panelIds
                                ? st.panelIds
                                    .split(',')
                                    .map((x) => x.trim())
                                    .filter(Boolean)
                                : undefined,
                              hearingOn: st.hearingOn || null,
                              proven: st.proven ? st.proven === 'yes' : null,
                              outcome: st.outcome || null,
                              suspensionDays: st.days ? Number(st.days) : null,
                            }),
                          'Recorded.',
                        );
                        if (r) {
                          setSt({
                            kind: 'note',
                            note: '',
                            panelIds: '',
                            hearingOn: '',
                            proven: '',
                            outcome: '',
                            days: '',
                          });
                          list.reload();
                        }
                      }}
                    >
                      Record
                    </button>
                  </div>
                )}
                <AppealBox c={c} onDone={() => list.reload()} />
              </>
            )}
          </div>
        ))}
      </div>
      {d.canOpen && !opening && (
        <button className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 8 }} onClick={() => setOpening(true)}>
          Open a case
        </button>
      )}
      {opening && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginTop: 8,
          }}
        >
          <div className="grid-2">
            <label className="field">
              <span className="label">Staff member</span>
              <select
                className="select"
                value={f.personId}
                onChange={(e) => setF({ ...f, personId: e.target.value })}
                aria-label="Staff member"
              >
                <option value="">Choose</option>
                {people
                  .filter((p) => !p.own)
                  .map((p) => (
                    <option key={p.personId} value={p.personId}>
                      {p.name} ({p.staffNo})
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Kind</span>
              <select
                className="select"
                value={f.kind}
                onChange={(e) =>
                  setF({
                    ...f,
                    kind: e.target.value as keyof typeof KIND_LABEL,
                  })
                }
                aria-label="Kind"
              >
                {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Complainant (if any)</span>
              <select
                className="select"
                value={f.complainantId}
                onChange={(e) => setF({ ...f, complainantId: e.target.value })}
                aria-label="Complainant"
              >
                <option value="">None</option>
                {people
                  .filter((p) => !p.own && p.personId !== f.personId)
                  .map((p) => (
                    <option key={p.personId} value={p.personId}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Received on</span>
              <input
                className="input"
                type="date"
                value={f.receivedOn}
                onChange={(e) => setF({ ...f, receivedOn: e.target.value })}
                aria-label="Received on"
              />
            </label>
          </div>
          <Named label="What the case is about">
            <input
              className="input"

              aria-label="What the case is about"
              value={f.title}
              onChange={(e) => setF({ ...f, title: e.target.value })}
            />
          </Named>
          <Named label="First note">
            <input
              className="input"

              aria-label="First note"
              value={f.note}
              onChange={(e) => setF({ ...f, note: e.target.value })}
            />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary"
              disabled={act.busy || !f.personId || f.title.trim().length < 5 || !f.receivedOn}
              onClick={async () => {
                const r = await act.run(
                  () =>
                    api.openHrCase({
                      ...f,
                      complainantId: f.complainantId || null,
                    }),
                  'Case opened.',
                );
                if (r) {
                  setOpening(false);
                  list.reload();
                }
              }}
            >
              Open case
            </button>
            <button className="btn" onClick={() => setOpening(false)}>
              Close
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

type CaseRow = Awaited<ReturnType<typeof api.hrCases>>['rows'][number];

/**
 * The appeal on a case (IWAY finding, Fauzan 6 Nov 2026): HR records the staff member's written appeal within the
 * window; the HR Director or the CEO who did not make the decision decides it with reasons.
 */
function AppealBox({ c, onDone }: { c: CaseRow; onDone: () => void }) {
  const act = useAction();
  const [a, setA] = useState({ note: '', lang: 'ms', result: '', variedTo: '' });
  const ap = c.appeal;
  if (!ap.against) return null;
  return (
    <div
      className="small"
      style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line, #ddd)', paddingTop: 6 }}
    >
      <div>
        <b>Appeal</b> · against {STEP_LABEL[ap.against.kind as StepKind] ?? ap.against.kind}
        {ap.against.outcome ? ` (${ap.against.outcome.replace('_', ' ')})` : ''} by {ap.against.by}.{' '}
        {ap.decided ? (
          <Chip tone="ok">{APPEAL_RESULT[ap.decided.result ?? 'upheld']}</Chip>
        ) : ap.pending ? (
          <Chip tone="warn">waiting for a decision</Chip>
        ) : (
          <span className="muted">The staff member may appeal in writing by {ap.dueBy ? dateLabel(ap.dueBy) : ''}.</span>
        )}
      </div>
      {ap.canLodge && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Grounds of appeal">
            <input
              className="input"
              style={{ flex: 1, minWidth: 200 }}
              placeholder="Grounds of appeal, from the staff member's letter"
              aria-label="Grounds of appeal"
              value={a.note}
              onChange={(e) => setA({ ...a, note: e.target.value })}
            />
          </Named>
          <Named label="Language of the letter">
            <select
              className="select"
              aria-label="Language of the letter"
              value={a.lang}
              onChange={(e) => setA({ ...a, lang: e.target.value })}
            >
              {Object.entries(APPEAL_LANGS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </Named>
          <button
            className="btn btn-sm btn-primary"
            disabled={act.busy || a.note.trim().length < 10}
            onClick={async () => {
              const r = await act.run(
                () => api.hrCaseStep(c.id, { kind: 'appeal', note: a.note, lang: a.lang as keyof typeof APPEAL_LANGS }),
                'Appeal recorded.',
              );
              if (r) onDone();
            }}
          >
            Record appeal
          </button>
        </div>
      )}
      {ap.canDecide && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="muted">Grounds: {ap.lodged?.note}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Appeal decision">
              <select
                className="select"
                aria-label="Appeal decision"
                value={a.result}
                onChange={(e) => setA({ ...a, result: e.target.value })}
              >
                <option value="">Decision</option>
                {Object.entries(APPEAL_RESULT).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Named>
            {a.result === 'varied' && (
              <Named label="Varied to">
                <select
                  className="select"
                  aria-label="Varied to"
                  value={a.variedTo}
                  onChange={(e) => setA({ ...a, variedTo: e.target.value })}
                >
                  <option value="">Lighter decision</option>
                  {Object.entries(VARIED_TO).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Named>
            )}
          </div>
          <Named label="Reasons for the appeal decision">
            <input
              className="input"
              placeholder="Reasons in writing (needed)"
              aria-label="Reasons for the appeal decision"
              value={a.note}
              onChange={(e) => setA({ ...a, note: e.target.value })}
            />
          </Named>
          <button
            className="btn btn-sm btn-primary"
            style={{ alignSelf: 'flex-start' }}
            disabled={act.busy || !a.result || a.note.trim().length < 20 || (a.result === 'varied' && !a.variedTo)}
            onClick={async () => {
              const r = await act.run(
                () =>
                  api.hrCaseStep(c.id, {
                    kind: 'appeal_decided',
                    note: a.note,
                    appealResult: a.result as keyof typeof APPEAL_RESULT,
                    variedTo: a.result === 'varied' ? (a.variedTo as keyof typeof VARIED_TO) : null,
                  }),
                'Appeal decided.',
              );
              if (r) onDone();
            }}
          >
            Decide appeal
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

/**
 * Guard discipline appeals for the HR Director, the CEO and HR (IWAY finding, Fauzan 6 Nov 2026): waiting first. The
 * HR Director or the CEO who did not record the step decides; HR sees them to follow up.
 */
export function DisciplineAppealsPanel() {
  const b = useLoad(() => api.disciplineAppeals().catch(() => null), []);
  if (!b.data) return b.loading ? <Loading what="appeals" /> : null;
  const rows = b.data.rows;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Guard discipline appeals</h2>
          <div className="muted small">
            A guard may appeal a warning, suspension, downgrade or dismissal within {b.data.rule.value.withinDays} days. The HR Director or
            the CEO who did not record the step decides, with reasons.
          </div>
        </div>
      </div>
      <div className="list">
        {rows.length === 0 && <div className="empty">No appeals.</div>}
        {rows.map((r) => (
          <div key={r.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
            <div style={{ fontWeight: 600 }}>
              {r.personName} ({r.staffNo}) · {r.label} · {dateLabel(r.date)}
            </div>
            <div className="muted small">
              {r.by}: {r.note}
            </div>
            <DisciplineAppealBox x={r} self={false} onChange={() => b.reload()} />
          </div>
        ))}
      </div>
    </section>
  );
}
