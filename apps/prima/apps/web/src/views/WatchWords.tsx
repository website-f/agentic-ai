import { useState } from 'react';
import { api } from '../api';
import { Help } from '../help';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useAction, useLoad } from '../ui';

/**
 * Watch words (plan "Adding the 11 Slack and Salesforce ideas", idea 6, Fauzan 12 Dec 2026). On the CMS desk: new text
 * from the last hours that holds a word on the Arms Control Manager's list. Seen is one tap, no reason. A word that keeps
 * bringing false hits can be muted; the Arms Control Manager sees who muted it and keeps the list.
 */
export function WatchWordsPanel() {
  const { data, error, reload } = useLoad(() => api.watchWords(), []);
  const act = useAction();
  const [edit, setEdit] = useState<string | null>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="watch words" />;
  return (
    <section className="panel" data-anchor="watch-words">
      <div className="panel-head">
        <div>
          <h2>Watch words</h2>
          <Help className="muted small">
            New reports, post log lines and client messages that hold a word on the list. CMS looks and calls; the company decides.
          </Help>
        </div>
        <Chip tone={data.hits.length ? 'warn' : 'ok'}>{String(data.hits.length + data.more)}</Chip>
      </div>
      <ErrorNotice error={act.error} />
      <div className="list">
        {data.hits.length === 0 && <div className="empty">No new text with a watch word.</div>}
        {data.hits.map((h) => (
          <div key={h.key} className="list-item">
            <div>
              <div>
                <Chip tone="warn">Watch word</Chip> <strong>{h.words.join(', ')}</strong> · {h.kind} · {h.companyName}
                {h.siteName ? ` · ${h.siteName}` : ''} · {h.ref}
              </div>
              <div className="muted small">
                {dateTimeLabel(h.at)} · {h.excerpt}
              </div>
            </div>
            {data.canSeen && (
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => void act.run(() => api.watchWordSeen(h.key), 'Marked seen').then(reload)}
              >
                Seen
              </button>
            )}
          </div>
        ))}
      </div>
      <details>
        <summary className="small">
          The list <span className="num">{data.words.length}</span>
        </summary>
        <div className="small" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {data.words.map((w) => {
            const m = data.muted.find((x) => x.word === w);
            return (
              <span key={w} className="row" style={{ gap: 4 }}>
                <Chip tone={m ? 'unknown' : 'info'} title={m ? `Muted by ${m.by}` : undefined}>
                  {w}
                </Chip>
                {data.canMute && (
                  <button
                    className="btn btn-sm btn-ghost"
                    disabled={act.busy}
                    onClick={() => void act.run(() => api.muteWatchWord(w, !m), m ? 'Unmuted' : 'Muted').then(reload)}
                  >
                    {m ? 'Unmute' : 'Mute'}
                  </button>
                )}
              </span>
            );
          })}
        </div>
        {data.canEdit &&
          (edit === null ? (
            <button className="btn btn-sm" onClick={() => setEdit(data.words.join(', '))}>
              Change the list
            </button>
          ) : (
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <input className="input" aria-label="Watch words" value={edit} onChange={(e) => setEdit(e.target.value)} />
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy}
                onClick={() =>
                  void act
                    .run(() => api.setWatchWords(edit.split(',').map((x) => x.trim())), 'List saved')
                    .then((r) => {
                      if (r) {
                        setEdit(null);
                        reload();
                      }
                    })
                }
              >
                Save
              </button>
            </div>
          ))}
      </details>
    </section>
  );
}
