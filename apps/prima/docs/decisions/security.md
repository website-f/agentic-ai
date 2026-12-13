# Security and location privacy: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Security checklist review (Fauzan, 30 Nov 2026)

The 18-item checklist is reviewed in `docs/SECURITY_CHECKLIST_REVIEW.md` (source only). Every request body's data-URL
files are checked by their first bytes (`apps/api/src/upload-check.ts`): a picture, PDF or video label must match the
contents. Dependabot opens one grouped minor/patch update a month (`.github/dependabot.yml`). No module.
Both open items built 1 Dec 2026 ("Can we fix them?"), source only: the last 23 changeable tables (IT, website, memos,
products, report, CMS and tender settings, `ja_syncs`, `m365_usage_days`) get walls in module
`db/modules/group-lists-walls-v1.sql` (not on the release list; last on the staging off-list); `users`, `grants`,
`schema_info`, `speak_up_handlers` and `ai_spend` stay without one because the app login cannot change them. The
`/api/health/*` detail pages need `HEALTH_DETAIL_KEY` in header `x-prima-health-key` once it is set (off until then;
`/api/health` stays open). API PostgreSQL tests default to the local `prima_test` database when `DATABASE_URL` is unset.
Second retest (6 Dec 2026, "Make sure all wall properly. Do cyber security check."): the four quality and compliance
group lists get the same wall (every person reads, group staff save) in module `db/modules/qms-lists-walls-v1.sql` (not
on the release list; last on the staging catch-up list; a whole overlay for the release check); a server build pins the
website's API address in its policy (`pinApiInCsp`); guard app build tools updated (`tar` pinned to 8.1.4 by an override, 7 Dec 2026, PR #296).

## Location readings: 12 months and holds (Fauzan, 1 Dec 2026)

Decision card "Keep 12 months, holds as proposed": guard phone and staff clock location readings are kept 12 months
(rules OPS-GUARD-PHONE, HR-STAFF-KEEP); the daily clean-up skips readings under an open hold (rule LOCATION-HOLD): an
open site case keeps that site's guard readings, an open SOCSO claim or HR case keeps that person's, 7 days either side,
for as long as it is open; HR, OD/OGM, ACT, the PDPA officer, legal or a group leader keeps a person's dates with a
reason (People > person > Keep location readings). Needs module `db/modules/location-holds-v1.sql` (not on the release
list). `docs/LOCATION_HOLDS.md`.

## Secret scanning in CI (13 Dec 2026)

Fauzan, 13 Dec 2026, chose "Yes, start all four" on the whole-system review's actions (review action 3: "Add gitleaks
secret scanning to CI and set the AI security review key"). CI job `secret_scan` runs gitleaks v8.30.1 over every commit
and is part of `ci_passed`, so a pull request that saves a password, key or token cannot merge. `.gitleaks.toml` allows
only synthetic test secrets, fixed checksums and the public Entra application id; a real key is removed and rotated,
never allow-listed. The AI security review (`security-review.yml`) stays off until the repository secret
`CLAUDE_API_KEY` is set (owner action).
