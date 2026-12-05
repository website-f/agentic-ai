# Integrity checks

Fauzan, 28 Nov 2026: "review and recheck anything more workflow or job we missed. And also find the way anyone to try
fool the sistem". The recheck doc "Prima recheck: missed workflows and ways to cheat" lists 22 tricks (T1-T22) and 9
missing workflows (W1-W9). On the decision card Fauzan chose **All three batches**. That covers everything except T16
(split purchases, waits for the purchase bands), W7 (mandatory leave for money posts), W8 (site keys register) and W9
(lost and found). At 11:21Z he added two points: the company manager confirms client slips, because they handle all
client relations, and extra site hours stay with the OD (private) or OGM (government) on their own lines. So there is no
second approval for extra hours, and ACT gets a flag-only list instead.

Source only. Nothing here is merged, migrated or switched on until Fauzan says so.

## Database module

- `db/modules/integrity-v1.sql` holds one table, `prima.integrity_recs`, with:
  - the company wall;
  - no deletes;
  - identity that never changes (id, company, kind, person, creator);
  - append-only history;
  - an ask that stays decided once it is decided.
- The module is **not on the release list**. It runs after the merge with `infra/run-db-migration.sh`, staging first.
- Until the module runs:
  - every hook below is skipped, so pay, final pay, clocks and posts work as before;
  - the screen says "Not installed yet".

## Where each check lives

| Trick or gap | What Prima does now | Who |
|---|---|---|
| T1/W2 bank CSV edited after download | Finance loads the bank's result file once the month is paid. The person who recorded the month as paid cannot load it. Prima matches every line by account digits and amount. Lines that differ go to the FD, and ACT sees them (`bank_result_mismatch`). Only the last 4 digits are kept. | Finance loads, FD or CEO reviews |
| T2 two staff on one salary account | The second sign-off on a bank change is refused when another active person already has that account. Supplier bank checks compare digits only, so spaces and dashes do not hide a staff account. ACT also lists `staff_shared_account`. | HR Director + Finance |
| T3 office staff not linked to a vacancy | A new office staff member's first salary (hired on or after the `firstPayFrom` date) is a pay-run blocker until the HR Director confirms a real person. That means either the hired applicant of a CEO-approved vacancy, or seen in person with a photo. | HR Director |
| T4 client slip forged | Prima picks some of last month's client slips each month (the same pick every time). The company manager confirms each one with the client and names who they spoke to. If they uploaded the slip themselves, the COO confirms it. A "not confirmed" goes to ACT. | Company manager, or the COO |
| T5 money posts set alone | A post that handles money, pay, stock or controlled items (`MONEY_POSTS`) waits for a second of the CoS, DCoS or CEO. The second person confirms the same person, post and detail. The asker can withdraw it, and the second person can refuse it. | CoS, DCoS, CEO |
| T6 CEO account in other hands | "Done as the CEO this week" lists every action of the CEO account for the Chairman, the Vice Chairman and the ACT Director. | Chairman, VC, ACT Director |
| W6/T9 ghost staff and guards | ACT draws a proof-of-life sample of each company once a quarter. The company manager or the OM sees each person with a photo. ACT also lists `ja_paid_no_attendance`. | ACT, company manager, OM |
| T10 extra site hours silence the flag | Approval stays with the OD or OGM. ACT lists `site_hours_big` (over the monthly hours, or approved many times). Flag only. | ACT |
| T11 edited receipts | `receipt_signs`: editor names in the file, the same receipt total twice, or round amounts. Flag only. | ACT |
| T12 fake GPS | The company office shows a 6-digit code for the day. Staff type it after clocking in, and a wrong code is flagged (`PLACE_CODE_WRONG`). A location more exact than a phone gives is flagged (`GPS_TOO_EXACT`). | Company office, staff |
| T13 face on a phone screen | Prima picks some clock photos each month. The company manager or HR says whether each one is the same person. | Company manager, HR |
| T14, T15, T18, T21 | ACT lists: `quote_links` (linked suppliers), `interest_purchase` (declared interest), `approval_pairs` (two people approving each other), `fast_approvals` (large approvals at night or within minutes). | ACT |
| T17 resort discounts | More than 10% (`discountDirectorPct`) under the price list is entered only by the Asset Director. This applies to homestays and to resorts. | Asset Director |
| T20 COI/ABC without a form | The supplier's conflict-of-interest and anti-bribery dates are set only with the signed form attached. | Procurement |
| W1 exit clearance | Final pay waits while the leaver still has an open Prima account, an IT device, store items, a cash advance or an overpayment. The HR Director can release it earlier, with a reason. Applies to last days on or after `exitFrom`. | HR, HR Director |
| W3 overpayment recovery | The overpayment is recorded, then a signed plan, then repayments by Finance. Only the HR Director can write it off, with a reason. | HR, Finance, HR Director |
| W4 client price revision | After a wage or statutory change, record the new rate, the letter sent and the client's answer. | Company manager, COO |
| W5 access review | The HR Director reviews every Prima account every 90 days, never their own. | HR Director |

All the numbers are in rule `INTEGRITY-CHECKS` in `packages/core/src/rules.ts`. Fauzan confirmed them on 28 Nov 2026
("Yes", 12:52Z), so the rule is **Policy**. The start dates `firstPayFrom` and `exitFrom` are 1 December 2026.

## What is not built

- T16 split purchases, W7 mandatory leave, W8 keys register and W9 lost and found: built on 29 Nov 2026 (`docs/FLOW_GAPS.md`, batch 5).
- Built 2 Dec 2026 ("I want all is built"): the in-app camera keeps a 64-bit picture fingerprint taken before the stamp
  (`packages/core/src/photo-hash.ts`), and ACT's flag lists show camera photos on different records that look the same
  (`similar_photos`, 4 of 64 points or fewer) and one receipt file attached to two claims (`receipt_file_twice`). The
  e-Invoice QR or MyInvois link is read on the phone (`einvoice-qr.ts`, Scan e-Invoice QR), and one e-Invoice paid or
  being paid in any company is refused. The fingerprint comes from the phone, so a missing match proves nothing.
- T7 (direct database edits) and T8 (sample accounts) are deployment tasks, not code. They are in the recheck doc.

## Code

- `packages/core/src/integrity.ts`: `IntegrityService` (one door `act(user, op, input)`), with `matchBankResult`, `samplePick` and the ACT groups.
- Hooks in `service.ts`:
  - `decidePayChange` (T2)
  - `purSupplierStep` (T2, T20)
  - `staffPayBlockers` (T3)
  - `setFinalPay` (W1)
  - `staffClockIn` / `staffClockOut` / `staffEnterPlaceCode` (T12)
  - `actAnomalies` (ACT lists)
  - the home items
- Other hooks:
  - `staff-posts.ts` `setPost` (T5)
  - `short-stays.ts` and `am-extras-service.ts` booking add (T17)
- Server routes:
  - `POST /integrity/:op`
  - `POST /staff-clock/place-code`
  - the supplier step now takes `proof`
- Screen: **Integrity checks** (`apps/web/src/views/Integrity.tsx`).
- Tests: `packages/core/test/integrity.test.ts`.
