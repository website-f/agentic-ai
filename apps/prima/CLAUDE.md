> Current working rule (Fauzan, 23 Nov 2026, replaces the 11 and 15 Nov Fitri handover): every change is built directly in fauzan4377/prima-secure-app on a branch with a pull request; no new Fitri instruction files (the old ones in `/mnt/project-files/fitri-instructions/` stay as the record of past decisions). Staging runs once, after everything is merged; each PR lists the database modules it needs. Source in the repository is not deployment, migration or operational acceptance. Guard payroll stays trial-only in production; providers, grants, new database modules and real-data activation remain separately gated. Staff/device UAT is deferred, not waived.

# Prima Secure — implementation and review guidance

## Current work

Past record: Fitri built from the instruction files in `/mnt/project-files/fitri-instructions/` until 23 Nov 2026; those files and the master list's RESULTS LOG are the history of earlier decisions, not current work. Repository code and tests do not establish deployment, database migration, tenant permissions, runtime health, security certification or completed staff UAT. Check the current branch and exact candidate evidence before making claims.

Handover rule of 11 Nov 2026 (patch files on main, no PRs) is replaced by the 23 Nov rule above. A new table goes in `db/modules/`; migrations run only with `infra/run-db-migration.sh` or the staging catch-up job. Modules not yet in `db/release-manifest.json` are listed in the PR and installed only with Fauzan's go-ahead.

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

## Tender work inside each company (Fauzan, 1 Dec 2026)

