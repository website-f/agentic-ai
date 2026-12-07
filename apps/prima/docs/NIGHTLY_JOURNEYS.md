# Nightly browser journeys (retest of 6 Dec 2026, step 7)

Fauzan, 6 Dec 2026: "Steps 1 to 7, in order". The retest found 20 of the 61 browser journeys outside the automatic
checks, and some had gone stale because they depended on the day they were written.

- `scripts/run-all-journeys.cjs` runs 58 journeys (all but the three guard cash journeys, which have their own pull request job) one after
  the other on the test version with
  made-up data, and writes each journey's log and screenshots under `JOURNEYS_OUT` (default: the system temp folder).
  Give names to run only some: `node scripts/run-all-journeys.cjs site-pnl tender-flow`.
- `.github/workflows/nightly-journeys.yml` runs them every night at 02:30 Malaysia time and on demand (Actions >
  Nightly browser journeys > Run workflow, optionally with names). Logs and screenshots are kept 14 days.
- Fixed date: `scripts/journey-clock.cjs` makes the journey and every page it opens believe it is `JOURNEY_DATE`
  (default 9 Dec 2026, 10:00 Malaysia time) while the clock keeps running, so a journey does not pass this week and fail
  next month. Run with another date to check a month end: `JOURNEY_DATE=2026-12-31T17:00:00+08:00`.
- Journeys that use people outside the IT pilot get a served copy with the pilot limit off on 127.0.0.1:5180; the built
  file is never changed.
- The pull request checks keep running their own set (ci.yml); the nightly run is the full set. A full run takes
  about an hour.

Run on 6 Dec 2026 with the date fixed at 9 Dec 2026, test version from main 3f7c01a: all 58 pass.

Brought up to date in this change:

| Journey | Why it failed | Fix |
|---|---|---|
| keep-and-board-pay | It expected the board pay change to start in December, written when November was the month sent for approval | Reads the month after today |
| site-pnl | Tables over 25 rows now open with 20, and on a phone wide tables are cards with the column title in `data-label` | Shows all rows first; reads the column title from the card |
| cms-phone-fallback | The fallback is now off unless switched on, and the sheet is locked to the operator's key (review of PR #263) | Switches it on for its own test server; checks the sheet is kept but not readable |
| tender-flow | "Home line opens the tender" depended on today's date | Passes on the fixed date; no change |
