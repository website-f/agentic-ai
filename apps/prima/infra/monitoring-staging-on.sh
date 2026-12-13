#!/usr/bin/env bash
# Switches on monitoring and alerts for STAGING (whole-system review action 2; Fauzan, 13 Dec 2026: "Yes, start all
# four"). Production is never touched. No application code changes and no staff data leaves Prima: Azure reads only
# its own platform figures (request counts, restarts, CPU, storage), the API's own log lines, and one outside check of
# GET /api/health.
#
# What it does, in order (each step is skipped when it is already in place):
#   1. Log Analytics workspace log-prima-staging-sea (made by an earlier staging set-up; created here only if missing),
#      30 days, with a daily cap (LOG_CAP_GB, default 0.15 GB/day, so a month stays inside Azure's free 5 GB). The
#      Container Apps environment sends the API's logs there.
#   2. Application Insights appi-prima-staging-sea on that workspace, with a standard availability test that opens
#      <staging-api-url>/api/health every 5 minutes from three places.
#   3. Action group ag-prima-staging: an email to ALERT_EMAIL, or to the signed-in Azure user when not given.
#   4. Alert rules (the ones infra/check-golive.sh asks for, plus "slow"):
#        API 5xx errors      more than 5 server errors in 5 minutes
#        API restarts        any restart in 15 minutes
#        API down            /api/health failed from any place in 15 minutes
#        API slow            /api/health took over 3 seconds on average in 15 minutes
#        Database CPU        above 80% on average for 15 minutes
#        Database storage    above 80%
#
# Without --apply it only shows what it would create. Needs: az signed in (az login) as someone allowed to create
# resources in rg-prima-staging-sea; jq. Cost: the log cap keeps logs inside the free amount; the availability test
# and alert rules cost a few ringgit a month at most (Azure prices them per test and per rule).
#
# Usage: ALERT_EMAIL=<staff-account> infra/monitoring-staging-on.sh [--apply]
set -euo pipefail
APPLY=false
for a in "$@"; do
  case "$a" in
    --apply) APPLY=true ;;
    *) echo "Unknown option $a. Usage: $0 [--apply]"; exit 2 ;;
  esac
done

RG=rg-prima-staging-sea
LOC=southeastasia
CAE=cae-prima-staging-sea
APP=ca-prima-api-staging
PG=psql-prima-staging-sea
LAW=log-prima-staging-sea
APPI=appi-prima-staging-sea
WT=wt-prima-api-health-staging
AG=ag-prima-staging
CAP=${LOG_CAP_GB:-0.15}

for t in az jq; do command -v "$t" >/dev/null || { echo "Missing $t."; exit 1; }; done
az account show -o none 2>/dev/null || { echo "Azure CLI is not signed in. Run: az login"; exit 1; }
for x in containerapp application-insights; do az extension add -n "$x" --upgrade -y --only-show-errors >/dev/null 2>&1 || true; done

EMAIL=${ALERT_EMAIL:-$(az ad signed-in-user show --query mail -o tsv 2>/dev/null || true)}
[ -n "$EMAIL" ] && [ "$EMAIL" != None ] || EMAIL=$(az ad signed-in-user show --query userPrincipalName -o tsv 2>/dev/null || true)
[[ "$EMAIL" == *@* ]] || { echo "No alert email: give ALERT_EMAIL=<address>."; exit 1; }

FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)
HEALTH="https://$FQDN/api/health"
APP_ID=$(az containerapp show -n "$APP" -g "$RG" --query id -o tsv)
PG_ID=$(az postgres flexible-server show -n "$PG" -g "$RG" --query id -o tsv)

has() { az "$@" -o none 2>/dev/null; }
step() { if $APPLY; then echo "== $1"; else echo "Would: $1"; fi; }
run() { if $APPLY; then "$@"; fi; }

echo "Staging API:   https://$FQDN"
echo "Alerts go to:  $EMAIL"
$APPLY || echo "(dry run: nothing is created; add --apply)"

# 1. Log Analytics, and the environment's logs sent there.
if has monitor log-analytics workspace show -g "$RG" -n "$LAW"; then
  echo "Log Analytics $LAW: already there"
  quota=$(az monitor log-analytics workspace show -g "$RG" -n "$LAW" --query workspaceCapping.dailyQuotaGb -o tsv 2>/dev/null || true)
  if [ "$quota" = "$CAP" ]; then echo "Log Analytics daily cap: $CAP GB"; else
    step "set the daily cap of $LAW to $CAP GB (now ${quota:-none})"
    run az monitor log-analytics workspace update -g "$RG" -n "$LAW" --quota "$CAP" -o none
  fi
