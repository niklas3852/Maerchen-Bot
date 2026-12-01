#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "Run this installer with sudo as root." >&2
  exit 1
fi

source_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
watchdog_source_directory="$(cd "${source_directory}/../runtime-watchdog" && pwd)"
drill_source_directory="$(cd "${source_directory}/../drills" && pwd)"
install_root="/usr/local/lib/maerchen-bot"
config_path="/etc/maerchen-bot/release-agent.env"
watchdog_config_path="/etc/maerchen-bot/runtime-watchdog.env"
state_directory="/var/lib/maerchen-bot/release-agent"
agent_path="${install_root}/release_agent.py"
source_environment_path="/etc/maerchen-bot/production.env"
source_secrets_directory="/srv/maerchen-bot/secrets"
sealed_input_directory="/etc/maerchen-bot/release-agent"
sealed_environment_path="${sealed_input_directory}/production.env"
sealed_secrets_directory="${sealed_input_directory}/secrets"
runtime_directory="/run/maerchen-bot-release-agent"
release_lock_path="${runtime_directory}/release-agent.lock"
# These UIDs are pinned by the production Dockerfiles and PostgreSQL image.
# File-backed Compose secrets preserve host permissions, so named POSIX ACLs
# grant only the respective non-root container process read access.
bot_runtime_uid=10001
portal_runtime_uid=65532
postgres_runtime_uid=999
required_secret_names=(
  database_url
  discord_token
  interaction_signing_secret
  discord_oauth_client_secret
  portal_session_signing_secret
  s3_access_key_id
  s3_secret_access_key
  postgres_password
)

require_regular_source_file() {
  local source_path="$1"
  if [[ ! -f "${source_path}" || -L "${source_path}" ]]; then
    echo "Expected a regular, non-symlink source file: ${source_path}" >&2
    exit 1
  fi
}

seal_file() {
  local source_path="$1"
  local destination_path="$2"
  local destination_directory temporary_path

  require_regular_source_file "${source_path}"
  destination_directory="$(dirname "${destination_path}")"
  install -d -o root -g root -m 0700 "${destination_directory}"
  temporary_path="$(mktemp "${destination_directory}/.$(basename "${destination_path}").XXXXXX")"
  if ! install -m 0600 -o root -g root "${source_path}" "${temporary_path}"; then
    rm -f -- "${temporary_path}"
    exit 1
  fi
  mv -f -- "${temporary_path}" "${destination_path}"
  chmod 0600 "${destination_path}"
}

grant_container_secret_read_access() {
  local secret_name="$1"
  local secret_path="$2"

  # Reset any previous extended ACL before applying the exact allowlist.
  setfacl -b "${secret_path}"
  case "${secret_name}" in
    database_url|s3_access_key_id|s3_secret_access_key)
      setfacl -m "u:${bot_runtime_uid}:r--,u:${portal_runtime_uid}:r--" "${secret_path}"
      ;;
    discord_token|interaction_signing_secret)
      setfacl -m "u:${bot_runtime_uid}:r--" "${secret_path}"
      ;;
    discord_oauth_client_secret|portal_session_signing_secret)
      setfacl -m "u:${portal_runtime_uid}:r--" "${secret_path}"
      ;;
    postgres_password)
      setfacl -m "u:${postgres_runtime_uid}:r--" "${secret_path}"
      ;;
    *)
      echo "No container ACL allowlist exists for secret: ${secret_name}" >&2
      exit 1
      ;;
  esac
}

seal_runtime_inputs() {
  local secret_name secret_path

  if [[ ! -d "${source_secrets_directory}" || -L "${source_secrets_directory}" ]]; then
    echo "Expected a real production secrets directory: ${source_secrets_directory}" >&2
    exit 1
  fi
  if ! command -v setfacl >/dev/null 2>&1; then
    echo "setfacl is required to grant the non-root containers access to sealed secrets." >&2
    exit 1
  fi

  install -d -o root -g root -m 0700 "${sealed_input_directory}" "${sealed_secrets_directory}"
  seal_file "${source_environment_path}" "${sealed_environment_path}"
  for secret_name in "${required_secret_names[@]}"; do
    secret_path="${sealed_secrets_directory}/${secret_name}"
    seal_file "${source_secrets_directory}/${secret_name}" "${secret_path}"
    grant_container_secret_read_access "${secret_name}" "${secret_path}"
  done
  echo "Sealed root-only production environment and ACL-restricted secrets for the release agent."
}

