import { DraftHelp } from '../DraftHelp';
import { GuardNeedsButton } from './GuardNeeds';
import { Help } from '../help';
import { Named } from '../named';
import { RecordButton } from './RecordForm';
import { useState } from 'react';
import { api, type Vacancies } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Loading, dateLabel, useAction, useLoad } from '../ui';

/**
 * HR Phase 3, slice 3B (Fauzan, 2 Nov 2026): joining and leaving. Prima works out what must be filed and the latest day
 * to file it, drafts the EA figures and the register, and reminds HR about probation and retirement. Vacancies are
 * approved by the CEO and signed by the company head.
 */
function save(f: { filename: string; body: string }) {
  const url = URL.createObjectURL(new Blob([f.body], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function keepsHr(u: { role: string; department?: string | null; leadership?: string | null }) {
  return (u.role === 'pwvsb_officer' && u.department === 'hr') || u.leadership === 'cos' || u.leadership === 'deputy_cos';
}

export function JoinLeavePanel() {
  const { me } = useApp();
  const hr = keepsHr(me.user);
  const b = useLoad(() => (hr ? api.hrJoinLeave() : Promise.resolve(null)), [hr]);
  const act = useAction();
  const [ref, setRef] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [ext, setExt] = useState<Record<string, string>>({});
  const [guide, setGuide] = useState<Awaited<ReturnType<typeof api.leavingGuide>> | null>(null);
  if (!hr) return null;
  if (b.error) return <ErrorNotice error={b.error} />;
  if (!b.data) return <Loading what="joining and leaving" />;
  const d = b.data;
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const open = d.filings.filter((f) => !f.filed);
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Joining and leaving</h2>
          <Help className="muted small">
            Filings show the latest day to file. Prima drafts and reminds; HR files with LHDN, KWSP and PERKESO and records the reference.
          </Help>
        </div>
        <Chip tone={open.some((f) => f.overdue) ? 'crit' : open.length ? 'warn' : 'ok'}>{open.length} to file</Chip>
      </div>
      {d.maternityGuard.map((p) => (
        <div key={p.personId} className="notice small" data-tone="crit">
          {p.name} ({p.staffNo}): termination recorded around maternity leave. Employment Act s.41A allows it only for misconduct, wilful
          breach or closure.
        </div>
      ))}
      <h3>Filings</h3>
      <div className="list">
        {d.filings.length === 0 && <div className="empty">Nothing due.</div>}
        {d.filings.map((f) => (
          <div key={f.id} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {f.label} · {f.name ?? f.companyName}
              </div>
              <div className="muted small">
                {f.filed
                  ? `Filed ${dateLabel(f.filed.filedOn)}, reference ${f.filed.ref}, by ${f.filed.by}`
                  : `Latest by ${dateLabel(f.latestBy)}`}{' '}
                · {f.companyName}
                {f.kind === 'EA' || f.kind === 'BORANG_E' ? ` · year ${f.period}` : ''}
              </div>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {f.kind === 'EA' && (
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() => void act.run(() => api.eaDraft(f.companyId, f.period)).then((r) => r && save(r))}
                >
                  EA figures
                </button>
              )}
              {!f.filed && (
                <>
                  <Chip tone={f.overdue ? 'crit' : 'warn'}>{f.overdue ? 'late' : 'due'}</Chip>
                  <Named label={`Reference for ${f.label}`}>
                    <input
                      className="input"
                      style={{ width: 160 }}
                      placeholder="Reference"
                      aria-label={`Reference for ${f.label}`}
                      value={ref[f.id] ?? ''}
                      onChange={(e) => setRef((x) => ({ ...x, [f.id]: e.target.value }))}
                    />
                  </Named>
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || (ref[f.id] ?? '').trim().length < 3}
                    onClick={() =>
                      void act
                        .run(
                          () =>
                            api.recordHrFiling({
                              kind: f.kind,
                              companyId: f.companyId,
                              personId: f.personId,
                              period: f.period,
                              ref: ref[f.id] ?? '',
                              filedOn: today,
                            }),
                          'Recorded.',
                        )
                        .then(() => b.reload())
                    }
                  >
                    Filed today
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {d.probations.length > 0 && (
        <>
          <h3>Probation to confirm or extend</h3>
          <div className="list">
            {d.probations.map((p) => (
              <div
                key={p.personId}
                className="list-item"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 6,
                }}
              >
                <div>
                  <span style={{ fontWeight: 600 }}>{p.name}</span> ({p.staffNo}) · {p.companyName} · ends {dateLabel(p.endsOn)}{' '}
                  {p.overdue && <Chip tone="crit">passed</Chip>}
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <Named label={`Comment for ${p.name}`}>
                    <input
                      className="input"
                      placeholder="Comment (needed)"
                      aria-label={`Comment for ${p.name}`}
                      value={note[p.personId] ?? ''}
                      onChange={(e) => setNote((x) => ({ ...x, [p.personId]: e.target.value }))}
                    />
                  </Named>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={act.busy || !(note[p.personId] ?? '').trim()}
                    onClick={() =>
                      void act
                        .run(() => api.decideProbation(p.personId, 'confirm', null, note[p.personId] ?? ''), 'Confirmed.')
                        .then(() => b.reload())
                    }
                  >
                    Confirm
                  </button>
                  <Named label="New last day of probation">
                    <input
                      className="input"
                      type="date"
                      aria-label="New last day of probation"
                      value={ext[p.personId] ?? ''}
                      onChange={(e) => setExt((x) => ({ ...x, [p.personId]: e.target.value }))}
                    />
                  </Named>
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || !(note[p.personId] ?? '').trim() || !ext[p.personId]}
                    onClick={() =>
                      void act
                        .run(
                          () => api.decideProbation(p.personId, 'extend', ext[p.personId], note[p.personId] ?? ''),
                          'Probation extended.',
                        )
                        .then(() => b.reload())
                    }
                  >
                    Extend
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {d.retirements.length > 0 && (
        <>
          <h3>At or near retirement age ({d.rule.value.retireAge})</h3>
          <div className="list">
            {d.retirements.map((p) => (
              <div key={p.personId} className="list-item">
                <div>
                  {p.name} ({p.staffNo}) · {p.companyName} · age {p.age}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <Chip tone={p.over ? 'crit' : 'warn'}>{p.over ? 'over 60' : 'soon'}</Chip>
                  <button
                    className="btn btn-sm"
                    onClick={() => void act.run(() => api.leavingGuide(p.personId)).then((g) => g && setGuide(g))}
                  >
                    Leaving guide
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {guide && (
        <div className="notice small" data-tone="info" style={{ marginTop: 8 }}>
          <div style={{ fontWeight: 600 }}>
            Leaving guide: {guide.name}, {guide.years} years of service
          </div>
          <div>
            Notice under the Act: {guide.noticeWeeks} weeks. Termination benefit:{' '}
            {guide.benefit.eligible
              ? `${guide.benefit.daysPerYear} days a year, about RM${guide.benefit.amount.toLocaleString('en-MY', { minimumFractionDigits: 2 })}`
              : 'not due (under 12 months)'}
            .
          </div>
          <div>
            Resignation notice: {guide.resignation.basis} ({guide.resignation.days} days).
            {guide.resignation.short &&
              ` Notice given is ${guide.resignation.givenDays} days, shorter than this: agree pay in place of notice in writing, or correct the last day.`}
          </div>
          <div>Personnel records are kept until {guide.recordsKeptUntil} (7 years after the last day).</div>
          <FinalPayBlock guide={guide} />
          <details style={{ marginTop: 4 }}>
            <summary>Resignation procedure (handbook, English and Malay)</summary>
            <ol style={{ margin: '6px 0 0 18px' }}>
              {guide.resignation.procedure.en.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <ol style={{ margin: '6px 0 0 18px' }} lang="ms">
              {guide.resignation.procedure.ms.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </details>
          <ol style={{ margin: '6px 0 0 18px' }}>
            {guide.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <button className="btn btn-sm" onClick={() => setGuide(null)}>
            Close
          </button>
        </div>
      )}
      <h3>Register of employees</h3>
      <p className="muted small">Kept {d.rule.value.keepYears} years after a staff member leaves. Take it per employer.</p>
      <RegisterButtons />
      <ErrorNotice error={act.error} />
    </section>
  );
}

function RegisterButtons() {
  const { me } = useApp();
  const act = useAction();
  const [cid, setCid] = useState('pwvsb');
  const companies = me.companies ?? [];
  return (
    <div className="row" style={{ gap: 6 }}>
      <Named label="Employer">
        <select className="select" value={cid} onChange={(e) => setCid(e.target.value)} aria-label="Employer">
          <option value="pwvsb">PWVSB (central)</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Named>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() => void act.run(() => api.employeeRegister(cid)).then((r) => r && save(r))}
      >
        Download register
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Vacancies: HR or the company manager raises; the CEO approves; the company head signs (Fauzan, 2 Nov 2026). */
export function VacanciesPanel() {
  const { me } = useApp();
  const u = me.user;
  const allowed = keepsHr(u) || u.opsTier === 'ceo' || u.opsTier === 'om' || u.opsTier === 'regional' || u.role === 'company_manager';
  const list = useLoad(() => (allowed ? api.vacancies() : Promise.resolve(null)), [allowed]);
  const act = useAction();
  const [note, setNote] = useState<Record<string, string>>({});
  const [perkesoRef, setPerkesoRef] = useState<Record<string, string>>({});
  const [raising, setRaising] = useState(false);
  const [f, setF] = useState({
    companyId: u.role === 'company_manager' ? (u.companyIds[0] ?? '') : 'pwvsb',
    title: '',
    department: '',
    headcount: '1',
    reason: '',
    payFrom: '',
    payTo: '',
    category: 'staff' as 'staff' | 'guard' | 'officer',
    state: '',
  });
  if (!allowed) return null;
  if (list.error) return <ErrorNotice error={list.error} />;
  if (!list.data) return <Loading what="vacancies" />;
  const d = list.data;
  const step = (id: string, action: 'ceo_approve' | 'ceo_refuse' | 'sign' | 'close', done: string) =>
    void act.run(() => api.vacancyStep(id, action, note[id] ?? ''), done).then(() => list.reload());
  const perkeso = (id: string, action: 'perkeso_vacancy' | 'perkeso_filled') =>
    void act
      .run(() => api.vacancyStep(id, action, perkesoRef[id] ?? ''), 'PERKESO notice recorded.')
      .then(() => {
        setPerkesoRef((x) => ({ ...x, [id]: '' }));
        list.reload();
      });
  const companies = me.companies ?? [];
  return (
    <section className="panel" data-anchor="job-posts">
      <div className="panel-head">
        <div>
          <h2>Vacancies</h2>
          <Help className="muted small">
            The CEO approves a vacancy, then the company head signs the approval. Every step needs a comment.
          </Help>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <GuardNeedsButton />
          <Chip tone="info">{d.rows.filter((r) => r.status === 'open').length} open</Chip>
        </div>
      </div>
      <div className="list">
        {d.rows.length === 0 && <div className="empty">No vacancies.</div>}
        {d.rows.slice(0, 30).map((r) => (
          <div key={r.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {r.headcount} x {r.title} · {r.companyName}
                  {r.category && r.category !== 'staff'
                    ? ` · ${r.category === 'guard' ? 'guard' : 'patrolling officer'}, ${r.state ?? ''}`
                    : ''}
                </div>
                <div className="muted small">
                  {r.reason}
                  {r.payFrom ? ` · RM${r.payFrom}${r.payTo ? ` to RM${r.payTo}` : ''}` : ''} · raised by {r.raisedBy}
                  {r.ceo ? ` · CEO ${r.ceo.approve ? 'approved' : 'refused'}: ${r.ceo.note}` : ''}
                  {r.head ? ` · signed by ${r.head.by}: ${r.head.note}` : ''}
                </div>
              </div>
              <Chip
                tone={
                  r.status === 'open' || r.status === 'filled'
                    ? 'ok'
                    : r.status === 'refused' || r.status === 'cancelled'
                      ? 'neutral'
                      : 'warn'
                }
              >
                {
                  {
                    waiting_ceo: 'waiting for the CEO',
                    waiting_head: 'waiting for the company head',
                    open: 'open',
                    refused: 'refused',
                    filled: 'filled',
                    cancelled: 'cancelled',
                  }[r.status]
                }
              </Chip>
            </div>
            {(r.canCeo || r.canSign || r.canClose) && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Named label={`Comment on ${r.title}`}>
                  <input
                    className="input"
                    placeholder="Comment (needed)"
                    aria-label={`Comment on ${r.title}`}
                    value={note[r.id] ?? ''}
                    onChange={(e) => setNote((x) => ({ ...x, [r.id]: e.target.value }))}
                  />
                </Named>
                {r.canCeo && (
                  <>
                    <button
                      className="btn btn-sm btn-primary btn-decide-yes"
                      disabled={act.busy || !(note[r.id] ?? '').trim()}
                      onClick={() => step(r.id, 'ceo_approve', 'Approved.')}
                    >
                      Approve
                    </button>
                    <button
                      className="btn btn-sm btn-decide-no"
                      disabled={act.busy || !(note[r.id] ?? '').trim()}
                      onClick={() => step(r.id, 'ceo_refuse', 'Refused.')}
                    >
                      Reject
                    </button>
                  </>
                )}
                {r.canSign && (
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={act.busy || !(note[r.id] ?? '').trim()}
                    onClick={() => step(r.id, 'sign', 'Signed.')}
                  >
                    Sign the approval
                  </button>
                )}
                {r.canClose && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || !(note[r.id] ?? '').trim()}
                    onClick={() => step(r.id, 'close', r.status === 'open' ? 'Marked filled.' : 'Cancelled.')}
                  >
                    {r.status === 'open' ? 'Mark filled' : 'Cancel'}
                  </button>
                )}
              </div>
            )}
            {(r.perkeso?.vacancy || r.perkeso?.filled || r.perkesoVacancyNeeded || r.perkesoFilledDue) && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {r.perkeso?.vacancy ? (
                  <Chip tone="ok">
                    PERKESO told of the vacancy on {r.perkeso.vacancy.on} (ref {r.perkeso.vacancy.ref})
                  </Chip>
                ) : r.perkesoVacancyNeeded ? (
                  <Chip tone="warn">Tell PERKESO of this vacancy before any offer or hire (EIS Act s.45F)</Chip>
                ) : null}
                {r.perkeso?.filled ? (
                  <Chip tone="ok">
                    PERKESO told the post is filled on {r.perkeso.filled.on} (ref {r.perkeso.filled.ref})
                  </Chip>
                ) : r.perkesoFilledDue ? (
                  <Chip tone={r.perkesoFilledLate ? 'crit' : 'warn'}>
                    Tell PERKESO the post is filled by {r.perkesoFilledDue}
                    {r.perkesoFilledLate ? ' (late)' : ''}
                  </Chip>
                ) : null}
              </div>
            )}
            {(r.canPerkesoVacancy || r.canPerkesoFilled) && (r.perkesoInForce || r.perkesoFilledDue) && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Named label={`PERKESO reference for ${r.title}`}>
                  <input
                    className="input"
                    placeholder="PERKESO reference (MYFutureJobs)"
                    aria-label={`PERKESO reference for ${r.title}`}
                    value={perkesoRef[r.id] ?? ''}
                    onChange={(e) => setPerkesoRef((x) => ({ ...x, [r.id]: e.target.value }))}
                  />
                </Named>
                {r.canPerkesoVacancy && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || (perkesoRef[r.id] ?? '').trim().length < 3}
                    onClick={() => perkeso(r.id, 'perkeso_vacancy')}
                  >
                    Record vacancy notice
                  </button>
                )}
                {r.canPerkesoFilled && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || (perkesoRef[r.id] ?? '').trim().length < 3}
                    onClick={() => perkeso(r.id, 'perkeso_filled')}
                  >
                    Record filled notice
                  </button>
                )}
              </div>
            )}
            {r.applicantCount !== null && (r.status === 'open' || (r.applicantCount ?? 0) > 0) && (
              <ApplicantList
                vacancyId={r.id}
                count={r.applicantCount ?? 0}
                hired={r.hiredCount ?? 0}
                headcount={r.headcount}
                post={{ title: r.title, department: r.department }}
              />
            )}
            {(r.hiredNotJoined ?? 0) > 0 && <Chip tone="warn">{r.hiredNotJoined} hired, not yet on the staff records</Chip>}
            {(r.status === 'open' || r.advert) && (
              <JobPost
                key={`${r.id}:${r.advert?.version ?? 0}:${r.advert?.status ?? ''}`}
                row={r}
                channels={d.channels}
                onDone={() => list.reload()}
              />
            )}
          </div>
        ))}
      </div>
      {d.jobPages.length > 0 && <CompanyJobPagesCard pages={d.jobPages} installed={d.jobPagesInstalled} onDone={() => list.reload()} />}
      {d.canRaise && !raising && (
        <button className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 8 }} onClick={() => setRaising(true)}>
          Raise a vacancy
        </button>
      )}
      {raising && (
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
              <span className="label">Employer</span>
              <select
                className="select"
                value={f.companyId}
                onChange={(e) => setF({ ...f, companyId: e.target.value })}
                aria-label="Employer"
              >
                {keepsHr(u) && <option value="pwvsb">PWVSB (central)</option>}
                {companies
                  .filter((c) => keepsHr(u) || u.companyIds.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              <span className="label">Job title</span>
              <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Job title" />
            </label>
            <label className="field">
              <span className="label">Department</span>
              <input
                className="input"
                value={f.department}
                onChange={(e) => setF({ ...f, department: e.target.value })}
                aria-label="Department"
              />
            </label>
            <label className="field">
              <span className="label">Kind of post</span>
              <select
                className="select"
                value={f.category}
                onChange={(e) => setF({ ...f, category: e.target.value as typeof f.category })}
                aria-label="Kind of post"
              >
                <option value="staff">Office staff</option>
                <option value="guard">Guard</option>
                <option value="officer">Patrolling officer</option>
              </select>
            </label>
            {f.category !== 'staff' && (
              <label className="field">
                <span className="label">State (its OM approves the job post)</span>
                <select className="select" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} aria-label="State">
                  <option value="">Choose…</option>
                  {MY_STATES.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span className="label">How many</span>
              <input
                className="input"
                inputMode="numeric"
                value={f.headcount}
                onChange={(e) => setF({ ...f, headcount: e.target.value })}
                aria-label="How many"
              />
            </label>
            <label className="field">
              <span className="label">Pay from (RM a month)</span>
              <input
                className="input"
                inputMode="decimal"
                value={f.payFrom}
                onChange={(e) => setF({ ...f, payFrom: e.target.value })}
                aria-label="Pay from"
              />
            </label>
            <label className="field">
              <span className="label">Pay to (RM a month)</span>
              <input
                className="input"
                inputMode="decimal"
                value={f.payTo}
                onChange={(e) => setF({ ...f, payTo: e.target.value })}
                aria-label="Pay to"
              />
            </label>
          </div>
          <Named label="Why the post is needed">
            <input
              className="input"

              aria-label="Why the post is needed"
              value={f.reason}
              onChange={(e) => setF({ ...f, reason: e.target.value })}
            />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary"
              disabled={
                act.busy ||
                f.title.trim().length < 3 ||
                f.reason.trim().length < 5 ||
                (f.category !== 'staff' && !f.state) ||
                !/^\d+$/.test(f.headcount)
              }
              onClick={async () => {
                const r = await act.run(
                  () =>
                    api.raiseVacancy({
                      companyId: f.companyId,
                      title: f.title,
                      department: f.department,
                      headcount: Number(f.headcount),
                      reason: f.reason,
                      payFrom: f.payFrom ? Number(f.payFrom) : null,
                      payTo: f.payTo ? Number(f.payTo) : null,
                      category: f.category,
                      state: f.category === 'staff' ? null : f.state,
                    }),
                  'Sent to the CEO.',
                );
                if (r) {
                  setRaising(false);
                  list.reload();
                }
              }}
            >
              Send to the CEO
            </button>
            <button className="btn" onClick={() => setRaising(false)}>
              Close
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

const MY_STATES = [
  'Johor',
  'Kedah',
  'Kelantan',
  'Kuala Lumpur',
  'Labuan',
  'Melaka',
  'Negeri Sembilan',
  'Pahang',
  'Perak',
  'Perlis',
  'Pulau Pinang',
  'Putrajaya',
  'Sabah',
  'Sarawak',
  'Selangor',
  'Terengganu',
];

type VacancyRow = Vacancies['rows'][number];
type ChannelRow = Vacancies['channels'][number];

const ADVERT_STATUS: Record<string, string> = {
  draft: 'draft',
  waiting_approval: 'waiting for approval',
  approved: 'approved, not published',
  withdrawn: 'withdrawn',
};

/**
 * The job post for an open vacancy (rule HR-JOB-ADVERT, Fauzan 5 Nov 2026). HR or the company manager drafts; the
 * HR Director (staff) or the state's OM (guards, patrolling officers) approves. An approved post goes out by itself to
 * the company's connected Facebook and LinkedIn pages; a post HR makes by hand is recorded as HR's own statement.
 */
function JobPost({ row, channels, onDone }: { row: VacancyRow; channels: ChannelRow[]; onDone: () => void }) {
  const a = row.advert ?? null;
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(a?.text ?? '');
  const [chosen, setChosen] = useState<string[]>(a?.channels ?? ['facebook']);
  const [applyHow, setApplyHow] = useState(a?.applyHow ?? '');
  // A closing date is required (within 90 days); a new post starts at 30 days from today, Malaysia time.
  const [closingDate, setClosingDate] = useState(
    a?.closingDate ?? new Date(Date.now() + 8 * 3_600_000 + 30 * 86_400_000).toISOString().slice(0, 10),
  );
  const [note, setNote] = useState('');
  const [postChannel, setPostChannel] = useState<string>(a?.channels[0] ?? 'facebook');
  const [link, setLink] = useState('');
  const [where, setWhere] = useState('');
  const noLink = postChannel === 'whatsapp' || postChannel === 'notice_board' || postChannel === 'other_place';
  const step = (
    action: 'draft' | 'submit' | 'approve' | 'return' | 'record_posted' | 'withdraw' | 'send',
    input: Record<string, unknown>,
    done: string,
  ) =>
    void act
      .run(() => api.advertStep(row.id, action, { ...input, version: a?.version }), done)
      .then((r) => {
        if (r) {
          setEditing(false);
          setNote('');
          setLink('');
          onDone();
        }
      });
  const draftInput = (useText: boolean) => ({
    text: useText ? text : '',
    channels: chosen,
    applyHow,
    closingDate: closingDate || null,
  });
  return (
    <div className="card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div style={{ fontWeight: 600 }}>Job post</div>
        <div className="row" style={{ gap: 6 }}>
          {a && (
            <Chip tone={a.status === 'approved' ? 'ok' : a.status === 'withdrawn' ? 'neutral' : 'warn'}>{ADVERT_STATUS[a.status]}</Chip>
          )}
          <Chip tone="neutral">Publishing off</Chip>
        </div>
      </div>
      <div className="muted small">
        Approved by the {row.approverLabel}, never by the person who wrote the wording. Social accounts are not connected yet, so Prima does
        not post anything.
      </div>
      {row.advertApproverMissing && (
        <div className="small" style={{ color: 'var(--warn, #b54708)' }}>
          No Operations Manager covers {row.state} yet, so nobody can approve this post. Ask for an OM to be assigned to the state.
        </div>
      )}
      {row.advertExpired && a?.status !== 'withdrawn' && (
        <div className="small" style={{ color: 'var(--warn, #b54708)' }}>
          The closing date has passed. Withdraw the post and take down any copies made by hand, or edit it with a new date.
        </div>
      )}
      {a && !editing && (
        <>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
            {a.text}
          </pre>
          <div className="muted small">
            Version {a.version} ·{' '}
            {a.origin === 'template'
              ? "drafted from Prima's template (AI not connected)"
              : a.origin === 'ai'
                ? 'drafted by AI, not yet checked'
                : 'written by hand'}{' '}
            · by {a.writtenBy} · to {a.channels.join(', ')}
            {a.closingDate ? ` · closes ${a.closingDate}` : ''}
            {a.approved ? ` · approved by ${a.approved.by}: ${a.approved.note}` : ''}
          </div>
          {row.advertChecks.map((c) => (
            <div key={c.code} className="small" style={{ color: c.level === 'block' ? 'var(--crit, #b42318)' : 'var(--warn, #b54708)' }}>
              {c.level === 'block' ? 'Must fix: ' : 'Check: '}
              {c.message}
            </div>
          ))}
          {a.status === 'approved' && (a.outbox ?? []).length > 0 && (
            <div className="muted small">
              Sent by Prima:{' '}
              {(a.outbox ?? []).map((o, i) => (
                <span key={o.channel}>
                  {i > 0 ? ' · ' : ''}
                  {o.status === 'posted' && o.link ? (
                    <a href={o.link} target="_blank" rel="noopener noreferrer">
                      {o.channel}: posted
                    </a>
                  ) : o.status === 'failed' ? (
                    `${o.channel}: not posted${o.error ? ` (${o.error})` : ''}`
                  ) : o.status === 'unknown' ? (
                    `${o.channel}: no clear answer, check the page`
                  ) : o.status === 'sending' ? (
                    `${o.channel}: sending`
                  ) : (
                    `${o.channel}: not connected, use Post on`
                  )}
                </span>
              ))}
            </div>
          )}
          {row.canAdvertSend && (
            <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => step('send', {}, 'Sent to the connected pages.')}>
              Send to the connected pages now
            </button>
          )}
          {row.canAdvertSend &&
            (a.outbox ?? [])
              .filter((o) => o.version === a.version && (o.status === 'unknown' || o.status === 'sending'))
              .map((o) => (
                <button
                  key={o.channel}
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() => step('send', { checked: true, channel: o.channel }, `Sent again to ${o.channel}.`)}
                >
                  Not on {o.channel}, send again
                </button>
              ))}
          {a.manualPosts.length > 0 && (
            <div className="muted small">
              Posted by hand (recorded by HR, not checked by Prima):{' '}
              {a.manualPosts
                .map(
                  (p) =>
                    `${p.link ? `${p.channel} ${p.link}` : `${p.channel.replace('_', ' ')}: ${p.where} (no link)`} (wording v${p.version}${p.version !== a.version ? ', older wording' : ''})`,
                )
                .join(' · ')}
            </div>
          )}
        </>
      )}
      {editing && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {channels.map((c) => (
              <label key={c.id} className="small" title={c.why}>
                <input
                  type="checkbox"
                  checked={chosen.includes(c.id)}
                  onChange={(e) => setChosen((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))}
                />{' '}
                {c.name} ({c.paid ? 'paid per post, ' : ''}
                {c.connected ? 'posts by itself' : 'not connected'})
              </label>
            ))}
          </div>
          <Named label="How to apply">
            <input
              className="input"
              placeholder="How to apply: official company email, form link or recruitment number"
              aria-label="How to apply"
              value={applyHow}
              onChange={(e) => setApplyHow(e.target.value)}
            />
          </Named>
          <label className="field">
            <span className="label">Closing date</span>
            <input
              className="input"
              type="date"
              aria-label="Closing date"
              value={closingDate}
              onChange={(e) => setClosingDate(e.target.value)}
            />
          </label>
          <DraftHelp
            kind="job-post"
            form={() => ({
              title: row.title,
              department: row.department,
              headcount: row.headcount,
              category: row.category ?? 'staff',
              employer: row.companyName,
              payFrom: row.payFrom,
              payTo: row.payTo,
              applyHow,
              closingDate: closingDate || null,
            })}
            onUse={(u) => {
              // The suggestion goes into the wording box only; the post checks and the approver are unchanged.
              if (u.kind === 'job-post') setText(u.suggestion.text);
            }}
          />
          <Named label="Post wording">
            <textarea
              className="input"
              rows={8}
              placeholder="Leave empty and press Draft for me, or write the post yourself"
              aria-label="Post wording"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              disabled={act.busy || chosen.length === 0}
              onClick={() => step('draft', draftInput(false), 'Drafted. Read it before sending.')}
            >
              Draft for me
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || chosen.length === 0 || text.trim().length < 20}
              onClick={() => step('draft', draftInput(true), 'Saved.')}
            >
              Save my wording
            </button>
            <button className="btn btn-sm" onClick={() => setEditing(false)}>
              Close
            </button>
          </div>
        </div>
      )}
      {!editing && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {row.canAdvertDraft && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setText(a?.text ?? '');
                setEditing(true);
              }}
            >
              {a ? 'Edit the post' : 'Write the job post'}
            </button>
          )}
          {row.canAdvertSubmit && (
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || row.advertChecks.some((c) => c.level === 'block')}
              onClick={() => step('submit', {}, `Sent to the ${row.approverLabel}.`)}
            >
              Send for approval
            </button>
          )}
          {(row.canAdvertApprove || row.canAdvertWithdraw) && (
            <Named label="Job post comment">
              <input
                className="input"
                placeholder="Comment (needed)"
                aria-label="Job post comment"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
          )}
          {row.canAdvertApprove && (
            <>
              <div className="small" style={{ flexBasis: '100%', color: 'var(--warn, #b54708)' }}>
                Approving queues this wording for {a?.channels.join(', ')}. Once an account is connected and automatic posting is switched
                on, this exact wording goes out without another check.
                {row.approvingAsBackup ? ' You are approving as the Regional OM backup.' : ''}
              </div>
              <button
                className="btn btn-sm btn-primary btn-decide-yes"
                disabled={act.busy || !note.trim()}
                onClick={() => step('approve', { note }, 'Approved. It is queued; nothing is posted until an account is connected.')}
              >
                Approve wording
              </button>
              <button
                className="btn btn-sm btn-decide-no"
                disabled={act.busy || !note.trim()}
                onClick={() => step('return', { note }, 'Sent back.')}
              >
                Send back
              </button>
            </>
          )}
          {row.canAdvertWithdraw && (
            <button
              data-step="final"
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => step('withdraw', { note }, 'Withdrawn.')}
            >
              Withdraw
            </button>
          )}
        </div>
      )}
      {!editing && row.postNow.length > 0 && a && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="muted small" style={{ flexBasis: '100%' }}>
            Post from the company's own signed-in account. The approved wording is copied; paste it if the page does not fill it in, then
            record the post's link below.
          </span>
          {row.postNow.map((p) => (
            <a
              key={p.channel}
              className="btn btn-sm btn-primary"
              href={p.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void navigator.clipboard?.writeText(a.text).catch(() => undefined);
                setPostChannel(p.channel);
              }}
            >
              Post on {JOB_PAGE_LABEL[p.channel] ?? p.channel}
            </a>
          ))}
        </div>
      )}
      {!editing && row.canAdvertRecord && a && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={() => void navigator.clipboard?.writeText(a.text)}>
            Copy the wording
          </button>
          <Named label="Posted on">
            <select
              className="select"
              aria-label="Posted on"
              value={postChannel}
              onChange={(e) => setPostChannel(e.target.value)}
              style={{ width: 'auto' }}
            >
              {a.channels.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="whatsapp">WhatsApp group (no link)</option>
              <option value="notice_board">Notice board (no link)</option>
              <option value="other_place">Other place (no link)</option>
            </select>
          </Named>
          {noLink ? (
            <Named label="Where it was posted">
              <input
                className="input"
                placeholder="Where: group or board name"
                aria-label="Where it was posted"
                value={where}
                onChange={(e) => setWhere(e.target.value)}
              />
            </Named>
          ) : (
            <Named label="Post link">
              <input
                className="input"
                placeholder="https link to the post you made"
                aria-label="Post link"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </Named>
          )}
          <button
            className="btn btn-sm"
            disabled={act.busy || (noLink ? where.trim().length < 3 : !link.startsWith('https://'))}
            onClick={() =>
              step(
                'record_posted',
                noLink ? { channel: postChannel, where } : { channel: postChannel, link },
                'Recorded as posted by hand.',
              )
            }
          >
            Record a post I made
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

const JOB_PAGE_LABEL: Record<string, string> = { facebook: 'Facebook', linkedin: 'LinkedIn', jobstreet: 'JobStreet' };

/** The company head links the company's own job pages (Fauzan, 2 Dec 2026). Links only; no password is kept. */
function CompanyJobPagesCard({ pages, installed, onDone }: { pages: Vacancies['jobPages']; installed: boolean; onDone: () => void }) {
  const act = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ facebook: '', linkedin: '', jobstreet: '', reason: '' });
  return (
    <div className="card" style={{ padding: 10, marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Company job pages</div>
      <div className="muted small">
        Link your company's own Facebook page, LinkedIn page and JobStreet employer page. An approved job post then shows Post on Facebook,
        LinkedIn or JobStreet, which opens your page with the wording ready. Prima keeps the links only, never a password.
      </div>
      {!installed && (
        <div className="small" style={{ color: 'var(--warn, #b54708)' }}>
          Saving links is not switched on yet. Ask IT.
        </div>
      )}
      {pages.map((p) => (
        <div key={p.companyId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <span className="small">
              <b>{p.companyName}</b>:{' '}
              {(['facebook', 'linkedin', 'jobstreet'] as const)
                .map((c) => `${JOB_PAGE_LABEL[c]} ${p[c] ? 'linked' : 'not linked'}`)
                .join(' · ')}
              {p.by ? ` · by ${p.by}` : ''}
            </span>
            {installed && open !== p.companyId && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  setF({ facebook: p.facebook ?? '', linkedin: p.linkedin ?? '', jobstreet: p.jobstreet ?? '', reason: '' });
                  setOpen(p.companyId);
                }}
              >
                Link pages
              </button>
            )}
          </div>
          {open === p.companyId && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {(['facebook', 'linkedin', 'jobstreet'] as const).map((c) => (
                <Named key={c} label={`${JOB_PAGE_LABEL[c]} page link`}>
                  <input
                    className="input"
                    aria-label={`${JOB_PAGE_LABEL[c]} page link`}
                    placeholder={`https link to the company's ${JOB_PAGE_LABEL[c]} page (empty to unlink)`}
                    value={f[c]}
                    onChange={(e) => setF((x) => ({ ...x, [c]: e.target.value }))}
                  />
                </Named>
              ))}
              <Named label="Reason for the change">
                <input
                  className="input"
                  aria-label="Reason for the change"
                  placeholder="Reason (needed)"
                  value={f.reason}
                  onChange={(e) => setF((x) => ({ ...x, reason: e.target.value }))}
                />
              </Named>
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy || f.reason.trim().length < 5}
                  onClick={() =>
                    void act
                      .run(() => api.setCompanyJobPages(p.companyId, f), 'Job pages saved.')
                      .then((r) => {
                        if (r) {
                          setOpen(null);
                          onDone();
                        }
                      })
                  }
                >
                  Save pages
                </button>
                <button className="btn btn-sm" onClick={() => setOpen(null)}>
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
      <ErrorNotice error={act.error} />
    </div>
  );
}

type ApplicantStatus = 'new' | 'shortlisted' | 'interview' | 'offered' | 'hired' | 'rejected' | 'withdrawn';
const APPLICANT_LABEL: Record<ApplicantStatus, string> = {
  new: 'new',
  shortlisted: 'shortlisted',
  interview: 'interview',
  offered: 'offered',
  hired: 'hired',
  rejected: 'not taken',
  withdrawn: 'withdrew',
};
const SOURCES = ['facebook', 'instagram', 'linkedin', 'tiktok', 'jobstreet', 'walk_in', 'referral', 'other'] as const;

/**
 * Applicants for one vacancy (Fauzan, 5 Nov 2026: HR only). Name and one way to reach them; no IC or CV kept here.
 * Hiring someone does not create a staff record: HR then uses the joining steps.
 */
/** Flow gaps batch 4 (29 Nov 2026): HR links a hired applicant to the staff record it added, with the start day. */
function LinkJoined({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const act = useAction();
  const [staffNo, setStaffNo] = useState('');
  const [startOn, setStartOn] = useState('');
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Named label={`Staff number for ${name}`}>
        <input
          className="input"
          style={{ maxWidth: 140 }}
          aria-label={`Staff number for ${name}`}
          placeholder="Staff number"
          value={staffNo}
          onChange={(e) => setStaffNo(e.target.value)}
        />
      </Named>
      <Named label={`Start day for ${name}`}>
        <input
          className="input"
          type="date"
          aria-label={`Start day for ${name}`}
          value={startOn}
          onChange={(e) => setStartOn(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy || staffNo.trim().length < 2 || !startOn}
        onClick={() =>
          void act.run(() => api.linkHiredApplicant(id, staffNo, startOn), 'Linked to the staff record.').then((r) => r && onDone())
        }
      >
        Link staff record
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ApplicantList({
  vacancyId,
  count,
  hired,
  headcount,
  post,
}: {
  vacancyId: string;
  count: number;
  hired: number;
  headcount: number;
  post?: { title: string; department: string };
}) {
  const [open, setOpen] = useState(false);
  const list = useLoad(() => (open ? api.applicants(vacancyId) : Promise.resolve(null)), [open, vacancyId]);
  const act = useAction();
  const [note, setNote] = useState<Record<string, string>>({});
  const [when, setWhen] = useState<Record<string, string>>({});
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10); // Malaysia date
  const [f, setF] = useState({ name: '', phone: '', email: '', source: 'facebook' as (typeof SOURCES)[number], appliedOn: today });
  if (!open)
    return (
      <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
        Applicants ({count}, {hired} of {headcount} hired)
      </button>
    );
  if (list.error) return <ErrorNotice error={list.error} />;
  if (!list.data) return <Loading what="applicants" />;
  const d = list.data;
  const step = (id: string, status: Exclude<ApplicantStatus, 'new'>, done: string) =>
    void act
      // datetime-local has no time zone: convert in the browser (Malaysia time) so the server stores the right moment.
      .run(
        () => api.applicantStep(id, status, note[id] ?? '', status === 'interview' && when[id] ? new Date(when[id]).toISOString() : null),
        done,
      )
      .then((r) => r && list.reload());
  return (
    <div className="card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div style={{ fontWeight: 600 }}>Applicants</div>
        <Chip tone="neutral">HR only</Chip>
      </div>
      <Help className="muted small">
        Keep only the name and a way to reach them. Hiring here does not make a staff record: add the staff record in the joining steps,
        then link it here with its staff number.
      </Help>
      {d.rows.length === 0 && <div className="empty">No applicants yet.</div>}
      {d.rows.map((a) => (
        <div
          key={a.id}
          style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--line, #eee)', paddingTop: 6 }}
        >
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontWeight: 600 }}>{a.name}</div>
              <div className="muted small">
                {[a.phone, a.email].filter(Boolean).join(' · ')} · from {a.source.replace('_', ' ')} · applied {a.appliedOn}
                {a.interviewAt
                  ? ` · interview ${new Date(a.interviewAt).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' })}`
                  : ''}
              </div>
            </div>
            <Chip tone={a.status === 'hired' ? 'ok' : a.status === 'rejected' || a.status === 'withdrawn' ? 'neutral' : 'info'}>
              {APPLICANT_LABEL[a.status]}
            </Chip>
          </div>
          {a.joined && (
            <div className="muted small">
              Joined as staff {a.joined.staffNo} from {a.joined.startOn} (linked by {a.joined.by})
            </div>
          )}
          {a.canLink && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <RecordButton
                kind="officeStaff"
                companyId={a.companyId}
                primary
                label={`Add ${a.name}'s staff record`}
                prefill={{
                  name: a.name,
                  phone: a.phone || null,
                  email: a.email || null,
                  jobTitle: post?.title ?? null,
                  department: post?.department ?? null,
                  fromApplicantId: a.id,
                }}
              />
              <span className="muted small">
                Filled from the applicant and the vacancy, and linked when saved. Or link a record HR already added:
              </span>
            </div>
          )}
          {a.canLink && <LinkJoined id={a.id} name={a.name} onDone={() => list.reload()} />}
          {a.next.length > 0 && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label={`Comment on ${a.name}`}>
                <input
                  className="input"
                  placeholder="Comment (needed to refuse, offer or hire)"
                  aria-label={`Comment on ${a.name}`}
                  value={note[a.id] ?? ''}
                  onChange={(e) => setNote((x) => ({ ...x, [a.id]: e.target.value }))}
                />
              </Named>
              {a.next.includes('interview') && (
                <Named label={`Interview time for ${a.name}`}>
                  <input
                    className="input"
                    type="datetime-local"
                    aria-label={`Interview time for ${a.name}`}
                    value={when[a.id] ?? ''}
                    onChange={(e) => setWhen((x) => ({ ...x, [a.id]: e.target.value }))}
                    style={{ width: 'auto' }}
                  />
                </Named>
              )}
              {a.next.map((s) => (
                <button
                  key={s}
                  className={`btn btn-sm${s === 'hired' || s === 'offered' ? ' btn-primary' : ''}`}
                  disabled={
                    act.busy ||
                    (['rejected', 'offered', 'hired', 'withdrawn'].includes(s) && !(note[a.id] ?? '').trim()) ||
                    (s === 'interview' && !when[a.id])
                  }
                  onClick={() => step(a.id, s as Exclude<ApplicantStatus, 'new'>, 'Saved.')}
                >
                  {
                    {
                      shortlisted: 'Shortlist',
                      interview: a.status === 'interview' ? 'Move interview' : 'Set interview',
                      offered: 'Offer',
                      hired: 'Hired',
                      rejected: 'Not taken',
                      withdrawn: 'Withdrew',
                      new: '',
                    }[s]
                  }
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {d.canAdd && (
        <div className="grid-2" style={{ marginTop: 6 }}>
          <Named label="Applicant name">
            <input
              className="input"
              placeholder="Name"
              aria-label="Applicant name"
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Named>
          <Named label="Applicant phone">
            <input
              className="input"
              placeholder="Phone"
              aria-label="Applicant phone"
              inputMode="tel"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </Named>
          <Named label="Applicant email">
            <input
              className="input"
              placeholder="Email"
              aria-label="Applicant email"
              inputMode="email"
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
            />
          </Named>
          <Named label="Where they saw the post">
            <select
              className="select"
              aria-label="Where they saw the post"
              value={f.source}
              onChange={(e) => setF({ ...f, source: e.target.value as typeof f.source })}
            >
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Named>
          <Named label="Applied on">
            <input
              className="input"
              type="date"
              aria-label="Applied on"
              value={f.appliedOn}
              onChange={(e) => setF({ ...f, appliedOn: e.target.value })}
            />
          </Named>
          <button
            className="btn btn-sm btn-primary"
            disabled={act.busy || f.name.trim().length < 2 || (!f.phone.trim() && !f.email.trim())}
            onClick={async () => {
              const r = await act.run(() => api.addApplicant(vacancyId, f), 'Added.');
              if (r) {
                setF({ name: '', phone: '', email: '', source: f.source, appliedOn: today });
                list.reload();
              }
            }}
          >
            Add applicant
          </button>
        </div>
      )}
      <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(false)}>
        Hide
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Part N14: Prima's working of the final pay, for HR to check and save with a reason on any change. */
function FinalPayBlock({ guide }: { guide: Awaited<ReturnType<typeof api.leavingGuide>> }) {
  const act = useAction();
  const f = guide.finalPay;
  const [v, setV] = useState<Record<string, string>>({});
  const rm = (n: number) => `RM${n.toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontWeight: 600 }}>Final pay (Prima's working, HR checks)</div>
      <div>
        Last month {f.lastMonth.from} to {f.lastMonth.to}: {rm(f.lastMonth.basic + f.lastMonth.allowances)}. {f.lastMonth.note}
      </div>
      <div>
        Unused annual leave: {f.unusedLeave.days} day(s) ({f.unusedLeave.entitledToDate} due for {f.unusedLeave.monthsCounted} month(s),{' '}
        {f.unusedLeave.taken} taken) = {rm(f.unusedLeave.amount)}
      </div>
      <div>
        Notice: {f.notice.givenDays} of {f.notice.requiredDays} days given
        {f.notice.shortDays > 0
          ? `; ${f.notice.shortDays} days short = ${rm(f.notice.amount)} owed by the ${f.notice.owedBy === 'staff' ? 'staff member' : 'company'}`
          : ''}
        .
      </div>
      {guide.finalPaySaved && (
        <div className="muted">
          Saved by {guide.finalPaySaved.by}: {guide.finalPaySaved.reason}
          {guide.finalPaySaved.changed.length ? ` (changed ${guide.finalPaySaved.changed.join(', ')})` : ''}
        </div>
      )}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
        {(['lastMonth', 'unusedLeave', 'noticeInLieu', 'terminationBenefit'] as const).map((k) => (
          <Named key={k} label={k}>
            <input
              className="input"
              style={{ width: 130 }}
              aria-label={k}
              placeholder={k}
              value={v[k] ?? ''}
              onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))}
            />
          </Named>
        ))}
        <Named label="Reason">
          <input
            className="input"
            aria-label="Reason"
            placeholder="Reason (needed)"
            value={v.reason ?? ''}
            onChange={(e) => setV((x) => ({ ...x, reason: e.target.value }))}
          />
        </Named>
        <button
          className="btn btn-sm"
          disabled={act.busy}
          onClick={() => void act.run(() => api.setFinalPay(guide.personId, v), 'Final pay saved.')}
        >
          Save final pay
        </button>
      </div>
    </div>
  );
}
