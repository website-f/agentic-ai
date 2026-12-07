# Production for the first Prima Home site

Spec: `docs/prima-home/08-site-device-and-production.md` (PR 272). Fauzan, 5 Dec 2026: "Proceed". Plan: Master Plan V3
Part 1 go-live checks, Part 4.1 and 4.8 items 7 and 9, feature M6, DEC-013, DEC-016, DEC-039.

**Nothing here exists yet.** There is no production environment. This folder and the `infra/production-*` scripts are
source only. Creating or buying production resources, installing modules, setting secrets, switching anything on and
naming the first site each need Fauzan's go-ahead in words, each time (`CLAUDE.md`).

## Shape (same as staging)

| Part | Staging today | Production (template) |
| --- | --- | --- |
| Region | Azure Southeast Asia | Azure Southeast Asia (Prima Secure stays on Azure; Prima Home is on AWS Lightsail Malaysia) |
| Resource group | `rg-prima-staging-sea` | `rg-prima-prod-sea` |
| Database | PostgreSQL 16 `psql-prima-staging-sea`, database `appdb`, row walls on | PostgreSQL 16 `psql-prima-prod-sea`, `appdb`, row walls on |
| Schema owner | `prima_owner` after the catch-up handover (no RLS bypass) | the same handover, by `ops/production/install.cjs` |
| API | Container App `ca-prima-api-staging` from `acrprimastagingsea` | `ca-prima-api-prod` from `acrprimaprodsea` |
| Setup job | `caj-prima-dbsetup-staging` | `caj-prima-dbsetup-prod` |
| Secrets | Key Vault `kv-prima-staging-sea` | `kv-prima-prod-sea` |

Settings template: `infra/production.env.example`, read by `infra/production-env.sh` (refuses unless
`PRIMA_STAGE=production`, refuses any staging name). The production API runs with `PRIMA_STAGE=production`, so View as
and real guard pay refuse to start there, as they already do.

## Modules to install

The base and the release list (`db/release-manifest.json`), then these, in this order (`ops/production/modules.json`,
each sha256 pinned):

| Module | From | Why |
| --- | --- | --- |
| `site-log-lock-v1.sql` | Site phone duty (30 Nov 2026, `docs/SITE_DEVICE_DUTY.md`) | Post log and gate records write-once; before gate-home-v1 |
| `site-device-links-v1.sql` | Site phone duty (30 Nov 2026) | The site phone signs in with its own key |
| `primahome-link-v1.sql` | PR 274 (01), 275 (02), 278 (05), 279 (06), 280 (07) | Link inbox, outbox, held list, site ties, parcels, panics, device seen, figures, reports |
| `gate-home-v1.sql` | PR 276 (03), 277 (04), 279 (06) | Gate records for Prima Home, gate settings, checks and drills, duress PINs |

`ops/production/install.test.cjs` fails if a Prima Home doc (`docs/PRIMAHOME_*.md`) names a module that is not in this
list, if a file's bytes changed, or if this table leaves one out. Any other off-list module staging has is not installed
in production by this list: those features stay off there until their own go-ahead.

## Scripts

| Script | What it does | Guard |
| --- | --- | --- |
| `infra/production-env.sh` | Reads and checks `infra/production.env` | `PRIMA_STAGE=production`; no staging name |
| `infra/production-install.sh` | One run of the production setup job with `install.cjs execute INSTALL_PRODUCTION`: owner handover, base check, release list, the modules above, owner sign-in closed | `PRIMA_STAGE=production`; production names only; a person types the site's name; the job is put back after |
| `infra/check-golive.sh --site <approved-site-id>` | Read-only go-live check (below) | changes nothing |
| `infra/restore-drill.sh` | Restores a backup to a temporary server and records the result | `CONFIRM=restore-drill` |

The staging scripts (`staging-env.sh`, `staging-catch-up.sh`, `staging-all-on.sh`) refuse when
`PRIMA_STAGE=production`, and `install.cjs` refuses a staging database server. No script switches a feature on.

## Go-live check for one site

`infra/check-golive.sh --site <approved-site-id>` adds a Prima Home section to the existing backup and monitoring
checks. It reads `GET /api/health/primahome-site/:siteId` (needs `HEALTH_DETAIL_KEY`; read as the Prima Home link user,
nothing changed). Every item is pass, fail or unknown, and the check fails on any fail or unknown:

1. The link is switched on (`PRIMAHOME_LINK=on`).
2. The site is tied to an estate with its screens on (02).
3. An in-key serves that estate, and the out-key and Prima Home address are set (01).
4. A heartbeat came from Prima Home for that estate, and one went to Prima Home and was accepted, both in the last 10
   minutes.
5. At least one site phone is enrolled and seen in the last 10 minutes (signed in with its own key).
6. A spare phone is enrolled (2 or more enrolled phones).
7. The offline drill for 1 hour and for 24 hours, and the spare phone swap, are recorded as passed (W2.13, M6).
8. A restore drill passed (`ops/restore-drills/*.log` with `RESULT: RESTORED`).
9. The CMS switch for panics (06) is shown, on or off; it is never assumed.

The OM covering the site (or a director) records each drill in Sites > site > Prima Home gate > Go-live drills, with what
was done and seen. The last record of each kind counts.

## Per-site switches

| Switch | Where | Who may turn it on | Default |
| --- | --- | --- | --- |
| `SITE_DEVICE_SIGNIN=on` with `SITE_DEVICE_SECRET` | Production API settings | IT, with Fauzan's go | off |
| Rollout `site_devices` (`PRIMA_ROLLOUTS`) | Production API settings | the CEO's go, set by IT | off |
| `GUARD_PHONE=on` with `GUARD_PHONE_SECRET`, rollout `guard_phones` (`PRIMA_ROLLOUTS`) | Production API settings | IT (Key Vault secret); Fauzan's go given 7 Dec 2026 ("on now everywhere") | on at first setup |
| Site phone for the site | Sites > site > Site phone | the OM asks, the IT Manager or IT Lead approves (never their own) | none |
| `PRIMAHOME_LINK=on` with the keys | Production API settings | IT, with Fauzan's go | off |
| Site tied to the estate (02) | Sites > site > Prima Home | the OM asks, the company manager decides | none |
| Prima Home screens on the device (02) | Sites > site > Prima Home | the OM covering the site, once the tie is active | off |
| Panics, duress and line-down to CMS (`homePanicToCms`, 06) | Sites > site > Prima Home gate settings | the OM covering the site, once CMS is live for the site | off |
| Feeds: duty coverage, patrol rounds, incident summaries (07) | Sites > site > Prima Home gate settings | the OM covering the site, once Prima Home receives them (prima-i-app PR 9) | off |

## Spare phone (M6)

A second phone is enrolled for the site through the same site phone request and kept charged at the guardhouse. Swapping
it in is a drill: the OM takes the working phone away, a guard picks up the spare, signs in with staff number and PIN,
syncs, and opens an invited guest's pass and the still-inside list; the OM records "Spare phone swapped in" with what
was seen. A lost phone is cut off in Sites > site > Site phone with a reason; the spare carries on.

## Order for the first site

1. Fauzan approves creating production and names the first site (DEC-016).
2. IT creates the resources from the table above and fills `infra/production.env`.
3. `infra/production-install.sh` (Fauzan's go for the run).
4. IT sets the switches above in order, each with its go.
5. The OM enrols two phones, ties the site, records the drills; IT runs a restore drill.
6. `infra/check-golive.sh --site <approved-site-id>` passes. Then the estate goes live.
