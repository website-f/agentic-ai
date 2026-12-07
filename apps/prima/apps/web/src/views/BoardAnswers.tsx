import { useState } from 'react';
import type { ProofInput } from '@prima/core';
import { api, type BoardAnswersWaiting, type VcRecordBody } from '../api';
import { Named } from '../named';
import { ErrorNotice, Loading, dateLabel, useAction, useLoad } from '../ui';
import { ProofPicker } from './Proof';

type Item = BoardAnswersWaiting['items'][number];
type Who = 'vice_chairman' | 'chairman';
const WHO: Record<Who, string> = { vice_chairman: 'the Vice Chairman', chairman: 'the Chairman' };
const HOW: { id: VcRecordBody['how']; label: string }[] = [
  { id: 'app', label: 'Message (WhatsApp, Teams, SMS, email)' },
  { id: 'call', label: 'Phone call' },
  { id: 'meeting', label: 'Meeting' },
  { id: 'letter', label: 'Letter' },
];
const key = (x: Item) => `${x.kind}|${x.id}|${x.sub ?? ''}`;

/**
 * Audit fix batch 2 (Fauzan, 1 Dec 2026: "Vc will not use team or prima. Just consent given to hr or cos"; "Same with
 * chairman"): every step waiting for the Vice Chairman or the Chairman, in one list. The Chief of Staff, the Deputy or
 * the HR Administrator asks him, then ticks the steps his one answer covers and records how and when he gave it, with
 * the proof. Each step still runs through its own flow, so whoever took the step before cannot record it.
 */
export function BoardAnswersPanel() {
  const [tick, setTick] = useState(0);
  const { data, error } = useLoad(() => api.boardAnswersWaiting(), [tick]);
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const [picked, setPicked] = useState<string[]>([]);
  const [who, setWho] = useState<Who>('vice_chairman');
  const [how, setHow] = useState<VcRecordBody['how']>('app');
  const [givenOn, setGivenOn] = useState(today);
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [result, setResult] = useState<string | null>(null);
  const act = useAction();
  if (error) return null;
  if (!data) return <Loading what="board answers" />;
  const items = data.items;
  const chosen = items.filter((x) => picked.includes(key(x)));
  const canFor = (x: Item) => x.mine && x.who.includes(who);
  const needsFile = how === 'app' || how === 'letter';
  const ready = chosen.length > 0 && note.trim().length >= 3 && (proof.length > 0 || (!needsFile && note.trim().length >= 15));
  const refusable = chosen.every((x) => x.canRefuse);
  const send = (consent: boolean) =>
    act
      .run(
        () =>
          api.recordBoardAnswer({
            consent,
            who,
            how,
            givenOn,
            note,
            proof,
            items: chosen.map((x) => ({ kind: x.kind, id: x.id, sub: x.sub })),
          }),
        consent ? `Recorded: ${WHO[who]} consented.` : `Recorded: ${WHO[who]} said no.`,
      )
      .then((r) => {
        if (r === undefined) return;
        setResult(
          r.failed.length
            ? `Recorded ${r.done.length}. Not recorded: ${r.failed.map((f) => `${f.title} (${f.error})`).join('; ')}`
            : `Recorded ${r.done.length}.`,
        );
        setPicked([]);
        setNote('');
        setProof([]);
        setTick((t) => t + 1);
      });
  return (
    <section className="panel" aria-label="Board answers to record" data-anchor="hr-board-answers">
      <div className="panel-head">
        <h2>Board answers to record ({items.length})</h2>
      </div>
      <p className="muted small" style={{ padding: '0 12px' }}>
        The Chairman and the Vice Chairman do not use Prima. Ask them, then tick the steps one answer covers and record how and when it was
        given. {data.note}
      </p>
      {!items.length ? (
        <div className="empty">Nothing is waiting for the Chairman or the Vice Chairman.</div>
      ) : (
        <>
          <div className="row" style={{ gap: 6, padding: '0 12px', flexWrap: 'wrap' }}>
            <label className="small">
              Answer of{' '}
              <select
                className="input"
                aria-label="Who answered"
                value={who}
                onChange={(e) => {
                  setWho(e.target.value as Who);
                  setPicked([]);
                }}
              >
                <option value="vice_chairman">the Vice Chairman</option>
                <option value="chairman">the Chairman</option>
              </select>
            </label>
          </div>
          <div className="list">
            {items.map((x) => (
              <label
                key={key(x)}
                className="list-item"
                style={{ display: 'flex', gap: 8, alignItems: 'flex-start', opacity: canFor(x) ? 1 : 0.6 }}
              >
                <input
                  type="checkbox"
                  aria-label={`Answer covers ${x.title}`}
                  disabled={!canFor(x)}
                  checked={picked.includes(key(x))}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, key(x)] : p.filter((k) => k !== key(x))))}
                />
                <span>
                  <strong>{x.title}</strong>
                  <span className="muted small">
                    {' '}
                    · waits for {x.who.map((w) => WHO[w as Who]).join(' or ')} since {dateLabel(String(x.since).slice(0, 10))}
                    {x.canRefuse ? '' : ' · consent only'}
                  </span>
                  {x.detail ? <div className="muted small">{x.detail}</div> : null}
                  {!x.mine ? (
                    <div className="small" style={{ color: 'var(--warn)' }}>
                      You took a step on this, so someone else records it.
                    </div>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
          {chosen.length ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                borderLeft: '3px solid var(--warn)',
                margin: '8px 12px',
                paddingLeft: 10,
              }}
            >
              <div className="small" style={{ fontWeight: 600 }}>
                Record {WHO[who]}'s answer for {chosen.length} step{chosen.length > 1 ? 's' : ''}
              </div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <label className="small">
                  How{' '}
                  <select
                    className="input"
                    aria-label="How the answer was given"
                    value={how}
                    onChange={(e) => setHow(e.target.value as VcRecordBody['how'])}
                  >
                    {HOW.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="small">
                  On{' '}
                  <input
                    className="input"
                    type="date"
                    aria-label="Day of the answer"
                    value={givenOn}
                    max={today}
                    onChange={(e) => setGivenOn(e.target.value)}
                  />
                </label>
              </div>
              <Named label="What was said">
                <input
                  className="input"
                  aria-label="What was said"
                  placeholder={needsFile ? 'What was said (a short line)' : 'When you called or met and what was said'}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Named>
              <ProofPicker site={null} refText="Board answer" items={proof} onChange={setProof} documentsOnly required={needsFile} />
              <ErrorNotice error={act.error} />
              <div className="row">
                <button className="btn btn-primary btn-sm" disabled={act.busy || !ready} onClick={() => send(true)}>
                  Consented
                </button>
                {refusable ? (
                  <button className="btn btn-sm" disabled={act.busy || !ready} onClick={() => send(false)}>
                    Said no
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      )}
      {result ? (
        <div className="small" style={{ padding: '4px 12px' }}>
          {result}
        </div>
      ) : null}
    </section>
  );
}
