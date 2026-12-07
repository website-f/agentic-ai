# Prima Home link: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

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
