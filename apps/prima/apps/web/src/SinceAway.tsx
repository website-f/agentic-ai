import { useEffect, useState } from 'react';
import { api } from './api';
import { Chip } from './ui';

type Result = Awaited<ReturnType<typeof api.sinceAway>>;

/** The server's answer has both lists (P194b, 14 Dec 2026: Home broke on live when an empty {} came back instead). */
function isResult(x: unknown): x is Result {
  const r = x as Partial<Result> | null | undefined;
  return !!r && typeof r === 'object' && Array.isArray(r.added) && Array.isArray(r.finished);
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
      const kept: unknown = raw ? JSON.parse(raw) : undefined;
      // P194b: a kept answer that is not the expected shape (an empty {} from a refused or proxied call) is asked again.
      return isResult(kept) ? kept : undefined;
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
        if (!isResult(r)) {
          setRes(null);
          return;
        }
        setRes(r);
        try {
          sessionStorage.setItem(key, JSON.stringify(r));
        } catch {
          /* private mode: shown once anyway */
        }
      })
      .catch(() => live && setRes(null));
    return () => {
      live = false;
    };
  }, [key, res]);
  if (!res || (!res.added.length && !res.finished.length)) return null;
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
