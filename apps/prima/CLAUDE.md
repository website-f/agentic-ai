> Current checkpoint (15 November 2026): main is 5b7804e (PR #141, Fitri's package Parts A-Z with review and audit fixes) plus the patches Fauzan has accepted. Fauzan, 15 Nov 2026: Fitri runs the database modules (release list, then the 24 off-list modules) with `infra/run-db-migration.sh`, staging first; deployment and switch-ons stay with the CEO. Source in the repository is not deployment, migration or operational acceptance. All departments begin the learning programme on 18 November 2026; the two months to about 18 January 2027 are for data collection and training (November and December staff salaries are paid the old way while Prima runs side by side). Guard payroll stays trial-only; providers, grants, new database modules and real-data activation remain separately gated. Staff/device UAT is deferred, not waived.

# Prima Secure — implementation and review guidance

## Current work

Fitri builds from the instruction files in `/mnt/project-files/fitri-instructions/` (start with `2026-11-11_FITRI_START_HERE_how-to-with-claude-code.txt` and the master list `2026-11-11_all-pending-changes.txt`), one item at a time. Repository code and tests do not establish deployment, database migration, tenant permissions, runtime health, security certification or completed staff UAT. Check the current branch and exact candidate evidence before making claims.

Handover rule (Fauzan, 11 Nov 2026): no new branches and no pull requests for Fitri's work. Work on main on your own computer, commit, and hand each item back as a patch file (`git format-patch -1 HEAD`) with a short note (item, what changed, check results). Nothing is merged, deployed or migrated until Fauzan says so. When an item is accepted, record it in the RESULTS LOG of the master list. A new table goes in `db/modules/`; migrations run only with `infra/run-db-migration.sh` (Fauzan, 15 Nov 2026: Fitri runs them, staging first; before that the CEO ran every migration). Modules not yet in `db/release-manifest.json` are listed in the item's ledger entry and installed only with Fauzan's go-ahead.

Rule values: change `packages/core/src/rules.ts`, write the source as the owner decision with its date, and change the label from Unverified to Policy. Lists that change each year (guard courses, claim clauses, discipline steps) are HR settings in the app, not rule values. A dated document's scope statement must be reconciled with the newest owner decision; do not infer live configuration from an old document. Actual staff and organizational data are entered by authorized staff through the application, not embedded in this guide.

## Workflow boundaries

- Staff workflow guidance is a deterministic, read-only in-app guide, not a new staff LLM permission or workflow executor. It shows scoped next steps and marks unavailable integrations honestly.
- Owner exception (Fauzan, 2 Nov 2026: "Use ai when needed. We use it in case basis"; he approved changing this rule): a manager may ask Arisha AI about one work-rebalancing case at a time. It is off unless `WORK_REBALANCE_AI_ENABLED=true` and Arisha AI is on, capped per manager per day (rule WORK-REBALANCE-AI), sends a pseudonymised minimal brief (Person A/B, no names, titles, task titles or leave details), offers the model no tools, and only advises: the manager decides and acts with a reason. Any other new staff AI use still needs his explicit approval.
- Owner approval (Fauzan, 23 Nov 2026, study doc "Where AI agents can help across Prima" and Part AG of the Fitri instruction files): helpers that read papers, draft words and check records, system first and AI last ("Use system more than ai"; "ai must also be there to help key in more needed. Staff do minimal work"). Rules, templates and free reading on the phone come first; the online reader fills only what they could not, never decides, and saves nothing. Each helper kind is off until listed in `AI_AGENT_KINDS`, is capped at USD 25 per agent a month (rule AI-AGENT-BUDGET) and is switched on separately with his go. Built so far: the key-in helper (`docs/KEY_IN_HELPER.md`), the data clean-up checker (`docs/DATA_CLEANUP.md`) and the Prima helper (`docs/PRIMA_HELPER.md`), source only. The Prima helper (Fauzan, 23 Nov 2026: "What prima app give permission for the person or department can do, agent can help it do") fills a job's form from the person's words with fixed rules and sends only when the person presses Send, through that job's own server action as the person; it never approves, signs, pays or disciplines. Its skill library and each person's style need module assistant-v1 (off the release list).
- Four leadership roles have bounded Arisha capabilities. Analysis and draft preparation do not grant operational write or final-approval authority. Enforce exact server identity, role and company grants; never substitute client claims.
- Human review of a draft is separate from IT work checking. Preserve existing explicit review semantics, no-self-check restrictions, technical checking, Manager acceptance/return and reasoned authorized oversight with notices.
- IT resolves a request; the requester confirms it. Keep open/history visibility and refuse premature, unrelated or duplicate confirmations. Do not replace requester confirmation with Manager/Lead status alone.
- Manual administrative intake covers joining/leaving, systems, existing devices and SharePoint guidance. Recording a checklist or access decision does not provision or revoke a provider account. Manual guidance is not a compliance certificate.
- Staff Send/reply stays in Outlook. Selected-message copying to a job is separate and requires explicit selection, current audience authorization and durable retry handling. Do not register autonomous reply or legacy Send routes implicitly.
- External connections stay unconfigured until separately verified. Never turn an entered URL, saved setup request or successful application login into a provider Connected claim.
- Offline work is deferred until after the online pilot. Do not interpret disconnected administrative records as offline synchronization.
- Rental rates and recurring asset inspections follow the latest reviewed owner-approved implementation. Never invent rates, purchase evidence, ownership, payments or inspection dates. Billing records do not establish payment.

## Monthly reports made by Prima (Fauzan, 23 Nov 2026)

Prima makes every monthly report on the 1st from its own records (company reports to the Director Office, each department's ACT-form report, each client's service report, the group report for the CEO); the owner keys in, uploads, downloads and sends; on the due day Prima sends unsent internal reports itself, marked Not checked; client reports always wait for a person (decision card, 23 Nov 2026). Dates confirmed 23 Nov ("Yes proceed"). The Director Office sets per report which parts must be there, which are left out and which are added; owners leave out optional parts and add their own, carried to next month ("Let they customize follow thier preference"). See `docs/AUTO_MONTHLY_REPORTS.md`. Needs module `db/modules/auto-reports-v1.sql` (not on the release list).

## Marketing tender desk (Fauzan, 22-23 Nov 2026)

One central Marketing department (Manager, Deputy, Tender Executives, under the COO) prepares and lodges every tender in each company's name; the company manager approves once; quotations stay with the company. Part 1 is in code and described in `docs/MARKETING_TENDER_DESK.md`. It is off until the CEO or the COO starts the desk in the app, and Marketing accounts need the add-on module `db/modules/marketing-accounts-v1.sql` (not on the release list). The company paper library (AH7) needs `db/modules/company-papers-v1.sql` (not on the release list). An executive's companies are their company access lines; do not add a second assignment list. The tender watcher (AH11) reads only public pages of sites a Marketing lead allowed, follows the robots file, never logs in, and is off until `TENDER_WATCHER_ENABLED=true`. Marketing gets `tender.work` only, never `commercial.prepare` or `commercial.approve`.

## Staff posts (Fauzan, 28 Nov 2026)

Screen Staff posts: one table of every post (jawatan) in hierarchy order, who fills it, who it reports to, who is under each holder, and what it must do and approve (`docs/STAFF_POSTS.md`). A post is the account's job fields; the settable posts are the Accounts and Access kinds, so there is one role model. The Chief of Staff, the Deputy or the CEO sets a post directly with a reason (decision card, 28 Nov 2026: "HR Director or CEO sets directly"); never their own, a leader's or the CEO's. Needs module `db/modules/staff-posts-v1.sql` after accounts-access-v1 (not on the release list). Structure answers (Fauzan, 28 Nov 2026): sector heads (a Company Manager leading up to 5 companies' heads, reporting to the CEO; rule ORG-SECTOR), ACT reports to the Chairman and the CEO, dotted lines per post, a Deputy FD who also leads a Finance team (named deputy of Finance in the Org chart), at most 7 manager layers and a site officer over 30 guards (rule ORG-LAYERS, checks only), planned numbers set in the app, PDPA under the Operations Director, and an automatic RACI table (`packages/core/src/raci.ts`). No legal chart ("No need").

