# 01. The link contract: `primahome` feed, sender, signature v2

Plan references: Master Plan V3 Part 4.2 to 4.4 and 4.8 item 1; features K11 (signed link), K10, K14; workflows W2.15
(an invite travels to the gate), W2.13 (gate with no internet). DEC-013, DEC-014.

## Goal

Prima Home and Prima Secure exchange signed messages, both ways, with no other access to each other. Build:

1. an inbound controller `api/integrations/primahome/v1` that receives Prima Home's messages;
2. an outbound sender that posts Prima Secure's messages to Prima Home;
3. a stronger signature (v2) used by this feed only, so the ten existing feeds and `verifySpecialOpsFeed` stay untouched;
4. an inbox and an outbox with resend ids, ordering by revision, a held list and a daily comparison.

This file is the contract. Prima Home builds the mirror side from the same text. If you must change a field, change this
file in the same PR and say so in the PR, so Prima Home can follow.

## What exists today (main, `ee49aaa`)

- Feeds are signed with `X-Api-Key`, `X-Timestamp` and `X-Signature` = HMAC-SHA256 of `timestamp.body`, 5-minute window
  (`apps/api/src/special-ops.controller.ts`, `verifySpecialOpsFeed`; `apps/api/src/auth.ts`, `verifyFeed`).
- Each feed runs as its own system sign-in through `db.asUser(...)`, so row-level security still applies.
- There is no Prima Home feed and no outbound sender to Prima Home.

## Signature v2 (this feed only)

Headers on every call, both directions:

| Header | Value |
| --- | --- |
| `X-Prima-Key-Id` | The key id, e.g. `ph-live-in-2026a`. Says which secret signed it and therefore who is speaking. |
| `X-Prima-Timestamp` | ISO 8601 UTC time of sending. Refused if more than 5 minutes from the receiver's clock. |
| `X-Prima-Nonce` | 16 random bytes, base64url. Refused if this key id used it in the last 10 minutes. |
| `X-Prima-Content-SHA256` | Lowercase hex SHA-256 of the raw body bytes. |
| `X-Prima-Signature` | `v2=` + lowercase hex HMAC-SHA256 of the string to sign. |

String to sign (lines joined with `\n`, no trailing newline):

```
v2
POST
/api/integrations/primahome/v1/messages
2026-12-05T02:14:07.120Z
q2b3n2l4Zx0v8kQm1d9W7A
ph-live-in-2026a
9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08
```

That is: version, method (upper case), path exactly as received (no host, no query string), timestamp, nonce, key id, body
hash. Compare with a constant-time check. Refuse with 401 and no detail on any failure.

Keys:

- **Separate secrets for each direction and for test and live.** Prima Home to Prima Secure keys are `...-in-...`; Prima
  Secure to Prima Home keys are `...-out-...`. A key is never accepted in the other direction.
- **Several keys at once**, so a key is changed without stopping the service: add the new one, switch the sender, retire
  the old one after 24 hours.
- **Scope comes from the key.** Each inbound key is bound to one guard company and a list of `{ siteId, estateId }` pairs.
  The receiver works out what the sender may speak for from the key, and refuses any message whose `companyId`, `siteId` or
  `estateId` is outside it (status `refused`, reason `out_of_scope`).

Environment (names are fixed; values come from approved configuration, never from docs):

| Setting | Holds |
| --- | --- |
| `PRIMAHOME_LINK` | `on` to accept and send. Anything else: the controller answers 404 and the sender sends nothing. |
| `PRIMAHOME_IN_KEYS_JSON` | `[{ "keyId", "secret", "companyId", "sites": [{ "siteId", "estateId" }], "notAfter" }]` |
| `PRIMAHOME_OUT_KEY_ID`, `PRIMAHOME_OUT_SECRET` | The key this side signs with. |
| `PRIMAHOME_BASE_URL` | Prima Home's base address, `https://...`. Provider-neutral: any host. |
| `PRIMAHOME_FEED_USER_ID` | The integration user, default `u-primahome-link`. |

Put the v2 signer and checker in `packages/core` (pure functions, no Nest), so the CMS app or a test harness can reuse them,
and so Prima Home can copy the same code.

## The integration user

