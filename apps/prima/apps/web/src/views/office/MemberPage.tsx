/**
 * P145b (owner, 27 Nov 2026: "for each member, when I click view/edit, open a FULL PAGE instead of the off-canvas
 * drawer, about this user's profile: there I can set their Prima + Agentic access to which page/module and make sure
 * it's fully reflected; set their Library access; custom role; and add a new role in case the role is not listed").
 *
 * One member's own page in Members and organization (#members/member/<user_id>), in cards, each with its own Save:
 *   Profile        name, sign-in email, work email (Microsoft 365 page only), status, sign-in help   PATCH /api/members/{id}
 *   Job role       position from the group structure (the PDFs) or a new one, company, department,
 *                  job title, reports to                        PUT /api/members/{id}/position, POST /api/org/structure/positions
 *   Agentic access the office role (permission level) and what it gives                          PATCH /api/members/{id}
 *                  P150: permissions added or taken away for this person only     GET/PUT /api/members/{id}/permissions
 *   Prima access   Agentic + Prima or Prima only, the Prima screens (P150: all their role allows with screens added
 *                  and hidden, or chosen one by one), Prima department, and
 *                  what Prima will really open (the office's Members > Access, P99/P128)   PUT /api/members/{id}/prima-access
 *   Library, forms and reports  P154: the Library, Forms and AI reports screens on or off, the Forms level, and what of
 *                  the Library they read, units and companies given (P144)   PUT /api/members/{id}/library (DocsAccess.tsx)
 *   Remove         DELETE /api/members/{id}
 * The office checks every change again; each card shows only what /api/auth/me says this person may do (as the drawer).
 *
 * P170 (Fitri, 2 Dec 2026: "enhance each user's profile page, like their permissions, into a full advanced UI with nicer
 * UI/UX; same with their org and chart: show their visual chart there as well", and pay "in each user's profile page for
 * their salary (can be manually edited), their bonuses and all"): the cards above sit in tabs under a fuller header:
 *   Overview              who they are at a glance, Profile, Job role and place, Remove
 *   Access & permissions  everything they may open at a glance (grouped chips), then the Agentic, Prima and Library cards
 *   Org & chart           their line drawn as a small chart, their place in the group, who shares their manager (MemberOrg.tsx)
 *   Pay                   salary, allowances, bonuses, deductions; typed in or read from a file or the Library (MemberPay.tsx).
 *                         Only the person and people who manage members (owners, admins, management, HR).
 * A tab opened once stays mounted (hidden), so an unsaved change survives switching tabs.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  BuildingsIcon,
  CheckCircleIcon,
  ClockIcon,
  CurrencyCircleDollarIcon,
  EnvelopeSimpleIcon,
  FileArrowUpIcon,
  IdentificationCardIcon,
  MinusCircleIcon,
  PlusIcon,
  ShieldCheckIcon,
  TreeStructureIcon,
  TrashIcon,
  UsersThreeIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import { useApp } from '../../App';
import {
  PRIMA_DEPARTMENTS,
  office,
  saved,
  type OfficeAccessKind,
  type OfficeCompany,
  type OfficeMember,
  type OfficeRole,
  type PrimaAccessIn,
  type PrimaCatalog,
  type PrimaCustom,
  type PrimaDepartment,
  type PrimaEffective,
  type PrimaNeed,
} from '../../api/office';
import { structure, type OrgUnitRow, type PositionRow, type Structure } from '../../api/structure';
import { Card, Facts, Stat, Stats } from '../../kit';
import { SearchSelect, type SelectOption } from '../../SearchSelect';
import { Chip, ErrorNotice, Loading, dateLabel, useAction, useLoad } from '../../ui';
import { DocsAccessCard } from './DocsAccess';
import { LibraryEntry } from './LibraryEntry';
import { OrgPanel, lineOf } from './MemberOrg';
import { PayPanel } from './MemberPay';
import { customRoleChanges, customRoleScreens } from './CustomRoles';
import { MemberPost, isSystemRole } from './PostPicker';
import { EmailSignin, PlaceFields, RemoveMember, ResetMicrosoft, STATUS_TONE, placeOf, placeProblem, samePlace, type Place } from './Members';
import { AREAS as ALL_AREAS, SECTIONS as ALL_SECTIONS, type Area } from './RolesAccess';

/** P154: the Forms permissions are set on the Library, forms and reports card (DocsAccess.tsx). */
const AREAS = ALL_AREAS.filter((a) => !a.perms.some((x) => x.startsWith('forms.')));
const SECTIONS = ALL_SECTIONS.filter((sec) => AREAS.some((a) => a.section === sec));
const DOCS_IDS = new Set(['library', 'forms', 'aireports']);
import {
  Field,
  PLACED,
  ROLES,
  ROLE_INFO,
  STATUS_TEXT,
  assignableRoles,
  companyNamesOf,
  memberStatus,
  placementBody,
  roleLabel,
  usePowers,
  when,
} from './shared';
import '../../styles/member-page.css';
import '../../styles/member-profile.css';

/** P170: the page's tabs (Pay only for the person and people who manage members). */
const PAGE_TABS = [
  { id: 'overview', label: 'Overview', icon: IdentificationCardIcon },
  { id: 'access', label: 'Access & permissions', icon: ShieldCheckIcon },
  { id: 'org', label: 'Org & chart', icon: TreeStructureIcon },
  { id: 'pay', label: 'Pay', icon: CurrencyCircleDollarIcon },
] as const;
type PageTab = (typeof PAGE_TABS)[number]['id'];
const TAB_KEY = 'prima.member-tab';

function savedTab(): PageTab {
  try {
    const v = sessionStorage.getItem(TAB_KEY);
    return PAGE_TABS.some((t) => t.id === v) ? (v as PageTab) : 'overview';
  } catch {
    return 'overview';
  }
}

