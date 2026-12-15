#!/usr/bin/env bash
# Switches staging View as on for named Microsoft accounts (Fauzan, 30 Nov 2026: "create global admin for
# <staff-account> so it can view as all staff to see all workflow"; decision card "Build View as on real staging").
# STAGING ONLY: it changes ca-prima-api-staging and nothing else. See docs/STAGING_VIEW_AS.md.
#
# What it does, in order:
#   1. Shows the staging API's image and health, and checks the image has the View as code (GET /api/view-as answers
#      401 without a sign-in; an old image answers 404).
#   2. Looks up each sign-in name's Microsoft object ID in the tenant (az ad user show). Nothing else is read.
#   3. Sets VIEW_AS=on, PRIMA_STAGE=staging and VIEW_AS_VIEWERS=<object IDs> on the API, and waits for /api/health.
#
# Without --apply it only shows what it would change. Needs: az signed in (az login) as someone allowed to update
# ca-prima-api-staging and read users in the tenant; jq; curl.
#
# Each viewer still needs their own staging Prima account linked to the same Microsoft account (Accounts and Access),
# and must be let in by the pilot or a rollout, exactly like any other sign-in.
#
# To switch off: --off [--apply]. It removes VIEW_AS and VIEW_AS_VIEWERS (PRIMA_STAGE stays; it only names the stage).
#
# Usage: infra/view-as-staging-on.sh <sign-in name>[,<sign-in name>...] [--apply]
#        infra/view-as-staging-on.sh --off [--apply]
set -euo pipefail
APPLY=false OFF=false NAMES=""
for a in "$@"; do
  case "$a" in
    --apply) APPLY=true ;;
    --off) OFF=true ;;
    -*) echo "Unknown option $a. Usage: $0 <sign-in name>[,...] [--apply] | --off [--apply]"; exit 2 ;;
    *) NAMES="$a" ;;
  esac
done
$OFF || [ -n "$NAMES" ] || { echo "Say whose Microsoft sign-in may use View as, e.g. $0 person@company.com"; exit 2; }
WAIT_SECONDS=${VIEW_AS_WAIT_SECONDS:-10}

RG=rg-prima-staging-sea
APP=ca-prima-api-staging

for t in az jq curl; do command -v "$t" >/dev/null || { echo "Missing $t."; exit 1; }; done
az account show -o none 2>/dev/null || { echo "Azure CLI is not signed in. Run: az login"; exit 1; }
az extension add -n containerapp --upgrade -y --only-show-errors >/dev/null 2>&1 || true

FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)
API="https://$FQDN"
IMAGE=$(az containerapp show -n "$APP" -g "$RG" --query 'properties.template.containers[0].image' -o tsv)
ENV_JSON=$(az containerapp show -n "$APP" -g "$RG" --query 'properties.template.containers[0].env' -o json)
cur() { jq -r --arg k "$1" '.[] | select(.name==$k) | (.value // ("secretref:" + .secretRef))' <<<"$ENV_JSON"; }

echo "Staging API: $API"
echo "Image now:   $IMAGE"
echo "Health:      $(curl -s -m 20 "$API/api/health" || echo 'no answer')"

wait_health() {
  local i
  for i in $(seq 1 30); do
    sleep "$WAIT_SECONDS"
    if curl -sf -m 15 "$API/api/health" >/dev/null; then return 0; fi
  done
  return 1
}

if $OFF; then
  echo
  echo "Planned changes on $APP (staging only): View as off"
  echo "  VIEW_AS:         $(cur VIEW_AS || true) -> (removed)"
  echo "  VIEW_AS_VIEWERS: $(cur VIEW_AS_VIEWERS || true) -> (removed)"
  $APPLY || { echo; echo "Nothing changed. Run again with --off --apply to do it."; exit 0; }
  az containerapp update -n "$APP" -g "$RG" --remove-env-vars VIEW_AS VIEW_AS_VIEWERS -o none
  echo "Settings sent; waiting for the new revision..."
  wait_health && { echo "View as is OFF on staging."; exit 0; }
  echo "The API did not answer health within the wait: az containerapp revision list -n $APP -g $RG -o table"
  exit 1
fi

CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$API/api/view-as" || echo 000)
if [ "$CODE" != 401 ]; then
  echo "This staging image does not have the View as code yet (GET /api/view-as answered $CODE, expected 401)."
  echo "Deploy the current main to staging first, then run this again."
  exit 1
fi

OIDS=""
IFS=',' read -r -a LIST <<<"$NAMES"
for n in "${LIST[@]}"; do
  n=$(echo "$n" | tr -d '[:space:]')
  [ -n "$n" ] || continue
  OID=$(az ad user show --id "$n" --query id -o tsv 2>/dev/null || true)
  [[ "$OID" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "No Microsoft account $n in this tenant (or no right to read users)."; exit 1; }
  echo "Viewer:      $n -> $OID"
  OIDS="${OIDS:+$OIDS,}$OID"
done
[ -n "$OIDS" ] || { echo "No viewer found."; exit 1; }

echo
echo "Planned changes on $APP (staging only):"
echo "  VIEW_AS:         $(cur VIEW_AS || true) -> on"
echo "  PRIMA_STAGE:     $(cur PRIMA_STAGE || true) -> staging"
echo "  VIEW_AS_VIEWERS: $(cur VIEW_AS_VIEWERS || true) -> $OIDS"
$APPLY || { echo; echo "Nothing changed. Run again with --apply to do it."; exit 0; }

az containerapp update -n "$APP" -g "$RG" --set-env-vars VIEW_AS=on PRIMA_STAGE=staging "VIEW_AS_VIEWERS=$OIDS" -o none
echo "Settings sent; waiting for the new revision..."
if wait_health; then
  echo "View as is ON on staging for: $NAMES. Health: $(curl -s -m 15 "$API/api/health")"
  echo "To switch off: $0 --off --apply"
  exit 0
fi
echo "The API did not answer health within the wait: az containerapp revision list -n $APP -g $RG -o table"
exit 1
