# Staff ease recheck (29 November 2026)

Fauzan, 29 Nov 2026: "So now recheck everything. Does we missed something. Check also ui/ux of the system. Make my staff
life easier. Let system do more work."

The test version was opened as 19 staff, from patrolling officer to CEO. Every screen in their menus was visited (769
visits), on a computer and a phone, in English and in Bahasa Melayu. No screen crashed. The findings are in the review
doc (U1-U8 screen problems, P1-P6 jobs Prima can take off staff).

## Batch 1 (built, source only, no database module)

- **Home to-do list (U1).** Three or more lines of one kind fold into one line with a count, for example "Guards rostered
  who cannot work (10)". The line opens in place to show every one of them. The old cut at 40 lines is gone, so every
  line can be reached (`apps/web/src/views/Home.tsx`: `groupHome`, `groupTitle`).
- **Guard clock alerts (U2, P6).** The person in charge (PIC) keeps the alert that repeats every 5 minutes.
  - On the Company Manager's Home, an alert is listed by name only when nobody has acted for 30 minutes (rule
    ATT-ESCALATE-CM, Policy: Fauzan confirmed 29 Nov 2026). Younger alerts show as one line, "N guard alerts with
    the officers now".
  - A guard who is already alerting is not listed a second time as a no-show.
- **Menus (U3).** After sign-in, Prima asks ACT, Integrity checks, IT purchase fulfilment, Requests and Websites once
  whether they hold anything for the person. A screen that refuses the person, or says it has nothing for their post,
  leaves the menu (`apps/web/src/quiet-screens.ts`).
  - A network fault keeps the screen in the menu.
  - The screen stays reachable by its link, and the server still checks every call, so no permission changes.
- **Bahasa Melayu (U4).** The Home and alert lines Prima writes now come out in Malay: about 60 sentence patterns and 50
  fixed lines in `apps/web/src/i18n.ts`. Two lines the server wrote in Malay are now English, so the English screen is
  English too: KDN renewal "companies not yet accepted by KDN", and toolbox "meetings not confirmed within 2 weeks".
  Long screens elsewhere still carry English lines.
- **Site survey (U7).** The page has its normal side margins.
- **Acting head (U8).** On Home, the form waits behind "Going away? Name who acts" until it is needed. An acting line
  that is live or coming still shows in full.

Tests:
- `packages/core/test/staff-ease.test.ts` checks alerts at 07:20, 07:40 and 09:00 (fresh against escalated).
- `apps/web/test/home-group.cjs` checks folding and the Malay lines.

## Batch 2 (built 29 Nov 2026, Fauzan chose "Build both batches", source only, no database module)

- **Replacement guard (P1).** On Company today, each guard rostered who cannot work has "Find a replacement for N
  shifts". Prima asks the roster's own candidate list for each coming shift and picks: allowed to work, spread over
  different guards, normal rate before overtime. The person sees the picks and presses "Confirm N swaps"; each swap is
  the ordinary roster change, checked again by the server. A shift with nobody suitable stays to be filled by hand.
  Only someone who may change that site's roster (site officer, OM and above for their sites) gets the button; the
  Company Manager sees who does it.
- **Mileage rates (P2).** A month the Chief of Staff has not set runs on the last published rate per vehicle (rule
  CLAIM-RATE-CARRY, Policy), so staff can claim from the 1st. The Chief of Staff sees "mileage rates carried
  forward" in the first week and changes a rate only if it changed (`claimRateFor` in `service.ts`).
- **Guard papers (P3).** The site or patrolling officer's Home lists the papers of guards rostered at their sites that
  expire within 60 days, stronger at 30 and urgent at 14 (rule PAPER-REMIND, Policy), so the officer reminds the
  guard on post. Every Monday the Company Manager and Admin Executive get one line, "N guard papers run out in the next
  14 days", naming them. The Admin Executive's list of guard papers is no longer cut at 15. The guard phone app is not
  changed.
- **FWM (P4, P5).** "Acknowledge all N" takes one note for every paper waiting for the person. Under "Dates differ",
  where Prima's date has passed and the JA app has a later one, Prima suggests the JA date and "Use the JA date for
  these N" records them in one go; the rest stay on the earlier date.
- **Long screens (U5).** Any table over 25 rows opens with its first 20 and "Show all N rows"; one press shows all, and
  a table filtered to 25 or fewer shows in full (`apps/web/src/long-tables.ts`). Printing shows every row.
- **Phone tables (U6).** On a phone, a table of four or more columns shows each row as a card, each value under its
  column name, instead of scrolling sideways.

Tests:
- `packages/core/test/staff-ease.test.ts`: CLAIM-RATE-CARRY and PAPER-REMIND (officer lines, Monday list only on Monday).
- `apps/web/test/home-group.cjs`: the batch 2 Malay lines and the JA date suggestion.

Fauzan confirmed the numbers on 29 Nov 2026 ("Proceed comfirm"): 30 minutes (ATT-ESCALATE-CM), carrying rates forward
(CLAIM-RATE-CARRY), 60/30/14 days and the Monday 14-day list (PAPER-REMIND). All three are Policy.

## Bahasa Melayu coverage (retest of 6 Dec 2026, step 4)

The screens are written in English and the screen translator swaps what its table knows. `scripts/bm-coverage.cjs`
(run in CI) reads every screen file and fails when a file gains English text the table cannot translate; the known
remaining pieces are listed in `apps/web/i18n-gaps.json`, which should only shrink. Add the Malay to
`apps/web/src/i18n.ts`, or mark text that must stay English with `data-no-translate`. `--top 20` lists the files with
the most English left. The 20 busiest screen files (My work, Clock, Leave, Claims, Guards, Attendance, Roster, Sites,
Cases, the site device, My duty, Company office, Company today, Reports, Meetings, Memos, Requests, Report a problem,
the guide card and Group) now have no English left in their own text; panels from other files and text the server sends
are still being worked through.

## No dead-end screens (retest of 6 Dec 2026, step 2)

A menu screen or tab that only ever opened to a refusal is no longer offered (`apps/web/src/quiet-screens.ts`):
Marketing and Tenders & quotes for Marketing staff while the desk is paused, Guards for IT staff with no company access
line, Org chart, Staff posts and Train my team for the company secretary, and the Agreement papers tab for company
managers (PWVSB credit). A first screen that turns out empty gives way to the person's next screen. The IT policy board
(Polisi IT) is read only, so ACT, HR and the Finance Director now open it. Any refusal that still shows reads as one plain
sentence in the screen language (`apps/web/src/refusal.ts`); the server's message is unchanged. No module.
