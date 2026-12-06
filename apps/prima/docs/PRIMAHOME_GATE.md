# Prima Home gate records (piece 03)

Source: `docs/prima-home/03-gate-record-changes.md` (PR 272); Master Plan V3 Part 4.1 and 4.8 items 3 to 8; DEC-035,
DEC-036, DEC-041; L-013. Fauzan, 5 Dec 2026: "Go". Source only. Nothing is deployed, migrated or switched on.

## What changes

- **Gate entry, Prima Home part.** At a site whose Prima Home tie is active and whose screens are on (02), the device
  may send `home` with the gate entry: unit, pass or walk-in request, the household's answer, everyone in the vehicle
  (B33; adults with ID kind and last 4, children under the adult), time allowed (B35), visit kind and how the pass was
  checked. It is written once at entry. Only `peopleCountOut` is added with the exit; a different count is flagged
  `PEOPLE_COUNT_DIFFERS`, never blocked. Each adult companion's full number goes in the same sealed bundle
  (`companion_ids`), else `FULL_ID_NOT_SEALED`.
- **No ID** only when the resident came to the gate and signed (DEC-041): flag `NO_ID_RESIDENT_RECEIVED` and a photo of
  the signature. Police, Bomba and ambulance (`official_emergency`) are recorded as they pass, never delayed:
  `EMERGENCY_SERVICE`, no ID or photo needed. A household "no" cannot become an entry: it is a refusal.
- New flags: `NO_ID_RESIDENT_RECEIVED`, `PEOPLE_COUNT_DIFFERS`, `OVERSTAY` (set by 04), `PASS_NAME_MISMATCH`,
  `PATTERN_FLAG` (with `patterns`, B36), `EMERGENCY_SERVICE`. Flags only grow, and in the database only by
  `PEOPLE_COUNT_DIFFERS` or `OVERSTAY`.
- **Refused entry** (`GateRefusal`, W2.17): its own write-once record, never a gate entry; kept as long as gate entries;
  sent to Prima Home as `gate.refused` without the guard. A face or name mismatch goes on the OM's Home list at once
  until the OM marks it seen.
- **Unknown exit** (`GateInsideCheck`, W2.16): the patrol records `left_unseen`, `staying`, `not_found` or `unknown`
  for an entry still inside. The entry keeps `outAt` empty; the device list shows the outcome as its own state. Sent as
  `gate.inside_checked`.
- **Keep period per site** (L-013): the PDPA officer or the Chief of Staff sets 2 to 7 years with a reason (Sites > site
  > Gate records); each change is kept in its history. `keepUntil` uses the site's value when a record is saved;
  saved records keep theirs. Prima Home sites default to 7 (rule PRIMAHOME-GATE `keepYearsHome`). One period for both
  systems is still open (L-013). The daily purge now also takes records past their own `keepUntil`, and refused entries;
  the 2-year delete lock stays.
- **Photos.** Gate, refusal and signature photos are evidence photos (ids and SHA-256 on the record), which leave the
  database for the file store when `FILE_STORE=azure-blob` (as today). Prima Home gets a face photo only through a
  signed link valid 10 minutes, only for an estate the calling key serves and a site tied to it on the day the photo was
  taken. Never the ID card picture: that is only in the sealed bundle.
- **Still-inside index.** `gate_entries_inside` (company, site, where no exit) serves the device's still-inside list;
  `gate_entries_site_received` serves the daily gate check (W2.18).

## Link contract addition (to fold into `docs/prima-home/01-link-contract.md`)

| Route | Body | Answer |
| --- | --- | --- |
| `POST /api/integrations/primahome/v1/photo-link` (signed v2) | `{ "photoRef": "ps-photo:<id>", "estateId" }` | `{ "url", "expiresAt" }`, 404 if not allowed |
| `GET <url>` (no headers; the link carries key, estate, expiry and an HMAC with the calling key's secret) | | the JPEG or PNG, `Cache-Control: private, no-store`; 404 when expired, changed or for another estate |

`photoRef` in `gate.refused` (and later `gate.entered`, `walkin.request`) is `ps-photo:<id>`.

## Module and rule

- `db/modules/gate-home-v1.sql` (after `site-log-lock-v1.sql`, not on the release list): `gate_refusals`,
  `gate_inside_checks`, `gate_keep_settings`, the two indexes, and the gate entry lock with the two additions above.
- Rule **PRIMAHOME-GATE** (Unverified): keepYearsHome 7, photoLinkMinutes 10, maxCompanions 20, maxPeople 60.

## Tests

- `packages/core/test/primahome-gate.test.ts` (memory): the home part and the exit count; bad counts, a household no and
  a site without screens refused; no ID with the resident's signature; emergency services; refusal sent without the
  guard and on the OM's list; inside check keeps no exit; keep period changes new records only; photo only for its
  estate.
- `apps/api/test/gate-home-pg.test.ts` (PostgreSQL 16 with RLS): the write-once triggers; refusal and inside check
  locks; keep period history; the still-inside query on 200,000 synthetic rows uses `gate_entries_inside` under the
  company wall; the photo link over HTTP (another estate, a changed link, a longer expiry and an unsigned call refused).

# Piece 04: gate screens on the site device

Source only (`docs/prima-home/04-gate-screens.md`; Fauzan, 5 Dec 2026 "Go"). Nothing is on until the site is tied to an
estate with its screens on (02) and module `gate-home-v1` is installed.

## What the device holds

`POST /api/device/primahome/sync` (site device session, its own site only; the spec's `/api/site-devices/primahome-sync`
would clash with the existing `api/site-devices/:op` route). It returns `{ on: false }` at a site without Prima Home,
else: passes valid from yesterday to `syncPassDays` ahead (highest revision; a `pass.cancelled` at or after the upsert
revokes it), QR keys, the unit roll with no-app, empty and away flags, standing rules, walk-in answers (the first one
stands, later ones listed but not used), call outcomes, consents, the site's gate settings, `passUses` (entries already
made on each pass), the still-inside list with overstays, and `cutOffDue`. Call-back phone numbers only on the main gate
device. No resident phone numbers and no resident names except the guest name on a pass.

