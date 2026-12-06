# 04. Gate screens on the site device

Plan references: Master Plan V3 Part 4.1 (site device is a Chrome/Android web app), 4.5 (the gate with no internet), 4.8
items 2 and 4; features K1 (gate screen), K2 (walk-in), K3, K4 (works without internet), B1, B4 to B7, B10, B13, B26, B32 to
B38; workflows W2.1 (invited guest), W2.2 and W2.3 (walk-in), W2.5 (rider), W2.13 (no internet), W2.15 (an invite travels
to the gate), W2.16 (still inside), W2.17 (identity check), W2.18 (daily gate check), W2.19 (unusual pattern), W2.20
(goods leaving); Part 6 loophole register; decisions DEC-013, DEC-035, DEC-036, DEC-041.

## Goal

At a site where Prima Home is switched on (02), the existing site device gets a Prima Home gate flow. It reuses the
device's sign-in, the guard's staff number and PIN on every line, the evidence photo, the sealed ID bundle and the
encrypted offline queue (`apps/web/src/duty/offline.ts`). No new app, no app store step.

## What the device holds (sync)

On each sync, and pushed within 10 seconds when online (target from W2.15), the device holds for its site:

- passes valid today and tomorrow (from `pass.upserted`, minus `pass.cancelled`), highest revision only;
- QR public keys (`passkeys.update`);
- unit roll with no-app, empty and away flags, residents' confirmed plates and the service-vehicle fast list, and
  standing rules (`units.roll`, `unit.rule`);
- open walk-in answers (`walkin.answer`);
- watch list (06) and parcel codes (05).

Add a site-device route `POST /api/site-devices/primahome-sync` (device session, scoped to its site) that returns these
with a cursor. Encrypt them at rest on the device with the same device key as the outbox. Nothing else about residents is
held: no phone numbers, no resident names except the guest name on a pass.

## Screens

Put them under the device's duty screen as a "Gate" section, visible only when the site's Prima Home switch is on.

### A. Invited guest (W2.1, W2.15, W2.17, K1)

1. Scan the QR with the phone camera, or type the 6-digit code, or search by plate or unit.
2. **QR check** (format in 01, "QR, codes and hashes"): the device checks the Ed25519 signature with the held public key,
   then the rotating code against the pass's `rotationSeed` (one 30-second step either side), then the pass in its store:
   not cancelled, inside its hours and, for a regular pass, its days and daily hours, entries left. Offline it still
   checks; it marks `qr: 'offline_checked'`. A typed code is checked against `codeSalt` and `codeHash` and limited to 5
   tries a minute per device (4.5). Prima Home's `flags` on the pass show on the screen at scan.
   The device records `handlingMs` from scan (or form start) to In, for the quality bar.
3. **ID check** (DEC-035, DEC-036): the guard records the ID of every adult, using the gate record's existing ID fields
   and sealed bundle. The name on the ID must match the pass name; a mismatch is `PASS_NAME_MISMATCH` and the entry is
   refused unless the household says yes as a walk-in (B. below). A vehicle: the guard enters the number of people and each
   adult's ID; children under the adult (DEC-041).
4. **No ID** (DEC-041): the visitor waits. The guard presses "Resident at the gate"; the resident signs on the device; the
   entry saves with `receivedByResident` and flag `NO_ID_RESIDENT_RECEIVED`. Applies at condominiums first: a per-site
   setting `noIdRule: 'resident_at_gate' | 'household_answer'`, default `resident_at_gate`.
5. Guard presses In. The device saves the gate entry (03) and Prima Secure sends `gate.entered`.

### B. Walk-in (W2.2, W2.3, W2.17, K2)

1. Guard enters name, unit, purpose and plate, records the ID (as above) and takes the face photo.
2. If the unit has a standing rule for this kind of visitor, the answer is `standing_rule` and the guard goes to In.
3. Otherwise the device saves a walk-in request and Prima Secure sends `walkin.request` at once, with an expiry
   (default 3 minutes, setting). The screen shows "Waiting for unit B-12-03" with a timer.
4. `walkin.answer` yes: In. No: the visitor is told politely and a `GateRefusal` (`household_no`) is saved. Two different
   answers: the first one stands, later ones are shown but not used (V3 change to W2.2). An answer after expiry is ignored.
