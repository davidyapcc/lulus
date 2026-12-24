#!/usr/bin/env bash
# Checks a deployed Lulus from the outside: scripts/smoke.sh <URL>
# It starts one demo, which is deleted after a day like any other.
set -euo pipefail

url="${1:?Usage: scripts/smoke.sh <URL>}"
cookies="$(mktemp)"
trap 'rm -f "$cookies"' EXIT

expect() {
  local what="$1" wanted="$2" got="$3"
  if [[ "$got" != *"$wanted"* ]]; then
    echo "FAILED: $what. Wanted '$wanted', got: ${got:0:300}" >&2
    exit 1
  fi
  echo "ok: $what"
}

# A new address answers with an error page for a while. Without -f curl doesn't retry on one.
expect "the web app loads" "<title>Lulus</title>" "$(curl -sSf --retry 5 --retry-all-errors "$url/")"
expect "an agent without a token is refused" 401 \
  "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$url/mcp")"
expect "the web API needs a session" 401 \
  "$(curl -sS -o /dev/null -w '%{http_code}' "$url/api/me")"
expect "a demo starts" 204 \
  "$(curl -sS -o /dev/null -w '%{http_code}' -c "$cookies" -X POST -H "origin: $url" "$url/api/demo")"
expect "the demo has a draft waiting" '"status":"draft"' \
  "$(curl -sS -b "$cookies" "$url/api/requests")"
