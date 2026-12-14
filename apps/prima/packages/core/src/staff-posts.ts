import { AccessDenied, CENTRAL_EMPLOYER_IDS, accessClosed, isActHead } from './access';
import { ACCOUNT_TEMPLATES, leaderAccount } from './accounts-access';
import type { AccountTemplate } from './accounts-access';
import { sha256Hex } from './audit';
import {
  SETTERS_BEFORE_MODULE,
  SETTERS_START,
  delegatedSetter,
  postSetters,
  tunesPostSetters,
  type PostSetters,
  type SetterRule,
} from './post-setters';
import { chainOf, onOrgChart, seesWholeChart, setsWholeChart, unitsOfMember, chartHeadsOf } from './org-structure';
import type { OrgLine } from './org-structure';
import { RACI } from './raci';
import { REGIONS } from './regions';
import { RULES } from './rules';
import { MONEY_POSTS } from './integrity';
import { canHeadSector } from './sectors';
import { canSetRunBy, companiesRunBy, runByCompanyId } from './company-office';
import type { RunLink } from './company-office';
import type { PostSector } from './sectors';
import { BadRequest, NotFound } from './service';
import type { Store } from './store';
import { dateOf } from './time';
import type { Id, IsoDate, IsoDateTime, User } from './types';
import { lineManagerOf } from './work';

/**
 * Staff mapping to posts (Fauzan, 28 Nov 2026: "Staff mapping so we can set what staff for what post. What it need to do.
 * What staff underhim", and "Make sure you table out the mapping. So we can see the organizational hierarchy and
 * structure and chart").
 *
 * A post (jawatan) is a job position, not a guard post at a site. The posts are the kinds of account Prima already knows
 * (ACCOUNT_TEMPLATES in accounts-access.ts) plus the leader posts and the few posts set by their own decision, so there
 * is one role model: a person's post is the set of job fields on their account, and those fields are what every screen
 * and approval already checks. This file adds no new permission. It lists, per post: where it sits in the hierarchy,
 * what it must do, what it approves, how many are planned, who fills it and who is under each holder (from the org
 * chart, lineManagerOf).
 *
 * Who sets a post (decision card, 28 Nov 2026: "HR Director or CEO sets directly"): the Chief of Staff, the Deputy Chief
 * of Staff or the CEO, straight away, with a reason; never their own post, never a leader's account, never the CEO's.
 * Each change is kept (prima.post_changes) and audited. On PostgreSQL the app role still may not write accounts: the
 * change goes through prima.set_staff_post (module staff-posts-v1), which checks the same rules again.
 */

/**
 * P189 (Agentic Office, Fitri 11 Dec 2026: "make it the IT, HR, ACTs, CEO and system dev can do add people in each posts";
 * asked whether leader posts too: "Everyone who sets posts"): the leader posts any post setter may fill on Staff posts,
 * each as the account shape Prima's own leaders carry. The CEO stays the CEO's own record; the Sector Head, Deputy FD,
 * credit officer and Branch Manager sit on top of another post (their own steps); officers come from the JA app.
 * Module office-leader-posts-v1 lets prima.set_staff_post do the same on PostgreSQL.
 */
export const LEADER_TEMPLATES: AccountTemplate[] = [
  { key: 'chairman', label: 'Chairman', shape: { role: 'pwvsb_officer', leadership: 'chairman' }, where: 'central' },
  { key: 'vice_chairman', label: 'Vice Chairman', shape: { role: 'pwvsb_officer', leadership: 'vice_chairman' }, where: 'central' },
  {
    key: 'coo',
    label: 'Chief Operating Officer',
    shape: { role: 'pwvsb_officer', department: 'operations', opsTier: 'coo' },
    where: 'central',
  },
  {
    key: 'finance_director',
    label: 'Finance Director',
    shape: { role: 'pwvsb_officer', leadership: 'finance_director' },
    where: 'central',
  },
  {
    key: 'cos',
    label: 'Chief of Staff (HR Director)',
    shape: { role: 'pwvsb_officer', department: 'chief_of_staff', leadership: 'cos' },
    where: 'central',
  },
  {
    key: 'deputy_cos',
    label: 'Deputy Chief of Staff (HR Director)',
    shape: { role: 'pwvsb_officer', department: 'chief_of_staff', leadership: 'deputy_cos' },
    where: 'central',
  },
  { key: 'act_director', label: 'ACT Director', shape: { role: 'pwvsb_officer', department: 'audit', actRole: 'lead' }, where: 'central' },
  {
    key: 'asset_director',
    label: 'Asset Director',
    shape: { role: 'pwvsb_officer', department: 'asset', assetRole: 'director' },
    where: 'central',
  },
  {
    key: 'ogm',
    label: 'Operations General Manager (government)',
    shape: { role: 'pwvsb_officer', department: 'operations', opsTier: 'ogm' },
    where: 'central',
  },
  {
    key: 'ops_director',
    label: 'Operations Director (private)',
    shape: { role: 'pwvsb_officer', department: 'operations', opsTier: 'ops_director' },
    where: 'central',
  },
];
/** Every post Staff posts can fill: the kinds of account (accounts-access.ts) and, P189, the leader posts. */
export const SETTABLE_TEMPLATES: AccountTemplate[] = [...ACCOUNT_TEMPLATES, ...LEADER_TEMPLATES];

/** The job fields that make up a post. Every one is cleared and set again when a post changes. */
export const POST_FIELDS = [
  'role',
  'department',
  'itRole',
  'financeRole',
  'financeAccountManager',
  'fwmRole',
  'procRole',
  'actRole',
  'opsTier',
  'marketingRole',
  'assetRole',
  'leadership',
  'creditOfficer',
] as const;
/** The details some posts need (Finance team, ACT team, side, states, regions). Cleared with the post. */
export const POST_DETAIL_FIELDS = ['financeTeam', 'actTeam', 'opsSector', 'areaStates', 'regionIds'] as const;

export type PostGroup = 'leaders' | 'central' | 'operations' | 'company';

export interface PostDef {
  key: string;
  label: string;
  /** The department, central company or office the post sits in. */
  unit: string;
  group: PostGroup;
  /** The post(s) it reports to by default; the org chart can set another line for one person. */
  reportsTo: string[];
  /** How many are planned (the whole group), or per licensed company. Null: no number decided. */
  planned: { min: number; max: number; perCompany?: boolean } | null;
  /** What the post must do. */
  duties: string[];
  /** What it approves, signs or decides. */
  approves: string[];
  /** The owner decision the post comes from. */
  basis: string;
  /** Whether the CoS, DCoS or CEO may put someone into it here (only the kinds of account Prima can make). */
  settable: boolean;
  /**
   * Dotted (functional) lines (Fauzan, 28 Nov 2026, structure comparison point 3: "Yes"): a post that sets the rules for,
   * serves or monitors another without being its line manager. The solid line stays reportsTo.
   */
  dotted: { to: string; what: string }[];
}

/** The dotted lines, by post. Each restates an owner decision already built into Prima; none is a line manager. */
const DOTTED: Record<string, { to: string; what: string }[]> = {
  company_manager: [
    { to: 'hr', what: 'HR matters: HR governs HR in every company; the company monitors' },
    { to: 'finance_leader', what: 'Company accounts, payments and packs (the Finance team the FD assigns)' },
    { to: 'arms_control', what: 'Vault, firearms and armed jobs' },
  ],
  admin_exec: [{ to: 'hr', what: 'People desk: HR records, leave and claims follow HR' }],
  ops_regional: [{ to: 'company_manager', what: "Each company's guards, sites and clients; the company controls" }],
  ops_om: [{ to: 'company_manager', what: "Each company's guards, sites and clients; the company controls" }],
  patrol_officer: [
    {
      to: 'company_manager',
      what: "A shared officer works for every company they patrol; Guard pay shows each company's share by its guards",
    },
  ],
  cms: [{ to: 'company_manager', what: 'Monitors only; the company controls' }],
  hr: [{ to: 'company_manager', what: "Enters HR records for each company's office staff" }],
  finance_leader: [{ to: 'company_manager', what: 'Serves the companies the FD assigns to the team' }],
  marketing_executive: [{ to: 'company_manager', what: "Prepares tenders in the company's name; the company head approves once" }],
  fwm_manager: [{ to: 'company_manager', what: "Permits and renewals of each company's foreign workers" }],
  transport: [{ to: 'coo', what: 'The COO oversees Transport' }],
  pdpa: [{ to: 'cos', what: 'Consent papers and the face and location consent gate, with the CoS' }],
};

const P = (
  key: string,
  label: string,
  unit: string,
  group: PostGroup,
  reportsTo: string[],
  planned: PostDef['planned'],
  duties: string[],
  approves: string[],
  basis: string,
): PostDef => ({
  key,
  label,
  unit,
  group,
  reportsTo,
  planned,
  duties,
  approves,
  basis,
  settable: SETTABLE_TEMPLATES.some((t) => t.key === key),
  dotted: DOTTED[key] ?? [],
});
const one = { min: 1, max: 1 };
const n = (min: number, max = min) => ({ min, max });

