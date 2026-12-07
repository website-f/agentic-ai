import { useState } from 'react';
import { api, type PrimaHomeSiteBoard } from '../api';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../ui';

/**
 * Sites > site > Prima Home (docs/prima-home/02; Fauzan, 5 Dec 2026 "Go"): tie the site to one Prima Home estate, turn
 * the Prima Home screens on the site device on or off, end the tie when the site changes hands, and watch the link and
 * its held messages. The OM covering the site asks; the company manager decides (never their own request); IT takes the
 * key scope out when a tie ends. The server decides who may do each step.
 */
export function PrimaHomeSiteSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.primaHomeSite(siteId), [siteId]);
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="Prima Home" />;
  const d = board.data;
  if (!d.installed) return <span className="muted small">{d.message}</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-primahome-site>
      <TiePanel siteId={siteId} d={d} />
      {d.active && <ScreensSwitch siteId={siteId} d={d} />}
      {d.link && <LinkPanel siteId={siteId} link={d.link} />}
    </div>
  );
}

type Tie = PrimaHomeSiteBoard['ties'][number];
const STATUS: Record<Tie['status'], { t: string; tone: 'ok' | 'warn' | 'neutral' | 'info' }> = {
  requested: { t: 'Waiting for the company manager', tone: 'info' },
  active: { t: 'Tied', tone: 'ok' },
  refused: { t: 'Refused', tone: 'neutral' },
  ended: { t: 'Ended', tone: 'neutral' },
};

function TiePanel({ siteId, d }: { siteId: string; d: PrimaHomeSiteBoard }) {
  const act = useAction();
  const [ask, setAsk] = useState(false);
  const [estateId, setEstateId] = useState('');
  const [from, setFrom] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [ending, setEnding] = useState<string | null>(null);
  const run = (op: string, input: Record<string, unknown>, done: string) => act.run(() => api.primaHomeSiteAct(siteId, op, input), done);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Prima Home estate</h3>
        {d.active ? <Chip tone="ok">Tied to {d.active.estateId}</Chip> : <Chip tone="neutral">Not tied</Chip>}
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="muted small">
          Prima Home is the residents' app for the estate. While the site is tied, invites, walk-in answers and parcel codes come from Prima
          Home, and gate records go back to it. Guard names and staff numbers never leave Prima Secure.
        </span>
        <ErrorNotice error={act.error} />
        {d.keyScopeReminders.map((r) => (
          <div key={r.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Chip tone="warn">
              IT: take the key scope for estate {r.estateId} out (tie ended {r.until})
            </Chip>
            {d.can.keyRemoved && (
              <button className="btn btn-sm" disabled={act.busy} onClick={() => run('keyRemoved', { id: r.id }, 'Marked as taken out')}>
                Key scope taken out
              </button>
            )}
          </div>
        ))}
        {d.ties.length === 0 && <div className="empty">This site has never been tied to a Prima Home estate.</div>}
        {d.ties.map((t) => (
          <div key={t.id} className="list-item" style={{ alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>
                Estate <b>{t.estateId}</b> from {t.from}
                {t.until ? ` to ${t.until}` : ''} <Chip tone={STATUS[t.status].tone}>{STATUS[t.status].t}</Chip>
              </div>
              <span className="muted small">
                Asked by {t.requestedBy}: {t.reason}
                {t.decidedBy ? ` · ${t.status === 'refused' ? 'Refused' : 'Approved'} by ${t.decidedBy}: ${t.decisionNote}` : ''}
                {t.endedBy ? ` · Ended by ${t.endedBy}: ${t.endReason}` : ''}
              </span>
              {t.status === 'requested' && d.can.decide && (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Your comment"
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={act.busy || note.trim().length < 5}
                    onClick={async () => (await run('decide', { id: t.id, approve: true, note }, 'Approved')) && setNote('')}
                  >
                    Approve
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || note.trim().length < 5}
                    onClick={async () => (await run('decide', { id: t.id, approve: false, note }, 'Refused')) && setNote('')}
                  >
                    Reject
                  </button>
                </div>
              )}
              {t.status === 'active' &&
                d.can.end &&
                (ending === t.id ? (
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <label className="field">
                      <span className="label">Last day</span>
                      <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
                    </label>
                    <input
                      className="input"
                      value={reason}
                      maxLength={500}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Why it ends (site changing hands, contract ended)"
                    />
                    <button
                      data-step="final"
                      className="btn btn-sm"
                      disabled={act.busy || !until || reason.trim().length < 5}
                      onClick={async () =>
                        (await run('end', { id: t.id, until, reason }, 'Tie ends on that day')) && (setEnding(null), setReason(''))
                      }
                    >
                      End the tie
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEnding(null)}>
                      Close
                    </button>
                  </div>
                ) : (
                  <button data-no-confirm="" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setEnding(t.id)}>
                    End the tie
                  </button>
                ))}
            </div>
          </div>
        ))}
        {d.can.ask &&
          (ask ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="field">
                <span className="label">Prima Home estate id (copy it from the estate page in Prima Home)</span>
                <input className="input" value={estateId} maxLength={120} onChange={(e) => setEstateId(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">From</span>
                <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">Why</span>
                <input
                  className="input"
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Client signed for Prima Home with the guard service"
                />
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button
                  className="btn btn-primary"
                  disabled={act.busy || estateId.trim().length < 3 || !from || reason.trim().length < 5}
                  onClick={async () =>
                    (await run('ask', { estateId, from, reason }, 'Sent to the company manager')) &&
                    (setAsk(false), setReason(''), setEstateId(''))
                  }
                >
                  Ask the company manager
                </button>
                <button className="btn btn-ghost" onClick={() => setAsk(false)}>
                  Close
                </button>
              </div>
            </div>
          ) : (
            <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAsk(true)}>
              Tie this site to a Prima Home estate
            </button>
          ))}
      </div>
    </section>
  );
}

