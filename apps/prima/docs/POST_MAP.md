# Post map: every post's own steps reach its Home and bell

Fauzan, 3 Dec 2026: "Make sure each post of staff, like fd or team leader or cos or anyone. Have all be fullly mapped
to supposedly."

Every post on the Staff posts screen (`packages/core/src/staff-posts.ts`, 52 posts) was checked against what it must
approve or act on. For each, the step must show on the person's Home (leaders, company office, site officers) or on
the bell (central and operations staff, whose own screen is their department board). Source only, no module. Checked
with synthetic data in `packages/core/test/post-work-home.test.ts`.

## Lines added in this round

| Post | Step that had no line | Line now |
| --- | --- | --- |
| FWM Manager, Deputy, Executive | Renewals on the ladder at FWM's stage; tasks the OM reported done | "Start N renewals on the ladder", "Check N tasks the OM reported done" |
| Operations Manager (OM) | FWM tasks to do with proof | "N FWM tasks for you to do with proof" |
| OM, Regional OM, Operations Director, OGM | Cases waiting at their own level of the ladder | "N cases at your level to act on" |
| Arms Control | Police help to assign and to record; arms requests to review | "Assign a helper ...", "Record how ... went", "Review N arms requests" |
| Legal | Arms requests at the legal check | "Legal check on N arms requests" |
| HR Director (CoS, DCoS), Finance | Pay changes and salary account changes to verify | "Verify N pay changes" |
| Director Office | New tender watcher finds, tender sites due, briefs not shared that close within 14 days | "N new guarding notices ...", "Check N tender sites ...", "Share the brief for ..." |
| PDPA officer | Breaches and data requests (Do today) reached only the PDPA screen | The PDPA Do today lines on the bell |
| Asset Director | Rent reminder letters, notices of demand and payment reversals | "Approve N rent letters ...", "Decide N payment reversals" |
| Finance (shared officers) | Inter-company recharge typed by hand | Record recharge on each share; the line drops once recorded |

Each line is in Malay too (`apps/web/src/i18n.ts`).

## Every post

| Post | Approves or acts on | Where it reaches them |
| --- | --- | --- |
| Chairman, Vice Chairman | Board consents; salary, promotion and allowance consent | They do not use Prima: HR, the CoS or the DCoS records the answer (HR monitor > Board answers to record) |
| CEO | Payments with the FD, vacancies, leaders' accounts, bulk loads, procurement with the COO | Executive home: Do today and Monitor |
| COO | Guard and officer pay, staff payroll after the CoS, office requests, IT and procurement buys, arms spending, hostel bills | Home and bell (COO work lines, recheck round 2); the OD or CEO when covering |
| Finance Director | Payments, daily cash pay, statutory and zakat, credit limits | Home and bell (Finance, Staff payroll, Shared officers) |
| Chief of Staff, Deputy CoS | Staff payroll, pay changes, office leave and requests, accounts and access | Home and bell; pay changes added |
| ACT Director | ACT findings and investigations | Home and bell (ACT, Audit, Speak up) |
| Sector head | Line manager of the company heads in the sector | Their company Home for every company in the sector |
| OGM, Operations Director | Escalated cases, site hours, Goodwill sales | Operations board and bell; cases at their level added |
| Regional OM | Case confirmation, leave | Operations board and bell; cases at their level added |
| OM | Guard leave, no-shows, client slips, FWM tasks | Operations board and bell; FWM tasks and cases added |
| Patrolling officer, site officer | Case verification, alerts, arms | Home and bell |
| Operations staff | Monitoring only | Bell (memos, toolbox) |
| IT Manager, IT Lead, IT Executive | IT work checks, jobs, purchases (raised by the IT Manager) | IT board and bell (IT job to check, IT job, sent back) |
| Account Manager (Deputy Finance Director) | Team leaders' work before the FD; companies the FD gives them | Line manager of the team leaders (Org chart), plus their own team's and the delegated companies' Finance lines |
| Finance team leader, deputy, data entry | Team checks, payments, SQL posting | Finance board and bell |
| Credit officer | Credit checks | Bell (PWVSB credit) |
| HR Administrator | HR filings, leavers, claims, OSH, guard papers | Bell |
| FWM staff, driver | Permits, renewals, tasks | FWM board and bell; ladder and task checks added |
| Inventory Manager, Procurement executive, Storekeeper | Purchases, store, suppliers, take-back sorting | Purchasing board and bell |
| ACT Manager, Auditor, Enforcement | Second check, audits, follow-ups | ACT board and bell |
| Arms Control | Armed jobs, police help, arms requests | Arms board and bell; police help and requests added |
| CMS | Alarms and dispatch | The CMS desk app |
| Transport | Vehicle requests, fuel | Fleet board and bell (Vehicle, Booking) |
| PDPA office | PDPA requests and breaches | PDPA board and bell; Do today added to the bell |
| Legal | Legal matters, holds, arms legal check | Bell; arms legal check added |
| Director Office | Tender briefs, watcher, reports, meetings | Director Office board and bell; tender lines added |
| Marketing Manager, Deputy, Executive | Tender desk (switched off since 1 Dec 2026) | Marketing board when the desk is on |
| Asset Director, Asset staff | Letters, reversals, BQs, awards | Asset board and bell; letters and reversals added |
| Company Manager, Admin executive, Branch Manager | Tenders, office requests, time slips, leave, slips, contracts | Company Home and bell |
