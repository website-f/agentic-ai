import { api } from '../api';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useLoad } from '../ui';

/**
 * Shift start brief, "Taklimat syif" (plan "Adding the 11 Slack and Salesforce ideas", idea 5, Fauzan 12 Dec 2026).
 * Read only, from what already exists: signed post orders, the approved CMS runbook, the last post log lines, open
 * cases, CMS messages not yet taken and today's tasks. Most shifts there is nothing to press. Only after a recent change
 * the device offers "Dibaca", which writes an ordinary signed post log line (onRead opens the post log form).
 */
export function ShiftBrief({ siteId, onRead }: { siteId?: string; onRead?: (text: string) => void }) {
  const { data, error } = useLoad(() => (siteId ? api.siteShiftBrief(siteId) : api.deviceShiftBrief()), [siteId]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="shift brief" />;
  return (
    <details className="panel" open={!siteId && data.changed.length > 0}>
      <summary className="panel-head">
        <h2>Shift brief</h2>
        {data.changed.length > 0 && <Chip tone="warn">Changed</Chip>}
      </summary>
      <div className="panel-body small" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {data.changed.length > 0 && data.readLine && onRead && (
          <div className="row" style={{ gap: 8 }}>
            <span>Post orders or the runbook changed. Read them, then sign.</span>
            <button className="btn btn-primary btn-sm" onClick={() => onRead(data.readLine!)}>
              Read
            </button>
          </div>
        )}
        <section>
          <h3>Post orders</h3>
          {data.instructions ? (
            <>
              <p>{data.instructions.general}</p>
              {data.instructions.posts.map((p) => (
                <p key={p.postName}>
                  <strong>{p.postName}</strong>: {p.duties}
                </p>
              ))}
              <p>
                <strong>Emergency</strong>: {data.instructions.emergency}
              </p>
              <p>
                <strong>Reporting</strong>: {data.instructions.reporting}
              </p>
            </>
          ) : (
            <p className="muted">No signed post orders yet.</p>
          )}
          {data.instructionsWaiting && <p className="muted">A new version waits for the client's signature.</p>}
        </section>
        {data.runbook && (
          <section>
            <h3>What CMS does on an alarm</h3>
            {data.runbook.entries.map((e) => (
              <p key={e.event}>
                <strong>{e.event}</strong>: {e.steps.join(' → ')}
              </p>
            ))}
          </section>
        )}
        <section>
          <h3>Post log, last 24 hours</h3>
          {data.postLog.length ? (
            data.postLog.map((l) => (
              <p key={l.at + l.staffNo}>
                <span className="muted">{dateTimeLabel(l.at)}</span> {l.kind}: {l.text} <span className="muted">({l.staffNo})</span>
              </p>
            ))
          ) : (
            <p className="muted">No post log lines in the last 24 hours.</p>
          )}
        </section>
        <section>
          <h3>Open cases</h3>
          {data.cases.length ? (
            data.cases.map((c) => (
              <p key={c.ref}>
                {c.ref} · {c.type} · {c.status}
                {'title' in c && c.title ? ` · ${c.title}` : ''}
              </p>
            ))
          ) : (
            <p className="muted">No open cases at this site.</p>
          )}
        </section>
        {data.dispatches.length > 0 && (
          <section>
            <h3>CMS messages not yet taken</h3>
            {data.dispatches.map((d) => (
              <p key={d.ref}>
                <Chip tone={d.level === 'urgent' ? 'crit' : 'warn'}>{d.ref}</Chip> {d.title}
              </p>
            ))}
          </section>
        )}
        {data.tasks.length > 0 && (
          <section>
            <h3>Tasks today</h3>
            {data.tasks.map((t) => (
              <p key={t.ref}>
                {t.byTime ? `${t.byTime} · ` : ''}
                {t.title}
              </p>
            ))}
          </section>
        )}
      </div>
    </details>
  );
}
