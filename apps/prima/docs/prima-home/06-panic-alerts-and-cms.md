# 06. Panic, alerts to the guard, and the feed into CMS

Plan references: Master Plan V3 Part 4.3 (panic, watch-list entry, resident security report), 4.4 (panic progress, case
reply), 4.8 item 2 and "What stays out by design"; features D1, D2, K7, K8, K14, B12, B40; workflows W4.1 (panic), W4.2
(after a panic), W4.11 (report something suspicious), W2.12 (banned person or plate), W2.13 (line-down).

## What exists today

- CMS (`apps/cms`) takes events in one format (`apps/cms/src/event.ts`, `CmsEvent`, kinds include `PANIC`,
  `GATE_PLATE_BLOCKED`, `DEVICE_OFFLINE`) through signed `POST /ingest/events`, and sends the site device instructions,
  alerts and urgent alerts that ring until a guard takes them (`docs/SITE_DEVICE_DUTY.md` section 1, rule CMS-DISPATCH).
- A plate on the site watch list raises `VEHICLE_WATCH` to CMS. The app warns and records; it never opens a gate.
- The approved CMS runbook per site (`docs/CMS_VISITS_AND_RUNBOOK.md`, module site-runbooks-v1).

Reuse all of these. Do not build a second alarm path.

## Build

### 1. Panic from a resident (W4.1, D1, D2)

Prima Home sends `panic.raised`:

```json
{
  "panicId": "pnc_...",
  "unitLabel": "B-12-03",
  "residentName": "as registered",
  "phoneMasked": "+60 12-xxx 4567",
  "callRef": "a masked-call reference the device can dial through Prima Home",
  "place": { "kind": "unit | common_area | gps", "label": "Pool deck", "lat": null, "lng": null },
  "silent": false,
  "medicalNote": "only if the resident consented, else null",
  "safeContact": "call | message | do_not_call",
  "pressedAt": "..."
}
```

Prima Secure, in one transaction:

1. Raises an **urgent** site device message to that site (existing CMS-to-device mechanism), with unit, name, place and
   medical note. It rings until a guard takes it with staff number and PIN. Silent panic: the resident's phone is silent;
   the guardhouse still rings.
2. Creates a security case (P1) for the company, as "Real" closures do today.
3. When CMS is live for the site (per-site switch `homePanicToCms`, off by default), sends a `CmsEvent` with `kind: 'PANIC'`,
   `source: 'prima-home'`, `deviceId: 'prima-home:<estateId>'`, `id` = `panicId` (so a resend is the same event), and
   `detail` with unitLabel, place label and silent. CMS shows it with the estate map and the site runbook.
4. Escalation (W4.1 step 4): not taken in 30 seconds, ring the second device and the patrol officer's phone; not taken in
   60 seconds, an alert on the CMS "Now" list (when CMS is on) and to the OM (always). Numbers in rule `HOME-PANIC`
   (Unverified): `{ secondRingSec: 30, cmsSec: 60, cancelWindowSec: 10 }`.

`test: true` is a monthly test press (D7): `residentName` is `"TEST"`, no medical note; ring the device marked TEST,
send nothing to CMS, and record the five times as for a real panic. A panic for a neighbour's unit (D3) carries the
neighbour's `unitLabel` and says so in `place.label`, with no medical note.

`panic.cancelled` within 10 seconds (PIN on the resident's phone) stops the ringing; after that a guard still checks.

Prima Secure sends `panic.progress` for each step: `{ panicId, step, at, byRole, outcome?, note?, photoRef? }`, `step` one
of `received`, `acknowledged`, `escalated`, `assigned`, `on_the_way`, `arrived`, `help_given`, `resolved`, `checked`;
`byRole` is `guard`, `patrol`, `cms` or `om`, never a name; `outcome` (`real`, `false`, `test`) comes with `resolved`.
Each step is its own message with a rising revision on subject `panic:<panicId>`. The guard closes with
what was found and a photo (W4.2).

Records five times on every panic for the quality bar: server received, acknowledged, escalated, arrived, resolved.

### 2. Guard under threat: duress code (B40)

A guard forced to let someone in types a duress PIN (set per guard, different from their PIN) at the In step. The device
behaves exactly as normal and saves the entry; Prima Secure silently alerts the OM's phone, and CMS (`kind: 'PANIC'`,
`source: 'site-device-duress'`) when CMS is on for the site. Never shown on the device or sent to Prima Home.

### 3. Watch list (W2.12, B12)

`watchlist.upserted` and `watchlist.ended` from Prima Home add or end entries in the site's existing vehicle watch list,
marked `source: prima-home`, with reason code and end date. A match at the gate does what the watch list does today
(`VEHICLE_WATCH`, guard warned, recorded). An ID match uses `idHash` (01): when the guard records an ID, the device
hashes it with each entry's `idSalt` and compares, offline too. Name matches warn the guard only. Entries added in Prima Secure by the OM stay
Prima Secure's and are not sent back.

### 4. Line-down (W2.13, K14)

When the site device has not been seen for 10 minutes, or reports no internet: alert the OM (always) and send
`DEVICE_OFFLINE` to CMS when CMS is on. `device.status` (07) carries it to Prima Home, which tells the office "gate not
yet updated".

### 5. Resident reports to the OM's cases (W4.11)

`resident.report` opens a case for the OM covering the site with the place, kind, text and photo reference. `suspicious`
reports arrive urgent and open as P2. When the OM replies or changes the case's status, send `case.reply` (reportId,
caseRef, status one of `received`, `assigned`, `in_progress`, `resolved`, `checked`, `closed`, `reopened`, replyText). No guard name in the
reply.

## What stays out by design

CMS has no route to open a gate, arm a panel or move a camera, and this work adds none. Prima Home never receives CMS
video or clips.

## Acceptance checks (Part 5.2, module D)

- A panic reaches the guardhouse device within 5 seconds of `panic.raised` arriving.
- Nobody takes it: the second ring at 30 s and the OM (and CMS when on) at 60 s.
- Several panics at once: each rings and is taken separately.
- The same `panic.raised` twice: one alarm, one CMS event (same id).
- With `homePanicToCms` off, nothing goes to CMS and the OM path still works.
- A duress PIN saves a normal entry, shows nothing unusual, and alerts the OM.
- `panic.progress` carries roles, never names.
- A watch-list plate from Prima Home raises `VEHICLE_WATCH`; ending it stops the warning.
