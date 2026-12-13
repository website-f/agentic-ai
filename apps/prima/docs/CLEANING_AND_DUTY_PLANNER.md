# Cleaning planner, site stock and fittings, guard duty plans

Status: draft PR only. Nothing here is merged, migrated or deployed. All names in the demo are synthetic.

Owner requests (Fauzan, 4 Nov 2026):

- OMs who manage or monitor cleaning get a daily roster and a minute-by-minute plan for every cleaner and supervisor, built from the client's scope.
- The OM uploads the site map and the size of each area.
- Gov Ops (OGM) monitors cleaning.
- Supplies and equipment are planned and monitored, with no over-use and no under-giving.
- Supervisors and cleaners do not sign in yet. The OM uploads the supervisor's time-marked photos, and an ordinary photo is not accepted.
- The OM who covers the site publishes. The company manager can only view.
- Guards and patrolling officers get the same kind of planner. Their work runs in the JA app or another app; Prima publishes the plan, and that app sends back a monthly report. Replaced on 3 Dec 2026: the work runs in Prima at every site (next section).
- Inventory monitors every site, including guard uniforms.
- Site fittings (chairs, tables, fans, guard post, CCTV) are planned and monitored.
- At contract end everything is taken back. The exceptions are items the contract hands over and items management decides to give. Management means the COO or CEO, confirmed by Fauzan on 4 Nov 2026.

## Guard duties run in Prima at every site (Fauzan, 3 Dec 2026)

"Do we have working minutes to minutes schedule or planner for guard"; "Yes" to building it from the new roster and
showing it on the guard's phone; "Work run in prima need to be ready. As we gind pilot sites for prima"; "Make it at
all sites not just pilot". Rule OPS-DUTY-RUN (Policy; minute numbers confirmed by Fauzan, 4 Dec 2026). No per-site switch.

- **From the monthly roster.** When a site has a published monthly roster (Guard roster, Part O) for the month, the
  duty plan is made from its duty days and their own start and end times (any length, a 19-hour duty included). A
  site with no published roster for the month keeps the older shift list. The screen says which one it used.
- **Breaks from the roster.** With the client's written break permission, the roster's break plan replaces the
  planner's own meals: the shift's break minutes in pieces no longer than the plan allows, marked paid or unpaid
  (IKEA: paid), and two guards on one post never on break at once.
- **On the guard's phone.** Signed in with face and PIN, the guard sees My duties: what is due now and next, and how
  many are done or missed. Each duty is marked Done, or Not done with a reason, from 10 minutes before it starts to
  2 hours after it ends; after 15 minutes past its end the mark is late. A mark is written once and never changed.
  Only the guard named on the duty can mark it.
- **The OM sees how it went.** The published plan shows each duty as done, done late, not done (with the reason),
  missed, due now or to come, with totals.
- **Publishing again** (for example after a roster change) keeps every duty a guard already marked; that guard's new
  plan starts after their last marked duty.
- The guard phone also counts duty days on the published monthly roster as on duty, for the on-duty location.
- Needs module `db/modules/duty-marks-v1.sql` after `cleaning-ops-v1` (not on the release list; last on the staging
  catch-up list). Before it the plan and the phone list work and a mark is refused with "not switched on yet". The
  monthly roster part needs `guard-roster-v1`; without it the plan uses the shift list.
- Code: `packages/core/src/security-plan.ts` (`publishedRosterShifts`, `dutyRunState`, `dutyMarkWindow`, `myDuties`,
  `markDuty`), `packages/core/src/guard-phone.ts` (`myDuties`, `markDuty`), routes `GET /api/guard-phone/me/duties`
  and `POST /api/guard-phone/me/duties/mark`, screens `apps/web/src/views/SitePlans.tsx` and `GuardPhone.tsx`.
  Tests: `packages/core/test/duty-run.test.ts`, `apps/api/test/duty-marks-pg.test.ts`.

## Security, cleaning or both at each site (Fauzan, 12 Dec 2026)

"Om usually monitor both in its area. Some is security sites, some is cleaner services sites." Each site carries what we
provide there: security, cleaning or both (`Site.services`, read through `siteServices()` in
`packages/core/src/site-services.ts`). A site with nothing set is security only, as every site was before.

- The OM or Regional OM over the site (the people who set its patrol time) changes it on Sites, with the contract or
  client letter as the reason; it is audited (`site.services`).
- Guard screens (Roster, Monthly roster builder, Guard duty plans) list only sites with security. Cleaning plans offers
  to start only on sites with cleaning, and the server refuses a new cleaning set-up on any other site.
- A site cannot become cleaning only while guard shifts are still on its roster from today on, and a site with a
  cleaning set-up cannot drop cleaning.
