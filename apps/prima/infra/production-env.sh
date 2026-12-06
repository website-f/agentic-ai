#!/usr/bin/env bash
# Reads infra/production.env (IDs and names only, never secrets), checks every value and prints them as KEY=value
# lines (docs/prima-home/08). Production only: it refuses unless PRIMA_STAGE=production and refuses any name that is a
# staging name, so nothing read here can point at staging. It creates and changes nothing.
#
#   PRIMA_STAGE=production bash -c 'set -a; eval "$(infra/production-env.sh)"; set +a; infra/check-golive.sh --site <approved-site-id>'
set -euo pipefail
[ "${PRIMA_STAGE:-}" = production ] || { echo "Refused: set PRIMA_STAGE=production. This reads production settings." >&2; exit 2; }
file=${PRODUCTION_ENV_FILE:-infra/production.env}
[ -f "$file" ] || { echo "$file is missing. Copy infra/production.env.example once production is approved." >&2; exit 1; }
declare -A v
while IFS='=' read -r key value || [ -n "$key" ]; do
  [[ -z "$key" || "$key" == \#* ]] && continue
  [[ "$key" =~ ^[A-Z_]+$ && "$value" =~ ^[A-Za-z0-9:/._-]+$ ]] || { echo "Bad line in $file: $key" >&2; exit 1; }
  v[$key]=$value
done <"$file"
[ "${v[PRIMA_STAGE]:-}" = production ] || { echo "$file must say PRIMA_STAGE=production." >&2; exit 1; }
for k in RG PG ACR CAE API_APP KV SETUP_JOB API_URL; do
  val=${v[$k]:-}
  [ -n "$val" ] || { echo "$k is missing in $file." >&2; exit 1; }
  [[ "$val" == *staging* ]] && { echo "$k in $file is a staging name ($val). Refusing." >&2; exit 1; }
  [[ "$val" == *prod* ]] || { echo "$k in $file must be a production name (with prod in it)." >&2; exit 1; }
done
[[ "${v[API_URL]}" =~ ^https://[a-z0-9.-]+$ ]] || { echo "API_URL must be https://<host> with no trailing slash." >&2; exit 1; }
for k in "${!v[@]}"; do echo "$k=${v[$k]}"; done
