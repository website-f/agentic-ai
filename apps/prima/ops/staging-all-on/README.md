# Staging with everything on

Fauzan, 2 Dec 2026: card "As recommended, AI on"; "What stay off. On now. We need to try."; "Staging together all when
all ready". Staging only. Production switches stay as they are.

## The run, in order (Azure Cloud Shell, Bash)

1. **Deploy main to staging**: GitHub > Actions > Deploy staging, from the current `main`, both the API and the website
   (the website carries the CMS map and its CSP). Note the image tag.
2. **Modules**: `IMAGE_TAG=<tag> infra/staging-catch-up.sh`, type MIGRATE. It skips what is already there and installs
   the new ones: `sign-in-checks-v1`, `clocking-files-v1`, `it-rent-price-v1`, `company-job-pages-v1` and
   `credit-templates-v1` (`ops/staging-catch-up/off-list.json`).
3. **Azure OpenAI** (once): paste `infra/create-draft-help-ai.sh` into Cloud Shell. It makes `oai-prima-staging-sea`
   with key sign-in turned off, deploys one small model as `prima-drafts` on pay-per-use, lets the API's own identity
   call it, and prints the endpoint. Then read the model's prices per million tokens (input, cached input, output) on
   https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/ for the model it picked.
4. **Switches**: export the values you have (below), then `infra/staging-all-on.sh` to see the plan and
   `infra/staging-all-on.sh --apply` (type ALL-ON). Every switch whose values are given goes on in one update; the rest
   are listed as waiting. Run it again whenever more values arrive; it keeps what is already set.

```bash
export AZURE_OPENAI_ENDPOINT=<endpoint printed in step 3> AZURE_OPENAI_DEPLOYMENT=prima-drafts
export AI_PRICE_USD_PER_MTOK_IN=<input> AI_PRICE_USD_PER_MTOK_CACHED=<cached input> AI_PRICE_USD_PER_MTOK_OUT=<output>
export OFFLINE_SYNC_USERS=<prima user ids who try offline, comma separated>
```