The device keeps it encrypted with the outbox key (`loadHomeGate` in `apps/web/src/duty/offline.ts`) and re-reads it
every 10 seconds while open (W2.15). With no internet the last copy is used; passes are still checked on the device.

Inbound kinds applied from the inbox by `homeGateState` (`packages/core/src/primahome-gate.ts`): `pass.upserted`,
`pass.cancelled`, `walkin.answer`, `unit.rule`, `units.roll`, `passkeys.update`, `call.placed`, `consent.withdrawn`. A
payload missing what the gate needs is held `bad_payload`. Other kinds are still held `not_handled_yet` for 05 to 07.

## Screens (Device > duty screen > Gate (Prima Home))

- **Invited guest:** scan the QR with the phone camera (the browser's QR reader on Chrome for Android) or a handheld
  scanner, or type the 6-digit code (5 wrong codes lock the box for a minute), or find by unit or plate. The device runs
  gate-kit `checkPassAtGate`: signature, estate, rotating code, revision, cancelled, used up, valid hours. Green goes to
  the ID form; amber offers a walk-in; red offers Refuse entry. A device that cannot be sure (offline more than 12 hours
  or its clock 5 minutes off the server) turns green to amber and flags the entry `device_unsure`.
- **ID form** (the existing visitor form plus a Prima Home part): people count, each person in the vehicle with their ID
  (children under the adult), "No ID: the resident came to the gate" with the resident's signature on the screen,
  `handlingMs` from scan to In, and the pass name against the ID name.
- **Walk-in, rider, contractor:** unit, purpose, plate. "Ask unit" sends `walkin.request` with the visitor photo; the
  screen shows the wait and re-reads the answer every 3 seconds. After 60 seconds, or at once for a no-app unit, "Call
  the unit" sends `call.request` (Prima Home's masked call; the device never shows a number). No answer: the estate's
  rule (wait, turn back, lobby); turn back means Record refused entry. A rider to a unit with `let_riders_in` goes
  straight to In with 20 minutes allowed. A contractor uses the office's call-back list.
- **Police, Bomba or ambulance:** plate and PIN only, never delayed for ID; the OM sees it on Home.
- **Still inside:** time in, time allowed, overstay in red. Out asks for people going out (a different count is flagged)
  and, for goods, a goods-out pass or whom the guard called. After the cut-off hour each line has Patrol check.
- Refused entries and patrol checks go through the same encrypted outbox as gate entries (`gateRefuse`, `insideCheck`).
- A device that is not the site's main gate device shows the Gate read-only.

## Office (Sites > site > Prima Home gate)

The OM covering the site sets the no-ID rule, main gate device, walk-in wait, rider minutes, cut-off hour, no-answer rule
and the call-back list (each change added to the settings' history). The OM records the daily gate check (yesterday's
in, out and refused against barrier openings keyed in from the camera) and the weekly spot check of 20 sampled entries
(photo, ID, answer, time out). Both are written once.

## Rules

**HOME-GATE** and **HOME-GATE-PATTERNS** in `packages/core/src/rules.ts`, both Unverified. Pattern flags run when an entry
is saved (one ID under different names, one plate with different drivers, one person to 3 or more units in 7 days, 10
or more invites from a unit in a day, a visit to an empty or away unit, 00:00 to 05:00, a pass shown twice). The nightly
sweep over past entries is not built yet.

## Tests and checks

- `packages/core/test/primahome-gate-screens.test.ts` (memory): sync and revisions; bad payloads held; cancelled, used-up
  and other-unit passes refused online, kept and flagged when sent late; walk-in first answer and expiry; call; rider
  rule and overstay; goods out; pattern flags; settings, main device and call-back list; day and spot checks.
- `apps/api/test/gate-screens-pg.test.ts` (PostgreSQL 16 with RLS): passes, keys and roll sent over the signed route
  reach the device; a used pass is refused; `gate.entered` carries no staff number; the walk-in yes stands over a later
  no; goods out is written once; settings history and gate checks cannot be changed.
- `scripts/primahome-gate-browser.cjs` (test version in Chromium at phone width, made-up estate switched on by
  localStorage `prima-demo-primahome`): an ordinary site has no Gate section; guest by QR; same pass again red; wrong and
  right typed code; Out with a different count; walk-in ask and call; refusal; rider rule; Bomba. Not yet tried on a
  real low-cost Android phone, so the 10-second quality bar is not measured.

# Piece 05: parcel desk (docs/prima-home/05)

Source only. Prima Home is master for parcel custody; the site device records what the guard did and passes it on as
`parcel.event`. Off with the rest of the link (`PRIMAHOME_LINK=on`, an active site tie with the screens on).

## What is kept

- Table `home_parcel_events` in `db/modules/primahome-link-v1.sql` (same module as piece 01, not on the release list):
  one write-once row per thing the guard did (received, collected, exception, correction, shift_count, returned,
  refused_rule, locked), RLS by company, no update, no delete before its keep date. The guard's name and staff number
  stay in this row only; `parcel.event` never carries them.
- `parcel.code` from Prima Home is saved in the inbox (bad payloads held `bad_payload`). The device gets only its salt
  and SHA-256 hash; the code is never stored or logged in clear.
- Photos (masked label, courier slip) are evidence photos linked by `homeParcelEventId` and reach Prima Home through the
  signed 10-minute photo link (piece 03).
- Rule **HOME-PARCEL** (Unverified): keep 12 months, 5 wrong tries, reminders at 24 and 72 hours, office after 7 days,
  a hand-over can be reopened within 12 hours, 12 shelves.
- The daily retention purge clears rows past their keep date.

## Screens (Device > duty screen > Gate (Prima Home) > Parcels)

- **Parcel in**: unit from the roll or "Unit not known", shelf, large and cold, and a photo of the label. The picture is
  masked on the device: everything is blurred except one box the guard drags over the unit and the name. Only the
  masked picture is kept or sent. A unit with the `no_parcels` rule shows the rule and records the courier turned back
  (`refused_rule`).
- **Hand over by code**: the unit, then the resident's 6-digit code, checked on the device against each parcel's hash,
  so it works offline. A wrong code does not show the shelf; after 5 wrong codes the unit's parcels are locked for the
  office (`locked`). Then who collected (resident, family, helper or other) and the name given. A parcel this device
  handed over leaves its shelf list at once, so a second hand-over is refused offline; if two devices both hand it
  over offline, the second is saved as an exception, never a second hand-over.
- **Reopen** a hand-over within 12 hours with a note (a correction; history is kept). After that it is a W3.4 report.
- **Problem** on a parcel on the shelf (an exception with a note).
- **Shift count**: every parcel on the shelf is marked here or missing; a missing one is on the OM's Home list at once.
- **Back to courier**: pick parcels (on the shelf or locked), the courier's name and a photo of the slip.

All steps go through the encrypted outbox (`parcel` job) with the guard's PIN, and are sent once when the line returns.
Route: `POST /api/device/parcel/:op` (in, collect, lock, correct, exception, count, return). The OM's Home shows missing,
locked and parcels left past 7 days.

## Tests and checks

- `packages/core/test/primahome-parcels.test.ts` (memory) and `apps/api/test/home-parcels-pg.test.ts` (PostgreSQL 16
  with RLS): intake, code match by intake id, hand-over, twice offline as an exception, lock, correction, count, return,
  no guard details in `parcel.event`, rows cannot be changed, other companies cannot read them.
- `scripts/primahome-gate-browser.cjs` (test version; the made-up Prima Home answers each intake with a code hash, code
  `246810`): masked label (the sender line is checked blurred), courier turned back for a `no_parcels` unit, wrong code
  hides the shelf, right code shows it, reopen, shift count with a missing parcel, five wrong codes lock, return with a
  slip photo. Not yet tried on a real phone camera.

# Piece 06: panic, duress, watch list, line-down and resident reports (docs/prima-home/06)

Source only. Off with the rest of the link (`PRIMAHOME_LINK=on`, an active site tie with the screens on). Nothing goes
to CMS until the OM ticks "panics also go to CMS" for the site (`homePanicToCms`, off by default). No second alarm
path: the panic rides the existing urgent site-device message, the existing case ladder and the `site_alarms` rows CMS
already reads.

## What is kept

- Table `home_panics` in `db/modules/primahome-link-v1.sql`: one row per panic with the five times (received,
  acknowledged, escalated, arrived, resolved), the steps and the outcome. Never deleted; its ids, unit, press time and
  received time never change; steps are only added. Table `home_device_seen`: when each site's gate device last synced
  and how many entries it had waiting.
- Table `guard_duress_pins` in `db/modules/gate-home-v1.sql`: one row per guard with only the salted hash of the duress
  PIN.
- Watch-list entries are the saved `watchlist.upserted` and `watchlist.ended` messages in the inbox (Prima Home stays
  master); the device gets plate, name, reason, last 4 and the ID salt and hash, never the number.
- Rule **HOME-PANIC** (Unverified): second ring at 30 s, OM (and CMS when on) at 60 s, cancel window 10 s, line-down
  after 10 minutes.

## What happens

- **`panic.raised`**, in one transaction: an urgent message to the site device (rings until a guard takes it with staff
  number and PIN), a P1 SOS case for the company (not for a test press), a `PANIC` alarm with source `prima-home` and
  the panic id when CMS is on (never for a test press), and `panic.progress` received. The same message twice is one
  panic. `panic.cancelled` within 10 seconds and before a guard took it stops the ring.
- **Panic watch** (`apps/api/src/primahome-sender.ts`, every 5 seconds as the link user): taken when the device
  message is taken; not taken at 30 s, the case moves to the patrol officer (`escalated`); at 60 s to the OM, and a note
  on the CMS alarm when on.
- **Guard steps** on the device (Gate (Prima Home) > Panic from a resident > Steps): on the way, arrived, help given,
  resolved (real or false, what was found, a photo). Each needs the guard's PIN, goes through the encrypted outbox with
  the guard's own time, and goes to Prima Home as `panic.progress` with the role only, never a name. A step sent twice
  is one step. The OM checks a resolved panic in Sites > site > Prima Home gate > Residents' panics (`checked`).
- **Duress (B40)**: a guard sets their own duress PIN with their PIN (Gate > Set my duress PIN). Typed instead of the PIN
  at any step, the device behaves as normal and saves the entry; the server opens a P1 case at the OM level and a
  `PANIC` alarm with source `site-device-duress` when CMS is on. Never shown on the device, never sent to Prima Home.
- **Watch list (W2.12)**: as the guard types, the device hashes the ID with each entry's salt and compares (offline too),
  and compares the plate; a match shows a red warning, a name match only a yellow one. On In, an ID match sends the
  entry id; the server flags `ID_ON_WATCH` and raises `VEHICLE_WATCH`. A plate match raises `VEHICLE_WATCH` as the
  site's own list does.
- **Line-down (W2.13)**: a gate device not synced for 10 minutes is on the OM's Home and, when CMS is on, a `LINK_LOST`
  alarm. `device.status` to Prima Home is piece 07.
- **`resident.report` (W4.11)**: a case for the OM (P2 for something suspicious, else P3) and `case.reply` received. The
  OM answers in the case (Answer the resident); a status change made elsewhere is sent too. No guard names.

Routes: `POST /api/device/panic/:id/:step`, `POST /api/device/duress-pin`, `GET /api/sites/:siteId/home-panics`,
`POST /api/home-panics/:id/check`, `POST /api/cases/:id/home-reply`; the sync answers `panics` and `watch`.

## Tests and checks

- `packages/core/test/primahome-panic.test.ts` (memory): panic flow, dedupe, escalation at 30 and 60 s, roles only,
  cancel window, test press, duress, watch list by hash, resident report and line-down.
- `apps/api/test/home-panic-pg.test.ts` (PostgreSQL 16 with RLS): panic, case and urgent message; steps; no staff number
  in `panic.progress`; the row cannot be changed or deleted; duress PIN stored as a hash and a duress entry opens a P1
  case; watch list reaches the device with hashes only; resident report answered; other companies see nothing.
- `scripts/primahome-gate-browser.cjs` (test version; the made-up Prima Home has a watch-listed plate `BAD6660` and
  licence `D6660001`, and test buttons for a resident's panic and report): ID and plate matches, panic shown, on the
  way, arrived, resolved with a note and photo, duress PIN saved. Not yet tried on a real phone; the 5-second ring and
  the CMS side are not measured.

# Piece 07: figures and the monthly report back to Prima Home

Spec: `docs/prima-home/07-figures-and-reports-back.md` (PR 272). Fauzan, 5 Dec 2026: "Proceed". Source only. Rule
HOME-FIGURES (Unverified: report link 7 days, incident summaries for cases closed in the last 7 days, patrol rounds sent
2 days back). Tables `home_figures` (write-once) and `home_reports` (site and month fixed; a sent report never changes;
never deleted) in module `db/modules/primahome-link-v1.sql`, not on the release list. No guard name, staff number or pay
goes out in any message here.

## What happens

- **`device.status`** every 5 minutes per site with its screens on (`feedsWatch` in `apps/api/src/primahome-sender.ts`,
  as the link user): deviceOnline (seen within the line-down minutes), lastSeenAt, lastSyncAt, queuedEntries. "Device
  on" and "figures fresh" stay separate facts.
- **Figures (J2)**: Sites > site > Prima Home gate > Figures. Prima suggests a day's or month's figures from its own
  records (roster shifts, clock-ins, patrol scans, closed cases; `packages/core/src/primahome-figures.ts`) and leaves out
  what it cannot count. The OM covering the site (or a director) changes them, picks the source (roster, clock, JA file,
  OM count) and approves; they go as `service.figures` with `checkedByRole: "om"`. A figure left blank is not sent, so
  Prima Home shows Unknown, never 0. Approving the same period again is a correction: it needs a reason and goes with a
  higher revision.
- **Monthly report (J3)**: from the 1st the link job drafts last month's report for each tied site (figures sent, gate
  daily and spot checks, cases, residents' panics; no names). It waits on the OM's Home ("Semak laporan keselamatan")
  until the OM checks it, with an optional note; only then `report.monthly` goes with the summary lines and `fileRef`, an
  absolute link to `GET /api/integrations/primahome/v1/report/:id` signed with the estate's in-key secret and good for
  7 days (from `SHARE_LINK_BASE`; null when that is not set, the lines still go). The page is plain HTML with a strict
  content policy and 404s on any bad or expired signature.
- **Later feeds, per site, off by default** (Prima Home gate settings, "Send to Prima Home"): `duty.coverage` for
  yesterday from published shifts and clock-ins (counts per shift only), `patrol.rounds` for two days back as one
  whole-site figure (complete rounds, the fewest scans at any checkpoint; never live, never by checkpoint), `incident.summary` for each case closed in the last 7 days (reference, date, kind,
  severity, status). Each subject is sent once.
- **Inbound**: `complaint.service` lands on the site's client account as a complaint `via: portal` (Prima Home);
  `guarding.change_request` lands as an open client request the OM and company see (more guards, schedule, temporary),
  and revision 2 with `withdrawn: true` closes it as declined. Both are held `no_client_account` when the site has no
  live client account. These two have no site switch: they arrive only when Prima Home sends them.

New outbound kinds `duty.coverage`, `patrol.rounds`, `incident.summary` (payloads above) are added to
`docs/prima-home/01-link-contract.md`.

Routes: `GET /api/sites/:siteId/home-figures?kind=day|month&from=`, `POST /api/sites/:siteId/home-figures`,
`POST /api/home-reports/:id/send`, `GET /api/integrations/primahome/v1/report/:id` (signed link only).

## Tests and checks

- `packages/core/test/primahome-figures.test.ts` (memory): suggestion leaves out unknowns, correction needs a reason,
  report waits for the OM, feeds off by default, no names in any payload.
- `apps/api/test/home-figures-pg.test.ts` (PostgreSQL 16 with RLS): figures sent once then corrected with revision 2,
  rows cannot change or be deleted; the sweep drafts one report a month; the OM's check sends it and the signed link
  opens the page while a forged signature gets 404; a sent report cannot change; a complaint and a change request land
  on the client account and the withdrawal closes it; another company sees nothing.
- Browser: not yet run for the Figures panel. No real Prima Home has received these messages.

# Piece 08: site phone and production for the first site

Spec: `docs/prima-home/08-site-device-and-production.md` (PR 272). Fauzan, 5 Dec 2026: "Proceed". Source only: there is
no production environment, and nothing here creates one, installs a module, sets a secret or switches anything on. The
runbook is `ops/production/README.md`.

- **Production module list** `ops/production/modules.json`: the release list, then `site-log-lock-v1`,
  `site-device-links-v1`, `primahome-link-v1`, `gate-home-v1`, each pinned by sha256. A test fails if a Prima Home doc
  names a module the list leaves out.
- **Production install** `infra/production-install.sh` runs `ops/production/install.cjs execute INSTALL_PRODUCTION` once
  as the production setup job, after a person types the site's name: the reviewed staging steps (owner handover to
  `prima_owner`, the release list, the module runs record, owner sign-in closed) against a `psql-prima-prod-*` server
  only. Production starts at the current base (db-setup on a new database); any other base is refused, and staging's
  older-base upgrade is never run there. `infra/production-env.sh` reads `infra/production.env`. Every production script
  refuses unless `PRIMA_STAGE=production` and refuses staging names; the staging scripts refuse `PRIMA_STAGE=production`.
- **Go-live check** `infra/check-golive.sh --site <approved-site-id>` reads `GET /api/health/primahome-site/:siteId`
  (health key; as the Prima Home link user; read-only) and lists the link switch, tie with screens on, keys both ways,
  heartbeats both ways in the last 10 minutes, a phone signed in with its own key, a spare phone, the 1-hour and 24-hour
  offline drills, the spare-phone swap, a passed restore drill and the CMS switch (shown on or off). Any fail or unknown
  fails the check (`packages/core/src/primahome-golive.ts`).
- **Drills**: Sites > site > Prima Home gate > Go-live drills. The OM covering the site (or a director) records each
  drill as passed or failed with what was done and seen (`POST /api/sites/:siteId/gate-drill`); kept on the site's gate
  settings in gate-home-v1, no new table.
- **Staging list**: `primahome-link-v1` and `gate-home-v1` are now pinned on `ops/staging-catch-up/off-list.json` (held
  back by name in pieces 01 to 07 while they changed), so the staging run installs them, switching nothing on.

## Tests and checks

- `packages/core/test/primahome-golive.test.ts` (memory): every item pass only when all is well, stale or wrong-estate
  heartbeats fail, one phone fails the spare, unknown for anything not installed or not recorded, only the OM or a
  director records drills, only the link user reads the facts, and reading changes nothing.
- `apps/api/test/home-golive-pg.test.ts` (PostgreSQL 16 with RLS): 404 without the health key or for an unknown site;
  items move to pass as a signed heartbeat, two enrolled phones and a drill arrive; the out heartbeat is not pass with
  no Prima Home; reading writes nothing.
- `ops/production/install.test.cjs`: refusals (no stage, staging server, wrong confirmation, staging names), the module
  list against the docs and the README, and the staging scripts refusing production.
- `ops/production/install.pg.test.cjs` (fresh disposable PostgreSQL 16): a new production database at the current base;
  handover, release list and the four modules as the restricted owner; the API's release check passes; a second run
  changes nothing. `ops/staging-catch-up/catch-up.pg.test.cjs` also passes with the two modules pinned.
- Not done: no browser check of the drills panel (the browser script drives the guard phone only); nothing has run
  against Azure.

# Piece 09: Build 2 link additions 14 to 23 (estate life)

Prima Home's Build 2 asked for ten additions (`/mnt/project-files/prima-i-app/link-contract-additions.md`, folded into
`docs/prima-home/01-link-contract.md`). Source only; module `primahome-link-v1` gains one table.