`u-primahome-link` is a system sign-in like `u-cms-link`. It holds only the grants this feed needs for the sites tied to
Prima Home (02). It can never open a screen: refuse it on every non-integration route, and add a negative test.

## Routes

Inbound, on Prima Secure (all `POST`, signed v2, JSON):

| Route | Body | Answer |
| --- | --- | --- |
| `/api/integrations/primahome/v1/messages` | `{ "messages": [Envelope, ...] }`, 1 to 1,000 | `{ "results": [{ "messageId", "status", "reason?" }] }` |
| `/api/integrations/primahome/v1/heartbeat` | `{ "sentAt", "estates": [estateId] }` | `{ "ok": true, "serverTime" }` |
| `/api/integrations/primahome/v1/reconcile` | `{ "date": "YYYY-MM-DD", "siteId" }` | counts and message ids per kind for that Malaysia day, both directions |
| `/api/integrations/primahome/v1/photo-link` (addition 24) | `{ "photoRef": "ps-photo:<id>", "estateId" }` | `{ "url", "expiresAt" }`; 404 when there is no such photo, the key does not serve that estate, or the photo's site was not tied to it on the day it was taken |
| `/api/integrations/primahome/v1/clip-link` (addition 28, built in 11) | `{ "clipRef": "cms-clip:<id>", "estateId" }` | `{ "url", "expiresAt" }` for a clip sent to that estate in `gate.clip` or `cms.clip`; 404 when there is no such clip, the key does not serve that estate, or Prima Secure no longer holds it (after `clip.stored`, or 14 days) |

The photo link (addition 24, agreed with Prima Home 5 Dec 2026; built in Prima Secure piece 03): `url` is relative and
starts with a single `/`. `GET <url>` needs no headers: the link carries the key id, estate, photo id, expiry (10 minutes)
and an HMAC with the calling key's secret over `ps-photo-v1\n{keyId}\n{estateId}\n{photoId}\n{expiry}`. It answers the
JPEG or PNG with `Cache-Control: private, no-store`, or 404 when expired, changed or for another estate. Prima Home asks
only when a person opens a walk-in, visit, refusal or parking record, only for `photoRef` matching
`ps-photo:[A-Za-z0-9_-]{1,80}`, puts its `PRIMASECURE_BASE_URL` in front, never stores the link, never asks ahead, and
refuses any `url` that does not start with a single `/`. Never the ID card picture: that stays in the sealed bundle.

The clip link (addition 28, built in Prima Secure piece 11; Fauzan, 5 Dec 2026: "Yes. Store for 6 month"): the same
rules as the photo link, HMAC over `ps-clip-v1\n{keyId}\n{estateId}\n{clipId}\n{expiry}`, 10 minutes, answering the
`video/mp4` or `video/webm` bytes (at most 25 MB, at most 120 seconds) with `Cache-Control: private, no-store`. Full
recordings stay on each site's recorder; a CMS operator exports a short clip on an incident or a request, and Prima
Secure only relays it. Prima Home fetches the clip as soon as `gate.clip` or `cms.clip` arrives, keeps it in its own
file store for 6 months (longer only while a case holds it), and answers `clip.stored`. Prima Secure then empties its
copy; bytes not stored within 14 days are no longer served.

Outbound, on Prima Home (same shapes, signed with the `out` key):

- `{PRIMAHOME_BASE_URL}/api/integrations/prima-secure/v1/messages`
- `{PRIMAHOME_BASE_URL}/api/integrations/prima-secure/v1/heartbeat`
- `{PRIMAHOME_BASE_URL}/api/integrations/prima-secure/v1/reconcile`

`status` is one of: `saved` (new and applied), `duplicate` (this messageId was seen; nothing changed), `stale` (an older
revision of the same subject than one already applied; saved, not applied), `held` (could not be applied; put on the held
list for a person), `refused` (bad signature scope, bad shape, unknown kind; never retried). The answer is always 200 for a
signed, well-formed batch; each message carries its own status.

## Envelope

Every message, both directions:

