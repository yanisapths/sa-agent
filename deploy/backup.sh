#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/sa-agent-backups}"

if [[ -f "$SCRIPT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/.env"
  set +a
fi

WORKSPACES_DIR="${SA_WORKSPACES_DIR:-$SCRIPT_DIR/workspaces}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
COMPOSE=(docker compose --project-directory "$SCRIPT_DIR" --file "$SCRIPT_DIR/compose.yaml")

mkdir -p "$BACKUP_DIR"

restart_backend() {
  "${COMPOSE[@]}" start backend >/dev/null
}
trap restart_backend EXIT

# Stop writes so the SQLite/WAL files form a consistent archive.
"${COMPOSE[@]}" stop backend
"${COMPOSE[@]}" run --rm --no-deps --entrypoint tar backend \
  -C /app -czf - .sa >"$BACKUP_DIR/sa-state-$STAMP.tar.gz"

if [[ -d "$WORKSPACES_DIR" ]]; then
  tar -C "$WORKSPACES_DIR" -czf "$BACKUP_DIR/workspaces-$STAMP.tar.gz" .
fi

restart_backend
trap - EXIT

echo "Backup written to $BACKUP_DIR"
echo "Copy it off the VM; a backup on a reclaimed VM is not recoverable."