5. **Synthetic test guard** (needs the API image from main at or after 5b56c5f, PR #261): from the repo on the Mac
   with az signed in, `IMAGE_TAG=<40-character commit of the image> infra/staging-test-guard.sh execute co-sasa
   s-test-guard-co-sasa`, and Fauzan types GUARD. It touches only `p-test-guard-co-sasa`'s `sh-test-guard-*` shifts:
   their times show 09:00-18:00 Malaysia time and each gets an Excused no-show record (stops the PIC's repeating alerts).
   Expect a done line with `made.shiftTimes` about 7 and `made.excused` 7 or more; a second run changes nothing.
6. **Check staging for real**: GitHub > Actions > Check staging > Run workflow, branch `main`, run by Fauzan. On a pull
   request only the price estimate runs and the `check` job shows as skipped: a green pull request run is not a staging
   check. Read the `check` job's log; it must have run, not been skipped.

## Checks on the combined staging run (Fauzan's review, 2 Dec 2026)

- **JA number clash**: on staging, give two dummy guards in one company a clash (guard B's JA number in its numbers
  file is guard A's Prima staff number), upload a JA salary file with that number, and confirm the row is listed as
  refused ("one guard's Prima staff number and another guard's JA number") and paid to neither. JA imports stay off live
  payroll: real guard pay is tried on staging only, and production stays trial.
- **CMS map privacy**: with no `CMS_MAP_TILE_URL`, Guard phones > Map by site says the street map is off and the
  browser's network tab shows no map request to any outside host. The street map is turned on only with an approved or
  self-hosted tile service, the tile host added to the web's `img-src`, and a fixed view per site (the map pictures do
  not change with live readings or SOS).
- **Android lock screen**: on a real Android phone, sign in on the guard app, lock the screen for at least 15 minutes
  on duty, and confirm the CMS board keeps the phone live (heartbeat) and an SOS from the lock screen arrives.
- **QR-to-face sign-in on real phones**: one real iPhone and one real Android phone scan the code and pass the face
  check. The demo used a simulated face check, so this is not verified until done on the devices.
- **CMS phone fallback, two operators in an outage** (review of PR #263): set `CMS_PHONE_FALLBACK=on` on the staging
  CMS only. Operators A and B each sign in once on the same desk browser while CMS is up, then sign out. Stop the CMS
  server (or block it). A signs in, writes two calls by phone and signs out; B signs in (works only because B's own
  sheet is locked on the desk), sees none of A's calls and writes one. Start the server: B's call is sent under B, and a
  call B writes while that send is on its way is kept and sent next. A signs in: A's two calls are sent under A. In
  CMS > phone calls each line appears once, under the operator who wrote it, and the browser's storage shows no call
  text or phone numbers in plain text. Until this passes, `CMS_PHONE_FALLBACK` stays off on shared desks.

## What goes on without anything from outside

- Signed-in computers required (`WEB_SESSION_REQUIRED=true`).
- Sign-in check set by HR (`SIGNIN_CHECK=on`) only with `ENTRA_AUTH_TIME_CLAIM=yes`, once IT has added the optional
  claim `auth_time` (ID token) to the website's app registration. Without the claim every sign-in went back to the
  sign-in screen (3 Dec 2026); turn it off with `az containerapp update -n ca-prima-api-staging -g rg-prima-staging-sea
  --set-env-vars SIGNIN_CHECK=off`.
- Site phone sign-in (`SITE_DEVICE_SIGNIN=on`, its own secret made once, rollout `site_devices`).
- Real guard pay: on everywhere by rule PAY-GUARD since 7 Dec 2026 (Fauzan, "Full build, on now everywhere"; JA
  keeps running in parallel). `GUARD_PAY_PRIMA_PAYS=true` is no longer needed and is harmless; it matters only if the
  rule is turned back off (then staging only, `apps/api/src/guard-pay-staging.ts`). Prima still only drafts the bank
  file; no money moves from Prima.
- Face check on the server (`FACE_ENGINE=server`, its challenge secret made once; the image carries the face models)
  and location on attendance. The PDPA consent gate in the app stays off (staff consent given). For production the
  PDPA officer records each consent.
- SQL Account posting (`SQL_POSTING_ENABLED=true`; upload file first, connector keys made once; the office PC reads
  them with `az containerapp secret show -n ca-prima-api-staging -g rg-prima-staging-sea --secret-names
  sql-connector-api-key sql-connector-signing-secret`).
- Microsoft 365 connections page, Outlook, job emails.
- Already on: tender watcher, View as, monthly reports, guard phone.

## What needs something from outside first

| Switch | Give these (secrets go to container secrets, never printed) | Who makes them |
| --- | --- | --- |
| AI helpers (Arisha, drafts, key-in, clocking files, Prima helper online reader, tender check, contract reader, work rebalance; USD 25 a month each) | `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, three prices | Step 3 |
| Offline work | `OFFLINE_SYNC_USERS` | You pick who tries it |
| CMS street map (Plain drawing until then) | `CMS_MAP_TILE_URL` (https, with `{z}/{x}/{y}`), optional `CMS_MAP_TILE_CREDIT`; never the public OpenStreetMap server | IT: approved or self-hosted tiles, host added to `img-src`, after the map privacy check |
| Planner sender | `PLANNER_CLIENT_ID`, `PLANNER_CLIENT_SECRET`, `PLANNER_PLAN_ID` | IT: app registration with `Tasks.ReadWrite.All` (admin consent); `docs/M365_PLANNER_LINK.md` |
| Teams approvals | `TEAMS_APPROVALS_CLIENT_ID`, `TEAMS_APPROVALS_CLIENT_SECRET`, `TEAMS_APPROVALS_SITE_ID`, `TEAMS_APPROVALS_REQUESTS_LIST_ID`, `TEAMS_APPROVALS_RESULTS_LIST_ID`, `TEAMS_APPROVALS_USER_ID`, `TEAMS_FLOW_SERVICE_OID` | IT: SharePoint lists and the flow |
| Teams channels | `M365_TEAMS_APPROVED_JSON` | IT: the approved teams and channels |
| SharePoint | `SHAREPOINT_APPROVED_SITES_JSON`, `SHAREPOINT_OBO_CLIENT_SECRET` | IT |
| Microsoft 365 usage | `M365_USAGE_CLIENT_ID`, `M365_USAGE_CLIENT_SECRET` | IT: app registration with Reports.Read.All |
| Power BI | `POWERBI_APPROVED_REPORTS_JSON` | IT: the approved reports |
| Staff email | `STAFF_EMAIL_ALLOWED_USER_IDS`, `STAFF_EMAIL_RECIPIENT_DOMAINS` | You pick who and which domains |
| WhatsApp rent reminders | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_BEFORE`, `WHATSAPP_TEMPLATE_DUE`, `WHATSAPP_TEMPLATE_LATE`, `WHATSAPP_TEMPLATE_LANG` | Asset Management: Meta WhatsApp Business number and approved templates; `docs/WHATSAPP_RENT_REMINDERS.md` |
| Job posts sent by themselves (Facebook, LinkedIn) | `JOB_ADS_PAGES_JSON` (secret: per company id, `facebook` `{pageId, token}` and `linkedin` `{organizationId, token}`) | Each company head: a Facebook page token with `pages_manage_posts`, a LinkedIn token with `w_organization_social`; `docs/HR_PHASE3.md` |
| CMS operator Microsoft sign-in | On the CMS server, not this app: `CMS_ENTRA_SIGN_IN=true`, `CMS_ENTRA_TENANT_ID`, `CMS_ENTRA_CLIENT_ID` | IT: CMS app registration (Fauzan, 2 Dec 2026: "Preparing thier microsoft sign in"); `docs/CMS_DURABILITY_AND_OPERATOR_SIGN_IN_PLAN.md` |

## Going back

Each run is one new revision. To undo, activate the previous one:
`az containerapp revision list -n ca-prima-api-staging -g rg-prima-staging-sea -o table`, then
`az containerapp revision activate -n ca-prima-api-staging -g rg-prima-staging-sea --revision <previous>`.