## What happens

- **Extra jobs (M9)**: the roll's `guardDuties` lists the jobs the OM agreed (`returns`, `lobby_food`, `lost_found`,
  `parking`, `facility_checkin`). A message for a job not on the list is held `duty_not_agreed` (the OM or IT applies
  it again from the held list once agreed); the device shows and the server accepts only agreed jobs. The fire roll
  call is always there.
- **Device: Gate (Prima Home) > Estate** (`apps/web/src/views/PrimaHomeEstate.tsx`): facility check-in, courier returns
  (left at the guardhouse; handed to the courier only when the code matches Prima Home's hash on the device; the code is
  never sent or kept), food at the lobby, the fire roll call (ask, then mark units safe, needs help or no answer at the
  assembly point; guards never go into an unsafe area), a wrongly parked car (photo; clamping is the office's, by
  by-law) and lost and found (found with a photo, handed in, handed back with the signed name). Each step has staff
  number and PIN, goes through the encrypted outbox (job kind `estate`), is saved once by its device reference
  (`POST /api/device/estate/:op`) and is sent without the guard.
- **Roll call**: `rollcall.started` rings the device as an urgent message (origin `home_estate`); the status lists units
  that may need help for Bomba.
- **Repair emergency (14)**: `resident.report` kind `repair_emergency` opens a P2 case for the OM and an urgent device
  message: tell the office, keep people away, do not repair.
