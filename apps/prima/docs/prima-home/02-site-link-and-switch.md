# 02. Tie a site to a Prima Home estate, and switch Prima Home on per site

Plan references: Master Plan V3 Part 4.1 ("Gate on or off per site"), 4.2 ("Scope comes from the key"), 4.6 (when a site
changes hands), 4.8 items 1 and 2; feature K11; workflow W1.1 (set up a new estate: "The estate is linked to its Prima Secure
siteId and companyId at this step. Nothing is copied from Prima Secure").

## Goal

A Prima Secure site can be tied to one Prima Home estate for a dated period, by a named person. Only while that tie is
active, and only when Prima Home is switched on for the site, do the Prima Home screens show on the site device and do
messages flow for that site.

## Build

1. **Table** `primahome_sites` in `db/modules/primahome-link-v1.sql` (same module as 01): id, companyId, siteId, estateId,
   from, until (null = open), authorisedBy (userId), authorisedAt, reason, screensOn (bool), screensOnBy, screensOnAt,
   endedBy, endedAt, endReason. One open tie per site and one per estate. Write-once rows; a change is a new row that ends
   the old one.
2. **Screen**: Sites > site > Prima Home. The OM covering the site asks, the company manager approves with a comment, never
   their own request (the existing two-person pattern). Fields: Prima Home estate id (pasted from Prima Home's estate
   page), from date. IT then adds the key scope (01, `PRIMAHOME_IN_KEYS_JSON`).
3. **Switch** "Prima Home screens on this site device", next to the existing switch that turns visitor check-in off for a
   site with its own gate system. Same pattern, same people. Off by default.
4. **Scope check**: the inbound feed applies a message only when the key covers the site and estate (01) **and** an open
   tie in `primahome_sites` matches companyId, siteId and estateId on the message's `occurredAt`. Otherwise `held`, reason
   `no_site_tie`.
5. **When a site changes hands** (4.6): ending a tie on a date stops messages for that company from the next day. A new
   company's tie starts a new row. Each company sees only messages and gate records from its own period. The old company's
   key scope is removed by IT on the end date; the screen shows a reminder until it is.
6. **When the contract ends altogether** (plan W12.5): end the tie; the site device drops passes, unit roll and parcel codes
   for that estate at its next sync; gate records stay under SITE-GATE's keep period.

## Rules

Add rule `PRIMAHOME-SITE` in `packages/core/src/rules.ts`, Unverified: `{ approveRole: 'company_manager', endNoticeDays: 0,
keyRemovalReminderDays: 1 }`, source "Master Plan V3 Part 4.6; Fauzan, 4 Dec 2026 (DEC-013)".

## Acceptance checks

- A pass for an estate tied to site S reaches only site S's device.
- A message for site S after its tie ended yesterday is `held`, `no_site_tie`.
- With the tie active but the screens switch off, messages are saved but the device shows no Prima Home screens.
- Company B, taking over site S on 1 March, cannot see gate records or messages of company A dated before 1 March (RLS
  test).
- The OM cannot approve their own request.