```json
{
  "messageId": "0b8f6f3e-6c1e-4a52-9a43-0e4f3b7d2a11",
  "kind": "pass.upserted",
  "version": 1,
  "estateId": "est_...",
  "companyId": "<company id in Prima Secure>",
  "siteId": "<site id in Prima Secure>",
  "source": "prima-home",
  "subjectId": "pass_...",
  "revision": 3,
  "correlationId": "pass_...",
  "occurredAt": "2026-12-05T02:14:05.000Z",
  "sentAt": "2026-12-05T02:14:07.100Z",
  "keyId": "ph-live-in-2026a",
  "payload": { }
}
```

- `messageId`: UUID made once by the sender and kept on every resend. The receiver saves a message once.
- `subjectId` and `revision`: the record the message is about and its rising number. Messages about one subject are
  applied in revision order; an older revision after a newer one is `stale`.
- `correlationId`: ties related messages together (a walk-in request and its answer and its gate entry).
- `source` is `prima-home` or `prima-secure`. `keyId` must equal the header.
- `version` is the payload format. A receiver refuses a version it does not know with reason `unknown_version`.

## Inbox, outbox and the held list

Add a module `db/modules/primahome-link-v1.sql` (not on the release list) with, under RLS by company:

- `primahome_inbox`: messageId (unique), kind, subjectId, revision, estateId, siteId, companyId, receivedAt, status,
  reason, payload (jsonb), appliedAt. Write-once except status and appliedAt.
- `primahome_outbox`: messageId (unique), kind, subjectId, revision, siteId, companyId, createdAt, attempts, nextTryAt,
  lastError, sentAt, answer.
- `primahome_nonces`: keyId, nonce, seenAt; cleared after 10 minutes.
- `primahome_sites`: see 02.

Sender rules:

- Write the outbox row in the same transaction as the record that caused it (gate entry, parcel event), so a saved record
  always has its message.
- Send oldest first per subject. Retry with backoff (5 s, 30 s, 2 min, 10 min, then every 30 min). After 24 hours of
  failure, or any `held` answer, the row goes on the held list. Exception: `held` with reason `unknown_gate_ref` (a
  `gate.exited` that crossed ahead of its `gate.entered`) is not a person's job; Prima Home applies it when the entry
  arrives, so mark it sent and check it at the daily comparison. Prima Home also answers `held`, `not_handled_yet` for
  kinds whose module it has not built yet; treat those as sent, not as failures.
- Walk-in requests and panic progress go out at once (target: on the wire within 2 seconds of saving). Everything else may
  be batched every 10 seconds.
- At most 1,000 messages a call. Log every call both sides (count, statuses, time), never the payloads.

Held list: a screen for IT and the OM of the site (Sites > site > Prima Home link) listing held messages in and out with
the reason; a person retries or closes each with a reason. Daily at 03:00 Malaysia time each side calls `reconcile` for the
day before and lists any message one side has and the other does not.