/** Every post in the group, top down. */
export const POSTS: readonly PostDef[] = Object.freeze([
  P(
    'chairman',
    'Chairman',
    'Group board',
    'leaders',
    [],
    one,
    ['Leads the group board.', 'Sees group data.', 'Consents where a rule names the Chairman (variation orders above the limit).'],
    ['Board consents'],
    'Group data access, Fauzan 26 Oct 2026',
  ),
  P(
    'vice_chairman',
    'Vice Chairman',
    'Group board',
    'leaders',
    [],
    one,
    ['Sees group data.', 'Consents to staff salary amounts, promotions and allowance changes after the HR Director.'],
    ['Salary amount consent', 'Promotion consent', 'Allowance consent'],
    'Salary approval, Fauzan 26 Oct and 3 Nov 2026',
  ),
  P(
    'ceo',
    'Chief Executive Officer',
    'Group',
    'leaders',
    [],
    one,
    [
      'Owner and master admin of every system and domain.',
      'Sees everything; Do today and Monitor on the Executive home.',
      'Final rung of the escalation ladders (P1 only).',
      'Runs the database modules release and the switch-ons.',
    ],
    ['Payments (with the FD)', 'Vacancies', "Leaders' accounts", 'Bulk data loads', 'Procurement (with the COO)'],
    'CEO, Fauzan 26 Oct 2026',
  ),
  P(
    'coo',
    'Chief Operating Officer',
    'Group',
    'leaders',
    ['ceo'],
    one,
    [
      'Runs operations, IT, Arms Control and Marketing, and the company offices not yet in a sector.',
      'Publishes memos to all guards and officers.',
      'Oversees Transport.',
      'Final approval of office requests and staff payroll after the CoS.',
    ],
    [
      'Guard and officer salaries',
      'Staff payroll (after the CoS)',
      'Office requests (final)',
      'IT purchases',
      'Procurement (with the CEO)',
    ],
    'Salary approval 26 Oct 2026; org chart 23 Nov 2026',
  ),
  P(
    'finance_director',
    'Finance Director',
    'Finance',
    'leaders',
    ['ceo'],
    one,
    [
      'Runs Finance and the 7 Finance teams; sets the teams each year and assigns each company to a team.',
      'Keeps SQL Account fully used.',
      'Statutory payments and zakat.',
      'Delegates work to the Account Manager.',
    ],
    ['Payments (FD or CEO)', 'Daily cash pay', 'Statutory and zakat payments', 'Credit limits (with the CEO)'],
    'Finance department, Fauzan 27 Oct 2026',
  ),
  P(
    'cos',
    'Chief of Staff (HR Director)',
    'Chief of Staff office',
    'leaders',
    ['ceo'],
    one,
    [
      'HR Director: governs HR in every company.',
      'Publishes memos to all staff.',
      'Approves staff claims, staff payroll and pay changes.',
      'Sets lines and posts in the org chart; names unit heads.',
      'Sets which office runs a company.',
    ],
    ['Staff payroll', 'Pay changes', 'Office leave (HR decides)', 'Office requests', 'Accounts and access', 'Staff posts'],
    'HR Director, Fauzan 27 Oct 2026',
  ),
  P(
    'deputy_cos',
    'Deputy Chief of Staff (HR Director)',
    'Chief of Staff office',
    'leaders',
    ['cos'],
    one,
    ['HR Director with the Chief of Staff.', 'Stands in for what the CoS hands over.'],
    ['As the Chief of Staff, except their own'],
    'HR Director, Fauzan 27 Oct 2026',
  ),
  P(
    'act_director',
    'ACT Director',
    'ACT (Audit, Compliance and Transformation)',
    'leaders',
    ['ceo', 'chairman'],
    one,
    [
      'Sees everything, to audit it.',
      'Leads audit, compliance and transformation across the group.',
      "Reports to the Chairman and the CEO: the audit plan, findings and the ACT Director's appointment go to both; day-to-day admin (leave, claims) to the CEO.",
      'Publishes ACT timings.',
    ],
    ['ACT findings and investigations'],
    'ACT department, Fauzan 27 Oct and 2 Nov 2026; Fauzan 28 Nov 2026: "Yes. Chairman and ceo also"',
  ),
  P(
    'sector_head',
    'Sector Head (also a Company Manager)',
    'Company sector',
    'company',
    ['ceo'],
    null,
    [
      "Leads up to 5 licensed companies' heads, and still heads their own company.",
      'The other company heads in the sector report to them: their work, leave and claims come here.',
      'Set on the Staff posts screen by the CEO or the HR Director.',
    ],
    ['As line manager of the company heads in the sector'],
    'Fauzan, 28 Nov 2026: "We create sector head direct to ceo. Sector head cover 5 companies head. Sector head is also companies head"',
  ),
  P(
    'ogm',
    'Operations General Manager (government)',
    'Goodwill Empire (government operations)',
    'operations',
    ['coo'],
    one,
    [
      'Runs government operations, 7 regions and the store team.',
      'Enters government sites.',
      'Heads Procurement and Inventory and Transport.',
      'Puts patrolling officers under an OM or Regional OM.',
    ],
    ['Escalated government cases', 'Goodwill equipment rental and sale'],
    'Goodwill Empire, Fauzan 2 Nov 2026',
  ),
  P(
    'ops_director',
    'Operations Director (private)',
    'Sasa Team (private operations)',
    'operations',
    ['coo'],
    one,
    ['Runs private operations.', 'Puts private-side patrolling officers under an OM or Regional OM.'],
    ['Escalated private cases'],
    'Private operations study, 23 Nov 2026',
  ),
  P(
    'ops_regional',
    'Regional Operations Manager',
    'Operations',
    'operations',
    ['ogm', 'ops_director'],
    null,
    [
      "Covers several companies' sites in their regions.",
      'Confirms cases escalated by the OMs.',
      'Watches attendance and no-shows across the region.',
    ],
    ['Case confirmation'],
    'Org roles and case escalation, 24-25 Oct 2026',
  ),
  P(
    'ops_om',
    'Operations Manager (OM)',
    'Operations',
    'operations',
    ['ops_regional'],
    null,
    [
      'Covers the sites in their states.',
      'Acts on a guard no-show after 15 minutes; arranges a replacement.',
      'Guard leave and profile for guards and officers.',
      'Cleaning and guard duty plans, site stock, monthly client acknowledgement.',
    ],
    ['Guard leave', 'Officer tasks with proof'],
    'Guard profile and attendance, 25-27 Oct 2026',
  ),
  P(
    'patrol_officer',
    'Patrolling officer',
    'Operations',
    'operations',
    ['ops_om'],
    null,
    ['Patrols up to 60 guards across their sites.', 'Verifies site cases with photo proof.', 'Works in the JA app for guard patrols.'],
    ['Case verification'],
    'Patrol officers, 25 Oct 2026 (stays in the JA app)',
  ),
  P(
    'site_officer',
    'Site officer (stationed)',
    'Operations',
    'operations',
    ['patrol_officer'],
    null,
    ['Leads the guards at one site.', 'Reports cases first, with photo proof.'],
    [],
    'Case escalation, 25 Oct 2026 (stays in the JA app)',
  ),
  P(
    'ops_staff',
    'Operations staff (head office)',
    'Operations',
    'operations',
    ['coo'],
    null,
    ['Supports group operations monitoring.'],
    [],
    'Accounts and Access, 15 Nov 2026',
  ),
  P(
    'it_manager',
    'IT Manager',
    'IT (Merdeka Network)',
    'central',
    ['coo'],
    one,
    [
      'Supervises IT (non-technical).',
      "Checks all IT work, including the IT Lead's; nobody checks their own.",
      'Prepares accounts and access.',
    ],
    ['IT work checks', 'IT purchases (then the COO)'],
    'IT department, Fauzan 27-31 Oct 2026',
  ),
  P(
    'it_lead',
    'IT Lead',
    'IT (Merdeka Network)',
    'central',
    ['it_manager'],
    one,
    ['Leads technical IT work: devices, domains, websites, helpdesk.', 'Prepares accounts and access.'],
    [],
    'IT department, Fauzan 27-28 Oct 2026',
  ),
  P(
    'it_executive',
    'IT Executive',
    'IT (Merdeka Network)',
    'central',
    ['it_lead'],
    n(4),
    ['Helpdesk tickets, devices, staff onboarding, M365 training.', 'Prepares accounts and access.'],
    [],
    'IT department, Fauzan 27 Oct 2026',
  ),
  P(
    'finance_deputy_director',
    'Deputy Finance Director (also leads a Finance team)',
    'Finance',
    'central',
    ['finance_director'],
    one,
    [
      'Leads the 7 Finance team leaders for the FD, so the FD keeps the bank, SQL Account, auditor and tax packs.',
      'Still leads their own Finance team.',
      'Named in the Org chart as deputy of Finance; must be a Finance team leader.',
    ],
    ["Team leaders' work before the FD"],
    'Fauzan, 28 Nov 2026: "Yes and he also one of finance team"',
  ),
  P(
    'finance_leader',
    'Finance team leader',
    'Finance',
    'central',
    ['finance_deputy_director'],
    n(7),
    ['Leads one of the 7 Finance teams for the companies the FD assigns.', 'Bank, payments, auditor and tax packs for those companies.'],
    ['Team checks before the FD'],
    'Finance department, Fauzan 27 Oct 2026',
  ),
  P(
    'finance_deputy',
    'Finance team deputy',
    'Finance',
    'central',
    ['finance_leader'],
    n(7),
    ["Stands in for the team leader; second check on the team's work."],
    [],
    'Finance department, Fauzan 27 Oct 2026',
  ),
  P(
    'finance_data_entry',
    'Finance data entry',
    'Finance',
    'central',
    ['finance_deputy'],
    n(14),
    ["Keys the team's companies into SQL Account."],
    [],
    'Finance department, Fauzan 27 Oct 2026',
  ),
  P(
    'finance_account_manager',
    'Finance Account Manager',
    'Finance',
    'central',
    ['finance_director'],
    one,
    ['Does what the FD delegates in Finance Settings, for the companies named there.'],
    ['Only what the FD delegates'],
    'Fauzan 23 Nov 2026: "It sit below FD, it do what FD delegated"',
  ),
  P(
    'finance_staff',
    'Finance staff (no team)',
    'Finance',
    'central',
    ['finance_director'],
    null,
    ['Finance work outside a team (for example asset finance).'],
    [],
    'Org structure, 23 Nov 2026',
  ),
  P(
    'credit_officer',
    'Credit officer',
    'Finance',
    'central',
    ['finance_director'],
    one,
    ['Watches PWVSB financing to the companies.'],
    ['Credit checks'],
    'V8 and V10 masterplans',
  ),
  P(
    'hr',
    'HR staff (HR Administrator)',
    'HR',
    'central',
    ['cos'],
    null,
    [
      'Enters HR records for office staff in every company; companies monitor only.',
      'Prepares pay changes, leave, claims and accounts and access.',
      'Sees the whole org chart.',
    ],
    [],
    'HR Phase 3, Fauzan 1 Nov 2026',
  ),
  P(
    'cos_office',
    'Chief of Staff office staff',
    'Chief of Staff office',
    'central',
    ['cos'],
    null,
    ['Supports the Chief of Staff.'],
    [],
    'Accounts and Access, 15 Nov 2026',
  ),
  P(
    'fwm_manager',
    'FWM Manager',
    'Foreign Worker Management',
    'central',
    ['cos'],
    one,
    ['Owns permits and renewals for every foreign worker.', 'First rung of the renewal ladder (120, 90, 60 days).'],
    ['FWM tasks with proof'],
    'FWM design, Fauzan 26 Oct 2026',
  ),
  P(
    'fwm_deputy',
    'FWM Deputy Manager',
    'Foreign Worker Management',
    'central',
    ['fwm_manager'],
    one,
    ['Stands in for the FWM Manager.'],
    [],
    'FWM design, Fauzan 26 Oct 2026',
  ),
  P(
    'fwm_executive',
    'FWM Executive',
    'Foreign Worker Management',
    'central',
    ['fwm_deputy'],
    n(3),
    ['Permit papers, renewals, FOMEMA, levy and hostel follow-up.'],
    [],
    'FWM design, Fauzan 26 Oct 2026',
  ),
  P(
    'fwm_despatch',
    'FWM driver cum despatch',
    'Foreign Worker Management',
    'central',
    ['fwm_manager'],
    one,
    ['Carries papers and runs errands; never opens worker records or payslips.'],
    [],
    'FWM design, Fauzan 26 Oct 2026',
  ),
  P(
    'proc_manager',
    'Inventory Manager',
    'Procurement and Inventory',
    'central',
    ['ogm'],
    one,
    ['Runs procurement and the stores.', "Sets Goodwill's rental and sale prices."],
    ['Stock and price changes'],
    'Procurement, Fauzan 27 Oct and 2 Nov 2026',
  ),
  P(
    'proc_executive',
    'Procurement executive',
    'Procurement and Inventory',
    'central',
    ['proc_manager'],
    one,
    ['Gets 3 quotes plus an online price for each purchase.'],
    [],
    'Procurement, Fauzan 27 Oct 2026',
  ),
  P(
    'proc_storekeeper',
    'Storekeeper',
    'Procurement and Inventory',
    'central',
    ['proc_executive'],
    n(2),
    ['Issues and returns stock; counts the store.'],
    [],
    'Procurement, Fauzan 27 Oct 2026',
  ),
  P(
    'act_manager',
    'ACT Manager',
    'ACT (Audit, Compliance and Transformation)',
    'central',
    ['act_director'],
    one,
    ['Leads ACT work across both teams; second checker.'],
    ['Second check on ACT findings'],
    'C6, Fauzan 11 Nov 2026',
  ),
  P(
    'act_auditor',
    'ACT Auditor',
    'ACT (Audit, Compliance and Transformation)',
    'central',
    ['act_manager'],
    n(2),
    ['Audits the workflows of their team (team 1 or 2).'],
    [],
    'ACT department, Fauzan 2 Nov 2026',
  ),
  P(
    'act_enforcement',
    'ACT Enforcement officer',
    'ACT (Audit, Compliance and Transformation)',
    'central',
    ['act_manager'],
    n(2),
    ['Follows up ACT findings in their team (team 1 or 2).'],
    [],
    'ACT department, Fauzan 2 Nov 2026',
  ),
  P(
    'arms_control',
    'Arms Control',
    'Arms Control',
    'central',
    ['coo'],
    null,
    [
      'Arms only: vault, issue and return with RFID, armed jobs, suppliers and price catalogue.',
      'Assigns police help and records it with proof.',
      'CMS roster and settings.',
    ],
    ['Armed job plans'],
    'Arms Control, Fauzan 25 Oct 2026',
  ),
  P(
    'cms',
    'CMS command centre',
    'CMS',
    'central',
    ['arms_control'],
    null,
    ['24/7 monitoring: 1 Head Control and 1 Monitor Officer per shift.', 'Monitors only; the company controls.'],
    [],
    'CMS, Fauzan 25 Oct 2026',
  ),
  P(
    'transport',
    'Transport',
    'Perfect Global Logistics (transport)',
    'central',
    ['ogm'],
    null,
    ['Vehicles, fuel and subsidy cards, fill-up checks.'],
    ['Vehicle requests'],
    'Fleet, 5 Nov 2026; org chart 23 Nov 2026',
  ),
  P(
    'pdpa',
    'PDPA office',
    'PDPA',
    'central',
    ['ops_director'],
    null,
    ['All PDPA matters, including client advice and paper consent.', 'Turns on the face and location consent gate.'],
    ['PDPA requests'],
    'PDPA officer, 26 Oct 2026; under the Operations Director, Fauzan 28 Nov 2026',
  ),
  P(
    'legal',
    'Legal',
    'Legal',
    'central',
    ['cos'],
    null,
    ['Legal matters and legal holds for the group companies.'],
    [],
    'V9 corporate admin',
  ),
  P(
    'director_office',
    'Director Office (DOA)',
    'Director Office',
    'central',
    ['cos'],
    null,
    ['Tender checklists, weekly and monthly reports, meetings, minutes and deadlines.', 'Sets per report which parts must be there.'],
    [],
    'DOA role, 25 Oct 2026; monthly reports 23 Nov 2026',
  ),
  P(
    'marketing_manager',
    'Marketing Manager',
    'Marketing',
    'central',
    ['coo'],
    one,
    ["Prepares and lodges every tender in each company's name.", 'Allows the sites the tender watcher reads.'],
    ['Tender work (never commercial approval)'],
    'Marketing tender desk, Fauzan 22-23 Nov 2026',
  ),
  P(
    'marketing_deputy',
    'Deputy Marketing Manager',
    'Marketing',
    'central',
    ['marketing_manager'],
    one,
    ['Stands in for the Marketing Manager.'],
    [],
    'Marketing tender desk, Fauzan 22-23 Nov 2026',
  ),
  P(
    'marketing_executive',
    'Tender Executive (Marketing)',
    'Marketing',
    'central',
    ['marketing_deputy'],
    n(7),
    ['Prepares tenders for the 5 to 6 companies they hold access to.'],
    [],
    'Marketing tender desk, Fauzan 22-23 Nov 2026',
  ),
  P(
    'asset_director',
    'Asset Director',
    'Asset Management',
    'central',
    ['coo'],
    one,
    ['Runs the rental units, resorts, orchards and training facility.', 'Approves reminder letters and notices of demand.'],
    ['Rent reminder letters', 'Notices of demand'],
    'Asset Management, Fauzan 26 Oct 2026',
  ),
  P(
    'asset_staff',
    'Asset Management staff',
    'Asset Management',
    'central',
    ['asset_director'],
    null,
    ['Rental units, payments, inspections and works under the Asset Director.'],
    [],
    'Asset Management, Fauzan 26 Oct 2026',
  ),
  P(
    'company_manager',
    'Company Manager or GM',
    'Company office',
    'company',
    ['sector_head', 'coo'],
    { min: 1, max: 1, perCompany: true },
    [
      "Heads one licensed company's office.",
      'Sets the owner and backup of each office desk.',
      'Approves time slips and office leave of their staff; requests office consumables and utilities.',
      "Approves the company's tenders once.",
    ],
    ['Company tenders', 'Office requests (first step)', 'Time slips'],
    'Company office, Fauzan 2 Nov 2026; under a sector head (the COO where no sector is set), Fauzan 28 Nov 2026',
  ),
  P(
    'admin_exec',
    'Admin executive (company office)',
    'Company office',
    'company',
    ['company_manager'],
    { min: 2, max: 8, perCompany: true },
    ['Holds the office desks the head gives: people, clients, tenders, licences, cases, office.'],
    [],
    'Company office, Fauzan 2 Nov 2026',
  ),
  P(
    'branch_manager',
    'Branch Manager',
    'Company branch',
    'company',
    ['company_manager'],
    null,
    ['Runs one branch: staff HR, purchases the company watches.'],
    [],
    'Branch JV rules, Fauzan 4 Nov 2026',
  ),
]);