## Train my team (Fauzan, 28 Nov 2026)

"The biggest problem now is staff that climb the ladder. Dont know how to train staff under him to do the things needed." Screen Train my team (`docs/TEAM_TRAINING.md`), source only: each person's skill list is their post's lines from Staff posts; the line manager (or that manager's manager) coaches each line in three signed steps (shown how, did it with the manager, does it alone with proof), never their own; the person leaving a post writes a handover the new holder confirms; a 90-day new manager track is started and signed by the person's own manager, the HR Director or the CEO; progress shows to the coach, their manager and the HR Director, central HR and leaders. Rule TEAM-TRAINING is Policy (decision card 28 Nov 2026: "Build all five parts"). Needs module `db/modules/team-training-v1.sql` (not on the release list).

## The guide knows the whole system (Fauzan, 28 Nov 2026)

"Make sure the ai guide also knows about all of this. And all of the system." Every department's guide cards are registered in `packages/core/src/guide-registry.ts`, and every menu screen has a screen card (`packages/core/src/screen-guide.ts`, kept in step with `apps/web/src/App.tsx` by a test). Arisha reads a short index first, then one card. Register any new card set there (`docs/GUIDE_FOR_THE_WHOLE_SYSTEM.md`). No new permission and no module.

## Integrity checks (Fauzan, 28 Nov 2026)

The recheck "ways to fool Prima" (decision card "All three batches") is in code, source only (`docs/INTEGRITY_CHECKS.md`). It covers:
- the bank result file matched against the approved pay;
- no two people on one salary account;
- the HR Director's real-person check before a first salary;
- the client slip callbacks by the company manager (the COO when the manager uploaded the slip);
- money posts that wait for a second of the CoS, DCoS or CEO;
- the weekly "done as the CEO" list;
- the proof-of-life sample, clock photo spot checks and the office code for the day;
- exit clearance before final pay;
- overpayment recovery, client price revisions and the 90-day access review;
- discounts over 10% entered only by the Asset Director;
- signed supplier COI/ABC forms;
- flag-only ACT lists.

Extra site hours stay with the OD or OGM on their own lines, with no second approval; ACT gets a flag list only. Numbers are in rule INTEGRITY-CHECKS (Policy, confirmed by Fauzan 28 Nov 2026). Every hook is skipped until module `db/modules/integrity-v1.sql` runs (not on the release list). T16, W7, W8 and W9 were built later (flow gaps batch 5).

## Flow gaps: the way back and the hand-offs (Fauzan, 28 Nov 2026)

"Find all the gap in system wide app. What flow should have"; decision card "All 9 gaps". Source only, described in
`docs/FLOW_GAPS.md`: withdraw, cancel or cut short leave; arrears and bank-rejected pay after payday (paid in the next
run, not an off-cycle run); send back, withdraw and cancel on claims, purchases, IT access and flexible hours; won tender
or accepted quotation becomes the contract (COO confirms a price more than 1% below; rule FLOW-HANDOFFS); serious cases
to insurance and client loss claims (guard recovery only with signed consent, Prima never changes pay); supplier returns
(no payment while a return is open); the yearly pay review (HR, HR Director, Vice Chairman consent, increments to basic
pay, bonus in the month's payroll; module `db/modules/pay-review-v1.sql`, not on the release list); company status set
by the CEO (paused, closing or closed takes no new work; closing checklist); cancelling an armed job before it starts.
Batch 4 (29 Nov 2026, no module): withdraw or cancel a trip, withdraw an office request or an arms request before
approval, reopen a client complaint the client says is not fixed, shifts after a contract's last day come off the roster
when it ends, and a hired applicant is linked to the staff record HR added.
Batch 5 (29 Nov 2026, module `db/modules/five-gaps-v1.sql`, not on the release list; rule FIVE-GAPS): a company or
department head names who acts for them for up to 30 days (the acting person holds the head's job for those dates,
never their own work); purchases split to stay under the CEO's limit go to the full chain; the CoS sets mandatory leave
for money posts; a keys register; lost and found with a photo and the owner's signed slip.

## Signed-in computers and Microsoft Intune (Fauzan, 29 Nov 2026)

Gap review round 3 item 3 "Yes"; decision card "Remote sign-out and lock"; "Yes intune"; "To laptop". A Prima tab left
alone locks (rule WEB-IDLE-LOCK: 15 minutes for money and HR jobs, 60 for others) and needs a new Microsoft sign-in with
the password. IT > Signed-in computers lists each person's tabs; anyone signs out their own from another device, the CEO
or the IT Manager signs out anyone's with a reason (only the CEO a group leader's). Only the browser label and times are
kept. Needs module `db/modules/web-sessions-v1.sql` (not on the release list); `WEB_SESSION_REQUIRED=true` once every
browser runs the current Prima. Remote control of company PCs and laptops is Microsoft Intune and Remote Help, set up by
IT, not Prima: `docs/IT_MICROSOFT_AND_PRIMA.md` and the IT guide cards in `packages/core/src/it-microsoft-guide.ts`.
Fauzan, 29 Nov 2026: unused annual leave still lapses on 31 December; daily cash workers' statutory cover "no need for now".

## Known gaps built (Fauzan, 29 Nov 2026)

"Can we build known gap"; "Proceed. Automate this"; "Can we tunnel to on premise server that host the sql?"; "Ok".
Source only:
- Weekly reports made by Prima (rule RPT-AUTO-WEEKLY, Unverified proposals): every weekly report on the Director
  Office's list plus a weekly group report for the CEO, covering the 7 days before the due day, under the ISO week the
  report list counts; Prima sends unsent company and department ones the day after the due day. `docs/AUTO_MONTHLY_REPORTS.md`.
- SQL Account office connector (`apps/sql-connector`, `docs/SQL_ACCOUNT_CONNECTOR.md`): runs on the office PC, calls
  Prima outbound only (no port forwarding), posts through SQL's API Service; an unanswered job is looked up, never
  posted twice. SQL field names and paths are TO CHECK against a SQL sandbox. Off unless `SQL_POSTING_ENABLED=true`.
- CMS ONVIF camera alarms and access-control door alarms (`apps/cms/src/adaptors/onvif.ts`, `doors.ts`).

## Staff ease recheck (Fauzan, 29 Nov 2026)

"Check also ui/ux of the system. Make my staff life easier. Let system do more work." Batches 1 and 2 are built, source only, no
module: `docs/STAFF_EASE.md`.
- Home to-do lines of one kind fold into one line with a count, and every line can be reached.
- The Company Manager gets a guard clock alert by name only after 30 minutes with no action (rule ATT-ESCALATE-CM,
  Policy).
- Menu screens with nothing for the person are hidden (`apps/web/src/quiet-screens.ts`).
- Home and alert lines are in Malay.
- Batch 2 is built too (decision card "Build both batches"; numbers confirmed 29 Nov 2026, "Proceed comfirm"): Prima picks a replacement for a guard who cannot work and the
  roster editor confirms; mileage rates carry forward (rule CLAIM-RATE-CARRY, Policy); guard paper lines for the
  officer at 60/30/14 days and a Monday 14-day renewal list (rule PAPER-REMIND, Policy); FWM Acknowledge all and
  the JA date suggestion; tables over 25 rows open with 20 and wide tables are cards on a phone
  (`apps/web/src/long-tables.ts`).

## Minimal menu (Fauzan, 29 Nov 2026)

"The interface need grouping. To minimize as minimalist as possible." The menu (`apps/web/src/NavMenu.tsx`) shows the
person's main screens, then six closed sections with a count (My work, Operations, People and HR, Money and buying,
Company and governance, IT and tools); one opens at a time, the section of the open screen opens by itself, and search
finds any screen. Browser checks open a closed section (`[data-nav-section]`) when a screen is not showing.

