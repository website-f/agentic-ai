# Staff payroll, from the staff record to the payslip and KWSP, PERKESO and LHDN

Fitri, 1 Dec 2026: "The HR want to start to use this Prima app for the payroll already, so each user login have
directory on their HR related thing like they can see their payslips, clock in records, contributions and all of it.
[...] how to make it automate until it becomes their payslips? after they submit to SOCSO/EPF?"

This is the whole flow in plain words, for HR. Most of it was already in Prima (Staff payroll, Fauzan from 27 Oct
2026). What was added on 1 Dec 2026 ("My HR"): staff see their own payslips, contributions and clock-in records on
My details; a staff member gets a notice when their payslip is ready; HR records each submission to KWSP, PERKESO and
LHDN with the portal's reference, and staff see it.

This is for office staff. Guards and officers are paid from the JA Group app (and Prima's guard pay run trial,
`docs/GUARD_PAY_RUN.md`); their payslips stay on their Duty screen.

## What Prima never does

- Prima never pays anyone. Finance pays from the bank portal and records the bank's reference in Prima.
- Prima never submits to KWSP, PERKESO, LHDN, HRD Corp or a zakat body. It drafts the files; HR uploads them on each
  portal and records the portal's reference in Prima.
- Prima never decides the final PCB. Its PCB is an estimate until HR enters the figure from LHDN's e-PCB, and Finance
  confirms "PCB checked in e-PCB" before marking the month paid.

## Before the first real month (once)

Do these before the first month is prepared for real. Each one is something a payslip or a contribution file reads.

1. **Employer numbers.** Staff payroll, EPF and SOCSO tables, Employer numbers: the EPF employer number, PERKESO
   employer code, LHDN E number and HRD Corp number for every employer that pays staff. A file without them says
   "NOT RECORDED" in its header.
2. **Full IC and salary account, behind the HR wall.** Each staff member's full IC (or passport) number and full
   salary account are kept apart from the staff record and only HR (and Finance for the bank file) reads them. KWSP and
   PERKESO match contributions by IC; the bank needs the full account. The record itself shows them masked.
3. **Every staff record complete.** Birth date (EPF and SOCSO rates change with age), joining date (part-month pay),
   nationality (EIS is for Malaysians only; EPF rates differ), basic pay, fixed allowances, the EPF, SOCSO and income
   tax numbers. A line with something missing is flagged on the month.
4. **Statutory tables checked.** Staff payroll, EPF and SOCSO tables: load the published KWSP and PERKESO schedules
   and mark them checked. Until then the directors see "built-in copy, not checked" on every month.
5. **The HR Director's first-pay check.** A new hire's first pay, and every basic pay, allowance or salary account
   change, takes effect only when the Chief of Staff or Deputy (HR Director) verifies it (and Finance for an account).
6. **Each person's sign-in linked to their record.** The email on the staff record must be the email they sign in
   with (their Microsoft account in the office). That is how the sign-in finds the record, and so their payslips,
   contributions and clock-in records. A sign-in with no linked record sees "Your sign-in is not linked to a staff
   record yet. Ask HR to link it."
