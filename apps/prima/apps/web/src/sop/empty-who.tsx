import { WORKFLOW_CATALOGUE } from '@prima/core';
import { useApp, viewLabel, type ViewName } from '../App';
import { STEP_PLACES } from './step-places';

/**
 * P180p (Fitri, 8 Dec 2026: "if no data and where to add"): an empty list says who starts the work that fills it and on
 * which screen, from the workflow catalogue and where each step is done (step-places.ts). Loaded only when a list is
 * empty (the catalogue is large). Read only: the button opens the screen; the server still decides who may add.
 */
export interface Starter {
  code: string;
  name: string;
  who: string;
  view: ViewName;
  tab?: string;
  press?: string;
}

/** The workflows that pass through a screen, each with the first step done on a screen: who does it, where, what to press. */
export function startersFor(screen: string): Starter[] {
  const out: Starter[] = [];
  const seen = new Set<string>();
  for (const w of WORKFLOW_CATALOGUE) {
    if (w.status === 'off' || !w.screens.includes(screen)) continue;
    const places = STEP_PLACES[w.code] ?? [];
    const i = places.findIndex((p) => typeof p === 'object' && !!p.view);
    const p = places[i];
    if (i < 0 || typeof p !== 'object' || !p.view) continue;
    const who = w.steps[i]?.[0] ?? w.by;
    const key = `${who}|${p.view}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: w.code, name: w.name, who, view: p.view, tab: p.tab, press: p.press });
  }
  // The work started on this very screen first, then the screens it comes from.
  return out.sort((a, b) => Number(b.view === screen) - Number(a.view === screen));
}

export default function EmptyWho({ screen, max = 2 }: { screen: string; max?: number }) {
  const app = useApp() as ReturnType<typeof useApp> | null;
  const list = startersFor(screen).slice(0, max);
  if (!list.length) return null;
  return (
    <div className="k-empty-who" data-empty-who="">
      <span className="k-empty-hint">Who adds it</span>
      <ul>
        {list.map((s) => (
          <li key={s.code}>
            <strong>{s.who}</strong>
            <span className="k-empty-hint">
              {s.code} · {s.name}
            </span>
            {s.view === screen ? (
              s.press && (
                <span className="k-empty-hint">
                  <span>On this screen:</span> <span>{s.press}</span>
                </span>
              )
            ) : app?.canOpen?.(s.view) ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => app.go({ view: s.view, tab: s.tab })}>
                <span>Open</span> <span>{viewLabel(s.view) ?? s.view}</span>
              </button>
            ) : (
              <span className="k-empty-hint">
                <span>Done on:</span> <span>{viewLabel(s.view) ?? s.view}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
