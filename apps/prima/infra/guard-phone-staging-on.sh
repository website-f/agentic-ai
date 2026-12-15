#!/usr/bin/env bash
# Switches guard phones on for the STAGING API only, so the Prima Guard test app can be tried on real phones
# (Fauzan, 28 Nov 2026: "Proceed" to switch guard phones on in staging). Production is never touched.
#
# What it does, in order:
#   1. Shows the staging API's current image and whether guard phones are on (GET /api/auth/config).
#   2. Makes a new random GUARD_PHONE_SECRET (48 characters) in Key Vault kv-prima-staging-sea as
#      "guard-phone-secret", unless that secret is already there. The value is never printed.
#   3. Checks that the API's own identity id-prima-staging-app may read that one secret, then points the API's
#      container secret "guard-phone-secret" at it through that identity.
#   4. Sets GUARD_PHONE=on, GUARD_PHONE_SECRET=secretref:guard-phone-secret, and adds the app origins
#      https://localhost (Android) and capacitor://localhost (iPhone) to WEB_ORIGIN, keeping the website address.
#   5. Waits for the new revision and checks /api/health and /api/auth/config again.
#
# Without --apply it only shows what it would change. Needs: az signed in (az login) as someone allowed to write the
# Key Vault secret and update ca-prima-api-staging; jq; curl.
#
# To switch off again and put back the website-only setting (review, 30 Nov 2026): --off. It removes GUARD_PHONE and
# GUARD_PHONE_SECRET from the API, takes only the app origins out of WEB_ORIGIN (the website stays), removes the
# container secret, and waits for /api/auth/config to report guard phones off. The Key Vault secret is kept so a later
# trial reuses it. infra/check-staging.sh passes both while the trial is on and after it is switched off.
#
# Usage: infra/guard-phone-staging-on.sh [--apply]          trial on (dry run without --apply)
#        infra/guard-phone-staging-on.sh --off [--apply]    switch off and restore (dry run without --apply)
set -euo pipefail
APPLY=false OFF=false
for a in "$@"; do
  case "$a" in
    --apply) APPLY=true ;;
    --off) OFF=true ;;
    *) echo "Unknown option $a. Usage: $0 [--off] [--apply]"; exit 2 ;;
  esac
done
WAIT_SECONDS=${GUARD_PHONE_WAIT_SECONDS:-10}
# shellcheck source=infra/guard-phone-origins.sh
. "$(dirname "$0")/guard-phone-origins.sh"

RG=rg-prima-staging-sea
APP=ca-prima-api-staging
KV=kv-prima-staging-sea
KV_SECRET=guard-phone-secret
APP_SECRET=guard-phone-secret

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
CONFIG=$(curl -s -m 20 "$API/api/auth/config" || echo '{}')
if ! $OFF && ! jq -e 'has("guardPhone")' <<<"$CONFIG" >/dev/null 2>&1; then
  echo "This staging image does not have the guard phone code yet (no guardPhone in /api/auth/config)."
  echo "Deploy the current main to staging first, then run this again."
  exit 1
fi
echo "Guard phones on now: $(jq -r '.guardPhone // false' <<<"$CONFIG" 2>/dev/null || echo unknown)"

OLD_ORIGIN=$(cur WEB_ORIGIN)
[ -n "$OLD_ORIGIN" ] || { echo "WEB_ORIGIN is empty on $APP; refusing (the website address must stay)."; exit 1; }

# wait_for <true|false>: wait until /api/auth/config reports guard phones on (true) or off (false).
wait_for() {
  local i C
  for i in $(seq 1 30); do
    sleep "$WAIT_SECONDS"
    C=$(curl -s -m 15 "$API/api/auth/config" || true)
    if [ "$(jq -r '.guardPhone // false | tostring' <<<"$C" 2>/dev/null)" = "$1" ]; then return 0; fi
  done
  return 1
}