"So for now off the marketing department first. Let tender agent be in each company"; "Continue the director office. It
just give the information and take back information. Company still choose enter or not"; "No only one group company per
tender" (each company is stand-alone; PWVSB bills a management fee only). Rule TENDER-COMPANY-ONLY (Policy, `on: true`)
pauses the Marketing desk below (kept, not deleted; Marketing loses `commercial.view` and `tender.work`). The Director
Office stays (records opportunities, checks checklists, board, report) but never puts a company into a tender: no setting
companies, no joint entries, and only the company manager decides to bid. The AI check runs on the company's own bids and
the company manager answers its points. Bid wall ("Yes add"): when two or more group companies enter the same tender, Director Office staff do not see those companies' bid files, prices, notes or quotations (`behindBidWall`); leaders and the company still do. TENDER-FILES, leaders' monitoring and related-company points: owner answered, no
change. Tender brief (Fauzan, 1 Dec 2026: "Let director office find tender using tender watcher bot. Then create a
checklist from tender instruction she opened. Then give to every company"; "like tenderdirect.com"): the Director Office
runs the watcher (it also lists each new notice's document links and reads up to 3 public PDF papers on the same site,
text only, so recording a find starts the brief already drafted; "Automate this to the bot"), adds the arahan to an
opportunity, Prima drafts the checklist, the Director Office checks it and shares
it with every company at once (fixed after sharing; only paper text kept, never the file); each company enters (its tender
starts with that checklist and the facts) or says "not entering" with a reason, which only the Director Office and leaders
see. The brief carries the buyer's budget and the ceiling and floor price the tender gives, never a price of ours ("Each
company prices its own", decision card 1 Dec 2026), and shows the tender guide.
`docs/TENDER_COMPANY_ONLY.md`. No module. Staging switch-on ("Merge. Than on the tender watcher"):
`infra/tender-watcher-staging-on.sh --apply` adds the system sign-in and sets `TENDER_WATCHER_ENABLED=true`.
Filling and submission, shorter (Fauzan, 1 Dec 2026, "Build all 8"; `packages/core/src/tender-flow.ts`, no module): one
next step on each bid and on Home for whoever it waits on; the company manager's entry with a comment is the teruskan;
Prima ticks 02.01, 02.07, 05.01 and 05.04 from its own records (never stored); Tick several; Use from paper library; the
slip needs the receipt number and the time lodged, refused after the closing time (record's time, else 12 noon).
Tender bot (Fauzan, 1-2 Dec 2026, "Build A to D"; "helper to rake files, enter edge to help in opening eperolehan";
`packages/core/src/tender-bot.ts`, rules not AI, no module): bid files saved under the asked name; Bot: fill from the
papers (only empty fields, each find with its sentence, warns on another closing date); Bot makes this file (library
paper or a draft from Prima's records, marked to check); Gather all bid files (ZIP per envelope with the upload list,
own team and manager only); Lodge on ePerolehan helper (Edge link, copy buttons, steps; Prima never signs in there). Join
several PDFs into one bid file (pdf-lib, card "Add pdf-lib", 2 Dec 2026; up to 10, order chosen, company name still checked).
KKM tenders (Fauzan, 2 Dec 2026, "Kkm ruling", card "All four"; `packages/core/src/kkm-tender.ts`, rule KKM-TENDER,
no module): for a KKM buyer the tender carries the KKM guide's checklist (TCC fails at opening, Wajib/Am papers), a
score estimate against the 70% pass marks with where marks are lost, the HIJ (PGM 2024) beside the company's own price,
a warning on named papers in the technical envelope, and a Home line for KKM contracts ending within 8 months.
Companies see and answer the shared tenders on the real database only with module `db/modules/tender-brief-walls-v1.sql`
(off the release list, last on the staging catch-up list); every tender save returns only `{ id, ok }`.

## Marketing tender desk (Fauzan, 22-23 Nov 2026; switched off 1 Dec 2026)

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
alone locks (rule WEB-IDLE-LOCK: 60 minutes for money and HR jobs, 120 for others; Fauzan, 1 Dec 2026) and needs a new Microsoft sign-in with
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
  Upload file first (Fauzan, 1 Dec 2026: "Sql we use upload document first in test. But build connector to see
  also"): Finance downloads checked waiting documents as a file for SQL Account's own import into the test book and
  pastes SQL's listing back, which marks each job posted by its Prima reference; `npm run demo:sql-connector` shows the
  connector working against a pretend or sandbox SQL Account. No module, no switch.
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
contents. Dependabot opens one grouped minor/patch update a month (`.github/dependabot.yml`). No module.
Both open items built 1 Dec 2026 ("Can we fix them?"), source only: the last 23 changeable tables (IT, website, memos,
products, report, CMS and tender settings, `ja_syncs`, `m365_usage_days`) get walls in module
`db/modules/group-lists-walls-v1.sql` (not on the release list; last on the staging off-list); `users`, `grants`,
`schema_info`, `speak_up_handlers` and `ai_spend` stay without one because the app login cannot change them. The
`/api/health/*` detail pages need `HEALTH_DETAIL_KEY` in header `x-prima-health-key` once it is set (off until then;
`/api/health` stays open). API PostgreSQL tests default to the local `prima_test` database when `DATABASE_URL` is unset.

## Site phone sign-in and site log lock (Fauzan, 30 Nov 2026)

Shahirah's OPS 1-12 test: "who is gonna sign in as site devices?" Decision card "Prima device code": no person signs in as
the shared site phone. The OM covering the site asks (Sites > site > Site phone), the IT Manager or IT Lead approves with a
comment (never their own; IT > Systems and access), the OM shows a one-time code at the post, the phone keeps its own key,
and IT, the CEO or the OM cuts it off with a reason (rule SITE-DEVICE-LINK, Unverified values). Off unless
`SITE_DEVICE_SIGNIN=on` with `SITE_DEVICE_SECRET` and rollout `site_devices`. Needs module
`db/modules/site-device-links-v1.sql`; `db/modules/site-log-lock-v1.sql` makes post log lines and task sign-offs
write-once and gate records gain only their exit (no delete before 2 years). Neither is on the release list.
`docs/SITE_DEVICE_DUTY.md` section 6. Office staff see My work > Duty as "My details" (Duty is the guard's own screen);
the OM sets site tasks in Sites > site > "Site tasks for the site device".

## MC panel check and deployment proposal (Fauzan, 30 Nov 2026)

Shahirah's OPS 4 and OPS 6; "Agreed all your recommend. Panel also goverment hospital or clinic and panel of private
clinic. And also private hospital". Prima cannot tell a forged MC by itself: HR keys in the MC panel (government
hospitals and clinics, private panel clinics, private hospitals) as a fourth HR list; a sick or hospital leave from a
place off the panel, or of 3 days or more, waits for the person deciding to record the clinic check (how, who, the
answer, once); a clinic that did not confirm blocks approval; an MC next to a rest day is flagged only (rule
LEAVE-MC-CHECK, Unverified). Needs module `db/modules/mc-panel-v1.sql` after hr-lists-v1 (not on the release list).
Guard duty plans > Deployment proposal: the OM types the client's posts, shifts and terms; Prima works out guards on
duty, relief and the month's price, ticks each term and the law (12-hour shift, rest day, 104 hours of overtime a
month), and downloads a page for the client with the client's terms only (no cost, margin or law lines) (`packages/core/src/deployment-proposal.ts`,
rule DEPLOY-PROPOSAL, Unverified). Planning only, nothing saved, no module.
Site parameters (Fauzan, 1 Dec 2026: "so client has realistic in deploy amount of guards"): each post can carry the
premise's busiest-hour vehicles and visitors, cameras, patrol route and round interval, and a two-person tick; Prima
works out the guards each post needs (`sizePost`), flags a lower number and a lone guard at night, and the client's page
shows "Why this many guards" (rule DEPLOY-SIZING, Unverified). Premise survey (same day, combined with the site
parameters): the OM records gates (24 hours or by day), busiest-hour vehicles and visitors, lobbies, cameras, patrol
route and risk; Prima lists the posts the premise needs with the reason for each (`recommendPosts`), Use these posts fills
them in, each post runs on the shifts ticked, and a tick shows each shift's needed against planned guards. Still planning only, no module.

## Location readings: 12 months and holds (Fauzan, 1 Dec 2026)

Decision card "Keep 12 months, holds as proposed": guard phone and staff clock location readings are kept 12 months
(rules OPS-GUARD-PHONE, HR-STAFF-KEEP); the daily clean-up skips readings under an open hold (rule LOCATION-HOLD): an
open site case keeps that site's guard readings, an open SOCSO claim or HR case keeps that person's, 7 days either side,
for as long as it is open; HR, OD/OGM, ACT, the PDPA officer, legal or a group leader keeps a person's dates with a
reason (People > person > Keep location readings). Needs module `db/modules/location-holds-v1.sql` (not on the release
list). `docs/LOCATION_HOLDS.md`.

## Audit fixes from Shahirah's walkthrough (Fauzan, 1 Dec 2026)

"1. Proceed 2. Proceed 3. Proceed 4. Proceed 5. Read only names and staff number 6. Ok". Source only, no module
(`docs/AUDIT_FIXES_2026-12-01.md`): contract-end take-back goes to the OM for 7 days, then the OD or OGM, then the COO
after 14 days; the storekeeper counts what arrived and each missing item is explained, then recovered with proof or
written off by the COO (rule CLOSE-OUT); a missing client slip after the 10th is on the company manager's to-do by name
and the month's invoice waits for it or a COO go with a reason; sites heading over their man-hours or over without
approval are on the OD's or OGM's to-do and reach the COO from 3 days before pay; IT reads guard names and staff
numbers only, never a person's record.

## Sign-in check set by HR (Fauzan, 1 Dec 2026)

"authenticator requested once a day or a week"; "let hr set what needed for each staff"; decision card "HR sets per
staff in Prima"; "Let act director and ceo wont need authenticator. Just done once a month". HR (the HR Administrator
or the HR Director, never their own line) sets each office person's idle lock (30/60/120/240 minutes) and how often a
fresh Microsoft sign-in with the password is needed (daily or weekly; defaults daily for money and HR jobs, weekly for
others); the CEO and the ACT Director are fixed at monthly (rule SIGNIN-CHECK, `packages/core/src/web-sessions.ts`).
The API reads `auth_time` from the web app's ID token on a new tab line; a due check is 401 code `signin_check` and
the web signs in with `prompt=login`. Whether the Authenticator shows is the tenant's MFA policy (IT). Needs module
`db/modules/sign-in-checks-v1.sql` after web-sessions-v1 (not on the release list) and `SIGNIN_CHECK=on`, each with
the CEO's go. `docs/IT_MICROSOFT_AND_PRIMA.md` section 2.

