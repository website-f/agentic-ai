# shellcheck shell=bash
# Shared by infra/guard-phone-staging-on.sh (trial on and switch off) and infra/check-staging.sh (review, 30 Nov 2026:
# the guard phone trial adds the test app's origins to WEB_ORIGIN, which the old staging check refused, and switching
# guard phones off left those origins behind instead of the website-only setting). Source it; it changes nothing.
#
# The Prima Guard test app's origins: Android (Capacitor) and iPhone.
GUARD_APP_ORIGINS=(https://localhost capacitor://localhost)

# guard_origins_add <WEB_ORIGIN value>: the value with the app origins added at the end (each once), website first.
guard_origins_add() {
  local out="$1" o
  for o in "${GUARD_APP_ORIGINS[@]}"; do
    case ",$out," in *",$o,"*) ;; *) out="${out:+$out,}$o" ;; esac
  done
  printf '%s\n' "$out"
}

# guard_origins_remove <WEB_ORIGIN value>: the value with only the app origins taken out, everything else kept in order.
guard_origins_remove() {
  local IFS=, part out="" o keep
  for part in $1; do
    keep=true
    for o in "${GUARD_APP_ORIGINS[@]}"; do [ "$part" = "$o" ] && keep=false; done
    $keep && [ -n "$part" ] && out="${out:+$out,}$part"
  done
  printf '%s\n' "$out"
}

# guard_origin_state <expected website origin> <WEB_ORIGIN on the API> <GUARD_PHONE on the API>
# Prints one word:
#   web-only  WEB_ORIGIN is exactly the website (the normal staging setting).
#   trial     the website first, then only the app origins, and GUARD_PHONE=on (the guard phone trial).
#   leftover  the website plus only app origins, but guard phones are not on (switched off without restoring).
#   wrong     anything else.
guard_origin_state() {
  local web="$1" actual="$2" phone="$3"
  if [ "$actual" = "$web" ]; then echo web-only; return; fi
  case "$actual" in "$web",*) ;; *) echo wrong; return ;; esac
  if [ "$(guard_origins_remove "$actual")" != "$web" ]; then echo wrong; return; fi
  if [ "$phone" = on ]; then echo trial; else echo leftover; fi
}
