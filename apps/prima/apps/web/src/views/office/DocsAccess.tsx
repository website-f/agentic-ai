/**
 * P154 (Fitri, 1 Dec 2026: "now library is in prima side so the user permission on this is on prima and the permission
 * editor must be updated for the admins to determine their access"): one card on a member's page for everything about
 * the Library, Forms and AI reports, which are Prima screens since P153:
 *   - Screens in Prima: each of the three on or off for this person (PUT /api/members/{id}/library `screens`; the office
 *     keeps them as Prima screens, core/access.docs_given). With the office they have all three unless switched off;
 *     Prima-only people have none until switched on. Owners always have them.
 *   - Forms: none, see and hand in (forms.view), or also create and review (forms.manage), on top of their office role
 *     (PUT /api/members/{id}/permissions, the P150 per-person permissions).
 *   - What of the Library they read: their company or their own department, units and companies given (LibraryAccess).
 *   - P156 Largest file they may upload: the default or their own (UploadLimits.tsx).
 *   - P159 Reviews files other companies upload for: the companies (of the ones they work in) whose incoming files they
 *     are told about and may open, like the company's heads (GET/PUT /api/members/{id}/handoff-review, org/
 *     handoff_reviewers.py). Owners, admins and people who manage members set it; IT support's change waits for approval.
 */
import { useState } from 'react';
import { BooksIcon, BuildingsIcon, ChartLineIcon, NotepadIcon, type Icon } from '@phosphor-icons/react';
import { office, saved, type DocsScreen, type OfficeCompany, type OfficeMember } from '../../api/office';
import { handoffsApi } from '../../api/office-handoffs';
import { Card } from '../../kit';
import { ErrorNotice, Loading, useAction, useLoad } from '../../ui';
import { LibraryAccess } from './Members';
import { usePowers } from './shared';
import { MemberUploadLimit } from './UploadLimits';

const SCREENS: { id: DocsScreen; label: string; line: string; icon: Icon }[] = [
  { id: 'library', label: 'Library', line: 'Company files and documents: folders, upload, search, templates and packs.', icon: BooksIcon },
  { id: 'forms', label: 'Forms', line: 'Forms to hand in by a deadline, and who handed in.', icon: NotepadIcon },
  { id: 'aireports', label: 'AI reports', line: 'Reports their AI team wrote up.', icon: ChartLineIcon },
];

type FormsLevel = 'none' | 'view' | 'manage';
const FORMS_LEVELS: { value: FormsLevel; title: string; line: string }[] = [
  { value: 'none', title: 'No forms', line: 'Forms stays closed to them.' },
  { value: 'view', title: 'See and hand in', line: 'Download the forms meant for them and hand them in.' },
  { value: 'manage', title: 'Create and review', line: 'Also add and change forms, see who handed in, accept or return.' },
];

export function DocsAccessCard({ member, companies, isMe, mayLibrary }: { member: OfficeMember; companies: OfficeCompany[]; isMe: boolean; mayLibrary: boolean }) {
  const k = (...v: unknown[]) => JSON.stringify(v);
  return (
    <Card id="mp-library" title="Library, forms and reports" sub="Prima screens for company files, forms and AI reports. The files stay in the group’s own file storage.">
      <div className="oa-stack">
        <DocsScreens key={k(member.docs_screens, member.access, member.role)} member={member} isMe={isMe} />
        <FormsLevelPicker key={k(member.role, member.permission_grant, member.permission_revoke)} member={member} isMe={isMe} />
        {/* P156: their own upload size limit */}
        <MemberUploadLimit member={member} isMe={isMe} />
        {/* P159: the companies whose files from other companies they review */}
        <HandoffReview key={k(member.user_id, member.role)} member={member} />
        <section className="mp-sub" aria-labelledby="mp-lib-read">
          <h3 className="oa-h3" id="mp-lib-read">
            What of the Library they read
          </h3>
          {mayLibrary ? (
            <LibraryAccess key={k(member.library_scope, member.uploads_for_others, member.library_grants)} member={member} companies={companies} bare />
          ) : (
            <p className="notice" data-tone="info">
              {isMe ? 'Nobody sets their own Library access. Ask another owner or admin.' : 'Owners, admins, management and HR set this, or the manager they report to.'}
            </p>
          )}
        </section>
      </div>
    </Card>
  );
}

