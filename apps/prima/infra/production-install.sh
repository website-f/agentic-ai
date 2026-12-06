bash <<'PRIMA_PRODUCTION_INSTALL'
# Prima PRODUCTION module install for the first Prima Home site (docs/prima-home/08). Paste into Azure Cloud Shell
# (Bash), signed in with your own Azure account, ONLY after Fauzan's go-ahead in words for this run. It mirrors
# infra/staging-catch-up.sh: one run of the production database setup job with ops/production/install.cjs, which hands
# the schema to prima_owner, checks the base, installs the release list and ops/production/modules.json, then closes
# the owner's sign-in. It switches nothing on.
#
# Before pasting:
#   export PRIMA_STAGE=production
#   export RG=<production resource group> ACR=<production registry> SETUP_JOB=<production setup job>
#   export IMAGE_TAG=<40-character commit ID of the image built from main>
#   export SITE_NAME=<the approved first site's name, as Prima shows it>
# You then type the site's name to go on. Any staging name is refused.
set -euo pipefail
[ "${PRIMA_STAGE:-}" = production ] || { echo "Refused: set PRIMA_STAGE=production. Nothing was changed."; exit 1; }
for k in RG ACR SETUP_JOB; do
  val=${!k:-}
  [ -n "$val" ] || { echo "Set $k first. Nothing was changed."; exit 1; }
  [[ "$val" == *staging* ]] && { echo "$k is a staging name ($val). Refusing. Nothing was changed."; exit 1; }
  [[ "$val" == *prod* ]] || { echo "$k must be a production name. Nothing was changed."; exit 1; }
done
SITE=${SITE_NAME:-}
[ ${#SITE} -ge 3 ] || { echo "Set SITE_NAME to the approved first site's name. Nothing was changed."; exit 1; }
TAG=${IMAGE_TAG:-}
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || { echo "Set IMAGE_TAG to the 40-character commit ID of the image first. Nothing was changed."; exit 1; }
JOB=$SETUP_JOB
IMAGE=$ACR.azurecr.io/prima-api:$TAG
[ "$(az acr repository show-tags -n "$ACR" --repository prima-api --query "contains(@, '$TAG')" -o tsv 2>/dev/null)" = true ] ||
  { echo "Image $IMAGE was not found. Nothing was changed."; exit 1; }
CURRENT=$(az containerapp job show -n "$JOB" -g "$RG" --query "properties.template.containers[0].image" -o tsv 2>/dev/null || true)
[ -n "$CURRENT" ] || { echo "Setup job $JOB was not found in $RG. Nothing was changed."; exit 1; }
CMD=$(az containerapp job show -n "$JOB" -g "$RG" --query "join(' ', properties.template.containers[0].command || \`[]\`)" -o tsv)
ARGS=$(az containerapp job show -n "$JOB" -g "$RG" --query "join(' ', properties.template.containers[0].args || \`[]\`)" -o tsv)
[[ "$ARGS $CMD" == *db-setup* ]] || { echo "Job $JOB does not run db-setup. Stopping; nothing was changed."; exit 1; }
echo "Production setup job: $JOB"
echo "Install image:        $IMAGE"
echo "Site:                 $SITE"
echo "Time now (UTC):       $(date -u +%Y-%m-%dT%H:%M:%SZ)  <- restore point if the database ever needs to go back"
read -r -p "Type the site's name exactly to install the production modules once: " answer </dev/tty
[ "$answer" = "$SITE" ] || { echo "Stopped; nothing was changed."; exit 1; }

restore() {
  echo "Putting the setup job back to its own image and command..."
  local cmdflag=() argflag=()
  [ -n "$CMD" ] && cmdflag=(--command $CMD)
  [ -n "$ARGS" ] && argflag=(--args $ARGS)
  az containerapp job update -n "$JOB" -g "$RG" --image "$CURRENT" "${cmdflag[@]}" "${argflag[@]}" -o none &&
    echo "Setup job restored." || echo "Could not restore the job. Run: az containerapp job update -n $JOB -g $RG --image $CURRENT --args $ARGS"
}
trap restore EXIT

az containerapp job update -n "$JOB" -g "$RG" --image "$IMAGE" --command node \
  --args /app/ops/production/install.cjs execute INSTALL_PRODUCTION \
  --set-env-vars PRIMA_STAGE=production --replica-timeout 1800 --replica-retry-limit 0 -o none
RUN=$(az containerapp job start -n "$JOB" -g "$RG" --query name -o tsv)
echo "Started run $RUN"
STATUS=Unknown
for _ in $(seq 1 120); do
  STATUS=$(az containerapp job execution show -n "$JOB" -g "$RG" --job-execution-name "$RUN" --query properties.status -o tsv)
  echo "  $STATUS"
  [ "$STATUS" = Succeeded ] || [ "$STATUS" = Failed ] && break
  sleep 15
done
if [ "$STATUS" = Succeeded ]; then echo "Production modules installed. Nothing was switched on."; exit 0; fi
echo "Production install did not finish (status $STATUS). Nothing is retried automatically; send the job's log to Claude."
exit 1
PRIMA_PRODUCTION_INSTALL
