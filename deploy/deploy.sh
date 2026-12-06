#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
COMPOSE=(docker compose --project-directory "$SCRIPT_DIR" --file "$SCRIPT_DIR/compose.yaml")

cd "$REPO_DIR"

if [[ ! -f backend/.env || ! -f deploy/.env ]]; then
  echo "Missing backend/.env or deploy/.env; copy the matching .env.example first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source "$SCRIPT_DIR/.env"
set +a

if [[ "${1:-}" == "--pull" ]]; then
  git pull --ff-only
fi

mkdir -p "${SA_WORKSPACES_DIR:-$SCRIPT_DIR/workspaces}"
"${COMPOSE[@]}" config --quiet
"${COMPOSE[@]}" build --pull
"${COMPOSE[@]}" up \
  --detach \
  --remove-orphans \
  --wait \
  --wait-timeout 180
"${COMPOSE[@]}" ps
