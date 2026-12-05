# Location readings: 12 months and holds (Fauzan, 1 Dec 2026)

Decision card "Keep 12 months, holds as proposed" (1 Dec 2026), after Fauzan's audit question on the 90-day delete:
"What if has issue later?" and "The timing for the issues to be resolved are uncertainty".

## What changed

- Guard phone readings (rule OPS-GUARD-PHONE `keepPingsDays`) and staff clock readings (rule HR-STAFF-KEEP) are kept
  **365 days** (was 90). The PDPA notice to staff must say 12 months.
- The daily clean-up (`apps/api/src/purge-locations.ts`, PDPA officer's weekly OK still needed) never deletes a reading
  under an open hold (rule LOCATION-HOLD, `packages/core/src/location-holds.ts`):
  - **an open site case** (any status but closed) keeps the guard phone readings at that site from 7 days before to 7
    days after the case was opened;
  - **an open SOCSO claim** (not CLOSED) keeps that person's readings around the incident;
  - **an open HR case** keeps that person's readings around the day it was opened;
  - **a location hold** keeps one person's readings for the dates it names.
  The hold lasts as long as the record or hold stays open, however long that takes. The 7 days either side are
  proposals.
- The audit entry of each clean-up run says how many readings were kept under a hold.

## Location holds

People > person > **Keep location readings**: HR, the HR Director, the Operations Director (or deputy, or the COO), the
OGM, ACT, the PDPA officer, PWVSB legal and group leaders, inside their company access. A hold names the first and last
day and a reason; it is released with a reason (any of the same people), never deleted. Both are on the audit log
(`location.hold.place`, `location.hold.release`). IT and everyone else are refused by the server.

Needs module `db/modules/location-holds-v1.sql` (company wall, no DELETE for the app login). **Not on the release list
and not on the staging off-list**: install only with Fauzan's go-ahead. Until it is installed the person page says the
module is needed, and the clean-up still keeps what open cases, SOCSO claims and HR cases cover.