## Remove and How to use on every screen (Fauzan, 29 Nov 2026)

"Make sure staff can understand and use the system. Must be a way to key in or delete upload or download." The screen
toolbar is ? How to use, Upload, Key in, Remove, Download (`docs/SCREEN_TOOLS.md`). Remove takes out a plain record keyed
in by mistake (decision card "Take out of lists, keep on record"): its keepers only, with a reason, kept on record
(`entryRemoved`, audit `record.removed`), left out of lists by both stores, can be put back; refused while another table
points to it; never companies, office staff or tenancies. Only fresh mistakes (Fauzan, 29 Nov 2026: "not active
records"): keyed in through the form in the last 7 days and still at the first step (a claim not yet notified to the
insurer, a work order still open). No module.

## Budget 2027 tax changes (Fauzan, 29 Nov 2026)

Study round 4, decision card "Build both". The PCB estimate on staff and guard pay uses the bands and individual relief
of the wage month's year of assessment (`taxYear` in `packages/core/src/payroll.ts`; from YA 2027: 18% for
70,001-100,000, 24% for 100,001-150,000, 30% above RM1 million, relief RM12,000). The real PCB still comes from LHDN's
e-PCB. Cash pay for a company whose SME tax profile is not SME warns that cash salary is not tax-deductible from YA 2028
(`finCashNotDeductible`; exceptional guard cash shows it from 1 Oct 2027). Warning only, nothing is blocked.

