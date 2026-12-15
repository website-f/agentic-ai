#!/usr/bin/env bash
# Staging office account (Fauzan, 30 Nov 2026: "do it for me", the staff account that uses staging View as).
# STAGING ONLY. Runs ops/staging-office-account once as a one-off run of the existing database setup job, which already
# holds the admin login secret (db-admin-url); nothing is printed from that secret. The job is put back to its own image
# and db-setup command afterwards, whatever happened. Same pattern as infra/staging-test-guard.sh.
#
#   IMAGE_TAG=<40-character commit ID> infra/staging-office-account.sh plan <sign-in name>            who it is linked to
#   IMAGE_TAG=<...> infra/staging-office-account.sh execute <sign-in name> new-hr-admin               add a central HR Admin
#     (new-hr-admin on a Microsoft account that already has one account makes it a second post: staging post switch)
#   IMAGE_TAG=<...> infra/staging-office-account.sh execute <sign-in name> new-sysdev                 add the System Developer
#     and Integrator (IT Lead rights; sees every screen through staging View as, read only)
#   IMAGE_TAG=<...> infra/staging-office-account.sh execute <sign-in name> link <prima user id>       link an existing account
#   IMAGE_TAG=<...> infra/staging-office-account.sh execute <sign-in name> hr-access <company id>     monitor access to that
#     company for the HR Admin post on that Microsoft account (central HR approves that company's guard faces)
#
# The Microsoft object ID is looked up here (az ad user show) and passed to the job; it is not printed.
# Needs: az signed in as someone allowed to update caj-prima-dbsetup-staging and read users. SETUP_JOB=<name> if renamed.
set -euo pipefail
RG=rg-prima-staging-sea
ACR=acrprimastagingsea
JOB=${SETUP_JOB:-caj-prima-dbsetup-staging}
TAG=${IMAGE_TAG:-}
UID_RE='^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
MODE=${1:-}
WHO=${2:-}
usage() { echo "Usage: $0 plan <sign-in name> | execute <sign-in name> new-hr-admin|new-sysdev | execute <sign-in name> link <prima user id> | execute <sign-in name> hr-access <company id>"; exit 2; }
[ -n "$WHO" ] || usage
OID=$(az ad user show --id "$WHO" --query id -o tsv 2>/dev/null || true)
[[ "$OID" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "No Microsoft account $WHO in this tenant (or no right to read users). Nothing was changed."; exit 1; }
case "$MODE" in
  plan) [ $# -eq 2 ] || usage; JOBARGS=(/app/ops/staging-office-account/office-account.cjs plan "$OID") ;;
  execute)
    if [ $# -eq 3 ] && { [ "$3" = new-hr-admin ] || [ "$3" = new-sysdev ]; }; then JOBARGS=(/app/ops/staging-office-account/office-account.cjs execute OFFICE_ACCOUNT_STAGING "$OID" "$3")
    elif [ $# -eq 4 ] && { [ "$3" = link ] || [ "$3" = hr-access ]; } && [[ "$4" =~ $UID_RE ]]; then JOBARGS=(/app/ops/staging-office-account/office-account.cjs execute OFFICE_ACCOUNT_STAGING "$OID" "$3" "$4")
    else usage; fi ;;
  *) usage ;;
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
echo "Step:       $MODE for $WHO ${JOBARGS[*]:4}"
if [ "$MODE" = execute ]; then
  read -r -p "Type ACCOUNT to make this office account change on staging: " answer </dev/tty
  [ "$answer" = ACCOUNT ] || { echo "Stopped; nothing was changed."; exit 1; }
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
