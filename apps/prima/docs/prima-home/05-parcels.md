# 05. Parcel desk on the site device

Plan references: Master Plan V3 Part 4.3 (parcel collection code check), 4.4 (parcel event), 4.5 (offline parcel
collection), 4.8 item 2; features K5, C1 to C5, C15, C16; workflows W3.1 (parcel arrives), W3.2 (collection), W3.3
(uncollected parcels), W3.4 (lost or wrong parcel), W3.5 (return by courier). Prima Home is master for parcel custody;
the device records what the guard did and Prima Secure passes it on.

## Goal

The guard logs a parcel in under 30 seconds and hands it over by code in under 20 seconds, with a shelf count at every
shift change, so no parcel is unaccounted for.

## Screens (Gate section, Prima Home sites only)

1. **Parcel in** (W3.1): photo of the label, pick the unit (or "unit not known"), pick the shelf, tick large or cold.
   If the unit's standing rule says `no_parcels`, the screen says so and the courier is turned back (event `refused_rule`).
   The photo is masked before it leaves the device: blur every line of the label except the unit and the name on it (a
   simple box blur of regions the guard taps, default the whole label except one box the guard drags over the unit). Store
   the masked photo in the file store (03); the unmasked one is never uploaded.
2. **Collection** (W3.2): the resident shows the 6-digit code. The device holds, per parcel, `salt` and `codeHash`
   (SHA-256 of salt + code) from `parcel.code`, and checks locally, so it works offline. Wrong code: the shelf is not shown;
   after 5 wrong tries the parcel is locked for the office. The code itself is never logged or stored in clear.
   Collected: time and who collected (role and name as the resident gave it).
3. **Correction**: within the same shift the guard can reopen a wrong hand-over; after that it is a W3.4 report. A
   correction is a new event; custody history is never erased.
4. **Shift count** (W3.3): at each shift change the device shows the shelf list; the incoming guard confirms each
   parcel or marks it missing. Any difference is an exception to the OM at once.
5. **Return to courier** (W3.5): pick parcels, courier name and photo of the hand-over slip.

## Message

`parcel.event` (Prima Secure to Prima Home, 01):

```json
{
  "parcelId": "pcl_... (made on the device for intake, Prima Home's id after that)",
  "event": "received | collected | exception | correction | shift_count | returned | refused_rule | locked",
  "unitLabel": "B-12-03",
  "shelf": "S3",
  "large": false,
  "cold": false,
  "maskedPhotoRef": "...",
  "collectedByRole": "resident | family | helper | other",
  "collectedByName": "as given",
  "shiftCount": { "expected": 14, "confirmed": 13, "missing": ["pcl_..."] },
  "note": "",
  "deviceAt": "...",
  "serverAt": "...",
  "sentLate": false
}
```

No guard name or staff number. Prima Home replies with `parcel.code` for each `received` parcel (it makes the code and
sends it to the resident; the device only gets the hash). `parcel.code` carries `intakeId` (the device's own id) and
`unitLabel` so the device matches it to the parcel it took in; after that `parcelId` may be either id. For "unit not
known" the device sends `unitLabel: "unit_not_known"`; the office matches it and only then is a code sent.
`shift_count` events need no `parcelId`; `shiftCount.missing` lists parcel ids of either kind.

## Storage

Table `home_parcel_events` in `db/modules/primahome-link-v1.sql`: write-once, one row per event, RLS by company, with
the guard's details kept here only. Keep 12 months (rule `HOME-PARCEL`, Unverified, `{ keepMonths: 12, wrongTries: 5,
remindHours: [24, 72], officeAfterDays: 7 }`).

## Acceptance checks (Part 5.2, module C)

- Right unit and shelf; masked photo stored, unmasked never uploaded.
- Wrong code: shelf not shown; 5 wrong tries lock the parcel.
- Collected twice: the second is refused on the device and offline then reconciled as an exception.
- Offline intake: parcel saved and sent once when the line returns.
- A difference at shift count reaches the OM.
- A guard's identity is not in any `parcel.event`.
