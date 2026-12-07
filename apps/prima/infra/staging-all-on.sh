#!/usr/bin/env bash
# Turns every Prima switch on for STAGING (Fauzan, 2 Dec 2026: card "As recommended, AI on", then "What stay off. On
# now. We need to try." and "Staging together all when all ready"). Staging only: it changes ca-prima-api-staging and
# nothing else. Run it after the staging deploy and the staging catch-up job (which installs the modules).
# Steps and what each switch needs: ops/staging-all-on/README.md.
#
# Without --apply it only shows the plan. With --apply, after a person types ALL-ON, it sets the switches in ONE update
# (one new revision) and waits for /api/health.
#
# A switch that needs something from outside Prima (an Azure OpenAI deployment, a Microsoft app registration, a Meta
# WhatsApp number...) is turned on only when its values are given; otherwise it is listed as "waiting" with what is
# missing, and stays off. Give values as environment variables before running, for example:
#   export AZURE_OPENAI_ENDPOINT=https://oai-prima-staging-sea.openai.azure.com/ AZURE_OPENAI_DEPLOYMENT=prima-drafts
# Values that are secrets go into the container app's own secrets, never into plain settings; none are printed.
# Secrets Prima makes for itself (site phone, SQL connector, job email preview, WhatsApp verify, M365 usage run key) are
# made once and kept on later runs.
#
# Usage: infra/staging-all-on.sh [--apply]
set -euo pipefail
[ "${PRIMA_STAGE:-staging}" = staging ] || { echo "Refused: PRIMA_STAGE is ${PRIMA_STAGE}. This script is for staging only; use the infra/production-* scripts." >&2; exit 2; }
APPLY=false
for a in "$@"; do
  case "$a" in
    --apply) APPLY=true ;;
    *) echo "Unknown option $a. Usage: $0 [--apply]"; exit 2 ;;
  esac
done
WAIT_SECONDS=${ALLON_WAIT_SECONDS:-10}
RG=rg-prima-staging-sea
APP=ca-prima-api-staging

for t in az jq curl openssl; do command -v "$t" >/dev/null || { echo "Missing $t."; exit 1; }; done
az account show -o none 2>/dev/null || { echo "Azure CLI is not signed in. Run: az login"; exit 1; }
az extension add -n containerapp --upgrade -y --only-show-errors >/dev/null 2>&1 || true

FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)
API="https://$FQDN"
ENV_JSON=$(az containerapp show -n "$APP" -g "$RG" --query 'properties.template.containers[0].env' -o json)
SECRETS=$(az containerapp secret list -n "$APP" -g "$RG" --query '[].name' -o tsv 2>/dev/null || true)
cur() { jq -r --arg k "$1" '.[] | select(.name==$k) | (.value // ("secretref:" + .secretRef))' <<<"$ENV_JSON"; }
has_secret() { grep -qx "$1" <<<"$SECRETS"; }
stage=$(cur PRIMA_STAGE || true)
[ "$stage" = staging ] || { echo "$APP has PRIMA_STAGE='$stage', not staging. Stopped."; exit 1; }

echo "Staging API: $API"
echo "Image now:   $(az containerapp show -n "$APP" -g "$RG" --query 'properties.template.containers[0].image' -o tsv)"
echo "Health:      $(curl -s -m 20 "$API/api/health" || echo 'no answer')"

