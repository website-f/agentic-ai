// Staff ease recheck (Fauzan, 29 Nov 2026: "Make my staff life easier"): a screen that has nothing for this person, or
// refuses them, leaves their menu. Each screen is asked once after sign-in; only a clear answer hides it (a refusal, or an
// empty answer the screen itself shows as "nothing for you"). A network fault keeps the screen. The server still checks
// every call, so this changes no permission: it only tidies the menu, and the screen stays reachable by its link.
import { useEffect, useState } from 'react';
import { api } from './api';
import { ApiError } from './api/types';
import { OfficeError } from './api/office';
import { libraryTopics } from './api/office-library-topics';

export type QuietView =
  | 'act'
  | 'integrity'
  | 'it-procurement'
  | 'requests'
  | 'websites'
  | 'fromlibrary'
  | 'marketing'
  | 'commercial'
  | 'people'
  | 'orgchart'
  | 'posts'
  | 'training';

type ItProcurementRowFlags = {
  canIssuePO?: boolean;
  canRecordReceipt?: boolean;
  canCheckInvoice?: boolean;
  canRequestAdvance?: boolean;
  canRecordPayment?: boolean;
  allowedAdvanceDecisionIds?: unknown[];
};
const hasOpenStep = (r: ItProcurementRowFlags) =>
  !!(
    r.canIssuePO ||
    r.canRecordReceipt ||
    r.canCheckInvoice ||
    r.canRequestAdvance ||
    r.canRecordPayment ||
    r.allowedAdvanceDecisionIds?.length
  );

const refused = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.status === 401);

/** One probe per screen: true = nothing here for this person. */
export const QUIET_PROBES: Record<QuietView, (userId: string, companyId: string) => Promise<boolean>> = {
  act: () =>
    api.actBoard().then(
      () => false,
      (e) => refused(e),
    ),
  integrity: () =>
    api.integrityAct('board', {}).then(
      (b) => Array.isArray((b as { roles?: unknown }).roles) && (b as { roles: unknown[] }).roles.length === 0,
      () => false,
    ),
  // IT buying goes through Procurement (second recheck, Fauzan 3 Dec 2026: "hide old IT screen"): the screen stays only
  // while an old IT purchase still has a step for this person.
  'it-procurement': (userId) =>
    api.itProcurementAct(userId, 'procurementBoard', {}).then(
      (b) => !((b as { rows?: ItProcurementRowFlags[] }).rows ?? []).some(hasOpenStep),
      (e) => refused(e),
    ),
  requests: () =>
    api.expenseBoard().then(
      () => false,
      (e) => refused(e),
    ),
  websites: () =>
    api.websiteBoard().then(
      (b) => (b as { allowed?: boolean }).allowed === false,
      (e) => refused(e),
    ),
  // P170: no Library file the person sees looks like a record still to handle (the office refuses: no Library).
  fromlibrary: () =>
    libraryTopics.candidates({ limit: 1 }).then(
      (r) => r.total === 0,
      (e) => e instanceof OfficeError && (e.status === 403 || e.status === 401),
    ),
  // Retest of 6 Dec 2026 (step 2): menu screens that only ever opened to a refusal.
  // The Marketing desk is paused (rule TENDER-COMPANY-ONLY): Marketing staff kept both screens and saw only a refusal.
  marketing: () =>
    api.marketingBoard().then(
      () => false,
      (e) => refused(e),
    ),
  commercial: (_u, companyId) =>
    companyId
      ? api.commercial(companyId).then(
          () => false,
          (e) => refused(e),
        )
      : Promise.resolve(true),
  // A company screen with no company to show (IT staff before IT is given company access lines).
  people: (_u, companyId) => Promise.resolve(!companyId),
  // The company secretary monitors SSM filings only; these three are for office staff.
  orgchart: () =>
    api.orgChart().then(
      () => false,
      (e) => refused(e),
    ),
  posts: () =>
    api.orgPosts().then(
      () => false,
      (e) => refused(e),
    ),
  training: () =>
    api.orgTraining().then(
      () => false,
      (e) => refused(e),
    ),
};

/** The screens to leave out of this person's menu; empty until the answers come back. */
export function useQuietScreens(userId: string, inMenu: readonly string[], companyId = ''): ReadonlySet<string> {
  const [quiet, setQuiet] = useState<ReadonlySet<string>>(new Set());
  const key = inMenu
    .filter((v) => v in QUIET_PROBES)
    .sort()
    .join(',');
  useEffect(() => {
    let live = true;
    setQuiet(new Set());
    const views = key ? (key.split(',') as QuietView[]) : [];
    // Agentic Office (P151): asked a moment after the first screen is up, so the probes never hold up what the person opened.
    const t = views.length
      ? window.setTimeout(() => {
          void Promise.all(
            views.map((v) =>
              QUIET_PROBES[v](userId, companyId)
                .catch(() => false)
                .then((q) => (q ? v : null)),
            ),
          ).then((r) => {
            if (live) setQuiet(new Set(r.filter((x): x is QuietView => !!x)));
          });
        }, 1500)
      : 0;
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [userId, key, companyId]);
  return quiet;
}