- **Gates and bays (21)**: `gate.entered` carries the gate or lobby and the visitor bay the device chose. In a landed
  estate (`landed` set) entry is never refused: the server refuses `gateRefuse`.
- **Thanks (22)**: `guard.thanks` goes on the record of the guard clocked in at that time (or none); office staff see it
  in Sites > site > Prima Home gate > Thanks from residents (`GET /api/sites/:siteId/home-thanks`). A thanks is never
  deleted.
- **Guarding answer (23)**: a change request gets `guarding.answer` `in_review` on arrival and `agreed` or `declined`
  when operations closes the client request. Kinds `report_query` and `other` and the request's own `ref` are kept.
- **Records**: table `home_estate_events` (write-once, company wall, IT link watch; deleted only by the clean-up job
  after 12 months, rule HOME-ESTATE, Unverified). The clean-up job counts them.
- **Gate kit**: `packages/core/src/gate-kit` recopied from prima-i-app `3760ae3` (adds `voice.ts`; vectors unchanged).

## Tests and checks

- `packages/core/test/primahome-estate.test.ts` (memory, 10 tests): the roll's parts, held `duty_not_agreed` and the
  refused step, booking check-in once, returns only on the code, food, parking and lost and found with photo
  references only and no forbidden keys, the roll call from ask to end, the repair emergency, thanks on the guard on
  duty, the guarding answer, and no refusal in a landed estate.