# A host-file update must never overwrite the running coordinator. The agent
# holds this exact lock for every bootstrap, poll and rollback operation; fail
# closed instead of stopping it halfway through a live rollout.
if [[ "${1:-install}" == "install" || "${1:-install}" == "seal" ]]; then
  install -d -o root -g root -m 0700 "${runtime_directory}"
  exec 9>"${release_lock_path}"
  if ! flock -n 9; then
    echo "The release agent is active. Wait for it to finish before updating host files." >&2
    exit 1
  fi
fi

install -d -o root -g root -m 0755 "${install_root}"
install -d -o root -g root -m 0700 "${state_directory}" "${state_directory}/checkpoints" "${state_directory}/history"
install -m 0755 -o root -g root "${source_directory}/release_agent.py" "${agent_path}"
install -m 0644 -o root -g root "${source_directory}/compose.release.yaml" "${install_root}/compose.release.yaml"
install -m 0644 -o root -g root "${source_directory}/Caddyfile" "${install_root}/Caddyfile"
install -m 0644 -o root -g root "${source_directory}/maerchen-release-agent.service" /etc/systemd/system/maerchen-release-agent.service
install -m 0644 -o root -g root "${source_directory}/maerchen-release-agent.timer" /etc/systemd/system/maerchen-release-agent.timer
install -m 0755 -o root -g root "${watchdog_source_directory}/runtime_watchdog.py" "${install_root}/runtime_watchdog.py"
install -m 0755 -o root -g root "${drill_source_directory}/verify_restore.py" "${install_root}/verify_restore.py"
install -m 0644 -o root -g root "${watchdog_source_directory}/maerchen-runtime-watchdog.service" /etc/systemd/system/maerchen-runtime-watchdog.service
install -m 0644 -o root -g root "${watchdog_source_directory}/maerchen-runtime-watchdog.timer" /etc/systemd/system/maerchen-runtime-watchdog.timer
ln -sfn "${agent_path}" /usr/local/sbin/maerchen-release-agent

if [[ ! -e "${config_path}" ]]; then
  install -m 0600 -o root -g root "${source_directory}/release-agent.env.example" "${config_path}"
  echo "Created ${config_path}. Create the separate root-only GHCR read token file before enabling the timer." >&2
fi
if [[ ! -e "${watchdog_config_path}" ]]; then
  install -m 0600 -o root -g root "${watchdog_source_directory}/runtime-watchdog.env.example" "${watchdog_config_path}"
  echo "Created ${watchdog_config_path}. The watchdog remains disabled until its explicit enable command." >&2
fi

systemctl daemon-reload

case "${1:-install}" in
  install)
    seal_runtime_inputs
    echo "Release-agent files installed. The timer was not enabled automatically."
    ;;
  seal)
    seal_runtime_inputs
    ;;
  bootstrap)
    "${agent_path}" --config "${config_path}" --bootstrap
    ;;
  enable)
    if [[ ! -f "${state_directory}/active.json" ]]; then
      echo "Refusing to enable the timer before a verified bootstrap state exists. Run: $0 bootstrap" >&2
      exit 1
    fi
    "${agent_path}" --config "${config_path}" --status >/dev/null
    systemctl enable --now maerchen-release-agent.timer
    systemctl start maerchen-release-agent.service
    ;;
  watchdog-once)
    "${install_root}/runtime_watchdog.py" --config "${watchdog_config_path}"
    ;;
  enable-watchdog)
    if [[ ! -f "${state_directory}/active.json" ]]; then
      echo "Refusing to enable the watchdog before a verified active release exists." >&2
      exit 1
    fi
    systemctl enable --now maerchen-runtime-watchdog.timer
    systemctl start maerchen-runtime-watchdog.service
    ;;
  once)
    "${agent_path}" --config "${config_path}" --once
    ;;
  *)
    echo "Usage: $0 [install|seal|bootstrap|enable|once|watchdog-once|enable-watchdog]" >&2
    exit 1
    ;;
esac
