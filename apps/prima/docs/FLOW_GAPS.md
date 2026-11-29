# Flow gaps: the way back and the hand-offs

Fauzan, 28 November 2026: "Find all the gap in system wide app. What flow should have". The review (Claude Doc
"Prima flow gaps: what each job should have") found nine flows with no way back or no hand-off. On the decision card
the same day he chose **"All 9 gaps"**. They are built in three batches. This page says what each one does.

Source only. Nothing here is deployed or migrated, and no database module is needed for batch 1: every change is a new
field or a new status on records that already exist.

## Batch 1: the way back

### Gap 1. Cancel, withdraw or cut short leave

A leave request used to be only waiting, approved or rejected. Now:

| Action | When | Who |
|---|---|---|
| Withdraw | The request is still waiting | The person, or whoever may ask for their leave (staff: their line manager or HR; guards: the company office or a JV branch manager) |
| Cancel leave | Approved, and it has not started | The same people, or whoever decides that leave |
| Back early (cut short) | Approved, started, not yet over | The same people, or whoever decides that leave |

- A reason is always given. The days go back to the balance at once, because only approved days count.
- Cutting short keeps the first dates on the record (`changes`) and works out the days again (working days for office
  staff, calendar days for guards and for maternity, paternity and hospital leave).
- Days already taken are never given back: the new last day is yesterday at the earliest.
- A withdrawn request can no longer be decided. A withdrawn or cancelled medical certificate may be used again.
- Server: `changeLeave` (`POST /leave/:id/change`). Screens: the leave list and the person's leave tab.

### Gap 2. Fixing pay after payday

Staff payroll has one run per employer per month. On a month that is **paid**:

- **Arrears** (too little paid, or a joiner left out): HR records the person, the amount and why. The Chief of Staff or
  Deputy approves it with a comment, never the person who raised it and never on their own pay. The next month's run
  then pays it as its own line "Arrears for YYYY-MM", counted for EPF, SOCSO, EIS and PCB (HRD levy counts basic and
  fixed allowances only), flagged for the approvers with a reminder to check PCB in e-PCB as additional remuneration.
  The COO sees it in that run as usual. Each arrears is paid in one run only; a recalculation that drops it puts it
  back on the list, and paying that run marks the arrears paid.
- **Not paid by the bank** (rejected, closed account): Finance records the person, the amount (at most what was due)
  and the bank's reason. HR confirms the salary account on record is now right (Prima refuses an account that cannot
  be paid). Another Finance person, not the one who raised it, pays it again and records the bank reference and date.
