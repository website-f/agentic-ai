# Staging catch-up: restricted owner, base upgrade and every module in one run

Fauzan, 30 Nov 2026: "now we on mac. do it for me"; decision card "Hand staging database ownership to a new restricted
owner login?" answered "New restricted owner". Staging only. Never run against production.

## Why

Staging is still on the 2 Nov 2026 base (4b4cf4d3…) with the five 2 Nov modules. Main needs base 970b976b…, the 32
release modules and the off-list modules. Every reviewed installer (`ops/combined-upgrade`, `module-install`) needs a
schema owner that cannot skip the row walls. On staging the schema belongs to the Azure admin login `primaadmin`, which
can (BYPASSRLS), so they all refuse it, and `infra/run-db-migration.sh` installs no modules. The database is private to
the virtual network, so nothing can run from a laptop either.

## What it does

`catch-up.cjs execute CATCH_UP_STAGING` (the az CLI refuses job arguments that start with `--`), run once inside Azure as a one-off run of the existing setup job by
`infra/staging-catch-up.sh` after a person types MIGRATE. Each step is its own transaction; the run stops at the first
refusal or failure and never retries by itself.

1. **Handover** (as `primaadmin`): creates or refreshes `prima_owner` (no superuser, no RLS bypass, cannot make roles
   or databases, two connections at most) with a one-time password made inside the job and never stored or printed.
   Moves the `prima` schema and its tables, views, sequences, functions and types to it, and points the owner's own
   row-wall policies (written `TO <installing login>` by the modules) at it, so the catalogue checks still match.
   No row is read or changed. `prima_owner` may switch to `prima_app` (for the installers' catalogue checks) but never
   inherits its rights.
2. **Base** (as `prima_owner`): the reviewed `ops/combined-upgrade` runner, unchanged, with its identity, lock,
   snapshot and preservation checks. Skipped when the database is already at 970b976b….
3. **Release list** (as `prima_owner`): the 32 modules of `db/release-manifest.json` in order through the reviewed
   `installSelectedModule` (exact hashes, prerequisites, catalogue check before commit). A complete module already
   there is left as it is.
4. **Off-list** (as `prima_owner`): the files in `off-list.json`, in that order, each with its sha256 pinned. Each run
   is written to `prima_ops.module_runs`; a module already run with the same bytes is skipped, one with different
   bytes is refused for review.
5. **Close** (as `primaadmin`, always attempted): `prima_owner` can no longer sign in, and its temporary right to make
   schemas in `appdb` (needed to receive the schema and for modules that say `CREATE SCHEMA IF NOT EXISTS`) is taken
   back.

The report is one JSON line per step with fixed fields: never a URL, password, server message or row.

## Held back

`off-list.json` lists what is not run and why:

- Nothing now. `sign-in-checks-v1` and `clocking-files-v1` waited for the owner's go, given 2 Dec 2026 (card "As
  recommended, AI on"), and are installed last with `it-rent-price-v1`, then `company-job-pages-v1` and `credit-templates-v1` (2 Dec 2026, "Build all"), then `site-runbooks-v1` (2 Dec 2026, "Built"), then `duty-marks-v1` (3 Dec 2026, guard duties run in Prima), then `gate-open-consent-v1` (5 Dec 2026, Prima Home gate opening; creates the consent and log tables only, every company stays off), then `run-by-dcos-v1` (7 Dec 2026, "Let cos or dcos also set this": the Deputy Chief of Staff sets which office runs a company), then `custom-posts-v1` (7 Dec 2026, card "New post on an existing access": posts the CoS, DCoS or CEO adds; after staff-posts-v1), then `staff-postings-v1` (9 Dec 2026, staff postings to a site, office, branch or department: HR prepares, the receiving head accepts, HR approves), then `staff-postings-place-v1` (9 Dec 2026, card "Only that site or branch": a posted person sees their posted site or branch only; no company access is opened), then `staff-posts-hr-admin-v1` (9 Dec 2026, "Let hr admin also do this": the HR Administrator sets staff posts; money posts wait for the CoS, DCoS or CEO), then `post-setters-v1` (9 Dec 2026, "Let act director turn on and off for which person can do this": the ACT Director chooses who sets staff posts; starts with the HR Administrator and the IT team), then `act-director-v1` (11 Dec 2026, card "ACT Director and CEO": the CEO names the ACT Director and also chooses who sets staff posts), then `extra-posts-v1` (12 Dec 2026, "Yes add. Make need ceo approval as a button": IT or HR links an extra post to the same person's Microsoft sign-in in Accounts and access; the CEO's approval switch starts off; after accounts-access-v1), then `extra-post-unlink-v1` (15 Dec 2026, "Yes proceed": IT, HR, the HR Director or the CEO unlinks a wrong extra post with a reason; after extra-posts-v1), then `it-guard-names-v1` (12 Dec 2026, card "F1, F2, F3 and F4": IT looks up guards across the group by name or staff number only), then `sales-targets-v1` (12 Dec 2026, sales forecast: the yearly sales target the COO sets for each company), then `record-notes-v1` (12 Dec 2026, plan D6: notes to colleagues on a client, case, site or lead; install after the other Slack and Salesforce ideas merge), then `head-asks-v1` (9 Dec 2026, the HR Administrator asks for a department or central company head and the CoS, DCoS or CEO approves; after org-lines-v1). `guard-roster-v1`, `guard-pay-preparers-v1` and `sql-posting-v1` waited for the CEO's go-ahead, which
  Fauzan gave on 30 Nov 2026 ("proceed"). Installing them switches nothing on: guard pay stays trial-only and SQL posting
  stays off until `SQL_POSTING_ENABLED=true`.

## Wall modules that change release modules (Fauzan, 30 Nov 2026: "merge and proceed")

`arms-keeper-v1`, `bulk-load-ok-v1`, `business-walls-v1` and `cos-cover-v1` change the walls of release modules
(special_ops, org_links, tender_opportunities, company_run_links). The API's release check used to refuse any such
change. `scripts/release-module-fingerprints.cjs` now also applies these four on top of the release list on a disposable
database and records exactly what each changes there (`MODULE_OVERLAYS`). The release check accepts a release module
either exactly as released or with a whole overlay applied; a part-applied overlay or any other extra policy is still
refused. `more-walls-v1` put a wall on `it_access_requests` that the clean-up, procurement and rental checks' owner-run
functions read; it now also keeps the owner's read (`mw_owner_read`), as every other owner-read table does.

Order on staging: deploy the API from this commit first (it accepts the database with or without these modules), then
run the catch-up job again. The second run skips the handover's moves, the base, the 32 release modules and the 48
modules already run, and runs only these five.

## After the handover

Base and module changes on staging go through this job, not `infra/run-db-migration.sh`. Plain db-setup as
`primaadmin` no longer owns the schema. A later base needs its own reviewed step.

## Evidence

- `catch-up.test.cjs` (no database): every module file is on exactly one list, pinned bytes match, order rules, target
  and confirmation refusals.
- `catch-up.pg.test.cjs` (fresh disposable PostgreSQL 16 only): builds the staging state with an admin login that
  bypasses row walls, then runs the whole catch-up. It checks that:
  - a failing module rolls back and still closes the owner login;
  - the full run ends with nothing owned by the admin, a restricted owner that cannot sign in, the old rows kept, and
    the new API's own release check ready for the restricted API login;
  - a second run changes nothing.

  This is a code-only localhost transport; it does not prove Azure TLS, the job's secret or the admin's real rights
  on Azure (for example the right to give `CREATE` on `appdb`). If Azure refuses a step, the handover rolls back whole.