/** Posts set by their own decision elsewhere (leaders, ACT Director, Asset Director, credit officer, branch, officers). */
function specialPost(u: User): string | null {
  if (u.leadership) return u.leadership;
  if (u.opsTier === 'ceo') return 'ceo';
  if (u.opsTier === 'coo') return 'coo';
  if (u.opsTier === 'ogm') return 'ogm';
  if (u.opsTier === 'ops_director') return 'ops_director';
  if (u.opsTier === 'patrol') return 'patrol_officer';
  if (u.role === 'supervisor') return 'site_officer';
  if (u.actRole === 'lead') return 'act_director';
  if (u.assetRole === 'director') return 'asset_director';
  if (u.creditOfficer) return 'credit_officer';
  if (u.branchId) return 'branch_manager';
  return null;
}

/** Whether an account carries exactly a kind of account's job fields (other fields are ignored). */
export function holdsTemplate(u: User, t: AccountTemplate): boolean {
  const shape = t.shape as Record<string, unknown>;
  const rec = u as unknown as Record<string, unknown>;
  return POST_FIELDS.every((f) => (rec[f] ?? undefined) === (shape[f] ?? undefined) || (rec[f] === false && shape[f] === undefined));
}

/** The post a person holds now, or null when their job fields match no post (shown as a gap). */
export function postOf(u: User): string | null {
  // P182 (Fitri, 9 Dec 2026): the office's global admins get the CEO's access on their own office account (director, CEO
  // tier) as an exception; they do not hold the CEO post, which stays the CEO's alone.
  // P189: unless they hold a post on Staff posts as well (heldPost), shown with their full access unchanged.
  if (officeFullAccess(u)) return u.heldPost && u.heldPost !== 'ceo' ? u.heldPost : null;
  const s = specialPost(u);
  if (s) return s;
  return ACCOUNT_TEMPLATES.find((t) => holdsTemplate(u, t))?.key ?? null;
}

/** Whether a person holds a post. Sector head and Deputy FD sit on top of the person's own post (company head, team leader). */
export function holdsPost(u: User, key: string): boolean {
  if (key === 'sector_head') return !!u.sectorOf?.length;
  if (key === 'finance_deputy_director') return (u.deputyOf ?? []).includes('d_finance');
  return postOf(u) === key;
}

/** A label for a stored set of job fields (the history keeps the fields, not a label). */
export function postLabelOfFields(fields: Record<string, unknown> | null | undefined): string {
  const key = postOf({ id: '', name: '', title: '', companyIds: [], siteIds: [], ...(fields ?? {}) } as unknown as User);
  return POSTS.find((p) => p.key === key)?.label ?? 'No post matched';
}

/** The tree order of the posts, with each post's level (0 = top), for the hierarchy table. */
export function postTree(): { key: string; level: number }[] {
  const out: { key: string; level: number }[] = [];
  const seen = new Set<string>();
  const walk = (key: string, level: number) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, level });
    for (const p of POSTS) if (p.reportsTo[0] === key) walk(p.key, level + 1);
  };
  for (const p of POSTS) if (!p.reportsTo.length) walk(p.key, 0);
  for (const p of POSTS) walk(p.key, 0);
  return out;
}

