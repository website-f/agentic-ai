import { useState } from 'react';
import type { NoteKind } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { ErrorNotice, dateTimeLabel, useAction, useLoad } from '../ui';

// Ask a colleague on a record (Slack and Salesforce plan, idea 8; Fauzan 12 Dec 2026, D6). Up to 3 colleagues who can
// already open this record; they see it in the bell and daily summary, never as an urgent alert. A note is never an
// approval, a reason or proof, and its words never change: a correction is a new note.
export function RecordNotes({ kind, id }: { kind: NoteKind; id: string }) {
  const { me } = useApp();
  const { data, error } = useLoad(() => api.recordNotes(kind, id), [kind, id]);
  const [writing, setWriting] = useState<{ fixes?: string } | null>(null);
  if (error) return null;
  if (!data) return null;
  const max = data.rule.value.maxMentions;
  return (
    <section className="panel" data-anchor="record-notes">
      <div className="panel-head">
        <div>
          <h3>Ask a colleague</h3>
          <div className="muted small">A note is never an approval, a reason or proof. Notes are kept as written.</div>
        </div>
        {data.installed && !writing && (
          <button className="btn btn-sm" onClick={() => setWriting({})}>
            Ask a colleague
          </button>
        )}
      </div>
      {!data.installed && <div className="muted small">Notes to colleagues are not switched on yet.</div>}
      {data.notes.length > 0 && (
        <div className="list">
          {data.notes.map((n) => (
            <div key={n.id} className="list-item" style={{ display: 'block' }}>
              <div className="small muted">
                <b>{n.byName}</b> · {dateTimeLabel(n.at)}
                {n.mentions.length > 0 && (
                  <>
                    {' '}
                    · <span>Asked:</span> {n.mentions.map((m) => m.name).join(', ')}
                  </>
                )}
                {n.fixes && (
                  <>
                    {' '}
                    · <span>Corrects an earlier note</span>
                  </>
                )}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{n.text}</div>
              {n.byId === me.user.id && data.installed && !writing && (
                <button className="btn btn-sm" onClick={() => setWriting({ fixes: n.id })}>
                  Add a correction
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {writing && <NoteForm kind={kind} id={id} max={max} fixes={writing.fixes} onDone={() => setWriting(null)} />}
    </section>
  );
}

function NoteForm({ kind, id, max, fixes, onDone }: { kind: NoteKind; id: string; max: number; fixes?: string; onDone: () => void }) {
  const { data: people, error } = useLoad(() => api.noteColleagues(kind, id), [kind, id]);
  const { run, busy, error: saveError } = useAction();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const ql = q.trim().toLowerCase();
  const shown = (people ?? []).filter(
    (p) => picked.includes(p.id) || (ql.length >= 2 && `${p.name} ${p.title}`.toLowerCase().includes(ql)),
  );
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => api.addRecordNote(kind, id, { text, mentions: picked, fixes }), 'Note saved');
        if (r !== undefined) onDone();
      }}
    >
      <label>
        <span>Your question or note</span>
        <textarea className="input" rows={3} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label>
        <span>Colleagues to ask (who can already open this record)</span>
        <input className="input" placeholder="Type a name" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ErrorNotice error={error} />
      <div className="list">
        {shown.slice(0, 12).map((p) => (
          <label key={p.id} className="list-item">
            <span>
              <input
                type="checkbox"
                checked={picked.includes(p.id)}
                disabled={!picked.includes(p.id) && picked.length >= max}
                onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))}
              />{' '}
              {p.name}
            </span>
            <span className="muted small">{p.title}</span>
          </label>
        ))}
      </div>
      <div className="muted small">
        <span>At most</span> {max} <span>colleagues. They see it in the bell, never as an urgent alert.</span>
      </div>
      <ErrorNotice error={saveError} />
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy || !text.trim()}>
          Save note
        </button>
        <button className="btn" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