5. No answer in 60 seconds or a no-app unit: "Call the unit". The device sends `call.request` and Prima Home's
   masked-call service places the call; the device never shows the number. The outcome comes back as `call.placed`. A call the visitor makes on their own phone is
   never accepted (W2.17 step 4).
6. Still no answer: the estate's rule (wait, turn back, lobby) from the unit roll settings; saved as `no_answer`.
7. Contractor, utility or official not pre-registered (B37): the device shows the office's call-back list for that site
   (kept in Prima Secure, set by the OM); the guard ticks who they called and the answer.
8. Police, Bomba or ambulance on duty (B37): one button records plate, time and service as they pass and tells the OM;
   never delayed for ID.

With no internet the walk-in falls back to the call (W2.13); the entry is queued and sent later with `sentLate`.

### C. Rider or e-hailing (W2.5, B7, B35)

Name, plate, unit, company. Standing rule `let_riders_in` skips the ask. Time allowed inside 20 minutes (setting).

### D. Out

Search by plate, name, pass or unit in the still-inside list. Press Out; for a vehicle, enter people out
(`PEOPLE_COUNT_DIFFERS` if it differs). Goods leaving (W2.20, B38): a lorry, mover or large item needs a `goods_out` pass;
without one the guard calls the office or resident before Out.

### E. Still inside (W2.16, B13, B35)

A list with time in, time allowed and overstay in red (`OVERSTAY`, the guard and the patrol are alerted). At the estate's
cut-off hour (setting, default 23:00) the list goes to the patrol, who clear each line with an outcome (03, `GateInsideCheck`)
and Prima Secure sends `gate.inside_checked`.

### F. Daily gate check and spot checks (W2.18, B34, B41)

For the OM, in Prima Secure (not on the device): entries and exits per day against barrier openings keyed in from camera
samples; a weekly random sample of 20 entries (setting) to check photo against name, ID recorded, household answer and time
out. Results go to the company's record and the monthly security report (07).

### G. Pattern flags (W2.19, B36)

Rules, not AI, run on save and nightly over the site's entries: one ID last-4-plus-kind under different names; one plate
with different drivers; one person to 3 or more units in 7 days; 10 or more invites from one unit in a day; a visit to a
unit marked empty or away; entries between 00:00 and 05:00; a pass shown twice. Each raises `PATTERN_FLAG` with its code
for the guard and the OM. A flag never refuses entry by itself and is never sent to residents. Numbers in a new rule
`HOME-GATE-PATTERNS` (Unverified).

## Offline (W2.13, 4.5)

- One main gate device per site for now (4.5): set a site setting `primaryGateDeviceId`; a second device shows the Prima
  Home gate read-only and asks the guard to use the main one.
- If the device cannot be sure a pass is still good (offline more than 12 hours since its last sync, or the device clock is
  more than 5 minutes off the last server time), the guard checks with the resident by phone and the entry is flagged.
- Entries are queued encrypted and sent oldest first, each saved once by `clientRef` (existing behaviour). The SITE-GATE
  `offlineMaxDays` limit applies.

## Rules

New rule `HOME-GATE` in `packages/core/src/rules.ts`, Unverified: `{ walkinExpiryMin: 3, askCallAfterSec: 60,
codeTriesPerMin: 5, riderMinutes: 20, cutOffHour: 23, unsureAfterHours: 12, clockSkewMin: 5, spotCheckSample: 20 }`.

## Acceptance checks (from Master Plan V3 Part 5.2, module B)

- A valid, an expired and a cancelled pass; the same pass replayed after its last entry; a pass for another estate; a QR
  signed by an unknown key: only the valid one lets the guard press In.
- A walk-in that times out; one with two different answers (first stands); an answer after expiry (ignored).
- A visitor with no ID cannot be let in until the resident signs at the gate.
- A vehicle with 3 adults saves 3 IDs; leaving with 2 people raises `PEOPLE_COUNT_DIFFERS`.
- One hour with no internet: every entry from that hour reaches Prima Home exactly once after the line returns (W2.13).
- A wrong device clock, a cancelled pass while offline, a spare device swapped in, messages out of order: each behaves as
  4.5 says.
- Invited guest through the gate: 9 in 10 within 10 seconds from scan to record on a low-cost Android phone (quality bar,
  Part 5.1). Walk-in form within 30 seconds.
- `gate.entered` never carries the guard's name or staff number.
- Browser test on the site device screen as a guard at a Prima Home site and at an ordinary site (the Gate section shows
  only at the first).
