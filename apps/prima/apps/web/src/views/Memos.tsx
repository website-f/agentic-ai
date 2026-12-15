import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { api, type Memos } from '../api';
import { Chip, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';

/**
 * Memos (Fauzan, 26 Oct 2026; real use 5 Nov 2026). Only the Chief of Staff publishes memos to all staff, and only the
 * COO publishes memos to all guards and officers. Each memo has a reference number and a read-by date; readers
 * acknowledge it, and the publisher sees who has not read it, reminds them, or withdraws or replaces the memo with a reason.
 */

type Memo = Memos['memos'][number];

const AUDIENCE_LABEL: Record<Memo['audience'], string> = {
  STAFF: 'All staff',
  FIELD: 'All guards and officers',
  TEAM: 'My team',
};
type Regions = Memos['states'];

const whereLabel = (m: Pick<Memo, 'states' | 'audience'>) =>
  m.audience === 'TEAM' ? '' : m.states?.length ? `in ${m.states.join(', ')}` : 'everywhere';
const audienceLabel = (m: Pick<Memo, 'audience' | 'publishedBy'>) =>
  m.audience === 'TEAM' ? `Team of ${m.publishedBy}` : AUDIENCE_LABEL[m.audience];

export function MemosView() {
  const { data, error } = useLoad(() => api.memos(), []);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="memos" />;
  const list = filter === 'unread' ? data.memos.filter((m) => m.forMe && !m.myRead && m.status === 'active') : data.memos;
  return (
    <div className="page">
      <div className="page-head">
        <h1>Memos</h1>
        <Help className="muted">
          The Chief of Staff publishes memos to all staff. The COO publishes memos to all guards and officers. A memo can be limited to some
          states, such as Penang. Managers can send a memo to their own team. Open a memo and tap "I have read this" by its read-by date.
        </Help>
      </div>
      {data.unread > 0 && (
        <div className="notice" data-tone="warn" role="status" style={{ marginBottom: 12 }}>
          {`${data.unread} memo${data.unread === 1 ? '' : 's'} not read yet${data.overdue ? `, ${data.overdue} past the read-by date` : ''}.`}
        </div>
      )}
      {data.canPublish.length > 0 && (
        <Publish
          audiences={data.canPublish}
          teamSize={data.teamSize}
          regions={data.states}
          days={data.readWithinDays}
          replaceable={data.replaceable}
        />
      )}
      <section className="panel">
        <div className="panel-head">
          <h3>Memos</h3>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn btn-sm" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              All
            </button>
            <button className="btn btn-sm" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>
              Not read
            </button>
          </div>
        </div>
        <div className="list">
          {list.length === 0 && <div className="empty">No memos.</div>}
          {list.map((m) => (
            <MemoLine key={m.id} m={m} />
          ))}
        </div>
      </section>
    </div>
  );
}

function plusDays(days: number): string {
  return new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

function Publish({
  audiences,
  teamSize,
  regions,
  days,
  replaceable,
}: {
  audiences: Memo['audience'][];
  teamSize: number;
  regions: Regions;
  days: number;
  replaceable: Memos['replaceable'];
}) {
  const [audience, setAudience] = useState<Memo['audience']>(audiences[0]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [states, setStates] = useState<string[]>([]);
  const [readBy, setReadBy] = useState(plusDays(days));
  const [replaces, setReplaces] = useState('');
  const [reach, setReach] = useState<number | null>(null);
  const toggle = (list: string[], on: boolean) => {
    setReach(null);
    setStates(on ? [...new Set([...states, ...list])] : states.filter((s) => !list.includes(s)));
  };
  const act = useAction();
  const reset = () => {
    setTitle('');
    setBody('');
    setStates([]);
    setReplaces('');
    setReach(null);
    setReadBy(plusDays(days));
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>New memo</h3>
      </div>
      <div className="col" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label className="field">
          <span className="label">Send to</span>
          <select
            className="select"
            aria-label="Memo to"
            value={audience}
            onChange={(e) => {
              setAudience(e.target.value as Memo['audience']);
              setReplaces('');
              setStates([]);
              setReach(null);
            }}
          >
            {audiences.map((a) => (
              <option key={a} value={a}>
                {a === 'TEAM' ? `My team (${teamSize} people who report to me)` : AUDIENCE_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        <Named label="Title">
          <input className="input" aria-label="Title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Named>
        <Named label="Memo">
          <textarea className="textarea" aria-label="Memo" maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Named>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <label className="field">
            <span className="label">Read by</span>
            <input className="input" type="date" aria-label="Read by" value={readBy} onChange={(e) => setReadBy(e.target.value)} />
          </label>
          {replaceable.some((r) => r.audience === audience) && (
            <label className="field" style={{ minWidth: 0, flex: 1 }}>
              <span className="label">Replaces an earlier memo (optional)</span>
              <select className="select" aria-label="Replaces" value={replaces} onChange={(e) => setReplaces(e.target.value)}>
                <option value="">No, this is a new memo</option>
                {replaceable
                  .filter((r) => r.audience === audience)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.ref}: {r.title}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        {audience !== 'TEAM' && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small" style={{ fontWeight: 600 }}>
              Who sees it: {states.length ? states.join(', ') : 'everywhere'} (tick states to limit it)
            </legend>
            {regions.map((r) => (
              <div
                key={r.region}
                className="small"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '4px 12px',
                  marginTop: 4,
                }}
              >
                <label style={{ fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={r.states.every((s) => states.includes(s))}
                    onChange={(e) => toggle(r.states, e.target.checked)}
                  />{' '}
                  {r.region}
                </label>
                {r.states.map((st) => (
                  <label key={st}>
                    <input type="checkbox" checked={states.includes(st)} onChange={(e) => toggle([st], e.target.checked)} /> {st}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        )}
        {reach === null ? (
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || title.trim().length < 3 || body.trim().length < 3 || !readBy}
              onClick={() => act.run(() => api.memoReach(audience, states)).then((r) => r && setReach(r.count))}
            >
              Check and publish
            </button>
          </div>
        ) : (
          <div className="notice" data-tone="info">
            <div>
              {`This memo goes to ${reach} ${audience === 'STAFF' ? 'staff' : audience === 'FIELD' ? 'guards and officers' : 'people in your team'}${audience === 'TEAM' ? '' : ` ${whereLabel({ states, audience })}`}, to read by ${dateLabel(readBy)}.`}
              {replaces ? ' The earlier memo will show as replaced.' : ''} It cannot be edited after publishing; you can withdraw or replace
              it with a reason.
            </div>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy}
                onClick={() =>
                  act
                    .run(
                      () =>
                        api.publishMemo(audience, title, body, states, {
                          readBy,
                          replaces: replaces || null,
                        }),
                      'Memo published.',
                    )
                    .then((r) => {
                      if (r) reset();
                    })
                }
              >
                Publish now
              </button>
              <button className="btn btn-sm" onClick={() => setReach(null)}>
                Back
              </button>
            </div>
          </div>
        )}
        <ErrorNotice error={act.error} />
      </div>
    </section>
  );
}

function StatusChip({ m }: { m: Memo }) {
  if (m.status === 'withdrawn') return <Chip tone="neutral">Withdrawn</Chip>;
  if (m.status === 'replaced') return <Chip tone="neutral">Replaced</Chip>;
  if (m.forMe)
    return m.myRead ? (
      <Chip tone="ok">Read</Chip>
    ) : (
      <Chip tone={m.lateForMe ? 'crit' : 'warn'}>{m.lateForMe ? 'Not read, late' : 'Not read'}</Chip>
    );
  if (m.tracker && m.expectedCount != null)
    return <Chip tone={m.notReadCount ? 'warn' : 'ok'}>{`${m.readCount} of ${m.expectedCount} read`}</Chip>;
  return <Chip tone="info">{m.readCount} read</Chip>;
}

function MemoLine({ m }: { m: Memo }) {
  const [open, setOpen] = useState(false);
  const [withdraw, setWithdraw] = useState(false);
  const [why, setWhy] = useState('');
  const act = useAction();
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <button
        className="row"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
          background: 'none',
          border: 0,
          padding: 0,
          textAlign: 'left',
          color: 'inherit',
          cursor: 'pointer',
        }}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontWeight: 600,
              textDecoration: m.status === 'active' ? undefined : 'line-through',
            }}
          >
            {m.title}
          </div>
          <div className="muted small">
            {m.ref ? `${m.ref} · ` : ''}
            {audienceLabel(m)} {whereLabel(m)} · {m.publishedBy} · {dateTimeLabel(m.publishedAt)}
            {m.readBy ? ` · read by ${dateLabel(m.readBy)}` : ''}
          </div>
        </div>
        <StatusChip m={m} />
      </button>
      {open && (
        <>
          {m.status === 'withdrawn' && m.withdrawn && (
            <div className="notice" data-tone="warn">
              Withdrawn by {m.withdrawn.by}, {dateTimeLabel(m.withdrawn.at)}: {m.withdrawn.reason}
            </div>
          )}
          {m.status === 'replaced' && (
            <div className="notice" data-tone="warn">
              Replaced by {m.replacedByRef ?? 'a newer memo'}. Read the newer memo.
            </div>
          )}
          {m.replacesRef && <div className="muted small">This memo replaces {m.replacesRef}.</div>}
          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
          {m.forMe && !m.myRead && m.status === 'active' && (
            <div>
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy}
                onClick={() => act.run(() => api.readMemo(m.id), 'Marked read.')}
              >
                I have read this
              </button>
            </div>
          )}
          {m.tracker && (
            <div className="small">
              <div>
                Read by {m.readCount}
                {m.expectedCount != null ? ` of ${m.expectedCount}` : ''}.
                {(m.reminders ?? []).length > 0 &&
                  ` Reminded ${m.reminders!.length} time${m.reminders!.length === 1 ? '' : 's'}, last ${dateTimeLabel(m.reminders!.at(-1)!.at)}.`}
              </div>
              {m.notRead.length > 0 && (
                <details>
                  <summary>Not read yet ({m.notReadCount})</summary>
                  <div className="muted">
                    {m.notRead.map((u) => u.name).join(', ')}
                    {(m.notReadCount ?? 0) > m.notRead.length ? ` and ${(m.notReadCount ?? 0) - m.notRead.length} more` : ''}
                  </div>
                </details>
              )}
              {m.reads.length > 0 && (
                <details>
                  <summary>Read ({m.reads.length})</summary>
                  <div className="muted">{m.reads.map((r) => r.name).join(', ')}</div>
                </details>
              )}
            </div>
          )}
          {m.canManage && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                disabled={act.busy || !m.notReadCount}
                onClick={() => act.run(() => api.remindMemo(m.id), 'Reminder recorded.')}
              >
                Remind those who have not read
              </button>
              <button data-no-confirm="" className="btn btn-sm" onClick={() => setWithdraw(!withdraw)}>
                Withdraw
              </button>
            </div>
          )}
          {withdraw && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label="Reason for withdrawing">
                <input
                  className="input"
                  aria-label="Reason for withdrawing"
                  placeholder="Why it is withdrawn"
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                />
              </Named>
              <button
                data-step="final"
                className="btn btn-sm btn-danger"
                disabled={act.busy || why.trim().length < 5}
                onClick={() =>
                  act
                    .run(() => api.withdrawMemo(m.id, why), 'Memo withdrawn.')
                    .then((r) => {
                      if (r) setWithdraw(false);
                    })
                }
              >
                Withdraw the memo
              </button>
            </div>
          )}
          <ErrorNotice error={act.error} />
        </>
      )}
    </div>
  );
}
