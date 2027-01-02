#!/usr/bin/env bash
#
# Loads MaxMind GeoLite2 (City + ASN) into the crawler's range tables, so IP enrichment is a
# local SQL join — no .mmdb reader, no per-lookup third-party call, and no node IP ever
# leaves the box. Run monthly by cron (GeoLite2 refreshes weekly; monthly is plenty for a
# node map).
#
# Requires:
#   MAXMIND_LICENSE_KEY   the only external credential the crawler needs — a free key from
#                         maxmind.com -> Manage License Keys. Kept in an env file on the host,
#                         never in the repo.
#   DATABASE_URL, or the PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE set the containers use,
#                         given to psql in its environment.
#
# Needs only curl, python3, flock and Docker: psql runs from the postgres:17 image, or a host psql is used
# when present. `geoip-load.py`, beside this file, does the loading and says how.
#
# The previous ranges stay in use until the new ones are complete, so a failed download or load
# leaves them untouched. To end a run early, stop `geoip-load.py`: stopping this script alone does not.

set -euo pipefail

: "${MAXMIND_LICENSE_KEY:?set MAXMIND_LICENSE_KEY}"
# psql reads PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE/PGSSLMODE itself. It takes a URL only as an
# argument, which every process on the machine can read, so DATABASE_URL is split into them.
if [[ -n "${DATABASE_URL:-}" ]]; then
  while IFS= read -r -d '' pair; do export "${pair?}"; done < <(python3 - <<'PY'
import os, sys
from urllib.parse import parse_qsl, unquote, urlsplit
url = urlsplit(os.environ["DATABASE_URL"])
options = dict(parse_qsl(url.query))
values = {
    "PGHOST": url.hostname, "PGPORT": url.port, "PGDATABASE": unquote(url.path.lstrip("/")),
    "PGUSER": unquote(url.username or ""), "PGPASSWORD": unquote(url.password or ""),
    "PGSSLMODE": options.pop("sslmode", None),
}
if options:
    sys.exit("DATABASE_URL: only sslmode is supported as an option; use the PG* variables")
for name, value in values.items():
    if value:
        sys.stdout.write(f"{name}={value}\0")
PY
  )
  wait $!
  unset DATABASE_URL
fi
if [[ -z "${PGHOST:-}" ]]; then
  echo "set DATABASE_URL or the PG* variables" >&2
  exit 1
fi

# Two runs would fill the same new tables. The lock is on this file, and lasts as long as the loader.
command -v flock >/dev/null || { echo "flock is missing" >&2; exit 1; }
exec 9<"${BASH_SOURCE[0]}"
flock -n 9 || { echo "another refresh is running" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

base="https://download.maxmind.com/app/geoip_download"
fetch() {
  local edition="$1"
  # The URL carries the key, so curl reads it from stdin: arguments are visible to every process.
  printf 'url = "%s?edition_id=%s&license_key=%s&suffix=zip"\n' \
    "$base" "$edition" "$MAXMIND_LICENSE_KEY" |
    curl -fsSL --config - -o "${WORK}/${edition}.zip"
}

fetch "GeoLite2-City-CSV"
fetch "GeoLite2-ASN-CSV"

if command -v psql >/dev/null 2>&1; then
  psql=(psql)
else
  # On the containers' network so the `pg` hostname resolves. `-e NAME` (no value) forwards each
  # variable from THIS environment without putting it on the command line.
  psql=(docker run --rm -i --network "${GEOIP_DOCKER_NETWORK:-zcash}"
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE
    "${GEOIP_PSQL_IMAGE:-postgres:17}" psql)
fi
python3 "$(dirname "${BASH_SOURCE[0]}")/geoip-load.py" \
  "${WORK}/GeoLite2-City-CSV.zip" "${WORK}/GeoLite2-ASN-CSV.zip" "${psql[@]}"

echo "GeoIP range tables refreshed"
