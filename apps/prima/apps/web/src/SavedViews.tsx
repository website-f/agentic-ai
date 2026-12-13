import { useState } from 'react';
import { useApp } from './App';
import { addView, cleanViews, removeView, sameView, viewKey, type SavedView, type ViewValue } from './saved-views';

// Saved list views (Slack and Salesforce plan, idea 10; Fauzan 12 Dec 2026: "proceed to do").
// Only the filter choices are kept, per person, in this browser. A view in use always shows a banner so nobody
// mistakes a filtered list for an empty one.
function readViews(key: string, defaults: ViewValue): SavedView[] {
  try {
    return cleanViews(JSON.parse(localStorage.getItem(key) ?? '[]'), defaults);
  } catch {
    return [];
  }
}
function writeViews(key: string, list: SavedView[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* private window: the view lasts until the page closes */
  }
}

export function SavedViews<T extends ViewValue>({
  screen,
  value,
  defaults,
  onApply,
}: {
  screen: string;
  value: T;
  defaults: T;
  onApply: (v: T) => void;
}) {
  const { me } = useApp();
  const key = viewKey(me.user.id, screen);
  const [list, setList] = useState<SavedView[]>(() => readViews(key, defaults));
  const [active, setActive] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const inUse = list.find((v) => v.name === active && sameView(value, v.value, defaults));
  const save = (next: SavedView[]) => {
    setList(next);
    writeViews(key, next);
  };
  const apply = (v: SavedView) => {
    setActive(v.name);
    onApply({ ...defaults, ...v.value } as T);
  };
  return (
    <>
      {list.length > 0 && (
        <select
          className="input"
          aria-label="Saved views"
          value={inUse?.name ?? ''}
          onChange={(e) => {
            const v = list.find((x) => x.name === e.target.value);
            if (v) apply(v);
          }}
        >
          <option value="">Saved views</option>
          {list.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name}
            </option>
          ))}
        </select>
      )}
      {naming ? (
        <form
          className="row"
          style={{ gap: 4 }}
          onSubmit={(e) => {
            e.preventDefault();
            const next = addView(list, name, value, defaults);
            if (next === list) return;
            save(next);
            setActive(next[next.length - 1].name);
            setNaming(false);
            setName('');
          }}
        >
          <input
            className="input"
            aria-label="Name of this view"
            placeholder="Name of this view"
            maxLength={40}
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn btn-primary" type="submit" disabled={!name.trim()}>
            Save
          </button>
          <button className="btn" type="button" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button className="btn" onClick={() => setNaming(true)}>
          Save view
        </button>
      )}
      {inUse && (
        <div className="notice small" data-tone="info" role="status" style={{ flexBasis: '100%' }}>
          <span>View:</span> <b>{inUse.name}</b>{' '}
          <button className="btn btn-sm" onClick={() => (setActive(null), onApply(defaults))}>
            Clear
          </button>{' '}
          <button className="btn btn-sm" data-step="final" onClick={() => (setActive(null), save(removeView(list, inUse.name)))}>
            Delete view
          </button>
        </div>
      )}
    </>
  );
}