SET=()          # NAME=value settings for the one update
NEW_SECRETS=()  # name=value container secrets (never printed)
ON=() WAITING=()
want() { SET+=("$1=$2"); }
# A secret from the person's shell ($2 = variable name), or kept if the app already has it.
secret_from_env() { # $1 secret name, $2 env var on the app and in the shell
  local v=${!2:-}
  if [ -n "$v" ]; then NEW_SECRETS+=("$1=$v"); want "$2" "secretref:$1"; return 0; fi
  if has_secret "$1"; then want "$2" "secretref:$1"; return 0; fi
  return 1
}
# A secret Prima makes for itself, once.
secret_made() { # $1 secret name, $2 env var
  if ! has_secret "$1"; then NEW_SECRETS+=("$1=$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)"); fi
  want "$2" "secretref:$1"
}
given() { local m=() k; for k in "$@"; do [ -n "${!k:-}" ] || [ -n "$(cur "$k" || true)" ] || m+=("$k"); done; [ ${#m[@]} = 0 ] && return 0; MISSING="${m[*]}"; return 1; }
val() { if [ -n "${!1:-}" ]; then echo "${!1}"; else cur "$1"; fi; }

# 1-5 (card "As recommended, AI on"): sign-in check, browser sessions, site phone, guard pay try, face and location.
# The sign-in check reads auth_time from the website's ID token. Entra adds it only when the website's app registration
# has the optional claim auth_time on the ID token; without it every sign-in is sent back (staging, 3 Dec 2026).
if [ "${ENTRA_AUTH_TIME_CLAIM:-}" = yes ]; then
  want SIGNIN_CHECK on; ON+=("Sign-in check set by HR (SIGNIN_CHECK=on; module sign-in-checks-v1)")
else
  WAITING+=("Sign-in check set by HR: add the optional claim auth_time (ID token) to the website's app registration, then export ENTRA_AUTH_TIME_CLAIM=yes")
fi
want WEB_SESSION_REQUIRED true; ON+=("Signed-in computers required (WEB_SESSION_REQUIRED=true)")
secret_made site-device-secret SITE_DEVICE_SECRET; want SITE_DEVICE_SIGNIN on
ROLL=$(cur PRIMA_ROLLOUTS || true); case ",$ROLL," in *,site_devices,*) ;; *) ROLL=${ROLL:+$ROLL,}site_devices ;; esac
# Guard phone app for every guard (Fauzan, 7 Dec 2026: "Full build, on now everywhere"): rollout guard_phones admits
# every guard and site supervisor, so the test-guard-only guard_phone_trial is dropped.
ROLL=$(tr ',' '\n' <<<"$ROLL" | grep -vx 'guard_phone_trial' | paste -sd, -); case ",$ROLL," in *,guard_phones,*) ;; *) ROLL=${ROLL:+$ROLL,}guard_phones ;; esac
want PRIMA_ROLLOUTS "$ROLL"; ON+=("Site phone sign-in (SITE_DEVICE_SIGNIN=on, rollout site_devices)")
if [ "$(cur GUARD_PHONE || true)" = on ]; then ON+=("Guard phone app for every guard (rollout guard_phones; JA keeps running in parallel)")
else WAITING+=("Guard phone app for every guard: rollout guard_phones set; run infra/guard-phone-staging-on.sh once to turn GUARD_PHONE on (Key Vault secret)"); fi
want GUARD_PAY_PRIMA_PAYS true; ON+=("Real guard pay (on by rule PAY-GUARD since 7 Dec 2026; GUARD_PAY_PRIMA_PAYS=true kept, harmless)")
secret_made face-challenge-secret FACE_CHALLENGE_SECRET; want FACE_ENGINE server
ON+=("Face check on the server (FACE_ENGINE=server) and location on attendance; the PDPA consent gate in the app stays off (staff consent given)")

