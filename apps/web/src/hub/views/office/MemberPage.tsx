/**
 * P145b/P170: one member's own page in Members and organization (#members/member/<user_id>), in tabs under a header.
 * P204 (Fitri, 17 Dec 2026: "members and org just a display of their things only and to see their profile, see their
 * permissions access, search their names, see which email they bind to ... view only, cant edit roles ... only Prima has
 * power"): the Agentic hub shows the page only. Nothing here changes a person: their post, role, company and Prima account
 * are kept in Prima (the office follows it by itself, prima/mirror.py and post_roles.py), and their office access is
 * the office's own (Office access, Roles and access).
 *   Overview              who they are: post, profile, company, department, job role, who they report to
 *   Access & permissions  everything they may open at a glance, then the office permissions, what Prima opens for them
 *                         and their Library, Forms and AI reports
 *   Sign-in & emails      how they sign in and the Microsoft 365 accounts bound to them (people who manage members)
 *   Org & chart           their line drawn as a small chart (MemberOrg.tsx)
 * Reads only: GET /api/members/{id}, /api/members, /api/branches, /api/org/structure, /api/members/{id}/permissions,
 * /api/members/{id}/prima, /api/members/{id}/library-entry and /api/members/{id}/microsoft.
 */
import { useState, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  BuildingsIcon,
  ClockIcon,
  EnvelopeSimpleIcon,
  IdentificationCardIcon,
  ShieldCheckIcon,
  TreeStructureIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react';
import { officeFetch, office, type OfficeMember, type PrimaDepartment } from '../../api/office';
import { usage, type MsAccount } from '../../api/office-usage';
import { structure } from '../../api/structure';
import { Card, Facts, Stat, Stats } from '../../kit';
import { Chip, ErrorNotice, Loading, dateLabel, useLoad } from '../../ui';
import { OrgPanel, lineOf } from './MemberOrg';
import { MemberPost } from './PostPicker';
import { STATUS_TONE } from './Members';
import { AREAS, SECTIONS } from './areas';
import { STATUS_TEXT, companyNamesOf, memberStatus, roleLabel, usePowers, when } from './shared';
import '../../styles/member-page.css';
import '../../styles/member-profile.css';

const PAGE_TABS = [
  { id: 'overview', label: 'Overview', icon: IdentificationCardIcon },
  { id: 'access', label: 'Access & permissions', icon: ShieldCheckIcon },
  { id: 'signin', label: 'Sign-in & emails', icon: EnvelopeSimpleIcon },
  { id: 'org', label: 'Org & chart', icon: TreeStructureIcon },
] as const;
type PageTab = (typeof PAGE_TABS)[number]['id'];
const TAB_KEY = 'agentic.hub.member-tab';

function savedTab(): PageTab {
  try {
    const v = sessionStorage.getItem(TAB_KEY);
    return PAGE_TABS.some((t) => t.id === v) ? (v as PageTab) : 'overview';
  } catch {
    return 'overview';
  }
}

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

const DOCS_TEXT: Record<string, string> = { library: 'Library', forms: 'Forms', aireports: 'AI reports' };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase() || '?';
}

const dash = (v: ReactNode) => (v === null || v === undefined || v === '' ? <span className="muted">–</span> : v);
const plain = (v: string | null | undefined) => dash(v ? <span data-no-translate>{v}</span> : null);

/** Kept in Prima: a line under each card that says where it is changed. */
function KeptIn({ children }: { children: ReactNode }) {
  return <p className="small muted mpv-kept">{children}</p>;
}