- Stored inside the site record (JSON), so no database module is needed.

## My area today (Fauzan, 12 Dec 2026)

One board (menu: Operations, My area today; first screens for operations staff) with every site the person covers or
monitors, in every company: for sites with guards, today's shifts (on duty, no-show, late, unfilled) and the guard duty
plan (published or not; done, late, not done, missed); for sites with cleaning, the day's cleaning plan (set up or not,
draft or published, done, missed, to redo, jobs not covered, stock flags, client slips waiting). Sites that need the OM
come first; filters show Need you, All, Guards or Cleaning. Each row opens that site's guard plan or cleaning plan.
Read only (`PrimaService.areaToday`, `GET /api/area/today`, `apps/web/src/views/AreaToday.tsx`). Access follows the
cleaning and duty plan rule above; guards, site phones and supervisors are refused. No database module.

## Not needed today (Fauzan, 4 Nov 2026)

A planned job may not be needed on the day, for example the drains are already clean. The OM marks that job **Not needed today** with the supervisor's reason and a time-stamp photo of the area. The rule allows this only on today's planned work, never on a job already done. The rest of the day is planned again at once from the current time: the freed time goes to other due work, and every done, checked and missed record is kept. The monthly report counts these jobs separately from missed work.

## Client slips and the monthly acknowledgement (Fauzan, 4 Nov 2026)

- **Cleaning slip.** Some jobs need the client's signed slip saying the work was done properly, for example the school's slip for grass cutting. The OM ticks "Client slip needed" on those areas. The KPM template ticks grass cutting and hedges. The OM uploads the slip (photo or scan, JPEG, PNG or PDF, under 2 MB, each file used once) under **Client slips**. With it the OM records who signed, the days of work covered, whether the client accepted the work, and the comment copied from the slip. A slip that does not accept the work needs the comment and what will be done. Those days stay open until the work is redone and a new slip is signed. The board shows how many work days are waiting for a slip; the monthly report lists every slip with its comment.
- **Every client, every month.** For all operations (guards and cleaning), the OM or the company uploads the client's signed acknowledgement of the month's work (a slip or the signed paper) by the 10th after the month closes. The upload records who signed, the date, whether the client was satisfied, and the client's comment on the work. If the slip has no comment, the OM writes "No comment written". A complaint needs what will be done. The client board flags a missing acknowledgement as "to upload" up to the 10th and in red after it, and flags a complaint. This sits beside the existing invoice proof (by hand, by email and the client's system).

## Guard contract terms (from the KPM SST Fauzan shared, 4 Nov 2026)

The OM enters each guarded site's terms on the guard duty screen: contract reference, rate per guard-hour (KHS), the shifts and guards each needs, the least number of guard tour points, how often the patrolling officer must visit, and when the daily report is due. "Use the KPM school contract" fills two 12-hour shifts (08:00 to 20:00 and 20:00 to 08:00), 4 points, a weekly visit and a report by 09:00. Nothing is filled for the rate; the OM enters it from the contract.

- The plan checks the roster against the terms for each shift and shows the deduction a gap would bring: KHS × guards missing × hours (Jadual 6 item 1). It also shows the month's price (KHS × guard-hours a day × 30.5) and the cost of one missed clocking (20% × KHS). For the shared contract that is RM12.61 per guard-hour, RM9,230.52 a month per premise, and RM2.52 per missed clocking.
- The plan warns when the site has fewer guard tour points than the contract needs. When one guard works a shift alone, it reminds the OM that patrol frequency is agreed with the premise administrator. Rounds say to visit the points in a different order each time, because the contract asks for a random pattern. The day shift gets a "daily report for the premise administrator" task.
- On the officer route, a site whose contract visit is due (for example weekly) goes first. If it does not fit in the officer's hours, the route says so.
- Fittings: "Add KPM guard equipment" adds the contract's list: guard tour points, the device, walkie-talkies (none for a lone guard), baton, whistle, raincoat, torch, first aid kit and the emergency numbers board.
- The monthly return (version 2) also asks for each checkpoint tap, guards present against the contract, the daily report hand-over time, guard tour system downtime with the fallback used, and equipment fault and fix times.
- **Our rules apply; clashes are flagged** (Fauzan, 4 Nov 2026: "Follow our ruling. Then flag if contract and our rule collide"). The terms also hold what the contract says about the guards: oldest age, CSG within N months, KDN vetting within N working days, urine test within N days, Malaysians only, and the most related guards. "KPM contract rules" fills 65, 6 months, 60 working days, 14 days, Malaysians only and 2. The screen lists every point where the contract and our rules differ and what it means at the site. Rostered guards who meet our rules but break the contract's (for example a Nepali guard on a Malaysians-only contract, or no CSG 6 months after joining) are flagged on the plan, never blocked.
- The deduction list (Lampiran A3) is shown on the screen as an estimate only; the client decides the deduction.

