# Staging tender watcher

Fauzan, 1 Dec 2026: "Merge. Than on the tender watcher". **Staging only.** Production is never touched.

`infra/tender-watcher-staging-on.sh` switches the tender watcher on for staging:

1. Checks the staging API runs an image with the tender brief code (deploy the current main first).
2. After a person types WATCHER, runs `watcher-account.cjs execute WATCHER_ACCOUNT_STAGING` once as a one-off run of
   the staging database setup job, with the API's own image, and puts the job back to its own image and db-setup
   command. It adds the system sign-in `u-tender-watcher` (integration `tender_watcher`, `pwvsb_officer`, no companies,
   no sites, no Microsoft link), the same shape as in the made-up data. One transaction as the restricted owner
   `prima_owner`, one audit entry (`STAGING_SYSTEM_ACCOUNT`); a second run changes nothing; an account with that id
   that is not the tender watcher is refused and left as it is.
3. Sets `TENDER_WATCHER_ENABLED=true` on the API. The first read is 15 minutes after the new revision starts, then every
   24 hours.

The watcher reads only the tender sites the Director Office added and allowed in the app (after reading each site's
terms); until then a run reads nothing. It follows the robots file, never logs in, keeps only paper text and opens
nothing on another host (`docs/TENDER_COMPANY_ONLY.md`). `--off --apply` removes the switch.

Read only: `node /app/ops/staging-tender-watcher/watcher-account.cjs plan` (whether the sign-in is there).

Rehearsal on fresh disposable local PostgreSQL only (UTF8):
`node --test --test-concurrency=1 ops/staging-tender-watcher/watcher-account.pg.test.cjs`