## Home lines open where the work is (Fauzan, 1 Dec 2026)

"When it came out to my to do list at main page. Link it directly to pages for me to do." A Home line's link
(`HomeLink`) may name the screen's `tab` and a part of the screen (`anchor`, a `data-anchor` on the page); the screen
takes the tab once on opening (`apps/web/src/screenTarget.ts`, `takeScreenTab`) and the part is scrolled to. Give every
new Home line the tab or part where its work is done; `packages/core/test/home-links.test.ts` checks that each named tab
and part exists. No module.

## Workflow audit fixes (Fauzan, 1 Dec 2026)

"Do audit like what shahirah have done. On all workflow type"; decision card "All five in order"; "Test as all type of
staff doing all type of things"; "Make sure we dont loose the reason it was build in the first place". Five batches, one
pull request each, each tested in the browser as every staff kind it touches and listing what each flow keeps
(`docs/WORKFLOW_AUDIT_FIXES.md`). The Vice Chairman and the Chairman never use Prima or Teams: HR or the CoS records
their consent. Batch 1 (no module): Restock all low items in one purchase for Procurement, and the client invoice
amount filled from the contracts or the last invoice (`packages/core/src/fill-in.ts`).
Batch 2 (no module): HR monitor > Leavers shows one case per leaver read from each part's own flow (`leaver-case.ts`),
and HR monitor > Board answers to record lists every step waiting for the VC or the Chairman; the CoS, the DCoS or the
HR Administrator records how and when the answer came with proof, never someone who took an earlier step
(`board-answer.ts`, `recordBoardAnswer`).
Batch 3 (no module): office supplies drafts go to Procurement ("Buy through Procurement", preparer only;
utilities and rent stay office requests), and the OM's uniform request counts pieces waiting on open site supplies.
Batch 4 (no module): only unpaid staff leave goes to the VC (rule LEAVE-VC-SCOPE, Policy; Fauzan, 2 Dec 2026 "Yes";
the CEO can send all leave again in the app), guard leave stops at the company head (rule LEAVE-ESCALATE-TOP, Policy;
"yes stop at company head"), and ACT checks only the parts of a department report a person wrote. Batch 5: nothing new (library papers in bids came with the tender bot; item register and meetings
already there). Repair/disposal flows and tenancies kept separate on purpose.