## Who can do what (enforced in `packages/core/src/cleaning-service.ts`)

| Person | Cleaning plans | Site stock and fittings | Guard duty plans |
|---|---|---|---|
| OM / Regional OM (sites they cover) | Set up, map, plan, publish, record | Record fittings, stock and take back | Publish post plans and officer routes |
| OGM (Gov Ops) | Monitors every cleaning site; manages the government sites it covers | Sees all | Same as cleaning |
| Operations Director, COO, group leaders, ACT head | View | View | View |
| Procurement and Inventory | View | View all sites, including guard uniforms | – |
| Company manager, admin executives | View their own company | – | View |
| COO / CEO (or group director) | – | Approve giving an item at contract end, with a reason | – |

## Rules (Fauzan's answers, 4 Nov 2026)

| Rule | Value | Where |
|---|---|---|
| CLEAN-RATES | Approved. Default work rate per person per hour, e.g. toilets 10 cubicles, sweep 400 m², mop 250 m², grass cut 300 m², hedge 40 m, drains 60 m. The OM can override each area. | `CLEANING_DEFAULT_RATE` |
| Planner timing | Approved as defaults: briefing 10 min, moving between areas 5 min, big jobs split into parts of up to 90 min, supervisor check 5 min, rounds every 120 min (15 min each), report 15 min, breaks taken in turns from 12:00. The OM can change each one per site ("Planner timings for this site"). | `CLEANING_RULES`, `CleaningSite.timings` |
| Deduction estimate | Monthly wage ÷ 30.5 × missing workers (KPM contract) | `CLEANING_RULES.deductionDays` |
| CLEAN-STOCK | Set by Fauzan: above 100% of budget is over-use; below 50% is under-use or under-giving. Reorder when stock covers fewer than 7 working days (proposed). Receiving less than was sent is a short delivery. | `CLEANING_STOCK_RULES` |
| CLEAN-PROOF | The photo must be under 700 KB and the map under 2 MB. The time the OM reads off the photo must be on the same day. It is compared with the camera time in the file, with a 10-minute tolerance. A photo can be used only once, anywhere. A photo without camera time (e.g. sent by WhatsApp) is accepted and labelled; the screen tells the OM to have supervisors send time-stamp photos by email. | `RULES.cleaningProof`, `cleaning-proof.ts` |
| SITE-KIT-CHECK | Approved. Each site's fittings are checked monthly; a check is due after 31 days | `SITE_KIT_CHECK_DAYS` |
| DUTY_RULES | Guard timings approved. Handover 10 min. First round 30 min into the shift, then every site's patrol interval. A 30-minute meal break after about half the shift. A log entry every 4 h. Officer visits take 45, 30 or 20 min by site risk, with driving at 40 km/h. Officer hours are flexible (day or night): the OM sets start, end and meal break per day; 08:00–17:00 is only the starting value. At most 14 hours; an end earlier than the start runs past midnight. | `security-plan.ts` |

## Monthly return from the JA app (or other app)

The specs are `CLEANING_MONTHLY_RETURN` (cleaning-service.ts) and `SECURITY_MONTHLY_RETURN` (security-plan.ts). Both screens show them as well.

The app reports against Prima's published task ids. For each task it gives done, checked, redo or missed, with the times. It also sends:

- Headcount: who was present and who was absent.
- The time-marked photo for each check.
- Stock counts and deliveries.
- For guards: rounds, clock times and meal breaks.
- For officers: visits with GPS and photos, plus any site not visited.

## Database module

The tables are `cleaning_sites`, `cleaning_days`, `cleaning_stock` (deliveries, stock checks and client slips), `site_kits`, `duty_plans` and `guard_terms`, in `db/modules/cleaning-ops-v1.sql`. Each has a company wall (RLS), and nothing can be deleted. The module is optional. Until it is applied through an authorized migration, reads come back empty and writes are refused with "not installed". The PostgreSQL test is `apps/api/test/cleaning-ops-pg.test.ts`.

## Installing the database module (prepared; run only with Fauzan's go-ahead)

Fauzan approved preparing this on 4 Nov 2026. Nothing has been run against staging or production.

