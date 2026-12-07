import { useState } from 'react';
import { Named } from '../named';
import { api, type CompanyStatuses } from '../api';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';

/**
 * Flow gap 8 (Fauzan, 28 Nov 2026 "All 9 gaps"): where each company stands. The CEO sets Live, Not yet live, Paused or
 * Closing with a reason; a paused, closing or closed company takes no new tender, quotation, proposal or contract. A
 * closing company has a checklist (contracts, staff and firearms from Prima's records; the KDN licence, bank accounts
 * and SSM filing confirmed with a reference by the CEO or the Chief of Staff), and the CEO closes it once all are done.
 */
const TONE: Record<string, Tone> = { live: 'ok', not_live: 'neutral', paused: 'warn', closing: 'warn', closed: 'crit' };

export function CompanyStatusPanel() {
  const { data, error } = useLoad(() => api.companyStatuses(), []);
  const [showAll, setShowAll] = useState(false);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="company status" />;
  const notLive = data.rows.filter((r) => r.status !== 'live');
  const rows = showAll ? data.rows : notLive;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Company status</h2>
        <span className="muted small">
          {data.counts.live} live · {data.counts.not_live} not yet live · {data.counts.paused} paused · {data.counts.closing} closing ·{' '}
          {data.counts.closed} closed
        </span>
      </div>
      <p className="muted small">A paused, closing or closed company takes no new tender, quotation, proposal or contract.</p>
      <button className="btn btn-ghost btn-sm" onClick={() => setShowAll(!showAll)}>
        {showAll ? 'Show only companies not live' : 'Show every company'}
      </button>
      <div className="list">
        {rows.length === 0 && <div className="empty">Every company is live.</div>}
        {rows.map((r) => (
          <Row key={r.id} row={r} />
        ))}
      </div>
    </section>
  );
}

function Row({ row }: { row: CompanyStatuses['rows'][number] }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(row.status === 'live' ? 'paused' : 'live');
  const [reason, setReason] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const last = row.log[row.log.length - 1];
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>
            {row.code} · {row.name}
          </div>
          {last && (
            <div className="muted small">
              {last.by}, {dateTimeLabel(last.at)}: {last.reason}
            </div>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Chip tone={TONE[row.status]}>{row.label}</Chip>
          {(row.canSet || row.canTick || row.canClose) && (
            <button className="btn btn-sm" onClick={() => setOpen(!open)}>
              Change
            </button>
          )}
        </div>
      </div>
      {row.checklist && (
        <ul className="small" style={{ margin: 0 }}>
          {row.checklist.map((i) => (
            <li key={i.key}>
              {i.done ? '✓' : '○'} {i.label}: <span className="muted">{i.detail}</span>
              {open && row.canTick && !i.auto && !i.done && (
                <span className="row" style={{ gap: 6, display: 'inline-flex', marginLeft: 6 }}>
                  <input
                    className="input"
                    style={{ maxWidth: 180 }}
                    aria-label={`Reference for ${i.label}`}
                    placeholder="Reference"
                    value={refs[i.key] ?? ''}
                    onChange={(e) => setRefs({ ...refs, [i.key]: e.target.value })}
                  />
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(() => api.companyStatusAct(row.id, 'tick', { tick: i.key, ref: refs[i.key] ?? '' }), 'Step confirmed.')
                    }
                  >
                    Confirm
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {row.canSet && (
            <Named label="New status">
              <select className="input" aria-label="New status" value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="live">Live</option>
                <option value="not_live">Not yet live</option>
                <option value="paused">Paused</option>
                <option value="closing">Closing</option>
              </select>
            </Named>
          )}
          {(row.canSet || row.canClose) && (
            <Named label="Reason">
              <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Named>
          )}
          {row.canSet && (
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || reason.trim().length < 10}
              onClick={() => act.run(() => api.companyStatusAct(row.id, 'set', { status: to, reason }), 'Status changed.')}
            >
              Set status
            </button>
          )}
          {row.canClose && (
            <button
              className="btn btn-sm"
              disabled={act.busy || reason.trim().length < 3}
              onClick={() => act.run(() => api.companyStatusAct(row.id, 'close', { reason }), 'Company closed.')}
            >
              Close the company
            </button>
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}
