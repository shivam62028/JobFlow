#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $# -ne 2 || ! -f "$1" || ! -f "$2" ]]; then
  echo "Usage: scripts/ops/restore-drill.sh /secure/age-identity.txt /backups/jobflow-....dump.age" >&2
  exit 2
fi
command -v age >/dev/null || { echo "Install age on the server" >&2; exit 2; }
identity="$1"
backup="$2"
database="jobflow_restore_$(date -u +%Y%m%d%H%M%S)_$$"
compose=(docker compose --env-file .env --env-file .release.env)
cleanup() {
  "${compose[@]}" exec -T db psql -U jobflow -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $database WITH (FORCE)" >/dev/null
}
trap cleanup EXIT
"${compose[@]}" exec -T db psql -U jobflow -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $database" >/dev/null
age -d -i "$identity" "$backup" | "${compose[@]}" exec -T db \
  pg_restore -U jobflow -d "$database" --no-owner --no-acl --exit-on-error
"${compose[@]}" exec -T db psql -U jobflow -d "$database" -At \
  -c "SELECT 'users='||(SELECT count(*) FROM users)||', applications='||(SELECT count(*) FROM applications)||', tasks='||(SELECT count(*) FROM tasks)"
echo "Restore drill passed; test database will be removed."
