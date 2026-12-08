/**
 * P179p (Fitri, 8 Dec 2026: "roles are actually posts"): a member's role is their Prima post. On their page the role
 * shows as the post (the office level under it), and "Change post" puts them in a post or takes them out, with Prima's
 * own call (the same as Staff posts: orgPostsAct set / clear, prima.set_staff_post and prima.clear_staff_post; the
 * Chief of Staff, the Deputy or the CEO, which owners and global admins are as Prima's CEO record). Prima checks every
 * rule again; the office follows the post within seconds (prima/post_roles.py). An added post (P181c: Fauzan's
 * custom-posts-v1) is one of the choices too: the base post is set first when needed, then the person is put in it.
 */
import { useContext, useState } from 'react';
import { ArrowsLeftRightIcon } from '@phosphor-icons/react';
import { api } from '../../api';
import type { OfficeMember } from '../../api/office';
import { Named } from '../../named';
import { Select } from '../../SearchSelect';
import { Drawer, ErrorNotice, Loading, RefreshContext, useAction, useLoad } from '../../ui';
import { DetailFields, buildRows, detailOkFor, noDetail, putInRow, type Detail } from '../PostsEditor';
import { roleLabel, usePowers } from './shared';
import '../../styles/post-roles.css';

/** The office's own levels that a post never gives (set on the member's page by the office). */
export const SYSTEM_ROLES = ['owner', 'admin', 'it_support'] as const;
export const isSystemRole = (r: string) => (SYSTEM_ROLES as readonly string[]).includes(r);

/** Their own Prima account: the one linked to them, else the account the office makes for them. */
export const primaIdOf = (m: Pick<OfficeMember, 'user_id' | 'prima_user_id'>) => m.prima_user_id || `u-off-${m.user_id}`;

/** The member's post as their role, with the office level under it, and Change post. */
export function MemberPost({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const [open, setOpen] = useState(false);
  const system = isSystemRole(member.role);
  const post = member.prima_post ? member.custom_role_name : null;
  return (
    <div className="pr-post oa-wide">
      <span className="pr-post-main">
        <span className="small muted">Role (Prima post)</span>
        <b data-no-translate>{post ?? (system ? 'No post needed' : 'No post yet')}</b>
        <small className="muted">{system ? `${roleLabel(member.role)}: kept by the office` : `Office level: ${roleLabel(member.role)}`}</small>
      </span>
      {p.members && !isMe && !system && (
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
          <ArrowsLeftRightIcon size={15} aria-hidden="true" /> Change post
        </button>
      )}
      {open && <PostPickerDrawer member={member} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function PostPickerDrawer({ member, onClose }: { member: OfficeMember; onClose: () => void }) {
  const { bump } = useContext(RefreshContext);
  const map = useLoad(() => api.orgPosts(), []);
  const act = useAction();
  const [pick, setPick] = useState('');
  const [d, setD] = useState<Detail>({ ...noDetail, reason: '' });
  const [taking, setTaking] = useState(false);
  const who = primaIdOf(member);
  const m = map.data;
  const done = () => {
    // The office follows the post in a moment (the mirror runs right after a post change).
    bump();
    window.setTimeout(bump, 3000);
    onClose();
  };
  const title = <span data-no-translate>{`Post of ${member.name}`}</span>;
  if (map.error)
    return (
      <Drawer title={title} onClose={onClose}>
        <ErrorNotice error={map.error} />
      </Drawer>
    );
  if (!m) return <Drawer title={title} onClose={onClose}>{<Loading what="Prima's posts" />}</Drawer>;
  const rows = buildRows(m);
  const now = rows.find((r) => r.holders.some((h) => h.id === who)) ?? null;
  const settable = m.people.some((x) => x.id === who);
  const r = rows.find((x) => x.key === pick);
  const t = m.templates.find((x) => x.key === r?.tpl);
  const why = !m.installed
    ? 'Setting posts is not switched on in this Prima yet (module staff-posts-v1). Ask IT.'
    : !m.canSet
      ? 'Only the Chief of Staff, the Deputy Chief of Staff or the CEO puts people in posts. Owners and global admins do it as Prima’s CEO record.'
      : !settable
        ? m.unmatched.some((x) => x.id === who) || now
          ? 'Prima does not set this person’s post here: a leader’s post, an officer in the JA app, a company sector head or a closed account is set by its own decision in Prima.'
          : 'They have no Prima account yet. It is made the first time they open Prima; then their post can be set here.'
        : null;
  return (
    <Drawer title={title} sub={<span data-no-translate>{now ? `Now: ${now.label}` : 'No post yet'}</span>} onClose={onClose}>
      <div className="oa-stack">
        {why ? (
          <p className="notice small" data-tone="info">
            {why}
          </p>
        ) : (
          <>
            <Named label="Post">
              <Select className="input" value={pick} onChange={(e) => setPick(e.target.value)} searchable>
                <option value="">Choose the post…</option>
                {rows
                  .filter((x) => x.tpl && !x.why && x.key !== now?.key)
                  .map((x) => (
                    <option key={x.key} value={x.key}>
                      {`${'  '.repeat(Math.min(x.depth, 6))}${x.label}${x.custom ? ' (added post)' : ''}`}
                    </option>
                  ))}
              </Select>
            </Named>
            <div className="form-grid">
              <DetailFields m={m} t={t} d={d} set={setD} fixedCompany={!!r?.custom?.companyId} />
            </div>
            <p className="small muted">They get the post&apos;s access in Prima straight away, and its office role within seconds.</p>
            <ErrorNotice error={act.error} />
            <div className="oa-form-actions">
              {now && (
                <button type="button" className="btn" disabled={act.busy} onClick={() => setTaking(true)}>
                  Take out of {now.label}
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={!r || !detailOkFor(m, r, t, [who], d) || act.busy}
                onClick={async () => {
                  const ok = await act.run(
                    async () => {
                      const res = await putInRow(m, r!, [who], { [who]: member.name }, d);
                      if (res.failed.length) throw new Error(res.failed[0]);
                      return res.waiting ? 'waiting' : 'done';
                    },
                    (x) => (x === 'waiting' ? 'Sent for a second person to confirm (a money post).' : `${member.name} is in ${r!.label}.`),
                  );
                  if (ok) done();
                }}
              >
                {act.busy ? 'Saving…' : 'Put in this post'}
              </button>
            </div>
            {taking && now && (
              <div className="panel oa-stack" style={{ padding: 12 }}>
                <p className="small">
                  {now.custom ? (
                    <>
                      Take <b data-no-translate>{member.name}</b> out of {now.label}? They go back to {now.custom.basedOnLabel} and keep its access.
                    </>
                  ) : (
                    <>
                      Take <b data-no-translate>{member.name}</b> out of {now.label}? They lose its access now and keep their own record, clock, leave
                      and claims.
                    </>
                  )}
                </p>
                <Named label="Reason">
                  <input className="input" value={d.reason} maxLength={300} onChange={(e) => setD({ ...d, reason: e.target.value })} />
                </Named>
                <div className="oa-form-actions">
                  <button type="button" className="btn" onClick={() => setTaking(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={act.busy || d.reason.trim().length < 3}
                    onClick={async () => {
                      const ok = await act.run(async () => {
                        if (now.custom) await api.orgPostsAct('custom-hold', { id: now.custom.id, userId: who, hold: false, reason: d.reason.trim() });
                        else await api.orgPostsAct('clear', { userId: who, reason: d.reason.trim() });
                        return true;
                      }, `${member.name} is out of the post.`);
                      if (ok) done();
                    }}
                  >
                    Take out
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
