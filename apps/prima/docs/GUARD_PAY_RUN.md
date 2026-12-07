# Guard pay run

Fauzan, 5 Nov 2026 (third audit, item 1: "Build"): Prima's own monthly pay for guards, stationed officers and
patrolling officers, with payslips and a bank file, reading the ACT pay formulas (PR #112, `docs/PAY_FORMULAS.md`).

Status: draft, synthetic data only. Not merged, not migrated, not deployed. The JA Group app still pays guards.

Switch date (Fauzan, 8 Nov 2026): Prima takes over guard pay on 1 August 2027 (rule PAY-GUARD `switchDate: '2027-08-01'`; `primaPays` stays off until then). Until then the JA Group app keeps paying guards and Prima pay runs are side-by-side trials only. The pay formulas and guard pay modules are optional and installed later as their own step, never with a release (`docs/RELEASE_MODULE_INSTALLATION.md`).

## Who does what

| Step | Who | Notes |
| --- | --- | --- |
| Name who prepares | Company Manager (B1, Fauzan 11 Nov 2026) | Names one or more people in the company office, with a reason; changeable later, every naming kept. Operations Managers cannot be named. Module `db/modules/guard-pay-preparers-v1.sql` is proposed, not on the release list; until the CEO installs it HR keeps preparing. |
| Prepare / recalculate | The company executive the Company Manager named (B1). HR and OMs no longer prepare once the module is installed | This month or last month. Public holidays come from the yearly guard lists (below). Can enter a PCB from e-PCB or a one-off item with a reason (flagged for the COO). |
| Record whose account it is | HR | Own, joint, immediate relative's or close friend's; bank or e-wallet. Someone else's account needs the guard's consent letter, stamped by a Commissioner for Oaths (Pesuruhjaya Sumpah). |
| Approve a consent letter | COO only, no CEO stand-in (Fauzan, 6 Nov 2026) | Reason required; not the HR officer who recorded it. Until approved the account cannot be paid into. |
| List a guard for cash | Director Office staff | Only for a guard with pay and a reason. |
| Give or refuse cash | COO or CEO | Reason required; not the person who listed it. |
| Hand out cash | CEO or COO | Once the month is approved, never on a trial month; records the date. |
| Upload the signed cash receipt | Director Office staff | The guard's signed receipt paper, as proof (PDF, JPEG or PNG; SHA-256 kept). |
| Record an advance or loan | HR | Limit, purpose, repayment period (1-24 months), the worker's signed agreement. |
| Approve an advance or loan | Chief of Staff, then the CEO | Reason each; nobody decides a record they made or already approved. Finance is told at each step. |
| Pay out an advance or loan | Finance | Bank reference; only once Prima pays guards (repayments come off Prima's pay run). |
| Submit | The named company preparer (B1) | Refused while the month is open, any guard with pay has no account they can be paid into and is not listed for cash, any worked site has no formula, any shift is unlocked or has no clock-out, or a line is negative. |
| Approve | COO (CEO stands in during the pilot) | Reason required (approval-reasons rule). Nobody approves a month they prepared or submitted. Refused while a cash listing waits for a decision. Can return to the company with a reason. |
| Pay | Finance (FD or a Finance team member) | Bank reference + PCB checked. Refused while the run is a trial or a cash listing is undecided. Paid after the 7th is recorded as late (EA s.19). |
| Files | Finance (bank file, e-wallet list), HR + Finance (SQL journal, EPF, SOCSO/EIS, PCB lists), Finance + Director Office + COO/CEO (cash list) | After COO approval. A trial file's first line says DO NOT UPLOAD. |
| View | Group leaders; company manager for their own company | Read only. |
| Payslips | The guard or officer, on their Duty screen | Paid months only. |

Rule `PAY-GUARD` (`RULES.guardPayroll`): `primaPays: true` since Fauzan's go of 7 Dec 2026 (card "Full build, on now
everywhere"; "Ja app also run. We do parallel. With data import from ja app."). Every company's run is approved, paid
and gives payslips. JA keeps running beside Prima: each month is still compared with JA's imported salary file (guard by
guard) or JA's payroll feed. When JA shows a guard of the month already paid (a pay date on the salary file line, or the
feed's month marked paid), the bank, e-wallet and cash files and "Mark paid" wait until Finance ticks "I checked: nobody
is paid twice"; the audit records it. With the rule turned off, a run is a trial again, never marked paid; the database
refuses a trial stored as paid (`guard_pay_runs_trial_unpaid`).

## Paying out (Fauzan, 6 Nov 2026)

"Make sure every guard or staff are paid using bank account or e wallet only. Cash are not acceptable. A written consent
are needed for using immediate relatives or close friends accounts ... Only coo and ceo can give the cash if there is a
need for it. The list will be collected and submited by director office staff." Then: "Consent letter must be approve by
coo. The letter must have notory stamp by pesuruhjaya sumpah."

- Bank lines go in the bank file; e-wallet lines go in their own list; cash lines (given by the COO or CEO) go on the
  cash list. Fauzan, 6 Nov 2026: "Cash only by exeption. Director list will send cash person list per site per name and
  the amount, cash will be given out by ceo or coo. Signed paper of the receive collected and upload as proof. Upload
  done by director office." The cash list is grouped by site with each name and amount; the CEO or COO records the
  hand-out; the Director Office uploads the guard's signed receipt; the run shows how many are handed out and receipted. A line with no usable account blocks submission unless the Director Office lists it.
- The same account rule applies to staff payroll at submission.
- One-off deductions: equipment is never charged to the guard (EA s.24). Uniform and lost or damaged item deductions are
  a management and legal decision, not settled in code (Fauzan, 8 Nov 2026). Rule PAY-GUARD `uniformDeduction` stays
  `awaiting_decision`, so no uniform or item deduction is accepted, until they decide between the paper "Kertas
  Pelaksanaan Prima Uniform dan Peralatan" (6 Nov 2026: no automatic salary deduction) and PR #120's path
  (`fourth_fifth_set`: only a 4th or 5th uniform set, flagged on the line as an EA s.24 legal point for the CEO). A guard
  who pays for an item does so on the item, outside payroll. Advances and loans are taken back only from their approved,
  signed records.
- Legal flags kept on every such line for the CEO: EA s.25 asks for the worker's own or joint account, so an e-wallet or a
  third-party account is a legal point even with consent.
- Pay by the 7th of the next month (rule PAY-GUARD payByDay, EA s.19); the run shows the due date.
- The daily cash buffer (Finance PR #49, rule FIN-DAILYCASH) is not on this branch; the same rule needs adding there.

## Wage advances (Fauzan, 6 Nov 2026)

- The OM (or Regional OM) sets the amount and pay date (default the 20th) for one guard, or in bulk for a site, a zone
  (assumed to be a branch) or a region, from each guard's latest rostered site. This month or next month only.
- The Operations Director approves for a private site, the OGM for a government site, with a reason; one or many at once.
  Nobody approves an advance they set or changed. Any change after approval goes back for one more approval.
- Refused: no usable account, a second advance in the same month, or more than last month's wages in Prima (EA s.22). When
  last month is not in Prima the advance is flagged.
- Finance marks an advance paid with the bank reference, only once Prima pays guards. The month's pay run takes only
  actually paid advances back from net pay, after statutory shares. Approval without payment never creates a deduction.
  The recorded payment date must be within the advance month. A new advance payout is refused after the monthly run
  is submitted: return it to HR first; no further advance can be added to an already paid month.

## Advance and loan scheme (Fauzan, 6 Nov 2026, IWAY item 4)

"Yes. Approve by cos and ceo. Finance must be notify and monitored about this." Separate from the wage advance on the 20th.

- Each record: kind (advance or loan), limit, amount lent (not over the limit), purpose, repayment period in months, the
  first repayment month, and the worker's signed agreement (reference and date). Paid into the guard's own usable account.
- HR records it; the Chief of Staff approves, then the CEO, each with a reason. Finance gets a notice on every step,
  pays it out with a bank reference and sees what is lent and still owed.
- The pay run takes repayments only from these records: a one-off item naming a loan or advance is refused.
- All the employer's deductions together (one-off items, hostel utilities, wage advances and these repayments) stay
  within half the month's wages (EA s.24(8); confirmed by Fauzan, 11 Nov 2026 round 3 Q3: EPF, SOCSO and PCB are outside the cap). What does not fit
  waits; the balance stays on the record. Over 50% before any repayment holds submission, approval, payment and unpaid-run exports; HR must resolve it.
- When the month is paid, each repayment comes off its record; at zero it is settled. The database refuses a record
  without both approvals, with the two approvals by the same person, or lending more than its limit.

## Public holidays and man-hours (Fauzan, 6 Nov 2026)

- Guard holidays come from the yearly lists the Operations Director or OGM set (PR #112): the state list of the guard's
  main site, else the whole-company list. Staff holidays are different and are never read here. HR enters holidays only
  for a company with no yearly list.
- EA s.60D(2): a guard absent without leave on the rostered working day just before or after a holiday is not paid for it
  (closed month only).
- Sites over their man-hours without OD/OGM approval are flagged on the run and on each guard's line. Wages are not held,
  because they are due by the 7th.
- A holiday on a guard's rest day is not moved yet: guards have no fixed rest day in the roster.

## How a line is worked out

- Formula: the site the guard worked most days at this month; its formula is resolved site > company > region > group
  for the month (PR #112). Other sites on a different formula are flagged; a missing formula at any worked site blocks submission, approval,
  payment and unpaid-run exports under either multi-site setting. Per-site calculation never substitutes the main-site
  rate for a missing secondary formula.
- Days: a shift counts only with a clock-in, a clock-out and the supervisor's lock (W11). Two shifts on one day count once.
- Full month = the formula's `fullMonthDays` (26). Approved paid leave (annual, MC, training: one normal day, no OT) and every public holiday are paid days.
  A dated leave day is counted once, excluding days already worked or counted as paid public holidays. Overlapping
  leave records do not create extra paid days. Ordinary days worked past that room are rest days worked; days short of
  it are unpaid at the daily rate (closed month only).
- Rates (EA s.60I through the formula): daily = basic / the pay law's day divisor for the month (26 today, set by the CEO in PR #112), hourly = daily / normal hours. Overtime = the formula's OT
  hours per shift on each day worked, at the working-day, rest-day or holiday rate. Rest-day and holiday work add the
  formula's extra days' wages. Fixed allowances from the formula.
- Statutory: rates come from the statutory settings in force for the pay month (see below). Today: EPF on gross less
  overtime (KWSP), foreign 2%/2%; SOCSO and LINDUNG 24 Jam in separate columns; EIS for Malaysians 18-59; any new
  contribution the CEO adds is its own column; HRD 1% on basic and fixed allowances, Malaysians; PCB estimate unless
  HR enters the e-PCB figure. Hostel utility deductions HR already approved for that payroll month are deducted.

## Database

Optional module `db/modules/guard-pay-v1.sql` (proposal `db/proposed/guard-pay-module.json`): two company-walled tables,
`prima.guard_pay_runs`, `prima.guard_pay_advances` and `prima.guard_loans`, plus `prima.statutory_versions` (CEO writes, HR/Finance read), no DELETE, stage, status, period and amount checks. Not in the release manifest. Installing it needs Fauzan's
approval and the CEO-run migration window. Until then the screen shows no runs and preparing is refused plainly.

## Settings on the formula (ACT Director)

Fauzan, 5 Nov 2026: "Every formula can set by act director". Besides the amounts, each guard shift formula carries the
pay run settings, set on the Pay formulas screen and versioned with the formula:

| Setting | Default | Choices |
| --- | --- | --- |
| A month at more than one site | Main site's formula for the whole month | Or each day's overtime and extra pay at its own site's formula (basic and allowances stay on the main site's) |
| Public holidays are paid days | Yes (EA s.60D) | Off is flagged as a labour law point |
| Deduct days short of the full month | Yes | Off: only approved unpaid leave is deducted |
| Rest-day and holiday day pay are EPF wages | Yes | Off is flagged for Finance to confirm with KWSP |

Not on the formula: the day divisor (pay law, PR #112) and the EPF, SOCSO, LINDUNG, EIS and HRD rates (statutory
settings below). Both are set by the CEO by month.

## Statutory rates by month (CEO, Fauzan 6 Nov 2026)

"Ceo have the flexibility control to set how salary is set ... Even with socso or epf or add new way."

- Screen *Statutory rates*: the CEO sets, from a month onward, EPF (employee, employer below/above the wage limit,
  older and foreign rates, band rounding), SOCSO (rates, wage cap, older employer rate), EIS (rates, cap, ages,
  Malaysians only), LINDUNG 24 Jam (rate, cap) and HRD (rate, Malaysians only).
- New contribution types: code, name, employee %, employer %, wage cap, whether overtime counts, who it applies to
  (all, Malaysians, foreign), age limit and payee. Each shows as its own column on payslips, totals and the SQL journal.
- Every change needs a reason and the law reference; it cannot be backdated before last month; the old version is
  kept. Guard pay and staff pay both read the version in force for the pay month. Today's law is the default.
- HR and Finance see the settings; only the CEO changes them (also refused in the database).
- Database: HR now has a read-only `pay_read` door to the pay formulas, pay law and statutory settings. Before this,
  the real database hid ACT's formulas from HR and the pay run could not find a formula.

## Open points (assumptions)

1. Decided (Fauzan, 11 Nov 2026, B1): each company prepares its own run; the Company Manager names the preparer(s); the OM does not prepare. The Company Manager sees every run of the company.
2. A zone for bulk advances is a branch.
3. Officers (stationed and patrolling) use the guard shift formula of their main site.
4. The test link now carries 40 days of shift history so last month can be run.
5. EPF/SOCSO use percentages with EPF rounded up to the ringgit; the published band tables (PR #49) replace them when merged.

## Independent payroll repair checks (7 Nov 2026)

- The salary calculator and payroll both include a worked public holiday in the basic-paid month, once. Rest-day work
  remains additional. Existing ACT holiday/short-day options and advisory legal flags remain in force.
- Partial-range leave (for example 2 working days somewhere in a 3-calendar-day range) cannot identify the leave dates.
  When it intersects work, a paid holiday, another leave record, or a month boundary, the draft is held. HR must resolve
  the dated leave before release; no new workday allocation, substitute-holiday or legal policy is inferred. An isolated
  whole-month record retains its approved count. Conflicting paid and unpaid leave is also held.
- Submit, approve, pay, unpaid-run exports and cash handout recheck hard holds. Current paid advance IDs and totals must
  match the snapshot; a later payout requires HR recalculation. Payout and release use the same company/month lock.
- Unpaid snapshots calculated before these checks must return to HR and be recalculated. Already paid historical runs
  remain unchanged. Older unpaid periods outside the existing preparation window require a separately reviewed
  reconciliation path, rather than silently changing history or extending the window.
- The enforced 50% test is the existing employer-recovery cap, including utilities, one-off deductions, wage advances
  and scheme repayments. Whether statutory deductions and PCB belong in the legal cap remains unresolved. This repair
  does not certify legal compliance, modify ACT/CEO legal discretion, change statutory tables or enable live payroll.

## Roster engine sites (Part O, 13 Nov 2026)

When the main site's formula has `payMode` `roster_hybrid` (or `hourly`), the line is built by the roster engine
(`hybridPay`, see docs/GUARD_ROSTER_ENGINE.md): basic is guaranteed, unpaid days only for UPL, decided ABS and days not
employed at basic / the site's normal working days, overtime from verified minutes, and rest-day pay only for duties on
OFF dates of the published roster. Without the published roster the line is held. Every other site keeps the day-count
method above unchanged.

## An absence still waiting for the OD/OGM decision (Fauzan, 15 Nov 2026: "Only that guard's pay waits")

- An ABS day the OD/OGM has not decided (paid or unpaid) puts the line on `waiting`, not on `holds`. Preparing the
  month keeps that guard out of the run (`run.waiting`); the run is submitted, approved and paid for everyone else,
  and its totals, bank, e-wallet, SQL and statutory files leave the guard out.
- Once the OD/OGM decides, the company's preparer uses "Pay decided guards in a later run" on the month (allowed once
  the month itself is submitted). The later run (`<month id>-later-N`, `laterOf` = the month) holds only the decided
  guards, for the same period, and goes through the same submit, COO approval with a reason and Finance payment. A
  guard still undecided stays waiting; a draft later run is recalculated, never duplicated.
- A guard is paid in only one run of the month: a recalculated month leaves out anyone already in a later run, and a
  line still waiting can never be submitted, approved, paid or exported. Advances are checked against the run that
  pays the guard. The JA comparison and the RBA trace read the month and its later runs together.
- No new database module: later runs are ordinary rows of `prima.guard_pay_runs`.

## Hours paid must match hours recorded (B1b, Fauzan 11 Nov 2026)

"Salary and total working hours must match." Every guard pay line (calculation version 3) shows:

- **Hours recorded**: duty hours from locked attendance, counted inside the shift times (a clock-in or clock-out within
  10 minutes of the shift time counts as on time, rule G5), less the unpaid rest when the guard is relieved; plus paid
  leave and paid public holidays not worked, at the formula's normal hours a day. A late arrival or early leave the
  company excused (attendance follow-up "Excused", with its reason and proof) counts in full.
- **Hours paid**: normal, overtime, rest-day and public-holiday hours the line pays, plus the same leave and holiday hours.
  Roster engine sites (Part O) use the OM-verified duty minutes on both sides.

A line whose hours do not match is held: it cannot be saved, and the month cannot be submitted, approved, paid or
exported. A guard paid for more hours than attendance shows is refused, never paid silently. The fix is to correct the
attendance or leave record (with its own approval and reason), or for ACT to set a formula with the right shift
length, never to override the pay line. A formula with no shift length shows "hours not compared".

Older drafts (version 2) must be recalculated before they move on. Staff payroll is monthly and day-based (part months
by working days), and no staff member is paid by the hour in Prima today, so the check runs on guard pay only. The demo
data now gives 8-hour and office-hours sites their own test formulas (STD-8H, STD-9H-R1); a guard who works shifts of
different lengths in one month on one formula is held, as in real use.

## Add and Import (Fitri, 23 Nov 2026)

"In prima, for guard pay, add import button, from csv, excel, pdf and other and auto reads the columns and add into our
data for guard pay." Guard pay now has **Add** and **Import** at the top, shown only to the person the Company Manager
named to prepare a company's run (the board's own `prepares`); the server checks every call again.

- **What comes in** is only what the preparer could already key in on a draft line (`setGuardPayLine`): allowances and
  other one-off pay, deductions with their reason (uniform number for a 4th or later set), and the PCB from e-PCB.
  Every row goes through the same rules: at most 5 one-off items, no equipment, advance, loan, fine, deposit, fee or
  penalty taken, hours paid must match hours recorded, COO flags added.
- **Compared only, never written**: days worked, overtime hours, rest days, public holidays worked, advances, gross and
  net pay. A difference is shown with where to fix it (attendance or leave record, the holiday list, the Advances
  screen). Days and hours stay with locked attendance; advances and loans stay with their approved records.
- **Files**: Excel (.xlsx and the older .xls, read by `xls-read.ts` without a library), CSV, text/TSV, a Word table,
  a text PDF (the built-in table reader, then the PDF reader as a fallback), or rows pasted from Excel. Read on the
  device; the header row is found under any title block and the columns are matched in English or Malay
  (`GUARD_PAY_IMPORT_FIELDS` in `guard-pay-import.ts`); the person can change any match. Up to 2,000 rows a file.
- **Guards** are found by staff number, then IC (full numbers only for the HR database wall; otherwise the characters
  the person record shows), then name. A name given beside a number must be close to the name in Prima. A guard kept
  out of the run while an absence waits, an unknown or ambiguous guard, or the same guard twice is a problem row.
- **Check, then import** (`POST /guard-pay/:id/import`, `importGuardPayLines`): the check (`dryRun`) keeps nothing and
  shows each row's items, net pay before and after, problems and differences. The import needs a reason, saves all or
  none of the rows sent (rows with a problem can be left out first), writes one `guardpay.line` audit entry per line and
  one `guardpay.import` entry with the reason. Importing the same file again replaces its own items instead of adding
  them. Add (one guard) uses the same call with one row.
- No new database module: the lines are the existing `prima.guard_pay_runs` rows. The run stays a trial until the switch
  date.
