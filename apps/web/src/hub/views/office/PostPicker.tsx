/**
 * P179p: a member's role is their Prima post; on their page the role shows as the post, with the office level under it.
 * P204 (Fitri, 17 Dec 2026: "members and org just a display ... cant edit roles ... only Prima has power"): shown only.
 * Posts are set in Prima (Staff posts); the office follows them by itself (prima/post_roles.py, the mirror every
 * 30 minutes), so this shows what Prima says.
 */
import type { OfficeMember } from '../../api/office';
import { roleLabel } from './shared';
import '../../styles/post-roles.css';

/** The office's own levels that a post never gives. */
export const SYSTEM_ROLES = ['owner', 'admin', 'it_support'] as const;
export const isSystemRole = (r: string) => (SYSTEM_ROLES as readonly string[]).includes(r);

/** Their own Prima account: the one linked to them, else the account the office makes for them. */
export const primaIdOf = (m: Pick<OfficeMember, 'user_id' | 'prima_user_id'>) => m.prima_user_id || `u-off-${m.user_id}`;

/** The member's post as their role, with the office level under it. */
export function MemberPost({ member }: { member: OfficeMember; isMe?: boolean }) {
  const system = isSystemRole(member.role);
  const post = member.prima_post ? member.custom_role_name : null;
  return (
    <div className="pr-post oa-wide">
      <span className="pr-post-main">
        <span className="small muted">Role (Prima post)</span>
        <b data-no-translate>{post ?? (system ? 'No post needed' : 'No post yet')}</b>
        <small className="muted">{system ? `${roleLabel(member.role)}: kept by the office` : `Office level: ${roleLabel(member.role)}`}</small>
      </span>
      <span className="small muted">Set in Prima (Staff posts)</span>
    </div>
  );
}