# AI helpers: Arisha, suggested drafts, key-in helper, clocking file reader, tender AI check, contract reader, work rebalance.
if given AZURE_OPENAI_ENDPOINT AZURE_OPENAI_DEPLOYMENT AI_PRICE_USD_PER_MTOK_IN AI_PRICE_USD_PER_MTOK_OUT AI_PRICE_USD_PER_MTOK_CACHED; then
  CID=$(val AZURE_OPENAI_CLIENT_ID); [ -n "$CID" ] || CID=$(az identity show -n id-prima-staging-app -g "$RG" --query clientId -o tsv)
  DEP=$(val AZURE_OPENAI_DEPLOYMENT)
  want AZURE_OPENAI_ENDPOINT "$(val AZURE_OPENAI_ENDPOINT)"; want AZURE_OPENAI_DEPLOYMENT "$DEP"; want AZURE_OPENAI_CLIENT_ID "$CID"
  want AZURE_OPENAI_API_VERSION "$(val AZURE_OPENAI_API_VERSION || true)"; [ -n "$(val AZURE_OPENAI_API_VERSION || true)" ] || SET[${#SET[@]}-1]="AZURE_OPENAI_API_VERSION=2024-10-21"
  want DRAFT_HELP_DEPLOYMENT "$DEP"
  for k in AI_PRICE_USD_PER_MTOK_IN AI_PRICE_USD_PER_MTOK_OUT AI_PRICE_USD_PER_MTOK_CACHED; do want "$k" "$(val "$k")"; done
  want ARISHA_ENABLED true; want DRAFT_HELP_ENABLED true; want AI_AGENT_KINDS key-in,clock-files,assistant
  want TENDER_AI_CHECK_ENABLED true; want CONTRACT_READER_ONLINE_ENABLED true; want WORK_REBALANCE_AI_ENABLED true
  ON+=("AI helpers on $(val AZURE_OPENAI_ENDPOINT) deployment $DEP (Arisha, drafts, key-in, clocking files, tender check, contract reader, work rebalance; USD 25 a month each)")
else WAITING+=("AI helpers: missing $MISSING (run infra/create-draft-help-ai.sh first; prices from the Azure price sheet)"); fi

if given OFFLINE_SYNC_USERS; then want OFFLINE_SYNC_ENABLED true; want OFFLINE_SYNC_USERS "$(val OFFLINE_SYNC_USERS)"; ON+=("Offline work for $(val OFFLINE_SYNC_USERS)")
else WAITING+=("Offline work: missing OFFLINE_SYNC_USERS (Prima user ids who try it, comma separated)"); fi

if given PLANNER_CLIENT_ID PLANNER_PLAN_ID && secret_from_env planner-client-secret PLANNER_CLIENT_SECRET; then
  want PLANNER_CLIENT_ID "$(val PLANNER_CLIENT_ID)"; want PLANNER_PLAN_ID "$(val PLANNER_PLAN_ID)"; want PLANNER_OUT_ENABLED true; ON+=("Planner sender (plan $(val PLANNER_PLAN_ID))")
else WAITING+=("Planner sender: needs PLANNER_CLIENT_ID, PLANNER_CLIENT_SECRET, PLANNER_PLAN_ID"); fi

secret_made sql-connector-api-key SQL_CONNECTOR_API_KEY; secret_made sql-connector-signing-secret SQL_CONNECTOR_SIGNING_SECRET
want SQL_POSTING_ENABLED true; ON+=("SQL Account posting (upload file and office connector; connector keys made, read them with az containerapp secret show)")

if given TEAMS_APPROVALS_CLIENT_ID TEAMS_APPROVALS_SITE_ID TEAMS_APPROVALS_REQUESTS_LIST_ID TEAMS_APPROVALS_RESULTS_LIST_ID TEAMS_APPROVALS_USER_ID TEAMS_FLOW_SERVICE_OID && secret_from_env teams-approvals-client-secret TEAMS_APPROVALS_CLIENT_SECRET; then
  for k in TEAMS_APPROVALS_CLIENT_ID TEAMS_APPROVALS_SITE_ID TEAMS_APPROVALS_REQUESTS_LIST_ID TEAMS_APPROVALS_RESULTS_LIST_ID TEAMS_APPROVALS_USER_ID TEAMS_FLOW_SERVICE_OID; do want "$k" "$(val "$k")"; done
  want TEAMS_APPROVALS_READ true; ON+=("Teams approvals")
else WAITING+=("Teams approvals: needs TEAMS_APPROVALS_CLIENT_ID/_CLIENT_SECRET/_SITE_ID/_REQUESTS_LIST_ID/_RESULTS_LIST_ID/_USER_ID and TEAMS_FLOW_SERVICE_OID"); fi

want M365_CONNECTIONS_ENABLED true; want M365_OUTLOOK_ENABLED true; ON+=("Microsoft 365 connections page and Outlook")
if given M365_TEAMS_APPROVED_JSON; then want M365_TEAMS_APPROVED_JSON "$(val M365_TEAMS_APPROVED_JSON)"; want M365_TEAMS_ENABLED true; ON+=("Teams channels")
else WAITING+=("Teams channels: needs M365_TEAMS_APPROVED_JSON (the approved teams and channels)"); fi
if given SHAREPOINT_APPROVED_SITES_JSON && secret_from_env sharepoint-obo-client-secret SHAREPOINT_OBO_CLIENT_SECRET; then
  want SHAREPOINT_APPROVED_SITES_JSON "$(val SHAREPOINT_APPROVED_SITES_JSON)"; want SHAREPOINT_CONNECTION_ENABLED true; ON+=("SharePoint")
else WAITING+=("SharePoint: needs SHAREPOINT_APPROVED_SITES_JSON and SHAREPOINT_OBO_CLIENT_SECRET"); fi
if given M365_USAGE_CLIENT_ID && secret_from_env m365-usage-client-secret M365_USAGE_CLIENT_SECRET; then
  want M365_USAGE_CLIENT_ID "$(val M365_USAGE_CLIENT_ID)"; secret_made m365-usage-run-key M365_USAGE_RUN_KEY; want M365_USAGE_ENABLED true; ON+=("Microsoft 365 usage")
else WAITING+=("Microsoft 365 usage: needs M365_USAGE_CLIENT_ID and M365_USAGE_CLIENT_SECRET"); fi

if given POWERBI_APPROVED_REPORTS_JSON; then want POWERBI_APPROVED_REPORTS_JSON "$(val POWERBI_APPROVED_REPORTS_JSON)"; want POWERBI_CONNECTION_ENABLED true; ON+=("Power BI")
else WAITING+=("Power BI: needs POWERBI_APPROVED_REPORTS_JSON (the approved reports)"); fi

if given STAFF_EMAIL_ALLOWED_USER_IDS STAFF_EMAIL_RECIPIENT_DOMAINS; then
  want STAFF_EMAIL_ALLOWED_USER_IDS "$(val STAFF_EMAIL_ALLOWED_USER_IDS)"; want STAFF_EMAIL_RECIPIENT_DOMAINS "$(val STAFF_EMAIL_RECIPIENT_DOMAINS)"; want STAFF_EMAIL_ENABLED true; ON+=("Staff email")
else WAITING+=("Staff email: needs STAFF_EMAIL_ALLOWED_USER_IDS and STAFF_EMAIL_RECIPIENT_DOMAINS"); fi
secret_made job-email-preview-secret JOB_EMAIL_PREVIEW_SECRET; want JOB_EMAIL_ENABLED true; ON+=("Job emails")

if given WHATSAPP_PHONE_NUMBER_ID WHATSAPP_TEMPLATE_BEFORE WHATSAPP_TEMPLATE_DUE WHATSAPP_TEMPLATE_LATE WHATSAPP_TEMPLATE_LANG && secret_from_env whatsapp-access-token WHATSAPP_ACCESS_TOKEN && secret_from_env whatsapp-app-secret WHATSAPP_APP_SECRET; then
  for k in WHATSAPP_PHONE_NUMBER_ID WHATSAPP_TEMPLATE_BEFORE WHATSAPP_TEMPLATE_DUE WHATSAPP_TEMPLATE_LATE WHATSAPP_TEMPLATE_LANG; do want "$k" "$(val "$k")"; done
  want WHATSAPP_GRAPH_VERSION "$(val WHATSAPP_GRAPH_VERSION || true)"; [ -n "$(val WHATSAPP_GRAPH_VERSION || true)" ] || SET[${#SET[@]}-1]="WHATSAPP_GRAPH_VERSION=v21.0"
  secret_made whatsapp-verify-token WHATSAPP_VERIFY_TOKEN; want WHATSAPP_RENT_REMINDERS true; ON+=("WhatsApp rent reminders")
else WAITING+=("WhatsApp rent reminders: needs WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_PHONE_NUMBER_ID and the three approved templates with WHATSAPP_TEMPLATE_LANG"); fi

# Job posts to the companies' own Facebook and LinkedIn pages (Fauzan, 2 Dec 2026: "Switch on"). The page keys are one
# secret, JSON by company id: {"co-x": {"facebook": {"pageId": "..", "token": ".."}, "linkedin": {"organizationId": "..",
# "token": ".."}}}. A company with no keys keeps "Post on" and the link recorded by hand.
if secret_from_env job-ads-pages JOB_ADS_PAGES_JSON; then want JOB_ADS_PUBLISH true; ON+=("Job posts sent by themselves to the connected Facebook and LinkedIn pages")
else WAITING+=("Job posts by themselves: needs JOB_ADS_PAGES_JSON (each company's Facebook page id and page token, LinkedIn organization id and token)"); fi

# Operator Microsoft sign-in for the CMS command-centre app (Fauzan, 2 Dec 2026: "Yes. Preparing thier microsoft sign in").
# The CMS app runs on its own server, not this container app: set CMS_ENTRA_SIGN_IN=true with CMS_ENTRA_TENANT_ID and
# CMS_ENTRA_CLIENT_ID there (apps/cms/src/operator-sign-in.ts). Listed here so it is not forgotten.
WAITING+=("CMS operator Microsoft sign-in: on the CMS server, CMS_ENTRA_SIGN_IN=true with CMS_ENTRA_TENANT_ID and CMS_ENTRA_CLIENT_ID once IT has registered the app")

# CMS street map (Fauzan's review, 2 Dec 2026): Plain drawing stays the default for real sites. The street map is offered
# only with an approved or self-hosted tile service (https, with {z}/{x}/{y}); the public OpenStreetMap server is refused
# by the API, and IT adds the tile host to the web's img-src first.
if given CMS_MAP_TILE_URL; then want CMS_MAP_TILE_URL "$(val CMS_MAP_TILE_URL)"; given CMS_MAP_TILE_CREDIT && want CMS_MAP_TILE_CREDIT "$(val CMS_MAP_TILE_CREDIT)"; ON+=("CMS street map (approved tiles, fixed view)")
else WAITING+=("CMS street map: Plain drawing until CMS_MAP_TILE_URL names an approved or self-hosted tile service (map privacy check first)"); fi

echo; echo "Turned on by this run:"; printf '  + %s\n' "${ON[@]}"
echo; echo "Waiting (stay off until their values are given; run again after):"; printf '  - %s\n' "${WAITING[@]:-none}"
echo; echo "Settings ($APP, one update):"
for s in "${SET[@]}"; do k=${s%%=*}; echo "  $k: $(cur "$k" || true) -> ${s#*=}"; done
echo "New container secrets: ${#NEW_SECRETS[@]} (values not shown)"
$APPLY || { echo; echo "Nothing changed. Run again with --apply to do it."; exit 0; }

read -r -p "Type ALL-ON to change staging: " ok
[ "$ok" = ALL-ON ] || { echo "Not confirmed. Nothing changed."; exit 1; }
if [ ${#NEW_SECRETS[@]} -gt 0 ]; then az containerapp secret set -n "$APP" -g "$RG" --secrets "${NEW_SECRETS[@]}" -o none; echo "Container secrets set."; fi
unset NEW_SECRETS
az containerapp update -n "$APP" -g "$RG" --set-env-vars "${SET[@]}" -o none
echo "Settings sent; waiting for the new revision..."
for i in $(seq 1 30); do
  sleep "$WAIT_SECONDS"
  if curl -sf -m 15 "$API/api/health" >/dev/null; then echo "Staging is up with everything above ON."; exit 0; fi
done
echo "The API did not answer health within the wait. Check: az containerapp revision list -n $APP -g $RG -o table"
echo "To go back, activate the previous revision: az containerapp revision activate -n $APP -g $RG --revision <previous>"
exit 1