else
  step "create Log Analytics $LAW (30 days, cap $CAP GB/day)"
  run az monitor log-analytics workspace create -g "$RG" -n "$LAW" -l "$LOC" --retention-time 30 --quota "$CAP" -o none
fi
dest=$(az containerapp env show -g "$RG" -n "$CAE" --query properties.appLogsConfiguration.destination -o tsv 2>/dev/null || true)
if [ "$dest" = log-analytics ]; then echo "Environment logs: already to Log Analytics"; else
  step "send $CAE logs to $LAW"
  if $APPLY; then
    LAW_CID=$(az monitor log-analytics workspace show -g "$RG" -n "$LAW" --query customerId -o tsv)
    LAW_KEY=$(az monitor log-analytics workspace get-shared-keys -g "$RG" -n "$LAW" --query primarySharedKey -o tsv)
    az containerapp env update -g "$RG" -n "$CAE" --logs-destination log-analytics \
      --logs-workspace-id "$LAW_CID" --logs-workspace-key "$LAW_KEY" -o none
    unset LAW_KEY
  fi
fi

# 2. Application Insights and the /api/health availability test.
if has monitor app-insights component show -g "$RG" --app "$APPI"; then echo "Application Insights $APPI: already there"; else
  step "create Application Insights $APPI on $LAW"
  run az monitor app-insights component create -g "$RG" --app "$APPI" -l "$LOC" --kind web --application-type web \
    --workspace "$(az monitor log-analytics workspace show -g "$RG" -n "$LAW" --query id -o tsv 2>/dev/null || echo "$LAW")" -o none
fi
APPI_ID=$(az monitor app-insights component show -g "$RG" --app "$APPI" --query id -o tsv 2>/dev/null || echo "<$APPI>")
if has monitor app-insights web-test show -g "$RG" -n "$WT"; then echo "Availability test $WT: already there"; else
  step "create availability test $WT: GET $HEALTH every 5 minutes from Singapore, Hong Kong and Sydney"
  run az monitor app-insights web-test create -g "$RG" -n "$WT" -l "$LOC" --web-test-kind standard --enabled true \
    --defined-web-test-name "$WT" --synthetic-monitor-id "$WT" --frequency 300 --timeout 30 --retry-enabled true \
    --locations Id=apac-sg-sin-azr --locations Id=apac-hk-hkn-azr --locations Id=emea-au-syd-edge \
    --http-verb GET --request-url "$HEALTH" --expected-status-code 200 --ssl-check true \
    --tags "hidden-link:$APPI_ID=Resource" -o none
fi

# 3. Who is told.
if has monitor action-group show -g "$RG" -n "$AG"; then echo "Action group $AG: already there"; else
  step "create action group $AG (email $EMAIL)"
  run az monitor action-group create -g "$RG" -n "$AG" --short-name primastg --action email alert "$EMAIL" -o none
fi
AG_ID=$(az monitor action-group show -g "$RG" -n "$AG" --query id -o tsv 2>/dev/null || echo "<$AG>")

# 4. Alert rules. The 5xx, restart and database ones were made by an earlier staging set-up under these names; an
#    existing rule is kept as it is, so nothing is doubled.
alert() { # name scope severity window condition description
  if has monitor metrics alert show -g "$RG" -n "$1"; then echo "Alert $1: already there"; return; fi
  step "alert $1: $6"
  run az monitor metrics alert create -g "$RG" -n "$1" --scopes "$2" --severity "$3" --window-size "$4" \
    --evaluation-frequency 5m --condition "$5" --action "$AG_ID" --description "$6" -o none
}
alert prima-api-5xx "$APP_ID" 1 5m "total Requests > 5 where statusCodeCategory includes 5xx" "Staging API: more than 5 server errors in 5 minutes"
alert prima-api-restarts "$APP_ID" 2 15m "total RestartCount > 0" "Staging API restarted"
alert prima-api-down "$APPI_ID" 1 15m "avg 'availabilityResults/availabilityPercentage' < 100" "Staging API: /api/health failed"
alert prima-api-slow "$APPI_ID" 3 15m "avg 'availabilityResults/duration' > 3000" "Staging API: /api/health slower than 3 seconds"
alert prima-db-cpu "$PG_ID" 2 15m "avg cpu_percent > 80" "Staging database CPU above 80%"
alert prima-db-storage "$PG_ID" 2 15m "avg storage_percent > 80" "Staging database storage above 80%"

echo
if $APPLY; then
  echo "Done. infra/check-golive.sh now reports Log Analytics and the alert rules. A test alert: Azure portal >"
  echo "Monitor > Alerts > $AG > Test action group."
else
  echo "Dry run finished. Run again with --apply to create the items marked Would."
fi
