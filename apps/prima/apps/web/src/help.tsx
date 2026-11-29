import { useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Fewer words on screen (Fauzan, 28 Nov 2026: "make sure its not clutter with words. Just put ? for descriptions of it
 * if needed"). A long explanation shows as a small ? button; tapping it opens the text and tapping again closes it.
 * Warnings, errors and messages that depend on what the person did are not hidden this way.
 */
export function Help({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="help-wrap">
      <button type="button" className="help-q" aria-expanded={open} aria-label="Explain" title="Explain" onClick={() => setOpen(!open)}>
        ?
      </button>
      {open && (
        <p className={className} style={style}>
          {children}
        </p>
      )}
    </div>
  );
}
