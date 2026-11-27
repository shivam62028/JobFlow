#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

if [[ $# -ne 2 || ! "$1" =~ ^ghcr\.io/[a-z0-9._/-]+:(v[0-9][a-zA-Z0-9._-]*)$ || ! "$2" =~ ^https://[a-zA-Z0-9.-]+$ ]]; then
  echo "Usage: scripts/ops/deploy.sh ghcr.io/owner/jobflow:v1.0.0 https://jobs.example.com" >&2
  exit 2
fi
[[ -f .env ]] || { echo "Create .env from .env.production.example first" >&2; exit 2; }
image="$1"
public_url="$2"
previous=""
if [[ -f .release.env ]]; then
  previous="$(sed -n 's/^JOBFLOW_IMAGE=//p' .release.env | head -n 1)"
fi
printf 'JOBFLOW_IMAGE=%s\n' "$image" > .release.env.next
mv .release.env.next .release.env
compose=(docker compose --env-file .env --env-file .release.env)

if ! ("${compose[@]}" pull && "${compose[@]}" up -d --no-build && curl --fail --silent --show-error --retry 12 --retry-delay 5 --retry-all-errors "$public_url/api/health" | grep -q '"ok":true'); then
  echo "Deployment failed health verification" >&2
  if [[ -n "$previous" ]]; then
    printf 'JOBFLOW_IMAGE=%s\n' "$previous" > .release.env.next
    mv .release.env.next .release.env
    "${compose[@]}" up -d --no-build || true
    echo "Restored previous image: $previous" >&2
  fi
  exit 1
fi
echo "Deployed $image to $public_url"
