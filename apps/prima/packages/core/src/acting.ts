import { accessClosed, isGroupLeader } from './access';
import { unitHeadsOf } from './unit-heads';
import type { ActingGrant, ActingHead, IsoDate, User } from './types';

/**
 * Acting head (Fauzan, 29 Nov 2026: "Yes do that head can delegate his acting"). A company head or a central department
 * head names who acts for them while away. For those dates the acting person holds the head's job fields (the Company
 * Manager role for that company, or the department manager's role and named head units), so every approval the head
 * could give, they can give. Nothing else changes: their own id stays, so they never approve what they keyed or worked on,
 * and every step names them. Group leaders (CEO, COO, Chairman, Vice Chairman, FD, CoS, DCoS, the ACT head) and the
 * operations ladder keep using the delegation register, which needs a leader's approval.
 */

/** What the holder may hand over, and the post in words; null when this person is not a head who may name an acting. */
export function actingGrantOf(holder: User): { grant: ActingGrant; post: string } | null {
  if (holder.integration || holder.opsTier || isGroupLeader(holder)) return null;
  if (holder.role === 'company_manager') return { grant: { role: 'company_manager' }, post: 'Company Manager' };
  if (holder.role !== 'pwvsb_officer') return null;
  const grant: ActingGrant = {};
  const posts: string[] = [];
  if (holder.itRole === 'manager') ((grant.itRole = 'manager'), posts.push('IT Manager'));
  if (holder.procRole === 'manager') ((grant.procRole = 'manager'), posts.push('Inventory Manager'));
  if (holder.fwmRole === 'manager') ((grant.fwmRole = 'manager'), posts.push('FWM Manager'));
  if (holder.marketingRole === 'manager') ((grant.marketingRole = 'manager'), posts.push('Marketing Manager'));
  if (holder.assetRole === 'director') ((grant.assetRole = 'director'), posts.push('Asset Director'));
  const named = (Array.isArray(holder.headOf) ? holder.headOf : []).filter((k) => unitHeadsOf(holder).includes(k));
  if (named.length)
    ((grant.headOf = named), posts.push(`Head of ${named.map((k) => k.replace(/^[dc]_/, '').replace(/_/g, ' ')).join(', ')}`));
  return posts.length ? { grant, post: posts.join(' and ') } : null;
}

/** Whether this person may act for the holder: an open office sign-in of the same company (or department). */
export function actingFitFor(holder: User, acting: User, today: IsoDate): string | null {
  if (acting.id === holder.id) return 'Name someone other than yourself.';
  if (acting.integration || accessClosed(acting, today)) return 'Choose an open staff sign-in.';
  if (acting.opsTier || isGroupLeader(acting)) return 'A group leader covers through the delegation register, not as an acting head.';
  if (acting.branchId) return 'A branch manager runs the branch; name someone from the company office.';
  if (holder.role === 'company_manager') {
    if (acting.role !== 'admin_exec') return "The acting Company Manager is one of the company's admin executives.";
    if (!acting.companyIds.length || !acting.companyIds.every((c) => holder.companyIds.includes(c)))
      return 'The acting Company Manager works only in your companies.';
    return null;
  }
  if (acting.role !== 'pwvsb_officer' || !acting.department || acting.department !== holder.department)
    return 'The acting head is someone in your own department.';
  return null;
}

/** The line in force today for this person, if any. */
export function actingLineFor(userId: string, lines: readonly ActingHead[], today: IsoDate): ActingHead | null {
  return lines.find((l) => l.actingId === userId && !l.ended && l.from <= today && l.to >= today) ?? null;
}

/** The signed-in user with the head's job fields for the dates of a line in force. Never stored. */
export function withActing<U extends User>(u: U, lines: readonly ActingHead[], today: IsoDate): U {
  if (u.integration) return u;
  const l = actingLineFor(u.id, lines, today);
  if (!l) return u;
  const g = l.grant ?? {};
  const out: U = { ...u, acting: { lineId: l.id, holderId: l.holderId, holderName: l.holderName, post: l.post, to: l.to } };
  if (g.role === 'company_manager' && u.role === 'admin_exec') out.role = 'company_manager';
  if (u.role === 'pwvsb_officer') {
    if (g.itRole) out.itRole = g.itRole;
    if (g.procRole) out.procRole = g.procRole;
    if (g.fwmRole) out.fwmRole = g.fwmRole;
    if (g.marketingRole) out.marketingRole = g.marketingRole;
    if (g.assetRole) out.assetRole = g.assetRole;
    if (g.headOf?.length) out.headOf = [...new Set([...(Array.isArray(u.headOf) ? u.headOf : []), ...g.headOf])];
  }
  return out;
}
