# CMS: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## CMS officer visits and site runbook (Fauzan, 2 Dec 2026)

"Built" (the audit found both still planned). Source only (`docs/CMS_VISITS_AND_RUNBOOK.md`,
`packages/core/src/cms-patrol-runbook.ts`). CMS > Officer visits shows each visit on today's published officer routes
against the site visit the officer started: done, late, due, missed (30 minutes after the planned end) or to come, plus
visits off the plan; a missed one is a CMS alert naming the OM; CMS calls, changes nothing (rule CMS-VISIT-WATCH,
Unverified, no module). Sites > site > CMS runbook: the OM covering the site writes, per kind of alarm, CMS's steps, the
most CMS may send to the site device and whether CMS may call the police or Bomba; the company manager approves or sends
back with a comment, never their own writing; only the approved version counts, and a CMS message above it is refused
(rule CMS-RUNBOOK, Unverified). Needs module `db/modules/site-runbooks-v1.sql` (not on the release list; last on the
staging catch-up list); before it CMS works as before and the screen says the company decides.
