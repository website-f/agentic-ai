import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { SCREEN_TOOLS, screenImportKinds } from '@prima/core';
import { useApp, type ViewName } from './App';
import { NAV_INFO } from './nav-catalog';

// P180p: who adds the records of an empty list, from the workflow catalogue (large, so loaded only when needed).
const EmptyWho = lazy(() => import('./sop/empty-who'));

/**
 * P177b (Fitri, 7 Dec 2026: "if no data then we can import the data ... let the user know what to do in prima"): a record
 * list with nothing in it yet says what the screen is for and offers the two ways to start: bring in the list the team
 * already keeps (the screen's "Upload existing data", which checks and matches every row first) or key in the first
 * record (the screen's "+ Add a record"). Both open the screen toolbar's own tools (ScreenTools.tsx); nothing here adds
 * any right, and the server checks every row and record again.
 */
export type ScreenTool = 'guide' | 'upload' | 'keyin';

/** Open one of the screen toolbar's tools (ScreenTools listens). */
export function openScreenTool(tool: ScreenTool) {
  window.dispatchEvent(new CustomEvent('prima:screen-tool', { detail: tool }));
}

/** Open a tool on the next screen, once its toolbar is there (Home's "Bring in your existing lists"). */
let pendingTool: ScreenTool | null = null;
export function openScreenToolOnArrival(tool: ScreenTool) {
  pendingTool = tool;
}
/** The tool asked for on arrival (ScreenTools reads it when it opens, and clears it once the tool is open). */
export function arrivalTool(clear = false): ScreenTool | null {
  const t = pendingTool;
  if (clear) pendingTool = null;
  return t;
}

/**
 * P177b: a screen that shows a person only their own part (the ethics declaration for staff without an RBA role, the
 * staff forms on Claims and requests) renders <SelfServiceScreen />, and the toolbar then keeps only "How to use" and
 * "Download" for someone who keeps none of the screen's records. It hides buttons only; the server still decides.
 */
let selfService = false;
export function selfServiceNow() {
  return selfService;
}
export function SelfServiceScreen() {
  useEffect(() => {
    selfService = true;
    window.dispatchEvent(new CustomEvent('prima:self-service', { detail: true }));
    return () => {
      selfService = false;
      window.dispatchEvent(new CustomEvent('prima:self-service', { detail: false }));
    };
  }, []);
  return null;
}

export function EmptyStart({ title, children, upload, add }: {
  title: ReactNode;
  /** What to do first, in one line; the screen's own one-line description when left out. */
  children?: ReactNode;
  /** The table's own import or add, when it has one (else the screen toolbar's). */
  upload?: ReactNode;
  add?: ReactNode;
}) {
  const { route } = useApp();
  const screen = route?.view as ViewName | undefined;
  const tools = screen ? SCREEN_TOOLS[screen] : undefined;
  const canUpload = !!upload || (!!screen && screenImportKinds(screen).length > 0);
  const canAdd = !!add || (!!tools && !tools.readOnly && !tools.none && !tools.self);
  const line = children ?? (screen ? NAV_INFO[screen]?.blurb : null);
  return (
    <div className="k-empty k-empty-start" data-empty-start="">
      <span className="k-empty-mark" aria-hidden="true" />
      <strong>{title}</strong>
      {line && <p>{line}</p>}
      {(canUpload || canAdd) && (
        <>
          <div className="k-empty-actions">
            {upload ??
              (canUpload && (
                <button type="button" className="btn btn-sm" onClick={() => openScreenTool('upload')}>
                  Upload existing data
                </button>
              ))}
            {add ??
              (canAdd && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => openScreenTool('keyin')}>
                  + Add a record
                </button>
              ))}
          </div>
          {canUpload && <p className="k-empty-hint">Already keep this list in Excel or CSV? Upload it: Prima checks and matches every row before saving.</p>}
        </>
      )}
      {!canUpload && !canAdd && tools?.readOnly && <p className="k-empty-hint">{tools.readOnly}</p>}
      {screen && (
        <Suspense fallback={null}>
          <EmptyWho screen={screen} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * P180p (Fitri, 8 Dec 2026: "if no data and where to add"): under a list that is empty "yet" (kit Empty, DataTable),
 * how its records get there: the screen toolbar's Upload existing data / + Add a record where the screen keeps
 * records, or why nothing is keyed in here; then who starts that work and on which screen (EmptyWho). Adds no right:
 * the toolbar and the server still decide.
 */
export function EmptyHow() {
  // Null-safe: kit Empty is also drawn outside Prima's app frame (guard phone, office pages), where there is no route.
  const app = useApp() as ReturnType<typeof useApp> | null;
  const screen = app?.route?.view as ViewName | undefined;
  const tools = screen ? SCREEN_TOOLS[screen] : undefined;
  if (!screen || !tools || tools.none || tools.self) return null;
  const canUpload = screenImportKinds(screen).length > 0;
  return (
    <div className="k-empty-how" data-empty-how="">
      {tools.readOnly ? (
        <p className="k-empty-hint">{tools.readOnly}</p>
      ) : selfServiceNow() ? null : (
        <div className="k-empty-actions">
          {canUpload && (
            <button type="button" className="btn btn-sm" onClick={() => openScreenTool('upload')}>
              Upload existing data
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => openScreenTool('keyin')}>
            + Add a record
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        <EmptyWho screen={screen} />
      </Suspense>
    </div>
  );
}