const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** The value after the person stops changing it for a moment. */
function useSettled(value: string, ms = 400): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function MemberPage({ userId, onBack, backLabel }: { userId: string; onBack: () => void; /** P146: "Back to the org chart" when opened from it. */ backLabel?: string }) {
  const p = usePowers();
  const member = useLoad(() => office.member(userId), [userId]);
  const members = useLoad(() => office.members(), []);
  const companies = useLoad(() => office.companies(), []);
  const struct = useLoad(() => structure.get(), []);
  const m = member.data;
  // P170: the open tab (kept for this browser tab, so Back from another member's page comes back to it) and the tabs
  // opened once (kept mounted, hidden, so unsaved changes stay).
  const [tab, setTabNow] = useState<PageTab>(savedTab);
  const [opened, setOpened] = useState<PageTab[]>(() => [savedTab()]);
  const [payAsk, setPayAsk] = useState(0);
  const setTab = (t: PageTab) => {
    setTabNow(t);
    setOpened((xs) => (xs.includes(t) ? xs : [...xs, t]));
    try {
      sessionStorage.setItem(TAB_KEY, t);
    } catch {
      /* private mode: the tab is not remembered */
    }
  };

  const back = (
    <button type="button" className="btn btn-ghost btn-sm mp-back" onClick={onBack}>
      <ArrowLeftIcon size={16} aria-hidden="true" /> {backLabel ?? 'Back to members'}
    </button>
  );
  if (!m)
    return (
      <div className="mp-page">
        {back}
        {member.error ? (
          <Card>
            <ErrorNotice error={member.error} />
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={member.reload}>
                Try again
              </button>
            </div>
          </Card>
        ) : (
          <Loading what="their profile" />
        )}
      </div>
    );

  const isMe = m.user_id === p.me.user.id;
  const status = memberStatus(m);
  const all = members.data ?? [];
  const comps = companies.data ?? [];
  // Each card starts again from what the office saved when its own part changes (not when another card saves).
  const k = (...xs: unknown[]) => JSON.stringify(xs);
  const mayLibrary = !isMe && (p.members || (p.team && m.reports_to_user_id === p.me.user.id));
  const position = struct.data?.positions.find((x) => x.id === (m.position_id ?? struct.data?.members.find((y) => y.user_id === m.user_id)?.position_id));

  const mayPay = isMe || p.members;
  const tabs = PAGE_TABS.filter((t) => t.id !== 'pay' || mayPay);
  const shown: PageTab = tabs.some((t) => t.id === tab) ? tab : 'overview';
  const line = lineOf(m, all.some((x) => x.user_id === m.user_id) ? all : [...all, m]);
  const companyNames = companyNamesOf(m);
  const panel = (id: PageTab) => ({
    role: 'tabpanel' as const,
    id: `mp-panel-${id}`,
    'aria-labelledby': `mp-tab-${id}`,
    hidden: shown !== id,
    className: 'mp-panel',
  });
  const mounted = (id: PageTab) => shown === id || opened.includes(id);

  return (
    <div className="mp-page">
      {back}
      <header className="mp-head mp-hero">
        <span className="mp-avatar mp-avatar-lg" aria-hidden="true" data-status={status}>
          {initials(m.name)}
        </span>
        <div className="mp-head-text">
          <h1 data-no-translate>{m.name}</h1>
          <p className="mp-head-sub">
            {(position?.title || m.job_title) && (
              <>
                <b className="mp-head-title" data-no-translate>
                  {position?.title || m.job_title}
                </b>
                {' · '}
              </>
            )}
            <span data-no-translate>{m.email}</span>
          </p>
          <div className="mp-chips">
            {/* P179p: their role is their Prima post (the office level after it). */}
            {m.prima_post && m.custom_role_name ? (
              <span data-no-translate>
                <Chip tone="info">{m.custom_role_name}</Chip>
              </span>
            ) : (
              m.custom_role_name && <Chip tone="info">{`Custom: ${m.custom_role_name}`}</Chip>
            )}
            <Chip tone={m.prima_post ? 'neutral' : 'info'}>{roleLabel(m.role)}</Chip>
            <Chip tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</Chip>
            {m.access === 'prima_only' && <Chip tone="neutral">Prima only</Chip>}
            {m.heads_department && <Chip tone="ok">Heads the department</Chip>}
            {isMe && <Chip tone="info">You</Chip>}
          </div>
        </div>
        <dl className="mp-hero-facts">
          <div>
            <dt>
              <BuildingsIcon size={14} aria-hidden="true" /> Company
            </dt>
            <dd data-no-translate>{companyNames.join(', ') || '–'}</dd>
          </div>
          <div>
            <dt>
              <UsersThreeIcon size={14} aria-hidden="true" /> Department
            </dt>
            <dd data-no-translate>{m.department_name || '–'}</dd>
          </div>
          <div>
            <dt>
              <TreeStructureIcon size={14} aria-hidden="true" /> Reports to
            </dt>
            <dd data-no-translate>{m.reports_to_name || '–'}</dd>
          </div>
          <div>
            <dt>
              <ClockIcon size={14} aria-hidden="true" /> Last sign-in
            </dt>
            <dd>{when(m.last_login_at)}</dd>
          </div>
        </dl>
        {p.members && !isMe && (
          <div className="mp-hero-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setTab('pay');
                setPayAsk((n) => n + 1);
              }}
            >
              <FileArrowUpIcon size={15} aria-hidden="true" /> Upload a pay file
            </button>
          </div>
        )}
      </header>

      <div className="tabbar mp-tabs" role="tablist" aria-label="Their page">
        {tabs.map((t) => {
          const TabIcon = t.icon;
          return (
            <button
              key={t.id}
              id={`mp-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={shown === t.id}
              aria-controls={`mp-panel-${t.id}`}
              onClick={() => setTab(t.id)}
            >
              <TabIcon size={16} aria-hidden="true" /> <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div {...panel('overview')}>
        {mounted('overview') && (
          <>
            <Stats>
              <Stat
                label={m.prima_post ? 'Role (post)' : 'Office role'}
                value={m.custom_role_name ? <span data-no-translate>{m.custom_role_name}</span> : roleLabel(m.role)}
                note={m.prima_post ? `Office level: ${roleLabel(m.role)}` : undefined}
                onClick={() => setTab('access')}
              />
              <Stat label="What they open" value={m.access === 'prima_only' ? 'Prima only' : 'Agentic + Prima'} onClick={() => setTab('access')} />
              <Stat
                label="Report to them"
                value={line.direct.length}
                note={line.below > line.direct.length ? `${line.below} in their whole line` : undefined}
                onClick={() => setTab('org')}
              />
              <Stat label="Member since" value={dateLabel(m.joined_at)} />
            </Stats>
            <ProfileCard key={k(m.name, m.email, m.work_email)} member={m} isMe={isMe} />
            <JobCard
              key={k(m.position_id, m.job_title, m.reports_to_user_id, m.department_id, m.branches, m.branch_id, m.role, struct.data ? 1 : 0)}
              member={m}
              members={all}
              companies={comps}
              struct={struct.data}
              structError={struct.error}
              isMe={isMe}
            />
            {/* P170: which Library units and companies this person opens */}
            <LibraryEntry userId={m.user_id} />
            {p.people && !isMe && <DangerCard member={m} onRemoved={onBack} />}
          </>
        )}
      </div>

      <div {...panel('access')}>
        {mounted('access') && (
          <>
            <AccessGlance member={m} />
            <AgenticCard key={k(m.role, m.custom_role_id, m.branch_id, m.department_id, m.permission_grant, m.permission_revoke)} member={m} companies={comps} isMe={isMe} />
            <PrimaCard key={k(m.access, m.prima_modules, m.prima_department, m.role, m.prima_add, m.prima_hide)} member={m} isMe={isMe} />
            <DocsAccessCard member={m} companies={comps} isMe={isMe} mayLibrary={mayLibrary} />
          </>
        )}
      </div>

      <div {...panel('org')}>{mounted('org') && <OrgPanel member={m} members={members.data} struct={struct.data} />}</div>

      {mayPay && <div {...panel('pay')}>{mounted('pay') && <PayPanel member={m} isMe={isMe} ask={payAsk} />}</div>}
    </div>
  );
}

// ---------- P170: everything they may open, at a glance ----------

const DOCS_TEXT: Record<string, string> = { library: 'Library', forms: 'Forms', aireports: 'AI reports' };

function AccessGlance({ member }: { member: OfficeMember }) {
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const grant = member.permission_grant ?? [];
  const revoke = member.permission_revoke ?? [];
  const add = member.prima_add ?? [];
  const hide = member.prima_hide ?? [];
  const docs = member.docs_screens ?? [];
  const g = member.library_grants;
  const extraLibrary = !!g && (g.units === 'all' || g.units.length > 0 || g.companies === 'all' || g.companies.length > 0 || g.departments.length > 0);
  const owner = member.role === 'owner';
  return (
    <Card title="At a glance" sub="What they may open and do. Open a group to change it below.">
      <div className="mpa-groups">
        <button type="button" className="mpa-group" onClick={() => jump('mp-agentic')}>
          <span className="mpa-title">Agentic Office</span>
          <span className="mpa-chips">
            {member.access === 'prima_only' && !owner ? <Chip tone="neutral">No office: Prima only</Chip> : <Chip tone="info">{roleLabel(member.role)}</Chip>}
            {member.custom_role_name && <Chip tone="info">{member.prima_post ? `Post: ${member.custom_role_name}` : `Custom: ${member.custom_role_name}`}</Chip>}
            {grant.length > 0 && <Chip tone="ok">{`+${grant.length} permissions`}</Chip>}
            {revoke.length > 0 && <Chip tone="warn">{`−${revoke.length} permissions`}</Chip>}
            {!grant.length && !revoke.length && !owner && <Chip tone="neutral">As their role</Chip>}
            {owner && <Chip tone="ok">Everything</Chip>}
          </span>
        </button>
        <button type="button" className="mpa-group" onClick={() => jump('mp-prima')}>
          <span className="mpa-title">Prima</span>
          <span className="mpa-chips">
            {owner ? (
              <Chip tone="ok">All of Prima</Chip>
            ) : member.prima_modules == null ? (
              <Chip tone="info">All their Prima role allows</Chip>
            ) : (
              <Chip tone="info">{`${member.prima_modules.length} screens chosen`}</Chip>
            )}
            {add.length > 0 && <Chip tone="ok">{`+${add.length} screens`}</Chip>}
            {hide.length > 0 && <Chip tone="warn">{`−${hide.length} screens hidden`}</Chip>}
            {member.prima_department && <Chip tone="neutral">{DEPARTMENT_LABELS[member.prima_department] ?? member.prima_department}</Chip>}
          </span>
        </button>
        <button type="button" className="mpa-group" onClick={() => jump('mp-library')}>
          <span className="mpa-title">Library, forms and reports</span>
          <span className="mpa-chips">
            {(['library', 'forms', 'aireports'] as const).map((x) => (
              <Chip key={x} tone={docs.includes(x) || owner ? 'ok' : 'neutral'}>
                {`${DOCS_TEXT[x]}: ${docs.includes(x) || owner ? 'on' : 'off'}`}
              </Chip>
            ))}
            {member.library_scope === 'department' && <Chip tone="neutral">Own department’s files</Chip>}
            {extraLibrary && <Chip tone="ok">Extra Library access</Chip>}
          </span>
        </button>
      </div>
    </Card>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase() || '?';
}

// ---------- Profile ----------

function ProfileCard({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const act = useAction();
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [work, setWork] = useState(member.work_email ?? '');
  const [emailing, setEmailing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const status = memberStatus(member);
  const mayEdit = p.people;

  const nameChanged = name.trim().replace(/\s+/g, ' ') !== member.name;
  const emailChanged = email.trim().toLowerCase() !== member.email.toLowerCase();
  const workChanged = work.trim().toLowerCase() !== (member.work_email ?? '').toLowerCase();
  const dirty = nameChanged || emailChanged || workChanged;
  const problem = !name.trim()
    ? 'Give their name.'
    : !validEmail(email)
      ? 'The sign-in email does not look right.'
      : work.trim() && !validEmail(work)
        ? 'The work email does not look right.'
        : null;

  const save = async () => {
    if (!dirty || problem) return;
    await act.run(
      () =>
        office.updateMember(member.user_id, {
          ...(nameChanged ? { name: name.trim() } : {}),
          ...(emailChanged ? { email: email.trim() } : {}),
          ...(workChanged ? { work_email: work.trim() || null } : {}),
        }),
      saved(emailChanged ? `Saved. ${name.trim()} signs in again with ${email.trim()}.` : 'Saved.'),
    );
  };

  const facts: [ReactNode, ReactNode][] = [
    [
      'Status',
      <Chip key="s" tone={STATUS_TONE[status]}>
        {STATUS_TEXT[status]}
      </Chip>,
    ],
    ['Last sign-in', when(member.last_login_at)],
    ['Member since', dateLabel(member.joined_at)],
    ['Microsoft sign-in', member.microsoft ? 'Linked' : 'Not linked'],
  ];
  if (!mayEdit) {
    facts.unshift(
      [
        'Sign-in email',
        <span key="e" data-no-translate>
          {member.email}
        </span>,
      ],
      [
        'Work email',
        <span key="w" data-no-translate>
          {member.work_email || '–'}
        </span>,
      ],
    );
  }
  if (member.manages) facts.push(['People under them', member.manages]);

  return (
    <Card
      id="mp-profile"
      title="Profile"
      sub="Who they are and how they sign in."
      actions={
        mayEdit && !isMe ? (
          <div className="mp-actions">
            {p.members && member.is_active && (
              <button className="btn btn-sm" onClick={() => setEmailing(true)}>
                <EnvelopeSimpleIcon size={15} aria-hidden="true" /> Email a sign-in password
              </button>
            )}
            {p.members && (
              <button className="btn btn-sm" onClick={() => setResetting(true)}>
                Reset Microsoft link
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="oa-stack">
        <Facts items={facts} />
        {mayEdit && (
          <form
            className="oa-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field label="Name">
              <input className="input" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Sign-in email" hint="Their own email: they sign in with it (password or Microsoft).">
              <input className="input" type="email" value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Work email" hint="A shared or work mailbox, used only on the Microsoft 365 page. Leave empty if they have none.">
              <input
                className="input"
                type="email"
                value={work}
                autoComplete="off"
                placeholder="name@company.com"
                onChange={(e) => setWork(e.target.value)}
              />
            </Field>
            {emailChanged && (
              <p className="notice oa-wide" data-tone="warn">
                They will need to sign in again. With Microsoft, they are linked to the account of the new email, here and in Prima.
              </p>
            )}
            {dirty && problem && <p className="small muted oa-wide">{problem}</p>}
            <ErrorNotice error={act.error} />
            <div className="oa-form-actions">
              <button
                type="button"
                className="btn"
                disabled={act.busy || !dirty}
                onClick={() => {
                  setName(member.name);
                  setEmail(member.email);
                  setWork(member.work_email ?? '');
                }}
              >
                Undo changes
              </button>
              <button className="btn btn-primary" disabled={act.busy || !dirty || !!problem}>
                {act.busy ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>
        )}
      </div>
      {emailing && <EmailSignin member={member} onClose={() => setEmailing(false)} />}
      {resetting && <ResetMicrosoft member={member} onClose={() => setResetting(false)} />}
    </Card>
  );
}

// ---------- Job role (position) and place ----------

function unitPath(u: OrgUnitRow | undefined, byId: Map<string, OrgUnitRow>): string {
  if (!u) return 'Other';
  const parent = u.parent_id ? byId.get(u.parent_id) : undefined;
  return parent ? `${parent.name} › ${u.name}` : u.name;
}

const positionLabel = (x: PositionRow) => (x.title_ms && x.title_ms !== x.title ? `${x.title} (${x.title_ms})` : x.title);

function positionOptions(s: Structure, empty: string): SelectOption[] {
  const units = new Map(s.units.map((u) => [u.id, u]));
  const rows = s.positions.map((x) => ({ x, group: unitPath(units.get(x.unit_id), units), unitSort: units.get(x.unit_id)?.sort ?? 0 }));
  rows.sort((a, b) => a.unitSort - b.unitSort || a.group.localeCompare(b.group) || a.x.level - b.x.level || a.x.sort - b.x.sort || a.x.title.localeCompare(b.x.title));
  return [{ value: '', label: empty }, ...rows.map((r) => ({ value: r.x.id, label: positionLabel(r.x), group: r.group }))];
}

function JobCard({
  member,
  members,
  companies,
  struct,
  structError,
  isMe,
}: {
  member: OfficeMember;
  members: OfficeMember[];
  companies: OfficeCompany[];
  struct: Structure | null;
  structError: string | null;
  isMe: boolean;
}) {
  const p = usePowers();
  const act = useAction();
  const mayEdit = p.people;
  const startPos = member.position_id ?? struct?.members.find((y) => y.user_id === member.user_id)?.position_id ?? '';
  const [positionId, setPositionId] = useState(startPos);
  const [jobTitle, setJobTitle] = useState(member.job_title ?? '');
  const [reportsTo, setReportsTo] = useState(member.reports_to_user_id ?? '');
  const start = placeOf(member);
  const [place, setPlace] = useState<Place>(start);
  const [adding, setAdding] = useState(false);
  const canPosition = mayEdit && !!struct?.can_edit;

  const posById = useMemo(() => new Map((struct?.positions ?? []).map((x) => [x.id, x])), [struct]);
  const unitById = useMemo(() => new Map((struct?.units ?? []).map((u) => [u.id, u])), [struct]);
  const options = useMemo(() => (struct ? positionOptions(struct, 'No job role yet') : []), [struct]);
  const pos = positionId ? posById.get(positionId) : undefined;
  const boss = pos?.reports_to_id ? posById.get(pos.reports_to_id) : undefined;
  // Whoever holds the job this one reports to: offered as "Reports to" (one person only, never guessed).
  const bossHolders = boss ? (struct?.members ?? []).filter((y) => y.position_id === boss.id && y.user_id !== member.user_id && y.is_active) : [];

  const managers: SelectOption[] = useMemo(
    () => [
      { value: '', label: 'No one' },
      ...members
        .filter((x) => x.user_id !== member.user_id && x.is_active)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => ({ value: x.user_id, label: x.job_title ? `${x.name} (${x.job_title})` : x.name })),
    ],
    [members, member.user_id],
  );

  const pickPosition = (id: string) => {
    const before = positionId ? posById.get(positionId)?.title : undefined;
    const next = id ? posById.get(id) : undefined;
    // The job title follows the job role unless someone typed their own.
    if (next && (!jobTitle.trim() || jobTitle.trim() === before || jobTitle.trim() === member.job_title)) setJobTitle(next.title);
    setPositionId(id);
  };

  const posChanged = positionId !== startPos;
  const titleChanged = jobTitle.trim() !== (member.job_title ?? '');
  const lineChanged = reportsTo !== (member.reports_to_user_id ?? '');
  const placeChanged = !samePlace(place, start);
  const dirty = posChanged || titleChanged || lineChanged || placeChanged;
  const problem = placeChanged ? placeProblem(place) : null;

  const save = async () => {
    if (!dirty || problem) return;
    await act.run(async () => {
      if (posChanged) await structure.setPosition(member.user_id, positionId || null, false);
      const body: Record<string, unknown> = {
        ...(placeChanged ? { role: member.role, ...placementBody(member.role, place.companyIds, place.departmentId) } : {}),
        ...(titleChanged ? { job_title: jobTitle.trim() || null } : {}),
        ...(lineChanged ? { reports_to_user_id: reportsTo || null } : {}),
      };
      return Object.keys(body).length ? office.updateMember(member.user_id, body) : null;
    }, saved('Saved.'));
  };

  const roleHint = pos?.default_role && pos.default_role !== member.role && pos.default_role in ROLE_INFO ? (pos.default_role as OfficeRole) : null;

  return (
    <Card id="mp-job" title="Job role and place" sub="Their job in the group (the roles from the Director Office and Government operation PDFs), company, department and line.">
      <div className="oa-stack">
        {structError && !struct && (
          <p className="notice" data-tone="warn">
            {'The group’s job roles could not be loaded: '}
            {structError}
          </p>
        )}
        {mayEdit ? (
          <form
            className="oa-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {struct && (
              <Field
                label="Job role"
                hint={canPosition ? 'Search by job title or unit. Not listed? Add a new role below.' : 'Only people who manage the organization or members change job roles.'}
                wide
              >
                <SearchSelect
                  className="select"
                  aria-label="Job role"
                  value={positionId}
                  options={options}
                  searchable
                  disabled={!canPosition}
                  onChange={pickPosition}
                />
              </Field>
            )}
            {pos && (
              <div className="mp-pos oa-wide">
                <span>
                  <span className="muted">Unit</span> <b data-no-translate>{unitPath(unitById.get(pos.unit_id), unitById)}</b>
                </span>
                {boss && (
                  <span>
                    <span className="muted">Reports to the job</span> <b data-no-translate>{positionLabel(boss)}</b>
                  </span>
                )}
                {pos.duties && <span className="small muted" data-no-translate>{pos.duties}</span>}
                {bossHolders.length === 1 && bossHolders[0].user_id !== reportsTo && (
                  <span>
                    <button type="button" className="btn btn-sm" onClick={() => setReportsTo(bossHolders[0].user_id)}>
                      {'Reports to '}
                      <span data-no-translate>{bossHolders[0].name}</span>
                    </button>
                  </span>
                )}
                {roleHint && (
                  <span className="small">
                    <WarningIcon size={13} aria-hidden="true" /> <span>Usual office role for this job:</span> <b>{roleLabel(roleHint)}</b>{' '}
                    <span>Change it under Agentic access below.</span>
                  </span>
                )}
              </div>
            )}
            {canPosition && struct && (
              <div className="oa-wide">
                {adding ? (
                  <AddRoleForm struct={struct} member={member} near={pos} onDone={() => setAdding(false)} />
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
                    <PlusIcon size={15} aria-hidden="true" /> Add a new role
                  </button>
                )}
              </div>
            )}
            <Field label="Job title" hint="Shown on the organization chart. It follows the job role; change it if their title differs.">
              <input className="input" value={jobTitle} maxLength={120} placeholder="For example: HR Executive" onChange={(e) => setJobTitle(e.target.value)} />
            </Field>
            <Field label="Reports to">
              <SearchSelect className="select" aria-label="Reports to" value={reportsTo} options={managers} searchable onChange={setReportsTo} />
            </Field>
            <PlaceFields value={place} onChange={setPlace} roles={[member.role]} companies={companies} hideRole />
            {isMe && <p className="small muted oa-wide">You may change your own place only if the office allows it; it checks again.</p>}
            {problem && <p className="small muted oa-wide">{problem}</p>}
            <ErrorNotice error={act.error} />
            <div className="oa-form-actions">
              <button className="btn btn-primary" disabled={act.busy || !dirty || !!problem}>
                {act.busy ? 'Saving…' : 'Save job role and place'}
              </button>
            </div>
          </form>
        ) : (
          <Facts
            items={[
              ['Job role', <span key="p" data-no-translate>{pos ? positionLabel(pos) : '–'}</span>],
              ['Company', <span key="c" data-no-translate>{companyNamesOf(member).join(', ') || '–'}</span>],
              ['Department', <span key="d" data-no-translate>{member.department_name || '–'}</span>],
              ['Job title', <span key="j" data-no-translate>{member.job_title || '–'}</span>],
              ['Reports to', <span key="r" data-no-translate>{member.reports_to_name || 'No one'}</span>],
            ]}
          />
        )}
      </div>
    </Card>
  );
}

/** A job role that is not in the list yet: added to the group structure, then given to this member. */
function AddRoleForm({ struct, member, near, onDone }: { struct: Structure; member: OfficeMember; near: PositionRow | undefined; onDone: () => void }) {
  const act = useAction();
  const [title, setTitle] = useState('');
  const [titleMs, setTitleMs] = useState('');
  const [unitId, setUnitId] = useState(near?.unit_id ?? '');
  const [reportsTo, setReportsTo] = useState(near?.id ?? '');
  const [role, setRole] = useState('');
  const byId = useMemo(() => new Map(struct.units.map((u) => [u.id, u])), [struct]);
  const unitOptions: SelectOption[] = useMemo(
    () => [
      { value: '', label: 'Choose a unit' },
      ...[...struct.units]
        .sort((a, b) => a.sort - b.sort || unitPath(a, byId).localeCompare(unitPath(b, byId)))
        .map((u) => ({ value: u.id, label: unitPath(u, byId) })),
    ],
    [struct, byId],
  );
  const bossOptions = useMemo(() => positionOptions(struct, 'No one (top of the unit)'), [struct]);
  const roleOptions: SelectOption[] = [
    { value: '', label: 'Not set' },
    ...ROLES.filter((r) => r !== 'owner').map((r) => ({ value: r, label: ROLE_INFO[r].label })),
  ];
  const clash = struct.positions.find((x) => x.unit_id === unitId && x.title.trim().toLowerCase() === title.trim().toLowerCase());
  const ready = title.trim().length >= 2 && !!unitId && !clash;
  const add = async () => {
    if (!ready) return;
    const r = await act.run(
      async () => {
        const made = await structure.addPosition({
          title: title.trim(),
          title_ms: titleMs.trim() || null,
          unit_id: unitId,
          reports_to_id: reportsTo || null,
          default_role: role || null,
        });
        await structure.setPosition(member.user_id, made.id, true);
        return made;
      },
      (made) => `${made.title} added and given to ${member.name}.`,
    );
    if (r) onDone();
  };
  return (
    <div className="mp-add-role">
      <h3 className="oa-h3">Add a new role</h3>
      <p className="small muted">For a job that is not in the list. It joins the group structure (the org chart shows it) and is given to them at once.</p>
      <div className="oa-form">
        <Field label="Title">
          <input className="input" value={title} maxLength={120} autoFocus placeholder="For example: Senior Executive, Tender" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Malay title" hint="Optional.">
          <input className="input" value={titleMs} maxLength={120} placeholder="Contoh: Eksekutif Kanan, Tender" onChange={(e) => setTitleMs(e.target.value)} />
        </Field>
        <Field label="Unit">
          <SearchSelect className="select" aria-label="Unit" value={unitId} options={unitOptions} searchable onChange={setUnitId} />
        </Field>
        <Field label="Reports to the job">
          <SearchSelect className="select" aria-label="Reports to the job" value={reportsTo} options={bossOptions} searchable onChange={setReportsTo} />
        </Field>
        <Field label="Usual office role" hint="What people in this job usually get in the office. Their own office role is set under Agentic access.">
          <SearchSelect className="select" aria-label="Usual office role" value={role} options={roleOptions} onChange={setRole} />
        </Field>
        {clash && <p className="small muted oa-wide">This unit already has that role: pick it from the list instead.</p>}
        <ErrorNotice error={act.error} />
        <div className="oa-form-actions">
          <button type="button" className="btn" disabled={act.busy} onClick={onDone}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={act.busy || !ready} onClick={() => void add()}>
            {act.busy ? 'Adding…' : 'Add the role and give it to them'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- Agentic access: the office role ----------

function AgenticCard({ member, companies, isMe }: { member: OfficeMember; companies: OfficeCompany[]; isMe: boolean }) {
  const p = usePowers();
  const act = useAction();
  const assignable = assignableRoles(p.me);
  const touchable = assignable.includes(member.role);
  // P179p (roles are Prima posts): the levels a person is given by hand are the office's own system roles; every other
  // level comes from their post. A level they have from before stays shown.
  const systemRoles = assignable.filter((r) => isSystemRole(r));
  const roles = touchable ? systemRoles : [member.role, ...systemRoles];
  // P159: custom roles (people who manage members put people in them; the office checks the ceilings again). P179p:
  // only the ones named by hand: a post's role follows the post.
  const customQ = useLoad(() => (p.members && member.role !== 'owner' ? office.customRoles() : Promise.resolve(null)), [p.members, member.role]);
  const allCustom = customQ.data?.roles ?? [];
  const customRoles = allCustom.filter((r) => !r.prima_post);
  const postRole = member.prima_post ? (allCustom.find((r) => r.id === member.custom_role_id) ?? null) : null;
  const startPick = member.custom_role_id && !member.prima_post ? `custom:${member.custom_role_id}` : isSystemRole(member.role) ? member.role : 'post';
  const [pick, setPick] = useState<string>(startPick);
  const pickedCustom = pick.startsWith('custom:') ? (customRoles.find((r) => `custom:${r.id}` === pick) ?? null) : null;
  // "post": their post's level (staff until their post is set, then the post's level within seconds).
  const postLevel: OfficeRole = postRole?.base_role ?? (isSystemRole(member.role) || member.custom_role_id ? 'staff' : member.role);
  const role: OfficeRole = pickedCustom
    ? pickedCustom.base_role
    : pick.startsWith('custom:')
      ? member.role
      : pick === 'post'
        ? pick === startPick
          ? member.role
          : postLevel
        : (pick as OfficeRole);
  const followed = member.custom_role_id ? (customRoles.find((r) => r.id === member.custom_role_id) ?? null) : null;
  const start = placeOf(member);
  const [place, setPlace] = useState<Place>(start);
  const locked = !p.people
    ? 'Only people who manage members change roles.'
    : isMe
      ? 'You cannot change your own role. Ask another owner or admin.'
      : !touchable
        ? 'Their role is above what you may give, so only an owner can change it.'
        : null;

  const roleChanged = role !== member.role;
  const customChanged = pick !== startPick;
  const next: Place = { ...place, role };
  const needsPlace = roleChanged && PLACED.includes(role);
  const problem = roleChanged ? placeProblem(next) : null;
  const dirty = roleChanged || customChanged || (needsPlace && !samePlace(next, { ...start, role }));

  const save = async () => {
    if (!dirty || problem) return;
    const where = needsPlace ? placementBody(role, next.companyIds, next.departmentId) : {};
    if (pickedCustom) {
      // P159: its base role becomes their office role; they follow the custom role from their next click.
      await act.run(
        () => office.setMemberCustomRole(member.user_id, { custom_role_id: pickedCustom.id, ...where }),
        saved(`Now follows ${pickedCustom.name}.`),
      );
      return;
    }
    if (pick === 'post' && member.custom_role_id && !member.prima_post && !roleChanged) {
      // P179p: out of the custom role named by hand; their post's role follows within seconds.
      await act.run(() => office.setMemberCustomRole(member.user_id, { custom_role_id: null }), saved('Saved. Their role follows their Prima post.'));
      return;
    }
    if (pick === 'post' && !roleChanged) return;
    if (!roleChanged && member.custom_role_id) {
      // The same office role as their custom role's base: only the custom role goes.
      await act.run(() => office.setMemberCustomRole(member.user_id, { custom_role_id: null }), saved('Office role saved.'));
      return;
    }
    // A built-in role: the office takes them out of their custom role too.
    await act.run(() => office.updateMember(member.user_id, { role, ...placementBody(role, next.companyIds, next.departmentId) }), saved('Office role saved.'));
  };

  const roleOptions: SelectOption[] = [
    { value: 'post', label: 'Follows their Prima post', group: 'Role' },
    ...roles
      .filter((r) => r === member.role || isSystemRole(r))
      .filter((r) => isSystemRole(r) || startPick !== 'post')
      .map((r) => ({ value: r, label: r === 'hod' ? 'Head of department (HOD)' : ROLE_INFO[r].label, group: 'Kept by the office' })),
    ...customRoles
      .filter((r) => assignable.includes(r.base_role) || r.id === member.custom_role_id)
      .map((r) => ({ value: `custom:${r.id}`, label: `Custom: ${r.name}`, group: 'Custom roles' })),
  ];
  if (member.custom_role_id && !roleOptions.some((o) => o.value === startPick))
    roleOptions.push({ value: startPick, label: `Custom: ${member.custom_role_name ?? 'role'}`, group: 'Custom roles' });
  const shownCustom = pickedCustom ?? (pick === startPick ? followed : null);

  return (
    <Card id="mp-agentic" title="Agentic access" sub="Their office role: what they may do in the Agentic Office (AI team, tasks, Library, approvals, people).">
      <div className="oa-stack">
        <MemberPost member={member} isMe={isMe} />
        <form
          className="oa-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field
            label="Office access"
            hint={locked ?? 'Their office level follows their Prima post. Owners, global admins and IT support are kept by the office.'}
            wide
          >
            <SearchSelect className="select" aria-label="Office access" value={pick} options={roleOptions} disabled={!!locked} onChange={setPick} />
          </Field>
          {(shownCustom || (pick === startPick && member.custom_role_name && !member.prima_post)) && (
            <div className="cr-follows oa-wide" aria-live="polite">
              <p>
                <span>Follows custom role</span> <b data-no-translate>{shownCustom?.name ?? member.custom_role_name}</b>
                {shownCustom && <span className="muted">{` · based on ${roleLabel(shownCustom.base_role)}`}</span>}
              </p>
              {shownCustom?.description && (
                <p className="small muted" data-no-translate>
                  {shownCustom.description}
                </p>
              )}
              {shownCustom && <CustomRoleLines role={shownCustom} />}
              <p className="small muted">Change the role on Roles and access and everyone in it follows from their next click.</p>
            </div>
          )}
          <div className="mp-role-blurb oa-wide">
            <b>{ROLE_INFO[role]?.label ?? role}</b>
            <span>{ROLE_INFO[role]?.blurb}</span>
            {PLACED.includes(role) ? (
              <span className="small muted">Works inside their company (and department): they see and run that part of the office only.</span>
            ) : (
              <span className="small muted">Sees the whole office, not one company.</span>
            )}
          </div>
          {needsPlace && <PlaceFields value={next} onChange={(x) => setPlace(x)} roles={[role]} companies={companies} hideRole />}
          {problem && <p className="small muted oa-wide">{problem}</p>}
          <ErrorNotice error={act.error} />
          {!locked && (
            <div className="oa-form-actions">
              <button
                type="button"
                className="btn"
                disabled={act.busy || !dirty}
                onClick={() => {
                  setPick(startPick);
                  setPlace(start);
                }}
              >
                Undo changes
              </button>
              <button className="btn btn-primary" disabled={act.busy || !dirty || !!problem}>
                {act.busy ? 'Saving…' : 'Save office role'}
              </button>
            </div>
          )}
        </form>
        <AgenticPermissions key={JSON.stringify([member.permission_grant, member.permission_revoke])} member={member} isMe={isMe} pendingRole={roleChanged || customChanged} />
      </div>
    </Card>
  );
}

/** P159: what a custom role adds and takes away, and its Prima screens, in one or two lines. */
function CustomRoleLines({ role }: { role: { grant: string[]; revoke: string[]; prima_modules: string[] | null; prima_add: string[]; prima_hide: string[] } }) {
  const ch = customRoleChanges(role);
  return (
    <>
      {ch.adds.length > 0 && <p className="small cr-on">{`Adds: ${ch.adds.join(', ')}`}</p>}
      {ch.takes.length > 0 && <p className="small cr-off">{`Takes away: ${ch.takes.join(', ')}`}</p>}
      <p className="small muted">{`Prima: ${customRoleScreens(role)}`}</p>
    </>
  );
}

// ---------- P150: Agentic permissions, per person on top of their office role ----------

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** "From role: N · Added: X · Removed: Y", for permissions and for Prima screens. */
function Summary({ unit, fromRole, added, removed, removedWord = 'Removed' }: { unit: string; fromRole: number | null; added: number; removed: number; removedWord?: string }) {
  return (
    <p className="mp-summary small" aria-live="polite">
      <span>
        <span className="muted">From role:</span> <b>{fromRole ?? '–'}</b> <span>{unit}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        <span className="muted">Added:</span> <b>{added}</b>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        <span className="muted">{`${removedWord}:`}</span> <b>{removed}</b>
      </span>
    </p>
  );
}

/**
 * Fitri (29 Nov 2026): "each people may have the same role but in each department they will get different access ...
 * some users can see forms & reports in Agentic but some of them don't have access to create a form, so make it I can
 * give permission as well, not only for Prima, for Agentic as well." What their office role gives, area by area, with a
 * permission given to or taken from this person only. Owners and global admins change it; it applies from their next
 * click (GET/PUT /api/members/{id}/permissions).
 */
function AgenticPermissions({ member, isMe, pendingRole }: { member: OfficeMember; isMe: boolean; pendingRole: boolean }) {
  const p = usePowers();
  const { go } = useApp();
  const act = useAction();
  const mayRead = p.members || p.owner || p.me.role === 'admin';
  const load = useLoad(() => (mayRead ? office.memberPermissions(member.user_id) : Promise.resolve(null)), [member.user_id, mayRead]);
  const d = load.data;
  const [draft, setDraft] = useState<{ grant: string[]; revoke: string[] } | null>(null);
  if (member.role === 'owner')
    return (
      <section className="mp-perms" aria-labelledby="mp-agentic-perms">
        <h3 className="oa-h3" id="mp-agentic-perms">
          Agentic permissions
        </h3>
        <p className="small">Everything, including owner access, making other owners and changing what each role may do.</p>
      </section>
    );
  if (!mayRead)
    return (
      <section className="mp-perms" aria-labelledby="mp-agentic-perms">
        <h3 className="oa-h3" id="mp-agentic-perms">
          Agentic permissions
        </h3>
        <p className="small muted">Owners, admins, management and HR see exactly what someone may do, permission by permission.</p>
      </section>
    );
  const grant = draft?.grant ?? d?.grant ?? [];
  const revoke = draft?.revoke ?? d?.revoke ?? [];
  const fromRole = new Set(d?.from_role ?? []);
  const givable = new Set(d?.givable ?? []);
  const roleHas = (a: Area) => a.perms.every((x) => fromRole.has(x));
  const hasNow = (a: Area) => (roleHas(a) && !a.perms.some((x) => revoke.includes(x))) || a.perms.every((x) => grant.includes(x));
  const isAdded = (a: Area) => a.perms.some((x) => grant.includes(x));
  const isRemoved = (a: Area) => a.perms.some((x) => revoke.includes(x));
  const dirty = !!d && !!draft && (!sameSet(draft.grant, d.grant) || !sameSet(draft.revoke, d.revoke));
  const editable = !!d?.can_edit && !isMe;

  const toggle = (a: Area, on: boolean) => {
    const g = new Set(grant);
    const r = new Set(revoke);
    for (const x of a.perms) {
      if (on) {
        r.delete(x);
        if (!fromRole.has(x)) g.add(x);
      } else {
        g.delete(x);
        if (fromRole.has(x)) r.add(x);
      }
    }
    setDraft({ grant: [...g].sort(), revoke: [...r].sort() });
  };
  const save = async () => {
    if (!dirty || !draft) return;
    const r = await act.run(
      () => office.setMemberPermissions(member.user_id, draft),
      'Permissions saved. They have them from their next click, in the office and here.',
    );
    if (r) setDraft(null);
  };

  return (
    <section className="mp-perms" aria-labelledby="mp-agentic-perms">
      <h3 className="oa-h3" id="mp-agentic-perms">
        Agentic permissions
      </h3>
      <p className="small muted">
        What their office role gives, with permissions added or taken away for this person only. Everyone else with the same role keeps the role’s.
      </p>
      {member.custom_role_name && (
        <p className="small notice" data-tone="info">
          <span>{'They follow the custom role '}</span>
          <b data-no-translate>{member.custom_role_name}</b>
          <span>: what it adds and takes away (above) comes on top of their office role, and the changes here come on top of both.</span>
        </p>
      )}
      {load.error ? (
        <ErrorNotice error={load.error} />
      ) : !d ? (
        <Loading what="their permissions" />
      ) : (
        <>
          <Summary
            unit="permissions"
            fromRole={AREAS.filter(roleHas).length}
            added={AREAS.filter(isAdded).length}
            removed={AREAS.filter(isRemoved).length}
          />
          {pendingRole && <p className="notice small">These are for their saved office role. Save the new role first, then add or take away permissions.</p>}
          {!editable && d.locked_reason && <p className="small muted">{d.locked_reason}</p>}
          <div className="mp-perm-sections">
            {SECTIONS.map((sec) => (
              <div key={sec} className="mp-perm-section">
                <span className="mp-perm-title">{sec}</span>
                <ul>
                  {AREAS.filter((a) => a.section === sec).map((a) => {
                    const on = hasNow(a);
                    const added = isAdded(a);
                    const removed = isRemoved(a);
                    // Giving needs the giver to have it themselves; taking away never does.
                    const blocked = !on && !roleHas(a) && !a.perms.every((x) => givable.has(x));
                    return (
                      <li key={a.key} className="mp-perm-row" data-changed={added || removed || undefined}>
                        <label className="mp-perm-toggle" title={a.hint}>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={!editable || pendingRole || blocked || act.busy}
                            onChange={(ev) => toggle(a, ev.target.checked)}
                          />
                          <span className="mp-perm-text">
                            <span className={on ? 'mp-on' : 'mp-off'}>
                              {on ? <CheckCircleIcon size={14} weight="fill" aria-hidden="true" /> : <MinusCircleIcon size={14} aria-hidden="true" />}{' '}
                              <span>{a.label}</span>
                            </span>
                            <small className="muted">{a.hint}</small>
                            {added && <small className="mp-added">Added for them</small>}
                            {removed && <small className="mp-need">Taken away for them</small>}
                            {blocked && editable && <small className="muted">Only someone who has it can give it.</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          {editable && (
            <>
              <ErrorNotice error={act.error} />
              <div className="oa-form-actions">
                <button type="button" className="btn" disabled={act.busy || !dirty} onClick={() => setDraft(null)}>
                  Undo changes
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={act.busy || pendingRole || (!grant.length && !revoke.length)}
                  onClick={() => setDraft({ grant: [], revoke: [] })}
                >
                  Back to their role
                </button>
                <button type="button" className="btn btn-primary" disabled={act.busy || !dirty || pendingRole} onClick={() => void save()}>
                  {act.busy ? 'Saving…' : 'Save permissions'}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {p.owner && (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'members', tab: 'roles' })}>
            Change what a whole role may do
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- Prima access: Agentic + Prima or Prima only, the Prima screens, the Prima department ----------

const DEPARTMENT_LABELS: Record<PrimaDepartment, string> = {
  operations: 'Operations',
  finance: 'Finance',
  procurement: 'Procurement and stores',
  hr: 'HR',
  chief_of_staff: 'Chief of Staff office',
  it: 'IT',
  legal: 'Legal',
  audit: 'Audit (ACT)',
  transport: 'Transport',
  asset: 'Asset management',
  pdpa: 'PDPA',
  fwm: 'Foreign workers',
  cms: 'CMS (control and monitoring)',
};
/** P125: these open staff personal data, payroll or money in Prima: central staff only. */
const SENSITIVE: PrimaDepartment[] = ['hr', 'finance', 'chief_of_staff', 'audit', 'legal'];

const ACCESS_CHOICES: { value: OfficeAccessKind; title: string; line: string }[] = [
  { value: 'agentic', title: 'Agentic + Prima', line: 'The office (desk, AI, tasks, chat) and Prima.' },
  { value: 'prima_only', title: 'Prima only', line: 'Signs in on the same page and goes straight to Prima. No office pages, AI or chat.' },
];

const sameList = (a: string[] | null, b: string[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && [...a].sort().join() === [...b].sort().join());

/** What a ticked screen Prima will not open still needs, in plain words (the office's needLine). */
function NeedLine({ n }: { n: PrimaNeed }) {
  switch (n.kind) {
    case 'department':
      return n.departments.length === 1 ? (
        <>
          {'Needs Prima department '}
          <b>{DEPARTMENT_LABELS[n.departments[0]] ?? n.departments[0]}</b>.
        </>
      ) : (
        <>
          {'Needs one of these Prima departments: '}
          {n.departments.map((d, i) => (
            <span key={d}>
              {i > 0 && ', '}
              <b>{DEPARTMENT_LABELS[d] ?? d}</b>
            </span>
          ))}
          .
        </>
      );
    case 'branch_manager':
      return <>Only for a company’s office staff (office role Branch manager).</>;
    case 'central_staff':
      return <>Only for central staff, not a branch manager.</>;
    case 'job':
      return (
        <>
          <span>Needs a Prima job:</span> <span data-no-translate>{n.jobs.slice(0, 3).join(', ')}</span>.{' '}
          <span>It is given in Prima (Accounts and access), not from the office.</span>
        </>
      );
    case 'leadership':
      return <>Only for group leadership in Prima.</>;
    default:
      return <>Not opened to office accounts.</>;
  }
}

function PrimaCard({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const isOwner = member.role === 'owner';
  const mayEdit = p.members && !isMe && !isOwner;
  return (
    <Card id="mp-prima" title="Prima access" sub="Whether they use the office too, the Prima screens they get, and their Prima department. Saved in the office; Prima follows it.">
      {!isOwner && member.custom_role_name && (
        <p className="notice small" data-tone="info" style={{ marginBottom: 12 }}>
          <span>{'They get the Prima screens of their custom role '}</span>
          <b data-no-translate>{member.custom_role_name}</b>
          <span>, unless screens are chosen for them here. Screens added or hidden here come on top of the role’s.</span>
        </p>
      )}
      {isOwner ? (
        <p className="notice" data-tone="info">
          Owners always have the office and all of Prima.
        </p>
      ) : !p.members ? (
        <div className="oa-stack">
          <Facts
            items={[
              ['What they can open', member.access === 'prima_only' ? 'Prima only' : 'Agentic + Prima'],
              [
                'Prima screens',
                member.prima_modules == null ? (
                  <span key="a">
                    <span>All their Prima role allows</span>
                    {(member.prima_add?.length ?? 0) > 0 && <span>{` · +${member.prima_add?.length ?? 0}`}</span>}
                    {(member.prima_hide?.length ?? 0) > 0 && <span>{` · −${member.prima_hide?.length ?? 0}`}</span>}
                  </span>
                ) : (
                  <span key="n">
                    {member.prima_modules.length} <span>chosen</span>
                  </span>
                ),
              ],
            ]}
          />
          <p className="small muted">Owners, admins, management and HR set what someone reaches in Prima.</p>
        </div>
      ) : (
        <PrimaAccessForm member={member} mayEdit={mayEdit} isMe={isMe} />
      )}
    </Card>
  );
}

function PrimaAccessForm({ member, mayEdit, isMe }: { member: OfficeMember; mayEdit: boolean; isMe: boolean }) {
  const act = useAction();
  const catalog = useLoad(() => office.primaModules(), []);
  const had = member.prima_modules ?? null;
  const hadAdd = useMemo(() => (had === null ? (member.prima_add ?? []) : []), [had, member.prima_add]);
  const hadHide = useMemo(() => (had === null ? (member.prima_hide ?? []) : []), [had, member.prima_hide]);
  const [access, setAccess] = useState<OfficeAccessKind>(member.access ?? 'agentic');
  const [modules, setModules] = useState<string[] | null>(had);
  const [department, setDepartment] = useState<PrimaDepartment | null>(member.prima_department ?? null);
  // P150: with all their Prima role allows, screens added on top and screens hidden.
  const [add, setAdd] = useState<string[]>(hadAdd);
  const [hide, setHide] = useState<string[]>(hadHide);
  const [autoDept, setAutoDept] = useState<PrimaDepartment | null>(null);
  const [find, setFind] = useState('');
  const [findAdd, setFindAdd] = useState('');
  const [findHide, setFindHide] = useState('');
  const choose = modules !== null;
  const formKey = JSON.stringify({ modules, department, add: choose ? [] : add, hide: choose ? [] : hide });
  const previewKey = useSettled(formKey);
  const preview = useLoad(
    () =>
      office.memberPrima(
        member.user_id,
        JSON.parse(previewKey) as { modules: string[] | null; department: PrimaDepartment | null; add: string[]; hide: string[] },
      ),
    [member.user_id, previewKey],
  );
  const cat: PrimaCatalog | null = catalog.data;
  const e: PrimaEffective | null = preview.data?.effective ?? null;
  const custom: PrimaCustom | null = preview.data?.custom ?? null;
  const opens = new Set(e?.screens.map((x) => x.id) ?? []);
  const needs = new Map((e?.needs ?? []).map((n) => [n.id, n]));
  const allowedAll = cat ? cat.mine === null || had === null : true;
  const may = (id: string) => !cat || cat.mine === null || cat.mine.includes(id) || had === null || had.includes(id);
  const always = cat ? cat.apps.flatMap((a) => a.groups.flatMap((g) => g.modules)).filter((x) => x.always) : [];
  const alwaysIds = new Set(always.map((x) => x.id));
  // Where each screen sits in Prima's menu (its app), for the Add and Hide lists.
  const placeOf = new Map<string, string>();
  for (const a of cat?.apps ?? []) for (const g of a.groups) for (const x of g.modules) placeOf.set(x.id, g.title !== a.title ? `${a.title} · ${g.title}` : a.title);
  const titleOf = new Map<string, string>();
  for (const a of cat?.apps ?? []) for (const g of a.groups) for (const x of g.modules) titleOf.set(x.id, x.title);

  const accessChanged = access !== (member.access ?? 'agentic');
  const modulesChanged = !sameList(modules, had);
  const deptChanged = department !== (member.prima_department ?? null);
  const addChanged = !choose && !sameList(add, hadAdd);
  const hideChanged = !choose && !sameList(hide, hadHide);
  const dirty = accessChanged || modulesChanged || deptChanged || addChanged || hideChanged;

  const save = async () => {
    if (!dirty) return;
    const body: PrimaAccessIn = {
      ...(accessChanged ? { access } : {}),
      ...(modulesChanged ? { prima_modules: modules } : {}),
      ...(deptChanged ? { prima_department: department } : {}),
      ...(!choose && (addChanged || modulesChanged) ? { prima_add: add } : {}),
      ...(!choose && (hideChanged || modulesChanged) ? { prima_hide: hide } : {}),
    };
    await act.run(() => office.setPrimaAccess(member.user_id, body), saved('Prima access saved. Their Prima follows it now, or when they next open it.'));
  };

  const toggle = (id: string, on: boolean) => setModules((cur) => (on ? [...new Set([...(cur ?? []), id])] : (cur ?? []).filter((x) => x !== id)));
  const q = find.trim().toLowerCase();
  const deptOptions: SelectOption[] = [
    { value: '', label: 'No department' },
    ...PRIMA_DEPARTMENTS.map((d) => ({ value: d, label: DEPARTMENT_LABELS[d] })),
  ];

  // ---- Add more screens (P150) ----
  const others = custom?.others ?? [];
  const otherOf = new Map(others.map((o) => [o.id, o]));
  /** The department that opens the most of these added screens (Prima's own order breaks a tie: fewest powers first). */
  const bestDepartment = (ids: string[]): PrimaDepartment | null => {
    const count = new Map<PrimaDepartment, number>();
    const order: PrimaDepartment[] = [];
    for (const v of ids) {
      const o = otherOf.get(v);
      if (o?.kind !== 'department') continue;
      for (const d of o.departments) {
        if (!count.has(d)) order.push(d);
        count.set(d, (count.get(d) ?? 0) + 1);
      }
    }
    let best: PrimaDepartment | null = null;
    for (const d of order) if (best === null || (count.get(d) ?? 0) > (count.get(best) ?? 0)) best = d;
    return best;
  };
  const addScreen = (v: string) => {
    const next = [...new Set([...add, v])];
    setAdd(next);
    setHide((h) => h.filter((x) => x !== v));
    // A screen that needs a Prima department: with none yet, the one that opens most of what was added is put on the
    // form (shown below, with its warning) and saved with it. A department they already have is never switched here.
    const o = otherOf.get(v);
    if (o?.kind === 'department' && department === null) {
      const d = bestDepartment(next);
      if (d) {
        setDepartment(d);
        setAutoDept(d);
      }
    }
  };
  const removeAdded = (v: string) => setAdd((a) => a.filter((x) => x !== v));
  const qa = findAdd.trim().toLowerCase();
  const addable = others
    .filter((o) => !add.includes(o.id) && may(o.id))
    .filter((o) => !qa || `${o.title} ${placeOf.get(o.id) ?? ''}`.toLowerCase().includes(qa));
  const canAdd = (o: PrimaCustom['others'][number]) => o.kind === 'department';

  // ---- Hide screens (P150) ----
  // A Prima staff record of their own: the office does not know its screens, so any screen may be hidden.
  const everyScreen = cat ? cat.apps.flatMap((a) => a.groups.flatMap((g) => g.modules.map((x) => ({ id: x.id, title: x.title })))) : [];
  const roleScreens = [...(e ? e.screens : custom && !custom.known ? everyScreen : []), ...(custom?.hidden ?? [])].filter(
    (s, i, all) => all.findIndex((y) => y.id === s.id) === i,
  );
  const qh = findHide.trim().toLowerCase();
  // P154: the Library, Forms and AI reports are switched on the Library, forms and reports card.
  const hideable = roleScreens.filter((s) => !alwaysIds.has(s.id) && !add.includes(s.id) && !DOCS_IDS.has(s.id)).filter((s) => !qh || `${s.title} ${placeOf.get(s.id) ?? ''}`.toLowerCase().includes(qh));
  const addedStatus = new Map((custom?.added ?? []).map((x) => [x.id, x]));

  return (
    <div className="oa-stack">
      {isMe && <p className="notice" data-tone="info">You cannot change your own access. Ask another owner or admin.</p>}
      <fieldset className="mp-fieldset" disabled={!mayEdit}>
        <legend>What they can open</legend>
        <div role="radiogroup" aria-label="What they can open" className="mp-choices">
          {ACCESS_CHOICES.map((c) => (
            <button key={c.value} type="button" role="radio" aria-checked={access === c.value} className="mp-choice" onClick={() => setAccess(c.value)}>
              <b>{c.title}</b>
              <small>{c.line}</small>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mp-fieldset" disabled={!mayEdit}>
        <legend>Prima screens</legend>
        <div role="radiogroup" aria-label="Prima screens" className="mp-choices mp-choices-row">
          <button type="button" role="radio" aria-checked={!choose} className="mp-choice" disabled={!allowedAll && choose} onClick={() => setModules(null)}>
            <b>All screens their Prima role allows</b>
            <small>Add more screens for this person, or hide some.</small>
          </button>
          <button type="button" role="radio" aria-checked={choose} className="mp-choice" onClick={() => setModules(had ?? [...(member.docs_screens ?? [])])}>
            <b>Choose screens only</b>
            <small>Advanced: only the screens ticked, nothing else.</small>
          </button>
        </div>
        {catalog.error && <ErrorNotice error={catalog.error} />}
        {cat && !cat.enabled && <p className="small muted">Prima is not set up on this server yet; this applies once it is.</p>}

        {!choose && (
          <div className="oa-stack">
            <Summary unit="screens" fromRole={custom?.from_role ?? null} added={add.length} removed={hide.length} removedWord="Hidden" />
            {custom && !custom.known && (
              <p className="small muted">
                Their Prima staff record’s role is set in Prima, so the office cannot add screens for them. It can still hide screens.
              </p>
            )}
            {custom?.known && (
              <div className="mp-sub">
                <h3 className="oa-h3">Add more screens</h3>
                <p className="small muted">
                  Screens their Prima role does not open, for this person only. Prima opens a screen through a Prima department: the office gives it with
                  the screen (shown below), never anything else.
                </p>
                {add.length > 0 && (
                  <ul className="mp-added-list">
                    {add.map((v) => {
                      const st = addedStatus.get(v);
                      const n = st?.need ?? null;
                      const pending = preview.loading || previewKey !== formKey;
                      return (
                        <li key={v}>
                          <span className="mp-mod-text">
                            <span className="mp-mod-title" data-no-translate>
                              {st?.title ?? titleOf.get(v) ?? v}
                            </span>
                            {pending || !st ? (
                              <small className="muted">Checking…</small>
                            ) : st.opens ? (
                              <small className="mp-on">
                                <CheckCircleIcon size={13} weight="fill" aria-hidden="true" /> Opens in Prima
                              </small>
                            ) : n ? (
                              <small className="mp-need">
                                <WarningIcon size={13} aria-hidden="true" /> <NeedLine n={{ id: v, title: st.title, ...n }} />
                              </small>
                            ) : null}
                          </span>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeAdded(v)} aria-label={`Remove ${st?.title ?? v}`}>
                            Remove
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {autoDept && department === autoDept && (
                  <p className="notice small" data-tone="info">
                    <span>Prima department set to</span> <b>{DEPARTMENT_LABELS[autoDept]}</b>{' '}
                    <span>so the added screens open. A department is a job in Prima: they get that department’s work too. You can change it below.</span>
                  </p>
                )}
                <details className="mp-app">
                  <summary>
                    <b>Find a screen to add</b>
                    <span className="mp-count">{others.filter((o) => !add.includes(o.id)).length}</span>
                  </summary>
                  <div className="oa-stack" style={{ marginTop: 8 }}>
                    <input
                      className="input"
                      type="search"
                      aria-label="Find a screen to add"
                      placeholder="Find a screen to add"
                      value={findAdd}
                      onChange={(ev) => setFindAdd(ev.target.value)}
                    />
                    {addable.length === 0 ? (
                      <p className="small muted">{qa ? 'No screen matches.' : 'Their Prima role already opens every screen.'}</p>
                    ) : (
                      <ul className="mp-mods">
                        {addable.slice(0, qa ? 60 : 40).map((o) => (
                          <li key={o.id}>
                            <div className="mp-mod">
                              <span className="mp-mod-text">
                                <span className="mp-mod-title" data-no-translate>
                                  {o.title}
                                </span>
                                <small className="muted" data-no-translate>
                                  {placeOf.get(o.id) ?? ''}
                                </small>
                                <small className={canAdd(o) ? 'muted' : 'mp-need'}>
                                  <NeedLine n={{ id: o.id, title: o.title, kind: o.kind, departments: o.departments, jobs: o.jobs }} />
                                </small>
                              </span>
                              <button type="button" className="btn btn-sm" disabled={!canAdd(o)} onClick={() => addScreen(o.id)} aria-label={`Add ${o.title}`}>
                                <PlusIcon size={14} aria-hidden="true" /> Add
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {!qa && addable.length > 40 && <p className="small muted">Type to find the others.</p>}
                  </div>
                </details>
              </div>
            )}
            <div className="mp-sub">
              <h3 className="oa-h3">Hide screens</h3>
              <p className="small muted">Take a screen their role gives away from this person: it leaves their Prima menu and Prima refuses it.</p>
              <details className="mp-app" open={hide.length > 0 || undefined}>
                <summary>
                  <b>Screens their role gives</b>
                  <span className="mp-count">
                    {hide.length} <span>hidden</span>
                  </span>
                </summary>
                <div className="oa-stack" style={{ marginTop: 8 }}>
                  <input
                    className="input"
                    type="search"
                    aria-label="Find a screen to hide"
                    placeholder="Find a screen to hide"
                    value={findHide}
                    onChange={(ev) => setFindHide(ev.target.value)}
                  />
                  {!preview.data && !preview.error ? (
                    <Loading what="their screens" />
                  ) : hideable.length === 0 ? (
                    <p className="small muted">{qh ? 'No screen matches.' : 'Nothing to hide: they have only the screens everyone keeps.'}</p>
                  ) : (
                    <ul className="mp-mods">
                      {hideable.map((s) => {
                        const hidden = hide.includes(s.id);
                        return (
                          <li key={s.id}>
                            <label className="mp-mod">
                              <input
                                type="checkbox"
                                checked={!hidden}
                                onChange={(ev) => setHide((h) => (ev.target.checked ? h.filter((x) => x !== s.id) : [...new Set([...h, s.id])]))}
                              />
                              <span className="mp-mod-text">
                                <span className="mp-mod-title" data-no-translate>
                                  {s.title}
                                </span>
                                <small className="muted" data-no-translate>
                                  {placeOf.get(s.id) ?? ''}
                                </small>
                                {hidden && <small className="mp-need">Hidden for them</small>}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="small muted">
                    <span>Always kept:</span> <span data-no-translate>{always.map((x) => x.title).join(', ')}</span>
                  </p>
                </div>
              </details>
            </div>
          </div>
        )}

        {choose && !cat && !catalog.error && <Loading what="Prima's screens" />}
        {choose && cat && (
          <div className="oa-stack">
            <p className="small muted">
              <span>Always included:</span> <span data-no-translate>{always.map((x) => x.title).join(', ')}</span>
            </p>
            <p className="small muted">A screen not ticked is hidden in Prima, and Prima refuses it with a plain message.</p>
            {cat.mine !== null && <p className="small muted">You can give only the Prima screens you have yourself.</p>}
            <input className="input" type="search" aria-label="Find a screen" placeholder="Find a screen" value={find} onChange={(ev) => setFind(ev.target.value)} />
            <div className="mp-apps">
              {cat.apps.map((a) => {
                const mods = a.groups.flatMap((g) => g.modules.filter((x) => !x.always && !DOCS_IDS.has(x.id)).map((x) => ({ ...x, group: g.title })));
                const shown = q ? mods.filter((x) => `${x.title} ${x.blurb} ${x.group} ${a.title}`.toLowerCase().includes(q)) : mods;
                if (!shown.length) return null;
                const ticked = mods.filter((x) => modules?.includes(x.id)).length;
                const givable = mods.filter((x) => may(x.id)).map((x) => x.id);
                return (
                  <details key={a.id} className="mp-app" open={!!q || ticked > 0}>
                    <summary>
                      <b data-no-translate>{a.title}</b>
                      <span className="mp-count">
                        {ticked}/{mods.length}
                      </span>
                    </summary>
                    <div className="mp-app-tools">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModules((cur) => [...new Set([...(cur ?? []), ...givable])])}>
                        Tick all
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModules((cur) => (cur ?? []).filter((x) => !mods.some((y) => y.id === x)))}>
                        Clear
                      </button>
                    </div>
                    <ul className="mp-mods">
                      {shown.map((x) => {
                        const on = !!modules?.includes(x.id);
                        const need = on ? needs.get(x.id) : undefined;
                        const open = on && opens.has(x.id);
                        return (
                          <li key={x.id}>
                            <label className="mp-mod">
                              <input type="checkbox" checked={on} disabled={!may(x.id) && !on} onChange={(ev) => toggle(x.id, ev.target.checked)} />
                              <span className="mp-mod-text">
                                <span data-no-translate className="mp-mod-title">
                                  {x.title}
                                </span>
                                <small className="muted" data-no-translate>
                                  {[x.group !== a.title ? x.group : '', x.blurb].filter(Boolean).join(' · ')}
                                </small>
                                {open && (
                                  <small className="mp-on">
                                    <CheckCircleIcon size={13} weight="fill" aria-hidden="true" /> Opens in Prima
                                  </small>
                                )}
                                {need && (
                                  <small className="mp-need">
                                    <WarningIcon size={13} aria-hidden="true" /> <NeedLine n={need} />
                                  </small>
                                )}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                );
              })}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="mp-fieldset" disabled={!mayEdit}>
        <legend>Prima department</legend>
        <SearchSelect
          className="select"
          aria-label="Prima department"
          value={department ?? ''}
          options={deptOptions}
          onChange={(v) => {
            setDepartment((v || null) as PrimaDepartment | null);
            setAutoDept(null);
          }}
        />
        <p className="small muted">
          For their own Prima account: Prima opens the screens of their department, and the department’s work comes with it. A Prima staff record keeps the
          department set in Prima.
        </p>
        {department && SENSITIVE.includes(department) && (
          <p className="notice" data-tone="warn">
            {department === 'hr'
              ? 'HR sees staff personal data and payroll in Prima. Give it only to people who do HR work. Central staff only, not branch managers.'
              : 'This department sees money, pay or staff records in Prima. Give it only to people who do that work. Central staff only, not branch managers.'}
          </p>
        )}
      </fieldset>

      <PrimaExplain
        loading={preview.loading && !preview.data}
        error={preview.error}
        role={preview.data?.role_label ?? null}
        where={preview.data?.where ?? ''}
        e={e}
        added={!choose}
        onDepartment={
          mayEdit
            ? (d) => {
                setDepartment(d);
                setAutoDept(null);
              }
            : undefined
        }
        stale={preview.loading || previewKey !== formKey}
      />

      {mayEdit && (
        <>
          <ErrorNotice error={act.error} />
          <div className="oa-form-actions">
            <button
              type="button"
              className="btn"
              disabled={act.busy || !dirty}
              onClick={() => {
                setAccess(member.access ?? 'agentic');
                setModules(had);
                setDepartment(member.prima_department ?? null);
                setAdd(hadAdd);
                setHide(hadHide);
                setAutoDept(null);
              }}
            >
              Undo changes
            </button>
            <button type="button" className="btn btn-primary" disabled={act.busy || !dirty} onClick={() => void save()}>
              {act.busy ? 'Saving…' : 'Save Prima access'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** P128: what they will really get in Prima with what is on the form (the office works it out by Prima's own rule). */
function PrimaExplain({
  loading,
  error,
  role,
  where,
  e,
  added = false,
  onDepartment,
  stale,
}: {
  loading: boolean;
  error: string | null;
  role: string | null;
  where: string;
  e: PrimaEffective | null;
  /** P150: the screens that need more were added (all their role allows), not ticked. */
  added?: boolean;
  onDepartment?: (d: PrimaDepartment) => void;
  stale: boolean;
}) {
  if (loading) return <Loading what="what they get in Prima" />;
  if (error) return <ErrorNotice error={error} />;
  const tip = e?.suggestion;
  return (
    <section className="mp-explain" aria-busy={stale || undefined} data-stale={stale || undefined}>
      <h3 className="oa-h3">In Prima they will get</h3>
      <p className="small">
        <span className="muted">Prima role</span> <b data-no-translate>{role ?? '–'}</b>
        <br />
        <span className="muted" data-no-translate>
          {where}
        </span>
      </p>
      {e && e.how !== 'top' && (
        <p className="small">
          <span className="muted">Prima department</span> <b>{e.department ? DEPARTMENT_LABELS[e.department] : 'None'}</b>
        </p>
      )}
      {e?.how === 'refused' && (
        <p className="notice" data-tone="warn">
          Prima refused this department for them: their own staff record is in a company’s office, so they are that company’s office staff. Their Prima
          opens with no department.
        </p>
      )}
      {e && (
        <div className="mp-screens">
          <span className="muted small">Screens that open</span>
          {e.screens.length ? (
            <ul className="mp-tags">
              {e.screens.map((s) => (
                <li key={s.id} data-no-translate>
                  {s.title}
                </li>
              ))}
            </ul>
          ) : (
            <span className="small">None</span>
          )}
        </div>
      )}
      {e && e.needs.length > 0 && (
        <div className="mp-screens">
          <span className="muted small">{added ? 'Added, but Prima will not open them yet' : 'Ticked, but Prima will not open them yet'}</span>
          <ul className="mp-needs">
            {e.needs.map((n) => (
              <li key={n.id}>
                <WarningIcon size={13} aria-hidden="true" />
                <span>
                  <b data-no-translate>{n.title}</b>: <NeedLine n={n} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tip && onDepartment && (
        <div className="mp-tip">
          <span className="small">
            <span>Prima department</span> <b>{DEPARTMENT_LABELS[tip.department]}</b> <span>would also open:</span>{' '}
            <span data-no-translate>{tip.adds.map((x) => x.title).join(', ')}</span>
          </span>
          <span className="small muted">A department is a job in Prima: they get all of that department’s work, not only these screens.</span>
          {tip.sensitive && <span className="small mp-need">This department sees money, pay, staff records or other protected data in Prima.</span>}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => onDepartment(tip.department)}>
              {'Use '}
              <span>{DEPARTMENT_LABELS[tip.department]}</span>
            </button>
          </div>
        </div>
      )}
      {e && e.company_access.length > 0 && (
        <p className="small muted">
          <span>These show a company’s records only for the companies Prima gives them (Accounts and access in Prima):</span>{' '}
          <span data-no-translate>{e.company_access.map((x) => x.title).join(', ')}</span>
        </p>
      )}
    </section>
  );
}

// ---------- Remove ----------

function DangerCard({ member, onRemoved }: { member: OfficeMember; onRemoved: () => void }) {
  const [removing, setRemoving] = useState(false);
  return (
    <Card title="Remove member">
      <div className="mp-danger">
        <p className="small">They lose access to the office at once and are signed out. Their personal agents stay, without an owner.</p>
        <button type="button" className="btn btn-danger" onClick={() => setRemoving(true)}>
          <TrashIcon size={16} weight="bold" aria-hidden="true" /> Remove
        </button>
      </div>
      {removing && <RemoveMember member={member} onClose={() => setRemoving(false)} onDone={onRemoved} />}
    </Card>
  );
}
