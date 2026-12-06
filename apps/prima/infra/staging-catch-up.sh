bash <<'PRIMA_CATCH_UP'
# Prima staging catch-up (Fauzan, 30 Nov 2026; decision card "New restricted owner"). Paste into Azure Cloud Shell
# (Bash), signed in with your own Azure account. Staging only. It runs ops/staging-catch-up once, as a one-off run of
# the existing database setup job, which already holds the admin login secret (db-admin-url). Nothing is printed
# from that secret.
#
# Before pasting, set the image built from main that contains ops/staging-catch-up:
#   export IMAGE_TAG=<40-character commit ID>
# If your setup job is not called caj-prima-dbsetup-staging, also: export SETUP_JOB=<its name>
#
# What it does, after you type MIGRATE:
#  1. checks the image exists in acrprimastagingsea and the job is the db-setup job;
#  2. notes the time (Azure keeps automatic backups: restore to a point just before it if needed);
#  3. points the job at the image with the catch-up command, no automatic retry, and runs it once:
#     owner handover to prima_owner, base 4b4cf4d3 -> 970b976b, the 32 release modules, the off-list modules in
#     ops/staging-catch-up/off-list.json (guard-roster, guard-pay-preparers and sql-posting stay held back for the
#     CEO); on a second run every step already done is skipped and only the new modules run;
#  4. puts the job back to its own image and db-setup command, whatever happened.
# The API is not changed here. When the run adds the wall modules (arms-keeper, bulk-load-ok, business-walls, cos-cover,
# more-walls), deploy the image to the API FIRST: only an API from that commit on accepts them at its release check.
set -euo pipefail
[ "${PRIMA_STAGE:-staging}" = staging ] || { echo "Refused: PRIMA_STAGE is ${PRIMA_STAGE}. This script is for staging only; use the infra/production-* scripts." >&2; exit 2; }
RG=rg-prima-staging-sea
ACR=acrprimastagingsea
JOB=${SETUP_JOB:-caj-prima-dbsetup-staging}
TAG=${IMAGE_TAG:-}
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
echo "Setup job:      $JOB"
echo "Current image:  $CURRENT"
echo "Catch-up image: $IMAGE"
echo "Time now (UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)  <- restore point if the database ever needs to go back"
read -r -p "Type MIGRATE to run the staging catch-up once: " answer </dev/tty
[ "$answer" = MIGRATE ] || { echo "Stopped; nothing was changed."; exit 1; }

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
  --args /app/ops/staging-catch-up/catch-up.cjs execute CATCH_UP_STAGING \
  --replica-timeout 1800 --replica-retry-limit 0 -o none
RUN=$(az containerapp job start -n "$JOB" -g $RG --query name -o tsv)
echo "Started run $RUN"
STATUS=Unknown
for _ in $(seq 1 120); do
  STATUS=$(az containerapp job execution show -n "$JOB" -g $RG --job-execution-name "$RUN" --query properties.status -o tsv)
  echo "  $STATUS"
  [ "$STATUS" = Succeeded ] || [ "$STATUS" = Failed ] && break
  sleep 15
done
echo "--- catch-up report (one line per step; no secrets) ---"
az containerapp job logs show -n "$JOB" -g $RG --execution "$RUN" --container "$(az containerapp job show -n "$JOB" -g $RG --query "properties.template.containers[0].name" -o tsv)" --format text 2>/dev/null ||
  echo "(Report not available here: open Log Analytics, table ContainerAppConsoleLogs_CL, job $JOB, run $RUN.)"
if [ "$STATUS" = Succeeded ]; then echo "Staging catch-up done. Next: deploy image $TAG to the API and the website."; exit 0; fi
echo "Staging catch-up did not finish (status $STATUS). Nothing is retried automatically; send the report above to Claude."
exit 1
PRIMA_CATCH_UP