## ISO pack (Fauzan, 2 Dec 2026)

"Can all the workflow generate the iso compliance document?"; decision card "Also add ISO 18788/27001/45001". Source
only, no module (`docs/ISO_PACK.md`): the register holds ISO 9001, PIKM, ISO 18788 (rows wait for ACT to check the bought
text), ISO/IEC 27001 and ISO 45001. Quality and compliance > ISO pack lists, per clause, the records Prima's workflows
keep for one company and period (`CLAUSE_SOURCES`, 40 sources, read as the person so walls hold, Not known when a part
is missing, people's records counts only, never a compliant statement) and downloads it for the auditor. Procedures
writes one SOP per workflow from `packages/core/src/workflow-catalogue.ts` (regenerate with
`scripts/workflow-catalogue.cjs` whenever the workflow audit map changes); a keeper can send one for approval as a
controlled document.

## Clocking files (Fauzan, 2 Dec 2026)

"So a universal upload part"; "Punch card use paper card only. So it will be scan copy"; "Make sure easy to use. Dont add
much workflow"; "Use prima or ai more"; "Make sure it filled for system wide data when uploaded". Attendance > Clocking
files (and Upload on every screen): the OM or the company office picks site, month and file (GEP, TrackerHero,
thumbprint, punch card photo or scan, clocking device; Excel, CSV, PDF or photo) and presses Upload. The file is read on
the device; Prima finds staff numbers, dates, times and checkpoints by rules (`packages/core/src/clock-files.ts`), lists
lines it could not read, and fills Prima's own attendance (flag FROM_FILE) and patrol scans (method FILE), never over a
Prima clock-in or a locked day. Rule CLOCK-FILES (Policy). Same day: "Hr only see attendance of staff not guard. Its
operational" (central HR cannot open guard clocking files); "Old files are store in one library" (each file is kept in
the Document desk); "Do ai reading" and "So each guard need a files of its numbering": each guard has a numbers file
(JA, GEP, TrackerHero, thumbprint, punch card, clocking device) that Prima fills when sure, the online reader suggests
the rest (kind `clock-files` in `AI_AGENT_KINDS`, USD 25 cap) and a person confirms each suggestion before it is used.
Real GEP and TrackerHero forms (samples, 2 Dec 2026) are read by the place of each word on the PDF page
(`packages/core/src/clock-forms.ts`): PKK 3 times, PKK 2 ticks (the roster only: zero clocked hours, never attendance or pay), PKK 4 checkpoint scans
(site patrol, no guard), the TrackerHero summary; PKK 1, PKK 5 (IC list), PKK A and monthly summaries send nothing.
They print names only, matched through the numbers file. Never commit the real samples.
Needs module `db/modules/clocking-files-v1.sql` (not on the release list). `docs/CLOCK_FILES.md`.

## Finish the unfinished workflows, steps 2-5 (Fauzan, 2 Dec 2026)

Audit "is there any workflow we dont fully finish"; plan doc steps 1-7; card "Build steps 2-5, library 7 years"; "Staging
together after fully build" (step 1, the staging deploy with clocking-files-v1, waits for one run after everything is
merged). Source only, no new module:
- Staff clock past days and a Month tab (`docs/STAFF_ATTENDANCE_MONTH.md`): one row per office person, one cell per day;
  a day with no clock-in is No record, never absent, and never cuts pay or opens a case.
- JA imports (salary file, roster file, feed worker and pay lines, staged history files) find a guard by Prima's staff
  number, then by a JA number confirmed in the guard's numbers file (`jaNumberResolver`); Prima's staff number is kept.
- Clocking files: read lines cleared 12 months after the file's month (rule CLOCK-FILES `keepMonths`), held for an open
  site case or an unpaid real guard pay run; the library copy keeps 7 years. `npm run clockfiles:purge -w @prima/api`.
- Guide text names the module a part needs and never claims where it is installed (test `guide-install-claims`).

Preset numbers (plan step 6, Fauzan's answers 2 Dec 2026, source only, no module): JV expenses stay CEO-only; loan
disbursements and hostel transit refunds get the final approval from the COO (FIN-REQUEST-KINDS `cooKinds`); the CEO
approves each month's team awards before any is paid (Site profit, `model4bMonthApprove`, a 'hold' row with step
`month_ok` on site `model-4b-month`); quotation overheads stay off; resort service tax 0 (under the RM500,000 SST
threshold); Prima makes reports once a month only (RPT-AUTO-WEEKLY `on: false`); the upgrade list is the optional
courses on HR's guard course list; the OM sets a site's own limits on the Deployment proposal (stricter than the law,
never looser); arms inspections every 120 days (firearm), 30 days (vault, listed when due) and 182 days (jacket);
MC check 3 days, sizing, site phone code, FWM exit and 3 trade-stock companies confirmed as Policy. IT device rent from
the buying price: the price over 36 months, RM300 a month for 36 months for old items with no price, not billed after
36 months (rule IT-RENT-PRICE; `docs/IT_RENT_FROM_PRICE.md`; module `db/modules/it-rent-price-v1.sql`, not on the release list).