7. **Zakat (optional, each person's own choice).** Staff who want zakat deducted choose the body and percentage
   themselves (Staff payroll, My payslips, My zakat deduction; only the person can set it, so someone whose office
   access does not include Staff payroll asks for it to be added). It applies from the next month HR prepares.

## Every month

| # | Step | Who | Where in Prima | What happens |
| --- | --- | --- | --- | --- |
| 1 | Prepare the month | HR (or the owner as master administrator) | Staff payroll, Start a payroll month | Prima builds each line from the staff record: basic pay, fixed allowances, unpaid leave, approved claims, arrears, then EPF, SOCSO, LINDUNG 24 Jam, EIS, HRD, zakat and an estimated PCB. HR enters the PCB from e-PCB, one-off allowances and part-month pay, and fixes anything flagged. |
| 2 | Submit | HR | The month, Submit to the Chief of Staff | Refused while a line has no salary account it can be paid into, or anything under "Before this month can be submitted" is open (part-month pay, staff changes, open movements). |
| 3 | Approve | Chief of Staff (HR Director) | The month, Approve | A comment is needed. Nobody approves a month they prepared or submitted. Can return it to HR. |
| 4 | Approve | COO | The month, Approve as COO | A comment is needed; never the same person as step 3. Can return it to HR. |
| 5 | Take the files | HR and Finance | The month, Draft files for Finance | From COO approval: bank upload (Finance only), Hong Leong or Maybank payroll file, SQL Account journal, EPF list, KWSP i-Akaun file, SOCSO and EIS list, PERKESO ASSIST file, PCB list, zakat list by body. Each file taken is written to the audit log. |
| 6 | Pay | Finance | The month, Mark paid | Finance pays on the bank portal (control total and check code shown), then records the bank's reference and ticks "PCB checked against LHDN e-PCB". Wages are due by the pay day set by Finance (the 29th; Employment Act s.19). |
| 7 | Payslips released | Automatic | My details, Payslips | The moment the month is paid, every person on it sees their payslip on their own My details and gets a notice in the alert bell ("Your payslip for November 2026 is ready", for 7 days). They open it and download it. Nobody sends anything. |
| 8 | Submit to KWSP, PERKESO and LHDN | HR | Each portal (outside Prima) | HR uploads the EPF file on KWSP i-Akaun, the SOCSO and EIS file on PERKESO ASSIST, the PCB on LHDN e-PCB (and the zakat list to each body), and pays them (Finance) by the **15th of the next month**, the statutory due date for EPF, SOCSO, EIS and PCB. |
| 9 | Record the submission | HR (or Finance) | The month, Submitted to KWSP, PERKESO and LHDN, Record | For each body: the portal's reference and the date submitted (today or earlier), with a note if needed. A recorded one can be corrected with a reason; the earlier record is kept. Written to the audit log (`payroll.filed`). |
| 10 | Staff see "submitted" | Automatic | My details, Contributions | Each person sees, per month and year to date, their EPF, SOCSO and EIS (their share and the employer's), PCB and zakat, and for each month "EPF: submitted to KWSP on 12 Dec 2026, reference ..." or "not recorded yet (due by 15 Dec 2026)". |

The run screen shows a checklist once the month is paid: "Payslips released to N staff", then each body owed with
its due date, its recorded reference, or "Past the due date and not recorded yet" in red after the 15th.

After payday, money still owed is paid as arrears in next month's run (so EPF, SOCSO, EIS and PCB are worked out with
it), and a salary the bank did not pay is paid again once HR confirms the account (Staff payroll, the month, After
payday).

## What the staff member sees (My details)

- **Payslips**: every paid month from every group employer they were paid by (an earlier employment before a transfer
  included), newest first; open one, download it to keep or print as PDF.
- **Contributions**: per month and year to date: EPF (you and your employer), SOCSO (you and your employer), EIS (you
  and your employer), PCB, zakat; and whether HR recorded each submission, with the reference and date.
- **Clock-in records**: their own clock in and clock out for a chosen month, by day, with hours worked and anything
  flagged (did not sign out, outside the area...), downloadable as CSV.
- Unchanged: Papers, Training, Hours and pay (an estimate from clock-ins), Leave, SOCSO (accident claims), Warnings,
  Benefits.

Only their own records. The same rule as the rest of My details: the sign-in must be linked to the staff record
(person id) and the record must be in a company the sign-in belongs to.

## What stays manual, and why

- **Submitting and paying KWSP, PERKESO, LHDN and the zakat bodies.** The portals have no interface Prima may use,
  and a submission is a legal act of the employer; HR does it, Prima drafts the files and keeps the reference.
- **Paying salaries.** Finance releases the payment on the bank portal with its own approvals; Prima only checks the
  control total and keeps the reference.
- **The final PCB.** Only LHDN's e-PCB (or the employer's own calculation under the PCB rules) is authoritative;
  Prima's figure is an estimate until HR enters the e-PCB figure.
- **Recording the submission reference.** Prima cannot read the portals, so it only knows a month was submitted when
  HR records it. Until then staff see "not recorded yet", never "submitted".
- **Payslips from before Prima ran payroll** stay with HR; My details shows only months paid in Prima.
- **Transfers within the group**: payslips from the earlier employer show once the sign-in still reaches that
  company's records; otherwise HR gives them from the earlier employer's files.

## For developers

- Routes (own record only): `GET /api/me/payslips`, `GET /api/me/contributions?year=YYYY`,
  `GET /api/me/clock-records?month=YYYY-MM`. HR: `POST /api/staff-pay/:id/filed` with
  `{ body: 'epf' | 'socso' | 'eis' | 'pcb' | 'zakat', reference, date, note?, reason? }` (reason when correcting).
- Filings are stored on the run's own data (`StaffPayRun.filings`, jsonb in `prima.staff_pay_runs`): no database
  module. Pure helpers in `packages/core/src/my-hr.ts`; service methods `myPayslips`, `myContributions`,
  `myClockRecords`, `staffPayFiled`; the notice comes from `alertItems` (the alert bell, and the email/Teams digest).
- Screens: `apps/web/src/views/my-hr/` (My details tabs and the run's checklist). The office's screen catalogue
  (`apps/api/agentic/prima/modules.json`) gains `GET me/...` under My details and `POST staff-pay/:/filed` under Staff
  payroll when it is rebuilt.
