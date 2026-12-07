import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { trainerAnswer, trainerWalkThrough } from '@prima/core';
import { api, type GuideCardItem } from '../api';
import { useLang } from '../i18n';
import { Chip, ErrorNotice, Loading, useLoad } from '../ui';

/**
 * Guide cards (Arisha review, 2 Nov 2026, section A): what to enter, where the source is, whom to ask, what is entered
 * once and reused, and what happens after Save. Read-only help from the server's role-scoped mapping; the same cards
 * Arisha reads. Bahasa Melayu first, with English.
 */
type Text = { bm: string; en: string };

function Say({ text, block = false }: { text: Text; block?: boolean }) {
  const { lang } = useLang();
  const Tag = block ? 'p' : 'span';
  if (lang === 'en') return <Tag data-no-translate>{text.en}</Tag>;
  if (lang === 'ms') return <Tag data-no-translate>{text.bm}</Tag>;
  return (
    <Tag data-no-translate>
      {text.bm} <span className="muted">({text.en})</span>
    </Tag>
  );
}

/** P80: a fixed label in the chosen language; both ("BM / EN") only in BM + English. */
function useL() {
  const { lang } = useLang();
  return (bm: string, en: string) => (lang === 'en' ? en : lang === 'ms' ? bm : `${bm} / ${en}`);
}

const STATUS: Record<GuideCardItem['status'], [string, string, 'ok' | 'warn' | 'unknown']> = {
  ready: ['Sedia', 'Ready', 'ok'],
  partial: ['Sebahagian', 'Partly built', 'warn'],
  not_built: ['Belum dibina', 'Not built', 'unknown'],
  off: ['Dimatikan di sini', 'Switched off here', 'unknown'],
};