Planner sender (plan step 7; card "Build now, switch on in January", 2 Dec 2026): Prima creates and updates work tasks in
the approved Planner plan, assigned by each person's Microsoft link (`apps/api/src/planner-graph.ts`, timer
`planner-sync-online.ts` as `u-planner-sync`), off until `PLANNER_OUT_ENABLED=true` with `PLANNER_CLIENT_ID`,
`PLANNER_CLIENT_SECRET` and `PLANNER_PLAN_ID` (`Tasks.ReadWrite.All`, admin consent). No module. `docs/M365_PLANNER_LINK.md`.
Guard pay learnt from JA (Fauzan, 2 Dec 2026: "Calculate guard pay to learn it from uploaded ja document monthly"): Pay
formulas > Pay learnt from JA shows, per site and month, the basic, overtime rate and allowances most guards were paid in
JA's uploaded salary file, the guards who do not fit, the change since last month and the difference from the site's
formula; only the ACT Director (or the CEO) makes it the site's formula, with a reason (`packages/core/src/ja-pay-learn.ts`,
`docs/JA_PAY_LEARN.md`). No module.

Staging with everything on (Fauzan, 2 Dec 2026: card "As recommended, AI on"; "What stay off. On now. We need to try.";
"Staging together all when all ready"): after the deploy and the catch-up job (now also sign-in-checks-v1,
clocking-files-v1, it-rent-price-v1, company-job-pages-v1, credit-templates-v1), `infra/staging-all-on.sh --apply` turns on every switch whose values are given and
lists the rest as waiting (`ops/staging-all-on/README.md`). Real guard pay is tried on staging only with
`GUARD_PAY_PRIMA_PAYS=true` (the API refuses it elsewhere; production stays trial). Staging only.

## Everything built (Fauzan, 2 Dec 2026)

"I want all is built"; card "Build group 1, then merge all"; answers "1. Build all 2. Job post. Let company head link its
facebook, linkedin and jobstreet 3. Yes for auto roster proposal but let om choose what they want. We create our own set
of aggrement first. Then we update new one in app when we get from lawyer. Yes hr director or cos." Source only:
- e-Invoice QR scan or MyInvois link on payments and supplier invoices (`einvoice-qr.ts`); one e-Invoice paid twice, in
  any company, is refused.
- Reused photos (picture fingerprint taken by the in-app camera before the stamp, `photo-hash.ts`) and one receipt file
  on two claims are ACT flag lists (`similar_photos`, `receipt_file_twice`).
- FWM recruitment charges billed to a branch land on its branch month (`recruitmentCostLines`).
- Company job pages: the company head links the company's Facebook, LinkedIn and JobStreet pages (links only); an
  approved post shows Post on each, and the head records the post's link. Module `db/modules/company-job-pages-v1.sql`.
- Auto roster: the OM chooses the pattern (also 4 on / 2 off), fixed or weekly-swapping teams, and per guard the team
  and the rest day; still a proposal only.
- PWVSB financing papers: PWVSB's own version 1 of six papers (`credit-agreements.ts`), filled from each loan; PWVSB
  legal adds the lawyer's version in the app (module `db/modules/credit-templates-v1.sql`); enforcement steps 7 to 9
  open for papers in the set.
- PWVSB central vacancies are signed by the HR Director (CoS or DCoS) after the CEO approves (replaces C2 of 11 Nov).
- Prima helper online reader (kind `assistant` in `AI_AGENT_KINDS`, USD 25 cap; `assistant-ai.ts`): only what the rules
  missed, private numbers taken out, values checked and marked for the person; nothing sent by itself.
Fauzan's review of the staging run (2 Dec 2026): a JA number that is one guard's Prima staff number and another guard's
JA number in the same company is refused, never assigned (`jaNumberResolver`); the CMS map stays Plain drawing unless
the API names an approved or self-hosted tile service (`CMS_MAP_TILE_URL`, never the public OpenStreetMap server), with a
fixed view per site. The run's checks (JA clash with two dummy guards, map privacy, Android lock screen, real-phone
QR-to-face, Check staging run on main) are in `ops/staging-all-on/README.md`.
Leave on the guard's own phone (Fauzan, 2 Dec 2026: "Yes"): signed in with face and PIN, the guard sees annual and
sick days left and asks for their own leave (Ask for leave on the duty screen; `guardPhone.requestLeave`, via
`guard_phone`); the OM decides as usual. Office staff ask under My details > Leave; time slip and working from home are
on the Clock screen.
Sabah and Sarawak rosters (O14, Fauzan, 2 Dec 2026: "Its ordinance still the same in peninsular"): the same roster rules,
with each state's public holidays; nothing separate to build.

