import { useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, useAction, useLoad } from '../ui';

/**
 * Train my team (Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know how to train
 * staff under him to do the things needed"). Each person's skill list is their post's lines from the staff posts map.
 * The manager coaches each line in three signed steps; a new manager follows a 90-day track signed by their own manager;
 * the person leaving a post writes a handover the new holder confirms. The server checks every rule again; this screen
 * only helps. Nothing here rates, moves or disciplines anyone.
 */
type Board = Awaited<ReturnType<typeof api.orgTraining>>;
type Member = Board['myTeam'][number];
type Track = NonNullable<Board['myTrack']>;
type Tab = 'team' | 'track' | 'under' | 'group' | 'handover' | 'mine';

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');

export function TeamTraining() {
  const b = useLoad(() => api.orgTraining(), []);
  if (b.loading && !b.data) return <Loading what="your team's training" />;
  if (b.error || !b.data)
    return (
      <section className="panel">
        <h3>Train my team</h3>
        <ErrorNotice error={b.error} />
      </section>
    );
  return <Screen b={b.data} />;
}

function Screen({ b }: { b: Board }) {
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'team', label: `My team (${b.myTeam.length})`, show: b.myTeam.length > 0 },
    { key: 'track', label: 'My new manager track', show: !!b.myTrack },
    { key: 'under', label: `Teams under me (${b.teamsUnderMe.length})`, show: b.teamsUnderMe.length > 0 },
    { key: 'group', label: 'Whole group', show: b.group.length > 0 },
    { key: 'handover', label: `Handovers (${b.handovers.length})`, show: true },
    { key: 'mine', label: 'My own skills', show: true },
  ];
  const shown = tabs.filter((t) => t.show);
  const [tab, setTab] = useState<Tab>(shown[0].key);
  const team = b.myTeam;
  const total = team.reduce((a, m) => a + m.total, 0);
  const ready = team.reduce((a, m) => a + m.ready, 0);
  return (
    <section className="panel" style={{ display: 'grid', gap: 12 }}>
      <div className="panel-head">
        <h3>Train my team</h3>
        <span className="muted">
          Each line of a person's post is coached in three steps: {b.rule.steps.map((s) => s.label).join(', then ')}. Their manager signs
          each step with a comment; nobody signs their own.
        </span>
      </div>
      {!b.installed && (
        <div className="notice" data-tone="warn">
          You can see the skill lists. Signing is not switched on yet. Ask IT.
        </div>
      )}
      {team.length > 0 && (
        <div className="kpis">
          <Kpi label="People under me" value={team.length} />
          <Kpi
            label="Skill lines done alone"
            value={pct(ready, total)}
            note={`${ready} of ${total}`}
            tone={total && ready / total >= b.rule.teamReadyShare ? 'ok' : 'warn'}
          />
          <Kpi label="Not started" value={team.filter((m) => m.notStarted).length} tone={team.some((m) => m.notStarted) ? 'warn' : 'ok'} />
          <Kpi
            label={`No sign in ${b.rule.stuckDays} days`}
            value={team.filter((m) => m.stuck).length}
            tone={team.some((m) => m.stuck) ? 'crit' : 'ok'}
          />
        </div>
      )}
      <div className="tabs" role="tablist">
        {shown.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`btn btn-sm${tab === t.key ? ' btn-primary' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'team' && <Team members={team} />}
      {tab === 'track' && b.myTrack && <TrackView track={b.myTrack} userId={b.me.id} canSign={false} />}
      {tab === 'under' &&
        b.teamsUnderMe.map((m) => (
          <details key={m.id} className="panel" open={b.teamsUnderMe.length === 1}>
            <summary>
              <strong>{m.name}</strong> ({m.title}), team of {m.track.teamSize}: {pct(m.track.teamReady, m.track.teamTotal)} done alone;
              track {m.track.started ? `${m.track.signed} of ${m.track.items.length} signed` : 'not started'}
              {m.track.overdue > 0 && (
                <>
                  {' '}
                  <Chip tone="crit">{m.track.overdue} overdue</Chip>
                </>
              )}
              {m.track.teamStuck > 0 && (
                <>
                  {' '}
                  <Chip tone="warn">{m.track.teamStuck} stuck</Chip>
                </>
              )}
              {m.handoverIn && (
                <>
                  {' '}
                  <Chip tone={m.handoverIn.status === 'received' ? 'ok' : m.handoverIn.status === 'gaps' ? 'warn' : 'info'}>
                    Handover {m.handoverIn.status}
                  </Chip>
                </>
              )}
            </summary>
            <TrackView track={m.track} userId={m.id} canSign={m.canSignTrack} />
            <h4>Their team</h4>
            <Team members={m.team} />
          </details>
        ))}
      {tab === 'group' && <Group rows={b.group} />}
      {tab === 'handover' && <Handovers b={b} />}
      {tab === 'mine' && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="muted">
            Your post: <strong>{b.me.postLabel}</strong>. {b.me.coach ? `Your coach: ${b.me.coach.name} (${b.me.coach.title}).` : ''} Done
            alone: {b.me.ready} of {b.me.total}.
          </div>
          <Skills m={{ ...b.me, canSign: false }} />
        </div>
      )}
    </section>
  );
}

function Team({ members }: { members: Member[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!members.length) return <div className="empty">Nobody is under you on the org chart.</div>;
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {members.map((m) => (
        <div key={m.id} className="panel" style={{ padding: 8 }}>
          <button
            className="btn btn-sm"
            style={{ width: '100%', textAlign: 'left' }}
            aria-expanded={open === m.id}
            onClick={() => setOpen(open === m.id ? null : m.id)}
          >
            <strong>{m.name}</strong> · {m.postLabel} · {m.ready} of {m.total} done alone ({pct(m.ready, m.total)})
            {m.notStarted && (
              <>
                {' '}
                <Chip tone="warn">Not started</Chip>
              </>
            )}
            {m.stuck && (
              <>
                {' '}
                <Chip tone="crit">No sign since {dateLabel(m.last)}</Chip>
              </>
            )}
          </button>
          {open === m.id && <Skills m={m} />}
        </div>
      ))}
    </div>
  );
}

function Skills({ m }: { m: Pick<Member, 'id' | 'skills' | 'canSign'> }) {
  const [signing, setSigning] = useState<string | null>(null);
  if (!m.skills.length) return <div className="empty">This post has no lines yet. HR adds them on Staff posts.</div>;
  return (
    <div className="table-wrap" tabIndex={0}>
      <table className="table">
        <thead>
          <tr>
            <th>What the post must do</th>
            <th>Shown how</th>
            <th>Did it with the manager</th>
            <th>Does it alone</th>
          </tr>
        </thead>
        <tbody>
          {m.skills.map((s) => (
            <tr key={s.key}>
              <td>
                {s.text}
                {s.from === 'hr' && (
                  <>
                    {' '}
                    <Chip tone="neutral">HR line</Chip>
                  </>
                )}
                {m.canSign && s.next && (
                  <div>
                    {signing === s.key ? (
                      <SignStep
                        userId={m.id}
                        skill={s.key}
                        step={s.next}
                        label={s.steps.find((x) => x.step === s.next)!.label}
                        onDone={() => setSigning(null)}
                      />
                    ) : (
                      <button className="btn btn-sm" onClick={() => setSigning(s.key)}>
                        Sign "{s.steps.find((x) => x.step === s.next)!.label}"
                      </button>
                    )}
                  </div>
                )}
              </td>
              {s.steps.map((d) => (
                <td key={d.step}>
                  {d.signed ? (
                    <span title={`${d.signed.note}${d.signed.proof ? ` Proof: ${d.signed.proof}` : ''}`}>
                      <Chip tone="ok">{dateLabel(d.signed.at)}</Chip> {d.signed.by}
                    </span>
                  ) : (
                    <span className="muted">–</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SignStep({
  userId,
  skill,
  step,
  label,
  onDone,
}: {
  userId: string;
  skill: string;
  step: string;
  label: string;
  onDone: () => void;
}) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [proof, setProof] = useState('');
  const alone = step === 'alone';
  return (
    <div style={{ display: 'grid', gap: 4, marginTop: 4 }}>
      <ErrorNotice error={act.error} />
      <input
        className="input"
        aria-label="What you coached"
        placeholder={`${label}: what you coached (about the work only)`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {alone && (
        <input
          className="input"
          aria-label="What you saw"
          placeholder="What you saw them do alone, or the record it is in"
          value={proof}
          onChange={(e) => setProof(e.target.value)}
        />
      )}
      <div>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || note.trim().length < 3 || (alone && proof.trim().length < 3)}
          onClick={() =>
            act
              .run(() => api.orgTrainingAct('step', { userId, skill, step, note, proof: alone ? proof : undefined }), 'Signed.')
              .then((x) => x && onDone())
          }
        >
          Sign
        </button>{' '}
        <button className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function TrackView({ track, userId, canSign }: { track: Track; userId: string; canSign: boolean }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const [on, setOn] = useState('');
  const [item, setItem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <ErrorNotice error={act.error} />
      {track.started ? (
        <div className="muted">
          Started {dateLabel(track.started.on)} by {track.started.by} ({track.started.reason}); ends {dateLabel(track.started.endsOn)}.
          Signed {track.signed} of {track.items.length}.
        </div>
      ) : canSign ? (
        <div style={{ display: 'grid', gap: 4 }}>
          <span>Start the 90-day new manager track for this person.</span>
          <input className="input" type="date" aria-label="Start date" value={on} onChange={(e) => setOn(e.target.value)} />
          <input
            className="input"
            aria-label="Reason"
            placeholder='Reason, for example "promoted to IT Lead on 1 Dec"'
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || reason.trim().length < 3}
              onClick={() =>
                void act.run(() => api.orgTrainingAct('track-start', { userId, startedOn: on || undefined, reason }), 'Track started.')
              }
            >
              Start the track
            </button>
          </div>
        </div>
      ) : (
        <div className="muted">Not started yet. Your own manager, the HR Director or the CEO starts it.</div>
      )}
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th>By day</th>
              <th>Leading habit</th>
              <th>Signed</th>
            </tr>
          </thead>
          <tbody>
            {track.items.map((i) => (
              <tr key={i.key}>
                <td>
                  {i.day}
                  {i.due && <div className="muted">{dateLabel(i.due)}</div>}
                </td>
                <td>
                  {i.text}
                  {i.hint && <div className="muted">{i.hint}</div>}
                  {canSign && track.started && !i.signed && (
                    <div>
                      {item === i.key ? (
                        <div style={{ display: 'grid', gap: 4 }}>
                          <input
                            className="input"
                            aria-label="What you saw"
                            placeholder="What you saw"
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                          />
                          <div>
                            <button
                              className="btn btn-sm btn-primary"
                              disabled={act.busy || note.trim().length < 3}
                              onClick={() =>
                                act
                                  .run(() => api.orgTrainingAct('track-sign', { userId, item: i.key, note }), 'Signed.')
                                  .then((x) => x && (setItem(null), setNote('')))
                              }
                            >
                              Sign
                            </button>{' '}
                            <button className="btn btn-sm" onClick={() => setItem(null)}>
                              Close
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button className="btn btn-sm" onClick={() => setItem(i.key)}>
                          Sign
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td>
                  {i.signed ? (
                    <span title={i.signed.note}>
                      <Chip tone="ok">{dateLabel(i.signed.at)}</Chip> {i.signed.by}
                    </span>
                  ) : i.overdue ? (
                    <Chip tone="crit">Overdue</Chip>
                  ) : (
                    <span className="muted">–</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Group({ rows }: { rows: Board['group'] }) {
  return (
    <div className="table-wrap" tabIndex={0}>
      <table className="table">
        <thead>
          <tr>
            <th>Manager</th>
            <th>Team</th>
            <th>Done alone</th>
            <th>Not started / stuck</th>
            <th>New manager track</th>
            <th>Handover</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <strong>{r.name}</strong>
                <div className="muted">{r.postLabel}</div>
              </td>
              <td>{r.track.teamSize}</td>
              <td>
                {pct(r.track.teamReady, r.track.teamTotal)}{' '}
                <span className="muted">
                  ({r.track.teamReady} of {r.track.teamTotal})
                </span>
              </td>
              <td>
                {r.track.teamNotStarted} / {r.track.teamStuck}
              </td>
              <td>
                {r.track.started ? `${r.track.signed} of ${r.track.items.length}` : <span className="muted">Not started</span>}
                {r.track.overdue > 0 && (
                  <>
                    {' '}
                    <Chip tone="crit">{r.track.overdue} overdue</Chip>
                  </>
                )}
              </td>
              <td>
                {r.handoverIn ? (
                  <Chip tone={r.handoverIn.status === 'received' ? 'ok' : r.handoverIn.status === 'gaps' ? 'warn' : 'info'}>
                    {r.handoverIn.status}
                  </Chip>
                ) : (
                  <span className="muted">–</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Handovers({ b }: { b: Board }) {
  const act = useAction();
  const [fromId, setFromId] = useState(b.me.id);
  const [toId, setToId] = useState('');
  const [openWork, setOpenWork] = useState('');
  const [contacts, setContacts] = useState('');
  const [howTo, setHowTo] = useState('');
  const [answer, setAnswer] = useState<Record<string, string>>({});
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <ErrorNotice error={act.error} />
      {b.handovers.length === 0 && <div className="empty">No handovers yet.</div>}
      {b.handovers.map((h) => (
        <div key={h.id} className="panel" style={{ padding: 8, display: 'grid', gap: 4 }}>
          <div>
            <strong>
              {h.from} to {h.to}
            </strong>{' '}
            · {h.post} · written {dateLabel(h.writtenAt)}
            {h.writtenBy !== h.from ? ` by ${h.writtenBy}` : ''}{' '}
            <Chip tone={h.status === 'received' ? 'ok' : h.status === 'gaps' ? 'warn' : 'info'}>
              {h.status === 'gaps' ? 'Something missing' : h.status === 'received' ? 'Received' : 'Waiting for the new holder'}
            </Chip>
          </div>
          {h.openWork.length > 0 && <List title="Open work" lines={h.openWork} />}
          {h.contacts.length > 0 && <List title="Contacts" lines={h.contacts} />}
          {h.howTo.length > 0 && <List title="How things are done" lines={h.howTo} />}
          {h.receivedNote && <div className="muted">Answer: {h.receivedNote}</div>}
          {h.canReceive && (
            <div style={{ display: 'grid', gap: 4 }}>
              <input
                className="input"
                aria-label="Your answer"
                placeholder="Anything missing? (needed if something is)"
                value={answer[h.id] ?? ''}
                onChange={(e) => setAnswer({ ...answer, [h.id]: e.target.value })}
              />
              <div>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () => api.orgTrainingAct('handover-answer', { id: h.id, status: 'received', note: answer[h.id] }),
                      'Handover received.',
                    )
                  }
                >
                  I got it all
                </button>{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy || (answer[h.id] ?? '').trim().length < 3}
                  onClick={() =>
                    void act.run(
                      () => api.orgTrainingAct('handover-answer', { id: h.id, status: 'gaps', note: answer[h.id] }),
                      'Sent back what is missing.',
                    )
                  }
                >
                  Something is missing
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
      {b.handoverTo.length > 0 && (
        <div className="panel" style={{ padding: 8, display: 'grid', gap: 6 }}>
          <h4>Write a handover</h4>
          <span className="muted">For the person taking over a post. One line each. Never write passwords here.</span>
          {b.handoverFrom.length > 1 && (
            <label className="field">
              <span>Handover of</span>
              <select className="input" value={fromId} onChange={(e) => setFromId(e.target.value)}>
                {b.handoverFrom.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.self ? 'My own work' : `${p.name} (${p.title}), who was under me`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>To the new holder</span>
            <select className="input" value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Choose</option>
              {b.handoverTo.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.post})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Open work</span>
            <textarea className="input" rows={3} value={openWork} onChange={(e) => setOpenWork(e.target.value)} />
          </label>
          <label className="field">
            <span>Contacts (who to call for what)</span>
            <textarea className="input" rows={2} value={contacts} onChange={(e) => setContacts(e.target.value)} />
          </label>
          <label className="field">
            <span>How things are done</span>
            <textarea className="input" rows={3} value={howTo} onChange={(e) => setHowTo(e.target.value)} />
          </label>
          <div>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || !toId || (!openWork.trim() && !howTo.trim())}
              onClick={() =>
                act
                  .run(() => api.orgTrainingAct('handover', { fromId, toId, openWork, contacts, howTo }), 'Handover sent.')
                  .then((x) => x && (setOpenWork(''), setContacts(''), setHowTo(''), setToId('')))
              }
            >
              Send the handover
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function List({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <strong>{title}</strong>
      <ul style={{ margin: '2px 0 0 18px' }}>
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </div>
  );
}
