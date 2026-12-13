import { useState } from 'react';
import { Help } from '../help';
import { Named } from '../named';
import { api } from '../api';
import { Chip, ErrorNotice, Loading, dateLabel, useAction, useLoad } from '../ui';

/**
 * Staff postings (Fauzan, 9 Dec 2026: "Yes. But let the hr admin do also. Some office staff have shifts and majority is
 * office hours"). HR posts an office staff member to a site, office, branch or department for dates, with office hours
 * or a shift. The receiving head accepts, then the HR Director or the HR Administrator approves, each with a comment.
 * The server checks every rule again.
 */
type Board = Awaited<ReturnType<typeof api.staffPostings>>;
type Row = Board['postings'][number];
const STATUS: Record<Row['status'], { tone: 'ok' | 'warn' | 'crit' | 'neutral'; label: string }> = {
  waiting_head: { tone: 'warn', label: 'Waiting for the receiving head' },
  waiting_hr: { tone: 'warn', label: 'Waiting for HR' },
  approved: { tone: 'ok', label: 'Approved' },
  refused: { tone: 'crit', label: 'Refused' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
  ended: { tone: 'neutral', label: 'Ended' },
};
const KIND: Record<string, string> = { site: 'Site', office: 'Company office', branch: 'Branch', department: 'Central department' };

export function StaffPostings() {
  const b = useLoad(() => api.staffPostings(), []);
  if (b.loading && !b.data) return <Loading what="staff postings" />;
  if (b.error || !b.data)
    return (
      <section className="panel">
        <h3>Staff postings</h3>
        <ErrorNotice error={b.error} />
      </section>
    );
  const d = b.data;
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h3>Staff postings</h3>
        </div>
        <div className="panel-body">
          <Help className="muted small">
            Where office staff are posted: a site, a company office, a branch or a central department, for dates, on office hours or a
            shift. HR prepares; the receiving head accepts; then the HR Director or the HR Administrator approves. Nobody approves their
            own.
          </Help>
          {!d.installed && <p className="small">Staff postings are not switched on yet. Ask IT (module staff-postings-v1).</p>}
        </div>
      </section>
      {d.mine && <Mine m={d.mine} />}
      {d.canPrepare && <Propose d={d} onDone={b.reload} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Postings</h3>
        </div>
        <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
          {!d.postings.length && (
            <p className="muted small">
              {d.canPrepare
                ? 'No postings yet. Use the form above to post someone.'
                : 'No postings yet. HR prepares postings; ask HR to post someone to a site, office, branch or department.'}
            </p>
          )}
          {d.postings.map((p) => (
            <Posting key={p.id} p={p} onDone={b.reload} />
          ))}
        </div>
      </section>
    </>
  );
}

function Propose({ d, onDone }: { d: Board; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ userId: '', place: '', from: '', until: '', hours: 'office', shiftStart: '', shiftEnd: '', reason: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const [placeKind, placeId] = f.place.split('|');
  const chosen = d.places.find((p) => p.kind === placeKind && p.id === placeId);
  const save = () =>
    act
      .run(() => api.staffPostingsAct('propose', { ...f, placeKind, placeId, until: f.until || null }), 'Posting sent for approval')
      .then((r) => {
        if (r) {
          setF({ userId: '', place: '', from: '', until: '', hours: 'office', shiftStart: '', shiftEnd: '', reason: '' });
          onDone();
        }
      });
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Post a staff member</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <ErrorNotice error={act.error} />
        <Named label="Staff member">
          <select className="input" aria-label="Staff member" value={f.userId} onChange={set('userId')}>
            <option value="">Choose the staff member…</option>
            {d.people.map((p) => (
              <option key={p.id} value={p.id}>{`${p.name} (${p.title})`}</option>
            ))}
          </select>
        </Named>
        <Named label="Place">
          <select className="input" aria-label="Place" value={f.place} onChange={set('place')}>
            <option value="">Choose the site, office, branch or department…</option>
            {(['site', 'office', 'branch', 'department'] as const).map((k) => (
              <optgroup key={k} label={KIND[k]}>
                {d.places
                  .filter((p) => p.kind === k)
                  .map((p) => (
                    <option key={`${p.kind}|${p.id}`} value={`${p.kind}|${p.id}`}>
                      {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Named>
        {chosen && !chosen.hasHead && <p className="small">No head is named for this place, so HR approves it alone.</p>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="First day">
            <input className="input" type="date" aria-label="First day" value={f.from} onChange={set('from')} />
          </Named>
          <Named label="Last day (empty: until further notice)">
            <input className="input" type="date" aria-label="Last day" value={f.until} onChange={set('until')} />
          </Named>
        </div>
        <Named label="Hours">
          <select className="input" aria-label="Hours" value={f.hours} onChange={set('hours')}>
            <option value="office">Office hours</option>
            <option value="shift">A shift</option>
          </select>
        </Named>
        {f.hours === 'shift' && (
          <div className="row" style={{ gap: 6 }}>
            <Named label="Shift starts">
              <input className="input" type="time" aria-label="Shift starts" value={f.shiftStart} onChange={set('shiftStart')} />
            </Named>
            <Named label="Shift ends">
              <input className="input" type="time" aria-label="Shift ends" value={f.shiftEnd} onChange={set('shiftEnd')} />
            </Named>
          </div>
        )}
        <Named label="Reason">
          <input className="input" aria-label="Reason" value={f.reason} onChange={set('reason')} />
        </Named>
        <div>
          <button className="btn btn-primary btn-sm" disabled={act.busy} onClick={save}>
            Send for approval
          </button>
        </div>
      </div>
    </section>
  );
}

function Posting({ p, onDone }: { p: Row; onDone: () => void }) {
  const act = useAction();
  const [text, setText] = useState('');
  const [on, setOn] = useState('');
  const s = STATUS[p.status];
  const go = (action: 'decide' | 'cancel' | 'end', extra: Record<string, unknown>) =>
    act.run(() => api.staffPostingsAct(action, { id: p.id, note: text, reason: text, ...extra }), 'Saved').then((r) => r && onDone());
  const any = p.can.accept || p.can.approve || p.can.cancel || p.can.end;
  return (
    <div className="card" style={{ padding: 8, display: 'grid', gap: 4 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong>{p.userName}</strong>
        <span>to {p.place.name}</span>
        <Chip tone={s.tone}>{s.label}</Chip>
        {p.current && <Chip tone="ok">Posted now</Chip>}
      </div>
      <div className="small muted">
        {dateLabel(p.from)} to {p.ended ? dateLabel(p.ended.on) : p.until ? dateLabel(p.until) : 'further notice'} ·{' '}
        {p.hours.kind === 'shift' ? `Shift ${p.hours.start} to ${p.hours.end}` : 'Office hours'} · {p.reason} (by {p.by})
      </div>
      {p.place.kind === 'site' && <div className="small muted">Clock in and out is checked against this site's fence while posted.</div>}
      {p.steps.map((x, i) => (
        <div key={i} className="small">
          {x.role === 'hr' ? 'HR' : 'Receiving head'} {x.by}: {x.approve ? 'agreed' : 'refused'}, “{x.note}”
        </div>
      ))}
      {p.ended && (
        <div className="small">
          Closed by {p.ended.by}: “{p.ended.reason}”
        </div>
      )}
      {any && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'end' }}>
          <ErrorNotice error={act.error} />
          <input
            className="input"
            aria-label="Comment or reason"
            placeholder="Comment or reason"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {(p.can.accept || p.can.approve) && (
            <>
              <button className="btn btn-primary btn-sm" disabled={act.busy} onClick={() => go('decide', { approve: true })}>
                {p.can.accept ? 'Accept' : 'Approve'}
              </button>
              <button className="btn btn-sm" disabled={act.busy} onClick={() => go('decide', { approve: false })}>
                Refuse
              </button>
            </>
          )}
          {p.can.cancel && (
            <button className="btn btn-sm" data-step="final" disabled={act.busy} onClick={() => go('cancel', {})}>
              Cancel the posting
            </button>
          )}
          {p.can.end && (
            <>
              <input className="input" type="date" aria-label="Last day" value={on} onChange={(e) => setOn(e.target.value)} />
              <button className="btn btn-sm" data-step="final" disabled={act.busy} onClick={() => go('end', { on: on || undefined })}>
                End the posting
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The person's own posted site or branch, and nothing else of that company (Fauzan, 9 Dec 2026: "Only that site or branch"). */
function Mine({ m }: { m: NonNullable<Board['mine']> }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Your posted place</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 4 }}>
        <strong>{m.name}</strong>
        <div className="small muted">
          {dateLabel(m.from)} to {m.until ? dateLabel(m.until) : 'further notice'} ·{' '}
          {m.hours.kind === 'shift' ? `Shift ${m.hours.start} to ${m.hours.end}` : 'Office hours'}
        </div>
        {m.site && (
          <>
            <div className="small">
              {m.site.code} · {m.site.client} · {m.site.address}
              {m.site.branch ? ` · ${m.site.branch}` : ''}
            </div>
            <div className="small">
              {m.site.posts} guard post(s) · {m.site.shiftsToday} shift(s) today · clock in within {m.site.geofenceM} m of the site
            </div>
            {m.site.openCases.length ? (
              m.site.openCases.map((c) => (
                <div key={c.ref} className="small">
                  <Chip tone={c.severity === 'P1' || c.severity === 'P2' ? 'crit' : 'warn'}>{c.severity}</Chip> {c.ref} {c.title}
                </div>
              ))
            ) : (
              <div className="small muted">No open cases at this site.</div>
            )}
          </>
        )}
        {m.branch && (
          <>
            <div className="small">
              {m.branch.name} branch, {m.branch.state}
            </div>
            {m.branch.sites.map((x) => (
              <div key={x.code} className="small">
                {x.code} {x.name}, {x.address}
              </div>
            ))}
          </>
        )}
        <div className="small muted">You see only this place, not the rest of the company.</div>
      </div>
    </section>
  );
}
