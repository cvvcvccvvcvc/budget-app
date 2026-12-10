#!/usr/bin/env bash
set -euo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

if [[ -n ${SSH_ORIGINAL_COMMAND:-} ]]; then
  request='^deploy ([a-f0-9]{40})$'
  [[ $SSH_ORIGINAL_COMMAND =~ $request ]] || { echo 'Expected deploy <commit SHA>' >&2; exit 2; }
  target=${BASH_REMATCH[1]}
else
  [[ $# -eq 1 && $1 =~ ^[a-f0-9]{40}$ ]] || { echo 'Expected commit SHA' >&2; exit 2; }
  target=$1
fi

cd /root/life-budget
exec 9>/run/lock/life-budget-release.lock
flock -w 120 9
[[ $(git branch --show-current) == main ]]
git diff --quiet
git diff --cached --quiet
git fetch --quiet --no-tags origin refs/heads/main
[[ $(git rev-parse FETCH_HEAD) == "$target" ]] || { echo 'Commit is no longer GitHub main' >&2; exit 1; }

check_health() {
  curl -fsS --retry 4 --retry-delay 2 --max-time 10 https://budget.135-106-167-202.sslip.io/healthz |
    python3 -c 'import json,sys; data=json.load(sys.stdin); sys.exit(0 if data.get("status") == "ok" and data.get("release") == sys.argv[1] else 1)' "$1"
}

previous_image=$(docker inspect --format '{{.Config.Image}}' life-budget-app-1)
previous=${previous_image#life-budget:}
[[ $previous_image == life-budget:* && $previous =~ ^[a-f0-9]{40}$ ]]
if [[ $previous == "$target" ]]; then
  check_health "$target"
  printf 'Already deployed %s\n' "$target"
  exit 0
fi

export BUDGET_RELEASE="$previous"
export RESTIC_REPOSITORY=/root/life-budget-backups RESTIC_PASSWORD_FILE=/etc/life-budget-backup.key
deploy/backup.sh
restored=$(mktemp /root/.life-budget-restored.XXXXXX)
trap 'unlink "$restored"' EXIT
restic dump latest /budget.sqlite > "$restored"
[[ $(sqlite3 -readonly "$restored" 'PRAGMA integrity_check') == ok ]]
volume=$(docker volume inspect life-budget_budget_data --format '{{.Mountpoint}}')
old_schema=$(sqlite3 -readonly "$volume/budget.sqlite" 'PRAGMA user_version')

git merge --ff-only --quiet "$target"
export BUDGET_RELEASE="$target"
docker compose -f deploy/compose.yaml config --quiet
if docker compose -f deploy/compose.yaml up -d --build --wait --wait-timeout 90 && check_health "$target"; then
  printf 'Deployed %s\n' "$target"
  exit 0
fi

if [[ $(sqlite3 -readonly "$volume/budget.sqlite" 'PRAGMA user_version') == "$old_schema" ]]; then
  export BUDGET_RELEASE="$previous"
  docker compose -f deploy/compose.yaml up -d --no-build --wait --wait-timeout 90
  check_health "$previous"
  printf 'Reverted to %s\n' "$previous" >&2
else
  echo 'SQLite schema changed. Restore requires operator review.' >&2
fi
exit 1