## Audit answers (Fauzan, 2 Dec 2026, evening)

"Proceed fix all". Job posts go out by themselves once approved to the company's Facebook and LinkedIn pages when
`JOB_ADS_PUBLISH=true` and `JOB_ADS_PAGES_JSON` holds its page keys (`apps/api/src/job-ads-publish.ts`, `sendJobAds`);
Instagram, TikTok and JobStreet have no open posting service and keep Post on. CMS phone fallback ("Use phone in cms"):
the desk browser keeps the call sheet, switches to phone mode when the CMS server cannot be reached, and sends the calls
written there when the line is back (`apps/cms`, `/api/callsheet`, `/api/phone-calls`). After the review of PR #263
the sheet and calls are locked to each operator's key on the desk (`apps/cms/src/phone-queue.ts`), a send removes only
what it sent, and the fallback is off unless `CMS_PHONE_FALLBACK=on`, kept off on shared desks until the two-operator
hand-over in an outage passes on staging (`ops/staging-all-on/README.md`). Guard pay: Prima runs the guard
pay each month from January 2027 side by side to study the workflow; JA still pays and production stays trial. Guard phone
app stores: trial first. CMS camera and door devices: connected on site. CMS operator Microsoft sign-in: IT prepares it
(`CMS_ENTRA_SIGN_IN` on the CMS server). Planner sender: on in staging now. No module.

## Workflow recheck fixes (Fauzan, 2 Dec 2026)

"Recheck back all workflow. Find missing link. And find redundancy. And find ai slop."; card "Both, then fix all"; "Build
also all recommended". Source only, no module: the IT pilot stand-ins are off (rule PILOT-IT `shortcuts: false`; the CEO
still keys in records during the pilot, `ceoFillsRecords`, but no longer takes the CoS, VC or Finance steps); IT buying
goes through Procurement (rule IT-BUY `route: 'procurement'`). Guard wage advance ("As advances are paid for all guard on
20th"; "200 or 300 or 500 or 700"; rule GUARD-ADVANCE, Policy): a fixed amount for all guards or chosen ones, paid on the
20th, Finance records it paid. A JA area switched to Prima refuses JA feed records from the switch month on (M1). A
shared patrol officer's pay is split by each company's guards to the sen (Guard pay > Shared officers, M7). Rules
ARMS-SITE-POLICE and FLEET-SUMMONS are read; HR-CLAIMS is replaced by HR's claim clauses list. Long screen
explanations sit behind the ? button; guide text never says where a module is installed (test `guide-install-claims`).

## CMS officer visits and site runbook (Fauzan, 2 Dec 2026)

"Built" (the audit found both still planned). Source only (`docs/CMS_VISITS_AND_RUNBOOK.md`,
`packages/core/src/cms-patrol-runbook.ts`). CMS > Officer visits shows each visit on today's published officer routes
against the site visit the officer started: done, late, due, missed (30 minutes after the planned end) or to come, plus
visits off the plan; a missed one is a CMS alert naming the OM; CMS calls, changes nothing (rule CMS-VISIT-WATCH,
Unverified, no module). Sites > site > CMS runbook: the OM covering the site writes, per kind of alarm, CMS's steps, the
most CMS may send to the site device and whether CMS may call the police or Bomba; the company manager approves or sends
back with a comment, never their own writing; only the approved version counts, and a CMS message above it is refused
(rule CMS-RUNBOOK, Unverified). Needs module `db/modules/site-runbooks-v1.sql` (not on the release list; last on the
staging catch-up list); before it CMS works as before and the screen says the company decides.

## Guard pay ways and shift lengths (Fauzan, 3 Dec 2026)

"Why there is only 3 type of pay for guard?"; "Some guard working 8 hours shift, some 11"; "We have shift for 13 14 16
19"; cards "Yes, build all six" and "Allow penalties". Source only (`docs/GUARD_PAY_WAYS.md`): JA's salary file keeps each
pay line; a pay formula keeps its pay method and engine settings; a post takes its own hours up to 24 (pattern X);
a roster takes D, N or the site's own shift codes (3 x 8 h, split shifts); a formula can apply to a post or one guard
(dated, the narrowest wins; module `db/modules/pay-formula-scopes-v1.sql`); pay items for fixed OT, daily pay, fixed
hour pay (non-Malaysian) and 31st-day pay; penalties only against a decided discipline record with its signed letter,
always flagged for the CEO (rule GUARD-PENALTY); the RM200 yearly foreign-worker medical ledger, receipts only (rule
FW-MEDICAL; module `db/modules/fw-medical-v1.sql`); contract billing by weekday hours or selected days. Neither module
is on the release list. Guard public holidays (4 Dec 2026, "Only sarawak different"): peninsula exactly 11, Sarawak at
least 18 (Sarawak Independence Day fixed), Sabah at least 15 per Act A1753 (card "15 for Sabah, as the Act says").

## Guard duties run in Prima (Fauzan, 3 Dec 2026)

"Work run in prima need to be ready"; "Make it at all sites not just pilot" (replaces "work runs in JA" of 4 Nov for
guard duties). Guard duty plans are made from the published monthly roster (its duty times and, with the client's
permission, its break plan); a site with no published roster keeps the shift list. Each guard sees My duties on their
own phone and marks each duty done, or not done with a reason, once (rule OPS-DUTY-RUN, Policy; minutes confirmed 4 Dec 2026); the OM
sees done, late, not done and missed. Publishing again keeps marked duties. Needs module `db/modules/duty-marks-v1.sql`
after cleaning-ops-v1 (not on the release list; last on the staging catch-up list). `docs/CLEANING_AND_DUTY_PLANNER.md`.

## Store papers (Fauzan, 2 Dec 2026)

"Make sure in inventory have this": the three Borang Permohonan Barang (PKK, PKK Nepal, KBK), the Borang Pelupusan
Barang and SQL Account's Stock Qty Balance with Multi-UOM. Source only, no module (`docs/STORE_PAPERS.md`,
`packages/core/src/store-forms.ts`):
- The OM fills the paper's grid with its sizes, colour and cut ticks and brand, and ticks one purpose (TUJUAN PERMOHONAN).
- A box with no store item, or a Lain-lain line, waits for the store to link it (or record "not kept") before the stock
  check.