/** HR's own job description lines for a post, added by the CoS, DCoS or CEO (module staff-posts-v1). */
export interface PostNote {
  /** The post key. */
  id: string;
  lines: string[];
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** One post change, kept for good. */
export interface PostChange {
  id: Id;
  userId: Id;
  name: string;
  /** The job fields and title before the change, as they were stored. */
  before: { fields: Record<string, unknown>; title: string };
  post: string;
  title: string;
  detail: PostDetail;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  /** Company access lines ended because the person moved into a company office post. */
  endedGrants: Id[];
}

export interface PostDetail {
  companyId?: Id;
  financeTeam?: number;
  actTeam?: 1 | 2;
  opsSector?: 'government' | 'private';
  areaStates?: string[];
  regionIds?: string[];
}

/**
 * A planned number for a post set in the app (Fauzan, 28 Nov 2026, structure comparison point 7: "Yes"). It replaces the
 * built-in number. Set by the Chief of Staff, the Deputy or the CEO, with a reason (module staff-posts-v1).
 */
export interface PostPlan {
  /** The post key. */
  id: string;
  min: number;
  max: number;
  perCompany: boolean;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

export type { PostSector } from './sectors';

/**
 * A post the CoS, DCoS or CEO adds (Fauzan, 7 Dec 2026, decision card "New post on an existing access"): its own name,
 * company or unit, reports-to and duties, sitting on the access of an existing post (`basedOn`). It never gives a new
 * permission: a holder must already hold the base post, and every screen still checks the base post's fields.
 * Module custom-posts-v1.
 */
export interface CustomPost {
  /** 'cp-' and a short slug. */
  id: string;
  label: string;
  unit: string;
  /** For a company office post, the one company it belongs to; null for a central one. */
  companyId: Id | null;
  /** The existing post (account kind) whose access it uses. */
  basedOn: string;
  /** The post it reports to: a post key or another added post's id. */
  reportsTo: string;
  duties: string[];
  holderIds: Id[];
  /** Set when the post is ended (only with nobody in it). */
  endedAt: IsoDateTime | null;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

export const CUSTOM_POSTS_MISSING = 'Adding posts is not switched on yet. Ask IT (module custom-posts-v1, after staff-posts-v1).';

/** The added post a person holds today: in its holder list, still on its base post and, for a company post, in that company. */
export function customPostOf(u: User, customs: CustomPost[]): CustomPost | null {
  return customs.find((c) => !c.endedAt && c.holderIds.includes(u.id) && holdsCustomBase(u, c)) ?? null;
}

export function holdsCustomBase(u: User, c: CustomPost): boolean {
  const t = ACCOUNT_TEMPLATES.find((x) => x.key === c.basedOn);
  return !!t && postOf(u) === t.key && (!c.companyId || u.companyIds.includes(c.companyId));
}

export const STAFF_POSTS_MISSING = 'Setting staff posts is not switched on yet. Ask IT (module staff-posts-v1, after accounts-access-v1).';

const STATES = [...new Set(REGIONS.flatMap((r) => r.states))];
const tidy = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const CONTROL = /[\u0000-\u001f\u007f]/;

/** P182: an office owner's, admin's or developer's own account with the CEO's access (director, CEO tier, u-off-). */
export function officeFullAccess(u: User): boolean {
  return !!u.id?.startsWith('u-off-') && u.role === 'director' && u.opsTier === 'ceo';
}

/**
 * P189: the post an office job title names ("Director of Finance" is the Finance Director, "ACT Director" the ACT
 * Director): the same words in any order, small words and brackets left out. Never the CEO's post.
 */
export function postFromJobTitle(title: string | null | undefined): string | null {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .split(/[^a-z]+/)
      .filter((w) => w && !['of', 'the', 'and', 'for'].includes(w))
      .sort()
      .join(' ');
  const want = words(title ?? '');
  if (!want) return null;
  const hit = POSTS.find((p) => p.key !== 'ceo' && (words(p.label) === want || words(p.label.replace(/\(.*$/, '')) === want));
  return hit?.key ?? null;
}

/** P192: why the credit officer or Branch Manager post cannot go on this account (null when it can). */
export function addOnRefusal(target: User, today: IsoDate): string | null {
  if (target.integration || ['guard', 'site_device', 'supervisor'].includes(target.role)) return 'not an office staff account';
  if (accessClosed(target, today)) return 'their access is closed';
  if (officeFullAccess(target) || target.opsTier === 'ceo' || target.role === 'director') return 'a director or full-access account';
  return null;
}

/** Who names the ACT Director: the CEO (Fauzan, 11 Dec 2026). */
export function namesActDirector(u: User): boolean {
  return !u.integration && !u.accessClosedFrom && u.opsTier === 'ceo' && (u.role === 'director' || u.role === 'pwvsb_officer');
}

/** Who may be named ACT Director: central office staff with access open, not a leader, a branch head or a sector head. */
export function actDirectorCandidate(u: User, today: IsoDate): boolean {
  return (
    u.role === 'pwvsb_officer' &&
    !u.integration &&
    !accessClosed(u, today) &&
    !leaderAccount(u) &&
    !u.leadership &&
    !['ceo', 'coo', 'ogm', 'ops_director', 'patrol'].includes(u.opsTier ?? '') &&
    u.assetRole !== 'director' &&
    !u.creditOfficer &&
    !u.branchId &&
    !u.corpSecretary &&
    !u.sectorOf?.length
  );
}

/** Whether this account's post may be set here at all (and why not). */
export function postSettableReason(target: User, today: IsoDate): string | null {
  if (target.integration || target.role === 'guard' || target.role === 'site_device') return 'not a staff account';
  if (accessClosed(target, today)) return 'their access is closed';
  // P189: an office full-access account holds a post too (heldPost); its access stays the office's full access.
  if (officeFullAccess(target)) return null;
  if (target.opsTier === 'ceo') return "the CEO's own account is not changed from inside Prima";
  // P189: the leader posts (LEADER_TEMPLATES) are set here now; a director account (the board's own) is not.
  if (target.role === 'director') return "a director's account is not set here";
  if (target.role === 'supervisor') return 'officers stay in the JA app';
  if (target.sectorOf?.length) return 'they head a company sector; name another sector head first';
  const s = specialPost(target);
  if (s && !LEADER_TEMPLATES.some((t) => t.key === s))
    return `the ${POSTS.find((p) => p.key === s)?.label ?? s} post is set by its own decision`;
  return null;
}

/** The account as it is after a post change: every job field cleared, then the post's fields and details set. */
export function withPost(target: User, t: AccountTemplate, detail: PostDetail, title: string): User {
  const out = { ...target } as Record<string, unknown>;
  for (const f of [...POST_FIELDS, ...POST_DETAIL_FIELDS]) delete out[f];
  Object.assign(out, t.shape, { title });
  if (t.where === 'office') out.companyIds = [detail.companyId];
  else if (target.role === 'company_manager' || target.role === 'admin_exec') out.companyIds = [];
  if (t.needs?.includes('financeTeam')) out.financeTeam = detail.financeTeam;
  if (t.needs?.includes('actTeam')) out.actTeam = detail.actTeam;
  if (t.needs?.includes('opsSector') && detail.opsSector) out.opsSector = detail.opsSector;
  if (t.needs?.includes('areaStates')) out.areaStates = detail.areaStates;
  if (t.needs?.includes('regionIds')) out.regionIds = detail.regionIds;
  return out as unknown as User;
}

/** What the posts screen needs from the integrity checks for a money post (recheck T5, 28 Nov 2026). */
export interface SecondPerson {
  installed(): Promise<boolean>;
  askPost(user: User, target: User, post: string, postLabel: string, input: Record<string, unknown>, reason: string): Promise<{ id: Id }>;
  askFor(user: User, askId: Id, targetId: Id, post: string): Promise<{ id: Id; input: Record<string, unknown>; createdById?: Id }>;
  closeAsk(tx: Store, user: User, r: { id: Id; input: Record<string, unknown> }, status: 'done', note: string): Promise<void>;
  /** P199: the person's own ask still waiting (to set it now once no approval is needed). */
  ownAsk?(user: User, askId: Id): Promise<{ id: Id; userId: Id; post: string; reason: string; input: Record<string, unknown> } | null>;
  /** P191: the post changes still waiting for approval. */
  waitingPostAsks?(): Promise<
    {
      id: Id;
      userId: Id;
      userName: string;
      post: string;
      postLabel: string;
      reason: string;
      createdAt: IsoDateTime;
      createdBy: string;
      createdById: Id;
      input?: Record<string, unknown>;
    }[]
  >;
  /** P191: close a person's waiting asks once their post is set or cleared directly. */
  supersedeAsks?(tx: Store, user: User, targetId: Id, note: string): Promise<number>;
}

/**
 * Who sets a staff member's post (Fauzan, 9 Dec 2026: "Let hr admin also do this"; later the same day "Let hr admin and
 * it team also can do this. Let act director turn on and off for which person can do this"): the CoS, the DCoS or the
 * CEO, and the central staff the ACT Director switches on (post-setters.ts; the HR Administrator and the IT team at the
 * start). A post that handles money, pay, stock or controlled items (MONEY_POSTS) set by one of them waits for one of the
 * CoS, DCoS or CEO to confirm it. Job description lines, planned numbers, sectors and added posts stay with the CoS, DCoS
 * or CEO (setsWholeChart).
 */
export function setsStaffPosts(u: User, rule: SetterRule = SETTERS_BEFORE_MODULE): boolean {
  if (u.integration || u.accessClosedFrom) return false;
  return setsWholeChart(u) || hrAdminOnly(u, rule);
}

/**
 * P189 (Agentic Office, Fitri 11 Dec 2026: "for IT can add but need approval from act director thats the flow"): a post
 * change by the IT team waits for the ACT Director (or the CoS, DCoS or CEO) to approve it; IT does not take people out.
 */
export function itAsksForPosts(u: User, rule: SetterRule = SETTERS_BEFORE_MODULE): boolean {
  return hrAdminOnly(u, rule) && u.department === 'it' && !isActHead(u);
}

/** A delegated setter (HR Administrator, IT team or a named person the ACT Director switched on), not a leader. */
export function hrAdminOnly(u: User, rule: SetterRule = SETTERS_BEFORE_MODULE): boolean {
  return !setsWholeChart(u) && delegatedSetter(u, rule);
}

class NeedsSecond extends Error {
  constructor(
    readonly target: User,
    readonly post: string,
    readonly label: string,
  ) {
    super('needs a second person');
  }
}

export class StaffPostsService {
  constructor(
    private readonly store: Store,
    private readonly clock: () => IsoDateTime,
    /** Recheck T5 (28 Nov 2026): money posts wait for a second of the CoS, DCoS or CEO (module integrity-v1). */
    private readonly second?: SecondPerson,
  ) {}

  private today(): IsoDate {
    return dateOf(this.clock());
  }

  private async customsInstalled(): Promise<boolean> {
    if (!(await this.installed())) return false;
    return this.store.hasTable ? this.store.hasTable('postCustoms') : true;
  }

  /**
   * Add or change a post (Fauzan, 7 Dec 2026, card "New post on an existing access"). The CoS, DCoS or CEO gives the
   * name, the company (for a company office post) or unit, the post it reports to, its duties and the existing post whose
   * access it uses. Never a leader post's access. A reason is required and every change is audited.
   */
  async setCustom(user: User, input: Record<string, unknown>) {
    if (!(await this.customsInstalled())) throw new BadRequest(CUSTOM_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const name = tidy(input.label);
    if (name.length < 2 || name.length > 80 || CONTROL.test(String(input.label ?? '')))
      throw new BadRequest('The post name must be 2 to 80 characters.');
    const t = ACCOUNT_TEMPLATES.find((x) => x.key === input.basedOn);
    if (!t) throw new BadRequest('Choose the existing post whose access it uses.');
    const rawDuties = Array.isArray(input.duties) ? input.duties : String(input.duties ?? '').split('\n');
    const duties = rawDuties.map(tidy).filter(Boolean);
    if (!duties.length || duties.length > 12 || duties.some((d) => d.length > 200))
      throw new BadRequest('Write 1 to 12 duties, each up to 200 characters.');
    const today = this.today();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postCustoms', 'posts');
      const me = await tx.get('users', user.id);
      if (!me || !setsWholeChart(me) || accessClosed(me, today))
        throw new AccessDenied('hr.monitor', '(the Chief of Staff, the Deputy Chief of Staff or the CEO adds posts)');
      const all = await tx.list('postCustoms', {});
      const id = input.id ? String(input.id) : null;
      const old = id ? all.find((c) => c.id === id) : undefined;
      if (id && (!old || old.endedAt)) throw new NotFound('Post');
      let companyId: Id | null = null;
      if (t.where === 'office') {
        const companies = await companyList(tx);
        companyId = String(input.companyId ?? '');
        if (!companies.some((c) => c.id === companyId && !CENTRAL_EMPLOYER_IDS.includes(c.id)))
          throw new BadRequest('A company office post belongs to one licensed company: choose it.');
      }
      const unit = tidy(input.unit) || (POSTS.find((p) => p.key === t.key)?.unit ?? '');
      if (unit.length < 2 || unit.length > 80 || CONTROL.test(String(input.unit ?? '')))
        throw new BadRequest('The unit must be 2 to 80 characters.');
      const reportsTo = String(input.reportsTo ?? '');
      const live = all.filter((c) => !c.endedAt);
      if (!POSTS.some((p) => p.key === reportsTo) && !live.some((c) => c.id === reportsTo))
        throw new BadRequest('Choose the post it reports to.');
      if (id && reportsTo === id) throw new BadRequest('A post cannot report to itself.');
      // No loop through added posts.
      for (let cur = live.find((c) => c.id === reportsTo), n = 0; cur && n < 50; cur = live.find((c) => c.id === cur!.reportsTo), n++)
        if (cur.id === id) throw new BadRequest('That would make the posts report to each other.');
      const lower = name.toLowerCase();
      if (
        POSTS.some((p) => p.label.toLowerCase() === lower) ||
        live.some((c) => c.id !== id && c.companyId === companyId && c.label.toLowerCase() === lower)
      )
        throw new BadRequest('A post with this name is already there.');
      if (old && old.basedOn !== t.key && old.holderIds.length)
        throw new BadRequest('Take the people out of the post before changing whose access it uses.');
      if (old && old.companyId !== companyId && old.holderIds.length)
        throw new BadRequest('Take the people out of the post before moving it to another company.');
      const at = this.clock();
      const newId = id ?? `cp-${sha256Hex(`${name}|${companyId ?? ''}|${at}|${me.id}`).slice(0, 12)}`;
      const row: CustomPost = {
        id: newId,
        label: name,
        unit,
        companyId,
        basedOn: t.key,
        reportsTo,
        duties,
        holderIds: old?.holderIds ?? [],
        endedAt: null,
        reason,
        by: me.name,
        byId: me.id,
        at,
      };
      if (old) await tx.update('postCustoms', newId, row);
      else await tx.insert('postCustoms', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId,
        action: old ? 'org.post_custom_changed' : 'org.post_custom_added',
        entity: 'hr.monitor',
        entityId: newId,
        summary:
          `${old ? 'Changed' : 'Added'} post ${name} on the access of ${t.label}, reports to ${POSTS.find((p) => p.key === reportsTo)?.label ?? live.find((c) => c.id === reportsTo)?.label ?? reportsTo}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      return { id: newId, label: name };
    });
  }

  /** Put a person in an added post, or take them out. They must already hold its base post (and be in its company). */
  async holdCustom(user: User, input: Record<string, unknown>) {
    if (!(await this.customsInstalled())) throw new BadRequest(CUSTOM_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const today = this.today();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postCustoms', 'posts');
      const me = await tx.get('users', user.id);
      if (!me || !setsWholeChart(me) || accessClosed(me, today))
        throw new AccessDenied('hr.monitor', '(the Chief of Staff, the Deputy Chief of Staff or the CEO sets posts)');
      const all = await tx.list('postCustoms', {});
      const c = all.find((x) => x.id === String(input.id ?? '') && !x.endedAt);
      if (!c) throw new NotFound('Post');
      const target = await tx.get('users', String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new AccessDenied('hr.monitor', '(nobody sets their own post; another of the CoS, DCoS or CEO does)');
      const why = postSettableReason(target, today);
      if (why) throw new BadRequest(`${target.name}'s post is not set here: ${why}.`);
      const hold = input.hold !== false;
      const at = this.clock();
      if (hold) {
        const base = POSTS.find((p) => p.key === c.basedOn)?.label ?? c.basedOn;
        if (!holdsCustomBase(target, c))
          throw new BadRequest(
            `${target.name} must first hold the post ${base}${c.companyId ? ' in this company' : ''} (set it above), then be put in ${c.label}.`,
          );
        if (c.holderIds.includes(target.id)) throw new BadRequest(`${target.name} is already in ${c.label}.`);
        // One added post each: leaving any other one.
        for (const o of all.filter((x) => x.id !== c.id && x.holderIds.includes(target.id)))
          await tx.update('postCustoms', o.id, { holderIds: o.holderIds.filter((h) => h !== target.id), by: me.name, byId: me.id, at });
        await tx.update('postCustoms', c.id, { holderIds: [...c.holderIds, target.id], by: me.name, byId: me.id, at });
      } else {
        if (!c.holderIds.includes(target.id)) throw new BadRequest(`${target.name} is not in ${c.label}.`);
        await tx.update('postCustoms', c.id, { holderIds: c.holderIds.filter((h) => h !== target.id), by: me.name, byId: me.id, at });
      }
      await tx.audit({
        at,
        actor: me.name,
        companyId: c.companyId,
        action: 'org.post_custom_holder',
        entity: 'hr.monitor',
        entityId: c.id,
        summary: `${target.name} ${hold ? 'put in' : 'taken out of'} ${c.label}. Reason: ${reason}`.slice(0, 900),
      });
      return { id: c.id, userId: target.id, hold };
    });
  }

  /** End an added post. Only with nobody in it; kept on record. */
  async endCustom(user: User, input: Record<string, unknown>) {
    if (!(await this.customsInstalled())) throw new BadRequest(CUSTOM_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const today = this.today();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postCustoms', 'posts');
      const me = await tx.get('users', user.id);
      if (!me || !setsWholeChart(me) || accessClosed(me, today))
        throw new AccessDenied('hr.monitor', '(the Chief of Staff, the Deputy Chief of Staff or the CEO ends posts)');
      const all = await tx.list('postCustoms', {});
      const c = all.find((x) => x.id === String(input.id ?? '') && !x.endedAt);
      if (!c) throw new NotFound('Post');
      if (c.holderIds.length) throw new BadRequest('Take the people out of the post first.');
      if (all.some((x) => !x.endedAt && x.reportsTo === c.id))
        throw new BadRequest('Another added post reports to this one; change that first.');
      const at = this.clock();
      await tx.update('postCustoms', c.id, { endedAt: at, reason, by: me.name, byId: me.id, at });
      await tx.audit({
        at,
        actor: me.name,
        companyId: c.companyId,
        action: 'org.post_custom_ended',
        entity: 'hr.monitor',
        entityId: c.id,
        summary: `Ended post ${c.label}. Reason: ${reason}`.slice(0, 900),
      });
      return { id: c.id, ended: true };
    });
  }

  private async installed(): Promise<boolean> {
    if (!this.store.hasTable) return true;
    for (const t of ['postChanges', 'postNotes', 'postSectors', 'postPlans'] as const) if (!(await this.store.hasTable(t))) return false;
    return true;
  }

  /** The post map: every post as a table in hierarchy order, who fills it and who is under each holder. */
  async map(user: User) {
    const today = this.today();
    if (!onOrgChart(user, today) || user.role === 'supervisor') throw new AccessDenied('view', '(office staff only)');
    const installed = await this.installed();
    const [all, companies, notes, changes, sectors, plans, runLinks] = await Promise.all([
      this.store.list('users', {}),
      companyList(this.store),
      installed ? this.store.list('postNotes', {}) : Promise.resolve([] as PostNote[]),
      installed ? this.store.list('postChanges', {}).catch(() => [] as PostChange[]) : Promise.resolve([] as PostChange[]),
      installed ? this.store.list('postSectors', {}).catch(() => [] as PostSector[]) : Promise.resolve([] as PostSector[]),
      installed ? this.store.list('postPlans', {}).catch(() => [] as PostPlan[]) : Promise.resolve([] as PostPlan[]),
      // Companies run by another office (module company-run-links-v1); empty when it is not installed.
      this.store.list('companyRunLinks').catch(() => [] as RunLink[]),
    ]);
    const customsOn = await this.customsInstalled();
    const customs = customsOn ? await this.store.list('postCustoms', {}).catch(() => [] as CustomPost[]) : [];
    const live = customs.filter((c) => !c.endedAt);
    const customOf = (u: User) => customPostOf(u, live);
    const users = all.filter((u) => onOrgChart(u, today));
    const me = users.find((u) => u.id === user.id) ?? user;
    const whole = seesWholeChart(me);
    const canSet = installed && setsWholeChart(me) && !accessClosed(me, today);
    // Setting a person's post: also the HR Administrator (Fauzan, 9 Dec 2026).
    const rule = await postSetters(this.store);
    const canSetPost = installed && setsStaffPosts(me, rule) && !accessClosed(me, today);
    const above = chainOf(me, users);
    const heads = chartHeadsOf(me);
    const seen = (u: User) =>
      whole ||
      u.id === me.id ||
      above.some((a) => a.id === u.id) ||
      chainOf(u, users).some((a) => a.id === me.id) ||
      unitsOfMember(u).some((k) => heads.includes(k)) ||
      (me.role === 'company_manager' &&
        u.companyIds.some((c) => me.companyIds.includes(c)) &&
        (u.role === 'admin_exec' || u.role === 'company_manager'));
    const visible = users.filter(seen);
    const managerOf = new Map(users.map((u) => [u.id, lineManagerOf(u, users)]));
    const under = (id: Id) => users.filter((u) => managerOf.get(u.id)?.manager?.id === id);
    const companyName = new Map(companies.map((c) => [c.id, c.name]));
    const licensed = companies.filter((c) => !CENTRAL_EMPLOYER_IDS.includes(c.id));
    const noteOf = new Map(notes.map((x) => [x.id, x]));
    const label = (key: string) =>
      key === 'none' ? 'No post' : (POSTS.find((p) => p.key === key)?.label ?? customs.find((c) => c.id === key)?.label ?? key);
    const postLabelOf = (u: User) => customOf(u)?.label ?? label(postOf(u) ?? '');
    const person = (u: User) => {
      const m = managerOf.get(u.id);
      return {
        id: u.id,
        name: u.name,
        title: u.title,
        companies: u.companyIds.map((c) => companyName.get(c) ?? c),
        // Fauzan, 7 Dec 2026: show that a Company Manager or GM also runs another company (Company office, run by).
        alsoRuns:
          u.role === 'company_manager' && !u.branchId ? companiesRunBy(runLinks, u.companyIds).map((c) => companyName.get(c) ?? c) : [],
        managerName: m?.manager ? `${m.manager.name} (${m.manager.title})` : null,
        managerAssumed: !!m?.assumed,
        under: under(u.id)
          .filter(seen)
          .map((x) => ({ id: x.id, name: x.name, title: x.title, post: postLabelOf(x) })),
        underCount: under(u.id).length,
        canSet: canSetPost && u.id !== me.id && postSettableReason(u, today) === null,
      };
    };
    // A person in an added post is listed under that post, not again under its base post.
    const holdersOf = (key: string) => users.filter((u) => holdsPost(u, key) && !customOf(u));
    const customHolders = (c: CustomPost) => users.filter((u) => customOf(u)?.id === c.id);
    const planOf = new Map(plans.map((x) => [x.id, x]));
    const maxSector = RULES.orgSector.value.maxCompanies;
    const plannedOf = (p: PostDef): PostDef['planned'] => {
      const set = planOf.get(p.key);
      if (set) return { min: set.min, max: set.max, perCompany: set.perCompany || undefined };
      // One sector head for every 5 licensed companies (ORG-SECTOR).
      if (p.key === 'sector_head') return n(Math.ceil(licensed.length / maxSector));
      return p.planned;
    };
    const baseRows = postTree().map(({ key, level }) => {
      const p = POSTS.find((x) => x.key === key)!;
      const holders = holdersOf(key);
      const planned = plannedOf(p);
      let status: 'ok' | 'vacant' | 'short' | 'over' | 'open' = 'open';
      let target: string | null = null;
      if (planned) {
        if (planned.perCompany) {
          const per = licensed.map((c) => holders.filter((h) => h.companyIds.includes(c.id)).length);
          const short = per.filter((x) => x < planned.min).length;
          const over = per.filter((x) => x > planned.max).length;
          status = !holders.length ? 'vacant' : short ? 'short' : over ? 'over' : 'ok';
          target = `${planned.min === planned.max ? planned.min : `${planned.min} to ${planned.max}`} per company (${licensed.length} companies; ${short} short${over ? `, ${over} over` : ''})`;
        } else {
          status = !holders.length
            ? planned.max === 0
              ? 'ok'
              : 'vacant'
            : holders.length < planned.min
              ? 'short'
              : holders.length > planned.max
                ? 'over'
                : 'ok';
          target = String(planned.min === planned.max ? planned.min : `${planned.min} to ${planned.max}`);
        }
      } else if (holders.length) status = 'ok';
      const note = noteOf.get(key);
      const plan = planOf.get(key);
      return {
        key,
        level,
        label: p.label,
        unit: p.unit,
        group: p.group,
        reportsTo: p.reportsTo.map(label),
        dotted: p.dotted.map((d) => ({ to: label(d.to), what: d.what })),
        plannedSet: plan
          ? { min: plan.min, max: plan.max, perCompany: plan.perCompany, by: plan.by, at: plan.at, reason: plan.reason }
          : null,
        planEditable: canSet && p.group !== 'leaders' && p.key !== 'sector_head',
        perCompany: !!planned?.perCompany,
        planned: target,
        filled: holders.length,
        status,
        duties: p.duties,
        approves: p.approves,
        hrLines: note?.lines ?? [],
        hrLinesBy: note ? { by: note.by, at: note.at } : null,
        basis: p.basis,
        settable: p.settable,
        holders: holders.filter(seen).map(person),
        hiddenHolders: holders.filter((h) => !seen(h)).length,
        custom: null as null | {
          id: string;
          basedOn: string;
          basedOnLabel: string;
          companyId: Id | null;
          company: string | null;
          reportsToKey: string;
          reason: string;
          by: string;
          at: IsoDateTime;
        },
      };
    });
    // Added posts sit under the post they report to (Fauzan, 7 Dec 2026).
    type Row = (typeof baseRows)[number];
    const customRow = (c: CustomPost, level: number): Row => {
      const base = POSTS.find((p) => p.key === c.basedOn)!;
      const holders = customHolders(c);
      return {
        ...baseRows.find((r) => r.key === c.basedOn)!,
        key: c.id,
        level,
        label: c.label,
        unit: c.companyId ? `${c.unit} · ${companyName.get(c.companyId) ?? c.companyId}` : c.unit,
        reportsTo: [label(c.reportsTo)],
        dotted: [],
        plannedSet: null,
        planEditable: false,
        perCompany: false,
        planned: null,
        filled: holders.length,
        status: holders.length ? 'ok' : 'open',
        duties: c.duties,
        approves: base.approves,
        hrLines: [],
        hrLinesBy: null,
        basis: `Added by ${c.by}: ${c.reason}`,
        settable: false,
        holders: holders.filter(seen).map(person),
        hiddenHolders: holders.filter((h) => !seen(h)).length,
        custom: {
          id: c.id,
          basedOn: c.basedOn,
          basedOnLabel: base.label,
          companyId: c.companyId,
          company: c.companyId ? (companyName.get(c.companyId) ?? c.companyId) : null,
          reportsToKey: c.reportsTo,
          reason: c.reason,
          by: c.by,
          at: c.at,
        },
      };
    };
    const rows: Row[] = [];
    const placed = new Set<string>();
    const addUnder = (key: string, level: number) => {
      for (const c of live.filter((x) => x.reportsTo === key && !placed.has(x.id)).sort((a, b) => a.label.localeCompare(b.label))) {
        placed.add(c.id);
        rows.push(customRow(c, level + 1));
        addUnder(c.id, level + 1);
      }
    };
    for (const r of baseRows) {
      rows.push(r);
      addUnder(r.key, r.level);
    }
    for (const c of live)
      if (!placed.has(c.id)) {
        placed.add(c.id);
        rows.push(customRow(c, (baseRows.find((r) => r.key === c.basedOn)?.level ?? 0) + 1));
      }
    const myPost = postOf(me);
    const t = (k: AccountTemplate) => ({ key: k.key, label: k.label, where: k.where, needs: k.needs ?? [] });
    // P191 (Fitri, 13 Dec 2026): the post changes waiting for approval, on Staff posts itself; who approves them (the
    // IT team's: the Chief of Staff, the Deputy or the ACT Director; a money post's: the CoS, DCoS or CEO).
    const approvesAll = setsWholeChart(me) || tunesPostSetters(me);
    const byId = new Map(all.map((u) => [u.id, u]));
    const waiting =
      canSetPost && this.second?.waitingPostAsks && (await this.second.installed())
        ? await this.second.waitingPostAsks().catch(() => [])
        : [];
    const askCompanies = waiting.length
      ? new Set((await companyList(this.store)).filter((c) => !CENTRAL_EMPLOYER_IDS.includes(c.id)).map((c) => c.id))
      : new Set<Id>();
    const asks = waiting
      .filter((a) => approvesAll || a.createdById === me.id)
      .map((a) => {
        const target = byId.get(a.userId);
        // P199c: an ask for an account closed since (e.g. merged into the person's other account on 13 Dec) cannot be set.
        const closed = !target || accessClosed(target, today);
        const itAsk = byId.get(a.createdById)?.department === 'it';
        const mine = a.createdById === me.id;
        return {
          id: a.id,
          userId: a.userId,
          // P198: today's names (the ask keeps the name as it was when asked; names were tidied on 14 Dec 2026).
          userName: target?.name ?? a.userName,
          post: a.post,
          postLabel: a.postLabel,
          reason: a.reason,
          createdBy: byId.get(a.createdById)?.name ?? a.createdBy,
          createdAt: a.createdAt,
          mine,
          itAsk,
          canApprove: !closed && !mine && (setsWholeChart(me) || (itAsk && tunesPostSetters(me))),
          closed,
          /** P199: your own ask that no longer needs approval: set it now. */
          canSetNow: !closed && mine && !(MONEY_POSTS.includes(a.post) && rule.moneyNeedsSecond) && !itAsksForPosts(me, rule),
          /** P199: someone changed this person's post after the ask; check before setting it. */
          changedSince: changes.some((c) => c.userId === a.userId && Date.parse(c.at) > Date.parse(a.createdAt)),
          /** P198: the change is already in place (approving it just closes it). */
          already: !!target && this.holdsAlready(target, a.input ?? {}, askCompanies),
        };
      });
    const holds = (u: User, k: string) => u.leadership === k || u.heldPost === k;
    const approvers = all
      .filter((u) => !u.integration && !accessClosed(u, today) && (holds(u, 'cos') || holds(u, 'deputy_cos') || tunesPostSetters(u)))
      .sort((a, b) => Number(holds(b, 'cos')) - Number(holds(a, 'cos')) || a.name.localeCompare(b.name))
      .map((u) => ({ id: u.id, name: u.name, post: postLabelOf(u) }));
    return {
      installed,
      whole,
      canSet,
      canSetPost,
      asks,
      /** Who approves the IT team's post changes, the Chief of Staff first (the reminder email goes to them). */
      approvers,
      /** P191: the IT team's own view: their changes wait for approval and they see their own line of the chart. */
      itView: canSetPost && itAsksForPosts(me, rule),
      /** Posts the HR Administrator asks for and one of the CoS, DCoS or CEO confirms. */
      secondPosts: canSetPost && rule.moneyNeedsSecond ? MONEY_POSTS : [],
      /** Who sets posts besides the CoS, DCoS or CEO; the ACT Director changes it (module post-setters-v1). */
      setters: {
        installed: rule.installed,
        hrAdmin: rule.hrAdmin,
        itTeam: rule.itTeam,
        moneyNeedsSecond: rule.moneyNeedsSecond,
        people: rule.userIds.map((id) => ({ id, name: all.find((u) => u.id === id)?.name ?? id })),
        history: (rule.row?.history ?? []).slice(-10).reverse(),
        canTune: rule.installed && tunesPostSetters(me) && !accessClosed(me, today),
        /** The ACT Director now, who tunes this list; the CEO names them (Fauzan, 11 Dec 2026). */
        actDirector:
          all
            .filter((u) => u.actRole === 'lead' && u.role === 'pwvsb_officer' && !accessClosed(u, today))
            .map((u) => ({ id: u.id, name: u.name }))[0] ?? null,
        canNameAct: namesActDirector(me) && !accessClosed(me, today),
        actCandidates: namesActDirector(me)
          ? users
              .filter((u) => u.id !== me.id && u.actRole !== 'lead' && actDirectorCandidate(u, today))
              .map((u) => ({ id: u.id, name: u.name, title: u.title }))
          : [],
        /** Central office staff the ACT Director may name (not leaders, not themselves). */
        candidates:
          rule.installed && tunesPostSetters(me)
            ? users
                .filter(
                  (u) => u.id !== me.id && u.role === 'pwvsb_officer' && !u.integration && !setsWholeChart(u) && !accessClosed(u, today),
                )
                .map((u) => ({ id: u.id, name: u.name, title: u.title, department: u.department ?? '' }))
            : [],
      },
      me: {
        id: me.id,
        name: me.name,
        title: me.title,
        post: customOf(me)?.label ?? (myPost ? label(myPost) : null),
        postKey: myPost,
        manager: (() => {
          const m = managerOf.get(me.id)?.manager;
          return m ? { name: m.name, title: m.title, post: label(postOf(m) ?? '') } : null;
        })(),
        under: under(me.id).map((x) => ({ id: x.id, name: x.name, title: x.title, post: postLabelOf(x) })),
      },
      rows,
      unmatched: whole ? users.filter((u) => !postOf(u)).map((u) => ({ id: u.id, name: u.name, title: u.title })) : [],
      // Everyone whose post can be set here, also for the IT team (who otherwise see names in their own line only):
      // name, title and post, so the staff list can be entered fast (Fauzan, 9 Dec 2026).
      people: canSetPost
        ? users
            .filter((u) => u.id !== me.id && postSettableReason(u, today) === null)
            .map((u) => ({
              id: u.id,
              name: u.name,
              title: u.title,
              post: postLabelOf(u),
              postKey: postOf(u),
              companyIds: u.companyIds,
              customId: customOf(u)?.id ?? null,
            }))
        : [],
      customs: {
        installed: customsOn,
        canSet: canSet && customsOn,
        // The existing posts a new post may sit on: any settable kind of account (never a leader post).
        bases: canSet ? ACCOUNT_TEMPLATES.map((t) => ({ key: t.key, label: label(t.key), office: t.where === 'office' })) : [],
        reportsTo: canSet
          ? [
              ...POSTS.map((p) => ({ key: p.key, label: p.label })),
              ...live.map((c) => ({
                key: c.id,
                label: c.companyId ? `${c.label} (${companyName.get(c.companyId) ?? c.companyId})` : c.label,
              })),
            ]
          : [],
      },
      templates: canSetPost ? SETTABLE_TEMPLATES.map(t) : [],
      companies: canSetPost ? licensed.map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)) : [],
      regions: canSetPost ? REGIONS.map((r) => ({ id: r.id, name: r.name })) : [],
      runBy: (() => {
        // Fauzan, 7 Dec 2026: "Let cos or dcos also set this" (which office runs a company), here as on Company office.
        const may = canSetRunBy(me) && !accessClosed(me, today);
        const rowOf = (c: { id: Id; name: string }) => {
          const parent = runByCompanyId(runLinks, c.id);
          return {
            company: { id: c.id, name: c.name },
            runBy: parent ? { id: parent, name: companyName.get(parent) ?? parent } : null,
            runs: companiesRunBy(runLinks, [c.id]).map((id) => ({ id, name: companyName.get(id) ?? id })),
          };
        };
        return {
          canSet: may,
          rows:
            may || whole
              ? companies
                  .filter((c) => !CENTRAL_EMPLOYER_IDS.includes(c.id))
                  .map(rowOf)
                  .sort((a, b) => a.company.name.localeCompare(b.company.name))
              : [],
        };
      })(),
      sectors: this.sectorView(sectors, users, licensed, companyName, whole || canSet, me, today),
      // P192: what the four add-on posts' pickers need (the CEO, the CoS or the Deputy only).
      addOns: canSet ? await this.addOnView(users, companyName, today) : null,
      checks: whole ? await this.checks(users, managerOf) : [],
      raci: RACI.map((r) => {
        const who = (keys: string[]) =>
          keys.map((k) => ({
            post: label(k),
            names: holdersOf(k)
              .filter(seen)
              .map((h) => h.name),
            hidden: holdersOf(k).filter((h) => !seen(h)).length,
            vacant: !holdersOf(k).length,
          }));
        const flags: string[] = [];
        if (r.a.every((k) => !holdersOf(k).length)) flags.push('Nobody holds the post that decides.');
        const rIds = new Set(r.r.flatMap((k) => holdersOf(k).map((h) => h.id)));
        const aHolders = r.a.flatMap((k) => holdersOf(k));
        if (aHolders.length && aHolders.every((h) => rIds.has(h.id)) && !r.r.every((k) => r.a.includes(k)))
          flags.push('The same person would prepare and decide; Prima refuses self-approval.');
        return { key: r.key, decision: r.decision, r: who(r.r), a: who(r.a), c: who(r.c), i: who(r.i), basis: r.basis, flags };
      }),
      states: canSetPost ? STATES : [],
      history: whole
        ? changes
            .slice()
            .sort((a, b) => b.at.localeCompare(a.at))
            .slice(0, 60)
            .map((c) => ({
              id: c.id,
              name: c.name,
              from: postLabelOfFields(c.before.fields),
              to: label(c.post),
              title: c.title,
              reason: c.reason,
              by: c.by,
              at: c.at,
              endedGrants: c.endedGrants.length,
            }))
        : [],
    };
  }