1. Merge PR #69 first.
2. Check the file is the reviewed one: `sha256sum db/modules/cleaning-ops-v1.sql` must print `4209f5a718d6ec74e7ff39a1caad25873463c972a1467b8b2a952a337730ac05`.
3. Run it once inside one transaction as the migration owner, after the base schema: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f db/modules/cleaning-ops-v1.sql`. It is safe to run twice (it creates only what is missing) and changes no existing table.
4. Check: the API's cleaning screens stop saying "not installed"; `apps/api/test/cleaning-ops-pg.test.ts` shows the company wall and refusals.
5. Adding the module to the signed release list (`db/release-manifest.json` and the release catalog) is the release owner's step when the next release is assembled, the same as earlier modules.

Last local run: PostgreSQL 16, `cleaning-ops-pg.test.ts` passed (4 Nov 2026, with guard terms and a client slip).

## Site supplies requests and Min/Max (Part T, 13 Nov 2026)

A KBK site asks for supplies through the site supplies request ([SITE_SUPPLIES_REQUESTS.md](SITE_SUPPLIES_REQUESTS.md)).
The store's issue creates the site delivery and takes the stock off the store in the same step; the delivery line
carries the store item, the area and the condition at issue. Deliveries the OM records by hand stay "not from store".
Each site supply may have a Min and Max on hand (OM proposes, OGM approves); until set it shows "not set", and the
new flags are below Min and above Max. Site fittings may name the person responsible (T10).

## Not done / open


- Supervisors and cleaners have no sign-in (by decision). The OM records for them.
- There is no live link to the JA app yet. The return specs are what that app must send.
- Reorder at 7 days left is still a proposal; the other numbers are Fauzan's answers.
- The written spec for the JA team is not needed yet (Fauzan, 4 Nov 2026); the return lists are in the code and on the screens.
- A photo shrunk by WhatsApp loses its camera time. It is still accepted when the printed time is on the right day, but it is labelled "Camera time removed" so reviewers can see it.

## Deployment proposal (Fauzan, 30 Nov 2026, Shahirah's OPS 6)

Guard duty plans has a third view, Deployment proposal. The OM types the client's posts (guards on each shift), the
shifts, the days a week and the terms (price per guard-hour, guard tour points, officer visit, daily report, hours a day
to cover). Prima works out the guards on duty each day, the relief guards for the weekly rest day and about 10% for
leave and MC, the guard-hours and the month's price, and ticks each client term and our legal limits (no shift over 12
hours, one rest day a week, overtime at most 104 hours a month unless the Labour Department exempts). Our own cost of a
guard, when typed, shows the margin on the screen only. Download for the client gives a plain page to print or send,
with the client's terms only (our cost, margin and law lines stay on the screen). Values are rule DEPLOY-PROPOSAL (Unverified proposals). Nothing is saved and no roster
changes; publish the real duty plan from the roster as before.

### Site parameters: a realistic guard number (Fauzan, 1 Dec 2026)

"Perhaps there also have parameters included in deployment guards, so client has realistic in deploy amount of guards."
Each post has Site parameters (all optional): vehicles and visitors in the busiest hour, cameras watched live, the
patrol route in metres with its tour points and how often a round is due, and a two-person tick for cash, armed or
high-risk posts. Prima works out the guards the post needs on a shift (`sizePost` in
`packages/core/src/deployment-proposal.ts`), shows "Prima: N needed" with a Use button, and marks the post's line Not met
when the client's number is lower. Leaving guards on each shift empty takes Prima's number. A shift that runs into
22:00-06:00 with fewer than 2 guards on the premise is flagged (no lone guard at night). The client's page gains
"Why this many guards": each post's needed number, the planned number and the working-out in plain words. Values are
rule DEPLOY-SIZING (Unverified proposals): about 60 vehicles or 40 visitors an hour per guard, 32 cameras per guard,
walking 50 metres a minute plus 1 minute per tour point. Planning only: nothing is saved, no module.

### Premise survey: which posts the site needs (Fauzan, 1 Dec 2026)

Above the posts, the OM fills in the premise survey: premise type, risk, vehicle gates open 24 hours and by day, vehicles
and visitors in the busiest hour, pedestrian gates, lobbies or counters to man, cameras watched live, and the patrol
route (metres, tour points, a round every N minutes). Prima lists "Posts the premise needs" (`recommendPosts`): each
gate, lobby, control room and roving patrol with its guards, whether it runs every shift or on day shifts (shifts that
start 05:00 to 13:59), and why. A high-risk premise puts two guards together at the main gate and on patrol; from 8
guards on duty a shift supervisor is added. Use these posts fills the posts in with their site parameters and shifts.
Each post runs on the shifts ticked beside it. The tick "Guards meet the premise survey" compares each shift's needed
guards with the plan, and the client's page shows the premise, the posts it needs and why, and the guards on each shift.
Values are rule DEPLOY-SIZING (Unverified proposals). Planning only: nothing is saved, no module.