- "Cetak borang" prints the per-person pages and the summary laid out like the papers.
- A disposal keeps the paper's header, categories, DOE e-waste licence, trade-in and other methods, and two PIN
  witnesses on every line.
- Store items carry SQL's base unit, bigger unit and rate. The Stock Qty Balance (as at any date, PDF or Excel) uses
  SQL's columns. SQL Account stays the book of record.

## Prima Home link (Fauzan, 4-5 Dec 2026)

"We prepare md files of instruction to prima secure project folder"; "Go". Prima Home (fauzan4377/prima-i-app) is the
residents' and estate app; its guard screens live on this repo's site device (DEC-013). The work is the eight files in
`docs/prima-home/`, one PR each, in order. Piece 01 (`docs/PRIMAHOME_LINK.md`, source only): signature v2 on this feed
only (`packages/core/src/gate-kit/`, Prima Home's gate-kit copied byte for byte with its test vectors; never edit it
here without Prima Home), the `primahome` routes, inbox, outbox, held list and sender, rule PRIMAHOME-LINK
(Unverified), off unless `PRIMAHOME_LINK=on`. Module `db/modules/primahome-link-v1.sql` (not on the release list). A
change to the contract goes in `docs/prima-home/01-link-contract.md` in the same PR, and Prima Home is told.
Piece 02: Sites > site > Prima Home ties a site to one estate (OM asks, company manager decides, OM switches the
screens); inbound is held `no_site_tie` without an active tie (rule PRIMAHOME-SITE). Piece 03 (`docs/PRIMAHOME_GATE.md`):
the gate entry's write-once `home` part, refused entries and still-inside checks as their own records, a per-site keep
period set by the PDPA officer or the CoS, and the 10-minute photo link (rule PRIMAHOME-GATE; module
`db/modules/gate-home-v1.sql` after site-log-lock-v1, not on the release list). Piece 04 (same doc): the device's Gate (Prima Home) section (invited guest by QR or code, walk-in ask and call,
rider rule, Bomba, still inside, Out with people and goods), passes held encrypted from `POST /api/device/primahome/sync`,
Sites > site > Prima Home gate for the OM's settings, daily check and spot check (rules HOME-GATE, HOME-GATE-PATTERNS,
Unverified; tables in the same module). The test version shows a made-up estate when localStorage
`prima-demo-primahome` is `1`. Piece 05 (same doc): the parcel desk (parcel in with the label masked on the device,
hand-over by code checked on the device against the hash from `parcel.code`, 5 wrong codes lock, reopen within the
shift, shift count, back to courier); write-once `home_parcel_events` in primahome-link-v1, rule HOME-PARCEL
(Unverified); no guard details in `parcel.event`. Piece 06 (same doc): resident panic rings the device as an urgent message, P1 case, OM at
60 s, CMS only when the site's `homePanicToCms` is on; guard steps as `panic.progress` with roles only; duress PIN (hash
only) opens a P1 case for the OM; watch list matched on the device by salted ID hash; resident reports become OM cases
answered as `case.reply` (rule HOME-PANIC, Unverified; tables `home_panics`, `home_device_seen` in primahome-link-v1,
`guard_duress_pins` in gate-home-v1).
Piece 07 (same doc): `device.status` every 5 minutes; the OM approves a day's or month's figures (Prima suggests, blank
means Unknown, a correction needs a reason) sent as `service.figures`; last month's report is drafted on the 1st and sent
as `report.monthly` only after the OM checks it, with a signed 7-day page link; `duty.coverage`, `patrol.rounds` (2 days
back, one whole-site figure) and `incident.summary` are per-site switches, off by default; inbound `complaint.service` and
`guarding.change_request` land on the client account (rule HOME-FIGURES, Unverified; tables `home_figures`,
`home_reports` in primahome-link-v1).
Piece 08 (same doc; runbook `ops/production/README.md`): source only, no production exists. `ops/production/modules.json`
pins the four modules production installs after the release list; `infra/production-install.sh` (a person types the
site's name) runs `ops/production/install.cjs` against a `psql-prima-prod-*` server at the current base only; production
scripts refuse without `PRIMA_STAGE=production` and staging scripts refuse with it. `infra/check-golive.sh --site`
reads `GET /api/health/primahome-site/:siteId` (pass, fail or unknown; fails on any but pass); the OM records go-live
drills in Sites > site > Prima Home gate. primahome-link-v1 and gate-home-v1 are on the staging off-list.
Piece 09 (same doc): Prima Home's Build 2 additions 14 to 23. The device's Estate part (facility check-in, courier returns
on the code, food at the lobby, fire roll call, parked cars, lost and found) works only for the jobs the OM agreed
(`units.roll` guardDuties; other messages held `duty_not_agreed`); repair emergencies ring the device; residents' thanks
go on the guard clocked in then; change requests get `guarding.answer`; a landed estate never refuses entry (rule
HOME-ESTATE, Unverified; table `home_estate_events` in primahome-link-v1).
Piece 10 (same doc): Prima Home's Build 4 additions 25 to 30. Guard tasks (holiday watch, elderly check-in, knock, walk
me home) only for agreed jobs, knocks and escorts ring the device, answered as `task.result`; children who may not leave
alone (`child.stopped`); the roll's `access` and `autoPlates`, phone keys read as resident keys with no record; the
guard's own face check (`gate.face_check`) where face match is on; `hardware.status` and `cms.event` only where the OM
switched those feeds on; `cms.summary` kept as a record; no clips are kept, so `clip-link` always answers 404 (rule
HOME-CARE, Unverified; no new table).
Piece 11 (same doc; Fauzan, 5 Dec 2026: "Yes. Store for 6 month"): camera clips for sites tied to Prima Home. Full
recordings stay on the site recorder; a CMS operator exports at most 120 seconds for an incident, a gate entry or a Prima
Home `clip.request` (`apps/cms/src/clips.ts`); the CMS server sends it in signed 1 MB parts to
`/api/integrations/cms/v1/clips`; Prima Secure checks it and sends `gate.clip` or `cms.clip`, serves it once behind the
10-minute `clip-link`, and empties its copy on `clip.stored` or after 14 days. Prima Home keeps the video 6 months (rule
CLIP-KEEP, Policy); Prima Secure keeps the record 6 months (tables `cms_clips`, `cms_clip_parts` in primahome-link-v1;
rule CMS-CLIPS, Unverified).

