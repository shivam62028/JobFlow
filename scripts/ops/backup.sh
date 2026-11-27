#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $# -ne 2 || ! "$1" =~ ^age1[a-z0-9]+$ ]]; then
  echo "Usage: scripts/ops/backup.sh AGE_PUBLIC_RECIPIENT /offsite/backup-directory" >&2
  exit 2
fi
command -v age >/dev/null || { echo "Install age on the server" >&2; exit 2; }
recipient="$1"
directory="$2"
mkdir -p "$directory"
chmod 700 "$directory"
file="$directory/jobflow-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
temporary="$file.partial"
trap 'rm -f -- "$temporary"' EXIT
docker compose --env-file .env --env-file .release.env exec -T db \
  pg_dump -U jobflow -d jobflow --format=custom --no-owner --no-acl \
  | age -r "$recipient" -o "$temporary"
test -s "$temporary"
chmod 600 "$temporary"
mv "$temporary" "$file"
echo "Encrypted backup: $file"