export function MemberPage({ userId, onBack, backLabel }: { userId: string; onBack: () => void; backLabel?: string }) {
  const p = usePowers();
  const member = useLoad(() => office.member(userId), [userId]);
  const members = useLoad(() => office.members(), []);
  const struct = useLoad(() => structure.get(), []);
  const m = member.data;
  const [tab, setTabNow] = useState<PageTab>(savedTab);
  const setTab = (t: PageTab) => {
    setTabNow(t);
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
  const position = struct.data?.positions.find((x) => x.id === (m.position_id ?? struct.data?.members.find((y) => y.user_id === m.user_id)?.position_id));
  const line = lineOf(m, all.some((x) => x.user_id === m.user_id) ? all : [...all, m]);
  const companyNames = companyNamesOf(m);
  // Microsoft accounts: the office shows them to people who manage every member.
  const tabs = PAGE_TABS.filter((t) => t.id !== 'signin' || p.members || isMe);
  const shown: PageTab = tabs.some((t) => t.id === tab) ? tab : 'overview';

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

      <div role="tabpanel" id={`mp-panel-${shown}`} aria-labelledby={`mp-tab-${shown}`} className="mp-panel">
        {shown === 'overview' && (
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
            <Card title="Post">
              <MemberPost member={m} isMe={isMe} />
            </Card>
            <Card title="Profile">
              <Facts
                items={[
                  ['Name', plain(m.name)],
                  ['Sign-in email', plain(m.email)],
                  ['Work mailbox (Microsoft 365 page)', plain(m.work_email)],
                  ['Status', <Chip tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</Chip>],
                  ['Last sign-in', when(m.last_login_at)],
                  ['Signs in with Microsoft', m.microsoft ? 'Yes' : 'No'],
                ]}
              />
            </Card>
            <Card title="Job and place">
              <Facts
                items={[
                  ['Job role', plain(position?.title || m.job_title)],
                  ['Company', plain(companyNames.join(', '))],
                  ['Department', plain(m.department_name)],
                  ['Reports to', plain(m.reports_to_name)],
                  ['Heads their department', m.heads_department ? 'Yes' : 'No'],
                  ['Prima department', dash(m.prima_department ? DEPARTMENT_LABELS[m.prima_department] ?? m.prima_department : null)],
                ]}
              />
              <KeptIn>People, posts, companies and who reports to whom are changed in Prima.</KeptIn>
            </Card>
          </>
        )}
        {shown === 'access' && (
          <>
            <AccessGlance member={m} />
            <OfficePermissions member={m} />
            <PrimaOpens member={m} />
            <LibraryView member={m} />
          </>
        )}
        {shown === 'signin' && <SigninEmails member={m} />}
        {shown === 'org' && <OrgPanel member={m} members={members.data} struct={struct.data} />}
      </div>
    </div>
  );
}

// ---------- Access ----------

function AccessGlance({ member }: { member: OfficeMember }) {
  const grant = member.permission_grant ?? [];
  const revoke = member.permission_revoke ?? [];
  const add = member.prima_add ?? [];
  const hide = member.prima_hide ?? [];
  const docs = member.docs_screens ?? [];
  const g = member.library_grants;
  const extraLibrary = !!g && (g.units === 'all' || g.units.length > 0 || g.companies === 'all' || g.companies.length > 0 || g.departments.length > 0);
  const owner = member.role === 'owner';
  return (
    <Card title="At a glance" sub="What they may open and do.">
      <div className="mpa-groups">
        <div className="mpa-group">
          <span className="mpa-title">Agentic Office</span>
          <span className="mpa-chips">
            {member.access === 'prima_only' && !owner ? <Chip tone="neutral">No office: Prima only</Chip> : <Chip tone="info">{roleLabel(member.role)}</Chip>}
            {member.custom_role_name && <Chip tone="info">{member.prima_post ? `Post: ${member.custom_role_name}` : `Custom: ${member.custom_role_name}`}</Chip>}
            {grant.length > 0 && <Chip tone="ok">{`+${grant.length} permissions`}</Chip>}
            {revoke.length > 0 && <Chip tone="warn">{`−${revoke.length} permissions`}</Chip>}
            {!grant.length && !revoke.length && !owner && <Chip tone="neutral">As their role</Chip>}
            {owner && <Chip tone="ok">Everything</Chip>}
          </span>
        </div>
        <div className="mpa-group">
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
        </div>
        <div className="mpa-group">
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
        </div>
      </div>
    </Card>
  );
}