## Prima Home gate opening and visitor ID (Fauzan, 4-5 Dec 2026)

"3 and 4. Yes": Prima Home may open a gate only at sites in the company's signed letter (rule GATE-OPEN-CONSENT). The
company office records the letter with the scan, a second person confirms (the company manager, or the CEO or COO when
the company manager recorded it), never the recorder; the company manager, CEO or COO withdraws it at once. Off by
default; every request is logged allowed or refused, seen by the company (Sites > site) and CMS. Prima Secure answers
and records; the barrier moves through the site gate system and CMS adaptor, a separate change. The inbound message
comes with the signed link of `docs/prima-home/01-link-contract.md`. Module `db/modules/gate-open-consent-v1.sql` (not on
the release list). `docs/PRIMA_HOME_GATE_OPENING.md`. Visitor ID stays as built (decision card "Number and card photo,
as today", 5 Dec 2026; Prima Home DEC-035/036): number and card picture sealed, last 4 shown (rule SITE-GATE).

## Button rules on every screen (Fauzan, 5 Dec 2026)

"Now do night build. I agree with all you propose." The ten changes of the button research are built, source only, no
module (`docs/BUTTON_RULES.md`): `?` and one `•••` screen menu instead of five toolbar links; reason before the decision
buttons, yes solid and no plain; one solid button per group, end/remove in red; a greyed button explains itself when
pressed; Close for a form, Send back (Kembalikan) and Reject (Tolak) for decisions; one named sheet before a step that
cannot be undone and a review sheet before money (`apps/web/src/button-rules.ts`, opt out with `data-no-confirm`), Undo
for 8 seconds after Remove; more than five tabs are a section menu on a phone; card rows with one Open button open on a
tap; zero tiles fold into "Semua baik". Browser checks pressing a final or money button must then press
`[data-confirm-go]`.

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
