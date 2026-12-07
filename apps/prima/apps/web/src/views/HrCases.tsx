import { Select } from '../SearchSelect';
import { useState } from 'react';
import { isOwnerAdmin } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { DisciplineAppealBox } from './People';
import { Card, Empty } from '../kit';
import { Chip, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import '../styles/hrx.css';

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
  // The staff list for opening a case: HR, and the owner, who may open one too (P78).
  const staff = useLoad(() => (keepsHr(u) || isOwnerAdmin(u) ? api.hrLeaveSettings() : Promise.resolve(null)), [u.id]);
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
  const openCount = d.rows.filter((r) => r.status === 'open').length;
  return (
    <Card
      flush
      title="Staff HR files"
      sub="What happened with each staff member. The staff member is told the charge in writing and heard before any inquiry. Sexual harassment complaints are confidential to HR, the HR Director and the CEO."
      actions={
        <>
          <Chip tone="info">{openCount} open</Chip>
          {d.canOpen && !opening && (
            <button className="btn btn-sm btn-primary" onClick={() => setOpening(true)}>
              Open a case
            </button>
          )}
        </>
      }
    >
      {opening && (
        <div className="hp-section">
          <div className="hx-form">
            <h3 className="hx-form-title">Open a case</h3>
            <div className="hx-form-grid">
              <label className="field">
                <span className="label">Staff member</span>
                <Select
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
                </Select>
              </label>
              <label className="field">
                <span className="label">Kind</span>
                <Select
                  className="select"
                  value={f.kind}
                  onChange={(e) => setF({ ...f, kind: e.target.value as keyof typeof KIND_LABEL })}
                  aria-label="Kind"
                >
                  {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="field">
                <span className="label">Complainant (if any)</span>
                <Select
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
                </Select>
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
              <label className="field hx-form-wide">
                <span className="label">What the case is about</span>
                <input
                  className="input"
                  placeholder="What the case is about"
                  aria-label="What the case is about"
                  value={f.title}
                  onChange={(e) => setF({ ...f, title: e.target.value })}
                />
              </label>
              <label className="field hx-form-wide">
                <span className="label">First note</span>
                <input
                  className="input"
                  placeholder="First note"
                  aria-label="First note"
                  value={f.note}
                  onChange={(e) => setF({ ...f, note: e.target.value })}
                />
              </label>
            </div>
            <div className="hx-form-actions">
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || !f.personId || f.title.trim().length < 5 || !f.receivedOn}
                onClick={async () => {
                  const r = await act.run(() => api.openHrCase({ ...f, complainantId: f.complainantId || null }), 'Case opened.');
                  if (r) {
                    setOpening(false);
                    list.reload();
                  }
                }}
              >
                Open case
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => setOpening(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {d.rows.length === 0 && <Empty title="No cases." />}
      {d.rows.length > 0 && (
        <ul className="hx-rows">
          {d.rows.slice(0, 40).map((c) => (
            <li key={c.id} className="hx-row" data-tone={c.replyOverdue ? 'crit' : undefined}>
              <div className="hx-row-main">
                <span className="hx-row-title">
                  {c.person?.name ?? c.personId} · {KIND_LABEL[c.kind]}
                </span>
                <span className="hx-row-meta">
                  {c.title} · received {dateLabel(c.receivedOn)}
                </span>
                {(c.shAnswerBy || c.replyOverdue) && (
                  <span className="hp-due" data-late={c.replyOverdue ? '1' : undefined}>
                    {c.shAnswerBy ? `Inquire or answer in writing by ${dateLabel(c.shAnswerBy)}` : ''}
                    {c.shAnswerBy && c.replyOverdue ? ' · ' : ''}
                    {c.replyOverdue ? 'Reply overdue' : ''}
                  </span>
                )}
              </div>
              <div className="hx-row-side">
                {c.confidential && <Chip tone="crit">confidential</Chip>}
                <Chip tone={c.status === 'open' ? 'warn' : 'neutral'}>{c.status}</Chip>
                <button className="btn btn-sm" aria-expanded={openId === c.id} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                  {openId === c.id ? 'Close' : 'File'}
                </button>
              </div>
              {openId === c.id && (
                <div className="hx-row-body">
                  <ol className="hp-tl" aria-label="Steps in this file">
                    {c.steps.map((s, i) => (
                      <li key={i}>
                        <span className="hp-tl-dot" aria-hidden="true" />
                        <div className="hp-tl-text">
                          <span className="hp-tl-head">
                            <b>{STEP_LABEL[s.kind]}</b>
                            <span className="hx-row-meta">
                              {dateTimeLabel(s.at)} · {s.by}
                            </span>
                          </span>
                          <span className="hx-row-text">
                            {s.note}
                            {s.replyDue ? ` (reply by ${dateLabel(s.replyDue)})` : ''}
                            {s.panel ? ` (panel: ${s.panel.join(', ')}, hearing ${s.hearingOn ? dateLabel(s.hearingOn) : ''})` : ''}
                            {s.proven != null ? ` (${s.proven ? 'proven' : 'not proven'})` : ''}
                            {s.outcome ? ` (${s.outcome.replace('_', ' ')}${s.suspensionDays ? `, ${s.suspensionDays} days` : ''})` : ''}
                            {s.appealResult
                              ? ` (${APPEAL_RESULT[s.appealResult]}${s.variedTo ? `: ${VARIED_TO[s.variedTo as keyof typeof VARIED_TO] ?? s.variedTo}` : ''})`
                              : ''}
                            {s.kind === 'appeal' && s.lang
                              ? ` (letter in ${APPEAL_LANGS[s.lang as keyof typeof APPEAL_LANGS] ?? s.lang})`
                              : ''}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {(c.canAct || c.canDecideOutcome) && (
                    <div className="hx-form">
                      <h3 className="hx-form-title">Record the next step</h3>
                      <div className="hx-form-grid">
                        <label className="field">
                          <span className="label">Step</span>
                          <Select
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
                          </Select>
                        </label>
                        {st.kind === 'inquiry_set' && (
                          <>
                            <label className="field">
                              <span className="label">Inquiry panel</span>
                              <select
                                className="select"
                                multiple
                                aria-label="Inquiry panel"
                                value={st.panelIds ? st.panelIds.split(',') : []}
                                onChange={(e) => setSt({ ...st, panelIds: Array.from(e.target.selectedOptions, (o) => o.value).join(',') })}
                              >
                                {people
                                  .filter((p) => p.personId !== c.personId && p.personId !== c.complainantId)
                                  .map((p) => (
                                    <option key={p.personId} value={p.personId}>
                                      {p.name}
                                    </option>
                                  ))}
                              </select>
                            </label>
                            <label className="field">
                              <span className="label">Hearing day</span>
                              <input
                                className="input"
                                type="date"
                                aria-label="Hearing day"
                                value={st.hearingOn}
                                onChange={(e) => setSt({ ...st, hearingOn: e.target.value })}
                              />
                            </label>
                          </>
                        )}
                        {st.kind === 'inquiry_held' && (
                          <label className="field">
                            <span className="label">Proven?</span>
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
                          </label>
                        )}
                        {st.kind === 'outcome' && (
                          <label className="field">
                            <span className="label">Outcome</span>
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
                          </label>
                        )}
                        {(st.kind === 'suspension_pending_inquiry' || st.outcome === 'suspension') && (
                          <label className="field">
                            <span className="label">Days</span>
                            <input
                              className="input"
                              inputMode="numeric"
                              placeholder="Days"
                              aria-label="Days"
                              value={st.days}
                              onChange={(e) => setSt({ ...st, days: e.target.value })}
                            />
                          </label>
                        )}
                        <label className="field hx-form-wide">
                          <span className="label">What happened</span>
                          <input
                            className="input"
                            placeholder="What happened (needed)"
                            aria-label="What happened"
                            value={st.note}
                            onChange={(e) => setSt({ ...st, note: e.target.value })}
                          />
                        </label>
                      </div>
                      <div className="hx-form-actions">
                        <button
                          className="btn btn-sm btn-primary"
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
                              setSt({ kind: 'note', note: '', panelIds: '', hearingOn: '', proven: '', outcome: '', days: '' });
                              list.reload();
                            }
                          }}
                        >
                          Record
                        </button>
                      </div>
                    </div>
                  )}
                  <AppealBox c={c} onDone={() => list.reload()} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {act.error && (
        <div className="hp-section">
          <ErrorNotice error={act.error} />
        </div>
      )}
    </Card>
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
    <div className="hx-form">
      <h3 className="hx-form-title">Appeal</h3>
      <p className="hx-row-text">
        Against {STEP_LABEL[ap.against.kind as StepKind] ?? ap.against.kind}
        {ap.against.outcome ? ` (${ap.against.outcome.replace('_', ' ')})` : ''} by {ap.against.by}.{' '}
        {ap.decided ? (
          <Chip tone="ok">{APPEAL_RESULT[ap.decided.result ?? 'upheld']}</Chip>
        ) : ap.pending ? (
          <Chip tone="warn">waiting for a decision</Chip>
        ) : (
          <span className="muted">The staff member may appeal in writing by {ap.dueBy ? dateLabel(ap.dueBy) : ''}.</span>
        )}
      </p>
      {ap.canLodge && (
        <>
          <div className="hx-form-grid">
            <label className="field hx-form-wide">
              <span className="label">Grounds of appeal</span>
              <input
                className="input"
                placeholder="From the staff member's letter"
                aria-label="Grounds of appeal"
                value={a.note}
                onChange={(e) => setA({ ...a, note: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">Language of the letter</span>
              <Select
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
              </Select>
            </label>
          </div>
          <div className="hx-form-actions">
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
        </>
      )}
      {ap.canDecide && (
        <>
          <p className="hx-row-text muted">Grounds: {ap.lodged?.note}</p>
          <div className="hx-form-grid">
            <label className="field">
              <span className="label">Decision</span>
              <Select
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
              </Select>
            </label>
            {a.result === 'varied' && (
              <label className="field">
                <span className="label">Varied to</span>
                <Select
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
                </Select>
              </label>
            )}
            <label className="field hx-form-wide">
              <span className="label">Reasons in writing</span>
              <input
                className="input"
                placeholder="Reasons in writing (needed)"
                aria-label="Reasons for the appeal decision"
                value={a.note}
                onChange={(e) => setA({ ...a, note: e.target.value })}
              />
            </label>
          </div>
          <div className="hx-form-actions">
            <button
              className="btn btn-sm btn-primary"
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
        </>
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
    <Card
      flush
      title="Guard discipline appeals"
      sub={`A guard may appeal a warning, suspension, downgrade or dismissal within ${b.data.rule.value.withinDays} days. The HR Director or the CEO who did not record the step decides, with reasons.`}
    >
      {rows.length === 0 ? (
        <Empty title="No appeals." />
      ) : (
        <ul className="hx-rows">
          {rows.map((r) => (
            <li key={r.id} className="hx-row">
              <div className="hx-row-main">
                <span className="hx-row-title">
                  {r.personName} ({r.staffNo}) · {r.label} · {dateLabel(r.date)}
                </span>
                <span className="hx-row-meta">
                  {r.by}: {r.note}
                </span>
              </div>
              <div className="hx-row-body">
                <DisciplineAppealBox x={r} self={false} onChange={() => b.reload()} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