- `apps/api/test/home-estate-pg.test.ts` (PostgreSQL 16 with RLS, 3 tests): steps under the wall over the signed link,
  write-once and keep-date triggers, the op check, the roll call message, a nameless thanks kept, and the company wall.
- Not done: no browser check of the Estate screens yet; no real-phone test.

# Piece 10: Build 4 link additions 25 to 30 (tasks, children, gate hardware, face check, CMS events)

Prima Home's Build 4 asked for six message groups (`/mnt/project-files/prima-i-app/link-contract-additions.md`, folded
into `docs/prima-home/01-link-contract.md`). Source only; no new table (the op check of `home_estate_events` in module
`primahome-link-v1` takes three more steps). Rule HOME-CARE (Unverified).

## What happens

- **Guard tasks (25)**: `guard.task` (holiday watch, elderly check-in, knock, walk me home) is kept when its job is on
  the roll's `guardDuties` (`holiday_watch`, `elderly_check` for check-ins and knocks, `escort`), else held
  `duty_not_agreed`. A knock or an escort rings the device once per task. Device: Estate > Tasks for residents; the
  guard sends the steps the task allows (seen, done, finding, no answer, answered, met, home), a note for something found
  or no answer, and a photo for a holiday watch pass. Sent as `task.result` (urgent), roles only. A cancelled task leaves
  the device.