- Money paid too much still goes on the overpayment list in Integrity checks (PR #183).
- A separate off-cycle run was not built on purpose: EPF, SOCSO and PCB are worked out once a month, so arrears go into
  the next run where the figures stay right.
- Server: `staffPayFixAct` (`POST /staff-pay/:id/after-pay/:action`). Screen: Staff payroll, "After payday" on a paid month.

### Gap 5. Send back, withdraw and cancel on everyday requests

| Request | New way back | Who |
|---|---|---|
| Staff claims | **Send back to fix** with what to fix | Whoever decides it at its current step (Chief of Staff, HR, company head or COO) |
| Staff claims | **Withdraw** before it is approved | The staff member, or HR who entered it for them |
| Purchases | **Cancel** before the goods arrive (quoting, waiting, approved, ordered), not once paid online | The person who asked, Procurement, the company manager, the COO or the CEO; after an order, the reason says the supplier was told |
| IT access requests | **Withdraw** before the CEO decides | The person who asked, or the IT Manager |
| Flexible hours or days | **Withdraw** before HR answers | The staff member |

- A claim sent back or withdrawn puts its receipts back in the staff member's wallet and frees the trip, so they claim
  again with the same receipts. It no longer counts as "already claimed" or against the yearly limits.
- Every change needs a reason and is in the audit log.

## Batch 2: the hand-offs

No database module: new fields on contracts, cases, insurance claims and purchases. Rule FLOW-HANDOFFS (Policy,
decision card 28 Nov 2026) holds the numbers.

### Gap 3. Won tender or accepted quotation becomes the contract

- New contract has **Started from**: a won tender or an accepted quotation of the company. The approved monthly price is
  carried over (the accepted quotation; for a tender, its accepted quotation or else its estimated monthly value).
- A contract that bills more than 1% below the approved price needs the company manager's reason, and the **COO
  confirms** it with a comment before the contract can go live.
- One contract per win. Contracts lists **wins with no contract after 14 days** for the company manager and the COO.
- Server: `addContract` (`from`, `belowReason`), `confirmContractPrice` (`POST /contracts/:id/confirm-price`).

### Gap 4. Incident to insurance to recovery

- Insurance, Claims: **serious cases to check** (P1 or P2 incidents and complaints, last 30 days, no decision yet), with
  the days left to tell the insurer (INS-CLAIM-NOTICE, 30 days). The desk either **opens the claim from the case** (the
  case report and photos are its first document, the claim is linked to the case) or records **no claim** with a reason.
- **Client loss claim** on a case: the desk records it with the client's letter; the company manager agrees (up to the
  amount claimed) or disputes it, never the person who recorded it; Finance records the payment or credit note; the
  company manager records the recovery from the insurer (the case's claim), from the guard **only with the guard's
  signed consent** (Employment Act 1955 s.24; Prima never changes pay itself), or none with the reason.
- Server: `caseInsurance` (`POST /cases/:id/insurance`), `caseClientClaim` (`POST /cases/:id/client-claim/:action`).

### Gap 6. Return goods to a supplier

- After receiving, the store or Procurement sends back damaged or wrong pieces (never more than were noted at
  receiving) with the supplier's return reference.
- While a return is open the purchase **cannot be posted for payment**. It closes when the store receives the
  replacement (it goes into stock) or Finance records the supplier's credit note; Finance then matches the invoice
  again, against the order less any credit.
- Server: `purStep` actions `return_open`, `return_replaced`, `return_credited`.

## Batch 3: the yearly round and the end of things

### Gap 7. The yearly pay review

One review per employer per year (Staff payroll, tab "Yearly pay review"):

1. HR opens it with the month the increments start and the budgets (increments a month, bonus). Every office staff
   member is listed with their basic pay and their closed appraisal rating for the year.
2. HR sets each person's increment and bonus. An increment above the current basic pay is a promotion, not a yearly
   increment. Nobody sets their own line.
3. HR sends it to the HR Director; over either budget, HR says why.
4. The Chief of Staff or the Deputy approves or sends it back, always with a comment. Never the person who prepared or
   sent it, and never anyone whose pay it changes.
5. The Vice Chairman's consent is recorded (how, the day, what was said) by the Chief of Staff, the Deputy or the HR
   Administrator, not by the person who approved.
6. From the start month, HR applies it: each increment becomes a verified pay change and the new basic pay. It is refused
   while that month's payroll is already submitted. The bonus is paid in that month's staff payroll as its own line
   "Bonus YYYY", counted for EPF and PCB (additional remuneration) but not SOCSO, EIS or HRD levy, and flagged for the
   approvers.

- Server: `payReview` (`GET /pay-review/:companyId/:year`), `payReviewAct` (`POST /pay-review/:companyId/:year/:action`).
- **Needs module `db/modules/pay-review-v1.sql`** (not on the release list). Until it runs, the tab says it is not
  installed and nothing can be opened.

### Gap 8. Company status

- Group screen, panel "Company status" (group leaders). The CEO sets **Live**, **Not yet live**, **Paused** or
  **Closing**, always with a reason, and each change is kept on the company's log.
- A paused, closing or closed company takes no new tender entry, quotation, proposal or contract. Work already running
  carries on.
- A closing company has a checklist. Prima checks three steps from its own records: contracts ended, staff left and
  firearms off its register. The CEO or the Chief of Staff confirms the other three with a reference: KDN licence
  surrendered, bank accounts closed, SSM strike-off or winding-up lodged. The CEO closes the company only when all six
  are done. A closed company cannot be reopened in Prima.
- Server: `companyStatuses` (`GET /company-status`), `companyStatusAct` (`POST /company-status/:id/:action`). New fields
  on the company record; no module.

### Gap 9. Cancel an armed job

- On the company's Arms screen, whoever plans armed jobs can **Cancel job** while it is booked or delayed and has not
  started, with the reason (for example, the client called it off).
- A job whose firearm is out of the vault is not cancelled: the firearm is returned first.
- The crew and firearms are free again, and the job leaves the legal flags. A cancelled job cannot be updated again.
- Server: `cancelArmedJob` (`POST /arms/jobs/:id/cancel`). New status on the job; no module.

## Batch 4: more ways back and hand-offs

Fauzan, 29 Nov 2026: "Then find any more gap then proceed then merge". A second sweep of main found six more flows
without a way back or a hand-off. None needs a database module.

| Gap | What is new | Who | Server |
|---|---|---|---|
| Trips | **Withdraw** a trip still waiting, or **cancel** an approved one that will not be made, with the reason. A claimed trip is not cancelled (withdraw the claim first). | The staff member, or HR who entered it | `callOffTrip` (`POST /claims/trips/:id/call-off`) |
| Office requests and operation claims | **Withdraw** before the final approval, with the reason | The person who prepared it | `withdrawExpense` (`POST /requests/:id/withdraw`) |
| Arms requests | **Withdraw** before the company authorises it (draft, with Arms Control, or at the company's authorisation); the request closes and nothing on the register moves | The requester or the company manager | `armsRequestStep` action `withdraw` |
| Client complaints | **Open again** when the client says it is not fixed, with how they said it and what is still wrong. The earlier answer is kept; it is closed again with what was done. | Whoever records client matters for that client | `reopenClientComplaint` (`POST /clients/:id/complaints/:cid/reopen`) |
| Contract ends | Ending a contract takes the **published shifts after its last day off the roster** (back to draft, guard still named, so Operations moves them). A shift stays only when another contract covers **that shift's date** at that site (see the review fixes below). The contract shows how many came off and the dates. | Happens in the terminate step | `contractStep` `terminate` |
| Hired applicant | HR **links the staff record** it added (by staff number) and the start day. The vacancy shows "hired, not yet on the staff records" until then; a staff record is linked to one applicant only. | HR | `linkHiredApplicant` (`POST /applicants/:id/link`) |

Every change needs a reason or a reference and is in the audit log.

## Review fixes (Fauzan, 29 Nov 2026)

Fauzan's code review of #191, #192 and #194 found three gaps. They are code findings, not live incidents. No database
module.

- **Contract end and the roster (#194).** Coverage is now checked for each shift date, not per site. A published shift
  after the last day stays only when another contract at that site covers that date: not terminated, started on or
  before the date, not ended before it, and not unconfirmed (a price below the approved quote still waiting for the
  COO cannot go live, so it covers nothing). A contract ending 30 Nov with its replacement starting 15 Dec takes the
  1-14 Dec shifts off and keeps 15 Dec onwards. The contract shows the first and last date taken off and how many
  shifts were kept. Prima has no draft contract state (a contract always starts from signed paper), so the
  unconfirmed below-quote contract is the "draft" case.
- **Serious incidents and Insurance (#192).** A P1 or P2 case that is still unresolved stays on Insurance's "serious
  cases to check" after day 30, with the notice shown as late, until the desk opens a claim or records why there is
  none. Only a resolved or closed case drops off after the 30 days. Rule FLOW-HANDOFFS text updated.
- **A former employee's wage correction (#191).** Approved arrears for someone no payroll month will pay any more (they
  left, or moved to another employer) no longer wait forever. Finance pays them on their own with the bank reference,
  never the person who raised or approved them and never on their own pay; the salary account on the staff record must
  be usable. HR declares EPF, SOCSO, EIS and PCB on that payment by hand (the screen and the audit say so). Arrears for
  someone still on staff are paid only in the next month's run, as before.
- **Tests.** An underpayment (arrears into next month) and a bank-rejected salary (paid again) are tested as separate
  cases, and together on one person: `packages/core/test/review-fixes-2026-11-29.test.ts` and
  `packages/core/test/contract-end-roster-coverage.test.ts`.

Who submits HQ payments (Fauzan, 29 Nov 2026: "Company leader or the person needed"): the company head, or a person the company head names on Payment requests (see `docs/HR_APPROVAL_TEMPLATES.md`).

### Staging checks for these flows

Run on staging with synthetic records after the single staging pass:

1. End a contract on 30 Nov with a replacement starting 15 Dec at the same site: 1-14 Dec shifts go back to draft,
   15 Dec onwards stay published. Repeat with the replacement waiting for the COO's below-quote confirmation: every
   later shift comes off.
2. Leave a P1 incident open past day 30: it is still on Insurance's list, notice shown as late.
3. Approve arrears for someone whose last day has passed: Finance can pay it on its own with a bank reference.
4. Underpayment: arrears approved on a paid month appear once in the next month's run as "Arrears for YYYY-MM".
5. Bank rejection: a salary recorded as not paid, account confirmed by HR, paid again by another Finance person; the
   next month's run has no extra line for it.

## Batch 5: the last five gaps

Fauzan, 29 Nov 2026, on the five gaps left: "1. Yes do that head can delegate his acting. 2. All purchases need
approval. Then we set limit along the way. 3. Let cos set it. 4. Yes. 5. Yes". Rule **FIVE-GAPS** (Policy). Needs module
`db/modules/five-gaps-v1.sql` (not on the release list); before it runs, each screen part stays hidden and saving is
refused. The split purchase check needs no module.

| Gap | What is new | Who | Server |
|---|---|---|---|
| Acting head | A company head or a central department head names who acts for them, for up to 30 days, starting within 60 days, with the reason. For those dates the acting person holds the head's job: the Company Manager role for that company (an admin executive of the same company, not a branch manager), or the department manager's role and named head units (someone in the same department). They never approve their own work, since every check still uses their own sign-in, and every step names them. One line at a time per head; the head, the CEO, the CoS or the DCoS ends it early with a reason. Group leaders and the operations ladder keep the delegation register, which needs a leader's approval. | The head | `nameActing`, `endActing`, `actingBoard` (`/acting`); the API reads the line before the database walls, so the walls follow the acting job |
| Purchases | Every purchase keeps its approvers. Within the CEO's purchase limit the COO approves alone, but if other purchases of the same company from the same supplier or for the same item in the last 14 days take the total over the limit, it goes to the full chain (CEO too) and the approvers see the other requests ("Possible split"). Limits are set by the CEO along the way, as before. | Procurement sends; the approvers decide | `purStep` `submit` (`splitWith` on the request) |
| Mandatory leave | The Chief of Staff lists the staff in money posts for the year and the days in a row of annual leave each must take (3 to 15), with a reason. The list shows each person as taken, booked or not yet, from approved annual leave (leave next to leave, or over a weekend, counts as one block). HR, the CEO and the DCoS see the list; each listed person sees their own line. Prima never books the leave. | The Chief of Staff | `setMandatoryLeave`, `mandatoryLeaveBoard` (`/mandatory-leave`) |
| Keys register | Each site or office key with its copies: handed over (to whom), returned, reported lost (with what was done, such as the padlock changed), found, or taken off the register. Keys out over 30 days are marked. | The company office and its operations line; group leaders see it | `addKey`, `keyStep`, `keysBoard` (`/keys`) |
| Lost and found | A found item is logged with a photo (what, where, when, who found it, where it is kept). It is handed back only with how the owner proved it is theirs and a photo of the slip they signed, or handed to the police with the receipt. The company head may dispose of it after 90 days, with how. | The company office and its operations line | `logLostItem`, `closeLostItem`, `lostBoard` (`/lost-found`) |

Screens: Acting head and Mandatory leave show on Home only for the people they concern; the keys register and lost and
found sit in the Company office; a possible split shows on the purchase in Purchasing.

## Leave when a company has no manager (Fauzan, 29 Nov 2026)

"If no manager. It escalate directly to hr." Office staff leave in a licensed company first waits for the Company
Manager to authorise it. When the company has no open Company Manager account (none entered yet, or the only one has
left or had access closed), the request now skips that step and goes straight to HR, then the Vice Chairman's consent
as usual. The leave list says "This company has no Company Manager, so the request went straight to HR." If a Company
Manager is added later, requests still waiting go back to that step. An acting Company Manager (batch 5) counts as the
manager for the acting dates. No database module. Test: `packages/core/test/leave-no-manager.test.ts`.

## PERKESO vacancy notice and LINDUNG 24 Jam choice (Fauzan, 29 Nov 2026)

Gap review round 2, "Yes do" and "Yes put". Source only, no database module.

- **PERKESO vacancy notice (rule HR-PERKESO-VACANCY, Law).** EIS Act s.45F (Act A1796, P.U.(B) 391/2026) from
  2 January 2027: tell PERKESO of every vacancy before it is filled, and again within 7 days after it is filled. On
  Vacancies, HR or the employer's company manager (the CEO for a central post) records each notice with the reference
  PERKESO gave (MYFutureJobs). From 2 January 2027 an offer, a hire or "Mark filled" waits until the first notice is
  recorded; the second shows as due 7 days after the post is filled (closed as filled, or the last place hired) and
  turns red when late. Prima never files with PERKESO.
- **LINDUNG 24 Jam choice (rule PAY-LINDUNG).** On a Malaysian's SOCSO tab, HR (the people with the HR pay grant)
  records that the worker opted out, with the signed TIDAK MENYERTAI form attached, or that the worker joins or rejoins
  (no form needed). This sets the person's LINDUNG flag that payroll already reads: LINDUNG is deducted unless an
  opt-out form is on file. Foreign workers cannot opt out. Each change is audited.
- **Minimum wage RM2,000 from June 2027.** Not built (Fauzan: companies under RM50M sales are exempt; "no need now").
- **PERKESO ASSIST file.** Staff payroll has a new file, "PERKESO ASSIST file (HR)" (Fauzan, 29 Nov 2026: "Yes make
  that also"). It follows PERKESO's "Combine SOCSO + EIS Contribution Text File Format" Versi 2.0 (13 February 2026),
  compulsory from 1 October 2026: one 278-character line per worker, no header, amounts in sen, with the LINDUNG 24 Jam
  (SKBBK) employee share in its own field. It needs the full IC (the SOCSO foreign worker number for a foreign worker),
  so only HR takes it; any missing number or employer code is listed instead of a file. PERKESO does not say how to
  pad numbers or end lines, so Prima uses zeros and CRLF: check the first upload in ASSIST. The CSV list stays for
  checking. Guard pay stays in the JA Group app and has no ASSIST file.
- **KWSP i-Akaun file.** Staff payroll has a new file, "KWSP i-Akaun file (HR)", following KWSP's "i-Akaun
  (Employer) Easy Guide: Preparing CSV File for e-Caruman" (June 2020): a heading row, then Member No, IC No
  (######-##-####), Name, Wages (2 decimal places), EM Share and EMP Share (whole ringgit). Full IC, so HR only; a
  missing member number or IC, or a share that is not whole ringgit, is listed instead of a file. The contribution
  month is chosen in i-Akaun (the month after the wage month). The EPF CSV list stays for checking.
- **Hong Leong payroll sheet.** Staff payroll has "Hong Leong payroll sheet" for Finance (Fauzan, 29 Nov 2026, from
  the bank's "FF01 Bulk Payment or Payroll" template): an .xlsx with the template's Data sheet columns in order. FT for
  a Hong Leong account (11 digits), IBG for other banks with the bank's IBG code (5 to 17 digits, name cut to 20
  characters), MYR, net pay, reference "SALARY <month>", the staff number as other details, ID validation N. Account
  numbers stay text. Any missing full account, unknown bank or wrong account length is listed instead of a file.
  Finance checks the total in ConnectPro; if ConnectPro takes only .xls, open it and save as .xls (or paste into FF01).
- **Maybank M2U Biz file.** Staff payroll has "Maybank M2U Biz file" for Finance (Fauzan, 29 Nov 2026, from the
  bank's "Bulk Payment – Maker & Checker" guide, 01 Sep 2021, "Yes proceed"): a CSV in the guide's File Upload
  layout, with the employer block (Employer Info, Crediting Date dd/MM/yyyy, Payment Reference, Payment Description,
  Bulk Payment Type) and then Beneficiary Name, Beneficiary Bank (full bank name), Account No, ID Type, ID Number,
  Payment Amount, Payment Reference and Payment Description. Letters, digits and spaces only. M2U Biz needs the
  payee's IC or passport for a Maybank account, so this file alone reads the full ID from behind the HR wall for the
  Finance member who takes it (never on screen, audited). A payroll over RM250,000 comes as a zip of parts, each under
  the limit and uploaded as its own submission. The crediting date is today (at most 30 days ahead). Not yet checked
  against the template downloaded from M2U Biz: the Bulk Payment Type word ("Payroll"), the ID Type words ("NRIC",
  "Passport") and the bank names; Finance confirms them before the first upload. A second person approves in M2U Biz.
  The Public Bank file waits for the bank's own specification.
