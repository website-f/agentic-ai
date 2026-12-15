import { useState } from 'react';
import { boardPayChangedWords, boardPayFor, type BoardEpfMode, type BoardPaySettings, type BoardPostKey } from '@prima/core';
import { api } from '../api';
import { Help } from '../help';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useAction, useLoad } from '../ui';

/**
 * Group board pay settings (Fauzan, 29 Nov 2026: "make sure FD have button to on or off about board pay. Can change
 * the amount or formula"). The Finance Director or the CEO switches it on or off, picks the posts, sets how much of
 * the EPF employee share the company pays, and whether SOCSO is taken, from a wage month with a reason.
 */
export function BoardPayPanel() {
  const { data, error, reload } = useLoad(() => api.boardPayBoard(), []);
  const act = useAction();
  // Only what the Finance Director touches is sent (review, 30 Nov 2026): changing the EPF share alone for December
  // must keep the SOCSO setting already scheduled for December.
  const [edits, setEdits] = useState<
    Partial<{ on: boolean; posts: BoardPostKey[]; epfMode: BoardEpfMode; epfValue: string; socso: boolean }>
  >({});
  const [from, setFrom] = useState('');
  const [reason, setReason] = useState('');
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="board pay" />;
  const month = from || data.startFrom;
  // The form starts from the settings in force for the month picked, including changes already scheduled for it.
  const base: BoardPaySettings = boardPayFor(data.versions, month);
  const f = { ...base, epfValue: String(base.epfValue), ...edits };
  const set = (patch: typeof edits) => setEdits({ ...edits, ...patch });
  const changes: Partial<BoardPaySettings> = {};
  if (edits.on !== undefined && edits.on !== base.on) changes.on = edits.on;
  if (edits.posts !== undefined && [...edits.posts].sort().join() !== [...base.posts].sort().join()) changes.posts = edits.posts;
  if (edits.epfMode !== undefined && edits.epfMode !== base.epfMode) changes.epfMode = edits.epfMode;
  if (edits.epfValue !== undefined && Number(edits.epfValue) !== base.epfValue) changes.epfValue = Number(edits.epfValue);
  if (edits.socso !== undefined && edits.socso !== base.socso) changes.socso = edits.socso;
  return (
    <section className="panel" data-board-pay>
      <div className="panel-head">
        <h3>Board pay</h3>
        <Chip tone={data.inForce.on ? 'ok' : 'neutral'}>{data.inForce.on ? 'On' : 'Off'}</Chip>
      </div>
      <Help className="muted small" style={{ padding: '0 12px' }}>
        For the group board and top leaders. The company pays the EPF employee share instead of deducting it, and SOCSO is not taken unless
        it is switched on here. Only the Finance Director or the CEO changes this. A change starts from a wage month; a draft month made
        before the change must be recalculated.
      </Help>
      <p className="small" style={{ padding: '0 12px' }} data-board-pay-summary>
        In force for {data.month}: {data.summary}.
        {data.startFrom > data.month
          ? ` Staff pay for ${data.month} is already sent for approval or paid, so a change starts from ${data.startFrom}.`
          : ''}
      </p>
      {data.canSet && (
        <div className="stack" style={{ gap: 8, padding: '0 12px 12px' }}>
          <label className="field">
            <span className="label">Starts from wage month</span>
            <input
              className="input"
              type="month"
              aria-label="Starts from wage month"
              value={month}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <p className="muted small" data-board-pay-base>
            The boxes show what is set for {month}, including changes already scheduled. Only what you change is saved; the rest stays as it
            is.
          </p>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" aria-label="Board pay on" checked={f.on} onChange={(e) => set({ on: e.target.checked })} />
            <span>Board pay on</span>
          </label>
          {f.on && (
            <>
              <fieldset className="stack" style={{ gap: 4 }}>
                <legend className="label">Posts it covers</legend>
                {data.posts.map((p) => (
                  <label key={p.key} className="row small" style={{ gap: 8 }}>
                    <input
                      type="checkbox"
                      aria-label={p.label}
                      checked={f.posts.includes(p.key)}
                      onChange={(e) => set({ posts: e.target.checked ? [...f.posts, p.key] : f.posts.filter((x) => x !== p.key) })}
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
              </fieldset>
              <label className="field">
                <span className="label">EPF employee share the company pays</span>
                <select
                  className="select"
                  aria-label="EPF employee share the company pays"
                  value={f.epfMode}
                  onChange={(e) => set({ epfMode: e.target.value as BoardEpfMode })}
                >
                  <option value="full">All of it</option>
                  <option value="percent">A percentage of it</option>
                  <option value="fixed">Up to a fixed amount a month</option>
                </select>
              </label>
              {f.epfMode !== 'full' && (
                <label className="field">
                  <span className="label">{f.epfMode === 'percent' ? 'Percentage (0 to 100)' : 'Amount a month (RM)'}</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    aria-label={f.epfMode === 'percent' ? 'Percentage' : 'Amount a month'}
                    value={f.epfValue}
                    onChange={(e) => set({ epfValue: e.target.value })}
                  />
                </label>
              )}
              <label className="row small" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  aria-label="Take SOCSO, EIS and LINDUNG"
                  checked={f.socso}
                  onChange={(e) => set({ socso: e.target.checked })}
                />
                <span>Take SOCSO, EIS and LINDUNG for the board</span>
              </label>
            </>
          )}
          <label className="field">
            <span className="label">Reason</span>
            <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          <div>
            <button
              className="btn btn-primary"
              disabled={act.busy || reason.trim().length < 5 || !Object.keys(changes).length}
              onClick={() =>
                void act
                  .run(async () => {
                    await api.setBoardPay({ effectiveFrom: month, reason, settings: changes });
                    return true;
                  }, 'Board pay saved.')
                  .then((ok) => {
                    if (ok) {
                      setEdits({});
                      setReason('');
                      reload();
                    }
                  })
              }
            >
              Save
            </button>
          </div>
        </div>
      )}
      {data.versions.length > 0 && (
        <div className="list">
          {data.versions.map((v) => (
            <div key={v.id} className="list-item" style={{ display: 'block' }}>
              <div className="small">
                From {v.effectiveFrom}
                {v.changed ? ` (changed ${boardPayChangedWords(v.changed)})` : ''}:{' '}
                {v.on
                  ? `on, ${v.posts.length} posts, EPF ${v.epfMode === 'full' ? 'all' : v.epfMode === 'percent' ? `${v.epfValue}%` : `up to RM${v.epfValue}`}, SOCSO ${v.socso ? 'taken' : 'not taken'}`
                  : 'off'}
              </div>
              <div className="muted small">
                {v.by} · {dateTimeLabel(v.at)} · {v.reason}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