  /** P198: does the person already hold what this ask sets (same post fields, title and companies)? */
  private holdsAlready(target: User, input: Record<string, unknown>, companyIds: Set<Id>): boolean {
    const t = SETTABLE_TEMPLATES.find((x) => x.key === input.post);
    if (!t) return false;
    try {
      const detail = this.detailOf(t, input, companyIds);
      const title = tidy(input.title) || t.label;
      const after = officeFullAccess(target) ? ({ ...target, heldPost: t.key, title } as User) : withPost(target, t, detail, title);
      const rec = (u: User) => u as unknown as Record<string, unknown>;
      return [...POST_FIELDS, ...POST_DETAIL_FIELDS, 'title', 'companyIds', 'heldPost'].every(
        (f) => JSON.stringify(rec(after)[f] ?? null) === JSON.stringify(rec(target)[f] ?? null),
      );
    } catch {
      return false;
    }
  }

  private detailOf(t: AccountTemplate, input: Record<string, unknown>, companyIds: Set<Id>): PostDetail {
    const d: PostDetail = {};
    const errors: string[] = [];
    if (t.where === 'office') {
      const c = typeof input.companyId === 'string' ? input.companyId : '';
      if (!companyIds.has(c)) errors.push('Choose the company this person works for.');
      else d.companyId = c;
    }
    if (t.needs?.includes('financeTeam')) {
      const ft = Number(input.financeTeam);
      if (!Number.isInteger(ft) || ft < 1 || ft > 7) errors.push('Choose the Finance team (1 to 7).');
      else d.financeTeam = ft;
    }
    if (t.needs?.includes('actTeam')) {
      const at = Number(input.actTeam);
      if (at !== 1 && at !== 2) errors.push('Choose ACT team 1 or 2.');
      else d.actTeam = at;
    }
    if (t.needs?.includes('opsSector') && input.opsSector != null && input.opsSector !== '') {
      if (input.opsSector !== 'government' && input.opsSector !== 'private') errors.push('The side is government or private.');
      else d.opsSector = input.opsSector;
    }
    if (t.needs?.includes('regionIds')) {
      const r = Array.isArray(input.regionIds) ? [...new Set((input.regionIds as unknown[]).map(String))] : [];
      if (!r.length || r.some((id) => !REGIONS.some((g) => g.id === id))) errors.push('Choose the region(s) covered.');
      d.regionIds = r;
    }
    if (t.needs?.includes('areaStates')) {
      const s = Array.isArray(input.areaStates) ? [...new Set((input.areaStates as unknown[]).map(String))] : [];
      if (!s.length || s.some((st) => !STATES.includes(st))) errors.push('Choose the state(s) the OM covers.');
      d.areaStates = s;
    }
    if (errors.length) throw new BadRequest(errors.join(' '));
    return d;
  }