/** Their office permissions in plain words, area by area: what their role gives, and what was added or taken away. */
function OfficePermissions({ member }: { member: OfficeMember }) {
  const q = useLoad(() => office.memberPermissions(member.user_id), [member.user_id]);
  if (q.loading && !q.data) return <Loading what="their office permissions" />;
  if (!q.data)
    return (
      <Card title="Agentic Office permissions">
        <p className="small muted">{q.error ?? 'Their permissions could not be loaded.'}</p>
      </Card>
    );
  const d = q.data;
  const has = new Set(d.effective);
  const added = new Set(d.grant);
  const taken = new Set(d.revoke);
  const rows = AREAS.map((a) => {
    const on = a.perms.filter((x) => has.has(x));
    const plus = a.perms.some((x) => added.has(x));
    const minus = a.perms.some((x) => taken.has(x));
    return { a, level: on.length === 0 ? 'none' : on.length === a.perms.length ? 'all' : 'some', plus, minus };
  });
  return (
    <Card title="Agentic Office permissions" sub={d.owner ? 'An owner: everything, always.' : `From their office level (${roleLabel(d.role)}), with their own changes.`}>
      {member.access === 'prima_only' && member.role !== 'owner' && (
        <p className="notice" data-tone="info">
          Prima only: they do not open the office, so these apply only to what the office does for them in Prima.
        </p>
      )}
      {SECTIONS.map((s) => {
        const inSection = rows.filter((r) => r.a.section === s);
        if (!inSection.length) return null;
        return (
          <div key={s} className="mpv-perm-section">
            <h3 className="mpv-perm-title">{s}</h3>
            <ul className="mpv-perms">
              {inSection.map((r) => (
                <li key={r.a.key} className="mpv-perm" data-level={r.level}>
                  <span className="mpv-perm-main">
                    <b>{r.a.label}</b>
                    <small className="muted">{r.a.hint}</small>
                  </span>
                  <span className="mpv-perm-chips">
                    <Chip tone={r.level === 'all' ? 'ok' : r.level === 'some' ? 'info' : 'neutral'}>{r.level === 'all' ? 'Yes' : r.level === 'some' ? 'Part' : 'No'}</Chip>
                    {r.plus && <Chip tone="ok">Added for them</Chip>}
                    {r.minus && <Chip tone="warn">Taken away</Chip>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <KeptIn>Office levels and their permissions are kept in the office (Settings, Roles and access); posts that give them are set in Prima.</KeptIn>
    </Card>
  );
}

/** What Prima really opens for them, by Prima's own menu rule (the office asks Prima). */
function PrimaOpens({ member }: { member: OfficeMember }) {
  const q = useLoad(() => office.memberPrima(member.user_id), [member.user_id]);
  if (q.loading && !q.data) return <Loading what="what Prima opens for them" />;
  const d = q.data;
  if (!d)
    return (
      <Card title="Prima">
        <p className="small muted">{q.error ?? 'Prima could not say.'}</p>
      </Card>
    );
  if (!d.enabled)
    return (
      <Card title="Prima">
        <p className="small muted">Prima is not set up here.</p>
      </Card>
    );
  const e = d.effective;
  return (
    <Card title="Prima" sub={d.role_label ? `Prima role: ${d.role_label}` : 'No Prima role yet'}>
      <Facts
        items={[
          ['Prima role', plain(d.role_label)],
          ['Where it is set', plain(d.where)],
          ['Their Prima record', plain(d.record)],
          ['Prima department', dash(e?.department ? DEPARTMENT_LABELS[e.department] ?? e.department : null)],
          ['Screens', member.role === 'owner' ? 'All of Prima' : member.prima_modules == null ? 'All their Prima role allows' : `${member.prima_modules.length} chosen`],
        ]}
      />
      {e && e.screens.length > 0 && (
        <>
          <h3 className="mpv-perm-title">{`What Prima opens for them (${e.screens.length})`}</h3>
          <div className="mpv-chips">
            {e.screens.map((s) => (
              <Chip key={s.id} tone="neutral">
                {s.title}
              </Chip>
            ))}
          </div>
        </>
      )}
      {e && e.company_access.length > 0 && (
        <>
          <h3 className="mpv-perm-title">Companies they see in Prima</h3>
          <div className="mpv-chips">
            {e.company_access.map((c) => (
              <Chip key={c.id} tone="neutral">
                {c.title}
              </Chip>
            ))}
          </div>
        </>
      )}
      {e?.how === 'refused' && <p className="notice" data-tone="warn">Prima refuses this account at the moment; Prima says why on its own Accounts and access screen.</p>}
      <KeptIn>Prima roles, posts and screens are changed in Prima (Accounts and access, Staff posts).</KeptIn>
    </Card>
  );
}

interface LibraryEntryData {
  library_scope: 'company' | 'department';
  unit_hod: boolean;
  uploads_for_others: boolean;
  all_units: boolean;
  all_companies: boolean;
  units: { key: string; label: string; branch_name: string; given: boolean; by_role: boolean }[];
  companies: { id: string; name: string; given: boolean; by_role: boolean }[];
}

/** Their Library, Forms and AI reports, and which Library units and companies they reach (and why). */
function LibraryView({ member }: { member: OfficeMember }) {
  const q = useLoad(() => officeFetch<LibraryEntryData>('GET', `/api/members/${encodeURIComponent(member.user_id)}/library-entry`), [member.user_id]);
  const docs = member.docs_screens ?? [];
  const owner = member.role === 'owner';
  const d = q.data;
  const units = d?.units.filter((u) => u.given || u.by_role) ?? [];
  const comps = d?.companies.filter((c) => c.given || c.by_role) ?? [];
  return (
    <Card title="Library, forms and reports">
      <div className="mpv-chips">
        {(['library', 'forms', 'aireports'] as const).map((x) => (
          <Chip key={x} tone={docs.includes(x) || owner ? 'ok' : 'neutral'}>
            {`${DOCS_TEXT[x]}: ${docs.includes(x) || owner ? 'on' : 'off'}`}
          </Chip>
        ))}
      </div>
      {q.loading && !d ? (
        <Loading what="their Library reach" />
      ) : !d ? (
        <p className="small muted">{q.error ?? 'Their Library reach could not be loaded.'}</p>
      ) : (
        <>
          <Facts
            items={[
              ['Files they read', d.library_scope === 'department' ? 'Their own department’s' : 'Their company’s'],
              ['Unit HOD', d.unit_hod ? 'Yes: their ticked units only' : 'No'],
              ['Uploads for other companies', d.uploads_for_others ? 'Yes' : 'No'],
            ]}
          />
          <h3 className="mpv-perm-title">Library units</h3>
          {d.all_units ? (
            <p className="small">Every unit.</p>
          ) : units.length ? (
            <div className="mpv-chips">
              {units.map((u) => (
                <Chip key={`${u.key}-${u.branch_name}`} tone={u.given ? 'ok' : 'neutral'}>
                  {`${u.label} · ${u.branch_name}${u.given ? '' : ' (by their role)'}`}
                </Chip>
              ))}
            </div>
          ) : (
            <p className="small muted">None.</p>
          )}
          <h3 className="mpv-perm-title">Companies in the Library</h3>
          {d.all_companies ? (
            <p className="small">Every company.</p>
          ) : comps.length ? (
            <div className="mpv-chips">
              {comps.map((c) => (
                <Chip key={c.id} tone={c.given ? 'ok' : 'neutral'}>
                  {`${c.name}${c.given ? '' : ' (their own)'}`}
                </Chip>
              ))}
            </div>
          ) : (
            <p className="small muted">None.</p>
          )}
        </>
      )}
      <KeptIn>Who has the Library, Forms and AI reports follows their access as it was given; it is not changed here.</KeptIn>
    </Card>
  );
}

// ---------- Sign-in and emails ----------

const TENANT: Record<string, string> = { personal: 'Personal Microsoft account', organization: 'Work or school account', '': '' };

function SigninEmails({ member }: { member: OfficeMember }) {
  const q = useLoad(() => usage.microsoft(member.user_id), [member.user_id]);
  const d = q.data;
  return (
    <>
      <Card title="How they sign in">
        <Facts
          items={[
            ['Sign-in email', plain(member.email)],
            ['Signs in with Microsoft', d ? (d.signin_linked ? `Yes${d.signin_tenant ? ` (${TENANT[d.signin_tenant]})` : ''}` : 'No') : member.microsoft ? 'Yes' : 'No'],
            ['Microsoft account used to sign in', plain(d?.signin_email)],
            ['Work mailbox (Microsoft 365 page)', plain(d?.work_email ?? member.work_email)],
            ['Last sign-in', when(member.last_login_at)],
          ]}
        />
      </Card>
      <Card title="Microsoft 365 accounts bound to them" flush>
        {q.loading && !d ? (
          <Loading what="their Microsoft 365 accounts" />
        ) : !d ? (
          <p className="small muted" style={{ padding: 16 }}>
            {q.error ?? 'Their Microsoft 365 accounts could not be loaded.'}
          </p>
        ) : !d.accounts.length ? (
          <p className="small muted" style={{ padding: 16 }}>
            None connected.
          </p>
        ) : (
          <ul className="oa-list">
            {d.accounts.map((a: MsAccount) => (
              <li key={a.id} className="oa-list-row">
                <span className="oa-list-main">
                  <b data-no-translate>{a.email}</b>
                  <small className="muted">
                    {[a.display_name, a.label, TENANT[a.tenant], a.kind === 'personal' ? 'Personal email' : 'Company email'].filter(Boolean).join(' · ')}
                  </small>
                  {a.last_error && <small className="muted">{`Stopped: ${a.last_error}`}</small>}
                </span>
                <span className="mpv-perm-chips">
                  {a.main && <Chip tone="info">Main</Chip>}
                  {a.signs_in && <Chip tone="ok">Signs in</Chip>}
                  <Chip tone={a.status === 'active' ? 'ok' : 'warn'}>{a.status === 'active' ? 'Connected' : a.status}</Chip>
                  {a.connected_at && <small className="muted">{`Since ${dateLabel(a.connected_at)}`}</small>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <KeptIn>Each person connects or removes their own Microsoft 365 accounts on their Microsoft 365 page.</KeptIn>
    </>
  );
}
