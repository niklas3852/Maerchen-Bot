#!/usr/bin/env python3
"""Conservative production watchdog for the existing Compose host.

It never removes data, volumes or images and never restarts PostgreSQL, ClamAV
or Caddy.  Only unhealthy/stopped application services can be recreated.
Alerts are persisted through the application's durable outbox before Discord
delivery, so a transient Discord outage does not lose an incident.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen
from dataclasses import dataclass
from pathlib import Path
from typing import Any

APPLICATION_SERVICES = frozenset({"bot", "worker", "portal"})
CHECKED_SERVICES = ("postgres", "clamav", "portal", "bot", "worker", "caddy")
HEALTHY = {"postgres": "healthy", "clamav": "healthy", "portal": "healthy", "bot": "healthy", "worker": "healthy", "caddy": "running"}


class WatchdogError(RuntimeError):
    pass


def dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def required(values: dict[str, str], key: str) -> str:
    value = values.get(key, "").strip()
    if not value:
        raise WatchdogError(f"Missing {key}")
    return value


@dataclass(frozen=True)
class Settings:
    release_config: Path
    state_directory: Path
    disk_warning_percent: int
    restart_warning_count: int
    backup_max_age_hours: int

    @classmethod
    def load(cls, path: Path) -> "Settings":
        values = dotenv(path)
        disk = int(values.get("WATCHDOG_DISK_WARNING_PERCENT", "80"))
        restart = int(values.get("WATCHDOG_RESTART_WARNING_COUNT", "3"))
        backup_age = int(values.get("WATCHDOG_BACKUP_MAX_AGE_HOURS", "36"))
        if not 50 <= disk <= 95 or not 1 <= restart <= 20 or not 1 <= backup_age <= 720:
            raise WatchdogError("watchdog thresholds are outside safe bounds")
        return cls(Path(required(values, "WATCHDOG_RELEASE_CONFIG")), Path(required(values, "WATCHDOG_STATE_DIRECTORY")), disk, restart, backup_age)


class Watchdog:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.release = dotenv(settings.release_config)
        self.active_path = Path(required(self.release, "RELEASE_STATE_DIRECTORY")) / "active.json"
        self.state_path = settings.state_directory / "state.json"
        self.state: dict[str, Any] = {"incidents": {}, "restarts": {}, "restartEvents": {}}

    def load_state(self) -> None:
        if self.state_path.exists():
            candidate = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(candidate, dict) and isinstance(candidate.get("incidents"), dict) and isinstance(candidate.get("restarts"), dict):
                self.state = candidate
                self.state.setdefault("restartEvents", {})

    def save_state(self) -> None:
        self.settings.state_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        temporary = self.state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, sort_keys=True) + "\n", encoding="utf-8")
        os.chmod(temporary, 0o600)
        os.replace(temporary, self.state_path)

    def images(self) -> dict[str, str]:
        active = json.loads(self.active_path.read_text(encoding="utf-8"))
        images = active.get("images") if isinstance(active, dict) else None
        if not isinstance(images, dict) or set(images) != {"migrate", "bot", "worker", "portal"} or not all(isinstance(value, str) for value in images.values()):
            raise WatchdogError("active release state is invalid")
        return images

    def environment(self) -> dict[str, str]:
        images = self.images()
        environment = dict(os.environ)
        environment.update({
            "RELEASE_MIGRATE_IMAGE": images["migrate"], "RELEASE_BOT_IMAGE": images["bot"], "RELEASE_WORKER_IMAGE": images["worker"], "RELEASE_PORTAL_IMAGE": images["portal"],
            "RELEASE_SECRETS_DIRECTORY": required(self.release, "RELEASE_SECRETS_DIRECTORY"), "RELEASE_CADDYFILE_PATH": "/usr/local/lib/maerchen-bot/Caddyfile"
        })
        return environment

    def compose(self, *arguments: str, capture: bool = True) -> str:
        command = ["docker", "compose", "--project-name", "maerchen-bot", "--env-file", required(self.release, "RELEASE_PRODUCTION_ENV_FILE"), "-f", "/usr/local/lib/maerchen-bot/compose.release.yaml", *arguments]
        result = subprocess.run(command, env=self.environment(), text=True, stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE, timeout=120, check=False)
        if result.returncode != 0:
            raise WatchdogError("compose command failed: " + result.stderr.strip()[:300])
        return result.stdout.strip() if capture else ""

    def status(self, service: str) -> tuple[str, int]:
        container = self.compose("ps", "-q", service)
        if not container or "\n" in container:
            return "missing", 0
        result = subprocess.run(["docker", "inspect", "--format", "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}} {{.RestartCount}}", container], text=True, capture_output=True, timeout=30, check=False)
        if result.returncode != 0:
            return "missing", 0
        status, _, count = result.stdout.strip().partition(" ")
        return status, int(count or "0")

    def notify(self, event: str, severity: str, message: str, key: str) -> bool:
        try:
            # The bot image entrypoint is Node; compose run receives only the
            # script path so the runtime does not look for /app/node.
            self.compose("run", "--rm", "--no-deps", "--pull", "never", "bot", "dist/ops/notify-admin.js", "--event", event, "--severity", severity, "--message", message[:1500], "--dedupe-key", key, capture=False)
            return True
        except WatchdogError as error:
            print(f"watchdog notification enqueue failed: {error}", file=sys.stderr)
            return False

    def transition(self, key: str, active: bool, event: str, severity: str, message: str) -> None:
        incidents: dict[str, bool] = self.state["incidents"]
        was_active = bool(incidents.get(key))
        if active and not was_active:
            if self.notify(event, severity, message, f"watchdog:{key}:open"):
                incidents[key] = True
        elif not active and was_active:
            if self.notify(event + "_RECOVERED", "INFO", message + " Recovery confirmed.", f"watchdog:{key}:recovered"):
                incidents[key] = False

    def run(self) -> None:
        self.load_state()
        for service in CHECKED_SERVICES:
            status, restarts = self.status(service)
            unhealthy = status != HEALTHY[service]
            self.transition(f"service:{service}", unhealthy, "SERVICE_UNHEALTHY", "CRITICAL" if service in APPLICATION_SERVICES else "WARNING", f"{service} status is {status} (expected {HEALTHY[service]}).")
            if unhealthy and service in APPLICATION_SERVICES:
                self.compose("up", "-d", "--no-build", "--no-deps", "--force-recreate", "--pull", "never", service, capture=False)
            previous = int(self.state["restarts"].get(service, restarts))
            self.state["restarts"][service] = restarts
            now = int(time.time())
            events = self.state["restartEvents"].setdefault(service, [])
            if not isinstance(events, list):
                events = []
                self.state["restartEvents"][service] = events
            events.extend([now] * max(0, restarts - previous))
            events[:] = [event for event in events if isinstance(event, int) and event >= now - 900]
            self.transition(f"restarts:{service}", len(events) >= self.settings.restart_warning_count, "RESTART_THRESHOLD", "CRITICAL", f"{service} restarted {len(events)} times in the last 15 minutes.")
        free = os.statvfs("/")
        used_percent = int(round(100 * (1 - free.f_bavail / free.f_blocks)))
        self.transition("disk:root", used_percent >= self.settings.disk_warning_percent, "DISK_PRESSURE", "WARNING", f"Root filesystem usage is {used_percent}% (warning threshold {self.settings.disk_warning_percent}%).")
        checkpoints = sorted(Path(required(self.release, "RELEASE_BACKUP_DIRECTORY")).glob("checkpoint-*.dump"), key=lambda path: path.stat().st_mtime, reverse=True)
        backup_age_hours = None if not checkpoints else int((time.time() - checkpoints[0].stat().st_mtime) // 3600)
        self.transition("backup:checkpoint", backup_age_hours is None or backup_age_hours >= self.settings.backup_max_age_hours, "BACKUP_STALE", "WARNING", "No recent local PostgreSQL checkpoint is available." if backup_age_hours is None else f"Newest PostgreSQL checkpoint is {backup_age_hours} hours old.")
        production = dotenv(Path(required(self.release, "RELEASE_PRODUCTION_ENV_FILE")))
        domain = required(production, "CADDY_DOMAIN")
        marker = required(self.release, "RELEASE_EXPECTED_PORTAL_MARKER")
        try:
            with urlopen(f"https://{domain}/", timeout=20) as response:  # nosec B310: domain is locally controlled production configuration.
                public_ok = response.status == 200 and marker in response.read(65_536).decode("utf-8", "replace")
        except (URLError, TimeoutError, ValueError):
            public_ok = False
        self.transition("portal:https", not public_ok, "PORTAL_UNAVAILABLE", "CRITICAL", "The public HTTPS portal check failed from the production server.")
        self.save_state()


def main() -> None:
    config = Path(sys.argv[2]) if len(sys.argv) == 3 and sys.argv[1] == "--config" else Path("/etc/maerchen-bot/runtime-watchdog.env")
    Watchdog(Settings.load(config)).run()


if __name__ == "__main__":
    main()
