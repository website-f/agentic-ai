# Audit fixes from Shahirah's walkthrough (Fauzan, 1 Dec 2026)

Fauzan answered the recommendations on 1 Dec 2026: "1. Proceed 2. Proceed 3. Proceed 4. Proceed 5. Read only names and
staff number 6. Ok". Source only, no new database module. Item 6 (a staging check step for a test record) was skipped.

## 1. Contract-end take-back (rule CLOSE-OUT, Policy)

- When the last contract covering a site ends (within the last 120 days) and no take back is recorded, the OM covering
  the site gets a to-do (warn, then crit after 7 days). After 7 days it goes to the Operations Director (private site) or
  the OGM (government site); after 14 days to the COO on the home page.
- The storekeeper counts what arrived at the store from each take back (every line, including zero). What is missing is
  counted from the store's count, not the OM's.
- Each missing item stays open: the OM explains it (at least 10 characters), then records it recovered with a
  time-marked photo, or the COO writes it off with a reason. Nothing is written off before the explanation.
- Site stock and fittings shows the to-do list, open missing items per site (ACT's flag list) and store counts waiting.
- Code: `packages/core/src/cleaning-service.ts` (`closeOutHome`, `confirmTakeBackReceipt`, `settleMissing`),
  `SiteKitRecord.received` and `missing` in `site-kit.ts`. API: `POST /sites/:id/close-out/:recordId/received` and
  `POST /sites/:id/close-out/:recordId/missing/:itemId`.

## 2. Client slip (OPS-7)

- After the 10th, each client with no signed slip for last month is on its company manager's home to-do, by name.
- The month's invoice (Clients > client > Record an invoice sent) waits for the slip. The COO may let one month's
  invoice go before the slip with a reason (`waiveClientSlip`, audit `client.slip_waived`); the slip is still owed.

## 3. Site man-hours (OPS-8, rule SITE-HOURS)

- The OD (private) or OGM (government) gets a to-do on Regional ops for each site heading over its man-hours this month
  (pace or roster over), or over without approval (this month, or last month until pay).
- From 3 days before pay (wages due by the 7th, so from the 4th) a site still over last month without approval goes to
  the COO's home to-do. Approving the hours with a reason clears both.

## 4. Audit map wording

The workflow audit map shows pinned main screens as "top of the menu" for the posts that have them, has the Marketing
desk flows closed (TENDER-COMPANY-ONLY), and corrects the Duty / My details and site tasks lines.

## 5. IT sees guard names only

IT staff open Guards and see name and staff number only, read only, for companies they hold access to
(`GET /companies/:id/guard-names`). IT cannot open the full guard list or any person's record (refused on the server).
Without a company access line, IT sees no guards.
