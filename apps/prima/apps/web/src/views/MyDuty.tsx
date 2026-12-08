import { Help } from '../help';
import { useApp, useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
import {
  CalendarBlankIcon,
  CalendarPlusIcon,
  ClockIcon,
  FingerprintIcon,
  FootprintsIcon,
  IdentificationCardIcon,
  PiggyBankIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  UserMinusIcon,
  WalletIcon,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { WarrantyClaimsSection } from './Warranty';
import { jaOwns } from '@prima/core';
import { api, type MyDuty as Duty } from '../api';
import { Card, PageHead, Stat, Stats } from '../kit';
import { Chip, ErrorNotice, Loading, dateLabel, hhmm, useLoad, type Tone } from '../ui';
import { FLAG_LABEL } from './shared';
import { BenefitsTab, HoursTab, LeaveTab, TrainingTab, WarningsTab, WorkTab } from './People';
import { SocsoTab } from './Socso';
import { MyItemsPanel } from './MyItems';
import '../styles/selfservice.css';
import { MyGuardPayslips } from './GuardPay';
import { PoliciesPanel } from './HrDevelop';
import { MyOfficeName } from './office/MyOfficeName';
import { MyClockRecordsTab, MyContributionsTab, MyPayslipsTab, PayslipReady } from './my-hr/MyHr';
import { MyOverview, MyRequestsTab } from './MyOverview';
import { MyPlaceView } from './OrgMyPlace';

const PERSON_ROLE: Record<string, string> = {
  guard: 'Guard',
  supervisor: 'Officer',
  patrol_officer: 'Patrolling officer',
  office: 'Office staff',
};

type Tab = 'roster' | 'clock' | 'patrol' | 'me';
type MeTab =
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
// My HR (Fitri, 1 Dec 2026): office staff also see their payslips, contributions and clock-in records here. P181i: and
// their place in the organisation and every request of theirs with where it stands.
const HR_TABS: MeTab[] = ['payslips', 'contributions', 'clockins', 'org', 'requests'];
const ME_TABS: MeTab[] = ['work', 'training', 'hours', 'leave', 'socso', 'warnings', 'benefits', ...HR_TABS];

const CLOCK: Record<Duty['clockRecord'][number]['status'], { label: string; tone: Tone }> = {
  on_time: { label: 'On time', tone: 'ok' },
  late: { label: 'Late', tone: 'warn' },
  no_show: { label: 'Not attended', tone: 'crit' },
  on_duty: { label: 'On duty', tone: 'info' },
  awaiting: { label: 'Clock in now', tone: 'warn' },
};

const ROUND: Record<Duty['patrols'][number]['rounds'][number]['status'], { label: string; tone: Tone }> = {
  done: { label: 'Done', tone: 'ok' },
  partly: { label: 'Not finished', tone: 'warn' },
  colleague: { label: 'Done by colleague', tone: 'neutral' },
  missed: { label: 'Missed', tone: 'crit' },
  now: { label: 'In progress', tone: 'info' },
};

/** A date as a small calendar block: weekday over day of month. */
function DateBlock({ date, now }: { date: string; now?: boolean }) {
  const d = new Date(`${date}T00:00:00+08:00`);
  const wd = d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  return (
    <span className="ss-date" data-now={now ? '' : undefined} aria-hidden="true">
      <small>{wd}</small>
      <b>{Number(date.slice(8, 10))}</b>
    </span>
  );
}

/**
 * A guard's own sign-in (Fauzan, 25 Oct 2026): view only. Their details, reminders, roster, clock-in and clock-out
 * record, and patrol rounds done or missed. Nothing about any other guard or the company.
 */
/**
 * P176 (Fitri, 5 Dec 2026: "me as a user i dont see any apply leave, view my payslips ... add it at the sidebar under
 * home"): My details sits under Home for everyone. An office sign-in not yet linked to its staff record is told why
 * and what to do, instead of the screen being missing.
 */
export function MyDuty() {
  const { me } = useApp();
  if (!me.user.personId) return <NotLinked />;
  return <MyDutyLinked />;
}

function NotLinked() {
  const { go, canOpen } = useApp();
  return (
    <div className="page ss">
      <PageHead title="My details" sub="Your leave, payslips, contributions and clock-in records." />
      <Card title="Your sign-in is not linked to your staff record yet">
        <p className="ss-note-text">
          Prima keeps leave, payslips and clock-in records on your HR staff record. Your sign-in has not been matched to it yet: Prima links
          them by the email on your HR record, or by your full name when exactly one staff record has it.
        </p>
        <ol className="howto-list">
          <li>Check that your name in the office (Members) is your full name, as on your HR record (for example with bin or binti).</li>
          <li>Or ask HR to add the email you sign in with to your staff record (Other emails).</li>
          <li>Open Prima again: the link is made the next time you open it, and My details then shows Apply for leave and My payslips.</li>
        </ol>
        <p className="muted small">The CEO, Chairman and Vice Chairman have no staff record, so they have no My details.</p>
        {canOpen?.('sop') && (
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'sop', tab: 'hr-staff-leave' })}>
            How leave works
          </button>
        )}
      </Card>
    </div>
  );
}