## Pay checks (Fauzan, 29 Nov 2026)

"So they can upload ja payroll data to make our payroll run to check": the guard pay run is checked guard by guard
against JA's uploaded salary file (JA uploads > Salary file, also under Upload on every screen), falling back to JA's
company totals from the feed. EPF is never charged on overtime or on pay for work on rest days and public holidays
("Yes no need for public or rest day"; SOCSO, EIS and LINDUNG count it), and never on a board payment to a director
(director allowance, director management allowance; `isBoardPayment` in `packages/core/src/payroll.ts`). No module.
Group board pay ("group board like ceo, coo, chairman, vc, act director, fd, aset director, operation director. Dont
have deduction of epf, epf born by company"): for the posts in `BOARD_PAY_POSTS` the company pays the EPF employee
share (still the member's share at KWSP, not deducted from pay). "No need to pay or op out as directors no need socso":
no SOCSO, EIS or LINDUNG for these posts, and no choice for HR to record. The PCB check on the employer-paid share
shows only to the CEO ("Just put the flag on my view only"; `ceoChecks` on the staff pay run). Gap round (29 Nov 2026,
"Build all for"): board lines are left out of both PERKESO files, the company-paid share counts as income in the PCB
estimate and on the EA form, and no SOCSO claim opens for a board member. "Make sure FD have button to on or off about
board pay. Can change the amount or formula": Staff payroll > Board pay, where the Finance Director or the CEO switches
it on or off, picks the posts, sets the share the company pays (all, a percentage, or up to a fixed amount a month) and
whether SOCSO is taken, from a wage month with a reason (`packages/core/src/board-pay.ts`, kept on PWVSB's Finance
record; a draft made before a change must be recalculated, and a change cannot start in a month whose staff pay paying a board member is already sent for approval or paid). No module.

## Document desk (Fauzan, 29 Nov 2026)

"Who sort and put all document uploaded in the right place. Read the document and determine what supposedly data from
document sit in"; decision card "Build all four parts"; "they can just upload all files they have, then prima can
automaticly put in places". Old files and data: Prima tags each paper to the unit's own person, company, site, vehicle,
policy or licence (`packages/core/src/archive-desk.ts`); a number on the paper (staff number with IC, SSM, plate,
policy or licence number) files it surely, a name alone waits in the unit's To sort list for any of its people
(restricted staff and pay papers for HR). The person and company file is the confirmed tags. Fill a record from this
paper opens the record's own form filled in (licence, insurance policy, vehicle dates); only its keepers save.
Another central department's papers are never matched to the group's staff. `docs/DATA_FILE_MANAGER.md`. No new
module (archive-v1). Keep periods (gap round, 29 Nov 2026, "Build all for"; rule ARCHIVE-KEEP, Policy ("Yes proceed", 29 Nov 2026):
7 years per folder, company and board papers with no end): papers past their period are listed for their own unit,
who keep each longer to a date with a reason or take it out (set aside for good, never opened again); Prima deletes
nothing and the write-once file store keeps the bytes until IT clears them. The PDPA officer or the Chief of Staff
changes a folder's period in the app. Needs module `db/modules/archive-keep-v1.sql` to change periods (not on the
release list); until then the proposals apply.

## Staging catch-up (Fauzan, 30 Nov 2026)

Decision card "New restricted owner": a one-off run of the staging setup job (`infra/staging-catch-up.sh`, a person types
MIGRATE) hands the `prima` schema from the Azure admin login to `prima_owner` (no RLS bypass), runs the reviewed
combined base upgrade, the 32 release modules and the pinned off-list modules in `ops/staging-catch-up/off-list.json`,
then closes the owner's sign-in. guard-roster, guard-pay-preparers and sql-posting were held for the CEO's go-ahead,
given 30 Nov 2026 ("proceed"); installing them switches nothing on (guard pay trial-only, SQL posting off). Run once
on 30 Nov 2026 with 48 off-list modules. arms-keeper, bulk-load-ok, business-walls, cos-cover and more-walls followed
("merge and proceed"): the release check accepts the exact wall changes of the first four as whole overlays
(`MODULE_OVERLAYS`, generated by `scripts/release-module-fingerprints.cjs`), and more-walls keeps the owner's read on
it_access_requests; deploy the API before the second job run. After the handover, staging base and module changes go through this job. `ops/staging-catch-up/README.md`.

## Staging View as (Fauzan, 30 Nov 2026)

"create global admin for <staff-account> so it can view as all staff to see all workflow"; decision card "Build View as
on real staging". A Microsoft account listed in `VIEW_AS_VIEWERS` gets a View as bar on staging and sees Prima as any
person, read only: only GET, every transaction `READ ONLY`, no Microsoft assertion for the person viewed, each start
logged as `VIEW_AS`, never a feed or closed account. On only with `VIEW_AS=on` and `PRIMA_STAGE=staging` (the API
refuses to start otherwise); switched on with `infra/view-as-staging-on.sh`. `docs/STAGING_VIEW_AS.md`. No module.
Post switch (Fauzan, 30 Nov 2026: "make her both"; decision card "Switch posts, staging only"): a View as account may
be linked to up to two accounts (she is the ACT Director and the HR Admin) and picks My post in the bar
(`apps/api/src/posts.ts`, header `x-prima-post`); anyone else with two links is refused at sign-in; never production.

## Security checklist review (Fauzan, 30 Nov 2026)

The 18-item checklist is reviewed in `docs/SECURITY_CHECKLIST_REVIEW.md` (source only). Every request body's data-URL
files are checked by their first bytes (`apps/api/src/upload-check.ts`): a picture, PDF or video label must match the
contents. Dependabot opens one grouped minor/patch update a month (`.github/dependabot.yml`). Open: database walls for
the IT and website tables, and whether `/api/health/*` details need a deploy key. No module.

## Engineering rules

1. Inspect the exact base, working diff, applicable instructions and test setup before editing. Keep unrelated work separate.
2. Use synthetic data for tests. Never use live staff records, credentials or provider calls as test fixtures.
3. Enforce permissions in backend actions, including direct tool/action calls. Preserve transaction locks, source/version binding, immutable receipts, replay protection and audit boundaries.
4. Minimize AI context. Do not include secrets, raw identity data or arbitrary screen content. Distinguish draft origin that is unverified from verified evidence.
5. Run applicable aggregate tests, builds and negative authorization tests. PostgreSQL/RLS and interactive-browser results must be reported separately from mocks and source inspection.
6. Opening a draft PR does not authorize merge, migration, deployment, tenant grants, provider activation or charges. Follow the specific owner authorization and stop on denied operations.
7. Record exact source hashes, actual test outcomes and unresolved gates. Keep local checkpoints; do not claim a restored artifact is byte-identical without verifying its manifest.

## Configuration references

Use generic placeholders in documentation: `<tenant-id>`, `<application-id>`, `<approved-site-id>`, `<approved-library-id>`, `<staging-api-url>` and `<staff-account>`. Resolve real values through approved configuration and authorized in-app setup, never by guessing or copying identity values from historical prose. Do not put passwords, tokens, private keys or personal account identifiers into review guidance.

## HR (merged to main; database modules need the CEO-run migration)

Office-staff HR is on main. The decisions and what is built are in `docs/HR_PHASE3.md`, `docs/HR_SCREENING_AND_CONDUCT.md` and `docs/HR_POLICY_LANGUAGES_AND_APPEALS.md`. Standing decisions:
- HR governs HR in every company, and companies monitor only. The CoS or DCoS is the HR Director; PWVSB HR is the HR Administrator.
- Staff payroll: the CoS approves, then the COO. The Vice Chairman consents to salary amounts.
- Every approval needs a comment, and nobody approves their own.
- Working from home is only for staff HR allows; vacancies are approved by the CEO and signed by the company head.
- Face sign-in and location need the person's signed PDPA consent, collected on paper by the PDPA officer; Prima keeps only a small record (the gate is a switch, off until the PDPA officer or the CoS turns it on).
- Unused annual leave lapses on 31 December (no carry-forward); staff see a reminder in November and December.
