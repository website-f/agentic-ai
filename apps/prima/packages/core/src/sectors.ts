import { accessClosed } from './access';
import { RULES } from './rules';
import type { Id, IsoDate, IsoDateTime, User } from './types';

/**
 * Company sectors (Fauzan, 28 Nov 2026, structure comparison point 1: "We create sector head direct to ceo. Sector head
 * cover 5 companies head. Sector head is also companies head").
 *
 * A sector groups at most RULES.orgSector.value.maxCompanies licensed companies. Its head is the Company Manager of one
 * of them, keeps that company, and reports to the CEO; the heads of the other companies in the sector report to the
 * sector head (work.ts lineManagerOf). The CEO or the HR Director sets the sectors on the Staff posts screen (module
 * staff-posts-v1, table prima.post_sectors). Rows hold ids, a name and the reason only.
 *
 * This adds no data access: a sector head sees the other company heads on the chart (they are under them) and their
 * work, leave and claims come to them as line manager; another company's records still need a company access line.
 */
export interface PostSector {
  /** 'sector-<slug>'. */
  id: Id;
  name: string;
  companyIds: Id[];
  /** The sector head: the Company Manager of one of the sector's companies. Null: no head yet (company heads go to the COO). */
  headId: Id | null;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** Whether a person can head a sector made of these companies: an open Company Manager account of one of them. */
export function canHeadSector(u: User | undefined, companyIds: Id[], today: IsoDate): boolean {
  return !!u && !u.integration && u.role === 'company_manager' && !accessClosed(u, today) && companyIds.includes(u.companyIds[0]);
}

/** Lays the sectors over users as they are read: sectorOf on each valid sector head. */
export function applySectors<U extends User>(users: U[], sectors: PostSector[], today: IsoDate, extra: User[] = []): U[] {
  const max = RULES.orgSector.value.maxCompanies;
  const pool = new Map([...extra, ...users].map((u) => [u.id, u]));
  const of = new Map<Id, Id[]>();
  for (const s of sectors) {
    if (!s.headId || s.companyIds.length > max) continue;
    if (!canHeadSector(pool.get(s.headId), s.companyIds, today)) continue;
    of.set(s.headId, [...new Set([...(of.get(s.headId) ?? []), ...s.companyIds])].sort());
  }
  return users.map((u) => {
    const next = of.get(u.id);
    if (!next && !u.sectorOf) return u;
    if (next && u.sectorOf && u.sectorOf.length === next.length && u.sectorOf.every((c, i) => c === next[i])) return u;
    const out = { ...u, sectorOf: next };
    if (!next) delete out.sectorOf;
    return out;
  });
}

/** The sector head over a company head, if any (never the person themselves). */
export function sectorHeadOf(u: User, users: User[]): User | null {
  if (u.role !== 'company_manager' || u.sectorOf?.length) return null;
  const c = u.companyIds[0];
  return users.find((x) => x.id !== u.id && !x.integration && !x.accessClosedFrom && (x.sectorOf ?? []).includes(c)) ?? null;
}
