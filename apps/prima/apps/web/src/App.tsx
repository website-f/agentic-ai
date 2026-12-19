import { useQuietScreens } from './quiet-screens';
import { CleanupReceiptRecovery } from './views/ItCleanup';
import { isNativeApp } from './native-guard';
import { DemoAdminBar, DemoAdminCard, demoAdminOn } from './DemoAdmin';
import { StaffViewAsBar } from './StaffViewAs';
// Upload on every screen already needs the archive screen's file, so it stays in the first download.
import { ArchiveView } from './views/Archive';
import { watchFieldNames } from './field-names';
import { Component, Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { type Company, type User, RULES, archiveAllowed, assistantAllowed, dataCleanupAllowed, hasOwnStaffRecord, isActHead, isGroupLeader, jaOwns, seesArmsDetail, switchesArmsTrading, workKpiScope, finRequestInMenu, canSeeJaSwitch, idleMinutesFor } from '@prima/core';
import { ApiError, api, type Me } from './api';
import { screenFailureKind, screenFailureLine } from './screen-failure';
import { SESSION_ENDED } from './api/http';
import { idleSeconds, markLocked } from './api/web-session';
import { Chip, Icon, Loading, RefreshContext, ToastHost, hhmm } from './ui';
import { Arisha } from './Arisha';
import { AlertBell } from './AlertBell';
import { ArishaReviewQueue } from './ArishaReviewQueue';
import { ConfidentialityGate } from './Confidential';
import { startLongTables } from './long-tables';
import { startButtonRules, startTabMenus } from './button-rules';
import { LANGS, LangCtx, saveLang, savedLang, startTranslator, tr, useLang, type Lang } from './i18n';
import { ReportProblemButton } from './views/ReportProblem';
import { GuardPhoneApp } from './views/GuardPhone';
import { MyClockView, StaffClockBoardView, StaffTracker } from './views/StaffClock';
import { ScreenTools } from './ScreenTools';
import { SurveysView } from './views/Surveys';
import { forgetOwner, lastOwner, ownerId, rememberSetup, syncSurveys } from './survey/offline';
import { viewAsTarget } from './api/view-as';
import { NavMenu, groupMenu } from './NavMenu';
// Agentic Office glue: Prima framed by the office page (office-embed.ts).
import { framed as inFrame, isShown, onOfficeAccess, onOfficeGo, onShown, tellOffice } from './office-embed';
import { useActivityBeat } from './activity-beat';
import { FindRecords } from './FindRecords';
import { setScreenTarget } from './screenTarget';



































export type ViewName = 'home' | 'overview' | 'company' | 'sites' | 'roster' | 'guardroster' | 'area' | 'cleaning' | 'duty' | 'sitestock' | 'people' | 'attendance' | 'cases' | 'compliance' | 'commercial' | 'ops' | 'hr' | 'insurance' | 'arms' | 'cms' | 'cmsready' | 'audit' | 'device' | 'mine' | 'clock' | 'staffclock' | 'work' | 'branchwork' | 'socso' | 'fwm' | 'doa' | 'reports' | 'meetings' | 'hostels' | 'fwcost' | 'fwstat' | 'claims' | 'memos' | 'pdpa' | 'fleet' | 'clients' | 'office' | 'requests' | 'payreq' | 'ja' | 'jaswitch' | 'assets' | 'staffpay' | 'guardpay' | 'advances' | 'statutory' | 'arrivalcash' | 'loans' | 'finance' | 'contracts' | 'branches' | 'it' | 'it-metrics' | 'work-kpi' | 'it-procurement' | 'hr-it-intake' | 'staff-directory' | 'accounts' | 'websites' | 'corporate' | 'renewals' | 'credit' | 'purchasing' | 'items' | 'governance' | 'grc' | 'registers' | 'act' | 'payformulas' | 'sitehours' | 'salarycalc' | 'continuity' | 'connections' | 'it-extraction' | 'surveys' | 'handovers' | 'quality' | 'selfaudit' | 'rba' | 'marketing' | 'orgchart' | 'posts' | 'training' | 'shared-logins' | 'postings' | 'assistant' | 'archive' | 'data-cleanup' | 'integrity';

export interface Route {
  view: ViewName;
  siteId?: string;
  personId?: string;
  caseId?: string;
  tenderId?: string;
  /** Find anything (idea 1, 12 Dec 2026): the client whose file opens. */
  clientId?: string;
}

interface AppCtx {
  me: Me;
  companyId: string;
  company: Company | undefined;
  setCompanyId: (id: string) => void;
  go: (r: Route) => void;
  isGroup: boolean;
  /** Whether this person has the screen in their menu. A link to a screen they do not have is not shown. */
  canOpen?: (view: ViewName) => boolean;
}

/**
 * Each section's screens are fetched only when someone first opens them, so a phone downloads the sign-in screen and the
 * shell first, not every department's screens (whole-app review, Fauzan approved 23 Nov 2026). No screen, rule or data
 * changes: the same components open, after a short "Loading" the first time.
 */
function screen<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(() => load().then((m) => ({ default: m[name] as Extract<M[K], ComponentType<any>> })));
}

const ArrivalCashView = screen(() => import('./views/ArrivalCash'), 'ArrivalCashView');
const ItMetrics = screen(() => import('./views/ItMetrics'), 'ItMetrics');
const WorkKpiView = screen(() => import('./views/WorkKpi'), 'WorkKpiView');
const ItProcurement = screen(() => import('./views/ItProcurement'), 'ItProcurement');
const HrItIntake = screen(() => import('./views/HrItIntake'), 'HrItIntake');
const StaffDirectory = screen(() => import('./views/StaffDirectory'), 'StaffDirectory');
const OrgChart = screen(() => import('./views/OrgChart'), 'OrgChart');
const StaffPosts = screen(() => import('./views/StaffPosts'), 'StaffPosts');
const TeamTraining = screen(() => import('./views/TeamTraining'), 'TeamTraining');
const AccountsAccess = screen(() => import('./views/AccountsAccess'), 'AccountsAccess');
const SharedLogins = screen(() => import('./views/SharedLogins'), 'SharedLogins');
const StaffPostings = screen(() => import('./views/StaffPostings'), 'StaffPostings');
const ItExtractionWorkspace = screen(() => import('./views/ItExtractionWorkspace'), 'ItExtractionWorkspace');
const Overview = screen(() => import('./views/Overview'), 'Overview');
const CompanyView = screen(() => import('./views/Company'), 'CompanyView');
const Sites = screen(() => import('./views/Sites'), 'Sites');
const RosterView = screen(() => import('./views/Roster'), 'RosterView');
const CleaningView = screen(() => import('./views/Cleaning'), 'CleaningView');
const AreaTodayView = screen(() => import('./views/AreaToday'), 'AreaTodayView');
const GuardRosterView = screen(() => import('./views/GuardRoster'), 'GuardRosterView');
const MyGuardRosterPanel = screen(() => import('./views/GuardRoster'), 'MyGuardRosterPanel');
const DutyView = screen(() => import('./views/SitePlans'), 'DutyView');
const SiteStockView = screen(() => import('./views/SitePlans'), 'SiteStockView');
const People = screen(() => import('./views/People'), 'People');
const AttendanceView = screen(() => import('./views/Attendance'), 'AttendanceView');
const Cases = screen(() => import('./views/Cases'), 'Cases');
const ComplianceView = screen(() => import('./views/Compliance'), 'ComplianceView');
const CommercialView = screen(() => import('./views/Commercial'), 'CommercialView');
const HrView = screen(() => import('./views/Hr'), 'HrView');
const InsuranceView = screen(() => import('./views/Insurance'), 'InsuranceView');
const CmsView = screen(() => import('./views/Cms'), 'CmsView');
const CmsReadinessView = screen(() => import('./views/CmsReadiness'), 'CmsReadinessView');
const OpsView = screen(() => import('./views/Ops'), 'OpsView');
const HomeView = screen(() => import('./views/Home'), 'HomeView');
const ArmsView = screen(() => import('./views/Arms'), 'ArmsView');
const AuditView = screen(() => import('./views/Audit'), 'AuditView');
const Device = screen(() => import('./views/Device'), 'Device');
const MyDuty = screen(() => import('./views/MyDuty'), 'MyDuty');
const BranchWorkView = screen(() => import('./views/Work'), 'BranchWorkView');
const WorkView = screen(() => import('./views/Work'), 'WorkView');
const SocsoView = screen(() => import('./views/Socso'), 'SocsoView');
const HostelsView = screen(() => import('./views/Hostels'), 'HostelsView');
const FwCostView = screen(() => import('./views/FwCost'), 'FwCostView');
const FwStatView = screen(() => import('./views/FwStat'), 'FwStatView');
const ClaimsView = screen(() => import('./views/Claims'), 'ClaimsView');
const MemosView = screen(() => import('./views/Memos'), 'MemosView');
const PdpaView = screen(() => import('./views/Pdpa'), 'PdpaView');
const AskMyDataPanel = screen(() => import('./views/PdpaOfficer'), 'AskMyDataPanel');
const FleetView = screen(() => import('./views/Fleet'), 'FleetView');
const DataCleanupView = screen(() => import('./views/DataCleanup'), 'DataCleanupView');
const IntegrityView = screen(() => import('./views/Integrity'), 'IntegrityView');
const AssistantView = screen(() => import('./views/Assistant'), 'AssistantView');
const ClientsView = screen(() => import('./views/Clients'), 'ClientsView');
const OfficeView = screen(() => import('./views/Office'), 'OfficeView');
const RequestsView = screen(() => import('./views/Requests'), 'RequestsView');
const JaView = screen(() => import('./views/Ja'), 'JaView');
const JaSwitchView = screen(() => import('./views/JaSwitch'), 'JaSwitchView');
const AssetsView = screen(() => import('./views/Assets'), 'AssetsView');
const StaffPayView = screen(() => import('./views/StaffPay'), 'StaffPayView');
const GuardAdvancesView = screen(() => import('./views/GuardPay'), 'GuardAdvancesView');
const GuardLoansView = screen(() => import('./views/GuardPay'), 'GuardLoansView');
const GuardPayView = screen(() => import('./views/GuardPay'), 'GuardPayView');
const StatutoryView = screen(() => import('./views/GuardPay'), 'StatutoryView');
const FinanceView = screen(() => import('./views/Finance'), 'FinanceView');
const ContractsView = screen(() => import('./views/Contracts'), 'ContractsView');
const BranchesView = screen(() => import('./views/Branches'), 'BranchesView');
const ItView = screen(() => import('./views/It'), 'ItView');
const RenewalsView = screen(() => import('./views/Renewals'), 'RenewalsView');
const CorporateView = screen(() => import('./views/Corporate'), 'CorporateView');
const CreditView = screen(() => import('./views/Credit'), 'CreditView');
const PurchasingView = screen(() => import('./views/Purchasing'), 'PurchasingView');
const ItemsView = screen(() => import('./views/Items'), 'ItemsView');
const GovernanceView = screen(() => import('./views/Governance'), 'GovernanceView');
const GrcView = screen(() => import('./views/Grc'), 'GrcView');
const RegistersView = screen(() => import('./views/Registers'), 'RegistersView');
const ActView = screen(() => import('./views/Act'), 'ActView');
const PayFormulasView = screen(() => import('./views/PayFormulas'), 'PayFormulasView');
const SiteHoursView = screen(() => import('./views/SiteHours'), 'SiteHoursView');
const SalaryCalcView = screen(() => import('./views/SalaryCalc'), 'SalaryCalcView');
const ContinuityView = screen(() => import('./views/Continuity'), 'ContinuityView');
const WebsitesView = screen(() => import('./views/Websites'), 'WebsitesView');
const ConnectionsView = screen(() => import('./views/Connections'), 'ConnectionsView');
const FwmView = screen(() => import('./views/Fwm'), 'FwmView');
const DirectorOfficeView = screen(() => import('./views/DirectorOffice'), 'DirectorOfficeView');
const MarketingView = screen(() => import('./views/Marketing'), 'MarketingView');
const ReportsView = screen(() => import('./views/Reports'), 'ReportsView');
const MeetingsView = screen(() => import('./views/Meetings'), 'MeetingsView');
const SelfAuditView = screen(() => import('./views/SelfAudit'), 'SelfAuditView');
const RbaView = screen(() => import('./views/Rba'), 'RbaView');
const CooPaymentsView = screen(() => import('./views/CooPayments'), 'CooPaymentsView');
const PaymentRequestsView = screen(() => import('./views/PaymentRequests'), 'PaymentRequestsView');
const HandoversView = screen(() => import('./views/Handovers'), 'HandoversView');
const QualityView = screen(() => import('./views/Quality'), 'QualityView');

