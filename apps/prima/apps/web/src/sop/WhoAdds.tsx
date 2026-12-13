import { ArrowRightIcon, UserCircleIcon } from '@phosphor-icons/react';
import { WORKFLOW_CATALOGUE } from '@prima/core';

/**
 * P195 (Fitri, 14 Dec 2026: "some page i can see the table but no add button to add the data or import it from anywhere"):
 * when "+ Add a record" has nothing for this person on a screen, it says who does add the records here and through which
 * workflow (Fauzan's workflow catalogue), instead of only "done by others, or from another screen". Loaded only then.
 */
export default function WhoAdds({ screen, onGuide }: { screen: string; onGuide: () => void }) {
  const list = WORKFLOW_CATALOGUE.filter((w) => w.screens.includes(screen)).slice(0, 6);
  if (!list.length) return null;
  return (
    <div className="who-adds">
      <h3 className="small">Who adds the records here</h3>
      <ul className="who-adds-list">
        {list.map((w) => (
          <li key={w.code}>
            <UserCircleIcon size={20} aria-hidden="true" />
            <span>
              <b data-no-translate>{w.by}</b>
              <small className="muted" data-no-translate>
                {w.name}
                {w.trigger ? ` · ${w.trigger}` : ''}
              </small>
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-sm" onClick={onGuide}>
        <span>See each step and who does it</span> <ArrowRightIcon size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
