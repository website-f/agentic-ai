#!/usr/bin/env bash
# Staging test guard (Fauzan, 30 Nov 2026: "ok" to a test guard sign-in on staging that gets past the IT pilot).
# STAGING ONLY. Runs ops/staging-test-guard once as a one-off run of the existing database setup job, which already
# holds the admin login secret (db-admin-url); nothing is printed from that secret. The job is put back to its own image
# and db-setup command afterwards, whatever happened. Same pattern as infra/staging-catch-up.sh.
#
#   IMAGE_TAG=<40-character commit ID> infra/staging-test-guard.sh plan                    companies and usable sites
#   IMAGE_TAG=<...> infra/staging-test-guard.sh plan <company id>                          that company's sites
#   IMAGE_TAG=<...> infra/staging-test-guard.sh execute <company id> <site id>             make the test guard (asks first)
#   IMAGE_TAG=<...> infra/staging-test-guard.sh execute <company id> new <lat> <lng>       also a synthetic test site there
#
# execute makes one synthetic guard (staff number TEST-GUARD-1), their own-view sign-in and published duty shifts at the
# site for 7 days, 09:00-18:00 Malaysia time (a later run corrects UTC times an earlier run wrote and excuses each
# shift's no-show, so the PIC gets no alerts for the test guard); a second run changes nothing. The PIN and the phone code are then set in
# the app (People > Set PIN; Guard phones > phone code), as for any guard.
# Needs: az signed in as someone allowed to update caj-prima-dbsetup-staging. If the job has another name: SETUP_JOB=<name>.
set -euo pipefail
RG=rg-prima-staging-sea
ACR=acrprimastagingsea
JOB=${SETUP_JOB:-caj-prima-dbsetup-staging}
TAG=${IMAGE_TAG:-}
ID='^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$'
MODE=${1:-}
case "$MODE" in
  plan) [ $# -le 2 ] && { [ $# -eq 1 ] || [[ "$2" =~ $ID ]]; } || { echo "Usage: $0 plan [company id]"; exit 2; }
        JOBARGS=(/app/ops/staging-test-guard/test-guard.cjs plan "${@:2}") ;;
  execute) NUM='^[0-9]{1,3}(\.[0-9]{1,7})?$'
        { [ $# -eq 3 ] && [[ "$2" =~ $ID ]] && [[ "$3" =~ $ID ]]; } ||
          { [ $# -eq 5 ] && [[ "$2" =~ $ID ]] && [ "$3" = new ] && [[ "$4" =~ $NUM ]] && [[ "$5" =~ $NUM ]]; } ||
          { echo "Usage: $0 execute <company id> <site id>   or   $0 execute <company id> new <lat> <lng>"; exit 2; }
        JOBARGS=(/app/ops/staging-test-guard/test-guard.cjs execute TEST_GUARD_STAGING "${@:2}") ;;
  *) echo "Usage: $0 plan [company id] | execute <company id> <site id>"; exit 2 ;;
esac
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || { echo "Set IMAGE_TAG to the 40-character commit ID of the image first. Nothing was changed."; exit 1; }
IMAGE=$ACR.azurecr.io/prima-api:$TAG
[ "$(az acr repository show-tags -n $ACR --repository prima-api --query "contains(@, '$TAG')" -o tsv 2>/dev/null)" = true ] ||
  { echo "Image $IMAGE was not found. Build and push it from main first. Nothing was changed."; exit 1; }
CURRENT=$(az containerapp job show -n "$JOB" -g $RG --query "properties.template.containers[0].image" -o tsv 2>/dev/null || true)
[ -n "$CURRENT" ] || { echo "Setup job $JOB was not found in $RG. Nothing was changed."; exit 1; }
CMD=$(az containerapp job show -n "$JOB" -g $RG --query "join(' ', properties.template.containers[0].command || \`[]\`)" -o tsv)
ARGS=$(az containerapp job show -n "$JOB" -g $RG --query "join(' ', properties.template.containers[0].args || \`[]\`)" -o tsv)
TIMEOUT=$(az containerapp job show -n "$JOB" -g $RG --query "properties.configuration.replicaTimeout" -o tsv)
RETRIES=$(az containerapp job show -n "$JOB" -g $RG --query "properties.configuration.replicaRetryLimit" -o tsv)
[[ "$ARGS $CMD" == *db-setup* ]] || { echo "Job $JOB does not run db-setup (command: $CMD, args: $ARGS). Stopping; nothing was changed."; exit 1; }
echo "Setup job:  $JOB (image now $CURRENT)"
echo "Run image:  $IMAGE"
echo "Step:       ${JOBARGS[*]:1}"
if [ "$MODE" = execute ]; then
  read -r -p "Type GUARD to make the synthetic test guard on staging: " answer </dev/tty
  [ "$answer" = GUARD ] || { echo "Stopped; nothing was changed."; exit 1; }
fi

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

az containerapp job update -n "$JOB" -g $RG --image "$IMAGE" --command node --args "${JOBARGS[@]}" \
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
[ "$STATUS" = Succeeded ] && exit 0
echo "The run did not finish (status $STATUS). Nothing is retried automatically."
exit 1
