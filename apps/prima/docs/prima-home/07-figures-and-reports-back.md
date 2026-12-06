# 07. Device status, service figures and the monthly report back to Prima Home

Plan references: Master Plan V3 Part 4.4; features J2 (daily proof of guards), J3 (monthly security report), K10 (what
Prima sends back), D17 (patrol proof), J4 (ask for a change in guarding); quality bar Part 5.1 ("every contracted shift
has a figure with a source, or shows Unknown").

## Goal

The estate office sees, without guard names, whether the guarding it pays for was delivered. Build 1 uses figures the OM
keys in and approves; the automatic feeds follow when attendance and patrol data reach Prima Secure.

## Build 1

1. **`device.status`** every 5 minutes per Prima Home site: siteId, deviceOnline, lastSeenAt, lastSyncAt, queuedEntries.
   "Device on" and "figures fresh" are separate facts.
2. **`service.figures`** when the OM approves a day's or month's figures (Sites > site > Prima Home > Figures):

   ```json
   {
     "period": { "kind": "day | month", "from": "2026-12-01", "to": "2026-12-01" },
     "figures": [
       { "name": "guards_contracted", "shift": "D", "value": 4 },
       { "name": "guards_present", "shift": "D", "value": 3 },
       { "name": "shortfall_action", "shift": "D", "text": "Relief guard from 09:30" },
       { "name": "patrol_rounds_done", "value": 11 },
       { "name": "patrol_rounds_missed", "value": 1 },
       { "name": "incidents_closed", "value": 2 }
     ],
     "source": "roster | clock | JA file | OM count",
     "checkedByRole": "om"
   }
   ```

   A figure not recorded is left out, never sent as 0; Prima Home shows it as Unknown. A correction is a new message with
   a higher revision.
3. **`report.monthly`** on the 1st: start from the client report link (`docs/CLIENT_SHARE_LINKS.md`) and the client
   service report Prima already makes on the 1st (`docs/AUTO_MONTHLY_REPORTS.md`). Security matters only, shortfalls and
   what was done, the gate spot-check results (04 F), no guard names. It waits for the OM's check before it is sent
   (client reports always wait for a person). Payload: month, fileRef (a signed link valid 7 days), summary lines.
   Prima Home records the office's acknowledgement.

## Later (built now, switched on per site when the data exists)

- `duty.coverage` daily from published rosters and clock-ins (needs guards on Prima Secure's clock, not JA).
- `patrol.rounds` daily, delayed by 24 hours, by area (D17: never live, never detailed enough to predict a patrol).
- `incident.summary` when a case closes: reference, date, kind, severity, status; residents see it only after the OM
  approves a nameless notice.
- Inbound `complaint.service` lands on the client board as `via: portal`; `guarding.change_request` goes to the OM.

Each behind a per-site switch, off by default.

## Acceptance checks

- A figure the OM did not enter is absent, not zero.
- No message in this file carries a guard's name, staff number or pay.
- The monthly report is not sent until the OM checks it.
- With the link down, Prima Home shows Unknown with the last update time (01 heartbeat).
