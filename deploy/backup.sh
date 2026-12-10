#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
: "${BUDGET_RELEASE:?Укажите SHA запущенного коммита}"
: "${RESTIC_REPOSITORY:?Укажите отдельный репозиторий резервных копий}"
: "${RESTIC_PASSWORD_FILE:?Укажите файл ключа резервных копий}"

copy=$(mktemp -d)
container_copy="/tmp/$(basename "$copy").sqlite"
cleanup() {
  docker compose exec -T app rm -f "$container_copy" || true
  rm -f "$copy/budget.sqlite"
  rmdir "$copy"
}
trap cleanup EXIT
docker compose exec -T app node scripts/database.ts backup /data/budget.sqlite "$container_copy"
docker compose exec -T app cat "$container_copy" > "$copy/budget.sqlite"
restic backup --stdin --stdin-filename budget.sqlite < "$copy/budget.sqlite"
