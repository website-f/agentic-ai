# 08. Site phone sign-in for the first site, and a production environment

Plan references: Master Plan V3 Part 1 go-live checks ("Prima Secure is in production for that site with the site
device"), Part 4.1 (site phone sign-in, production), 4.8 items 7 and 9; feature M6 (business continuity); decisions
DEC-013, DEC-016 (first site, not named yet), DEC-039 (everything built, one site first).

## Goal

Before the first Prima Home estate goes live, Prima Secure runs in production for that site, and the site device there
signs in with its own key.

## What exists today

- Site phone sign-in is built (`docs/SITE_DEVICE_DUTY.md` section 6, rule SITE-DEVICE-LINK): the OM asks, IT approves,
  the OM types a one-time code at the post, the phone keeps its own key with 12-hour sessions. Off unless
  `SITE_DEVICE_SIGNIN=on` with `SITE_DEVICE_SECRET` and rollout `site_devices`. Needs modules
  `db/modules/site-device-links-v1.sql` and `db/modules/site-log-lock-v1.sql`, neither on the release list.
- Staging only. `infra/` has staging scripts (`staging-catch-up.sh`, `staging-all-on.sh`, `check-golive.sh`,
  `restore-drill.sh`); there is no production environment.

## Build (source only; every step that touches a live system waits for Fauzan's go)

1. **Production runbook** `ops/production/README.md`: the same shape as staging (Azure Southeast Asia, API image,
   PostgreSQL 16 with RLS, the restricted `prima_owner` handover), with a production env file template and the list of
   modules to install: the release list, plus `site-device-links-v1`, `site-log-lock-v1`, `primahome-link-v1`,
   `gate-home-v1`, and any module the 01 to 07 PRs add. List each with its PR.
2. **Scripts** `infra/production-*.sh` mirroring the staging ones, each refusing to run unless `PRIMA_STAGE=production`
   and a person types the site's name. No script switches a feature on by itself.
3. **Go-live check** extend `infra/check-golive.sh` with a Prima Home section for one site: tie active (02), keys loaded
   both ways (01), heartbeat both ways in the last 10 minutes, device signed in with its own key, a spare device enrolled,
   offline drill passed (1 hour and 24 hours, W2.13), restore drill passed, CMS switch state shown (on or off, never
   assumed).
4. **Per-site switches** written down in one table in the runbook: `SITE_DEVICE_SIGNIN`, site rollout, Prima Home screens
   (02), `homePanicToCms` (06), figures feeds (07). Each with who may turn it on.
5. **Spare device**: a second phone enrolled for the site and stored at the guardhouse (M6). Swapping it in is a tested
   step (W2.13).

## Not done here

Buying or creating production resources, installing modules, setting secrets, switching anything on, or naming the
first site. These need Fauzan's explicit go-ahead in words, each time, as `CLAUDE.md` says.

## Acceptance checks

- `check-golive.sh --site <approved-site-id>` lists every item above as pass, fail or unknown, and fails if any is
  unknown.
- The production scripts refuse to run against staging, and the staging ones against production.
- The runbook's module list matches the modules named in the merged Prima Home PRs (a test or a script check).