- **Children (26)**: `units.roll` `children` (first name, unit, until) shows only while `child_alone` is agreed. Estate
  > Children who may not leave alone: kept at the guardhouse, parent came, parent allowed by phone, or left; sent as
  `child.stopped` (urgent). The guard never holds a child by force.
- **Gate hardware (27)**: `units.roll` `access` and `autoPlates` are read; with nothing said every route is off and the
  device still checks passes. An agreed plate typed at the gate shows "resident's car, plate entry agreed". A resident's
  one-minute phone key (a PH1 QR whose pass id starts `rk-`) is read by the pass reader and shown as good or expired, with
  no visitor record. With `gateCheckIn` off the device says the estate's own gate system checks passes.
  `hardware.status` every 5 minutes, where the OM switched it on (feed `hardwareStatus`): the site's CCTV recorders and
  alarm panel as CMS last saw them (body cameras and unknown states left out) and the site device (offline after 10
  minutes).
- **Clips (28)**: as built in piece 10, no `gate.clip` was sent and `clip-link` always answered 404. Piece 11 replaces
  this (below).
- **Face check (29)**: where `access.faceMatch` is on, a visitor still inside who came in within the hour has a Face
  check button; the guard compares the face with the ID photo and sends `gate.face_check` (same person, not the same,
  not sure) once per entry. Only the result leaves Prima Secure; the guard decides at the gate.