  /** The CoS, DCoS or CEO puts a staff member into a post, straight away, with a reason. */
  async setPost(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    // While the ACT Director keeps the money-post approval off (Fauzan, 9 Dec 2026), money posts are set at once too.
    // P189: the IT team's every post change waits for the ACT Director; an approval (askId) always goes through the ask.
    const rule0 = await postSetters(this.store);
    // P199 (Fitri, 14 Dec 2026: "chief of staff pn zuhana dont need any approval, straight away can add ... refer the
    // original prima logic"): upstream sets a post at once unless the ACT Director's money-post approval is on (off since
    // 9 Dec). Asks made before that switch still wait; the person who asked sets their own ask now, as a direct change.
    const needsNow = (post: string) => (MONEY_POSTS.includes(post) && rule0.moneyNeedsSecond) || itAsksForPosts(user, rule0);
    if (input.askId && this.second?.ownAsk && (await this.second.installed())) {
      const own = await this.second.ownAsk(user, String(input.askId).slice(0, 160));
      // While it still needs approval, the usual refusal follows (askFor: another person confirms it).
      if (own && !needsNow(own.post)) {
        const direct = { ...own.input, userId: own.userId, post: own.post, reason: tidy(input.reason) || own.reason };
        const close = (note: string) => this.store.transaction((tx) => this.second!.closeAsk(tx, user, own, 'done', note));
        try {
          const done = await this.setPostNow(user, direct, false, null);
          await close('Set by the person who asked; no approval is needed now.');
          await this.supersede(user, own.userId, `Post set directly by ${user.name}.`);
          return done;
        } catch (e) {
          if (!(e as { alreadyHolds?: boolean }).alreadyHolds) throw e;
          await close('Already in this post.');
          return { id: own.id, post: own.post, already: true as const, askId: own.id, title: '', endedGrants: 0, headOf: [] as string[] };
        }
      }
    }
    const gated =
      !!this.second &&
      ((MONEY_POSTS.includes(String(input.post ?? '')) && rule0.moneyNeedsSecond) || itAsksForPosts(user, rule0) || !!input.askId) &&
      (await this.second.installed());
    let ask: { id: Id; input: Record<string, unknown> } | null = null;
    if (gated && input.askId) {
      // The second person confirms what was asked, not a different post or detail.
      const asked = await this.second!.askFor(
        user,
        String(input.askId).slice(0, 160),
        String(input.userId ?? ''),
        String(input.post ?? ''),
      );
      const asker = asked.createdById ? await this.store.get('users', asked.createdById) : undefined;
      if (asker && asker.department === 'it' && !(isActHead(user) || tunesPostSetters(user) || setsWholeChart(user)))
        throw new AccessDenied('hr.monitor', "(the ACT Director approves the IT team's post changes)");
      ask = asked;
      input = { ...ask.input, askId: ask.id, reason: input.reason };
    }
    try {
      const done = await this.setPostNow(user, input, gated, ask);
      // P191: a direct change closes the person's older asks still waiting (an approved ask is closed already).
      if (!ask) await this.supersede(user, String(input.userId ?? ''), `Post set directly by ${user.name}.`);
      return done;
    } catch (e) {
      // P198 (Fitri, 14 Dec 2026: "when i click approve nothing happens"): an old ask whose change is already in place
      // (the person already holds that post) is closed as done on approval instead of refusing it.
      if (ask && (e as { alreadyHolds?: boolean }).alreadyHolds) {
        const done = ask;
        await this.store.transaction((tx) => this.second!.closeAsk(tx, user, done, 'done', 'Already in this post when approved.'));
        return {
          id: done.id,
          post: String(input.post ?? ''),
          already: true as const,
          askId: done.id,
          title: '',
          endedGrants: 0,
          headOf: [] as string[],
        };
      }
      if (!(e instanceof NeedsSecond)) throw e;
      const r = await this.second!.askPost(user, e.target, e.post, e.label, input, tidy(input.reason));
      return { id: r.id, post: e.post, pending: true as const, askId: r.id, title: e.label, endedGrants: 0, headOf: [] as string[] };
    }
  }

