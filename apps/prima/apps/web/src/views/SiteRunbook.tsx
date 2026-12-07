import { useState } from 'react';
import { api, type SiteRunbookView } from '../api';
import { Chip, ErrorNotice, Loading, dateLabel, hhmm, useAction, useLoad } from '../ui';

/**
 * The site runbook CMS follows (Fauzan, 2 Dec 2026: "Built"; rule CMS-RUNBOOK). The OM covering the site writes, for
 * each kind of alarm, what CMS does in order, the most CMS may send to the site device and whether CMS may call the
 * police or fire brigade itself. The company manager approves it with a comment (never their own writing). Only the
 * approved version counts for CMS.
 */
type Entry = SiteRunbookView['events'][number] & {
  on: boolean;
  steps: string;
  maxLevel: 'none' | 'instruction' | 'alert' | 'urgent';
  calls: boolean;
};
type Saved = NonNullable<NonNullable<SiteRunbookView['runbook']>['approved']>['entries'][number];

const LEVEL: Record<Entry['maxLevel'], string> = {
  none: 'Nothing: phone the company',
  instruction: 'Up to an instruction',
  alert: 'Up to an alert',
  urgent: 'Up to an urgent alert',
};

function EntryList({ entries, events }: { entries: Saved[]; events: SiteRunbookView['events'] }) {
  const label = new Map(events.map((e) => [e.id, e.label]));
  return (
    <div className="list">
      {entries.map((e) => (
        <div key={e.event} className="list-item" style={{ display: 'block' }}>
          <div style={{ fontWeight: 600 }}>
            {label.get(e.event) ?? e.event} <Chip tone="info">{LEVEL[e.maxLevel]}</Chip>{' '}
            {e.cmsCallsAuthorities && <Chip tone="warn">CMS may call the police or Bomba</Chip>}
          </div>
          <ol className="small" style={{ margin: '4px 0 0 18px' }}>
            {e.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

export function SiteRunbookSection({ siteId }: { siteId: string }) {
  const { data, error } = useLoad(() => api.siteRunbook(siteId), [siteId]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="site runbook" />;
  return <RunbookBody data={data} />;
}

function RunbookBody({ data }: { data: SiteRunbookView }) {
  const rb = data.runbook;
  const { run, busy, error } = useAction();
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState('');
  const start = rb?.draft?.entries ?? rb?.approved?.entries ?? [];
  const [rows, setRows] = useState<Entry[]>(() =>
    data.events.map((e) => {
      const had = start.find((x) => x.event === e.id);
      return {
        ...e,
        on: !!had,
        steps: had ? had.steps.join('\n') : '',
        maxLevel: had?.maxLevel ?? 'instruction',
        calls: had?.cmsCallsAuthorities ?? false,
      };
    }),
  );
  if (!data.installed)
    return <p className="muted small">Site runbooks are not switched on yet. CMS may ask the site to check and the company decides.</p>;
  const set = (id: string, patch: Partial<Entry>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const entries = () =>
    rows
      .filter((r) => r.on)
      .map((r) => ({
        event: r.id,
        steps: r.steps
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean),
        maxLevel: r.maxLevel,
        cmsCallsAuthorities: r.calls,
      }));
  const act = (op: 'save' | 'send' | 'approve' | 'return') =>
    run(
      () =>
        api.siteRunbookAct(
          data.siteId,
          op === 'save' || op === 'send' ? { op, entries: entries() } : { op, comment, writtenAt: rb?.draft?.writtenAt },
        ),
      {
        save: 'Runbook saved',
        send: 'Runbook sent to the company manager',
        approve: 'Runbook approved: CMS follows it now',
        return: 'Runbook sent back',
      }[op],
    ).then((r) => {
      if (r !== undefined) {
        setEditing(false);
        setComment('');
      }
    });
  const d = rb?.draft;
  return (
    <div data-site-runbook>
      <p className="muted small">
        What CMS does for each kind of alarm at {data.siteName}. The OM writes it, the company manager approves it, and only the approved
        version counts. A CMS message to the site device above it is refused; the company decides.
      </p>
      {error && <ErrorNotice error={error} />}
      <h4>In force</h4>
      {rb?.approved ? (
        <>
          <p className="small">
            Version {rb.approved.version}, approved by {rb.approved.approvedBy.name} on {dateLabel(rb.approved.approvedAt.slice(0, 10))}{' '}
            {hhmm(rb.approved.approvedAt)}: “{rb.approved.comment}”
          </p>
          <EntryList entries={rb.approved.entries} events={data.events} />
        </>
      ) : (
        <p className="muted small">No approved runbook yet. CMS may ask the site to check; the company decides the response.</p>
      )}
      {d && (
        <>
          <h4>
            Next version{' '}
            <Chip tone={d.status === 'waiting' ? 'warn' : d.status === 'returned' ? 'crit' : 'info'}>
              {d.status === 'waiting' ? 'Waiting for the company manager' : d.status === 'returned' ? 'Sent back' : 'Draft'}
            </Chip>
          </h4>
          <p className="small muted">
            Written by {d.writtenBy.name} on {dateLabel(d.writtenAt.slice(0, 10))}
            {d.returnNote ? `. Sent back: “${d.returnNote}”` : ''}
          </p>
          <EntryList entries={d.entries} events={data.events} />
        </>
      )}
      {data.canApprove && (
        <div className="form-row" style={{ marginTop: 8 }}>
          <label>
            Comment
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Why you approve or send it back"
              aria-label="Runbook comment"
            />
          </label>
          <button className="btn btn-primary" disabled={busy || comment.trim().length < 5} onClick={() => act('approve')}>
            Approve runbook
          </button>
          <button className="btn" disabled={busy || comment.trim().length < 5} onClick={() => act('return')}>
            Send back
          </button>
        </div>
      )}
      {data.canWrite && !editing && (
        <button className="btn" style={{ marginTop: 8 }} onClick={() => setEditing(true)}>
          {d ? 'Change the next version' : rb?.approved ? 'Write a new version' : 'Write the runbook'}
        </button>
      )}
      {data.canWrite && editing && (
        <div style={{ marginTop: 8 }}>
          {rows.map((r) => (
            <fieldset key={r.id} style={{ marginBottom: 8 }}>
              <legend>
                <label>
                  <input type="checkbox" checked={r.on} onChange={(e) => set(r.id, { on: e.target.checked })} /> {r.label}
                </label>
              </legend>
              {r.on && (
                <>
                  <label className="small">
                    Steps, one per line (at most {data.rule.value.maxSteps})
                    <textarea
                      rows={3}
                      value={r.steps}
                      onChange={(e) => set(r.id, { steps: e.target.value })}
                      aria-label={`${r.label}: steps`}
                    />
                  </label>
                  <label className="small">
                    CMS may send to the site device
                    <select
                      value={r.maxLevel}
                      onChange={(e) => set(r.id, { maxLevel: e.target.value as Entry['maxLevel'] })}
                      aria-label={`${r.label}: most CMS may send`}
                    >
                      {(Object.keys(LEVEL) as Entry['maxLevel'][]).map((k) => (
                        <option key={k} value={k}>
                          {LEVEL[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="small">
                    <input type="checkbox" checked={r.calls} onChange={(e) => set(r.id, { calls: e.target.checked })} /> CMS may call the
                    police (or Bomba for fire) itself
                  </label>
                </>
              )}
            </fieldset>
          ))}
          <div className="form-row">
            <button className="btn" disabled={busy || !rows.some((r) => r.on)} onClick={() => act('save')}>
              Save draft
            </button>
            <button className="btn btn-primary" disabled={busy || !rows.some((r) => r.on)} onClick={() => act('send')}>
              Send to the company manager
            </button>
            <button className="btn" disabled={busy} onClick={() => setEditing(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