/** The files behind each screen, so a person's own menu screens can be fetched quietly once the app is open. */
const SCREEN_FILES: Partial<Record<ViewName, (() => Promise<unknown>)[]>> = {
  'home': [() => import('./views/Home')],
  'overview': [() => import('./views/Overview')],
  'company': [() => import('./views/Company')],
  'sites': [() => import('./views/Sites')],
  'roster': [() => import('./views/Roster')],
  'guardroster': [() => import('./views/GuardRoster')],
  'cleaning': [() => import('./views/Cleaning')],
  'area': [() => import('./views/AreaToday')],
  'duty': [() => import('./views/SitePlans')],
  'sitestock': [() => import('./views/SitePlans')],
  'people': [() => import('./views/People')],
  'attendance': [() => import('./views/Attendance')],
  'cases': [() => import('./views/Cases')],
  'compliance': [() => import('./views/Compliance')],
  'commercial': [() => import('./views/Commercial')],
  'ops': [() => import('./views/Ops')],
  'hr': [() => import('./views/Hr')],
  'insurance': [() => import('./views/Insurance')],
  'arms': [() => import('./views/Arms')],
  'cms': [() => import('./views/Cms')],
  'cmsready': [() => import('./views/CmsReadiness')],
  'audit': [() => import('./views/Audit')],
  'device': [() => import('./views/Device')],
  'mine': [() => import('./views/GuardRoster'), () => import('./views/MyDuty'), () => import('./views/PdpaOfficer')],
  'work': [() => import('./views/Work')],
  'branchwork': [() => import('./views/Work')],
  'socso': [() => import('./views/Socso')],
  'hostels': [() => import('./views/Hostels')],
  'fwcost': [() => import('./views/FwCost')],
  'fwstat': [() => import('./views/FwStat')],
  'claims': [() => import('./views/Claims')],
  'memos': [() => import('./views/Memos')],
  'pdpa': [() => import('./views/Pdpa')],
  'fleet': [() => import('./views/Fleet')],
  'clients': [() => import('./views/Clients')],
  'office': [() => import('./views/Office')],
  'requests': [() => import('./views/Requests')],
  'payreq': [() => import('./views/PaymentRequests')],
  'ja': [() => import('./views/Ja')],
  'jaswitch': [() => import('./views/JaSwitch')],
  'assets': [() => import('./views/Assets')],
  'staffpay': [() => import('./views/StaffPay')],
  'guardpay': [() => import('./views/GuardPay')],
  'advances': [() => import('./views/GuardPay')],
  'arrivalcash': [() => import('./views/ArrivalCash')],
  'loans': [() => import('./views/GuardPay')],
  'statutory': [() => import('./views/GuardPay')],
  'finance': [() => import('./views/CooPayments'), () => import('./views/Finance')],
  'contracts': [() => import('./views/Contracts')],
  'branches': [() => import('./views/Branches')],
  'it-metrics': [() => import('./views/ItMetrics')],
  'work-kpi': [() => import('./views/WorkKpi')],
  'it-procurement': [() => import('./views/ItProcurement')],
  'staff-directory': [() => import('./views/StaffDirectory')],
  'orgchart': [() => import('./views/OrgChart')],
  'posts': [() => import('./views/StaffPosts')],
  'training': [() => import('./views/TeamTraining')],
  'accounts': [() => import('./views/AccountsAccess')],
  'data-cleanup': [() => import('./views/DataCleanup')],
  'integrity': [() => import('./views/Integrity')],
  'assistant': [() => import('./views/Assistant')],
  'shared-logins': [() => import('./views/SharedLogins')],
  postings: [() => import('./views/StaffPostings')],
  'hr-it-intake': [() => import('./views/HrItIntake')],
  'it': [() => import('./views/It')],
  'websites': [() => import('./views/Websites')],
  'corporate': [() => import('./views/Corporate')],
  'renewals': [() => import('./views/Renewals')],
  'credit': [() => import('./views/Credit')],
  'purchasing': [() => import('./views/Purchasing')],
  'items': [() => import('./views/Items')],
  'governance': [() => import('./views/Governance')],
  'quality': [() => import('./views/Quality')],
  'grc': [() => import('./views/Grc')],
  'registers': [() => import('./views/Registers')],
  'act': [() => import('./views/Act')],
  'payformulas': [() => import('./views/PayFormulas')],
  'sitehours': [() => import('./views/SiteHours')],
  'salarycalc': [() => import('./views/SalaryCalc')],
  'continuity': [() => import('./views/Continuity')],
  'it-extraction': [() => import('./views/ItExtractionWorkspace')],
  'connections': [() => import('./views/Connections')],
  'fwm': [() => import('./views/Fwm')],
  'doa': [() => import('./views/DirectorOffice')],
  'marketing': [() => import('./views/Marketing')],
  'reports': [() => import('./views/Reports')],
  'meetings': [() => import('./views/Meetings')],
  'selfaudit': [() => import('./views/SelfAudit')],
  'rba': [() => import('./views/Rba')],
  'handovers': [() => import('./views/Handovers')],
};

/** After the first screen shows, fetch the rest of this person's own menu screens while the phone is idle. */
function preloadScreens(views: ViewName[]): () => void {
  let stopped = false;
  const queue = views.flatMap((v) => SCREEN_FILES[v] ?? []);
  const idle = (fn: () => void) =>
    typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 1500);
  const next = () => {
    if (stopped) return;
    const load = queue.shift();
    if (!load) return;
    load().catch(() => undefined).finally(() => idle(next));
  };
  const start = window.setTimeout(() => idle(next), 3000);
  return () => {
    stopped = true;
    window.clearTimeout(start);
  };
}

/**
 * A screen's file could not be fetched (no signal, or Prima was updated and the old file is gone). Say so plainly and
 * offer to reload, instead of a blank page.
 */