if $OFF; then
  WEB_ONLY=$(guard_origins_remove "$OLD_ORIGIN")
  [ -n "$WEB_ONLY" ] || { echo "WEB_ORIGIN '$OLD_ORIGIN' has no website address left once the app origins are out; refusing."; exit 1; }
  HAS_SECRET=$(az containerapp secret list -n "$APP" -g "$RG" --query "[?name=='$APP_SECRET'].name" -o tsv 2>/dev/null || true)
  echo
  echo "Planned changes on $APP (staging only): guard phones off, website-only setting back"
  echo "  GUARD_PHONE:        $(cur GUARD_PHONE || true) -> (removed)"
  echo "  GUARD_PHONE_SECRET: $(cur GUARD_PHONE_SECRET || true) -> (removed)"
  echo "  WEB_ORIGIN:         $OLD_ORIGIN -> $WEB_ONLY"
  [ -n "$HAS_SECRET" ] && echo "  container secret $APP_SECRET -> (removed; Key Vault $KV/$KV_SECRET is kept)"
  if ! $APPLY; then
    echo
    echo "Nothing changed. Run again with --off --apply to do it."
    exit 0
  fi
  az containerapp update -n "$APP" -g "$RG" --set-env-vars "WEB_ORIGIN=$WEB_ONLY" --remove-env-vars GUARD_PHONE GUARD_PHONE_SECRET -o none
  echo "Settings sent; waiting for the new revision..."
  if [ -n "$HAS_SECRET" ]; then
    az containerapp secret remove -n "$APP" -g "$RG" --secret-names "$APP_SECRET" -o none && echo "Container secret $APP_SECRET removed."
  fi
  if wait_for false; then
    echo "Guard phones are OFF on staging and WEB_ORIGIN is $WEB_ONLY again. Health: $(curl -s -m 15 "$API/api/health")"
    exit 0
  fi
  echo "The API did not report guard phones off within the wait. Check the revision:"
  echo "  az containerapp revision list -n $APP -g $RG -o table"
  exit 1
fi

NEW_ORIGIN=$(guard_origins_add "$OLD_ORIGIN")

echo
echo "Planned changes on $APP (staging only):"
echo "  GUARD_PHONE:        $(cur GUARD_PHONE || true) -> on"
echo "  GUARD_PHONE_SECRET: $(cur GUARD_PHONE_SECRET || true) -> secretref:$APP_SECRET (Key Vault $KV/$KV_SECRET)"
echo "  WEB_ORIGIN:         $OLD_ORIGIN -> $NEW_ORIGIN"
if ! $APPLY; then
  echo
  echo "Nothing changed. Run again with --apply to do it."
  exit 0
fi

if az keyvault secret show --vault-name "$KV" -n "$KV_SECRET" --query id -o tsv >/dev/null 2>&1; then
  echo "Key Vault secret $KV_SECRET already exists; keeping it."
else
  VALUE=$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)
  [ ${#VALUE} -ge 32 ] || { echo "Could not make a long enough secret."; exit 1; }
  az keyvault secret set --vault-name "$KV" -n "$KV_SECRET" --value "$VALUE" -o none
  unset VALUE
  echo "Made Key Vault secret $KV_SECRET (value not shown)."
fi
SECRET_URI=$(az keyvault secret show --vault-name "$KV" -n "$KV_SECRET" --query id -o tsv | sed 's#/[0-9a-f]\{32\}$##')

# The staging API has no system identity: it reads Key Vault as its own identity id-prima-staging-app, which may read
# only the secrets it is given one by one (30 Nov 2026: the first apply failed on identityref:system). Fauzan approved
# one more read, on this secret only (decision card "Yes, allow one more secret"); a person grants it, this script
# only checks it.
APP_ID=$(az identity show -n id-prima-staging-app -g "$RG" --query id -o tsv)
APP_PID=$(az identity show -n id-prima-staging-app -g "$RG" --query principalId -o tsv)
KV_ID=$(az keyvault show -n "$KV" --query id -o tsv)
if [ "$(az role assignment list --assignee "$APP_PID" --scope "$KV_ID/secrets/$KV_SECRET" --role "Key Vault Secrets User" --query 'length(@)' -o tsv)" = 0 ]; then
  echo "id-prima-staging-app may not read $KV_SECRET yet. A person allowed to grant Azure roles runs:"
  echo "  az role assignment create --assignee-object-id $APP_PID --assignee-principal-type ServicePrincipal --role \"Key Vault Secrets User\" --scope $KV_ID/secrets/$KV_SECRET"
  echo "Then run this again. The API was not changed."
  exit 1
fi
az containerapp secret set -n "$APP" -g "$RG" \
  --secrets "$APP_SECRET=keyvaultref:$SECRET_URI,identityref:$APP_ID" -o none
echo "Container secret $APP_SECRET now reads from Key Vault."

az containerapp update -n "$APP" -g "$RG" \
  --set-env-vars GUARD_PHONE=on "GUARD_PHONE_SECRET=secretref:$APP_SECRET" "WEB_ORIGIN=$NEW_ORIGIN" -o none
echo "Settings sent; waiting for the new revision..."

if wait_for true; then
  echo "Guard phones are ON on staging. Health: $(curl -s -m 15 "$API/api/health")"
  echo "To switch off and put back the website-only setting: $0 --off --apply"
  exit 0
fi
echo "The API did not report guard phones on within the wait. Check the revision:"
echo "  az containerapp revision list -n $APP -g $RG -o table"
exit 1