  /**
   * The ACT Director turns the HR Administrator group and the IT team on or off and names other central staff who set
   * posts (Fauzan, 9 Dec 2026). Never themselves, never a leader; a reason each time; the last 50 changes are kept.
   */
  async tuneSetters(user: User, input: Record<string, unknown>) {
    if (this.store.hasTable && !(await this.store.hasTable('postSetters')))
      throw new BadRequest('Choosing who sets staff posts is not switched on yet. Ask IT (module post-setters-v1).');
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const ids = Array.isArray(input.userIds) ? [...new Set((input.userIds as unknown[]).map((x) => String(x).slice(0, 160)))] : [];
    if (ids.length > 50) throw new BadRequest('Name at most 50 people.');
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postSetters', 'post-setters');
      const today = this.today();
      const me = await tx.get('users', user.id);
      if (!me || !tunesPostSetters(me) || accessClosed(me, today))
        throw new AccessDenied('hr.monitor', '(the ACT Director or the CEO chooses who sets staff posts)');
      for (const id of ids) {
        const u = await tx.get('users', id);
        if (!u) throw new NotFound('Staff member');
        if (u.id === me.id) throw new BadRequest('You do not add yourself.');
        if (u.role !== 'pwvsb_officer' || u.integration || accessClosed(u, today) || setsWholeChart(u))
          throw new BadRequest(`${u.name} is not central office staff who can be added (leaders already set posts).`);
      }
      const now = {
        hrAdmin: input.hrAdmin === true,
        itTeam: input.itTeam === true,
        userIds: ids,
        moneyNeedsSecond: input.moneyNeedsSecond === true,
      };
      const old = await tx.get('postSetters', 'post-setters');
      const before = old ?? { ...SETTERS_START, history: [] as PostSetters['history'] };
      if (
        before.hrAdmin === now.hrAdmin &&
        before.itTeam === now.itTeam &&
        (before.moneyNeedsSecond === true) === now.moneyNeedsSecond &&
        JSON.stringify(before.userIds) === JSON.stringify(now.userIds)
      )
        throw new BadRequest('Nothing changed.');
      const stamp = { by: me.name, byId: me.id, at: this.clock(), reason };
      const row: PostSetters = { id: 'post-setters', ...now, ...stamp, history: [...before.history, { ...now, ...stamp }].slice(-50) };
      if (old) {
        const { id: _id, ...patch } = row;
        await tx.update('postSetters', row.id, patch);
      } else await tx.insert('postSetters', row);
      return row;
    });
  }

  /**
   * The CEO names the ACT Director (Fauzan, 11 Dec 2026, after the ACT Director's own account could not see the switch for
   * who sets posts: no screen gave a real account the ACT Director post). One holder: a new one ends the old holder's
   * ACT Director role (they stay in the ACT department). Central office staff only, never the CEO's own account or another
   * leader, always with a reason. In the database it goes through prima.set_act_director (module act-director-v1).
   */
  async setActDirector(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postChanges', 'posts');
      const today = this.today();
      const me = await tx.get('users', user.id);
      if (!me || !namesActDirector(me) || accessClosed(me, today)) throw new AccessDenied('hr.monitor', '(the CEO names the ACT Director)');
      const target = await tx.get('users', String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new BadRequest('You do not name yourself.');
      if (!actDirectorCandidate(target, today))
        throw new BadRequest(`${target.name} is not central office staff who can be named ACT Director.`);
      if (target.actRole === 'lead') throw new BadRequest(`${target.name} is already the ACT Director.`);
      const at = this.clock();
      const id = `post-${sha256Hex(`${target.id}|act_director|${at}|${me.id}`).slice(0, 16)}`;
      const rec = (u: User) => u as unknown as Record<string, unknown>;
      let change: PostChange;
      let ended: string[] = [];
      if (tx.setActDirector) {
        const r = await tx.setActDirector({ id, userId: target.id, reason });
        change = r.change;
        ended = r.ended;
      } else {
        for (const u of await tx.list('users', {}))
          if (u.id !== target.id && u.actRole === 'lead') {
            await tx.update('users', u.id, { actRole: undefined } as Partial<User>);
            ended.push(u.name);
          }
        const before = Object.fromEntries(
          [...POST_FIELDS, ...POST_DETAIL_FIELDS].filter((f) => rec(target)[f] !== undefined).map((f) => [f, rec(target)[f]]),
        );
        const patch = Object.fromEntries([...POST_FIELDS, ...POST_DETAIL_FIELDS].map((f) => [f, undefined])) as Record<string, unknown>;
        Object.assign(patch, { role: 'pwvsb_officer', department: 'audit', actRole: 'lead', title: 'ACT Director' });
        await tx.update('users', target.id, patch as Partial<User>);
        change = {
          id,
          userId: target.id,
          name: target.name,
          before: { fields: before, title: target.title },
          post: 'act_director',
          title: 'ACT Director',
          detail: {} as PostDetail,
          reason,
          by: me.name,
          byId: me.id,
          at,
          endedGrants: [],
        };
        await tx.insert('postChanges', change);
      }
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_set',
        entity: 'hr.monitor',
        entityId: id,
        summary: `${target.name}: named ACT Director${ended.length ? ` (ended for ${ended.join(', ')})` : ''}. Reason: ${reason}`.slice(
          0,
          900,
        ),
      });
      return { id, post: 'act_director', title: 'ACT Director', ended };
    });
  }

  private async setPostNow(
    user: User,
    input: Record<string, unknown>,
    gated: boolean,
    ask: { id: Id; input: Record<string, unknown> } | null,
  ) {
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postChanges', 'posts');
      const today = this.today();
      const me = await tx.get('users', user.id);
      const rule = await postSetters(tx);
      if (!me || !setsStaffPosts(me, rule) || accessClosed(me, today))
        throw new AccessDenied(
          'hr.monitor',
          '(the Chief of Staff, the Deputy Chief of Staff, the CEO or staff the ACT Director switched on set staff posts)',
        );
      const target = await tx.get('users', String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new AccessDenied('hr.monitor', '(nobody sets their own post; another of the CoS, DCoS or CEO does)');
      const why = postSettableReason(target, today);
      if (why) throw new BadRequest(`${target.name}'s post is not set here: ${why}.`);
      const t = SETTABLE_TEMPLATES.find((x) => x.key === input.post);
      if (!t) throw new BadRequest('Choose the post.');
      const companies = await companyList(tx);
      const detail = this.detailOf(t, input, new Set(companies.filter((c) => !CENTRAL_EMPLOYER_IDS.includes(c.id)).map((c) => c.id)));
      const title = tidy(input.title) || t.label;
      if (title.length < 2 || title.length > 160 || CONTROL.test(String(input.title ?? '')))
        throw new BadRequest('The job title must be 2 to 160 characters.');
      const full = officeFullAccess(target);
      // P189: an office full-access account only takes the post's name (heldPost); its access stays the same.
      const after = full ? ({ ...target, heldPost: t.key, title } as User) : withPost(target, t, detail, title);
      const rec = (u: User) => u as unknown as Record<string, unknown>;
      const same = [...POST_FIELDS, ...POST_DETAIL_FIELDS, 'title', 'companyIds', 'heldPost'].every(
        (f) => JSON.stringify(rec(after)[f] ?? null) === JSON.stringify(rec(target)[f] ?? null),
      );
      if (same) {
        // P198: marked, so an approval of an ask already in place just closes it (see setPost).
        throw Object.assign(new BadRequest(`${target.name} already holds this post.`), { alreadyHolds: true });
      }
      if (
        hrAdminOnly(me, rule) &&
        rule.moneyNeedsSecond &&
        MONEY_POSTS.includes(t.key) &&
        !(ask && (isActHead(me) || tunesPostSetters(me)))
      ) {
        // The HR Administrator asks; one of the CoS, DCoS or CEO confirms (never the HR Administrator).
        if (ask || !gated)
          throw new AccessDenied(
            'hr.monitor',
            `(${t.label} handles money, pay, stock or controlled items: the Chief of Staff, the Deputy Chief of Staff or the CEO ${ask ? 'confirms' : 'sets'} it)`,
          );
      }
      if (gated && !ask) throw new NeedsSecond(target, t.key, t.label);
      const at = this.clock();
      const id = `post-${sha256Hex(`${target.id}|${t.key}|${at}|${me.id}`).slice(0, 16)}`;
      // P195 (audit against upstream bd6b6618): one ACT Director, as set_act_director keeps it. Filling the post here ends
      // any other holder's ACT Director role (on PostgreSQL the trigger of module office-act-one-holder-v1 does it).
      const endedAct =
        t.key === 'act_director'
          ? (await tx.list('users', {})).filter((u) => u.id !== target.id && (u.actRole === 'lead' || u.heldPost === 'act_director'))
          : [];
      let change: PostChange;
      if (tx.setStaffPost) {
        change = await tx.setStaffPost({ id, userId: target.id, post: t.key, detail, title, reason });
      } else {
        for (const u of endedAct)
          await tx.update('users', u.id, {
            ...(u.actRole === 'lead' ? { actRole: undefined } : {}),
            ...(u.heldPost === 'act_director' ? { heldPost: undefined } : {}),
          } as Partial<User>);
        const before = Object.fromEntries(
          [...POST_FIELDS, ...POST_DETAIL_FIELDS].filter((f) => rec(target)[f] !== undefined).map((f) => [f, rec(target)[f]]),
        );
        const patch = full
          ? { heldPost: t.key, title }
          : Object.fromEntries([...POST_FIELDS, ...POST_DETAIL_FIELDS, 'title', 'companyIds'].map((f) => [f, rec(after)[f]]));
        await tx.update('users', target.id, patch as Partial<User>);
        const endedGrants: Id[] = [];
        if (t.where === 'office' && !full) {
          for (const g of await tx.list('grants', {}))
            if (g.userId === target.id && g.validTo >= today) {
              const end = dateOf(new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString());
              await tx.update('grants', g.id, { validTo: end < g.validFrom ? g.validFrom : end });
              endedGrants.push(g.id);
            }
        }
        change = {
          id,
          userId: target.id,
          name: target.name,
          before: { fields: before, title: target.title },
          post: t.key,
          title,
          detail,
          reason,
          by: me.name,
          byId: me.id,
          at,
          endedGrants,
        };
        await tx.insert('postChanges', change);
      }
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_set',
        entity: 'hr.monitor',
        entityId: id,
        summary:
          `${target.name}: post ${postLabelOfFields(change.before.fields)} -> ${t.label} (${title})${change.endedGrants.length ? `, ${change.endedGrants.length} company access line(s) ended` : ''}${ask ? ' (second person confirmed the ask)' : ''}${endedAct.length ? ` (ACT Director ended for ${endedAct.map((u) => u.name).join(', ')})` : ''}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      if (ask) await this.second!.closeAsk(tx, me, ask, 'done', reason);
      return { id, post: t.key, title, endedGrants: change.endedGrants.length, headOf: chartHeadsOf(target) };
    });
  }

  /**
   * P178 (Agentic Office, Fitri 7 Dec 2026: "clear all staff posts, do from scratch"): the CoS, DCoS or CEO takes a staff
   * member out of their post, straight away, with a reason. Every job field is cleared; the account is plain central
   * staff (their own record, clock, leave and claims). Same accounts as setPost; kept in the post history as "none".
   * On PostgreSQL prima.clear_staff_post (module office-staff-posts-clear-v1) checks the same rules again.
   */
  async clearPost(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const out = await this.store.transaction(async (tx) => {
      await tx.lock?.('postChanges', 'posts');
      const today = this.today();
      const me = await tx.get('users', user.id);
      // P188: the staff who set posts (HR, IT, the ACT Director) also take people out, while no money post waits for a
      // second person (module office-post-setters-act-v1 checks the same on PostgreSQL).
      const rule = await postSetters(tx);
      if (
        !me ||
        !(setsWholeChart(me) || (hrAdminOnly(me, rule) && !rule.moneyNeedsSecond && !itAsksForPosts(me, rule))) ||
        accessClosed(me, today)
      )
        throw new AccessDenied(
          'hr.monitor',
          '(the Chief of Staff, the Deputy Chief of Staff, the CEO or staff the ACT Director switched on take people out of posts)',
        );
      const target = await tx.get('users', String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new AccessDenied('hr.monitor', '(nobody sets their own post; another of the CoS, DCoS or CEO does)');
      const why = postSettableReason(target, today);
      if (why) throw new BadRequest(`${target.name}'s post is not set here: ${why}.`);
      const was = postOf(target);
      const rec = (u: User) => u as unknown as Record<string, unknown>;
      const office = target.role === 'company_manager' || target.role === 'admin_exec';
      const at = this.clock();
      const id = `post-${sha256Hex(`${target.id}|none|${at}|${me.id}`).slice(0, 16)}`;
      let change: PostChange;
      if (officeFullAccess(target) && !target.heldPost) throw new BadRequest(`${target.name} holds no post.`);
      if (tx.clearStaffPost) {
        change = await tx.clearStaffPost({ id, userId: target.id, reason });
      } else if (officeFullAccess(target)) {
        // P189: their post's name comes off; their full access stays.
        await tx.update('users', target.id, { heldPost: undefined } as Partial<User>);
        change = {
          id,
          userId: target.id,
          name: target.name,
          before: { fields: { heldPost: target.heldPost }, title: target.title },
          post: 'none',
          title: target.title,
          detail: {},
          reason,
          by: me.name,
          byId: me.id,
          at,
          endedGrants: [],
        };
        await tx.insert('postChanges', change);
      } else {
        const before = Object.fromEntries(
          [...POST_FIELDS, ...POST_DETAIL_FIELDS].filter((f) => rec(target)[f] !== undefined).map((f) => [f, rec(target)[f]]),
        );
        const out = { ...target } as Record<string, unknown>;
        for (const f of [...POST_FIELDS, ...POST_DETAIL_FIELDS]) delete out[f];
        Object.assign(out, { role: 'pwvsb_officer', title: 'Staff' }, office ? { companyIds: [] } : {});
        if (
          [...POST_FIELDS, ...POST_DETAIL_FIELDS, 'title', 'companyIds'].every(
            (f) => JSON.stringify(out[f] ?? null) === JSON.stringify(rec(target)[f] ?? null),
          )
        )
          throw new BadRequest(`${target.name} holds no post.`);
        const patch = Object.fromEntries([...POST_FIELDS, ...POST_DETAIL_FIELDS, 'title', 'companyIds'].map((f) => [f, out[f]]));
        await tx.update('users', target.id, patch as Partial<User>);
        const endedGrants: Id[] = [];
        if (office)
          for (const g of await tx.list('grants', {}))
            if (g.userId === target.id && g.validTo >= today) {
              const end = dateOf(new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString());
              await tx.update('grants', g.id, { validTo: end < g.validFrom ? g.validFrom : end });
              endedGrants.push(g.id);
            }
        change = {
          id,
          userId: target.id,
          name: target.name,
          before: { fields: before, title: target.title },
          post: 'none',
          title: 'Staff',
          detail: {},
          reason,
          by: me.name,
          byId: me.id,
          at,
          endedGrants,
        };
        await tx.insert('postChanges', change);
      }
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_set',
        entity: 'hr.monitor',
        entityId: id,
        summary:
          `${target.name}: post ${postLabelOfFields(change.before.fields)} -> no post${change.endedGrants.length ? `, ${change.endedGrants.length} company access line(s) ended` : ''}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      return { id, post: 'none', was, endedGrants: change.endedGrants.length };
    });
    // P191: nothing waits any more for someone just taken out of their post.
    await this.supersede(user, String(input.userId ?? ''), `Taken out of their post by ${user.name}.`);
    return out;
  }

  /** P191: close the person's waiting asks after a direct change; never fails the change itself (already made). */
  private async supersede(user: User, targetId: Id, note: string): Promise<void> {
    try {
      if (this.second?.supersedeAsks && (await this.second.installed())) await this.second.supersedeAsks(this.store, user, targetId, note);
    } catch {
      /* the ask stays open; Integrity checks still lists it */
    }
  }

  /** The sectors as the map shows them: companies, head, and the licensed companies in no sector. */
  private sectorView(
    sectors: PostSector[],
    users: User[],
    licensed: { id: Id; name: string }[],
    companyName: Map<Id, string>,
    show: boolean,
    me: User,
    today: IsoDate,
  ) {
    const mine = sectors.filter(
      (s) => s.headId === me.id || s.companyIds.some((c) => me.role === 'company_manager' && me.companyIds.includes(c)),
    );
    const list = show ? sectors : mine;
    const inSector = new Set(sectors.flatMap((s) => s.companyIds));
    return {
      max: RULES.orgSector.value.maxCompanies,
      list: list
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => {
          const head = s.headId ? users.find((u) => u.id === s.headId) : undefined;
          const valid = canHeadSector(head, s.companyIds, today);
          return {
            id: s.id,
            name: s.name,
            companies: s.companyIds.map((c) => ({
              id: c,
              name: companyName.get(c) ?? c,
              head:
                users.find((u) => u.role === 'company_manager' && u.companyIds[0] === c && !u.title.startsWith('General'))?.name ?? null,
            })),
            head: head ? { id: head.id, name: head.name, title: head.title, valid } : null,
            reason: s.reason,
            by: s.by,
            at: s.at,
          };
        }),
      notInSector: show ? licensed.filter((c) => !inSector.has(c.id)).map((c) => ({ id: c.id, name: c.name })) : [],
      heads: show
        ? users
            .filter((u) => u.role === 'company_manager' && !u.integration)
            .map((u) => ({ id: u.id, name: u.name, title: u.title, companyId: u.companyIds[0] ?? null }))
        : [],
    };
  }

  /** P192: Finance's head and deputy (org chart), the Finance team leaders, and the branches with their managers. */
  private async addOnView(users: User[], companyName: Map<Id, string>, today: IsoDate) {
    const line = (await this.store.list('orgLines', {}).catch(() => [] as OrgLine[])).find(
      (l) => l.id === 'head-d_finance' && (!l.until || l.until >= today),
    );
    const open = users.filter((u) => !accessClosed(u, today) && !u.integration);
    const name = (id: Id | null | undefined) => (id ? (users.find((u) => u.id === id)?.name ?? null) : null);
    const headId = line ? (line.headId ?? null) : (open.find((u) => u.headOf?.includes('d_finance'))?.id ?? null);
    const deputyId = line ? (line.deputyId ?? null) : (open.find((u) => u.deputyOf?.includes('d_finance'))?.id ?? null);
    const branches = await this.store.list('branches', {}).catch(() => []);
    return {
      finance: {
        headId,
        headName: name(headId),
        deputyId,
        deputyName: name(deputyId),
        leaders: open
          .filter((u) => u.role === 'pwvsb_officer' && u.financeRole === 'leader')
          .map((u) => ({ id: u.id, name: u.name, team: u.financeTeam ?? null }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
      branches: branches
        .filter((b) => b.status !== 'closed')
        .map((b) => {
          const m = open.find((u) => u.branchId === b.id);
          return {
            id: b.id,
            name: b.name,
            companyId: b.companyId,
            company: companyName.get(b.companyId) ?? b.companyId,
            managerId: m?.id ?? null,
            managerName: m?.name ?? null,
          };
        })
        .sort((a, b) => `${a.company} ${a.name}`.localeCompare(`${b.company} ${b.name}`)),
      // Who may take either post: office staff with no director or full access (addOnRefusal).
      people: open
        .filter((u) => addOnRefusal(u, today) === null)
        .map((u) => ({
          id: u.id,
          name: u.name,
          title: u.title,
          companyIds: u.companyIds,
          creditOfficer: !!u.creditOfficer,
          branchId: u.branchId ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Structure checks Prima runs by itself (ORG-LAYERS, ORG-SECTOR, the Deputy FD). Shown to whole-chart viewers. */
  private async checks(users: User[], managerOf: Map<Id, { manager: User | null; assumed: boolean }>) {
    const out: { key: string; ok: boolean; text: string; people: string[] }[] = [];
    const { maxManagerLayers, siteOfficerOverGuards } = RULES.orgLayers.value;
    // Layers: the longest line of managers above anyone on the chart (guards sit one level below the site officer).
    let deepest = 0;
    let who: User | null = null;
    for (const u of users) {
      let d = 0;
      let cur: User | null = u;
      const seenIds = new Set<Id>();
      while (cur && d < 20) {
        const m: User | null = managerOf.get(cur.id)?.manager ?? null;
        if (!m || seenIds.has(m.id)) break;
        seenIds.add(m.id);
        d++;
        cur = m;
      }
      if (d > deepest) {
        deepest = d;
        who = u;
      }
    }
    // Guards are below the deepest officer: their manager layers are the officer's line plus the officer.
    const toGuard = deepest + (who && (who.role === 'supervisor' || who.opsTier === 'patrol') ? 1 : 0);
    out.push({
      key: 'layers',
      ok: toGuard <= maxManagerLayers,
      text: `${toGuard} manager layer(s) from the CEO to the front line (cap ${maxManagerLayers}, ORG-LAYERS).${toGuard > maxManagerLayers ? ' Put the new post beside a level, not below it.' : ''}`,
      people: toGuard > maxManagerLayers && who ? [who.name] : [],
    });
    // A site officer wherever a patrolling officer has more than 30 guards rostered today at their sites.
    const today = this.today();
    const officers = users.filter((u) => u.opsTier === 'patrol');
    const heavy: string[] = [];
    for (const o of officers) {
      const shifts = (await this.store.list('shifts', { companyId: o.companyIds, siteId: o.siteIds }).catch(() => [])).filter(
        (x) => x.date === today && x.personId,
      );
      const guards = new Set(shifts.map((x) => x.personId)).size;
      if (guards <= siteOfficerOverGuards) continue;
      const covered = users.filter((u) => u.role === 'supervisor' && u.siteIds.some((sid) => o.siteIds.includes(sid))).length;
      if (!covered) heavy.push(`${o.name} (${guards} guards, no site officer)`);
    }
    out.push({
      key: 'site_officers',
      ok: !heavy.length,
      text: heavy.length
        ? `${heavy.length} patrolling officer(s) have more than ${siteOfficerOverGuards} guards and no site officer at their sites (ORG-LAYERS).`
        : `Every patrolling officer with more than ${siteOfficerOverGuards} guards has a site officer at their sites.`,
      people: heavy,
    });
    const dfd = users.filter((u) => (u.deputyOf ?? []).includes('d_finance'));
    const badDfd = dfd.filter((u) => u.financeRole !== 'leader');
    out.push({
      key: 'deputy_fd',
      ok: dfd.length === 1 && !badDfd.length,
      text: !dfd.length
        ? 'No Deputy Finance Director named yet: name a Finance team leader as deputy of Finance in the Org chart.'
        : badDfd.length
          ? 'The Deputy Finance Director must also lead a Finance team (Fauzan, 28 Nov 2026).'
          : 'The Deputy Finance Director is named and leads a Finance team.',
      people: badDfd.map((u) => u.name),
    });
    return out;
  }

  /** The CEO or the HR Director sets a company sector: its name, up to 5 licensed companies and its head. */
  async setSector(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const name = tidy(input.name);
    if (name.length < 2 || name.length > 80 || CONTROL.test(String(input.name ?? '')))
      throw new BadRequest('The sector name must be 2 to 80 characters.');
    const max = RULES.orgSector.value.maxCompanies;
    const companyIds = Array.isArray(input.companyIds) ? [...new Set((input.companyIds as unknown[]).map(String))].sort() : [];
    if (!companyIds.length || companyIds.length > max) throw new BadRequest(`Choose 1 to ${max} companies for the sector (ORG-SECTOR).`);
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postChanges', 'sectors');
      const today = this.today();
      const me = await tx.get('users', user.id);
      if (!me || !setsWholeChart(me) || accessClosed(me, today))
        throw new AccessDenied('hr.monitor', '(the CEO or the HR Director sets company sectors)');
      const licensed = new Set((await companyList(tx)).filter((c) => !CENTRAL_EMPLOYER_IDS.includes(c.id)).map((c) => c.id));
      if (companyIds.some((c) => !licensed.has(c))) throw new BadRequest('A sector holds licensed companies only.');
      const rawId = tidy(input.id);
      const id = rawId || `sector-${sha256Hex(`${name}|${this.clock()}|${me.id}`).slice(0, 12)}`;
      if (!/^sector-[a-z0-9-]{1,40}$/.test(id)) throw new BadRequest('Unknown sector.');
      const all = await tx.list('postSectors', {});
      const existing = all.find((s) => s.id === id);
      if (rawId && !existing) throw new NotFound('Sector');
      const taken = all
        .filter((s) => s.id !== id)
        .flatMap((s) => s.companyIds.filter((c) => companyIds.includes(c)).map((c) => `${c} (${s.name})`));
      if (taken.length) throw new BadRequest(`A company sits in one sector only: ${taken.join(', ')}.`);
      const headId = input.headId == null || input.headId === '' ? null : String(input.headId);
      if (headId) {
        const head = await tx.get('users', headId);
        if (!canHeadSector(head, companyIds, today))
          throw new BadRequest(
            'The sector head must be the Company Manager of one of the sector\'s companies (Fauzan, 28 Nov 2026: "Sector head is also companies head").',
          );
        if (all.some((s) => s.id !== id && s.headId === headId)) throw new BadRequest('This person already heads another sector.');
      }
      const at = this.clock();
      const row: PostSector = { id, name, companyIds, headId, reason, by: me.name, byId: me.id, at };
      if (existing) await tx.update('postSectors', id, row);
      else await tx.insert('postSectors', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.sector_set',
        entity: 'hr.monitor',
        entityId: id,
        summary: `Sector ${name}: ${companyIds.length} company(ies), head ${headId ?? 'not named'}. Reason: ${reason}`.slice(0, 900),
      });
      return row;
    });
  }

  /**
   * P192 (Agentic Office, Fitri 13 Dec 2026: "why I cant people in some posts?", then "yes proceed"): the credit officer
   * and a Branch Manager are put in, and taken off, on Staff posts. Both sit on the person's own account as one field
   * (creditOfficer, branchId) on top of their post, so this changes that field only, never the post's other job fields.
   * The CEO, the Chief of Staff or the Deputy (and the office's full-access accounts) set them, with a reason. A Branch
   * Manager runs one branch of a company they work for, one manager to a branch. On PostgreSQL the app role may not write
   * accounts: prima.set_staff_addon (module office-addon-posts-v1) checks the same rules again and writes it.
   */
  async setAddOn(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const post = String(input.post ?? '');
    if (post !== 'credit_officer' && post !== 'branch_manager') throw new BadRequest('Choose the credit officer or Branch Manager post.');
    const on = input.on === true;
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    return this.store.transaction(async (tx) => {
      await tx.lock?.('postChanges', 'posts');
      const today = this.today();
      const me = await tx.get('users', user.id);
      if (!me || !setsWholeChart(me) || accessClosed(me, today))
        throw new AccessDenied(
          'hr.monitor',
          '(the CEO, the Chief of Staff or the Deputy Chief of Staff sets the credit officer and Branch Managers)',
        );
      const target = await tx.get('users', String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new AccessDenied('hr.monitor', '(nobody sets their own post)');
      const why = addOnRefusal(target, today);
      if (why) throw new BadRequest(`${target.name} cannot be given this post: ${why}.`);
      let branchId: Id | null = null;
      if (post === 'credit_officer') {
        if (on && target.creditOfficer) throw new BadRequest(`${target.name} is already the credit officer.`);
        if (!on && !target.creditOfficer) throw new BadRequest(`${target.name} is not a credit officer.`);
        if (on && target.branchId) throw new BadRequest(`${target.name} is a Branch Manager. Take them off their branch first.`);
      } else if (on) {
        branchId = tidy(input.branchId);
        const branch = branchId ? await tx.get('branches', branchId) : null;
        if (!branch || branch.status === 'closed') throw new BadRequest('Choose an open branch.');
        if (target.branchId === branchId) throw new BadRequest(`${target.name} already manages this branch.`);
        if (target.creditOfficer) throw new BadRequest(`${target.name} is the credit officer. Take them off that first.`);
        if (!target.companyIds.includes(branch.companyId))
          throw new BadRequest(`${target.name} does not work for the company of ${branch.name}. Choose a branch of their own company.`);
        const other = (await tx.list('users', {})).find((u) => u.id !== target.id && u.branchId === branchId && !accessClosed(u, today));
        if (other) throw new BadRequest(`${other.name} manages ${branch.name}. Take them off it first.`);
      } else if (!target.branchId) throw new BadRequest(`${target.name} is not a Branch Manager.`);
      const field = post === 'credit_officer' ? 'creditOfficer' : 'branchId';
      const rec = (u: User) => u as unknown as Record<string, unknown>;
      const before = Object.fromEntries(
        [...POST_FIELDS, ...POST_DETAIL_FIELDS, 'branchId']
          .filter((f) => rec(target)[f] !== undefined && rec(target)[f] !== null)
          .map((f) => [f, rec(target)[f]]),
      );
      const after = { ...target } as Record<string, unknown>;
      if (on) after[field] = post === 'credit_officer' ? true : branchId;
      else delete after[field];
      const nowPost = postOf(after as unknown as User) ?? 'none';
      const at = this.clock();
      const id = `post-${sha256Hex(`${target.id}|${post}|${on}|${at}|${me.id}`).slice(0, 16)}`;
      let change: PostChange;
      if (tx.setStaffAddOn) {
        change = await tx.setStaffAddOn({ id, userId: target.id, post, on, branchId, after: nowPost, reason });
      } else {
        await tx.update('users', target.id, { [field]: on ? after[field] : undefined } as Partial<User>);
        change = {
          id,
          userId: target.id,
          name: target.name,
          before: { fields: before, title: target.title },
          post: nowPost,
          title: target.title,
          detail: {},
          reason,
          by: me.name,
          byId: me.id,
          at,
          endedGrants: [],
        };
        await tx.insert('postChanges', change);
      }
      const label = POSTS.find((p) => p.key === post)!.label;
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_addon',
        entity: 'hr.monitor',
        entityId: id,
        summary: `${target.name}: ${on ? 'made' : 'no longer'} ${label}${branchId ? ` (${branchId})` : ''}. Reason: ${reason}`.slice(
          0,
          900,
        ),
      });
      return { id: change.id, post: change.post, on };
    });
  }

  /** The CoS, DCoS or CEO sets the planned number for a post (replacing the built-in one). */
  async setPlan(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300 || CONTROL.test(String(input.reason ?? '')))
      throw new BadRequest('Give the reason (3 to 300 characters).');
    const key = String(input.post ?? '');
    const p = POSTS.find((x) => x.key === key);
    if (!p) throw new BadRequest('Choose the post.');
    if (p.group === 'leaders') throw new BadRequest('Leader posts are one each.');
    if (p.key === 'sector_head') throw new BadRequest('Sector heads follow the companies: one for every 5 (ORG-SECTOR).');
    const min = Number(input.min);
    const max = input.max == null || input.max === '' ? min : Number(input.max);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || max > 5000)
      throw new BadRequest('The planned number is a whole number from 0 to 5000 (and the most is not below the least).');
    const perCompany = !!p.planned?.perCompany;
    const today = this.today();
    const me = await this.store.get('users', user.id);
    if (!me || !setsWholeChart(me) || accessClosed(me, today))
      throw new AccessDenied('hr.monitor', '(the Chief of Staff, the Deputy Chief of Staff or the CEO sets planned numbers)');
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const row: PostPlan = { id: key, min, max, perCompany, reason, by: me.name, byId: me.id, at };
      if (await tx.get('postPlans', key)) await tx.update('postPlans', key, row);
      else await tx.insert('postPlans', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_plan',
        entity: 'hr.monitor',
        entityId: key,
        summary:
          `Planned number for ${p.label}: ${min === max ? min : `${min} to ${max}`}${perCompany ? ' per company' : ''}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      return row;
    });
  }

  /** The CoS, DCoS or CEO adds HR's own job description lines to a post (empty clears them). */
  async setNote(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(STAFF_POSTS_MISSING);
    const today = this.today();
    const me = await this.store.get('users', user.id);
    if (!me || !setsWholeChart(me) || accessClosed(me, today))
      throw new AccessDenied('hr.monitor', '(the Chief of Staff, the Deputy Chief of Staff or the CEO writes job descriptions)');
    const key = String(input.post ?? '');
    if (!POSTS.some((p) => p.key === key)) throw new BadRequest('Choose the post.');
    const raw = Array.isArray(input.lines) ? (input.lines as unknown[]) : typeof input.lines === 'string' ? input.lines.split('\n') : [];
    const lines = raw.map(tidy).filter(Boolean);
    if (lines.length > 20 || lines.some((l) => l.length > 300)) throw new BadRequest('At most 20 lines of at most 300 characters each.');
    const reason = tidy(input.reason);
    if (reason.length < 3 || reason.length > 300) throw new BadRequest('Give the reason (3 to 300 characters).');
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const row: PostNote = { id: key, lines, reason, by: me.name, byId: me.id, at };
      if (await tx.get('postNotes', key)) await tx.update('postNotes', key, row);
      else await tx.insert('postNotes', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.post_note',
        entity: 'hr.monitor',
        entityId: key,
        summary: `Job description for ${POSTS.find((p) => p.key === key)!.label}: ${lines.length} line(s). Reason: ${reason}`.slice(0, 900),
      });
      return row;
    });
  }
}

/** Every company's id and name (the database store reads them through prima.acc_companies, past the company wall). */
async function companyList(s: Store): Promise<{ id: Id; name: string }[]> {
  try {
    if (s.accountCompanies && (!s.hasTable || (await s.hasTable('accountRequests')))) {
      const r = await s.accountCompanies();
      if (r.length) return r;
    }
  } catch {
    // Not an HR Director or CEO, or Accounts and Access not installed: read the companies this person may see.
  }
  return (await s.list('companies', {}).catch(() => [])).map((c) => ({ id: c.id, name: c.name }));
}
