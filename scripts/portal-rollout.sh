#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repository_root"

usage() {
  cat <<'EOF'
Usage: scripts/portal-rollout.sh <preflight|pilot|global|rollback>

The script never edits configuration. Change config/.env deliberately, review it,
then invoke exactly one stage. It refuses unsafe portal-link states and keeps the
existing Discord-DM flow as the rollback path.
EOF
}

stage="${1:-}"
env_file="${PORTAL_ENV_FILE:-config/.env}"

if [[ ! -f "$env_file" ]]; then
  echo "Missing environment file: $env_file" >&2
  exit 1
fi

case "$stage" in
  preflight|pilot|global|rollback) ;;
  *) usage >&2; exit 64 ;;
esac

read_env() {
  local key="$1"
  local value
  value="$(sed -n "s/^${key}=//p" "$env_file" | tail -n 1)"
  value="${value%$'\r'}"
  value="${value#\"}"
  value="${value%\"}"
  printf '%s' "$value"
}

require_value() {
  local key="$1"
  local value
  value="$(read_env "$key")"
  if [[ -z "$value" || "$value" == replace-with-* ]]; then
    echo "Missing required $key in $env_file" >&2
    exit 1
  fi
  printf '%s' "$value"
}

require_true() {
  local key="$1"
  if [[ "$(read_env "$key")" != "true" ]]; then
    echo "$key=true is required for the $stage stage." >&2
    exit 1
  fi
}

compose=(docker compose --env-file "$env_file")

validate_common() {
  local public_url redirect_url
  public_url="$(require_value PORTAL_PUBLIC_URL)"
  redirect_url="$(require_value PORTAL_DISCORD_REDIRECT_URI)"
  if [[ "$public_url" != https://* ]]; then
    echo "PORTAL_PUBLIC_URL must use HTTPS." >&2
    exit 1
  fi
  if [[ "$redirect_url" != "${public_url%/}/auth/discord/callback" ]]; then
    echo "PORTAL_DISCORD_REDIRECT_URI must equal PORTAL_PUBLIC_URL plus /auth/discord/callback." >&2
    exit 1
  fi
  for secret in database_url discord_oauth_client_secret portal_session_signing_secret s3_access_key_id s3_secret_access_key; do
    if [[ ! -s "secrets/$secret" ]]; then
      echo "Missing non-empty secrets/$secret" >&2
      exit 1
    fi
  done
  "${compose[@]}" config --quiet
}

wait_for_portal() {
  local port
  port="$(read_env PORTAL_HOST_PORT)"
  port="${port:-8080}"
  for _ in {1..20}; do
    if curl --fail --silent --show-error "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1; then
      return
    fi
    sleep 2
  done
  echo "Portal healthcheck did not become ready. Inspect: docker compose --env-file $env_file logs portal" >&2
  exit 1
}

start_portal() {
  "${compose[@]}" build portal
  "${compose[@]}" up -d migrate clamav portal
  wait_for_portal
}

restart_discord_services() {
  "${compose[@]}" up -d --no-deps bot worker
}

case "$stage" in
  preflight)
    if [[ "$(read_env PORTAL_INTAKE_ENABLED)" == "true" || -n "$(read_env PORTAL_INTAKE_PILOT_USER_IDS)" ]]; then
      echo "Preflight requires both portal intake switches to stay disabled." >&2
      exit 1
    fi
    validate_common
    start_portal
    ;;
  pilot)
    require_true PORTAL_STAGING_APPROVED
    if [[ "$(read_env PORTAL_INTAKE_ENABLED)" == "true" ]]; then
      echo "Pilot rollout requires PORTAL_INTAKE_ENABLED=false." >&2
      exit 1
    fi
    if [[ -z "$(read_env PORTAL_INTAKE_PILOT_USER_IDS)" ]]; then
      echo "Pilot rollout requires at least one PORTAL_INTAKE_PILOT_USER_IDS entry." >&2
      exit 1
    fi
    validate_common
    start_portal
    restart_discord_services
    ;;
  global)
    require_true PORTAL_STAGING_APPROVED
    require_true PORTAL_PILOT_APPROVED
    if [[ "$(read_env PORTAL_INTAKE_ENABLED)" != "true" ]]; then
      echo "Global rollout requires PORTAL_INTAKE_ENABLED=true." >&2
      exit 1
    fi
    if [[ -n "$(read_env PORTAL_INTAKE_PILOT_USER_IDS)" ]]; then
      echo "Clear PORTAL_INTAKE_PILOT_USER_IDS before the global rollout." >&2
      exit 1
    fi
    validate_common
    start_portal
    restart_discord_services
    ;;
  rollback)
    if [[ "$(read_env PORTAL_INTAKE_ENABLED)" == "true" || -n "$(read_env PORTAL_INTAKE_PILOT_USER_IDS)" ]]; then
      echo "Rollback requires PORTAL_INTAKE_ENABLED=false and an empty PORTAL_INTAKE_PILOT_USER_IDS." >&2
      exit 1
    fi
    restart_discord_services
    ;;
esac

if ! "$repository_root/scripts/portal-rollout-status.sh"; then
  if [[ "$stage" != "rollback" ]]; then
    exit 1
  fi
  echo "Rollback completed, but the optional status report is unavailable. Inspect bot and worker logs directly." >&2
fi
echo "Completed $stage. Review the status report and the non-versioned live-rollout record before advancing stages."