/** P176: the things staff come for, one tap each, at the top of My details. */
function QuickActions({ onLeave, onTab }: { onLeave: () => void; onTab: (t: MeTab) => void }) {
  const { go, canOpen } = useApp();
  const items: { key: string; label: string; sub: string; icon: JSX.Element; run: () => void; primary?: boolean }[] = [
    {
      key: 'leave',
      label: 'Apply for leave',
      sub: 'Annual, sick, emergency',
      icon: <CalendarPlusIcon size={22} aria-hidden="true" />,
      run: onLeave,
      primary: true,
    },
    {
      key: 'payslips',
      label: 'My payslips',
      sub: 'View and download',
      icon: <ReceiptIcon size={22} aria-hidden="true" />,
      run: () => onTab('payslips'),
    },
    {
      key: 'clockins',
      label: 'Clock-in records',
      sub: 'In, out, late',
      icon: <FingerprintIcon size={22} aria-hidden="true" />,
      run: () => onTab('clockins'),
    },
    {
      key: 'contributions',
      label: 'EPF, SOCSO, EIS',
      sub: 'My contributions',
      icon: <PiggyBankIcon size={22} aria-hidden="true" />,
      run: () => onTab('contributions'),
    },
    ...(canOpen?.('claims')
      ? [
          {
            key: 'claims',
            label: 'Claims',
            sub: 'Make a claim',
            icon: <WalletIcon size={22} aria-hidden="true" />,
            run: () => go({ view: 'claims' }),
          },
        ]
      : []),
    ...(canOpen?.('clock')
      ? [
          {
            key: 'clock',
            label: 'Clock in or out',
            sub: 'Today',
            icon: <ClockIcon size={22} aria-hidden="true" />,
            run: () => go({ view: 'clock' }),
          },
        ]
      : []),
    {
      key: 'papers',
      label: 'My papers',
      sub: 'IC, permits, documents',
      icon: <IdentificationCardIcon size={22} aria-hidden="true" />,
      run: () => onTab('work'),
    },
  ];
  return (
    <nav className="my-quick" aria-label="Shortcuts">
      {items.map((i) => (
        <button key={i.key} type="button" className="my-quick-btn" data-primary={i.primary || undefined} onClick={i.run}>
          <span className="my-quick-icon">{i.icon}</span>
          <span className="my-quick-text">
            <strong>{i.label}</strong>
            <span className="muted small">{i.sub}</span>
          </span>
        </button>
      ))}
    </nav>
  );
}

