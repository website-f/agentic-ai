import { useEffect, useState } from 'react';
import { api } from './api';
import { Chip } from './ui';

type Result = Awaited<ReturnType<typeof api.sinceAway>>;

/**
 * The answer, or null when there is nothing to show. The server sends an empty body when it has no answer (a person with
 * no own staff record, such as a director's post), which the client reads as {}; a tab may also hold such a copy from
 * before this check. Only an answer with both lists is used (staging, 16 Dec 2026: Home stopped with "reading 'length'").
 */
export function sinceAwayResult(r: unknown): Result | null {
  const x = r as { added?: unknown; finished?: unknown } | null | undefined;
  return x && Array.isArray(x.added) && Array.isArray(x.finished) ? (x as Result) : null;
}

/**
 * Since you were away (plan "Adding the 11 Slack and Salesforce ideas", idea 7, Fauzan 12 Dec 2026). One line at the top
 * of Do today: what is new on your list and what was finished since your last sign-in. Asked once per sign-in (kept for
 * this tab), from the same items as the bell and digest. Hidden when nothing changed.
 */
export function SinceAwayLine({ userId, onOpen }: { userId: string; onOpen: (view: string) => void }) {
  const key = `prima.sinceAway.${userId}`;
  const [res, setRes] = useState<Result | undefined>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? sinceAwayResult(JSON.parse(raw)) : undefined;
    } catch {
      return undefined;
    }
  });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (res !== undefined) return;
    let live = true;
    api
      .sinceAway()
      .then((r) => {
        if (!live) return;
        const ok = sinceAwayResult(r);
        setRes(ok);
        try {
          sessionStorage.setItem(key, JSON.stringify(ok));
        } catch {
          /* private mode: shown once anyway */
        }
      })
      .catch(() => live && setRes(null));
    return () => {
      live = false;
    };
  }, [key, res]);
  // Agentic Office (P200): an account with no staff record gets no answer (an empty body reads as {}); show nothing.
  if (!res || !Array.isArray(res.added) || !Array.isArray(res.finished) || (!res.added.length && !res.finished.length)) return null;
  return (
    <section className="today-strip" aria-label="Since your last sign-in">
      <button className="today-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <span>Since your last sign-in</span> <span className="num">{res.added.length}</span> <span>New</span> ·{' '}
          <span className="num">{res.finished.length}</span> <span>Finished</span>
        </span>
        <Chip tone="info">{open ? '−' : '+'}</Chip>
      </button>
      {open && (
        <div className="small" style={{ padding: '4px 8px' }}>
          {res.added.length > 0 && <h3>New</h3>}
          {res.added.map((a) => (
            <button
              key={a.key}
              className="btn btn-ghost btn-sm"
              style={{ display: 'block', textAlign: 'left' }}
              onClick={() => onOpen(a.view)}
            >
              {a.title}
            </button>
          ))}
          {res.finished.length > 0 && <h3>Finished</h3>}
          {res.finished.map((f, i) => (
            <div key={i} className="muted">
              {f.title}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
