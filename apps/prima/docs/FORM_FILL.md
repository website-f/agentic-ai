# Prima fills, staff confirm (form engine)

Fauzan, 28 Nov 2026: "Map the easiness of doing things. And make sure system automation do more than people need to key in", then "Proceed to do". This follows the ease-of-work map of 28 Nov 2026, which found that Prima did 59 of 495 workflow steps. It also found that the 147 small forms opened empty, that 71 boxes asked staff to type internal ids, and that only 2 small forms offered Isi automatik.

Code: `apps/web/src/views/form-fill.tsx`, used by `OpForm` in `apps/web/src/views/ItPolicyPanel.tsx` and through it by every screen that uses the shared small form. Test: `apps/web/test/form-fill.cjs` (synthetic values, runs in CI).

## What changes for staff

1. **Pick, don't type codes.** A box for a company, office staff member, guard or site shows names. The record's id still travels with the form. Lists come only from what the server already shows this person:
   - companies: `GET /companies/names` (every group company once module company-names-v1 is run; before that, the companies in `GET /me`)
   - office staff: their org chart
   - guards: `people` for the working company
   - sites: `sites` for the working company

   If a list is empty or refused, the old typed box stays. "Taip ID (tiada dalam senarai)" also keeps the typed box for anyone who is not listed. Screens can pass their own list on a box (`pick`, or `ol` names on a select). Rental units and firearms now show their code or tag, not an id.
2. **Fill what Prima knows.**
   - "Done on" dates (on, date, paidOn, receivedOn, trainingOn ...) start at today in Malaysia time.
   - Month boxes asking for YYYY-MM start at this month.
   - `companyId` starts at the company the person is working in, when they have access to it.
   - Prima never fills expiry, due, end, start, "blank =", "kosong" or optional boxes.
3. **Remember the last pick.** Name lists and plain choices on a repeat form start at the person's last pick. This is per person and per form box, and is kept only in this browser. Decisions, outcomes, statuses, causes, severities and yes/no boxes are never remembered.
4. **Isi automatik wherever a form takes a paper.** When a form has a proof or photo box and its screen did not set its own Isi automatik, Prima works out the paper kind from the form's action and title. The kinds are invoice, quote, receipt, insurance, licence, permit, certificate, fuel, contract, letter and other. The paper's date, amount, reference, expiry, due, issue or start date then goes into the matching box. The rules are the same as `docs/KEY_IN_HELPER.md`: the phone reads the paper first, values are marked for checking, and Send waits until the person has checked them. Local-only papers never leave the device.

Nothing is decided or sent by Prima. The person still presses Send, and the server checks every value and permission as before. No database module, no server change and no new switch are needed.

## Measured on main 413f3bd

Static count of the small-form field lists, run by the counter used for this change (not shipped):

| | Before | After |
|---|---|---|
| Boxes that show names instead of a typed id (engine) | 0 | 31, plus Rental units and firearms by name |
| Boxes Prima fills when the form opens | 0 | 47 |
| Small forms with Isi automatik | 2 | 24 |

## Company names for central staff (module company-names-v1)

Fauzan, 28 Nov 2026: "Ok". An office account (director, PWVSB officer, company manager or admin executive) picks any group company by name through `GET /companies/names`. The list holds each company's id and name only. Supervisors, site devices and guards get none.

The names come from `prima.company_names()` in `db/modules/company-names-v1.sql`. The module is not on the release list; run it with `infra/run-db-migration.sh`, staging first. The company wall on `prima.companies` does not change, and picking a name grants nothing, because every action still checks the company wall. Until the module is run, forms list only the companies the person already sees.

## Not covered yet

- Asset, item, vault, request and payment ids on IT, Inventory and Asset screens still use a typed box. These boards do not carry a list today.
- Forms that are not `OpForm`, such as ACT's form, the guard roster engine and short stays, are unchanged.
