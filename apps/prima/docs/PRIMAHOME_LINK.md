# The signed link to Prima Home (piece 01)

Fauzan, 4 Dec 2026: "We prepare md files of instruction to prima secure project folder"; 5 Dec 2026: "Go" on building
them. The contract is `docs/prima-home/01-link-contract.md` (PR 272). This file says what is built, what is switched off
and what IT does to switch it on. Source only: nothing here is installed or switched on.

## What is built

- **Signature v2**, this feed only. `packages/core/src/gate-kit/` is Prima Home's `packages/gate-kit` copied byte for byte
  from fauzan4377/prima-i-app at `4f6f245` (plain WebCrypto, runs in Node and in Chrome on the site device). Its test
  vectors are `packages/core/test/fixtures/gate-kit-v1.json`; `packages/core/test/primahome-link.test.ts` checks every
  value (QR signature, rotating code and the steps either side, typed-code hash, watch-list ID hash, v2 string to sign
  and headers), so both sides provably agree. The ten existing feeds keep the v1 rule.
- **Inbound routes** `POST /api/integrations/primahome/v1/{messages,heartbeat,reconcile}`
  (`apps/api/src/primahome-link.controller.ts`). The signature and the nonce are checked in the same transaction as the
  work, as the system sign-in `u-primahome-link`, so the company walls hold. Any failure is 401 with no detail.
- **Per-message statuses** saved, duplicate, stale, held, refused (`packages/core/src/primahome-link.ts`). Scope comes
  from the key: a message outside the key's company, site and estate is refused `out_of_scope`. A kind whose part is not
  built yet (02 to 07 add them) is kept and held `not_handled_yet`; it is counted on the screen, not listed as a job, and
  applied once its part is built.
- **Outbox and sender** (`apps/api/src/primahome-sender.ts`): a message is written in the same transaction as the record
  that caused it; walk-in requests, call requests and panic steps go within 2 seconds, the rest every 10 seconds, oldest
  first per subject, at most 1,000 a call; retries after 5 s, 30 s, 2 min, 10 min, then every 30 min; after 24 hours with
  no answer, or a held or refused answer that is a person's job, the message goes on the held list. `held` with
  `unknown_gate_ref` or `not_handled_yet` counts as sent. Heartbeat every 5 minutes; the daily comparison at 03:00
  Malaysia time.
- **Never sent**: one outbound filter refuses (and logs) any payload with `staffNo`, `staffNumber`, `personId`,
  `guardName`, `inBy`, `outBy`, `by`, `pay`, `salary`, `ic`, `idNumber`, `idFull`, `sealed`, `idImage` or `clipUrl` at any
  depth, and `name` anywhere but `companions`, `serviceVehicles` and `figures`.
- **Held list** (API): `GET /api/primahome/sites/:siteId` and `POST .../held/:way/:id/retry|close` with a reason, for IT
  (Manager, Lead, Executives; wall `link_watch`) and the OM covering the site. The screen Sites > site > Prima Home comes
  with piece 02.
- Rule **PRIMAHOME-LINK** (Unverified) holds the numbers.

## Switches and settings (all off by default)

| Setting | Holds |
| --- | --- |
| `PRIMAHOME_LINK` | `on` to accept and send. Anything else: the routes answer 404 and nothing is sent. |
| `PRIMAHOME_IN_KEYS_JSON` | `[{ "keyId", "secret", "companyId", "sites": [{ "siteId", "estateId" }], "notAfter" }]`; keys named `...-in-...`, secrets of 32 characters or more. |
| `PRIMAHOME_OUT_KEY_ID`, `PRIMAHOME_OUT_SECRET` | The key this side signs with (`...-out-...`). |
| `PRIMAHOME_BASE_URL` | Prima Home's base address, `https://...`, any host (Prima Home runs on AWS Lightsail Malaysia, DEC-042; Prima Secure stays on Azure, so the link crosses the public internet and is protected by the signature, not by an address list). |
| `PRIMAHOME_FEED_USER_ID` | The integration user, default `u-primahome-link`. |

## To switch on (each step needs Fauzan's go)

1. Install module `db/modules/primahome-link-v1.sql` (not on the release list) with `infra/run-db-migration.sh` or the
   staging catch-up job.
2. Add the system sign-in `u-primahome-link` (role `pwvsb_officer`, `integration: "primahome"`, no companies) and give it
   a company line (monitor) for each company with a site tied to Prima Home (02).
3. Put the keys in Key Vault and set the settings above; then `PRIMAHOME_LINK=on`.

## Tests

- `packages/core/test/primahome-link.test.ts` (in memory): the vectors, scope, never-send, statuses, revision order,
  backoff, the held list.
- `apps/api/test/primahome-link-http.test.ts` (real HTTP and PostgreSQL with RLS): 404 when off; v1 refused; wrong
  method, path, body, old time, reused nonce, unknown, retired and out keys all 401; the same batch twice is all
  duplicate and only the nonce table changes; company A's link cannot read or write company B's rows; the link's sign-in
  gets 403 on a screen route; Prima Home down then back drains in order with the same messageIds.
