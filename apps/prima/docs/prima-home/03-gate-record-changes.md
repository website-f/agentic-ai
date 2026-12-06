# 03. Gate record changes for Prima Home sites

Plan references: Master Plan V3 Part 4.1 (gate record, write-once, not built yet), 4.8 items 3, 4, 5, 6 and 8; features
B13, B32 to B36, B41, K1, K2; workflows W2.16, W2.17, W2.18; decisions DEC-035, DEC-036, DEC-041; legal rule L-013.

## What exists today

`GateEntry` in `packages/core/src/types.ts`: visitor (name, idKind, idLast4, idRead, company, host, purpose, faceCheck),
vehicle (plate, plateRead, listed), photos, sealed bundle for the in-house server, inBy and outBy (guard name and staff
number), flags, keepUntil. `db/modules/site-log-lock-v1.sql` makes it write-once except its exit, with no delete for 2
years. Rule SITE-GATE keeps 7 years. It has no unit, no pass, no household answer, no refused-entry record and no
unknown-exit record. Photos are stored in the database; there is no quick look-up of entries waiting to exit.

## Decision taken in these instructions

Unit, pass number and the household's answer are stored **on the gate record**, not only in Prima Home. Reason: the gate
record is the evidence and must stand alone if the link is down. Prima Home joins by `gateRef`.

## Build

### 1. New fields on `GateEntry` (all optional; filled only at Prima Home sites)

```ts
home?: {
  estateId: string;
  unitLabel: string;
  passId: string | null;          // invited guest
  requestId: string | null;       // walk-in
  answer: 'yes' | 'no' | 'no_answer' | 'standing_rule' | 'resident_at_gate' | null;
  answeredByRole: 'owner' | 'tenant' | 'member' | null;
  receivedByResident: boolean;    // DEC-041: no ID, resident came to the gate and signed
  residentSignaturePhotoId: string | null;
  peopleCount: number;            // B33: everyone in the vehicle
  peopleCountOut: number | null;  // flagged if it differs on the way out
  companions: { name: string; idKind: VisitorIdKind | 'child_under_adult'; idLast4: string | null }[];
  timeAllowedMin: number | null;  // B35
  visitKind: 'guest' | 'regular' | 'party' | 'contractor' | 'rider' | 'official_emergency' | 'goods_out';
  qr: 'valid' | 'offline_checked' | 'typed_code' | 'none';
};
```

Each adult companion's full ID number goes into the same sealed bundle as the main visitor's. Children are recorded under
the adult (DEC-041). Add these to the database row in a module `db/modules/gate-home-v1.sql` (not on the release list),
keeping the write-once trigger: `home` is set at insert; only `peopleCountOut` may be set once with the exit.

New flags on `GateFlag`: `NO_ID_RESIDENT_RECEIVED`, `PEOPLE_COUNT_DIFFERS`, `OVERSTAY`, `PASS_NAME_MISMATCH`,
`PATTERN_FLAG` (B36, with the pattern code in a new `patterns: string[]`), `EMERGENCY_SERVICE` (police, Bomba or ambulance
passing, B37: recorded as they pass, never delayed).

### 2. Refused entry record (4.8 item 5)

New record `GateRefusal`: id, ref, companyId, siteId, estateId?, unitLabel?, passId?, requestId?, deviceAt, receivedAt,
clientRef, reason (`household_no`, `no_answer_estate_rule`, `no_id`, `id_face_mismatch`, `id_name_mismatch`,
`pass_expired`, `pass_cancelled`, `pass_used_up`, `watch_list`, `other`), note, visitor (name, idKind, idLast4), plate,
photoIds, sealed, by (guard, kept in Prima Secure only), flags. Write-once. Same keep period as gate entries. Sent to Prima
Home as `gate.refused` (01). The OM is told of `id_face_mismatch` and `id_name_mismatch` at once (W2.17).

### 3. Unknown exit (4.8 item 5; W2.16)

Never write an exit nobody saw. Add `GateInsideCheck`: gateEntryId, at, outcome (`left_unseen`, `staying`, `not_found`,
`unknown`), note, by. Written by the patrol from the still-inside list at the estate's cut-off hour (04). The entry keeps
`outAt = null`; lists show the outcome as its own state, and Unknown is never shown as left.

### 4. Keep period per site (4.8 item 6; L-013)

Add `keepYearsHome` to SITE-GATE (Unverified, default 7) and a per-site setting inside `keepYearsMin`..`keepYearsMax`
(2 to 7), set by the PDPA officer or the Chief of Staff with a reason. `keepUntil` uses the site's value at insert time. Do
not shorten records already saved. The 2-year no-delete lock stays. Note in the PR: "One period for both systems is still
open (L-013)".

### 5. Photos out of the database, and a quick look-up (4.8 item 8)

- Store gate photos, refusal photos and signature photos in the existing file store (`apps/api/src/file-store.ts`,
  write-once) by SHA-256; the row keeps ids and hashes only. Keep the current in-database path working for old rows.
- `photoRef` for Prima Home is a signed link valid 10 minutes, made per request through the feed, readable only for the
  estate tied to that site (02). Faces only; never the ID card picture.
- Index for "still inside": `(site_id, out_at) WHERE out_at IS NULL`, and `(site_id, received_at)` for the daily gate
  check (W2.18). Add a test that the still-inside query on 200,000 synthetic rows uses the index.

## Acceptance checks

- A Prima Home gate entry saves unit, pass and answer, and cannot be changed afterwards except its exit and
  `peopleCountOut`.
- A refused visitor is a `GateRefusal`, not a gate entry, and is sent as `gate.refused` without the guard's details.
- A visitor not seen leaving stays with `outAt` null; the patrol's `left_unseen` is a separate record.
- Changing a site's keep period does not change `keepUntil` on rows already saved.
- No gate photo bytes in new database rows; the photo link expires after 10 minutes and is refused for another estate.
- Existing gate tests (`apps/api/test/site-gate.test.ts`) still pass for non-Prima Home sites.