function DocsScreens({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const act = useAction();
  const isOwner = member.role === 'owner';
  const primaOnly = member.access === 'prima_only';
  const had = new Set<DocsScreen>(isOwner ? SCREENS.map((s) => s.id) : (member.docs_screens ?? []));
  const [on, setOn] = useState<Set<DocsScreen>>(had);
  const mayEdit = p.members && !isMe && !isOwner;
  const changed = SCREENS.filter((s) => on.has(s.id) !== had.has(s.id));
  const save = () =>
    void act.run(
      () => office.setLibraryAccess(member.user_id, { screens: Object.fromEntries(changed.map((s) => [s.id, on.has(s.id)])) }),
      saved('Saved. Their Prima menu follows it when they next open Prima.'),
    );
  return (
    <section className="mp-sub" aria-labelledby="mp-docs-screens">
      <h3 className="oa-h3" id="mp-docs-screens">
        Screens in Prima
      </h3>
      <p className="small muted">
        {isOwner
          ? 'Owners always have all three.'
          : primaOnly
            ? 'They have Prima only: these stay closed until you switch them on.'
            : 'Everyone with the office has these unless you switch them off for them.'}
      </p>
      <ul className="mp-docs-list">
        {SCREENS.map((s) => {
          const Ico = s.icon;
          const checked = on.has(s.id);
          return (
            <li key={s.id}>
              <label className="mp-docs-row" data-on={checked || undefined}>
                <span className="mp-docs-ico" aria-hidden="true">
                  <Ico size={20} />
                </span>
                <span className="mp-docs-text">
                  <b>{s.label}</b>
                  <small className="muted">{s.line}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="mp-switch"
                  checked={checked}
                  disabled={!mayEdit || act.busy}
                  aria-label={s.label}
                  onChange={(ev) =>
                    setOn((cur) => {
                      const next = new Set(cur);
                      if (ev.target.checked) next.add(s.id);
                      else next.delete(s.id);
                      return next;
                    })
                  }
                />
              </label>
            </li>
          );
        })}
      </ul>
      {!p.members && !isOwner && <p className="small muted">Owners, admins, management and HR switch these.</p>}
      {mayEdit && (
        <>
          <ErrorNotice error={act.error} />
          <div className="oa-form-actions">
            <button type="button" className="btn" disabled={act.busy || changed.length === 0} onClick={() => setOn(new Set(had))}>
              Undo changes
            </button>
            <button type="button" className="btn btn-primary" disabled={act.busy || changed.length === 0} onClick={save}>
              {act.busy ? 'Saving…' : 'Save screens'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function FormsLevelPicker({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const act = useAction();
  const isOwner = member.role === 'owner';
  const mayRead = !isOwner && (p.members || p.owner || p.me.role === 'admin');
  const load = useLoad(() => (mayRead ? office.memberPermissions(member.user_id) : Promise.resolve(null)), [member.user_id, mayRead]);
  const d = load.data;
  const [pick, setPick] = useState<FormsLevel | null>(null);
  if (isOwner || !mayRead) return null;
  const has = (perm: string) => !!d?.effective.includes(perm);
  const now: FormsLevel = has('forms.manage') ? 'manage' : has('forms.view') ? 'view' : 'none';
  const level = pick ?? now;
  const editable = !!d?.can_edit && !isMe;
  const givable = new Set(d?.givable ?? []);
  const fromRole = new Set(d?.from_role ?? []);
  const wants = (l: FormsLevel) => ({ 'forms.view': l !== 'none', 'forms.manage': l === 'manage' });
  /** A level may be given when every permission it adds comes with their role or the giver has it. */
  const mayGive = (l: FormsLevel) => Object.entries(wants(l)).every(([perm, want]) => !want || fromRole.has(perm) || has(perm) || givable.has(perm));
  const save = async () => {
    if (!d || pick === null || pick === now) return;
    const g = new Set(d.grant);
    const r = new Set(d.revoke);
    for (const [perm, want] of Object.entries(wants(pick))) {
      g.delete(perm);
      r.delete(perm);
      if (want && !fromRole.has(perm)) g.add(perm);
      if (!want && fromRole.has(perm)) r.add(perm);
    }
    const res = await act.run(
      () => office.setMemberPermissions(member.user_id, { grant: [...g].sort(), revoke: [...r].sort() }),
      'Saved. They have it from their next click.',
    );
    if (res) {
      setPick(null);
      load.reload();
    }
  };
  return (
    <section className="mp-sub" aria-labelledby="mp-forms-level">
      <h3 className="oa-h3" id="mp-forms-level">
        Forms
      </h3>
      {load.error ? (
        <ErrorNotice error={load.error} />
      ) : !d ? (
        <Loading what="their forms access" />
      ) : (
        <>
          <div role="radiogroup" aria-label="Forms" className="mp-choices mp-choices-row">
            {FORMS_LEVELS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={level === c.value}
                className="mp-choice"
                disabled={!editable || act.busy || (c.value !== now && !mayGive(c.value))}
                onClick={() => setPick(c.value)}
              >
                <b>{c.title}</b>
                <small>{c.line}</small>
              </button>
            ))}
          </div>
          {!editable && d.locked_reason && <p className="small muted">{d.locked_reason}</p>}
          {editable && (
            <>
              <ErrorNotice error={act.error} />
              <div className="oa-form-actions">
                <button type="button" className="btn btn-primary" disabled={act.busy || pick === null || pick === now} onClick={() => void save()}>
                  {act.busy ? 'Saving…' : 'Save forms access'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** P159: "Reviews files other companies upload for": a multi-select of the companies they work in. */
function HandoffReview({ member }: { member: OfficeMember }) {
  const p = usePowers();
  const act = useAction();
  const load = useLoad(() => (p.members ? handoffsApi.memberReview(member.user_id).catch(() => null) : Promise.resolve(null)), [member.user_id, p.members]);
  const d = load.data;
  const [pick, setPick] = useState<string[] | null>(null);
  if (!p.members || !d || !d.companies.length) return null;
  const value = pick ?? d.branch_ids;
  const changed = [...value].sort().join(",") !== [...d.branch_ids].sort().join(",");
  const save = async () => {
    const r = await act.run(() => handoffsApi.setMemberReview(member.user_id, value), saved("Saved. They are told about the next files uploaded for these companies."));
    if (r) {
      setPick(null);
      load.reload();
    }
  };
  return (
    <section className="mp-sub" aria-labelledby="mp-handoff-review">
      <h3 className="oa-h3" id="mp-handoff-review">
        Reviews files other companies upload for
      </h3>
      <p className="small muted">When someone uploads files for these companies, they are told with the company's heads and can open the files in the Library under For other companies.</p>
      <ul className="mp-docs-list">
        {d.companies.map((c) => {
          const checked = value.includes(c.id);
          return (
            <li key={c.id}>
              <label className="mp-docs-row" data-on={checked || undefined}>
                <span className="mp-docs-ico" aria-hidden="true">
                  <BuildingsIcon size={20} />
                </span>
                <span className="mp-docs-text">
                  <b data-no-translate>{c.name}</b>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="mp-switch"
                  checked={checked}
                  disabled={act.busy}
                  aria-label={c.name}
                  onChange={(ev) => setPick(ev.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))}
                />
              </label>
            </li>
          );
        })}
      </ul>
      {!value.length && <p className="small muted">None: they are not told about files uploaded for their companies.</p>}
      <ErrorNotice error={act.error} />
      <div className="oa-form-actions">
        <button type="button" className="btn" disabled={act.busy || !changed} onClick={() => setPick(null)}>
          Undo changes
        </button>
        <button type="button" className="btn btn-primary" disabled={act.busy || !changed} onClick={() => void save()}>
          {act.busy ? "Saving…" : "Save companies"}
        </button>
      </div>
    </section>
  );
}
