# Finish-everything rounds (2 Dec 2026): owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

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
