# Operations (sites, guards, deployment, duties): owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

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

## Audit fixes from Shahirah's walkthrough (Fauzan, 1 Dec 2026)

"1. Proceed 2. Proceed 3. Proceed 4. Proceed 5. Read only names and staff number 6. Ok". Source only, no module
(`docs/AUDIT_FIXES_2026-12-01.md`): contract-end take-back goes to the OM for 7 days, then the OD or OGM, then the COO
after 14 days; the storekeeper counts what arrived and each missing item is explained, then recovered with proof or
written off by the COO (rule CLOSE-OUT); a missing client slip after the 10th is on the company manager's to-do by name
and the month's invoice waits for it or a COO go with a reason; sites heading over their man-hours or over without
approval are on the OD's or OGM's to-do and reach the COO from 3 days before pay; IT reads guard names and staff
numbers only, never a person's record.

## Guard duties run in Prima (Fauzan, 3 Dec 2026)

"Work run in prima need to be ready"; "Make it at all sites not just pilot" (replaces "work runs in JA" of 4 Nov for
guard duties). Guard duty plans are made from the published monthly roster (its duty times and, with the client's
permission, its break plan); a site with no published roster keeps the shift list. Each guard sees My duties on their
own phone and marks each duty done, or not done with a reason, once (rule OPS-DUTY-RUN, Policy; minutes confirmed 4 Dec 2026); the OM
sees done, late, not done and missed. Publishing again keeps marked duties. Needs module `db/modules/duty-marks-v1.sql`
after cleaning-ops-v1 (not on the release list; last on the staging catch-up list). `docs/CLEANING_AND_DUTY_PLANNER.md`.

## Arms trading switch (Fauzan, 7 Dec 2026)

"Arms trading can be off for now. Make sure the button can be turn on by cos." Arms trading and import stay off. The
CEO or the Chief of Staff (not the Deputy CoS) can switch it on or off on Arms control, with a reason that names an
approved, complete dealer licence; every switch is audited. The CoS sees only the switch, not arms detail
(`switchesArmsTrading` in `packages/core/src/access.ts`).

## Checkpoint tags: NFC or QR, set per point, read only at the point (Fauzan, 9 Dec 2026)

"Shared guard phone, need to have nfc reader or qr reader to read the nfc or qr tag when clocking. With location
tracker of they patroling."; "Make sure om or rom or ogm or od can set it in the system, the qr tag or nfc tag needed
per point per sites"; "Make sure we can make sure the nfc or qr only can be scan when in geotag location area". This
replaces the NFC-only rule of 24 Oct 2026 (rule OPS-CHECKPOINT-TAG, Policy; numbers proposed).

- The covering OM, the ROM, the OGM (government sites) or the Operations Director sets each site's points on Sites: name,
  tag code, NFC tag, QR code or either, the clock point, and an optional geotag taken by standing at the point
  (area 30 m, 10 to 300 m). A point is retired with a reason, never deleted. The company office still adds points by form.
- The shared phone reads the NFC tag (Android Chrome) or the QR code with the camera (every phone, iPhone included).
  A read is accepted only with the phone's location inside the point's geotag area, or the site's area where the point
  has none, with at most 30 m of the phone's own GPS error allowed. Outside, or with no location, it is refused.
- Where a site has a clock point, clock in and clock out on the shared phone need its tag read first.
- The QR code holds only the tag code (no link). Print it from the point on Sites.
- Web NFC does not work inside the Android guard app (WebView) or on iPhone; those use the QR code.
- Patrol round on the shared phone: the guard starts it with staff number and PIN, reads each point, and while it is
  open the phone sends its location once a minute (rule OPS-GUARD-PHONE). It is kept only while that guard is clocked in
  at the site and has the signed location consent, stored with the other guard readings (`guard_pings`, no new table)
  and deleted with them after the keep period. Only the OM, ROM, OGM or Operations Director covering the site sees the
  day's route map on Sites. JA Group app also tracks patrols; Prima's runs alongside, as guard pay does.
