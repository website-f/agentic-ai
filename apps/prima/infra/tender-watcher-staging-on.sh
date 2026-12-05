#!/usr/bin/env bash
# Switches the tender watcher on for staging (Fauzan, 1 Dec 2026: "Merge. Than on the tender watcher").
# STAGING ONLY: it changes ca-prima-api-staging and adds one system sign-in on the staging database, nothing else.
# See docs/TENDER_COMPANY_ONLY.md and ops/staging-tender-watcher/README.md.
#
# What it does, in order:
#   1. Shows the staging API's image and health, and checks the image has the tender brief code (POST
#      /api/tender-opportunities/x/brief/share answers 401 without a sign-in; an old image answers 404).
#   2. With --apply, after a person types WATCHER: runs ops/staging-tender-watcher once as a one-off run of the database
#      setup job, with the API's own image, to add the system sign-in u-tender-watcher (integration tender_watcher, no
#      companies) when it is missing. The job is put back to its own image and db-setup command afterwards.
#   3. Sets TENDER_WATCHER_ENABLED=true on the API and waits for /api/health. The first read is 15 minutes after the new
#      revision starts, then once every 24 hours.
#
# The watcher reads only the tender sites the Director Office added AND allowed in the app (Tender opportunities >
# Tender sites > allow, after reading the site's terms). Until a site is allowed, a run reads nothing.
#
# Without --apply it only shows what it would change. Needs: az signed in (az login) as someone allowed to update
# ca-prima-api-staging and caj-prima-dbsetup-staging; jq; curl.
#
# To switch off: --off [--apply]. It removes TENDER_WATCHER_ENABLED (the system sign-in stays; it does nothing while off).
#
# Usage: infra/tender-watcher-staging-on.sh [--apply]
#        infra/tender-watcher-staging-on.sh --off [--apply]
set -euo pipefail
APPLY=false OFF=false
for a in "$@"; do
  case "$a" in
    --apply) APPLY=true ;;
    --off) OFF=true ;;
    *) echo "Unknown option $a. Usage: $0 [--apply] | --off [--apply]"; exit 2 ;;
  esac
done
WAIT_SECONDS=${WATCHER_WAIT_SECONDS:-10}

RG=rg-prima-staging-sea
APP=ca-prima-api-staging
JOB=${SETUP_JOB:-caj-prima-dbsetup-staging}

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
  echo "Planned change on $APP (staging only): tender watcher off"
  echo "  TENDER_WATCHER_ENABLED: $(cur TENDER_WATCHER_ENABLED || true) -> (removed)"
  $APPLY || { echo; echo "Nothing changed. Run again with --off --apply to do it."; exit 0; }
  az containerapp update -n "$APP" -g "$RG" --remove-env-vars TENDER_WATCHER_ENABLED -o none
  echo "Setting sent; waiting for the new revision..."
  wait_health && { echo "The tender watcher is OFF on staging."; exit 0; }
  echo "The API did not answer health within the wait: az containerapp revision list -n $APP -g $RG -o table"
  exit 1
fi

CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 20 -X POST "$API/api/tender-opportunities/x/brief/share" || echo 000)
if [ "$CODE" != 401 ]; then
  echo "This staging image does not have the tender brief code yet (POST /api/tender-opportunities/x/brief/share"
  echo "answered $CODE, expected 401). Deploy the current main to staging first (Deploy staging), then run this again."
  exit 1
fi

echo
echo "Planned changes (staging only):"
echo "  System sign-in u-tender-watcher on the staging database: added if missing (one-off run of $JOB)"
echo "  TENDER_WATCHER_ENABLED on $APP: $(cur TENDER_WATCHER_ENABLED || true) -> true"
$APPLY || { echo; echo "Nothing changed. Run again with --apply to do it."; exit 0; }
read -r -p "Type WATCHER to switch the tender watcher on for staging: " answer </dev/tty
[ "$answer" = WATCHER ] || { echo "Stopped; nothing was changed."; exit 1; }

