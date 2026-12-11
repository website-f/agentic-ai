import {
  BookOpenTextIcon,
  BooksIcon,
  BriefcaseIcon,
  CalendarCheckIcon,
  FileTextIcon,
  IdentificationBadgeIcon,
  SquaresFourIcon,
  UsersThreeIcon,
  CalendarPlusIcon,
  ClockIcon,
  FingerprintIcon,
  FolderOpenIcon,
  ListChecksIcon,
  ReceiptIcon,
  TreeStructureIcon,
  WalletIcon,
} from '@phosphor-icons/react';
import { Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { jaOwns } from '@prima/core';
import { api, type MyDuty as Duty } from '../api';
import { structure } from '../api/structure';
import { useApp } from '../App';
import { Help } from '../help';
import { Avatar, Card } from '../kit';
import { myName } from '../office-access';
import { SopHelp } from '../sop/SopHelp';
import { Chip, dateLabel, useLoad } from '../ui';
import { WarrantyClaimsSection } from './Warranty';
import { BenefitsTab, HoursTab, LeaveTab, TrainingTab, WarningsTab, WorkTab } from './People';
import { SocsoTab } from './Socso';
import { MyItemsPanel } from './MyItems';
import { PoliciesPanel } from './HrDevelop';
import { MyOfficeName } from './office/MyOfficeName';
import { MyClockRecordsTab, MyContributionsTab, MyPayslipsTab, PayslipReady } from './my-hr/MyHr';
import { MyRequestsTab } from './MyOverview';
import { MyPlaceView } from './OrgMyPlace';
import '../styles/selfservice.css';
import '../styles/me.css';

/**
 * P185d (Fitri, 11 Dec 2026: "the my detail page the UI is not nice ... i [want to] see my directory like to apply leave
 * and so on ... fully user friendly, generous spacious"): My details for office staff as one personal hub. A header with
 * who I am and the things I come for (Apply for leave, Clock in, Make a claim, My payslips), a section bar that stays in
 * view, then one card per part of my record, in order: My organisation, Leave, Pay, Attendance, My requests, Papers and
 * records, My data. Same calls, same data and the same rights as the P181 tabs it replaces: each part draws the same
 * component the tab drew, and every #mine/<tab> link still opens its part (the SOP guide links leave and warnings).
 */

/** The parts of My details a link can open (#mine/<tab>). */
export type HubTab =
  | 'work'
  | 'training'
  | 'hours'
  | 'leave'
  | 'socso'
  | 'warnings'
  | 'benefits'
  | 'payslips'
  | 'contributions'
  | 'clockins'
  | 'org'
  | 'requests';

type SectionId = 'org' | 'leave' | 'pay' | 'att' | 'req' | 'more' | 'data' | 'go' | 'rec';
type PayPart = 'payslips' | 'contributions';
type MorePart = 'work' | 'training' | 'hours' | 'socso' | 'warnings' | 'benefits';
const MORE_PARTS: MorePart[] = ['work', 'training', 'hours', 'socso', 'warnings', 'benefits'];

const inOffice = (api as { office?: boolean }).office === true;

/** Which part of the page a link's tab opens. */
function sectionOf(tab: string): SectionId | null {
  if (tab === 'org') return 'org';
  if (tab === 'leave' || tab === 'apply-leave') return 'leave';
  if (tab === 'payslips' || tab === 'contributions') return 'pay';
  if (tab === 'clockins') return 'att';
  if (tab === 'requests') return 'req';
  if ((MORE_PARTS as string[]).includes(tab)) return 'more';
  return null;
}

/** Bring a part of the page into view under the top bar and the section bar (their height is the scroll margin). */
function scrollToSection(id: SectionId, smooth = true) {
  const go = () => document.getElementById(`md-${id}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  window.setTimeout(go, 80);
  // Opened from a link: the parts above it are still loading (payslips, clock-ins) and push it down; settle once more.
  if (!smooth) window.setTimeout(go, 900);
}

/** Whether a wrapper has anything drawn in it (a panel that hides itself when it has nothing to show). */
function useFilled(ref: RefObject<HTMLElement>): boolean {
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setFilled(el.childElementCount > 0);
    check();
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, [ref]);
  return filled;
}

export function MyDetailsHub({ d, reload, myData }: { d: Duty; reload: () => void; myData?: ReactNode }) {
  const { me, go, canOpen, route } = useApp();
  const officeAccount = me?.user.id.startsWith('u-off-') ?? false;
  const person = d.profile.person;
  // The office's My place (P181i): who I report to, my post and department. Only inside the office, as before.
  const place = useLoad(() => (inOffice ? structure.me().catch(() => null) : Promise.resolve(null)), []);
  const boss = place.data?.chain[0] ?? null;
  const post = place.data?.position?.title ?? place.data?.me.position_title ?? place.data?.me.job_title ?? d.person.jobTitle ?? null;
  const dept = place.data?.me.department_name ?? null;
  const canAskLeave = d.profile.access.requestLeave;
  const bal = d.profile.leave.balances;

  const [askLeave, setAskLeave] = useState(0);
  const [pay, setPay] = useState<PayPart>('payslips');
  const [more, setMore] = useState<MorePart>('work');
  const [showPlace, setShowPlace] = useState(false);

  const open = (tab: string, smooth = true) => {
    const s = sectionOf(tab);
    if (!s) return;
    if (tab === 'apply-leave') setAskLeave((n) => n + 1);
    if (tab === 'payslips' || tab === 'contributions') setPay(tab);
    if ((MORE_PARTS as string[]).includes(tab)) setMore(tab as MorePart);
    if (tab === 'org') setShowPlace(true);
    scrollToSection(s, smooth);
  };
  const applyLeave = () => open('apply-leave');

  // A link (#mine/leave from the SOP guide, #mine/apply-leave from Home, #mine/payslips ...) opens its part.
  useEffect(() => {
    if (route?.tab) open(route.tab, false);
    else window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const dataRef = useRef<HTMLDivElement>(null);
  const hasData = useFilled(dataRef);

  const sections: { id: SectionId; label: string }[] = [
    { id: 'org', label: 'Organisation' },
    { id: 'leave', label: 'Leave' },
    { id: 'pay', label: 'Pay' },
    { id: 'att', label: 'Attendance' },
    { id: 'req', label: 'Requests' },
    { id: 'more', label: 'Papers and records' },
    ...(hasData ? [{ id: 'data' as SectionId, label: 'My data' }] : []),
  ];

  const quick: { key: string; label: string; icon: ReactNode; run: () => void; primary?: boolean }[] = [
    ...(canAskLeave
      ? [
          {
            key: 'leave',
            label: 'Apply for leave',
            icon: <CalendarPlusIcon size={20} aria-hidden="true" />,
            run: applyLeave,
            primary: true,
          },
        ]
      : []),
    ...(canOpen?.('clock')
      ? [{ key: 'clock', label: 'Clock in or out', icon: <ClockIcon size={20} aria-hidden="true" />, run: () => go({ view: 'clock' }) }]
      : []),
    ...(canOpen?.('claims')
      ? [
          {
            key: 'claims',
            label: 'Make a claim',
            icon: <WalletIcon size={20} aria-hidden="true" />,
            run: () => go({ view: 'claims', tab: 'mine' }),
          },
        ]
      : []),
    { key: 'payslips', label: 'My payslips', icon: <ReceiptIcon size={20} aria-hidden="true" />, run: () => open('payslips') },
  ];

  const signedInAs = myName(me);
  const roleLine = [post, d.person.companyName, dept].filter(Boolean).join(' · ');

  return (
    <div className="page ss md">
      <header className="md-hero">
        <div className="md-id">
          <Avatar name={d.person.name} size={64} />
          <div className="md-id-text">
            <span className="md-kicker">My details</span>
            <h1 data-no-translate>{d.person.name}</h1>
            {roleLine && (
              <p className="md-role" data-no-translate>
                {roleLine}
              </p>
            )}
          </div>
          <div className="md-hero-help">
            <SopHelp id="hr-staff-leave" label="How leave works" />
          </div>
        </div>
        <dl className="md-meta">
          <div>
            <dt>Staff no.</dt>
            <dd className="num" data-no-translate>
              {d.person.staffNo || '—'}
            </dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd className="num" data-no-translate>
              {person.phone || '—'}
            </dd>
          </div>
          <div>
            <dt>Joined</dt>
            <dd>{person.hiredOn ? dateLabel(person.hiredOn) : '—'}</dd>
          </div>
          {signedInAs !== d.person.name && (
            <div>
              <dt>Signed in as</dt>
              <dd data-no-translate>{signedInAs}</dd>
            </div>
          )}
        </dl>
        {!person.phone && <p className="md-hint">HR has not added your phone number yet. Ask HR to add it to your staff record.</p>}
        <nav className="md-quick" aria-label="Quick actions">
          {quick.map((q) => (
            <button key={q.key} type="button" className="md-quick-btn" data-primary={q.primary || undefined} onClick={q.run}>
              {q.icon}
              <span>{q.label}</span>
            </button>
          ))}
        </nav>
      </header>

      <SectionBar sections={sections} />

      {(d.reminders.length > 0 || officeAccount) && (
        <div className="md-stack">
          {d.reminders.length > 0 && (
            <Card title="Reminders" flush>
              <ul className="ss-rows">
                {d.reminders.map((r, i) => (
                  <li key={i} className="ss-row" data-tone={r.tone === 'crit' ? 'crit' : r.tone === 'warn' ? 'warn' : undefined}>
                    <span className="ss-row-main">{r.text}</span>
                    <Chip tone={r.tone}>{r.tone === 'crit' ? 'Now' : r.tone === 'warn' ? 'Soon' : 'Note'}</Chip>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {officeAccount && <MyOfficeName />}
        </div>
      )}
      <PayslipReady onOpen={() => open('payslips')} />
      <PoliciesPanel briefing />

      <Section
        id="org"
        icon={<TreeStructureIcon size={22} aria-hidden="true" />}
        title="My organisation"
        sub="Where you sit: your company, department, post and who you report to."
        actions={
          <button type="button" className="btn btn-sm" aria-expanded={showPlace} onClick={() => setShowPlace((v) => !v)}>
            {showPlace ? 'Hide my place' : 'See my place'}
          </button>
        }
      >
        <dl className="md-facts">
          <div>
            <dt>Company</dt>
            <dd data-no-translate>{d.person.companyName || '—'}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd data-no-translate>{dept || '—'}</dd>
          </div>
          <div>
            <dt>Post</dt>
            <dd data-no-translate>{post || '—'}</dd>
          </div>
          <div>
            <dt>Reports to</dt>
            <dd data-no-translate>
              {boss ? `${boss.name}${boss.position_title || boss.job_title ? ` (${boss.position_title ?? boss.job_title})` : ''}` : '—'}
            </dd>
          </div>
        </dl>
        {!place.loading && !boss && (
          <p className="md-hint">Nobody is set above you yet. Your head or HR sets your reporting line on the org chart.</p>
        )}
        {showPlace && (
          <div className="md-inset">
            <MyPlaceView />
          </div>
        )}
      </Section>

      <Section
        id="leave"
        icon={<CalendarCheckIcon size={22} aria-hidden="true" />}
        title="Leave"
        sub="What you have left this year, and every leave request with where it stands."
        actions={
          canAskLeave ? (
            <button type="button" className="btn btn-primary" onClick={applyLeave}>
              <CalendarPlusIcon size={18} aria-hidden="true" /> <span>Apply for leave</span>
            </button>
          ) : null
        }
      >
        {bal.annual.entitled === 0 && (
          <p className="md-hint">HR has not set your leave entitlement yet. Ask HR to check your staff record.</p>
        )}
        <LeaveTab key={`leave-${askLeave}`} d={d.profile} personId={d.person.id} self startAsking={askLeave > 0} askInHead />
      </Section>

      <Section
        id="pay"
        icon={<ReceiptIcon size={22} aria-hidden="true" />}
        title="Pay"
        sub="Your payslips, and the EPF, SOCSO, EIS and tax paid for you each month."
      >
        <div className="seg md-seg" role="group" aria-label="Pay">
          <button type="button" aria-pressed={pay === 'payslips'} onClick={() => setPay('payslips')}>
            Payslips
          </button>
          <button type="button" aria-pressed={pay === 'contributions'} onClick={() => setPay('contributions')}>
            Contributions
          </button>
        </div>
        {pay === 'payslips' ? <MyPayslipsTab /> : <MyContributionsTab />}
      </Section>

      <Section
        id="att"
        icon={<FingerprintIcon size={22} aria-hidden="true" />}
        title="Attendance"
        sub="Your clock-in and clock-out records by day, with the hours worked."
        actions={
          canOpen?.('clock') ? (
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'clock' })}>
              <ClockIcon size={16} aria-hidden="true" /> <span>Clock in or out</span>
            </button>
          ) : null
        }
      >
        <MyClockRecordsTab />
      </Section>

      <Section
        id="req"
        icon={<ListChecksIcon size={22} aria-hidden="true" />}
        title="My requests"
        sub="Everything you have asked for, and where each one stands."
      >
        <MyRequestsTab d={d} onApplyLeave={applyLeave} />
      </Section>

      <Section
        id="more"
        icon={<FolderOpenIcon size={22} aria-hidden="true" />}
        title="Papers and records"
        sub="Your papers, training, hours, SOCSO, warnings and benefits on your HR record."
      >
        <div className="seg md-seg" role="group" aria-label="Papers and records">
          {(
            [
              ['work', 'Papers'],
              ['training', 'Training'],
              ['hours', jaOwns('payroll') ? 'Hours' : 'Hours and pay'],
              ['socso', 'SOCSO'],
              ['warnings', 'Warnings'],
              ['benefits', 'Benefits'],
            ] as [MorePart, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={more === k} onClick={() => setMore(k)}>
              {label}
            </button>
          ))}
        </div>
        {more === 'work' && <WorkTab data={d.profile} />}
        {more === 'training' && <TrainingTab d={d.profile} />}
        {more === 'hours' && <HoursTab d={d.profile} self />}
        {more === 'socso' && <SocsoTab d={d.profile} personId={d.person.id} />}
        {more === 'warnings' && <WarningsTab d={d.profile} self onChange={reload} />}
        {more === 'benefits' && <BenefitsTab d={d.profile} self />}
      </Section>

      <div className="md-stack md-items">
        <MyItemsPanel />
        <WarrantyClaimsSection source="stock" hideWhenEmpty />
      </div>

      {/* D2 (Fauzan, 23 Nov 2026): the PDPA ask, drawn by App.tsx; it hides itself where the PDPA module is off. */}
      <div id="md-data" className="md-data" ref={dataRef}>
        {/* Its own boundary: the panel's code arriving later does not blank the whole page. */}
        <Suspense fallback={null}>{myData}</Suspense>
      </div>

      <Help className="ss-note">
        Your own record: payslips, contributions and clock-in records are here. To ask for leave, press Apply for leave; you clock in and
        out on the Clock screen.
      </Help>
    </div>
  );
}

function Section({
  id,
  icon,
  title,
  sub,
  actions,
  children,
}: {
  id: SectionId;
  icon: ReactNode;
  title: string;
  sub: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={`md-${id}`} className="md-sec" aria-labelledby={`md-${id}-h`}>
      <header className="md-sec-head">
        <span className="md-sec-icon" aria-hidden="true">
          {icon}
        </span>
        <div className="md-sec-title">
          <h2 id={`md-${id}-h`}>{title}</h2>
          <p>{sub}</p>
        </div>
        {actions && <div className="md-sec-actions">{actions}</div>}
      </header>
      <div className="md-sec-body">{children}</div>
    </section>
  );
}

/**
 * The section bar: stays under the top bar while the page scrolls, marks the part in view and jumps to a part. Its top
 * follows the top bar's real height (one row on a phone, more on a computer with the test band).
 */
function SectionBar({ sections }: { sections: { id: SectionId; label: string }[] }) {
  const [active, setActive] = useState<SectionId>(sections[0].id);
  const bar = useRef<HTMLElement>(null);
  const ids = sections.map((s) => s.id).join(',');

  useEffect(() => {
    const top = document.querySelector('.topbar') as HTMLElement | null;
    const page = bar.current?.closest('.md') as HTMLElement | null;
    if (!page) return;
    const set = () => {
      const sticky = top && getComputedStyle(top).position === 'sticky' ? top.getBoundingClientRect().height : 0;
      page.style.setProperty('--md-top', `${Math.round(sticky)}px`);
    };
    set();
    const ro = top ? new ResizeObserver(set) : null;
    if (top) ro?.observe(top);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => {
    let frame = 0;
    const spy = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const line = (bar.current?.getBoundingClientRect().bottom ?? 0) + 24;
        let cur = sections[0].id;
        for (const s of sections) {
          const el = document.getElementById(`md-${s.id}`);
          if (el && el.getBoundingClientRect().top <= line) cur = s.id;
        }
        // At the very bottom the last part counts as in view, even when it is too short to reach the line.
        const doc = document.scrollingElement;
        if (doc && doc.scrollTop + window.innerHeight >= doc.scrollHeight - 4) cur = sections[sections.length - 1].id;
        setActive(cur);
      });
    };
    spy();
    document.addEventListener('scroll', spy, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', spy, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // On a phone the bar scrolls sideways: keep the marked part in view.
  useEffect(() => {
    const strip = bar.current?.querySelector('.md-nav-in') as HTMLElement | null;
    const chip = strip?.querySelector(`[data-id="${active}"]`) as HTMLElement | null;
    if (strip && chip && strip.scrollWidth > strip.clientWidth)
      strip.scrollTo({ left: Math.max(0, chip.offsetLeft - 16), behavior: 'smooth' });
  }, [active]);

  return (
    <nav className="md-nav" ref={bar} aria-label="My details sections">
      <div className="md-nav-in">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            data-id={s.id}
            aria-current={active === s.id ? 'true' : undefined}
            onClick={() => {
              setActive(s.id);
              scrollToSection(s.id);
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

const ROLE_NAME: Record<string, string> = {
  director: 'Group leadership',
  pwvsb_officer: 'PWVSB',
  company_manager: 'Company Manager',
  admin_exec: 'Admin Executive',
  supervisor: 'Supervisor',
  site_device: 'Site device',
  guard: 'Guard',
};

/** Screens a sign-in without a staff record most often opens from My details; each shows only where it may open. */
const SHORTCUTS: { view: string; tab?: string; label: string; icon: ReactNode }[] = [
  { view: 'work', label: 'My work', icon: <BriefcaseIcon size={20} aria-hidden="true" /> },
  { view: 'requests', label: 'Requests', icon: <ListChecksIcon size={20} aria-hidden="true" /> },
  { view: 'library', label: 'Library', icon: <BooksIcon size={20} aria-hidden="true" /> },
  { view: 'forms', label: 'Forms', icon: <FileTextIcon size={20} aria-hidden="true" /> },
  { view: 'orgchart', label: 'Org chart', icon: <TreeStructureIcon size={20} aria-hidden="true" /> },
  { view: 'posts', label: 'Staff posts', icon: <IdentificationBadgeIcon size={20} aria-hidden="true" /> },
  { view: 'hr', label: 'HR monitor', icon: <UsersThreeIcon size={20} aria-hidden="true" /> },
  { view: 'claims', tab: 'mine', label: 'Claims', icon: <WalletIcon size={20} aria-hidden="true" /> },
  { view: 'sop', label: 'How things work', icon: <BookOpenTextIcon size={20} aria-hidden="true" /> },
];

/**
 * P186 (Fitri, 11 Dec 2026: "why my details like this? i am system dev"): My details for a sign-in with no HR staff
 * record (the developer, admins, consultants, the board). Leave, payslips and clock-ins live on a staff record, so this
 * page shows what the account itself is: who, which access, where it sits, and the screens it opens. A full-access
 * account is told plainly it is not on the staff list (nothing to ask HR); anyone else gets the steps to be linked.
 */
export function MyDetailsNoRecord({ myData }: { myData?: ReactNode }) {
  const { me, go, canOpen } = useApp();
  const name = myName(me) || me.user.name;
  const full = me.user.role === 'director' && me.user.opsTier === 'ceo';
  const place = useLoad(() => (inOffice ? structure.me().catch(() => null) : Promise.resolve(null)), []);
  const post = place.data?.position?.title ?? place.data?.me.position_title ?? place.data?.me.job_title ?? null;
  const dept = place.data?.me.department_name ?? null;
  const boss = place.data?.chain[0] ?? null;
  const access = full ? 'Full access, the same as the CEO' : me.user.title || ROLE_NAME[me.user.role] || me.user.role;
  const companies = me.user.companyIds.length;
  const [showPlace, setShowPlace] = useState(false);
  const dataRef = useRef<HTMLDivElement>(null);
  const hasData = useFilled(dataRef);
  const shortcuts = SHORTCUTS.filter((s) => canOpen?.(s.view as never));

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const sections: { id: SectionId; label: string }[] = [
    { id: 'go', label: 'My screens' },
    ...(inOffice ? [{ id: 'org' as SectionId, label: 'Organisation' }] : []),
    { id: 'rec', label: 'Leave and pay' },
    ...(hasData ? [{ id: 'data' as SectionId, label: 'My data' }] : []),
  ];

  return (
    <div className="page ss md">
      <header className="md-hero">
        <div className="md-id">
          <Avatar name={name} size={64} />
          <div className="md-id-text">
            <span className="md-kicker">My details</span>
            <h1 data-no-translate>{name}</h1>
            <p className="md-role">{[post, dept].filter(Boolean).join(' · ') || me.user.title || (full ? 'Group leadership' : access)}</p>
          </div>
        </div>
        <dl className="md-meta">
          <div>
            <dt>Access</dt>
            <dd>{access}</dd>
          </div>
          <div>
            <dt>Companies</dt>
            <dd className="num">{full ? 'Every company' : companies || '—'}</dd>
          </div>
          <div>
            <dt>Staff record</dt>
            <dd>{full ? 'Not on the staff list' : 'Not linked yet'}</dd>
          </div>
        </dl>
      </header>

      {sections.length > 1 && <SectionBar sections={sections} />}

      <Section
        id="go"
        icon={<SquaresFourIcon size={22} aria-hidden="true" />}
        title="My screens"
        sub="The screens your access opens, one press away."
      >
        {shortcuts.length ? (
          <div className="md-shortcuts">
            {shortcuts.map((q) => (
              <button key={q.view} type="button" className="md-quick-btn" onClick={() => go({ view: q.view as never, tab: q.tab })}>
                {q.icon}
                <span>{q.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="md-hint">Everything you can open is in the menu on the left.</p>
        )}
      </Section>

      {inOffice && (
        <Section
          id="org"
          icon={<TreeStructureIcon size={22} aria-hidden="true" />}
          title="My organisation"
          sub="Your post, department and who you report to."
          actions={
            <button type="button" className="btn btn-sm" aria-expanded={showPlace} onClick={() => setShowPlace((v) => !v)}>
              {showPlace ? 'Hide my place' : 'See my place'}
            </button>
          }
        >
          <dl className="md-facts">
            <div>
              <dt>Post</dt>
              <dd data-no-translate>{post || '—'}</dd>
            </div>
            <div>
              <dt>Department</dt>
              <dd data-no-translate>{dept || '—'}</dd>
            </div>
            <div>
              <dt>Reports to</dt>
              <dd data-no-translate>{boss ? boss.name : '—'}</dd>
            </div>
          </dl>
          {!place.loading && !post && !boss && (
            <p className="md-hint">You have no post on the org chart yet. Staff posts sets one, and the org chart draws it.</p>
          )}
          {showPlace && (
            <div className="md-inset">
              <MyPlaceView />
            </div>
          )}
        </Section>
      )}

      <Section
        id="rec"
        icon={<CalendarCheckIcon size={22} aria-hidden="true" />}
        title="Leave, payslips and clock-ins"
        sub={full ? 'These belong to people on the HR staff list.' : 'These appear once your sign-in is linked to your staff record.'}
      >
        {full ? (
          <>
            <p className="md-text">
              Your account has full access but is not on the HR staff list, as for the developer, admins, consultants and the board. Leave,
              payslips, contributions and clock-in records are kept on a staff record, so there are none to show here. Nothing is missing
              from your access.
            </p>
            <details className="md-more">
              <summary>Should you be on the staff list?</summary>
              <LinkSteps />
            </details>
          </>
        ) : (
          <LinkSteps />
        )}
        {canOpen?.('sop') && (
          <div className="md-row">
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'sop', tab: 'hr-staff-leave' })}>
              How leave works
            </button>
          </div>
        )}
      </Section>

      <div id="md-data" className="md-data" ref={dataRef}>
        <Suspense fallback={null}>{myData}</Suspense>
      </div>
    </div>
  );
}

function LinkSteps() {
  return (
    <>
      <p className="md-text">
        Prima links a sign-in to its staff record by the email on the HR record, or by the full name when exactly one staff record has it.
      </p>
      <ol className="md-steps">
        <li>Check that your name in Members is your full name, as on your HR record (for example with bin or binti).</li>
        <li>Or ask HR to add the email you sign in with to your staff record (Other emails).</li>
        <li>Open Prima again. The link is made then, and this page shows Apply for leave and My payslips.</li>
      </ol>
    </>
  );
}