/** P176: after a shortcut, bring what it opened into view (the tabs sit below the shortcuts). */
const toMyTabs = () =>
  window.setTimeout(
    () => document.querySelector('[aria-label="My details sections"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    80,
  );

function MyDutyLinked() {
  const { data, error, reload } = useLoad(() => api.myDuty(), []);
  const [askLeave, setAskLeave] = useState(0);
  // Office and central staff have no roster or patrols here: they open straight on their details.
  const staff = data?.person.role === 'office';
  // P121: a link may open a tab (#mine/leave, from the SOP guide); a "My details" tab also opens My details for a guard.
  const { route, me } = useApp();
  // P141: an office account (Prima id u-off-…) changes the name the office shows on My details.
  const officeAccount = me?.user.id.startsWith('u-off-') ?? false;
  const [tab, setTab] = useRouteTab<Tab>('roster', ['roster', 'clock', 'patrol', 'me']);
  const [askedMeTab, setMeTab] = useRouteTab<MeTab>('work', ME_TABS);
  useEffect(() => {
    if (route?.tab && ME_TABS.includes(route.tab as MeTab)) setTab('me');
    // P176: #mine/apply-leave (Home's "Apply for leave") opens the leave form itself.
    if (route?.tab === 'apply-leave') {
      setTab('me');
      setMeTab('leave');
      setAskLeave((n) => n + 1);
    }
    if (route?.tab === 'apply-leave' || (route?.tab && HR_TABS.includes(route.tab as MeTab))) toMyTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  if (error)
    return (
      <div className="page ss">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page ss">
        <Loading what="your duty" />
      </div>
    );
  const d = data;
  const view: Tab = staff ? 'me' : tab;
  // Guards keep their screen as it was: their payslips are under it (MyGuardPayslips), not in My HR.
  const meTab: MeTab = !staff && HR_TABS.includes(askedMeTab) ? 'work' : askedMeTab;
  const late = d.clockRecord.filter((c) => c.status === 'late').length;
  const absent = d.clockRecord.filter((c) => c.status === 'no_show').length;
  const shift = d.onNow ? d.roster.find((r) => r.id === d.onNow?.id) : d.next ? d.roster.find((r) => r.id === d.next?.id) : undefined;
  return (
    <div className="page ss">
      <PageHead
        title={d.person.name}
        sub={
          <>
            {d.person.staffNo} · {d.person.jobTitle ?? PERSON_ROLE[d.person.role] ?? 'Guard'} · {d.person.companyName}
          </>
        }
        actions={<SopHelp id={staff ? 'hr-staff-leave' : 'ops-guard-leave'} label="How leave works" />}
      />

      {!staff && shift && (
        <div className="ss-hero" data-on={d.onNow ? '' : undefined}>
          <span className="ss-hero-icon" aria-hidden="true">
            <ShieldCheckIcon size={26} />
          </span>
          <div className="ss-hero-main">
            <span className="ss-hero-kicker">{d.onNow ? 'On duty now' : 'Next shift'}</span>
            <span className="ss-hero-title">
              {dateLabel(shift.date)} · {hhmm(shift.start)} to {hhmm(shift.end)}
            </span>
            <span className="ss-hero-sub">
              {shift.siteName} · {shift.postName}
              {shift.address ? ` · ${shift.address}` : ''}
            </span>
          </div>
          <div className="ss-hero-side">{d.onNow ? <Chip tone="info">Now</Chip> : <Chip tone="warn">Next</Chip>}</div>
        </div>
      )}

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

      <MyItemsPanel />
      <WarrantyClaimsSection source="stock" hideWhenEmpty />
      {!staff && <PoliciesPanel mine />}
      <PoliciesPanel briefing />

      {!staff && (
        <Stats>
          <Stat
            label="Shifts in next 14 days"
            value={d.roster.length}
            icon={<CalendarBlankIcon size={16} />}
            tone="info"
            onClick={() => setTab('roster')}
          />
          <Stat
            label="Late in last 30 days"
            value={late}
            tone={late ? 'warn' : 'ok'}
            icon={<ClockIcon size={16} />}
            onClick={() => setTab('clock')}
          />
          <Stat
            label="Not attended, 30 days"
            value={absent}
            tone={absent ? 'crit' : 'ok'}
            icon={<UserMinusIcon size={16} />}
            onClick={() => setTab('clock')}
          />
          <Stat
            label="Patrol rounds missed, 7 days"
            value={d.patrolSummary.missed}
            tone={d.patrolSummary.missed ? 'warn' : 'ok'}
            note={`${d.patrolSummary.done} done`}
            icon={<FootprintsIcon size={16} />}
            onClick={() => setTab('patrol')}
          />
        </Stats>
      )}

      {!staff && (
        <div className="tabbar ss-tabs" role="tablist" aria-label="My duty sections">
          {(
            [
              ['roster', 'Roster'],
              ['clock', 'Clock in and out'],
              ['patrol', 'Patrols'],
              ['me', 'My details'],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {view === 'roster' && (
        <Card title="My roster" sub="Published shifts, next 14 days" flush>
          <ul className="ss-rows">
            {d.roster.length === 0 && <li className="empty">No published shift in the next 14 days.</li>}
            {d.roster.map((r) => (
              <li key={r.id} className="ss-row ss-dated">
                <DateBlock date={r.date} now={r.id === d.onNow?.id} />
                <span className="ss-row-main">
                  <span className="ss-row-title ss-times">
                    {dateLabel(r.date)} · {hhmm(r.start)} to {hhmm(r.end)}
                  </span>
                  <span className="ss-meta">
                    {r.siteName} · {r.postName}
                  </span>
                  {r.address && <span className="ss-meta">{r.address}</span>}
                </span>
                <span>
                  {r.id === d.onNow?.id ? <Chip tone="info">Now</Chip> : r.id === d.next?.id ? <Chip tone="warn">Next</Chip> : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {view === 'clock' && (
        <Card title="Clock in and out" sub="Last 30 days" flush>
          <ul className="ss-rows">
            {d.clockRecord.length === 0 && <li className="empty">No shift in the last 30 days.</li>}
            {d.clockRecord.map((c) => (
              <li
                key={c.shiftId}
                className="ss-row ss-dated"
                data-tone={CLOCK[c.status].tone === 'crit' ? 'crit' : CLOCK[c.status].tone === 'warn' ? 'warn' : undefined}
              >
                <DateBlock date={c.date} />
                <span className="ss-row-main">
                  <span className="ss-row-title">
                    {dateLabel(c.date)} · {c.siteName}
                  </span>
                  <span className="ss-meta mono">
                    Shift {hhmm(c.start)}–{hhmm(c.end)} · in {c.clockIn ? hhmm(c.clockIn) : '--:--'} · out{' '}
                    {c.clockOut ? hhmm(c.clockOut) : '--:--'}
                  </span>
                  {c.flags.filter((f) => f !== 'LATE').length > 0 && (
                    <span className="ss-meta">
                      {c.flags
                        .filter((f) => f !== 'LATE')
                        .map((f) => FLAG_LABEL[f] ?? f)
                        .join(', ')}
                    </span>
                  )}
                </span>
                <Chip tone={CLOCK[c.status].tone}>{CLOCK[c.status].label}</Chip>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {view === 'patrol' && (
        <>
          {d.patrols.length === 0 && <div className="empty">No patrol shift in the last 7 days.</div>}
          {d.patrols.map((p) => (
            <Card
              key={p.shiftId}
              title={
                <>
                  {dateLabel(p.date)} · {p.siteName}
                </>
              }
              sub={`A round every ${p.intervalMin} minutes: tap every checkpoint`}
              actions={
                <Chip tone={p.missed ? 'warn' : 'ok'}>
                  {p.done} done{p.missed ? `, ${p.missed} missed` : ''}
                </Chip>
              }
              flush
            >
              <ul className="ss-rows">
                {p.rounds.map((r) => (
                  <li key={r.from} className="ss-row" data-tone={ROUND[r.status].tone === 'crit' ? 'crit' : undefined}>
                    <span className="ss-row-main">
                      <span className="mono small">
                        {hhmm(r.from)}–{hhmm(r.to)} · {r.tapped} of {r.total} checkpoints
                      </span>
                    </span>
                    <Chip tone={ROUND[r.status].tone}>{ROUND[r.status].label}</Chip>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}

      {view === 'me' && (
        <>
          {officeAccount && <MyOfficeName />}
          {staff && (
            <MyOverview
              d={d}
              onApplyLeave={() => {
                setAskLeave((n) => n + 1);
                setMeTab('leave');
                toMyTabs();
              }}
              onTab={(t) => {
                setMeTab(t);
                toMyTabs();
              }}
            />
          )}
          {staff && (
            <QuickActions
              onLeave={() => {
                setAskLeave((n) => n + 1);
                setMeTab('leave');
                toMyTabs();
              }}
              onTab={(t) => {
                setMeTab(t);
                toMyTabs();
              }}
            />
          )}
          {staff && <PayslipReady onOpen={() => setMeTab('payslips')} />}
          <div className="tabbar ss-tabs" role="tablist" aria-label="My details sections">
            {(
              [
                ...(staff
                  ? [
                      ['payslips', 'Payslips'],
                      ['contributions', 'Contributions'],
                      ['clockins', 'Clock-in records'],
                      ['leave', 'Leave'],
                      ['requests', 'My requests'],
                      ['org', 'My organisation'],
                    ]
                  : []),
                ['work', 'Papers'],
                ['training', 'Training'],
                ['hours', jaOwns('payroll') ? 'Hours' : 'Hours and pay'],
                ...(staff ? [] : [['leave', 'Leave']]),
                ['socso', 'SOCSO'],
                ['warnings', 'Warnings'],
                ['benefits', 'Benefits'],
              ] as [MeTab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={meTab === k} onClick={() => setMeTab(k)}>
                {label}
              </button>
            ))}
          </div>
          <Card>
            {meTab === 'work' && <WorkTab data={d.profile} />}
            {meTab === 'training' && <TrainingTab d={d.profile} />}
            {meTab === 'hours' && <HoursTab d={d.profile} self />}
            {meTab === 'leave' && (
              <LeaveTab key={`leave-${askLeave}`} d={d.profile} personId={d.person.id} self startAsking={askLeave > 0} />
            )}
            {meTab === 'socso' && <SocsoTab d={d.profile} personId={d.person.id} />}
            {meTab === 'warnings' && <WarningsTab d={d.profile} self onChange={reload} />}
            {meTab === 'benefits' && <BenefitsTab d={d.profile} self />}
            {staff && meTab === 'payslips' && <MyPayslipsTab />}
            {staff && meTab === 'contributions' && <MyContributionsTab />}
            {staff && meTab === 'clockins' && <MyClockRecordsTab />}
            {staff && meTab === 'org' && <MyPlaceView />}
            {staff && meTab === 'requests' && (
              <MyRequestsTab
                d={d}
                onApplyLeave={() => {
                  setAskLeave((n) => n + 1);
                  setMeTab('leave');
                }}
              />
            )}
          </Card>
        </>
      )}

      {/* Guard pay run (Fauzan, 5 Nov 2026): a guard's or officer's own payslips, once Prima pays them. */}
      {!staff && <MyGuardPayslips />}

      <Help className="ss-note">
        {staff
          ? 'Your own record: payslips, contributions and clock-in records are here. To ask for leave, open the Leave tab above and press Ask for leave; you clock in and out on the Clock screen.'
          : 'View only. To ask for leave or give a reason for an absence, use the site device or inform your Operations Manager (OM).'}
      </Help>
    </div>
  );
}
