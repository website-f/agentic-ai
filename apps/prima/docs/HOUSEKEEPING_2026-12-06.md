# Housekeeping after the 6 Dec 2026 retest (step 6)

Fauzan, 6 Dec 2026: "Steps 1 to 7, in order". This step fixes the slop findings S2, S3, S5, S6, S7, S8 and S9 of the
retest report. No database module, no change to what any person may do.

| Finding | What changed |
|---|---|
| S2 squashed code, no tidy-up tools | Prettier (`.prettierrc.json`) and a correctness-only ESLint (`eslint.config.mjs`), both in CI (`npm run lint`, `npm run format:check`). 75 squashed one-line files are formatted. `.prettierignore` lists the formatted files; the rest of the repo is formatted in one go once the open pull requests have merged, then its `**/*.*` line goes. 12 squashed files stay as they are because tests read their source text word for word (the IT pilot contract tests); they are formatted with those tests. |
| Lint findings | Two real ones: Guard pay > Public holidays called its hooks after an early return, so the screen could crash when the holiday source changed after a save (fixed); the job email readiness check throws from `finally` on purpose (kept, with the reason written beside it). |
| S3 money formats | `apps/web/src/money.ts` (`rm`, `rmOr`). 38 screens that each had their own copy of the same RM1,234.50 format now use it. Screens with a different format (no thousands comma, whole ringgit, "RM 1,234") are left for a separate change, since their output would change. |
| S5 junk files | `undefined/` and the four root screenshots are deleted. The cause: browser checks wrote screenshots to `process.argv[2]`, which is `undefined` when no folder is given, or to the folder they were started from. `scripts/browser-shots.cjs` now picks the folder given, else `$UAT_SHOTS_DIR/<check>`, else the system temp folder (33 checks). `.gitignore` refuses `undefined/`, root PNGs and `*-uat/` folders. |
| S6 docs | README rewritten to today's state. 12 dated hand-overs, local test reports and review notes moved to `docs/archive/`. CLAUDE.md is slimmed in its own pull request (fix plan item 5). |
| S7 leftovers | 19 blank lines at the top of `i18n.ts` and the always-true wrapper round the phone More button removed. |
| S8 developer words | The JA salary and roster upload help names each column in words, with the file's column name in brackets. |
| S9 View as groups | In the test version's View as list, Branch Managers and website content owners have their own groups. |