- **CMS events (30)**: where the OM switched feed `cmsEvents` on, each CMS alarm a CMS operator acknowledged in the last
  7 days (and since the tie) is sent once as `cms.event` (kind, camera or sensor name, times, steps with role words only;
  never the operator, the guard, notes or the CMS summary text), and once more when it closes (`closed: true`).
  `cms.summary` is kept only for an event this side sent, else held `unknown_cms_event`; office staff read it in Sites >
  site > Prima Home gate > CMS event summaries (`GET /api/sites/:siteId/home-cms-summaries`). It is a record and changes
  nothing.
- **Never-send guard**: `by` stays forbidden except as a role word inside `steps` (cms, guard, patrol, om, police,
  system).
- Every kind in the contract now has a handler, so `not_handled_yet` comes only from a kind added later.

## Tests and checks

- `packages/core/test/primahome-build4.test.ts` (memory, 7 tests): the roll's children, access and plates; tasks held
  when not agreed, the knock rung once, steps checked and sent urgent without the guard; the holiday watch photo and a
  cancelled task; the child stop; the face check once, within the hour, only when on; hardware and CMS feeds only when
  switched on, no names, sent again on close; the summary kept only for a sent event.
- `apps/api/test/home-estate-pg.test.ts` (PostgreSQL 16 with RLS, now 4 tests): a task step and a child stop under the
  wall over the signed link, urgent and without the staff number; `clip-link` 404 when signed, 401 when not.
- `scripts/primahome-gate-browser.cjs`: the test estate now has two tasks, a child and face check and phone keys on;
  the script answers the knock, passes the holiday watch with a photo, keeps the child at the guardhouse, and sends a face
  check when a visitor came in during the last hour.
- Not done: real-phone test; a real reader or barrier reading phone keys.

# Piece 11: camera clips for Prima Home (link additions 31 to 33)