- Setting from the computer (Fauzan, 9 Dec 2026: "Can we use open source street map."; "So proper research and review in
  internet or github"; "Use osm free public server first"): the geotag is set by tapping the spot on an OpenStreetMap
  street map or by pasting GPS or a Google Maps or OpenStreetMap link; standing at the point with the phone still works.
  The map uses the free public OpenStreetMap tile server first, under its usage policy (light use, credit shown, no
  bulk download); if use grows, self-host tiles (Protomaps PMTiles in storage). The CMS all-day board keeps its own rule
  (an approved or self-hosted tile service, never the public server).
- Existing tags (Fauzan, 9 Dec 2026: "Can we just read any qr we already print to put it as point?"): a QR already
  printed, or an NFC tag already on the wall, can be scanned on Sites to become a point. A short code is kept as it is;
  any other QR content (a link, a sentence) is kept only as Q- and 16 characters of its SHA-256, so the content itself is
  not stored. An NFC tag with no text is known by its chip serial (NFC- and the serial).
- NFC writer (Fauzan, 9 Dec 2026: "Yes. Can we build nfc writer"): on Android Chrome the setter writes the point's code
  onto a blank NFC tag from Sites (Web NFC). The native guard app and iPhone need a plugin later (open source option:
  @capgo/capacitor-nfc, MPL-2.0); until then those write tags with any NFC writer app.

## Guard tour gaps against GuardsPro and TrackerHero (Fauzan, 10 Dec 2026)

"Now do research also what guard tour features are in guardtour pro, trackerhero", then "Then build everything needed, i
follow what you recommend, then merge when all tested and ready." Rule OPS-PATROL-IDLE (Policy; numbers proposed).

- Patrol alert: while a patrol round is open on the shared phone, the officer on the site and the OM, ROM, OGM or
  Operations Director covering it see a red alert when the phone has sent no location for 10 minutes, or has stayed
  within 15 m for 15 minutes (hurt, asleep or not patrolling). End patrol tells the server, so the alert stops; it also
  stops at clock out. Both products sell this (GuardsPro idle alerts, THPatrol man-down alerts).
- Location-only point: a point may have no tag (GuardsPro "virtual tags"). The guard presses it on the phone inside its
  geotag area (at least 15 m). It needs a geotag, cannot be the clock point, and is easier to fake than a tag, so it is
  for places a tag cannot stay (open fences, plantations).
- Not built: offline patrol (owner decision: offline waits until after the online pilot), dispatch and messenger (cases
  and Teams cover these), drones, number plate reading and AI video reports (separate decisions).

## Staff firearm licences and office disposal asks (Fauzan, 12 Dec 2026)

- SO-8: "Arms control and cms head monitor staff firearms licenses, company head need to do it as licenses is under
  company", then the same day: "Make sure arms control and cms head have the power to do it also, approve and make sure
  company run them." The licensed company runs each staff licence application and renewal. The company head, Arms
  Control or the CMS head confirms eligibility, files the restricted record and drug check and checks the file (never
  the preparer). Arms Control or the CMS head may take any other step too, and one of them must approve (never the
  preparer) before it is submitted; their Home shows the applications waiting. The company head still confirms the
  operational need and approves the support letter. HR has no step (HR sits outside the arms wall).
- AM-7: "Yes offices need it." The office's Requests screen has "Mohon pelupusan" for an item on its office list (not
  IT devices): 3 photos, reason, proposed method, true tick. Asset Management inspects and the Asset Director approves as
  before.

## Security and cleaning sites, one OM (Fauzan, 12 Dec 2026)

"Om usually monitor both in its area. Some is security sites, some is cleaner services sites." He chose "All four,
cleaner roster too": mark each site security, cleaning or both; one area board for the OM; a monthly roster for
cleaners; one view of today across both. His answers the same day: cleaners are kept "Same as guard record. Paid
through prima and through JA"; "Usually fixed pattern of 7.30 to 4.30. With sunday off. But some sites have different
hours. Some working 8, 9, 11, 12, 14, 16. Some have night shift also. But usually its day only"; the cleaner roster is
published by the same people as the guard roster ("Yes"). Site type built first (`docs/CLEANING_AND_DUTY_PLANNER.md`).

Cleaners as staff (12 Dec 2026, step 3a): staff type "Cleaner" in the same person records as guards, imported from the
JA app like guards, paid in the guard pay run; no KDN card or CSG and not held to the guard age limit (a foreign
cleaner still needs the work papers). The cleaning crew in Cleaning plans links to these records.

Cleaner roster (12 Dec 2026, step 3b): the Monthly roster builder covers cleaning sites too, with the same steps and
publisher. Each coverage shift is for Guards or Cleaners and may run only on some weekdays (cleaners usually Monday to
Saturday, 7.30 to 4.30; any length and night shifts allowed). A guard on a cleaners' shift, or a cleaner on a guard
shift, is refused (TEAM_MISMATCH); cleaners are never asked for a KDN card. Guard duty plans read only guards' days.

Cleaning day plan from the roster (12 Dec 2026, step 3c): when a cleaning site has a published roster with cleaners for
the month, the day's plan leaves out crew members who are off that day by the roster, on top of any the OM marks absent,
and the site page shows who is on duty, who is off and any rostered cleaner not yet in the crew. Without a published
roster the OM marks absences by hand as before. Crew members not linked to a person record are not affected.

No silent fallback (Fauzan, 12 Dec 2026: "if Prima can't read the roster, the cleaning plan falls back to manual mode
without warning. That could let the OM assign work to someone who's off"): when the roster cannot be read, or the site
has cleaners on its cover but the month's roster is not published, the day page warns and the plan is refused until the
OM gives a reason; the reason is written in the plan's log. Crew members with no staff record are named on the page and
in the log as not checked against the roster. Sites that do not use a cleaner roster plan by hand as before.
