/**
 * RACI for the biggest decisions (Fauzan, 28 Nov 2026, structure comparison point 9: "Yes. Automate raci").
 *
 * Each row names posts (staff-posts.ts POSTS keys), never people: R prepares, A decides last, C is consulted or checks,
 * consents or approves first, I is told. Prima fills in who holds each post today and checks each row by itself (nobody
 * holds the deciding post; one person would prepare and decide; the deciding post is vacant), so the table follows every
 * post change with no typing. The rows restate owner decisions already built into Prima's approvals; each carries its
 * source. Changing who approves is still a change to that module and its rule, never an edit here alone.
 */
export interface RaciRow {
  key: string;
  decision: string;
  r: string[];
  a: string[];
  c: string[];
  i: string[];
  basis: string;
}

export const RACI: readonly RaciRow[] = Object.freeze([
  {
    key: 'staff_payroll',
    decision: 'Staff payroll',
    r: ['hr'],
    a: ['coo'],
    c: ['cos', 'vice_chairman'],
    i: ['finance_director'],
    basis: 'Salary approval, Fauzan 26 Oct 2026: the CoS approves, then the COO; the Vice Chairman consents to salary amounts',
  },
  {
    key: 'guard_pay',
    decision: 'Guard and officer salaries',
    r: ['finance_leader'],
    a: ['coo'],
    c: ['ops_om'],
    i: ['company_manager'],
    basis: 'Salary approval, 26 Oct 2026; payroll paths, 27 Oct 2026 (guard pay from JA through Finance)',
  },
  {
    key: 'payments',
    decision: 'Payments to suppliers',
    r: ['finance_leader'],
    a: ['finance_director', 'ceo'],
    c: ['finance_deputy'],
    i: ['company_manager'],
    basis: 'Finance phase 2, Fauzan 31 Oct 2026: the FD or the CEO approves payments',
  },
  {
    key: 'cash_pay',
    decision: 'Daily cash pay',
    r: ['finance_leader'],
    a: ['finance_director'],
    c: [],
    i: ['coo', 'ceo'],
    basis: 'Daily cash pay, Fauzan 2 Nov 2026: Finance lists, the FD alone approves, the COO or CEO pays',
  },
  {
    key: 'staff_claims',
    decision: 'Staff claims (medical, optical, travel)',
    r: ['hr'],
    a: ['cos'],
    c: ['company_manager'],
    i: ['finance_leader'],
    basis: 'Staff claims policy and receipt wallet, Fauzan 26 Oct and 2 Nov 2026: the company head verifies, the CoS approves',
  },
  {
    key: 'office_leave',
    decision: 'Office staff leave',
    r: ['admin_exec'],
    a: ['hr'],
    c: ['company_manager'],
    i: ['cos'],
    basis: 'Routing decisions, Fauzan 3 Nov 2026: the company head authorises, then HR decides',
  },
  {
    key: 'guard_leave',
    decision: 'Guard and officer leave',
    r: ['patrol_officer'],
    a: ['ops_om'],
    c: [],
    i: ['company_manager'],
    basis: 'Guard profile and leave, 25 Oct 2026: the OM decides for guards and officers',
  },
  {
    key: 'vacancy',
    decision: 'Opening a vacancy',
    r: ['hr'],
    a: ['ceo'],
    c: ['company_manager', 'cos'],
    i: ['finance_director'],
    basis: 'HR standing decision: vacancies are approved by the CEO and signed by the company head',
  },
  {
    key: 'promotion',
    decision: 'Promotion',
    r: ['hr'],
    a: ['ceo'],
    c: ['cos', 'vice_chairman'],
    i: ['company_manager'],
    basis: 'Staff movement, Fauzan 3 Nov 2026: the HR Director and the CEO, with the Vice Chairman consenting',
  },
  {
    key: 'post_change',
    decision: "Setting a staff member's post",
    r: ['hr'],
    a: ['cos', 'deputy_cos', 'ceo'],
    c: [],
    i: ['it_manager'],
    basis: 'Decision card, 28 Nov 2026: "HR Director or CEO sets directly"',
  },
  {
    key: 'sector',
    decision: 'Setting a company sector and its head',
    r: ['hr'],
    a: ['ceo', 'cos', 'deputy_cos'],
    c: ['coo'],
    i: ['company_manager'],
    basis: 'Fauzan, 28 Nov 2026: sector heads report to the CEO and cover 5 company heads',
  },
  {
    key: 'tender',
    decision: 'Lodging a company tender',
    r: ['admin_exec'],
    a: ['company_manager'],
    c: [],
    i: ['director_office'],
    basis:
      'Tender inside each company, Fauzan 1 Dec 2026 (rule TENDER-COMPANY-ONLY): the company prepares and lodges, only the company manager decides to bid; the Director Office shares the brief',
  },
  {
    key: 'purchase',
    decision: 'Procurement purchase',
    r: ['proc_executive'],
    a: ['ceo'],
    c: ['proc_manager', 'coo'],
    i: ['finance_leader'],
    basis: 'Procurement, Fauzan 27 Oct 2026: 3 quotes and an online price; the COO and the CEO approve',
  },
  {
    key: 'it_purchase',
    decision: 'IT purchase',
    r: ['proc_executive'],
    a: ['coo'],
    c: ['it_manager', 'it_lead'],
    i: ['finance_leader'],
    basis: 'Workflow recheck, Fauzan 2 Dec 2026 (rule IT-BUY): IT asks, the IT Manager and the COO agree the need, Procurement buys',
  },
  {
    key: 'office_request',
    decision: 'Office consumables, utilities and rent',
    r: ['company_manager'],
    a: ['coo'],
    c: ['cos'],
    i: ['finance_leader'],
    basis: 'Office requests, Fauzan 26 Oct 2026: the company head requests, the CoS, then the COO final',
  },
  {
    key: 'armed_job',
    decision: 'Armed job and firearm issue',
    r: ['arms_control'],
    a: ['company_manager'],
    c: [],
    i: ['cms'],
    basis: 'Arms Control, V14-V15: Arms Control coordinates, the company authorises, CMS monitors',
  },
  {
    key: 'fw_renewal',
    decision: 'Foreign worker permit renewal',
    r: ['fwm_executive'],
    a: ['fwm_manager'],
    c: ['company_manager'],
    i: ['cos', 'coo'],
    basis: 'FWM, Fauzan 26 Oct 2026: FWM owns renewals; the ladder goes to the CoS at 30 days and the COO at 15',
  },
  {
    key: 'act_finding',
    decision: 'ACT audit finding',
    r: ['act_auditor'],
    a: ['act_director'],
    c: ['act_manager'],
    i: ['chairman', 'ceo'],
    basis: 'ACT, Fauzan 2 and 11 Nov 2026; reports to the Chairman and the CEO, Fauzan 28 Nov 2026',
  },
  {
    key: 'pdpa_gate',
    decision: 'Face and location consent gate',
    r: ['pdpa'],
    a: ['pdpa', 'cos'],
    c: [],
    i: ['ops_director'],
    basis:
      'HR standing decision: the PDPA officer or the CoS turns it on; the PDPA office sits under the Operations Director (Fauzan, 28 Nov 2026)',
  },
]);
