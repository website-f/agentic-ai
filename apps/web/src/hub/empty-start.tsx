import type { ReactNode } from 'react';

/**
 * P204: Prima's "empty list" helper, cut down for the Agentic hub: these screens add no Prima records, so an empty list
 * says only what it is (Prima's import and add tools are not here).
 */
export function EmptyStart({ title, children }: { title: ReactNode; children?: ReactNode; upload?: ReactNode; add?: ReactNode }) {
  return (
    <div className="k-empty k-empty-start" data-empty-start="">
      <span className="k-empty-mark" aria-hidden="true" />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function EmptyHow() {
  return null;
}
