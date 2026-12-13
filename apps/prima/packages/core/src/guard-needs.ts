import { RULES } from './rules';
import { addDays, ageOn } from './time';
import type { Id, IsoDate } from './types';

/**
 * Guard needs look-ahead (plan "Adding the 11 Slack and Salesforce ideas", idea 4, Fauzan 12 Dec 2026). For one company,
 * month by month for the next RULES.guardNeeds months: guards needed (posts per day times the relief factor, plus new
 * work won, less contracts ending), guards we have, guards going (permit ending with no renewal submitted, over the age
 * limit with no exception, last working day recorded), and the gap. Numbers only: hiring still goes through the vacancy
 * approval and FW-2. Pure: the service gathers the records, already scoped.
 */
export interface GuardNeedsInput {
  today: IsoDate;
  /** Active sites with their posts per day, from the roster coverage or, where none is set, the contract terms. */
  sites: { id: Id; name: string; posts: number; from: 'coverage' | 'contract' | 'none' }[];
  /** Won work not yet staffed: won leads with no client yet, won tenders. guards is their own estimate. */
  newWork: { kind: 'lead' | 'tender'; id: Id; name: string; guards: number }[];
  /** Leads at proposal stage: shown on the "maybe" line, never added into the gap. */
  maybe: { id: Id; name: string; guards: number }[];
  /** Contracts ending in the window with the renewal let go or declined: their sites' posts leave from the end date. */
  ending: { clientId: Id; name: string; endsOn: IsoDate; siteIds: Id[] }[];
  /** Active guards and supervisors. */
  people: {
    id: Id;
    name: string;
    staffNo: string;
    foreign: boolean;
    dob: IsoDate;
    /** An age exception in force: its end date. */
    ageExceptionUntil: IsoDate | null;
    /** The work permit's latest expiry, and whether a renewal was submitted for that expiry. */
    permitExpiresOn: IsoDate | null;
    permitRenewalSubmitted: boolean;
    lastDayOn: IsoDate | null;
  }[];
}

export type GoingReason = 'permit' | 'age' | 'leaving';
export interface GuardNeedsMonth {
  month: string;
  /** Last day of the month: each figure is as it stands on that day. */
  end: IsoDate;
  posts: number;
  needed: number;
  added: number;
  removed: number;
  maybe: number;
  have: number;
  going: number;
  /** needed minus (have minus going); above zero means guards to find. */
  gap: number;
}
export interface GuardNeeds {
  relief: number;
  months: GuardNeedsMonth[];
  sites: GuardNeedsInput['sites'];
  newWork: GuardNeedsInput['newWork'];
  maybe: GuardNeedsInput['maybe'];
  ending: (GuardNeedsInput['ending'][number] & { posts: number })[];
  going: { id: Id; name: string; staffNo: string; reason: GoingReason; on: IsoDate }[];
  /** Sites with no coverage and no contract terms: their posts are unknown, so needed is a floor. */
  unknownSites: number;
}

const monthEnd = (y: number, m: number): IsoDate => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10) as IsoDate;

/** The day a person stops being able to work, if inside or before the window; null when not going. */
export function goingOn(p: GuardNeedsInput['people'][number], until: IsoDate): { reason: GoingReason; on: IsoDate } | null {
  const out: { reason: GoingReason; on: IsoDate }[] = [];
  if (p.lastDayOn) out.push({ reason: 'leaving', on: addDays(p.lastDayOn, 1) });
  if (p.foreign && p.permitExpiresOn && !p.permitRenewalSubmitted) out.push({ reason: 'permit', on: addDays(p.permitExpiresOn, 1) });
  // Over the age limit (HR-AGE-MAX) from the birthday after it; an exception in force carries the person to its end,
  // never past the exception's own age cap (HR-AGE-EXCEPTION).
  const limit = RULES.maxGuardAge.value;
  const y = Number(p.dob.slice(0, 4)) + limit + 1;
  let over = `${y}${p.dob.slice(4)}` as IsoDate;
  if (p.dob.slice(5) === '02-29') over = `${y}-03-01` as IsoDate;
  if (ageOn(p.dob, over) > limit) {
    let on = over;
    if (p.ageExceptionUntil && p.ageExceptionUntil >= over) {
      const capY = Number(p.dob.slice(0, 4)) + RULES.ageException.value.upToAge + 1;
      const cap = `${capY}${p.dob.slice(4)}` as IsoDate;
      on = addDays(p.ageExceptionUntil, 1) < cap ? addDays(p.ageExceptionUntil, 1) : cap;
    }
    out.push({ reason: 'age', on });
  }
  const first = out.filter((x) => x.on <= until).sort((a, b) => a.on.localeCompare(b.on))[0];
  return first ?? null;
}

export function guardNeeds(input: GuardNeedsInput): GuardNeeds {
  const { relief, months: n } = RULES.guardNeeds.value;
  const y0 = Number(input.today.slice(0, 4));
  const m0 = Number(input.today.slice(5, 7)) - 1;
  const ends = Array.from({ length: n }, (_, i) => monthEnd(y0, m0 + i));
  const last = ends[ends.length - 1];
  const postsOf = new Map(input.sites.map((s) => [s.id, s.posts]));
  const ending = input.ending
    .filter((e) => e.endsOn <= last)
    .map((e) => ({ ...e, posts: e.siteIds.reduce((t, id) => t + (postsOf.get(id) ?? 0), 0) }));
  const going = input.people
    .map((p) => ({ p, g: goingOn(p, last) }))
    .filter((x): x is { p: (typeof input.people)[number]; g: { reason: GoingReason; on: IsoDate } } => !!x.g)
    .map(({ p, g }) => ({ id: p.id, name: p.name, staffNo: p.staffNo, reason: g.reason, on: g.on }))
    .sort((a, b) => a.on.localeCompare(b.on));
  const posts = input.sites.reduce((t, s) => t + s.posts, 0);
  const added = input.newWork.reduce((t, w) => t + w.guards, 0);
  const maybe = input.maybe.reduce((t, w) => t + w.guards, 0);
  const have = input.people.length;
  const months = ends.map((end) => {
    const removedPosts = ending.filter((e) => e.endsOn < end).reduce((t, e) => t + e.posts, 0);
    const neededPosts = Math.max(0, posts - removedPosts);
    const removed = Math.ceil(removedPosts * relief);
    const needed = Math.ceil(neededPosts * relief) + added;
    const gone = going.filter((g) => g.on <= end).length;
    return {
      month: end.slice(0, 7),
      end,
      posts: neededPosts,
      needed,
      added,
      removed,
      maybe,
      have,
      going: gone,
      gap: needed - (have - gone),
    };
  });
  return {
    relief,
    months,
    sites: input.sites,
    newWork: input.newWork,
    maybe: input.maybe,
    ending,
    going,
    unknownSites: input.sites.filter((s) => s.from === 'none').length,
  };
}