function ScreensSwitch({ siteId, d }: { siteId: string; d: PrimaHomeSiteBoard }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const last = d.active?.screensLog.at(-1);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Prima Home screens on this site device</h3>
        <Chip tone={d.screensOn ? 'ok' : 'neutral'}>{d.screensOn ? 'On' : 'Off'}</Chip>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="muted small">
          {d.screensOn
            ? 'Guards see the Prima Home gate and parcel screens on the site device.'
            : 'Off: messages from Prima Home are kept, but the site device shows no Prima Home screens.'}
          {last ? ` Last changed by ${last.by} on ${last.at.slice(0, 10)}: ${last.reason}` : ''}
        </span>
        <ErrorNotice error={act.error} />
        {d.can.switchScreens &&
          (open ? (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <input className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || reason.trim().length < 5}
                onClick={async () =>
                  (await act.run(
                    () => api.primaHomeSiteAct(siteId, 'screens', { on: !d.screensOn, reason }),
                    d.screensOn ? 'Prima Home screens off' : 'Prima Home screens on',
                  )) && (setOpen(false), setReason(''))
                }
              >
                {d.screensOn ? 'Turn off' : 'Turn on'}
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          ) : (
            <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
              {d.screensOn ? 'Turn off for this site' : 'Turn on for this site'}
            </button>
          ))}
      </div>
    </section>
  );
}

function LinkPanel({ siteId, link }: { siteId: string; link: NonNullable<PrimaHomeSiteBoard['link']> }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  return (
    <section className="panel" data-primahome-link>
      <div className="panel-head">
        <h3>Prima Home link</h3>
        {link.link ? (
          <Chip tone={link.link.inLate || link.link.outLate ? 'warn' : 'ok'}>{link.link.words}</Chip>
        ) : (
          <Chip tone="neutral">No word yet</Chip>
        )}
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {link.message && <span className="muted small">{link.message}</span>}
        {link.waitingOnPrimaHome > 0 && (
          <span className="muted small">
            {link.waitingOnPrimaHome} messages from Prima Home are kept for parts not built yet; they are applied once they are.
          </span>
        )}
        {link.compare && (
          <span className="muted small">
            Daily comparison for {link.compare.date}:{' '}
            {link.compare.problem
              ? `not done (${link.compare.problem})`
              : link.compare.onlyHere.length + link.compare.onlyThere.length === 0
                ? 'both sides match'
                : `${link.compare.onlyHere.length} only here, ${link.compare.onlyThere.length} only in Prima Home`}
          </span>
        )}
        <ErrorNotice error={act.error} />
        {link.held.length === 0 ? (
          <div className="empty">No held messages.</div>
        ) : (
          <>
            <input
              className="input"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason for retry or close"
            />
            {link.held.map((h) => (
              <div key={`${h.way}-${h.id}`} className="list-item">
                <div>
                  <div>
                    {h.way === 'in' ? 'From' : 'To'} Prima Home: {h.kind} (revision {h.revision})
                  </div>
                  <div className="muted small">
                    {h.at.slice(0, 16).replace('T', ' ')} · {h.reason}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    disabled={act.busy || reason.trim().length < 5}
                    onClick={() => act.run(() => api.primaHomeSiteAct(siteId, 'retry', { way: h.way, id: h.id, reason }), 'Tried again')}
                  >
                    Try again
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={act.busy || reason.trim().length < 5}
                    onClick={() => act.run(() => api.primaHomeSiteAct(siteId, 'close', { way: h.way, id: h.id, reason }), 'Closed')}
                  >
                    Close
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
