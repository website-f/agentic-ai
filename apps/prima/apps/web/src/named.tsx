import type { ReactNode } from 'react';

/**
 * Phone review fix 1 (Fauzan, 28 Nov 2026, "Do all"): every form box shows its name above it, all the time. Before,
 * most boxes showed their name only as grey hint text inside the box, which disappears as soon as someone types, so a
 * filled form could not be checked before Send. Wrapping the box in a <label> also makes the name tappable to reach the
 * box. The name is left out of screen exports (data-no-export), as the box itself is.
 */
export function Named({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="named">
      <span className="named-label" data-no-export>
        {label}
      </span>
      {children}
    </label>
  );
}