Fauzan, 5 Dec 2026, asked where camera clips are kept: "Yes. Store for 6 month", to the recommendation that full
recordings stay on each site's recorder, CMS exports a short clip on an incident or a disputed entry, and the clip is
stored in Prima Home's file store (AWS Malaysia) for 6 months, longer only while a case holds it. This replaces the
"no clip, always 404" answer of piece 10 for sites tied to Prima Home. Other sites are unchanged: CMS keeps its clips and
Prima Secure is told only that one is held there (owner rule of 5 Nov 2026). Source only. Tables `cms_clips` and
`cms_clip_parts` in module `primahome-link-v1` (off the release list). Rules CLIP-KEEP (Policy, 6 months) and CMS-CLIPS
(Unverified: 120 seconds, 25 MB, parts of 1 MB, 14 relay days, 10-minute link).

## What happens

- **At CMS** (`apps/cms/src/clips.ts`, dashboard section "Camera clips for Prima Home", shown only when the Prima link
  is set): the operator exports a window of at most 120 seconds for a Prima Home request, a gate entry or a CMS event,
  with a reason. The CMS server fetches it from the recorder (the event's own clip link, else `CMS_RECORDER_CLIP_URL`
  with `{device}`, `{from}`, `{to}`; `CMS_RECORDER_AUTH` goes only to that address), checks it is an MP4 or WebM of at
  most 25 MB, and sends it in signed parts of 1 MB to `POST /api/integrations/cms/v1/clips` (under the 3 MB body limit).
  A part that drops is tried again; Prima Secure keeps each part once. CMS keeps no copy. The recorder address and its
  format are TO CHECK against the real recorders.
- **Requests**: Prima Home sends `clip.request` (32) for a gate entry, a CMS event or a time and place, with a reason
  word; one naming a gate entry or event this side does not have is held `unknown_gate_ref` / `unknown_cms_event`. The
  CMS desk pulls open requests (`POST /api/integrations/cms/v1/clip-requests`) every minute and answers with a clip
  (Use) or with no clip and why (`POST .../clip-none`: not recorded, recorder offline, overwritten, no camera, other).
- **At Prima Secure**: only for a site with an active tie and its screens on; a gate entry must be a Prima Home entry of
  that estate, an event a CMS alarm at that site. When every part is in, the whole is checked (size, SHA-256, a real
  MP4/WebM); a clip that fails is refused and its bytes emptied. A good one goes to Prima Home as `gate.clip` (28) for a
  gate entry, else `cms.clip` (31): clipRef, eventId or requestId, from, to, seconds. A "no clip" answer is `cms.clip`
  with `clipRef: null` and `noneReason`. The operator's name and words stay in Prima Secure.
- **Prima Home fetches and stores**: `clip-link` now answers `{ url, expiresAt }` for a clip sent to that estate; the
  `GET .../clip/:id` link lasts 10 minutes (HMAC `ps-clip-v1` with the calling key's secret) and answers the video with
  `Cache-Control: private, no-store`. Prima Home stores it in its own file store for 6 months and answers `clip.stored`
  (33) with its keep date; Prima Secure then empties its parts and the link answers 404. Bytes not stored within 14
  days are no longer served.
- **Records**: each export or "no clip" answer is a `cms_clips` row kept 6 months (CLIP-KEEP); its site, estate,
  references, hash and who exported it never change (database trigger). A part's bytes can only be emptied. The daily
  clean-up (`purge-retention`) deletes emptied parts and parts older than 14 days, and records after their keep date
  unless a legal hold names them. Office staff see Sites > site > Prima Home gate > Camera clips for Prima Home
  (`GET /api/sites/:siteId/home-clips`): status, reason, who exported, and open requests; never the video.

## Tests and checks

- `packages/core/test/cms-clips.test.ts` (memory, 6 tests): part checks and keep date; a three-part clip with a repeated
  part, `gate.clip` with no operator or reason, served whole to its estate only; `clip.stored` empties the bytes; a bad
  hash or a non-video refused; nothing after 14 days; an untied site, a non-Prima Home entry and the wrong user refused;
  requests listed, answered with a clip and with no clip, withdrawn requests dropped; `cms.clip` for a CMS event.
- `apps/cms/test/clips.test.ts` (4 tests): the ask and recorder address, signed parts joining back to the same bytes with
  a dropped part retried, a login page and a dead recorder refused, the desk routes signed-in only and off without the
  Prima link.
- `apps/api/test/cms-clips-pg.test.ts` (PostgreSQL 16 with RLS, 3 tests): signed CMS parts (401 unsigned), `gate.clip`,
  `clip-link` and the video over the signed link (404 when tampered), `clip.stored` empties the parts, the triggers refuse
  refilling a part, changing a clip's hash or deleting a record before its date; requests and "no clip" over the feed;
  the wall between companies; the clean-up counts the emptied parts.
- Not done: a real recorder export at a site; Prima Home's side (storing the clip and sending `clip.stored`).
