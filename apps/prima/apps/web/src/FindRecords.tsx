import { useEffect, useState } from 'react';
import type { FindHit, FindKind, FindResult } from '@prima/core';
import { api } from './api';

/**
 * Find anything (plan "Adding the 11 Slack and Salesforce ideas", idea 1, Fauzan 12 Dec 2026): under the menu's screen
 * matches, the records the person may open (sites, people, cases, clients, leads). Read only; the server applies each
 * screen's own scope. Asks only after 3 letters and a short pause, so typing stays quick.
 */
const KIND_LABEL: Record<FindKind, string> = {
  site: 'Sites',
  person: 'People',
  case: 'Cases',
  client: 'Clients',
  lead: 'Sales leads',
};

export function FindRecords({ q, canOpen, onOpen }: { q: string; canOpen: (h: FindHit) => boolean; onOpen: (h: FindHit) => void }) {
  const [res, setRes] = useState<FindResult | null>(null);
  const [busy, setBusy] = useState(false);
  const text = q.trim();
  useEffect(() => {
    if (text.length < 3) {
      setRes(null);
      return;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      api
        .findAnything(text)
        .then((r) => live && setRes(r))
        .catch(() => live && setRes(null))
        .finally(() => live && setBusy(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text]);
  if (text.length < 3) return null;
  const hits = (res?.hits ?? []).filter(canOpen);
  const kinds = (Object.keys(KIND_LABEL) as FindKind[]).filter((k) => hits.some((h) => h.kind === k));
  return (
    <div className="nav-group find-records" role="group" aria-label="Records">
      {busy && !res && <p className="muted small nav-empty">Looking for records…</p>}
      {res && !hits.length && <p className="muted small nav-empty">No record matches.</p>}
      {kinds.map((k) => (
        <div key={k}>
          <div className="muted small nav-empty">{KIND_LABEL[k]}</div>
          {hits
            .filter((h) => h.kind === k)
            .map((h) => (
              <button key={`${h.kind}:${h.id}`} onClick={() => onOpen(h)} title={h.detail}>
                <span>
                  {h.title}
                  <span className="muted small"> · {h.detail}</span>
                </span>
              </button>
            ))}
          {res?.more[k] ? (
            <div className="muted small nav-empty">
              +{res.more[k]} · <span>More found. Type more of the name.</span>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