export function GuideCardView({ card, open: startOpen = false }: { card: GuideCardItem; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const L = useL();
  return (
    <article className="card" aria-label={card.title.en} data-no-translate>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Say text={card.title} />
        </button>
        <Chip tone={STATUS[card.status][2]}>{L(STATUS[card.status][0], STATUS[card.status][1])}</Chip>
      </div>
      {open && (
        <div className="small" style={{ display: 'grid', gap: 6, marginTop: 6 }}>
          <Say block text={card.purpose} />
          <div>
            <strong>{L('Siapa', 'Who')}:</strong> <Say text={card.who} />
          </div>
          <div>
            <strong>{L('Skrin', 'Screen')}:</strong> {card.screen.name}. <Say text={card.screen.action} />
          </div>
          <div className="notice" data-tone="info">
            <strong>{L('Kunci sekali, guna semula', 'Entered once, reused')}:</strong> <Say text={card.enteredOnce} />
            {card.feeds.length > 0 && (
              <div>
                {L('Dihantar terus kepada', 'Sent on to')}:{' '}
                {card.feeds.map((f) => `${f.desk}${f.kind === 'todo' ? ` (${L('tugas', 'to do')})` : ''}`).join(', ')}.
              </div>
            )}
          </div>
          {card.fields.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>{L('Medan', 'Field')}</th>
                  <th>Format</th>
                  <th>{L('Contoh', 'Example')}</th>
                </tr>
              </thead>
              <tbody>
                {card.fields.map((f) => (
                  <tr key={f.key}>
                    <td>
                      {f.label}
                      {f.required ? ' *' : ''}
                    </td>
                    <td>
                      <Say text={f.format} />
                      {f.choices ? ` ${f.choices.join(' / ')}` : ''}
                      {f.rule && (
                        <div>
                          <strong>{L('Peraturan', 'Rule')}:</strong> <Say text={f.rule} />
                        </div>
                      )}
                    </td>
                    <td>{f.example}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {card.sources.map((s, i) => (
            <div key={i}>
              <strong>{L('Sumber', 'Source')}:</strong> <Say text={s.what} /> <strong>{L('Tanya', 'Ask')}:</strong> {s.askDeskName}.
            </div>
          ))}
          <ol style={{ margin: 0 }}>
            <li>
              <Say text={card.steps.save} />
            </li>
            <li>
              <Say text={card.steps.review} />
            </li>
            <li>
              <Say text={card.steps.returned} />
            </li>
            <li>
              <Say text={card.steps.done} />
            </li>
            <li>
              <Say text={card.steps.recover} />
            </li>
          </ol>
          {card.notVerified.map((n, i) => (
            <p key={i} className="notice" data-tone="unknown">
              <Say text={n} />
            </p>
          ))}
          <Help className="muted">
            <Say text={{ bm: 'Panduan sahaja; tiada apa disimpan dari sini.', en: 'Guidance only; nothing is saved from here.' }} />
          </Help>
        </div>
      )}
    </article>
  );
}

/** All my cards (Hand-overs, Guide tab). */
export function MyGuide() {
  const { data, error } = useLoad(() => api.org.guide(), []);
  const L = useL();
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="your guide" />;
  return (
    <>
      <p className="muted" data-no-translate title={data.version}>
        {L('Tugas yang anda dibenarkan sahaja.', 'Only the tasks you are allowed to do.')}
      </p>
      {data.cards.length > 0 && <AskArisha cards={data.cards} />}
      {!data.cards.length && (
        <p className="muted" data-no-translate>
          {L('Tiada tugas untuk dipandu.', 'No tasks to guide.')}
        </p>
      )}
      <div className="list">
        {data.cards
          .filter((c) => !c.id.startsWith('screen.'))
          .map((c) => (
            <GuideCardView key={c.id} card={c} />
          ))}
      </div>
      {data.cards.some((c) => c.id.startsWith('screen.')) && (
        <details>
          <summary>Skrin saya / My screens ({data.cards.filter((c) => c.id.startsWith('screen.')).length})</summary>
          <ul>
            {data.cards
              .filter((c) => c.id.startsWith('screen.'))
              .map((c) => (
                <li key={c.id}>
                  <strong>{c.screen.name}</strong>: {c.purpose.bm} <span className="muted">/ {c.purpose.en}</span>
                </li>
              ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The card for one record form, inside its Add/Edit drawer. */
export function RecordGuide({ kind }: { kind: string }) {
  const { data } = useLoad(() => api.org.guide(), []);
  const card = data?.cards.find((c) => c.id === `record.${kind}`);
  return card ? <GuideCardView card={card} /> : null;
}

/**
 * "Bagaimana saya...? / How do I...?" (K9 / N3, Fauzan 11 Nov 2026): Arisha answers from this person's own cards only,
 * Bahasa Melayu first, and walks a new person through their first tasks. Read only: she never saves, approves or sends.
 */
function AskArisha({ cards }: { cards: Parameters<typeof trainerAnswer>[0] }) {
  const [q, setQ] = useState('');
  const [a, setA] = useState<ReturnType<typeof trainerAnswer> | null>(null);
  const [walk, setWalk] = useState(false);
  return (
    <div className="card small" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Tanya Arisha / Ask Arisha</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Named label="Question">
          <input
            className="input"
            placeholder="Bagaimana saya... / How do I..."
            aria-label="Question"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setA(trainerAnswer(cards, q))}
          />
        </Named>
        <button className="btn btn-sm" disabled={!q.trim()} onClick={() => setA(trainerAnswer(cards, q))}>
          Tanya / Ask
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setWalk(!walk)}>
          Mula di sini / Start here
        </button>
      </div>
      {a && (
        <div>
          <div>{a.reply.bm}</div>
          <div className="muted">{a.reply.en}</div>
          <ol>
            {a.steps.map((s) => (
              <li key={s.cardId}>
                <strong>{s.title.bm}</strong> / {s.title.en}: buka / open <em>{s.screen}</em>, {s.action.bm} ({s.action.en})
                {s.status !== 'ready' ? ' (belum sedia / not ready here)' : ''}
              </li>
            ))}
          </ol>
        </div>
      )}
      {walk && (
        <ol>
          {trainerWalkThrough(cards).map((s) => (
            <li key={s.cardId}>
              {s.title.bm} / {s.title.en}: <em>{s.screen}</em>, {s.action.bm}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