# Step 2: the system sign-in, with the API's own image (the same code as the API that will use it).
CURRENT=$(az containerapp job show -n "$JOB" -g $RG --query "properties.template.containers[0].image" -o tsv 2>/dev/null || true)
[ -n "$CURRENT" ] || { echo "Setup job $JOB was not found in $RG. Nothing was changed."; exit 1; }
CMD=$(az containerapp job show -n "$JOB" -g $RG --query "join(' ', properties.template.containers[0].command || \`[]\`)" -o tsv)
ARGS=$(az containerapp job show -n "$JOB" -g $RG --query "join(' ', properties.template.containers[0].args || \`[]\`)" -o tsv)
TIMEOUT=$(az containerapp job show -n "$JOB" -g $RG --query "properties.configuration.replicaTimeout" -o tsv)
RETRIES=$(az containerapp job show -n "$JOB" -g $RG --query "properties.configuration.replicaRetryLimit" -o tsv)
[[ "$ARGS $CMD" == *db-setup* ]] || { echo "Job $JOB does not run db-setup (command: $CMD, args: $ARGS). Stopping; nothing was changed."; exit 1; }
restore() {
  echo "Putting the setup job back to its own image and command..."
  local cmdflag=() argflag=()
  [ -n "$CMD" ] && cmdflag=(--command $CMD)
  [ -n "$ARGS" ] && argflag=(--args $ARGS)
  az containerapp job update -n "$JOB" -g $RG --image "$CURRENT" "${cmdflag[@]}" "${argflag[@]}" \
    --replica-timeout "${TIMEOUT:-1800}" --replica-retry-limit "${RETRIES:-0}" -o none &&
    echo "Setup job restored." || echo "Could not restore the job. Run: az containerapp job update -n $JOB -g $RG --image $CURRENT --args $ARGS"
}
trap restore EXIT
az containerapp job update -n "$JOB" -g $RG --image "$IMAGE" --command node \
  --args /app/ops/staging-tender-watcher/watcher-account.cjs execute WATCHER_ACCOUNT_STAGING \
  --replica-timeout 600 --replica-retry-limit 0 -o none
RUN=$(az containerapp job start -n "$JOB" -g $RG --query name -o tsv)
echo "Started run $RUN"
STATUS=Unknown
for _ in $(seq 1 60); do
  STATUS=$(az containerapp job execution show -n "$JOB" -g $RG --job-execution-name "$RUN" --query properties.status -o tsv)
  echo "  $STATUS"
  [ "$STATUS" = Succeeded ] || [ "$STATUS" = Failed ] && break
  sleep 10
done
echo "--- report (one line per step; no secrets) ---"
az containerapp job logs show -n "$JOB" -g $RG --execution "$RUN" --container "$(az containerapp job show -n "$JOB" -g $RG --query "properties.template.containers[0].name" -o tsv)" --format text 2>/dev/null ||
  echo "(Report not available here: open Log Analytics, table ContainerAppConsoleLogs_CL, job $JOB, run $RUN.)"
[ "$STATUS" = Succeeded ] || { echo "The run did not finish (status $STATUS). The watcher was NOT switched on."; exit 1; }
restore
trap - EXIT

# Step 3: the switch.
az containerapp update -n "$APP" -g "$RG" --set-env-vars TENDER_WATCHER_ENABLED=true -o none
echo "Setting sent; waiting for the new revision..."
if wait_health; then
  echo "The tender watcher is ON on staging. First read about 15 minutes from now, then every 24 hours."
  echo "Next: the Director Office adds each tender site and allows it in Tender opportunities > Tender sites."
  echo "To switch off: $0 --off --apply"
  exit 0
fi
echo "The API did not answer health within the wait: az containerapp revision list -n $APP -g $RG -o table"
exit 1