/** Whether the Prima server answers at all (no sign-in needed); false with no signal or when it cannot be reached. */
async function serverReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/health`, { signal: ctl.signal, credentials: 'omit' });
    window.clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * A screen that fails (retest of 6 Dec 2026, step 3). A screen file that could not be fetched is a signal problem and
 * says so; any other failure is a fault in Prima, says so plainly, and is sent to IT support as a problem report
 * (screen name and the error's first line only, once per screen per visit), so IT knows without the person writing in.
 */
class ScreenLoadGuard extends Component<{ children: ReactNode; screen: string }, { failed: boolean; kind: 'network' | 'fault'; report: 'sending' | 'sent' | 'not_sent' }> {
  state = { failed: false, kind: 'fault' as 'network' | 'fault', report: 'sending' as 'sending' | 'sent' | 'not_sent' };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, kind: screenFailureKind(error) };
  }
  componentDidCatch(error: unknown) {
    if (screenFailureKind(error) === 'network') return;
    const key = `prima.crash.${this.props.screen}`;
    try {
      if (sessionStorage.getItem(key)) return this.setState({ report: 'sent' });
    } catch {
      /* private window: send anyway */
    }
    api
      .reportProblem({ what: `Prima sent this by itself: the screen stopped with an error. ${screenFailureLine(error)}`, screen: this.props.screen })
      .then(
        () => {
          try {
            sessionStorage.setItem(key, '1');
          } catch {
            /* nothing to keep */
          }
          this.setState({ report: 'sent' });
        },
        () => this.setState({ report: 'not_sent' }),
      );
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.state.kind === 'network')
      return (
        <div className="notice" data-tone="warn" role="alert">
          This screen could not load. Check your signal, then reload Prima.
          <div style={{ marginTop: 8 }}>
            <button className="btn" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      );
    return (
      <div className="notice" data-tone="crit" role="alert" data-screen-fault>
        Something went wrong in Prima on this screen. It is not your signal and not something you did.
        <div className="small" style={{ marginTop: 4 }}>
          {this.state.report === 'sent'
            ? 'IT support has been told. Their reply will be under Report a problem.'
            : this.state.report === 'sending'
              ? 'Telling IT support…'
              : 'Prima could not tell IT support. Please use Report a problem and say which screen.'}
        </div>
        <div style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);

/** depts is informational now: which central departments a screen serves; LINE in Shell decides who sees it. */
const NAV: { view: ViewName; label: string; icon: string; roles: User['role'][]; depts?: NonNullable<User['department']>[] }[] = [
  { view: 'home', label: 'Home', icon: 'company', roles: ['director', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'overview', label: 'Group', icon: 'group', roles: ['director', 'pwvsb_officer'] },
  // Company overview: group leadership, the company manager and admin executives only (Fauzan, 26 Oct 2026).
  { view: 'company', label: 'Company today', icon: 'company', roles: ['director', 'company_manager', 'admin_exec'] },
  // Each company's own office: the Company Manager or GM shares the work out to 2 to 8 executives by desk; group leaders monitor (Fauzan, 2 Nov 2026).
  { view: 'office', label: 'Company office', icon: 'company', roles: ['director', 'company_manager', 'admin_exec'] },
  { view: 'sites', label: 'Sites', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'roster', label: 'Roster', icon: 'roster', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  // Guard roster engine (Part O, 13-14 Nov 2026): month roster, approval chain, breaks, allowances, lump sum. Trial.
  { view: 'guardroster', label: 'Monthly roster builder', icon: 'roster', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // My area today (Fauzan, 12 Dec 2026): guard and cleaning sites on one board for the OM.
  { view: 'area', label: 'My area today', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'duty', label: 'Guard duty plans', icon: 'roster', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'cleaning', label: 'Cleaning plans', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'sitestock', label: 'Site stock and fittings', icon: 'cart', roles: ['director', 'pwvsb_officer'] },
  { view: 'people', label: 'Guards', icon: 'people', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'attendance', label: 'Attendance', icon: 'attendance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'cases', label: 'Cases', icon: 'cases', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'compliance', label: 'Licences', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Yearly self-audit (Fauzan, 6 Nov 2026): the company does it every year; ACT and group leadership watch.
  { view: 'selfaudit', label: 'Yearly self-audit', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // RBA readiness (Fauzan, 8 Nov 2026): every office sign-in signs the ethics declaration once on entering service here; the rest is by role.
  // Officers sign their own ethics declaration here (workflow check, 12 Dec 2026: their Home line pointed to a screen they lacked).
  { view: 'rba', label: 'RBA readiness', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'commercial', label: 'Tenders & quotes', icon: 'tender', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'ops', label: 'Regional ops', icon: 'sites', roles: ['director', 'pwvsb_officer'], depts: ['operations'] },
  { view: 'hr', label: 'HR monitor', icon: 'people', roles: ['director', 'pwvsb_officer'], depts: ['hr'] },
  {
    view: 'insurance',
    label: 'Insurance',
    icon: 'insurance',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'],
    depts: ['chief_of_staff'],
  },
  { view: 'arms', label: 'Arms control', icon: 'arms', roles: ['director', 'pwvsb_officer', 'company_manager', 'supervisor', 'admin_exec'], depts: ['arms_control'] },
  { view: 'cms', label: 'CMS', icon: 'device', roles: ['director', 'pwvsb_officer'], depts: ['arms_control', 'cms'] },
  // CMS site readiness (audit decision 4, Fauzan 5 Nov 2026): the company records each site's devices (the client's brands)
  // and preparations; Arms Control checks; CMS and operations watch. No device is connected from it.
  {
    view: 'cmsready',
    label: 'CMS site readiness',
    icon: 'sites',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'],
    depts: ['arms_control', 'cms', 'operations'],
  },
  { view: 'audit', label: 'Audit trail', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  { view: 'device', label: 'Site device', icon: 'device', roles: ['site_device'] },
  { view: 'doa', label: 'Director Office', icon: 'tender', roles: ['director', 'pwvsb_officer'] },
  // Marketing desk (Fauzan, 22-23 Nov 2026): Marketing staff, the COO and the CEO; the server checks again.
  { view: 'marketing', label: 'Marketing', icon: 'tender', roles: ['director', 'pwvsb_officer'] },
  { view: 'reports', label: 'Reports', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Offline site survey (Fauzan, 4 Nov 2026): sales, managers, site officers and operations; works with no signal.
  { view: 'surveys', label: 'Site survey', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'meetings', label: 'Meetings', icon: 'roster', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'mine', label: 'Duty', icon: 'people', roles: ['guard', 'supervisor', 'director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'clock', label: 'Clock', icon: 'attendance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'staffclock', label: 'Staff clock', icon: 'attendance', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Remote and branch work plan (Fauzan, 27 Oct 2026): everyone's tasks with what done means; far branches on checklists.
  { view: 'work', label: 'Work', icon: 'roster', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'branchwork', label: 'Far branches', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  {
    view: 'fwm',
    label: 'Foreign workers',
    icon: 'people',
    roles: ['director', 'pwvsb_officer', 'company_manager'],
    depts: ['fwm', 'chief_of_staff', 'operations'],
  },
  {
    view: 'socso',
    label: 'SOCSO claims',
    icon: 'cases',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'],
    depts: ['hr', 'operations'],
  },
  // Recruitment cost (Fauzan, 3 Nov 2026): FWM records placements, Finance runs the month, the FD or CEO sets rates
  // and approves; each company manager sees its own bills and paybacks.
  {
    view: 'fwcost',
    label: 'Recruitment cost',
    icon: 'audit',
    roles: ['director', 'pwvsb_officer', 'company_manager'],
    depts: ['fwm', 'finance'],
  },
  // Nepali EPF and SOCSO recharge (Fauzan, 5 Nov 2026): the permit company pays, the company or branch that used the worker
  // repays; a Branch Manager sees and repays only their own branch.
  {
    view: 'fwstat',
    label: 'Nepali EPF/SOCSO',
    icon: 'audit',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'],
    depts: ['fwm', 'finance'],
  },
  // Hostel bills and utility excess (Fauzan, 26 Oct 2026): the owning company, FWM, the approvers, HR and leadership.
  {
    view: 'hostels',
    label: 'Hostels',
    icon: 'sites',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'],
    depts: ['fwm', 'hr', 'operations'],
  },
  // Staff claims: every staff member's own claims; HR decides, the Chief of Staff approves trips and sets the rates.
  { view: 'claims', label: 'Claims', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Memos: the Chief of Staff to all staff, the COO to all guards and officers; everyone reads theirs (Fauzan, 26 Oct 2026).
  // PDPA: the PDPA officer acts, the Operations Director and group leadership monitor (Fauzan, 26 Oct 2026).
  { view: 'pdpa', label: 'PDPA', icon: 'compliance', roles: ['director', 'pwvsb_officer'], depts: ['pdpa', 'operations'] },
  // Vehicles: the Transport head runs them, CMS monitors devices, the PDPA officer files driver consent, staff request (Fauzan, 26 Oct 2026).
  // Clients: Operations Managers, the Operations Director and officers act; the COO and company managers monitor (Fauzan, 26 Oct 2026).
  {
    view: 'clients',
    label: 'Clients',
    icon: 'company',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'],
  },
  // Operation claims (OM to COO) and office needs (company manager to Chief of Staff to COO) (Fauzan, 26 Oct 2026).
  { view: 'requests', label: 'Requests', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Payment requests (Fauzan, 1 Nov 2026): company head creates, department head, Finance check, COO or FD, Finance pays.
  { view: 'payreq', label: 'Payment requests', icon: 'insurance', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  { view: 'fleet', label: 'Vehicles', icon: 'sites', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // JA Group app (Fauzan, 26 Oct 2026): guard and officer payroll, foreign workers and incidents, read-only from its feed.
  {
    view: 'ja',
    label: 'JA app data',
    icon: 'group',
    roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'],
    depts: ['operations', 'hr', 'fwm', 'cms'],
  },
  // Switch-over from JA (Fauzan, 5 Nov 2026): side by side, difference reports, area switch and history import.
  { view: 'jaswitch', label: 'Switch from JA', icon: 'group', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Asset Management (Fauzan, 26 Oct 2026): its team, group leadership and the finance staff who oversee it; no group company.
  { view: 'assets', label: 'Asset Management', icon: 'company', roles: ['director', 'pwvsb_officer'], depts: ['asset', 'finance'] },
  // Staff payroll (Fauzan, 27 Oct 2026; 1 Nov 2026): HR prepares, the Chief of Staff approves, the COO approves, Finance pays;
  // every staff member sees their own payslips. Guards and officers are paid from the JA Group app.
  // Finance over SQL Account (Fauzan, 27 Oct 2026): the Finance Director and the CEO see every company, each team its own.
  // Contracts and site mobilisation (V6 amendment): the company runs them, Operations helps, group leadership watches.
  { view: 'contracts', label: 'Contracts', icon: 'tender', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'], depts: ['operations'] },
  // Branches (V11, V12): the company manager approves settlements and reviews branch actions; group leadership watches.
  { view: 'branches', label: 'Branches', icon: 'group', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'finance', label: 'Finance', icon: 'insurance', roles: ['director', 'pwvsb_officer'] },
  // IT (Fauzan, 27 Oct 2026): everyone asks IT for help here; IT runs the full asset lifecycle, the COO monitors, the CEO oversees.
  // PWVSB credit (V8, V10): the credit officer, the Finance Director, legal counsel, group leadership and the company manager for its own loans.
  { view: 'credit', label: 'PWVSB credit', icon: 'insurance', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Assurance (V15): everyone can speak up and declare gifts; the company proves obligations; internal audit checks.
  { view: 'grc', label: 'Speak up and assurance', icon: 'audit', roles: ['guard', 'supervisor', 'director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // ACT, Audit, Compliance and Transformation (Fauzan, 27 Oct 2026): ACT's workspace; owners see the findings they must fix.
  { view: 'act', label: 'ACT', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Pay formulas (Fauzan, 5 Nov 2026): ACT sets guard salary and driver overtime formulas; group leadership sees.
  { view: 'payformulas', label: 'Pay formulas', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Site man-hours (Fauzan, 6 Nov 2026): allowed hours per site per month; OD/OGM approve extra; HR, ACT and the company office see.
  { view: 'sitehours', label: 'Site man-hours', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Salary calculator (Fauzan, 6 Nov 2026): the OM and above see how a guard's month is counted.
  { view: 'salarycalc', label: 'Salary calculator', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Governance (V7, V8, V12): the mandates PWVSB acts under; legal and the Chief of Staff register, the company board confirms.
  { view: 'governance', label: 'Mandates', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Company secretary (V9): the company records its filings and board; PWVSB (Chief of Staff, Deputy) approves corporate changes.
  { view: 'corporate', label: 'Company secretary', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Renewals (Central Admin 5C, Fauzan 2 Nov 2026): each company renews its own; Central Admin monitors; ACT audits.
  { view: 'renewals', label: 'Renewals', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Purchasing and store (V5): the company buys and runs its uniform store; approvals by delegation limits; Finance matches and posts.
  { view: 'purchasing', label: 'Procurement', icon: 'cart', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // One item register for every kind of thing in every company (Fauzan, 6 Nov 2026). Firearms stay in Arms Control.
  { view: 'items', label: 'Items and equipment', icon: 'cart', roles: ['guard', 'supervisor', 'director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Continuity: IT keeps three copies of every system in Malaysia and tests restores; group leadership watches.
  { view: 'it-extraction', label: 'AI data preview', icon: 'device', roles: ['director', 'pwvsb_officer'] },
  // Microsoft 365 Connections (2 Nov 2026): every office staff member checks their own Outlook, Teams and SharePoint access.
  { view: 'connections', label: 'Connections', icon: 'device', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'continuity', label: 'Continuity', icon: 'device', roles: ['director', 'pwvsb_officer'] },
  { view: 'it', label: 'IT', icon: 'device', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // This route exposes only server-scoped coordination/own details, not the IT board or identity grants.
  { view: 'it-procurement', label: 'IT purchase fulfilment', icon: 'device', roles: ['director','pwvsb_officer'] },
  // Workflow KPIs across departments (Fauzan, 5 Nov 2026): only the KPI keepers; workKpiScope decides who.
  { view: 'work-kpi', label: 'Work KPIs', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  { view: 'it-metrics', label: 'Workflow time & quality', icon: 'device', roles: ['director','pwvsb_officer','company_manager','admin_exec','supervisor','guard'] },
  // Staff directory (Fauzan, 4 Nov 2026): HR, the HR Director, the CEO and IT only; never a sign-in.
  { view: 'staff-directory', label: 'Staff directory', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Org chart (Fauzan, 23 Nov 2026): every head puts staff under them; group leaders and HR see the whole chart.
  { view: 'orgchart', label: 'Org chart', icon: 'people', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Staff posts (Fauzan, 28 Nov 2026): the post map table; the CoS, DCoS or CEO sets a person's post.
  { view: 'posts', label: 'Staff posts', icon: 'people', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Staff postings (Fauzan, 9 Dec 2026): HR posts office staff to a site, office, branch or department for dates.
  { view: 'postings', label: 'Staff postings', icon: 'people', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Train my team (Fauzan, 28 Nov 2026): coaching signs on each post's lines, handovers, the new manager track.
  { view: 'training', label: 'Train my team', icon: 'people', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Accounts and Access (Fauzan, 15 Nov 2026): IT or HR prepares sign-ins and company access; the HR Director or the CEO approves.
  { view: 'accounts', label: 'Accounts and access', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Data and file manager for old records (Fauzan, 23 Nov 2026): every office staff member, for their own unit.
  { view: 'archive', label: 'Old files and data', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  { view: 'data-cleanup', label: 'Data clean-up', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Integrity checks (recheck, Fauzan 28 Nov 2026): bank results, first pay, samples, office code, money posts, exits.
  { view: 'integrity', label: 'Integrity checks', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Prima helper (Fauzan, 23 Nov 2026): fills the forms of the jobs the person may do; the person checks and sends.
  { view: 'assistant', label: 'Helper', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor'] },
  // Shared login list (Fauzan, 23 Nov 2026): the list only, never a password. The server shows each person only their own rows.
  { view: 'shared-logins', label: 'Shared logins', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'hr-it-intake', label: 'HR / IT coordination', icon: 'device', roles: ['director','pwvsb_officer','company_manager','admin_exec','supervisor','guard'] },
  // Group websites (Fauzan, 27 Oct 2026): IT runs the register and reviews; each company answers for its own websites.
  { view: 'websites', label: 'Websites', icon: 'device', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  { view: 'staffpay', label: 'Staff payroll', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
  // Guard pay run (Fauzan, 5 Nov 2026): HR prepares, the COO approves, Finance pays.
  { view: 'guardpay', label: 'Guard pay', icon: 'audit', roles: ['director', 'pwvsb_officer', 'company_manager'] },
  // Wage advances (Fauzan, 6 Nov 2026): the OM sets, the OD or OGM approves, Finance pays.
  { view: 'advances', label: 'Wage advances', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Statutory rates (Fauzan, 6 Nov 2026): the CEO sets EPF, SOCSO and the rest by month; HR, Finance and ACT see them.
  { view: 'statutory', label: 'Statutory rates', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  // Advance and loan scheme (Fauzan, 6 Nov 2026): HR records, the Chief of Staff then the CEO approve, Finance pays out and watches.
  { view: 'arrivalcash', label: 'Arrival cash', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  { view: 'loans', label: 'Advances and loans', icon: 'audit', roles: ['director', 'pwvsb_officer'] },
  { view: 'memos', label: 'Memos', icon: 'compliance', roles: ['guard', 'supervisor', 'director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
{ view: 'handovers', label: 'Hand-overs', icon: 'group', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
{ view: 'registers', label: 'Governance registers', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'admin_exec'] },
{ view: 'quality', label: 'Quality and compliance', icon: 'compliance', roles: ['director', 'pwvsb_officer', 'company_manager', 'supervisor'] }
];

/** Screens a role sees first (and on the phone tab bar). Admin executives work licences, tenders and quotations. */
const ROLE_FIRST: Record<string, ViewName[]> = {
  director: ['home', 'overview', 'ops', 'cases'],
  company_manager: ['home', 'company', 'roster', 'commercial'],
  admin_exec: ['home', 'compliance', 'commercial', 'people'],
  supervisor: ['home', 'roster', 'sites', 'cases'],
  leader: ['home', 'overview', 'ops', 'cases'],
  'pwvsb_officer:operations': ['ops', 'area', 'cases', 'sites', 'roster'],
  'pwvsb_officer:hr': ['hr', 'people', 'socso', 'staffclock'],
  'pwvsb_officer:arms_control': ['arms', 'cms', 'cases', 'audit'],
  'pwvsb_officer:cms': ['cms'],
  'pwvsb_officer:director_office': ['doa', 'meetings', 'reports', 'commercial'],
  'pwvsb_officer:marketing': ['marketing', 'commercial', 'reports', 'meetings'],
  'pwvsb_officer:chief_of_staff': ['insurance', 'reports', 'meetings'],
  'pwvsb_officer:fwm': ['fwm', 'ja', 'people', 'reports', 'meetings'],
  'pwvsb_officer:pdpa': ['pdpa'],
  'pwvsb_officer:transport': ['fleet'],
  'pwvsb_officer:asset': ['assets'],
  'pwvsb_officer:finance': ['finance', 'staffpay', 'assets'],
  'pwvsb_officer:it': ['it', 'websites', 'clock'],
  'pwvsb_officer:legal': ['credit', 'governance', 'clock'],
  'pwvsb_officer:audit': ['act', 'payformulas', 'grc', 'audit', 'clock'],
  'pwvsb_officer:procurement': ['purchasing', 'clock', 'sitestock'],
};

const ROLE_LABEL: Record<User['role'], string> = {
  director: 'Group leadership',
  pwvsb_officer: 'PWVSB',
  company_manager: 'Company Manager',
  admin_exec: 'Admin Executive',
  supervisor: 'Supervisor',
  site_device: 'Site device',
  guard: 'Guard (own view)',
};

const VIEW_TOKENS: ViewName[] = [
  'guardroster',
  'area',
  'cleaning',
  'duty',
  'sitestock',
  'home',
  'overview',
  'company',
  'office',
  'sites',
  'roster',
  'people',
  'attendance',
  'cases',
  'compliance',
  'commercial',
  'ops',
  'hr',
  'insurance',
  'arms',
  'cms',
  'audit',
  'device',
  'mine',
  'clock',
  'staffclock',
  'work',
  'branchwork',
  'socso',
  'fwm',
  'doa',
  'marketing',
  'reports',
  'meetings',
  'hostels',
  'fwcost',
  'fwstat',
  'claims',
  'memos',
  'pdpa',
  'fleet',
  'clients',
  'requests',
  'ja',
  'jaswitch',
  'assets',
  'staffpay',
  'guardpay',
  'advances',
  'statutory',
  'arrivalcash',
  'loans',
  'finance',
  'contracts',
  'branches',
  'it',
  'it-metrics',
  'work-kpi',
  'it-procurement',
  'hr-it-intake',
  'archive',
  'data-cleanup',
  'integrity',
  'assistant',
  'staff-directory',
  'orgchart',
  'posts',
  'postings',
  'training',
  'accounts',
  'shared-logins',
  'websites',
  'corporate',
  'renewals',
  'credit',
  'purchasing',
  'items',
  'governance',
  'grc',
  'registers',
  'act',
  'payformulas',
  'sitehours',
  'salarycalc',
  'continuity',
  'connections',
  'it-extraction',
  'surveys',
'handovers',
'cmsready',
'quality',
'selfaudit',
'rba'
];

/** Agentic Office glue: built with VITE_OFFICE, Prima signs in with the office session (api/http.ts). */
const inOffice = (api as { office?: boolean }).office === true;
/** Shown inside the office page (a same-origin frame at /prima/, office-embed.ts). */
const framed = inOffice && inFrame;
/** The Agentic Office from Prima: framed, the office shows itself at once; opened alone, its page. */
function openAgentic(): void {
  if (framed) tellOffice({ type: 'open-office' });
  else window.top?.location.assign('/?office=1');
}
/** "My AI" from Prima: framed, the office opens its My AI sheet over Prima; opened alone, its My AI page. */
function openMyAi(): void {
  if (framed) tellOffice({ type: 'open-my-ai' });
  else window.top?.location.assign('/my-worker');
}

function SignIn({ onSignedIn, notice }: { onSignedIn: (me: Me) => void; notice?: string | null }) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState<string | null>(notice ?? null);
  // Office staff sign in with their Microsoft 365 account; the person picker is only for the test link and development.
  const [ways, setWays] = useState<{ microsoft: boolean; devLogin: boolean; guardPhone?: boolean; office?: boolean; siteDevice?: boolean } | null>(api.signInOptions ? null : { microsoft: false, devLogin: true, guardPhone: true });
  useEffect(() => {
    if (!api.signInOptions) return;
    api.signInOptions().then(setWays, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!ways?.devLogin) return;
    api.listUsers().then(setUsers, (e) => setError(e.message));
  }, [ways?.devLogin]);
  return (
    <div className="signin">
      <div className="signin-card">
        <div className="brand">
          <div className="brand-mark">P</div>
          <div>
            <div className="brand-name">Prima Secure App</div>
            <div className="brand-sub">PWVSB Security Group</div>
          </div>
        </div>
        <LangPicker />
        {/* Test version only: one button to see the whole system (Fauzan, 23 Nov 2026). */}
        {api.mode === 'demo' && <DemoAdminCard />}
        {ways?.office && (
          // Agentic Office: Prima opens with the office's sign-in (no second one).
          <div className="list" style={{ gap: 8 }}>
            <h1>Sign in</h1>
            {/* Agentic Office (P201): Prima first: the same sign-in, worded for Prima. */}
            <p className="muted">Use your company Microsoft 365 account. Microsoft may ask for your second sign-in step (MFA).</p>
            <a className="btn btn-primary" href="/login?next=%2Fprima" target="_top">
              Sign in
            </a>
          </div>
        )}
        {ways?.microsoft && (
          <div className="list" style={{ gap: 8 }}>
            <h1>Sign in</h1>
            <p className="muted">Use your company Microsoft 365 account. Microsoft may ask for your second sign-in step (MFA).</p>
            <button className="btn btn-primary" onClick={() => api.signInMicrosoft?.().catch((e) => setError(e.message))}>
              Sign in with Microsoft
            </button>
            {notice && (
              // Refused after a Microsoft sign-in (not linked, not in the pilot): let the person leave that account.
              <button className="btn btn-ghost" onClick={() => api.signOut?.().catch((e) => setError(e.message))}>
                Sign out of Microsoft and use another account
              </button>
            )}
          </div>
        )}
        {ways?.devLogin && (
          <div>
            <h1>{ways.microsoft ? 'Or choose who to sign in as (development only)' : 'Choose who to sign in as'}</h1>
            <p className="muted">
              {api.mode === 'demo'
                ? RULES.pilot.value.on
                  ? 'IT department pilot, test version with made-up data. Only the IT team, the COO, the CEO, the ACT head, the HR administrator and the Finance Director sign in during the pilot, and they run the whole system; everyone else reaches them on Teams, email or phone. Pick a person to see what they would see. Real sign-in will use Microsoft 365 accounts.'
                  : 'This is a test version with made-up data shaped like Sasa, Arrow Shield and Inas. Pick a role to see what that person would see. Real sign-in will use Microsoft accounts for office staff. Guards and supervisors clock in by face on the shared site device.'
                : 'Development sign-in. Real sign-in will use Microsoft accounts for office staff. Guards and supervisors clock in by face on the shared site device.'}
            </p>
          </div>
        )}
        {error && (
          <div className="notice" data-tone="crit">
            {error}
          </div>
        )}
        {ways?.devLogin && !users && !error && <Loading what="people" />}
        {ways?.devLogin && (
          <div className="list" style={{ gap: 8 }}>
            {users?.map((u) => (
              <button key={u.id} className="persona" onClick={() => api.signIn(u.id).then(onSignedIn, (e) => setError(e.message))}>
                <span className="persona-name">{u.name}</span>
                <span className="persona-title">{u.title}</span>
                <Chip tone={u.role === 'director' ? 'info' : 'neutral'}>{u.department === 'it' ? 'Merdeka Network' : ROLE_LABEL[u.role]}</Chip>
              </button>
            ))}
          </div>
        )}
        {ways && !ways.microsoft && !ways.devLogin && !ways.office && <div className="notice">Sign-in is not set up on this server yet. Contact IT.</div>}
        {ways?.siteDevice && api.setUpSitePhone && <SitePhoneSetUp onSignedIn={onSignedIn} />}
        {ways?.guardPhone && (
        <a className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} href="#guard-phone">
          Pengawal atau pegawai? Log masuk di telefon sendiri · Guard or officer? Sign in on your own phone
        </a>
        )}
      </div>
    </div>
  );
}

/**
 * The shared site phone (Fauzan, 30 Nov 2026: "Prima device code"; rule SITE-DEVICE-LINK): set up once at the post with
 * the one-time code the OM shows. No person signs in as it; each guard signs every line with their own staff number and PIN.
 */
function SitePhoneSetUp({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open)
    return (
      <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
        Telefon pos? Sediakan dengan kod · Site phone at a post? Set it up with a device code
      </button>
    );
  return (
    <div className="list" style={{ gap: 8 }} data-site-phone-setup>
      <h1>Set up this site phone</h1>
      <p className="muted">Type the one-time code the OM shows on Sites. This phone is then locked to that site and stays signed in.</p>
      <input className="input" placeholder="K7M2QX-9FHT4WPA" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Device code" autoCapitalize="characters" autoComplete="off" />
      <input className="input" placeholder="Phone name (for example: Main gate phone)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Phone name" />
      <button
        className="btn btn-primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setErr(null);
          api.setUpSitePhone!(code, label).then(onSignedIn, (e) => setErr(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
        }}
      >
        Set up
      </button>
      {err && (
        <div className="notice" data-tone="crit">
          {err}
        </div>
      )}
    </div>
  );
}

/** Screen language: BM + English mix (default), full Bahasa Melayu or full English (Fauzan, 28 Oct 2026). */
function LangPicker({ compact }: { compact?: boolean }) {
  const { lang, setLang } = useLang();
  return (
    <div className="row" style={{ gap: 4, flexWrap: 'wrap' }} data-no-translate role="group" aria-label="Language / Bahasa">
      {!compact && <span className="label">Bahasa / Language</span>}
      {LANGS.map((l) => (
        <button key={l.id} type="button" className={`btn btn-sm${lang === l.id ? ' btn-primary' : ' btn-ghost'}`} aria-pressed={lang === l.id} title={l.label} onClick={() => setLang(l.id)}>
          {compact ? l.short : l.label}
        </button>
      ))}
    </div>
  );
}

/** The Deputy OGM or the Deputy Operations Director, named in the org chart, stands in for the head (23 Nov 2026). */
function standsInForOpsHead(u: { deputyOf?: string[] }): boolean {
  return (u.deputyOf ?? []).some((k) => k === 'c_goodwill' || k === 'c_sasateam');
}

export function App() {
  const [lang, setLangState] = useState<Lang>(savedLang);
  const setLang = useCallback((l: Lang) => {
    saveLang(l);
    setLangState(l);
  }, []);
  // The translator watches the whole page, so drawers, toasts and pop-ups follow the language too.
  useEffect(() => startTranslator(document.body, lang), [lang]);
  // Staff ease recheck (29 Nov 2026): long tables open short; wide tables are cards on a phone.
  useEffect(() => startLongTables(document.body, () => lang), [lang]);
  // Button research (Fauzan, 5 Dec 2026): greyed buttons say why, final steps ask once, long tab rows are a menu on a phone.
  useEffect(() => startButtonRules(() => lang), [lang]);
  useEffect(() => startTabMenus(() => lang), [lang]);
  const langValue = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return (
    <LangCtx.Provider value={langValue}>
      <AppBody />
    </LangCtx.Provider>
  );
}

function AppBody() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(true);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  // Why the sign-in screen is showing, when it is not simply a first visit.
  const [notice, setNotice] = useState<string | null>(null);
  // No signal when the app opened: the last person signed in here can still fill site surveys (sent later).
  const [offlineOwner, setOfflineOwner] = useState<{ id: string; name: string } | null>(null);
  const signedIn = useRef(false);
  signedIn.current = !!me;
  const lockMinutes = useRef(60);
  if (me) lockMinutes.current = me.lockMinutes ?? idleMinutesFor(me.user ?? me);

  useEffect(() => {
    api.me().then(
      (m) => {
        setMe(m);
        setBooting(false);
      },
      (e) => {
        // 401 is a first visit or an ended session; anything else (account not linked, not in the pilot, server
        // down) is said on the sign-in screen instead of silently showing it again.
        if (!(e instanceof ApiError) || e.status !== 401) setNotice(e instanceof Error ? e.message : String(e));
        if (!(e instanceof ApiError))
          // Only a real loss of signal opens the offline survey screen. When the server answers its health check, the
          // signal is fine and the fault is Prima's (staging 15 Dec 2026: a sign-in fault showed "No signal"), so the
          // sign-in screen says so instead.
          void serverReachable()
            .then((up) => {
              if (up) {
                setNotice('Prima could not open your account just now. Your signal is fine: this is a fault in Prima. Try again in a few minutes, or tell IT support.');
                return;
              }
              return lastOwner().then((o) => setOfflineOwner(o));
            })
            .catch(() => undefined)
            .finally(() => setBooting(false));
        else setBooting(false);
      },
    );
  }, []);

  // Agentic Office: this person's access was changed there: ask who they are again, so the menu follows.
  useEffect(
    () =>
      onOfficeAccess(() => {
        if (!signedIn.current) return;
        api.me().then((m) => setMe(m), () => undefined);
      }),
    [],
  );

  useEffect(() => {
    const ended = (e: Event) => {
      if (!signedIn.current) return;
      setNotice(
        (e as CustomEvent).detail === 'locked' || /locked|signed out of Prima|sign-in check/.test(String((e as CustomEvent).detail ?? ''))
          ? String((e as CustomEvent).detail) === 'locked'
            ? `Prima locked after ${lockMinutes.current} minutes with no use. Sign in again to continue.`
            : String((e as CustomEvent).detail)
          : 'Your sign-in has ended. Sign in again to continue.',
      );
      setMe(null);
    };
    window.addEventListener(SESSION_ENDED, ended);
    return () => window.removeEventListener(SESSION_ENDED, ended);
  }, []);

  // Idle lock (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK): a tab left alone past the person's limit locks itself, even
  // when no request goes out; the server refuses the old tab too. The test link (demo) never locks.
  useEffect(() => {
    // The shared site phone stays signed in at the post; each guard signs every line with their own PIN.
    if (!me || api.mode !== 'server' || me.user.role === 'site_device') return;
    const limit = lockMinutes.current * 60;
    const t = window.setInterval(() => {
      if (idleSeconds() <= limit) return;
      markLocked();
      window.dispatchEvent(new CustomEvent(SESSION_ENDED, { detail: 'locked' }));
    }, 30_000);
    return () => window.clearInterval(t);
  }, [me]);

  // A guard's own phone has its own enrolment and face-plus-PIN sign-in (third audit item 2), opened by the office link.
  // In the Android or iPhone guard app (apps/guard-app) there is only the guard screen.
  const [guardMode, setGuardMode] = useState(() => isNativeApp() || location.hash.startsWith('#guard-phone'));
  useEffect(() => {
    const onHash = () => setGuardMode(isNativeApp() || location.hash.startsWith('#guard-phone'));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (guardMode)
    return (
      <ToastHost>
        <GuardPhoneApp
          onLeave={() => {
            history.replaceState(null, '', location.pathname);
            setGuardMode(false);
          }}
        />
      </ToastHost>
    );
  if (booting) return <Loading what="Prima Secure App" />;
  if (offlineOwner && !me)
    return (
      <ToastHost>
        <div className="app" style={{ padding: 16, maxWidth: 760, margin: '0 auto' }}>
          <div className="notice" data-tone="warn" style={{ marginBottom: 12 }}>
            No signal, so Prima cannot open fully. {offlineOwner.name}, you can fill in site surveys now; they are sent when you open Prima with a signal.
            <div style={{ marginTop: 8 }}>
              <button className="btn" onClick={() => window.location.reload()}>
                Try again with signal
              </button>
            </div>
          </div>
          <SurveysView ownerId={offlineOwner.id} offline />
        </div>
      </ToastHost>
    );
  return (
    <ToastHost>
      <RefreshContext.Provider value={{ version, bump }}>
        {me ? (
          <Shell
            key={me.user.id}
            me={me}
            onSwitch={setMe}
            onSignOut={() => {
              // Signing out clocks staff out (Fauzan, 27 Oct 2026).
              void forgetOwner().catch(() => undefined);
              api
                .staffSessionEnd()
                .catch(() => undefined)
                .then(() => api.signOut?.())
                .catch(() => undefined);
              setMe(null);
            }}
            onReset={async () => {
              await api.reset?.();
              bump();
            }}
          />
        ) : (
          <SignIn
            key={notice ?? ''}
            notice={notice}
            onSignedIn={(m) => {
              setNotice(null);
              setMe(m);
            }}
          />
        )}
      </RefreshContext.Provider>
    </ToastHost>
  );
}

function Shell({ me, onSignOut, onReset, onSwitch }: { me: Me; onSignOut: () => void; onReset: () => void; onSwitch: (me: Me) => void }) {
  const role = me.user.role;
  const isGroup = role === 'director' || role === 'pwvsb_officer';
  const dept = me.user.department;
  const leader = isGroupLeader(me.user);
  const { bump } = useContext(RefreshContext);
  // Agentic Office: opened ahead hidden (?warm=1), Prima waits to be shown before clocking in / sending / polling.
  const shown = useSyncExternalStore(onShown, isShown);
  const agentic = inOffice && me.office?.primaOnly !== true;
  useActivityBeat(inOffice && shown);
  // Opening the system signed in clocks staff in; the clock runs until they sign out, idle or asleep (Fauzan, 27 Oct 2026).
  useEffect(() => {
    if (!shown) return;
    api.staffSessionStart().then(bump, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.user.id, shown]);
  // Site surveys made with no signal are sent when the app is open with a signal, whatever screen is showing.
  useEffect(() => {
    if (!shown || me.user.integration || me.user.role === 'site_device' || me.user.role === 'guard') return;
    const send = () => void syncSurveys(me.user.id).catch(() => undefined);
    send();
    // Keep this person's company, lead and site names on the phone, so the survey screen opens even with no signal
    // next time, without first visiting it with a signal.
    // Signed in as yourself: a different person kept from before (e.g. someone viewed as on staging before 16 Dec 2026)
    // is forgotten first, so the offline screen never greets you by another name. Their unsent surveys stay.
    void (async () => {
      if (viewAsTarget()) return;
      const kept = await ownerId().catch(() => null);
      if (kept && kept !== me.user.id) await forgetOwner().catch(() => undefined);
      if (api.mode === 'demo') return;
      const s = await api.siteSurveySetup();
      if (s.user.id === me.user.id && s.companies.length) await rememberSetup(s);
    })().catch(() => undefined);
    window.addEventListener('online', send);
    // A weak signal may never fire "online": try again every two minutes while the app is open.
    const timer = window.setInterval(send, 120_000);
    return () => {
      window.removeEventListener('online', send);
      window.clearInterval(timer);
    };
  }, [me.user.id, me.user.integration, me.user.role, shown]);
  const first = (leader ? ROLE_FIRST.leader : ROLE_FIRST[dept ? `${role}:${dept}` : role]) ?? ROLE_FIRST[role] ?? [];
  // Staff clock in daily, so My clock sits right after the first screen (Fauzan, 26 Oct 2026).
  const rank = (v: ViewName) =>
    v === 'clock' ? 0.5 : v === 'work' ? 0.6 : me.user.branchId && v === 'branchwork' ? 0.7 : first.includes(v) ? first.indexOf(v) : first.length;
  // Group data is for group leadership only: CEO, COO, Finance Director, Chief of Staff, Deputy Chief of Staff,
  // Chairman and Vice Chairman. Other PWVSB staff see only their own line of work (Fauzan, 26 Oct 2026).
  const LINE: Partial<Record<NonNullable<User['department']>, ViewName[]>> = {
    operations: [
      'ops',
      'cmsready',
      'purchasing',
      'clients',
      'contracts',
      'requests',
      'ja',
      'pdpa',
      'hostels',
      'sites',
      'roster',
      'guardroster',
      'area',
      'duty',
      'cleaning',
      'sitestock',
      'people',
      'attendance',
      'sitehours',
      'salarycalc',
      'advances',
  'statutory',
  'arrivalcash',
  'loans',
      'cases',
      'fwm',
      'socso',
      'reports',
      'meetings',
      'clock',
      'surveys', 'quality'
    ],
    hr: ['hr', 'ja', 'people', 'socso', 'staffclock', 'hostels', 'claims', 'staffpay', 'sitehours', 'guardpay', 'advances', 'arrivalcash', 'loans', 'statutory', 'reports', 'meetings', 'clock', 'quality'],
    // Arms Control sees arms matters only (Fauzan, 25 Oct 2026).
    arms_control: ['arms', 'cms', 'cases', 'audit', 'reports', 'meetings', 'clock', 'cmsready'],
    cms: ['cms', 'ja', 'arms', 'fleet', 'clock', 'cmsready'],
    director_office: ['doa', 'commercial', 'guardpay', 'reports', 'meetings', 'clock'],
    marketing: ['marketing', 'commercial', 'reports', 'meetings', 'clock'],
    chief_of_staff: ['requests', 'claims', 'staffpay', 'insurance', 'corporate', 'reports', 'meetings', 'clock'],
    // FWM: foreign workers, their movements and hostels only, no tenders or other modules (Fauzan, 26 Oct 2026).
    fwm: ['arrivalcash', 'fwm', 'fwcost', 'fwstat', 'ja', 'hostels', 'people', 'reports', 'meetings', 'clock'],
    pdpa: ['pdpa', 'fleet', 'reports', 'meetings', 'clock'],
    transport: ['fleet', 'reports', 'meetings', 'clock'],
    asset: ['assets', 'reports', 'meetings', 'clock'],
    finance: ['finance', 'staffpay', 'guardpay', 'advances', 'arrivalcash', 'loans', 'statutory', 'assets', 'credit', 'purchasing', 'items', 'websites', 'reports', 'meetings', 'clock', 'fwcost', 'fwstat'],
    // Audit fix 5 (Fauzan, 1 Dec 2026): IT reads guard names and staff numbers only.
    it: ['it', 'items', 'websites', 'connections', 'continuity', 'reports', 'meetings', 'clock', 'people'],
    legal: ['credit', 'governance', 'corporate', 'reports', 'meetings', 'clock', 'registers'],
    // Items and equipment left out (walkthrough 1 Dec 2026): the item register refuses ACT staff; the ACT Director sees it as a group leader.
    audit: ['act', 'guardroster', 'payformulas', 'statutory', 'sitehours', 'salarycalc', 'grc', 'audit', 'selfaudit', 'websites', 'reports', 'meetings', 'clock', 'renewals', 'cleaning', 'registers', 'quality'],
    // Procurement and Inventory: 1 executive and 2 storekeepers under the OGM (Fauzan, 27 Oct 2026).
    procurement: ['purchasing', 'items', 'reports', 'meetings', 'clock', 'sitestock', 'quality'],
  };
  const nav = NAV.filter(
    (n) =>
      (leader ? n.roles.includes('director') : n.roles.includes(role)) &&
      (role !== 'pwvsb_officer' ||
        leader ||
        n.view === 'mine' ||
        n.view === 'claims' ||
        n.view === 'staffpay' ||
        n.view === 'memos' ||
        // Anyone can be invited to a meeting or own a meeting action, so every office sign-in reaches Meetings (5 Nov 2026).
        n.view === 'meetings' ||
        n.view === 'fleet' ||
        n.view === 'it' ||
        n.view === 'it-metrics' ||
        n.view === 'work-kpi' ||
        n.view === 'hr-it-intake' ||
        n.view === 'archive' ||
        n.view === 'data-cleanup' ||
        n.view === 'integrity' ||
        n.view === 'assistant' ||
        n.view === 'staff-directory' ||
        n.view === 'orgchart' ||
        n.view === 'posts' ||
        n.view === 'postings' ||
        n.view === 'training' ||
        n.view === 'accounts' ||
        n.view === 'shared-logins' ||
        n.view === 'it-procurement' ||
        n.view === 'grc' ||
        n.view === 'act' ||
        n.view === 'rba' ||
        n.view === 'handovers' ||
        n.view === 'connections' ||
        n.view === 'jaswitch' ||
        (n.view === 'payreq' && finRequestInMenu(me.user)) ||
        (n.view === 'corporate' && !!me.user.corpSecretary) ||
        // The IT Manager sees the IT team's clock, view only (Fauzan, 28 Oct 2026).
        (n.view === 'staffclock' && dept === 'it' && me.user.itRole === 'manager') ||
        n.view === 'work' ||
        (n.view === 'items' && ['om', 'regional', 'ogm', 'ops_director'].includes(me.user.opsTier ?? '')) ||
        (n.view === 'branchwork' && (dept === 'audit' || dept === 'cms' || ['om', 'regional', 'ogm', 'ops_director', 'coo'].includes(me.user.opsTier ?? ''))) ||
        (LINE[dept!] ?? ['clock']).includes(n.view)) &&
      // Far branches: the branch manager, the company manager, OM and above, ACT and CMS; not other admin executives.
      (n.view !== 'it-procurement' || (!me.user.integration && (leader || ['it','finance','audit'].includes(dept??'')))) &&
      // Staff walkthrough (1 Dec 2026): show a screen only to those its server lets in. Recruitment cost, arrival cash and
      // the Nepali EPF/SOCSO recharge are for the Finance teams and the FD, not Finance staff outside a team.
      (!['fwcost', 'fwstat', 'arrivalcash'].includes(n.view) || leader || dept !== 'finance' || me.user.financeTeam != null || me.user.leadership === 'finance_director') &&
      // Operations staff with no post on the ladder (group monitoring) cannot open Regional ops, site rosters, duty plans or site stock.
      (!['guardroster', 'duty', 'sitestock', 'ops'].includes(n.view) || leader || dept !== 'operations' || !!me.user.opsTier) &&
      (n.view !== 'it-metrics' || !me.user.integration) &&
      (n.view !== 'marketing' || dept === 'marketing' || role === 'director' || ['coo', 'ceo'].includes(me.user.opsTier ?? '')) &&
      (n.view !== 'work-kpi' || !!workKpiScope(me.user, [], me.now.slice(0, 10))) &&
      // Salary calculator: the OM and above, ACT and group leadership (Fauzan, 6 Nov 2026).
      (n.view !== 'salarycalc' || leader || dept === 'audit' || ['om', 'regional', 'ogm', 'ops_director', 'coo', 'ceo'].includes(me.user.opsTier ?? '')) &&
      // IT gaps D1 (Fauzan, 23 Nov 2026: one door for a new joiner): the staged HR-IT intake leaves the menu; Accounts and
      // Access is the door, and IT works joiners and leavers from "From HR" on IT > Joining and leaving. Records stay.
      n.view !== 'hr-it-intake' &&
      (n.view !== 'archive' || archiveAllowed(me.user, me.now.slice(0, 10))) &&
      (n.view !== 'data-cleanup' || dataCleanupAllowed(me.user)) &&
      (n.view !== 'assistant' || assistantAllowed(me.user)) &&
      (n.view !== 'staff-directory' ||
        (!me.user.integration && (dept === 'hr' || dept === 'it' || ['cos', 'deputy_cos'].includes(me.user.leadership ?? '') || me.user.opsTier === 'ceo'))) &&
      (n.view !== 'accounts' ||
        (!me.user.integration &&
          ((dept === 'it' && ['manager', 'lead', 'executive'].includes(me.user.itRole ?? '')) || dept === 'hr' || ['cos', 'deputy_cos'].includes(me.user.leadership ?? '') || me.user.opsTier === 'ceo'))) &&
      (n.view !== 'shared-logins' || !me.user.integration) &&
      (n.view !== 'it-extraction' || (!me.user.integration && me.user.id === 'u-fauzan' && me.user.opsTier === 'ceo')) &&
      // Every office staff member checks their own Microsoft 365 connections; the server checks role and identity again.
      (n.view !== 'connections' || !me.user.integration) &&
      (n.view !== 'branchwork' || role !== 'admin_exec' || !!me.user.branchId) &&
      // Claims: staff with their own record (not guards or officers), HR and the Chief of Staff (Fauzan, 26 Oct 2026).
      (n.view !== 'claims' || (!!me.user.personId && me.user.opsTier !== 'patrol') || dept === 'hr' || dept === 'chief_of_staff' || me.user.opsTier === 'coo' || !!me.user.actingCoo) &&
      // Staff payroll: HR, Finance teams, group leadership, the company manager, and staff for their own payslips.
      (n.view !== 'staffpay' ||
        leader ||
        dept === 'hr' ||
        (dept === 'finance' && me.user.financeTeam != null) ||
        role === 'company_manager' ||
        (!!me.user.personId && role !== 'supervisor' && me.user.opsTier !== 'patrol')) &&
      // Guard pay: HR, Finance teams, group leadership (the COO approves) and the company manager for their own company.
      (n.view !== 'guardpay' || leader || dept === 'hr' || dept === 'director_office' || (dept === 'finance' && me.user.financeTeam != null) || role === 'company_manager') &&
      // Advances: the OM, the Operations Director and OGM, HR, Finance teams and group leadership.
      (n.view !== 'arrivalcash' || me.user.opsTier === 'ceo' || dept === 'finance' || (dept === 'fwm' && me.user.fwmRole === 'manager')) &&
      (n.view !== 'loans' || leader || dept === 'hr' || (dept === 'finance' && me.user.financeTeam != null) || ['coo', 'ceo'].includes(me.user.opsTier ?? '')) &&
      (n.view !== 'statutory' || leader || dept === 'hr' || dept === 'audit' || (dept === 'finance' && me.user.financeTeam != null) || ['coo', 'ceo'].includes(me.user.opsTier ?? '')) &&
      (n.view !== 'advances' || leader || dept === 'hr' || (dept === 'finance' && me.user.financeTeam != null) || ['om', 'regional', 'ogm', 'ops_director', 'coo', 'ceo'].includes(me.user.opsTier ?? '')) &&
      // Company secretary: group leadership (the Chief of Staff and Deputy approve changes), the company manager and admin executives.
      (n.view !== 'corporate' || role !== 'pwvsb_officer' || leader || dept === 'legal' || dept === 'chief_of_staff' || !!me.user.corpSecretary) &&
      (n.view !== 'renewals' || role !== 'pwvsb_officer' || leader || dept === 'audit') &&
      (n.view !== 'credit' || role !== 'pwvsb_officer' || leader || !!me.user.creditOfficer || dept === 'legal') &&
      (n.view !== 'contracts' || dept !== 'operations' || leader || ['om', 'regional', 'ogm', 'ops_director'].includes(me.user.opsTier ?? '')) &&
      // Finance: the Finance Director, the CEO, the Chairman and Vice Chairman, and Finance team members only.
      (n.view !== 'finance' ||
        ['finance_director', 'chairman', 'vice_chairman'].includes(me.user.leadership ?? '') ||
        isActHead(me.user) ||
        me.user.opsTier === 'ceo' ||
        // The COO sees only his payment approvals there (Fauzan, 1 Nov 2026: approval by subject matter).
        me.user.opsTier === 'coo' ||
        (dept === 'finance' && me.user.financeTeam != null)) &&
      // Hostel bills in operations: the Operations Director and OGM approve; other operations staff do not see them.
      // Vehicles: not for guards and officers (they do not request vehicles here).
      (n.view !== 'fleet' || me.user.opsTier !== 'patrol') &&
      // A far-branch manager runs the branch, not the company office.
      (n.view !== 'office' || !me.user.branchId) &&
      (n.view !== 'requests' || dept !== 'operations' || leader || ['om', 'ogm', 'ops_director'].includes(me.user.opsTier ?? '')) &&
      (n.view !== 'clients' || dept !== 'operations' || leader || ['om', 'regional', 'ogm', 'ops_director', 'patrol'].includes(me.user.opsTier ?? '')) &&
      // Procurement sits under the OGM, so operations sees it only as OGM or Operations Director.
      (n.view !== 'purchasing' || dept !== 'operations' || leader || ['ogm', 'ops_director'].includes(me.user.opsTier ?? '') || standsInForOpsHead(me.user)) &&
      // CMS: the CMS, Arms Control, and the COO or higher; not the other group leaders (bug found 27 Oct 2026).
      (n.view !== 'cms' || seesArmsDetail(me.user)) &&
      (n.view !== 'pdpa' || dept !== 'operations' || leader || me.user.opsTier === 'ops_director' || (me.user.deputyOf ?? []).includes('c_sasateam')) &&
      // The OM does the weekly and monthly hostel checks and damage reports (FW-7; workflow check, 12 Dec 2026).
      (n.view !== 'hostels' || dept !== 'operations' || leader || ['om', 'ops_director', 'ogm'].includes(me.user.opsTier ?? '') || standsInForOpsHead(me.user)) &&
      // Everyone has their own details and clock, except the CEO, Chairman and Vice Chairman (Fauzan, 26 Oct 2026).
      (n.view !== 'mine' || !!me.user.personId) &&
      (n.view !== 'clock' || hasOwnStaffRecord(me.user)) &&
      // Arms detail: CMS, Arms Control, COO or higher, the company manager and the supervisor for their own people (Fauzan, 26 Oct 2026).
      (n.view !== 'arms' || !isGroup || seesArmsDetail(me.user) || switchesArmsTrading(me.user)) &&
      // An admin executive sees Arms only as the Amra or on a vault's written authorised list (B1, 23 Nov 2026).
      (n.view !== 'arms' || role !== 'admin_exec' || (me.keptVaultCompanyIds ?? []).length > 0) &&
      // Operations sees foreign workers only as OM or Regional OM; the FWM despatch sees tasks.
      (n.view !== 'fwm' || dept !== 'operations' || leader || ['om', 'regional'].includes(me.user.opsTier ?? '')) &&
      (dept !== 'fwm' || me.user.fwmRole !== 'despatch' || n.view === 'fwm' || n.view === 'clock') &&
      // The JA Group app owns foreign worker management (rule SYS-JA-OWNS); Prima's own screen is switched off, not deleted.
      (n.view !== 'quality' || me.user.procRole !== 'storekeeper') &&
      (n.view !== 'fwm' || !jaOwns('fwm')) &&
      (n.view !== 'hostels' || !jaOwns('hostels')) &&
      // JA data: operations sees it as OM or above; the FWM despatch does not.
      (n.view !== 'ja' || dept !== 'operations' || leader || ['om', 'regional', 'ogm', 'ops_director'].includes(me.user.opsTier ?? '')) &&
      (n.view !== 'ja' || dept !== 'fwm' || me.user.fwmRole !== 'despatch') &&
      (n.view !== 'ja' || role !== 'supervisor' || !!me.user.opsTier) &&
      (n.view !== 'jaswitch' || canSeeJaSwitch(me.user)),
  )
    // Pilot phase: the pilot users run the whole system with their own menus, so every module keeps running (Fauzan, 28 Oct 2026).
    .map((n) => (n.view === 'mine' && role !== 'guard' && role !== 'supervisor' ? { ...n, label: 'My details' } : n))
    // Officers only assess their guards there: a plain name, no standards (staff-usability rule, 5 Nov 2026).
    .map((n) => (n.view === 'quality' && role === 'supervisor' ? { ...n, label: 'Guard skills' } : n))
    .map((n) => (n.view === 'quality' && dept === 'procurement' && !leader ? { ...n, label: 'Supplier ratings' } : n))
    .map((n) => (n.view === 'people' && (dept === 'hr' || leader) ? { ...n, label: 'People' } : n))
    .sort((a, b) => rank(a.view) - rank(b.view));
  const initialView = (): ViewName => {
    const h = location.hash.slice(1) as ViewName;
    return VIEW_TOKENS.includes(h) && nav.some((x) => x.view === h) ? h : nav[0].view;
  };
  const [route, setRoute] = useState<Route>({ view: initialView() });
  const [moreOpen, setMoreOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // Accessibility safety net (2 Dec 2026): a field a screen left without a name borrows the words next to it.
  useEffect(() => (contentRef.current ? watchFieldNames(contentRef.current) : undefined), []);
  // Staff ease recheck (29 Nov 2026): a screen with nothing for this person leaves the menu (it stays reachable by link).
  const pilots = me.companies.filter((c) => c.isPilot);
  const [companyId, setCompanyId] = useState<string>((pilots[0] ?? me.companies[0])?.id ?? '');
  // IT searches guard names across the group with no company chosen (lost-features fix F4, 12 Dec 2026).
  const itNames = me.user.role === 'pwvsb_officer' && me.user.department === 'it' && !me.user.integration;
  const quiet = useQuietScreens(me.user.id, nav.map((n) => n.view).filter((v) => !(itNames && v === 'people')), companyId);
  const menu = nav.filter((n) => !quiet.has(n.view) || n.view === route.view);
  // Phones show four tabs; the rest and Switch person live under More.
  const tabNav = menu.length > 5 ? menu.slice(0, 4) : menu;
  const moreNav = menu.length > 5 ? menu.slice(4) : [];
  // The person's own first screens (and the clock and work list) head the menu as "Main screens".
  const mainCount = menu.filter((n) => rank(n.view) < first.length).length;
  const company = me.companies.find((c) => c.id === companyId);
  const [clock, setClock] = useState(me.now);
  // Start each sign-in at the top, not where the sign-in list was scrolled to.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!shown) return;
    const t = setInterval(
      () =>
        api
          .me()
          .then((m) => setClock(m.now))
          .catch(() => undefined),
      30_000,
    );
    return () => clearInterval(t);
  }, [shown]);

  const go = useCallback((r: Route) => {
    setRoute(r);
    try {
      history.replaceState(null, '', `#${r.view}`);
    } catch {
      /* ignore */
    }
    window.scrollTo(0, 0);
  }, []);
  // Find anything (idea 1, 12 Dec 2026): a record opens on its own screen, only one in this person's menu.
  const findRecords = (q: string, close: () => void) => (
    <FindRecords
      q={q}
      canOpen={(h) => nav.some((n) => n.view === h.go.view)}
      onOpen={(h) => {
        close();
        setMoreOpen(false);
        if (h.go.companyId) setCompanyId(h.go.companyId);
        setScreenTarget(h.go.leadId ? { view: h.go.view, anchor: `lead-${h.go.leadId}` } : null);
        go({ view: h.go.view as ViewName, siteId: h.go.siteId, personId: h.go.personId, caseId: h.go.caseId, clientId: h.go.clientId });
      }}
    />
  );

  // A first screen that turns out to have nothing for this person (retest of 6 Dec 2026: Marketing staff landed on the
  // paused Marketing desk) gives way to their next menu screen; a screen opened by its link stays.
  const landed = useRef(!VIEW_TOKENS.includes(location.hash.slice(1) as ViewName));
  useEffect(() => {
    if (!landed.current || !quiet.has(route.view)) return;
    landed.current = false;
    const next = nav.find((n) => !quiet.has(n.view));
    if (next) go({ view: next.view });
  }, [quiet, route.view, nav, go]);
  useEffect(() => {
    if (route.view !== nav[0]?.view) landed.current = false;
  }, [route.view, nav]);

  const navKey = nav.map((n) => n.view).join(',');
  // Agentic Office (office-embed.ts): it opens a screen ('#clock'), hears which one is open, and gets this
  // person's menu for its sidebar / clock card (sections from NavMenu's own grouping).
  useEffect(
    () =>
      onOfficeGo((h) => {
        const v = h.slice(1).split('/')[0] as ViewName;
        if (VIEW_TOKENS.includes(v) && navKey.split(',').includes(v)) go({ view: v });
      }),
    [navKey, go],
  );
  useEffect(() => {
    if (!framed) return;
    tellOffice({ type: 'route', hash: `#${route.view}`, view: route.view, space: null, label: nav.find((n) => n.view === route.view)?.label ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.view, navKey]);
  const { lang: primaLang } = useLang();
  const menuKey = menu.map((n) => n.view).join(',');
  useEffect(() => {
    if (!framed) return;
    const item = (n: { view: ViewName; label: string }) => ({ view: n.view, label: tr(n.label, primaLang) });
    tellOffice({
      type: 'menu',
      lang: primaLang,
      apps: groupMenu(menu, mainCount).map((g) => ({ id: g.id, title: tr(g.label, primaLang), section: true, screens: g.items.map(item) })),
      screens: [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuKey, mainCount, primaLang]);
  // This person's own menu screens are fetched quietly once the first screen is up, so later opens are quick.
  useEffect(() => preloadScreens(navKey.split(',') as ViewName[]), [navKey]);
  const canOpen = useCallback((v: ViewName) => navKey.split(',').includes(v), [navKey]);
  const ctx = useMemo<AppCtx>(() => ({ me, companyId, company, setCompanyId, go, isGroup, canOpen }), [me, companyId, company, go, isGroup, canOpen]);

  const view = (() => {
    switch (route.view) {
      case 'home':
        return <HomeView />;
      case 'overview':
        return <Overview />;
      case 'company':
        return <CompanyView />;
      case 'sites':
        return <Sites openSiteId={route.siteId} />;
      case 'roster':
        return <RosterView siteId={route.siteId} />;
      case 'guardroster':
        return <GuardRosterView />;
      case 'area':
        return <AreaTodayView />;
      case 'cleaning':
        return <CleaningView openSiteId={route.siteId} />;
      case 'duty':
        return <DutyView openSiteId={route.siteId} />;
      case 'sitestock':
        return <SiteStockView openSiteId={route.siteId} />;
      case 'people':
        return <People openPersonId={route.personId} />;
      case 'attendance':
        return <AttendanceView />;
      case 'cases':
        return <Cases openCaseId={route.caseId} />;
      case 'compliance':
        return <ComplianceView />;
      case 'commercial':
        return <CommercialView openTenderId={route.tenderId} />;
      case 'ops':
        return <OpsView />;
      case 'hr':
        return <HrView />;
      case 'insurance':
        return <InsuranceView />;
      case 'arms':
        return <ArmsView />;
      case 'cms':
        return <CmsView />;
      case 'cmsready':
        return <CmsReadinessView />;
      case 'audit':
        return <AuditView />;
      case 'device':
        return <Device />;
      case 'mine':
        // D2 (Fauzan, 23 Nov 2026): everyone can ask the PDPA officer about their own personal data.
        return me.user.role === 'guard' ? (
          <>
            <MyDuty />
            <MyGuardRosterPanel />
            <AskMyDataPanel />
          </>
        ) : (
          <>
            <MyDuty />
            <AskMyDataPanel />
          </>
        );
      case 'clock':
        return <MyClockView />;
      case 'staffclock':
        return <StaffClockBoardView />;
      case 'work':
        return <WorkView />;
      case 'branchwork':
        return <BranchWorkView />;
      case 'socso':
        return <SocsoView />;
      case 'hostels':
        return <HostelsView />;
      case 'fwcost':
        return <FwCostView />;
      case 'fwstat':
        return <FwStatView />;
      case 'claims':
        return <ClaimsView />;
      case 'memos':
        return <MemosView />;
      case 'pdpa':
        return <PdpaView />;
      case 'fleet':
        return <FleetView />;
      case 'clients':
        return <ClientsView openClientId={route.clientId} />;
      case 'office':
        return <OfficeView />;
      case 'requests':
        return <RequestsView />;
      case 'payreq':
        return <PaymentRequestsView />;
      case 'ja':
        return <JaView />;
      case 'jaswitch':
        return <JaSwitchView />;
      case 'assets':
        return <AssetsView />;
      case 'staffpay':
        return <StaffPayView />;
      case 'guardpay':
        return <GuardPayView />;
      case 'advances':
        return <GuardAdvancesView />;
      case 'arrivalcash':
        return <ArrivalCashView />;
      case 'loans':
        return <GuardLoansView />;
      case 'statutory':
        return <StatutoryView />;
      case 'finance':
        return me?.user.opsTier === 'coo' && me.user.role === 'pwvsb_officer' ? <CooPaymentsView /> : <FinanceView />;
      case 'contracts':
        return <ContractsView />;
      case 'branches':
        return <BranchesView />;
      case 'it-metrics':
        return <ItMetrics />;
      case 'work-kpi':
        return <WorkKpiView />;
      case 'it-procurement':
        return <ItProcurement />;
      case 'staff-directory':
        return <StaffDirectory />;
      case 'orgchart':
        return <OrgChart />;
      case 'posts':
        return <StaffPosts />;
      case 'training':
        return <TeamTraining />;
      case 'accounts':
        return <AccountsAccess />;
      case 'archive':
        return <ArchiveView />;
      case 'data-cleanup':
        return <DataCleanupView />;
      case 'integrity':
        return <IntegrityView />;
      case 'assistant':
        return <AssistantView />;
      case 'shared-logins':
        return <SharedLogins />;
      case 'postings':
        return <StaffPostings />;
      case 'hr-it-intake':
        return <HrItIntake />;
      case 'it':
        return <ItView />;
      case 'websites':
        return <WebsitesView />;
      case 'corporate':
        return <CorporateView />;
      case 'renewals':
        return <RenewalsView />;
      case 'credit':
        return <CreditView />;
      case 'purchasing':
        return <PurchasingView />;
      case 'items':
        return <ItemsView />;
      case 'governance':
        return <GovernanceView />;
      case 'quality':
        return <QualityView />;
      case 'grc':
        return <GrcView />;
      case 'registers':
        return <RegistersView />;
      case 'act':
        return <ActView />;
      case 'payformulas':
        return <PayFormulasView />;
      case 'sitehours':
        return <SiteHoursView />;
      case 'salarycalc':
        return <SalaryCalcView />;
      case 'continuity':
        return <ContinuityView />;
      case 'it-extraction':
        return <ItExtractionWorkspace key={me.user.id} actor={me.user} />;
      case 'connections':
        return <ConnectionsView key={me.user.id} userId={me.user.id} />;
      case 'fwm':
        return <FwmView />;
      case 'doa':
        return <DirectorOfficeView />;
      case 'marketing':
        return <MarketingView />;
      case 'reports':
        return <ReportsView />;
      case 'meetings':
        return <MeetingsView />;
      case 'selfaudit':
        return <SelfAuditView />;
      case 'rba':
        return <RbaView />;
      case 'surveys':
        return <SurveysView ownerId={me.user.id} />;
      case 'handovers':
        return <HandoversView />;
    }
  })();

  const companyScoped = ![
    'rba',
    'handovers', 'quality',
    'cmsready',
    'home',
    'overview',
    'compliance',
    'audit',
    'device',
    'cases',
    'hr',
    'ops',
    'insurance',
    'cms',
    'clock',
    'staffclock',
    'work',
    'branchwork',
    'socso',
    'fwm',
    'mine',
    'memos',
    'pdpa',
    'fleet',
    'clients',
    'requests',
    'ja',
    'jaswitch',
    'assets',
    'staffpay',
    'guardpay',
    'advances',
  'statutory',
  'arrivalcash',
  'loans',
    'finance',
    'contracts',
    'branches',
    'it',
    'websites',
    'corporate',
    'renewals',
    'credit',
    'purchasing',
    'governance',
    'grc',
    'registers',
    'act',
    'payformulas',
    'sitehours',
    'salarycalc',
    'continuity',
    'connections',
  'it-extraction',
  ].includes(route.view);

  return (
    <Ctx.Provider value={ctx}>
      {shown && nav.some((n) => n.view === 'clock') && <StaffTracker />}
      {/* Each person accepts the confidentiality rule before using Prima (Fauzan, 28 Oct 2026). */}
      <ConfidentialityGate userId={me.user.id} />
      {/* Arisha, the AI assistant: teaches and guides, never decides (Fauzan, 28 Oct 2026). */}
      {((me.user.id === 'u-fauzan' && me.user.opsTier === 'ceo') ||
        (me.user.id === 'u-fd' && me.user.leadership === 'finance_director') ||
        (me.user.id === 'u-coo' && me.user.opsTier === 'coo') ||
        (me.user.id === 'u-audit' && me.user.actRole === 'lead')) && !me.user.integration && (
        <Arisha key={me.user.id} user={me.user} view={route.view} viewLabel={nav.find((n) => n.view === route.view)?.label ?? route.view} menu={nav.map((n) => n.label)} />
      )}
      <div className="shell">
        <aside className="rail">
          <div className="brand">
            <div className="brand-mark">P</div>
            <div>
              <div className="brand-name">Prima Secure</div>
              <div className="brand-sub">PWVSB Security Group</div>
            </div>
          </div>
          <nav className="nav" aria-label="Main">
            <NavMenu
              items={menu}
              mainCount={mainCount}
              current={route.view}
              onPick={(v) => go({ view: v })}
              variant="rail"
              records={findRecords}
            />
          </nav>
          <div className="rail-foot">
            {agentic && (
              <div className="list" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={openAgentic}>
                  Agentic Office
                </button>
                <button className="btn btn-sm" onClick={openMyAi}>
                  My AI
                </button>
              </div>
            )}
            <div>
              <div style={{ fontWeight: 600 }}>{me.user.name}</div>
              <div className="muted small">{me.user.title}</div>
            </div>
            <LangPicker compact />
            <div className="row">
              <button className="btn btn-sm" onClick={onSignOut}>
                {api.mode === 'demo' ? 'Switch person' : 'Sign out'}
              </button>
              {api.mode === 'demo' && (
                <button className="btn btn-sm btn-ghost" onClick={onReset} title="Start again from fresh made-up data">
                  Reset data
                </button>
              )}
            </div>
          </div>
        </aside>
        <main className="main" id="main-content">
          {!me.user.integration && <CleanupReceiptRecovery key={`${me.user.id}:${route.view}`} owner={me.user.id}/>}
          {!me.user.integration && <ArishaReviewQueue key={me.user.id} user={me.user} companies={me.companies} />}
          {api.mode === 'demo' && demoAdminOn() && <DemoAdminBar me={me} onSwitch={onSwitch} />}
          {api.mode === 'server' && <StaffViewAsBar me={me} />}
          {api.mode === 'demo' && (
            <div className="demo-band">
              <strong>Test version.</strong>
              <span>All people, sites and clients are made up. Changes stay in this browser only.</span>
            </div>
          )}
          <header className="topbar">
            {companyScoped && isGroup ? (
              <label className="row" style={{ gap: 6 }}>
                <span className="label">Company</span>
                <select id="company-select" className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                  <optgroup label="Pilot companies">
                    {pilots.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Other companies (no detailed data yet)">
                    {me.companies
                      .filter((c) => !c.isPilot)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </label>
            ) : (
              <strong>{companyScoped || route.view === 'device' ? company?.name : 'PWVSB Security Group'}</strong>
            )}
            <span className="grow" />
            <span className="muted small hide-sm">{dept === 'it' ? 'Merdeka Network' : ROLE_LABEL[role]}</span>
            {/* Alerts show here as well as in Teams and email (Fauzan, 5 Nov 2026). */}
            {!me.user.integration && role !== 'site_device' && role !== 'guard' && (
              <AlertBell
                key={me.user.id}
                userId={me.user.id}
                canOpen={(v) => nav.some((n) => n.view === v)}
                onOpen={(v) => {
                  const n = nav.find((x) => x.view === v);
                  if (n) go({ view: n.view });
                }}
              />
            )}
            {!me.user.integration && role !== 'site_device' && <ReportProblemButton screen={route.view} />}
            <span className="mono num hide-sm" title="Malaysia time">
              {hhmm(clock)} MYT
            </span>
            {/* On a phone, Switch person / Sign out is under More, so the top bar stays one row. */}
            <button className="btn btn-sm hide-sm" onClick={onSignOut}>
              {api.mode === 'demo' ? 'Switch person' : 'Sign out'}
            </button>
          </header>
          {/* Upload, Key in and Download on every screen and tab (Fauzan, 23 Nov 2026). */}
          <ScreenTools key={`${me.user.id}:${route.view}`} screen={route.view} label={nav.find((n) => n.view === route.view)?.label ?? route.view} contentRef={contentRef} />
          <div ref={contentRef} data-screen-content="">
            <ScreenLoadGuard key={route.view} screen={route.view}>
              <Suspense fallback={<Loading what={nav.find((n) => n.view === route.view)?.label ?? 'this screen'} />}>{view}</Suspense>
            </ScreenLoadGuard>
          </div>
        </main>
        <nav className="tabs" aria-label="Main">
          {tabNav.map((n) => (
            <button key={n.view} aria-current={route.view === n.view ? 'page' : undefined} onClick={() => go({ view: n.view })}>
              <Icon name={n.icon} />
              {/* The whole name, cut to fit: the first word alone read "Payment", "Speak" or "My" (whole-app review). */}
              <span className="tab-label">{n.label}</span>
            </button>
          ))}
          {/* Always shown: More also holds Switch person and the language. */}
          <button aria-current={moreNav.some((n) => n.view === route.view) ? 'page' : undefined} aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
            <Icon name="more" />
            More
          </button>
        </nav>
        {moreOpen && (
          <>
            <div className="scrim" onClick={() => setMoreOpen(false)} />
            <div className="sheet" role="dialog" aria-label="More">
              <NavMenu
                items={moreNav}
                mainCount={Math.max(0, mainCount - tabNav.length)}
                current={route.view}
                onPick={(v) => {
                  setMoreOpen(false);
                  go({ view: v });
                }}
                variant="sheet"
                records={findRecords}
              />
              {agentic && (
                <>
                  <button
                    className="sheet-item"
                    onClick={() => {
                      setMoreOpen(false);
                      openAgentic();
                    }}
                  >
                    <Icon name="company" />
                    Agentic Office
                  </button>
                  <button
                    className="sheet-item"
                    onClick={() => {
                      setMoreOpen(false);
                      openMyAi();
                    }}
                  >
                    <Icon name="device" />
                    My AI
                  </button>
                </>
              )}
              <button
                className="sheet-item"
                onClick={() => {
                  setMoreOpen(false);
                  onSignOut();
                }}
              >
                <Icon name="people" />
                {api.mode === 'demo' ? 'Switch person' : 'Sign out'}
              </button>
              <div className="sheet-item">
                <LangPicker compact />
              </div>
              {api.mode === 'demo' && (
                <button
                  className="sheet-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onReset();
                  }}
                >
                  <Icon name="audit" />
                  Reset test data
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Ctx.Provider>
  );
}

