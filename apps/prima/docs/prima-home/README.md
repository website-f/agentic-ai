# Prima Home: what Prima Secure must build

Requested by Fauzan, 4 Dec 2026 ("We prepare md files of instruction to prima secure project folder"). Written from the
locked Prima Home Master Plan V3 (Part 4, "The link to Prima Secure", and its section 4.8), checked against this
repository's main branch at `ee49aaa`. These files are instructions only: nothing in this folder changes code.

Prima Home is the residents' and estate app that the group's guard companies offer to the condominiums and estates they
guard. It is a separate app with its own database, repository (`fauzan4377/prima-i-app`) and sign-ins. It is linked to
Prima Secure by signed messages only. The guard has one device: Prima Home's gate and parcel screens are added to the
Prima Secure site device (DEC-013).

## How to use these files

Each numbered file is one piece of work and one pull request in this repository, built under `CLAUDE.md`:

- a branch and a pull request for each file; the PR lists the database modules it needs;
- every new table in `db/modules/`, not on the release list, installed only with Fauzan's go-ahead;
- rule values in `packages/core/src/rules.ts`, labelled Unverified until Fauzan confirms them;
- synthetic data in tests; PostgreSQL/RLS results reported separately from mocks;
- everything off by default behind a switch, so merging changes nothing at a running site.

Read `01-link-contract.md` first. Every other file uses its envelope, signature and message names.

| File | Work | Plan 4.8 item | Build order |
| --- | --- | --- | --- |
| [01-link-contract.md](01-link-contract.md) | The `primahome` feed in, the sender out, signature v2, inbox and outbox | 1 | First |
| [02-site-link-and-switch.md](02-site-link-and-switch.md) | Tie a site to a Prima Home estate; switch Prima Home on per site; site changing hands | 1, 2 | With 01 |
| [03-gate-record-changes.md](03-gate-record-changes.md) | Gate record fields, refused and unknown-exit records, keep period, photos out of the database | 3, 4, 5, 6, 8 | Before 04 |
| [04-gate-screens.md](04-gate-screens.md) | Site device screens: invited guest with QR check, walk-in with household answer, ID, people in a vehicle, still inside, goods out | 2, 4 | Build 1 |
| [05-parcels.md](05-parcels.md) | Parcel desk on the site device | 2 | Build 1 |
| [06-panic-alerts-and-cms.md](06-panic-alerts-and-cms.md) | Panic to the guard and CMS, duress code, watch list, line-down, resident reports to OM cases | 2 | Build 1 (OM), CMS part switched on when CMS is live |
| [07-figures-and-reports-back.md](07-figures-and-reports-back.md) | Device status, OM-keyed service figures, monthly security report, later the automatic feeds | - | Build 1 (first part) |
| [08-site-device-and-production.md](08-site-device-and-production.md) | Site phone sign-in on for the first site; a production environment | 7, 9 | Before the first site goes live |

## Standing decisions that bind this work

- **DEC-013**: guard screens live on the Prima Secure site device. No second guard app.
- **DEC-014**: separate app and database; linked by controlled feeds only.
- **DEC-035, DEC-036**: at the gate an ID (MyKad, driving licence or passport) is a must and its number is recorded. The full
  number is sealed for the in-house server exactly as the gate record already does; screens show the last 4 characters.
- **DEC-041**: a visitor with no ID waits until the resident comes to the gate and signs for them; children are recorded
  under the adult they come with; the must-have-ID rule applies to condominiums first.
- **DEC-038, DEC-039**: legal questions do not stop the build; everything is built, then one site goes live first.
  Legal and CMS items are per-site switches at go-live, not reasons to leave code out.
- **Who is master**: Prima Secure stays master for guard company, site, roster, guard identity, patrols, security cases,
  CMS events and what the guard saw at the gate. Prima Home is master for estates, units, residents, invites, parcel
  custody, notices, fees and bookings.

## Never sent, in either direction

- From Prima Secure: guard names, staff numbers, pay, HR records, other clients' data, CMS video or clips.
- From Prima Home: residents' fees, arrears, votes, committee papers, medical notes outside a live panic.
- Neither side sends a full ID number or an ID image. The full number stays sealed in Prima Secure for the in-house
  server.

A test in 01 must fail the build if an outbound payload carries any of these fields.

## Hosting

Prima Home's hosting provider is still being compared. Nothing here may assume a provider: Prima Home's address, keys and
key ids come from environment settings (`PRIMAHOME_*`, see 01).

## Open points to settle with Fauzan (do not block the build)

1. Keep period for gate records at Prima Home sites: 7 years today (SITE-GATE); Prima Home proposed 6 months (L-013).
   Build it as a per-site setting inside SITE-GATE's 2 to 7 year range (03).
2. Whether unit, pass number and household answer live on the gate record or only in Prima Home. These files choose: on
   the gate record (03). Change 03 if Fauzan decides otherwise.
3. Name of the first site (DEC-016). Needed for 08 only.
