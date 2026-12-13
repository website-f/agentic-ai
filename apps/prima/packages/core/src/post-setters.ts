import { isActHead, isHrDirector } from './access';
import type { Store } from './store';
import type { Id, IsoDateTime, User } from './types';

/**
 * Who sets staff posts and reporting lines besides the CoS, the DCoS and the CEO (Fauzan, 9 Dec 2026: "Let hr admin and
 * it team also can do this. Let act director turn on and off for which person can do this. For now i need hr admin and
 * it team to do this as we have a lot of staff. Once that settle, let act director tune who suppose to enter it").
 *
 * The ACT Director turns the HR Administrator group and the IT team on or off and adds or removes named central staff,
 * each change with a reason and kept in the history. A delegated setter sets posts that handle no money directly, asks
 * for a money post (one of the CoS, DCoS or CEO confirms it), and puts any office staff under a manager in the org chart.
 * Naming department heads, job description lines, planned numbers, sectors and added posts stay with the CoS, DCoS or
 * CEO. Nobody sets their own post or line. Module post-setters-v1.
 */
export interface PostSetters {
  id: 'post-setters';
  hrAdmin: boolean;
  itTeam: boolean;
  userIds: Id[];
  /**
   * Whether a money post waits for a second person (Fauzan, 9 Dec 2026: "Let act director turn on the approval when all
   * settle. For now, no need approval, as to faster the onboard all staff to system"). Off at the start.
   */
  moneyNeedsSecond: boolean;
  by: string;
  byId: Id;
  at: IsoDateTime;
  reason: string;
  history: {
    hrAdmin: boolean;
    itTeam: boolean;
    userIds: Id[];
    moneyNeedsSecond?: boolean;
    by: string;
    byId: Id;
    at: IsoDateTime;
    reason: string;
  }[];
}

/** Before module post-setters-v1: the HR Administrator only (as PR #341). The module starts with HR and IT on. */
export const SETTERS_BEFORE_MODULE = { hrAdmin: true, itTeam: false, userIds: [] as Id[], moneyNeedsSecond: true };
export const SETTERS_START = { hrAdmin: true, itTeam: true, userIds: [] as Id[], moneyNeedsSecond: false };

export type SetterRule = Pick<PostSetters, 'hrAdmin' | 'itTeam' | 'userIds' | 'moneyNeedsSecond'>;

/** The CoS, the DCoS or the CEO (setsWholeChart in org-structure.ts, repeated here to keep this file free of cycles). */
function leader(u: User): boolean {
  return (u.opsTier === 'ceo' && (u.role === 'director' || u.role === 'pwvsb_officer')) || isHrDirector(u);
}

/**
 * A delegated setter: central office staff switched on by the ACT Director, who is not also the CoS, DCoS or CEO.
 * P188 (Fitri, 11 Dec 2026: "in staff posts the ceo, act director and IT should be able to add people in each posts"):
 * the ACT Director is always one (module office-post-setters-act-v1 says the same on PostgreSQL).
 */
export function delegatedSetter(u: User, s: SetterRule = SETTERS_BEFORE_MODULE): boolean {
  if (u.integration || u.accessClosedFrom || u.role !== 'pwvsb_officer' || leader(u)) return false;
  return isActHead(u) || (s.hrAdmin && u.department === 'hr') || (s.itTeam && u.department === 'it') || s.userIds.includes(u.id);
}

/** The ACT Director or the CEO tunes the list (Fauzan, 11 Dec 2026, card "ACT Director and CEO"). */
export function tunesPostSetters(u: User): boolean {
  // P190: also a global admin's own account holding the ACT Director post (heldPost, P189).
  const heldAct = !!u.id?.startsWith('u-off-') && u.role === 'director' && u.opsTier === 'ceo' && u.heldPost === 'act_director';
  return (
    !u.integration &&
    !u.accessClosedFrom &&
    (isActHead(u) || heldAct || (u.opsTier === 'ceo' && (u.role === 'director' || u.role === 'pwvsb_officer')))
  );
}

/** The rule in force: the saved row, or the start values once the module is in, or HR only before it. */
export async function postSetters(store: Store): Promise<SetterRule & { installed: boolean; row: PostSetters | null }> {
  const installed = !store.hasTable || (await store.hasTable('postSetters'));
  if (!installed) return { ...SETTERS_BEFORE_MODULE, installed, row: null };
  const row = (await store.get('postSetters', 'post-setters')) ?? null;
  return row
    ? { hrAdmin: row.hrAdmin, itTeam: row.itTeam, userIds: row.userIds, moneyNeedsSecond: row.moneyNeedsSecond === true, installed, row }
    : { ...SETTERS_START, installed, row: null };
}
