#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repository_root"

env_file="${PORTAL_ENV_FILE:-config/.env}"
since="${1:-30m}"

if [[ ! -f "$env_file" ]]; then
  echo "Missing environment file: $env_file" >&2
  exit 1
fi

compose=(docker compose --env-file "$env_file")
"${compose[@]}" config --quiet

query() {
  "${compose[@]}" exec -T postgres psql -U maerchen -d maerchen -v ON_ERROR_STOP=1 -P pager=off -c "$1"
}

echo "== Service health =="
"${compose[@]}" ps bot worker portal postgres clamav

echo
echo "== Portal request summary since ${since} =="
portal_logs="$("${compose[@]}" logs --since "$since" --no-log-prefix portal 2>/dev/null || true)"
printf '%s\n' "$portal_logs" | awk '
  /portal request completed/ {
    if ($0 ~ /route=oauth_start/) login_starts++
    if ($0 ~ /route=oauth_callback/ && $0 ~ /status=302/) login_successes++
    if ($0 ~ /route=submission_upload/ && $0 ~ /status=4[0-9][0-9]/) upload_failures++
    if ($0 ~ /status=5[0-9][0-9]/) server_failures++
  }
  END {
    printf "login starts: %d\nlogin successes: %d\nupload failures: %d\nportal 5xx: %d\n", login_starts, login_successes, upload_failures, server_failures
  }
'

echo
echo "== Outstanding worker jobs =="
query "SELECT type, status, COUNT(*) AS jobs FROM outbox_jobs WHERE status <> 'COMPLETED' GROUP BY type, status ORDER BY type, status;"

echo
echo "== Portal submission states =="
query "SELECT status, COUNT(*) AS submissions FROM submissions WHERE origin = 'WEB_PORTAL' GROUP BY status ORDER BY status;"

echo
echo "== Duplicate-safety checks =="
query "SELECT COUNT(*) AS duplicate_moderation_job_groups FROM (SELECT submission_id FROM outbox_jobs WHERE type = 'SEND_MODERATION_CARD' GROUP BY submission_id HAVING COUNT(*) > 1) duplicates;"
query "SELECT COUNT(*) AS reused_public_message_ids FROM (SELECT public_message_id FROM submissions WHERE public_message_id IS NOT NULL GROUP BY public_message_id HAVING COUNT(*) > 1) duplicates;"

echo
echo "Interpret RETRY, DEAD, PUBLISH_FAILED or any duplicate count above zero as a promotion blocker until investigated."