Heartbeat: each side sends one every 5 minutes. Missing for 10 minutes: show "Prima Home link: no word since 9:42 PM" to
the OM and IT. Never show figures from the other side as zero or OK when the link is late (the plan's "Unknown, last
update" rule).

## Message catalogue

Payload fields are listed; all ids are strings, all times ISO 8601 UTC, all units are Prima Home's unit labels
(e.g. `B-12-03`), never a resident's name unless stated.

### From Prima Home to Prima Secure

| kind | When | Payload | Used in |
| --- | --- | --- | --- |
| `pass.upserted` | Invite or pass made or changed | passId, unitLabel, guestName, plate?, purpose, kind (`guest`, `regular`, `party`, `contractor`, `rider`, `goods_out`), validFrom, validTo, entriesAllowed, peopleExpected?, timeAllowedMin?, qrKeyId, rotationSeed (B26), codeSalt, codeHash, days?, dailyFrom?, dailyTo? (B2), flags (Prima Home's own pattern flags, e.g. `INVITE_AFTER_NEW_DEVICE`, `MANY_INVITES_FROM_UNIT`, `UNIT_AWAY`) | 04 |
| `pass.cancelled` | Pass cancelled or expired early | passId, reason | 04 |
| `walkin.answer` | A household answers | requestId, answer (`yes`, `no`), answeredByRole (`owner`, `tenant`, `member`), answeredAt, policyVersion | 04 |
| `unit.rule` | A household changes a standing rule | unitLabel, rule (`always_ask`, `let_riders_in`, `leave_parcels`, `no_parcels`), on | 04, 05 |
| `units.roll` | The unit roll changes | units: [{ unitLabel, block, floor, noApp, empty, away?, plates: [] (residents' confirmed cars, B16) }], serviceVehicles: [{ name, plate? }] (B9 fast list); addition 21: gates [{ name, kind, secondCheck }], visitorBays (number or null), guardDuties (`returns`, `lobby_food`, `lost_found`, `parking`, `facility_checkin`, and from addition 25 `holiday_watch`, `elderly_check`, `escort`, `child_alone`: the extra jobs the OM agreed), landed (null, or { boomFrom, boomTo, selfServiceLane, neverRefuse: true }: the device never refuses entry); addition 26: children [{ childId, unitLabel, firstName, until }] (used only while `child_alone` is agreed); addition 27: access { plateEntry, phoneKey, faceDoor, faceMatch, gateCheckIn } (missing = all off, gateCheckIn on) and autoPlates [plate] (confirmed plates whose household agreed to plate entry). Phone numbers stay in Prima Home | 04, 09, 10 |
| `consent.withdrawn` | A person withdraws a consent the device relies on | unitLabel, feature, at | 04 |
| `passkeys.update` | A QR signing key is added or retired | keys: [{ qrKeyId, alg: `Ed25519`, publicKey (base64url), validFrom, validTo }] | 04 |
| `watchlist.upserted` / `watchlist.ended` | Office or OM adds or ends an entry | entryId, plate?, name?, reasonCode, until, idKind?, idLast4?, idSalt?, idHash? (see "Hashes" below) | 06 |
| `parcel.code` | A collection code is issued or changed | parcelId, intakeId (the device's own id from `received`), unitLabel, salt, codeHash, attemptsLeft | 05 |
| `resident.report` | A resident reports something | reportId, unitLabel?, place, kind (`suspicious` sent urgent, `guard_service`, `parcel_lost`, `parcel_damaged`, `repair_emergency` (addition 14: also emergency `flood`, `fire_smell`, `lift_trapped`, `power_out`, `gas_smell`, `other`; a P2 case and an urgent device message, guards do not repair), `other`), text, photoRef?, at | 06, 09 |
| `panic.raised` / `panic.cancelled` | A resident presses or cancels panic | see 06 | 06 |
| `call.placed` | Prima Home's masked-call service connected the guard to a unit | requestId, unitLabel, outcome | 04 |
| `complaint.service` | Office or resident complains about the guard service | complaintId, kind, text | 07 |
| `guarding.change_request` | Office asks for more guards or new hours | requestId, ref?, kind (`more_guards`, `new_post`, `hours`, `event_cover`, `report_query`, `other`), from, to, text; revision 2 with withdrawn: true withdraws it | 07, 09 |
| `guard.task` | Holiday watch, elderly check-in, knock, walk me home (addition 25; D10 to D12, K6) | taskId, requestRef, what (`holiday_watch`, `elderly_check`, `escort`, `knock`), where, unitLabel, by (time or null), from, to (dates or null), dailyBy (HH:MM or null), how (`walk`, `cctv` or null, escorts), text, cancelled; no names or phone numbers. Held `duty_not_agreed` unless the job (`holiday_watch`; `elderly_check` for check-ins and knocks; `escort`) is on the roll. A knock or an escort rings the device once per taskId | 10 |
| `cms.summary` | Prima Home's OM signed Arisha's summary of a `cms.event` (addition 30) | eventId, summary, signedAt, draftedBy (`arisha`), checkedBy (`om`). A record only; carries no command. Held `unknown_cms_event` when Prima Secure never sent that event | 10 |
| `clip.request` | The household or the estate office disputes an entry, or the office needs a clip of an incident (addition 32) | requestId, gateRef? (a gate entry Prima Secure sent), eventId? (a `cms.event` eventId), at? (needed when neither is given), place? (up to 120 characters), reason (`dispute`, `incident`, `police`, `insurance`, `other`); revision 2 with withdrawn: true withdraws it. Held `unknown_gate_ref` / `unknown_cms_event` when the entry or event is not one Prima Secure sent. Answered by `gate.clip` or `cms.clip` carrying the requestId | 11 |
| `clip.stored` | Prima Home has the clip in its own file store (addition 33) | clipRef, storedAt, keepUntil (date; 6 months, longer under a case hold). Prima Secure then empties its copy. Held `unknown_clip` for a clip it did not send to that estate | 11 |
| `booking.upserted` / `booking.cancelled` | A facility booking (H4, H5, H13; job `facility_checkin`) | bookingId, facility, unitLabel, startsAt, endsAt, guests, qrToken? / bookingId, reason | 09 |
| `return.upserted` | A courier return is booked (C5; job `returns`) | returnId, unitLabel, courier, trackingNo?, codeSalt, codeHash (SHA-256 hex of `<salt>:<code>`) | 09 |
| `rollcall.started` / `rollcall.status` / `rollcall.ended` | Fire roll call (D8, W4.5), urgent; status on every change with a rising revision | rollCallId, blocks[], reason, drill, startedAt / rollCallId, units: [{ unitLabel, block, floor, answer (`safe`, `need_help`, `no_answer`), peopleCount?, mayNeedHelp }] / rollCallId, endedAt | 09 |
| `event.upserted` | An estate event the guards should know | eventId, title, place, startsAt, endsAt, expectedHeads, outsideGuests, cancelled | 09 |
| `lost.upserted` | A lost-and-found item (job `lost_found`) | itemId, title, place, photoRef?, status, claimantName?, claimantUnit? | 09 |
| `guard.thanks` | A resident thanks the guard | thanksId, about (`visit`, `parcel`, `panic`, `patrol`, `general`), ref?, happenedAt, text, unitLabel?; Prima Secure finds the guard clocked in at happenedAt | 09 |

### From Prima Secure to Prima Home

| kind | When | Payload | Used in |
| --- | --- | --- | --- |
| `call.request` | Guard asks for a masked call to a unit (B5, K3) | requestId, unitLabel | 04 |
| `walkin.request` | Guard enters a walk-in | requestId, unitLabel, visitorName, plate?, purpose, photoRef, idRecorded (bool), idKind?, idLast4?, peopleCount, expiresAt | 04 |
| `gate.entered` | Guard presses In | gateRef, passId?, requestId?, unitLabel, visitorName, company?, plate?, purpose, visitKind (03), idKind, idLast4, companions: [{ name, idKind, idLast4 }] (B33), receivedByResident (bool), peopleCount, qr (`valid`, `offline_checked`, `typed_code`, `none`), handlingMs (B27, scan or form start to In), photoRef?, deviceAt, serverAt, sentLate | 04 |
| `gate.exited` | Guard presses Out | gateRef, deviceAt, serverAt, sentLate, peopleCountOut? | 04 |
| `gate.refused` | Entry refused | refusalRef, passId?, requestId?, unitLabel?, reason, visitorName?, idKind?, idLast4?, photoRef?, deviceAt, serverAt | 03, 04 |
| `gate.inside_checked` | Patrol clears the still-inside list | gateRef, outcome (`left_unseen`, `staying`, `not_found`, `unknown`), at | 04 |
| `parcel.event` | Intake, collection, exception, correction, shift count | see 05 | 05 |
| `case.reply` | OM answers a resident report | reportId, caseRef, status, replyText | 06 |
| `panic.progress` | Each panic step | see 06 | 06 |
| `device.status` | Every 5 minutes per site | siteId, deviceOnline, lastSeenAt, lastSyncAt, queuedEntries | 07 |
| `service.figures` | OM approves figures | see 07 | 07 |
| `report.monthly` | On the 1st | see 07 | 07 |
| `duty.coverage` | Daily, per-site switch, off by default | date, shifts: [{ shift (`D`, `N`), contracted, present, late }], source (`roster and clock`) | 07 |
| `patrol.rounds` | Daily for two days back, per-site switch, off by default | date, areas: [{ area (`Whole site`), rounds, checkpoints }]; never by checkpoint, never live | 07 |
| `incident.summary` | A case closed in the last 7 days, per-site switch, off by default | caseRef, date, kind, severity, status | 07 |
| `booking.checked_in` | Guard checks a booking in | bookingId, at, byRole (`guard`) | 09 |
| `return.event` | Resident left a return, or the courier took it on the right code | returnId, step (`dropped`, `collected`), at | 09 |
| `lobby.food` | Food left at the lobby | unitLabel, photoRef?, note?, at | 09 |
| `rollcall.start` | Guard asks for a roll call, urgent (Prima Home starts it only with the Bomba-approved procedure on record) | blocks[], reason, drill, source (`guard`) | 09 |
| `rollcall.mark` | Guard marks a unit at the assembly point, urgent | rollCallId, unitLabel, answer, peopleCount?, at | 09 |
| `parking.offence` | Wrongly parked car (B19), photo needed | plate, place, photoRef, at | 09 |
| `lost.item` | Found, handed in or handed back | itemId (null when the guard posts a new find), step (`posted`, `received`, `returned`), title?, place?, photoRef?, signedName?, at | 09 |
| `guarding.answer` | Operations answers a guarding change request | requestId, status (`in_review` on arrival, `agreed`, `declined`), text | 09 |
| `task.result` | Guard's step on a `guard.task`, urgent (addition 25) | taskId, step (`seen`, `done`, `finding`, `no_answer`, `answered`, `met`, `home`; each task kind allows its own), text? (needed for `finding` and `no_answer`), photoRef? (`ps-photo:`, needed for a holiday watch pass), at | 10 |
| `child.stopped` | A child on the list came to the gate alone, urgent (addition 26) | childId, outcome (`held_at_gate`, `parent_came`, `parent_allowed`, `left`), gate?, at | 10 |
| `hardware.status` | Every 5 minutes, per-site switch, off by default (addition 27) | items: [{ hwId, kind (`camera` for a CCTV recorder, `other` for an alarm panel, `guard_device` for the site device), online, lastSeenAt? }]; body cameras and states CMS does not know are left out; the site device is offline after 10 minutes unheard | 10 |
| `gate.face_check` | The guard compares the visitor's face with the ID photo, only where access.faceMatch is on, once per entry within an hour (addition 29) | gateRef, result (`match`, `no_match`, `unsure`), at; never a picture | 10 |
| `gate.clip` | A camera clip CMS exported for a gate entry (addition 28, built in 11) | gateRef, clipRef (`cms-clip:<id>`, id 8 to 80 of `A-Za-z0-9_-`), at (start of the clip), from, to, seconds, requestId (or null). Fetch it at once with `clip-link`, store it, answer `clip.stored` | 11 |
| `cms.clip` | A camera clip CMS exported for a CMS event or a request, or the answer that there is none (addition 31) | clipRef (or null when there is no clip), eventId (as in `cms.event`, or null), requestId (or null), gateRef (only on a "no clip" answer to a gate request), at, from, to, seconds, noneReason (`not_recorded`, `recorder_offline`, `overwritten`, `camera_not_facing`, `other`, or null). Never the operator or their words | 11 |
| `cms.event` | A CMS alarm a CMS operator acknowledged, per-site switch, off by default; sent once, and once more when it closes (addition 30) | eventId (up to 80 characters), kind (words, e.g. `Intrusion`), place (camera or sensor name, may be empty), startedAt, acknowledgedAt, steps: [{ at, what, by (`system`, `cms`) }], closed (Prima Secure's own field). Never the operator, the guard, notes or the CMS text | 10 |

`report.monthly` carries month, summary (lines) and fileRef: unlike the photo link, fileRef is an absolute `https` link
to `GET /api/integrations/primahome/v1/report/:id`, signed with the estate's in-key secret over
`ps-report-v1\n{keyId}\n{estateId}\n{reportId}\n{expiry}`, good for 7 days, or null when Prima Secure's link base is
not set (the lines still go). Prima Home opens it as a link and never stores the page.

`gate.entered` also carries gate? (gate or lobby name from the roll) and bay? (visitor bay), addition 21 (09).

Extra jobs (09): a `booking.*`, `return.upserted` or `lost.upserted` for a job not in the latest roll's guardDuties is
answered `held` / `duty_not_agreed`; the OM or IT applies it again from the held list once the job is agreed. The
device offers only the agreed jobs; the roll call is always there.

`idLast4` and `idKind` go to Prima Home for the office's view only (Prima Home hides them from residents). `photoRef` is
`ps-photo:<id>`, a reference Prima Home fetches through the photo link above (10 minutes, from Prima Secure's photo store,
03), never the image in the message.

Build 4 (10): a resident's one-minute phone key is a PH1 QR whose passId starts `rk-`, signed with the same keys; the
device reads it with the pass reader and shows it as good or expired, makes no visitor record, and only when
access.phoneKey is on. Every kind in this catalogue now has a handler on Prima Secure, so `held` / `not_handled_yet`
comes only from a kind added later.

## QR, codes and hashes (agreed with Prima Home, 4 Dec 2026)

Reference code for all of this is `packages/gate-kit` in `fauzan4377/prima-i-app` (plain WebCrypto, no dependencies, runs
in Chrome on the site device and in Node). Copy it or match it byte for byte. Its test vectors are
`packages/gate-kit/vectors/v1.json` (QR text and signature from a test Ed25519 key, rotating code at a fixed time and the
steps either side, typed-code hash, watch-list ID hash, and a full v2 feed signature with headers and string to sign).
Copy that file into this repo's tests and check every value, so both sides provably agree.

- **QR text**: `PH1.<claims b64url>.<Ed25519 signature b64url>.<6-digit rotating code>`. The signature covers the ASCII
  bytes of `PH1.<claims b64url>`. Claims: `{ "v": 1, "passId", "estateId", "revision", "qrKeyId", "validFrom",
  "validTo" }`, times in unix seconds.
- **Rotating code (B26)**: HMAC-SHA256 keyed by the pass's `rotationSeed` (20 bytes, base64url) over the ASCII text
  `step:<floor(unixSeconds/30)>`; dynamic truncation (offset = last byte & 0x0f, 31-bit big-endian, mod 1,000,000,
  zero-padded to 6). Accept one step either side. A screenshot of the QR stops working within about a minute.
- **Typed 6-digit code**: `codeHash` = lowercase hex SHA-256 of `<codeSalt>:<code>`. Parcel codes (05) use the same rule.
- **Watch-list ID**: `idHash` = lowercase hex SHA-256 of `<idSalt>:<idKind>:<normalised ID>` (normalised = upper case,
  letters and digits only). Prima Home takes the number from the office once and keeps only salt, hash and last 4, so the
  device matches a banned person by ID offline without either side holding the number.
- **Limit of these hashes**: a 6-digit code or an ID number can be guessed from its salted hash by anyone holding the
  device's store, so the hashes stop casual reading, not a stolen device. The store stays encrypted with the device key,
  the device can be cut off remotely, and typed codes are limited to 5 tries a minute (04).

## Must never leave Prima Secure

Add a single outbound filter that every Prima Home message passes through. It refuses (and logs) any payload containing a
key named, at any depth: `staffNo`, `staffNumber`, `personId`, `guardName`, `inBy`, `outBy`, `by`, `pay`, `salary`, `ic`,
`idNumber`, `idFull`, `sealed`, `idImage`, `clipUrl`. A `name` key is allowed only inside `companions` (a visitor's
companion), `serviceVehicles` and `figures` (a figure's name, 07); anywhere else it is refused. `by` is allowed only
inside `steps` of `cms.event` and only as a role word (`cms`, `guard`, `patrol`, `om`, `police`, `system`; 10). Test it with
a gate entry that has a guard on it and a sealed bundle.

## Acceptance checks

- A call signed with the v1 rule (timestamp.body) is refused on this feed; the ten existing feeds still accept v1.
- Wrong method, wrong path, changed body, old timestamp (6 min), reused nonce, unknown key id, retired key, an `out` key
  used inbound: each is 401.
- The same batch sent twice: every message `duplicate` the second time, and no table other than the nonce table changes.
- Revisions 1, 3, 2 of a pass: 2 comes back `stale` and the device keeps revision 3.
- A message for a site outside the key's scope: `refused`, `out_of_scope`.
- `u-primahome-link` gets 403 on a screen route.
- With `PRIMAHOME_LINK` unset, the routes answer 404 and the sender sends nothing.
- The outbound filter rejects a payload carrying a guard's staff number.
- Prima Home down for 1 hour: outbox grows, then drains in order when it returns; nothing is sent twice as a new message.
- RLS: company A's integration key cannot read or write company B's inbox, outbox or sites (PostgreSQL test).
