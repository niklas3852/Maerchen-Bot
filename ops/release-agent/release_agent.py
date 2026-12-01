#!/usr/bin/env python3
"""Pull and activate immutable AdventsMärchenland releases safely.

The agent deliberately contains no GitHub write credential and opens no inbound
listener. It fetches the public release metadata over HTTPS, authenticates to
GHCR only with a root-owned read-only token, and lets Docker pull exact digest
references before any application service is recreated.
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime as datetime_module
import fcntl
import hashlib
import json
import logging
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen


STATE_SCHEMA_VERSION = 1
MANIFEST_SCHEMA_VERSION = 1
COMMIT_PATTERN = re.compile(r"^[a-f0-9]{40}$")
DIGEST_PATTERN = re.compile(r"^sha256:[a-f0-9]{64}$")
OWNER_PATTERN = re.compile(r"^[a-z0-9]+(?:[._-][a-z0-9]+)*$")
HOST_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")
BOOTSTRAP_RELEASE_PATTERN = re.compile(r"^bootstrap-[0-9]{8}T[0-9]{6}Z$")
ROOT_ENV_DEFAULT = Path("/etc/maerchen-bot/release-agent.env")
INSTALL_ROOT = Path("/usr/local/lib/maerchen-bot")
LOGGER = logging.getLogger("maerchen-release-agent")
REQUIRED_SECRET_FILENAMES = (
    "database_url",
    "discord_token",
    "interaction_signing_secret",
    "discord_oauth_client_secret",
    "portal_session_signing_secret",
    "s3_access_key_id",
    "s3_secret_access_key",
    "postgres_password",
)


class AgentError(RuntimeError):
    """A safe, expected release-agent failure without command output."""


class CommandError(AgentError):
    """A subprocess failed; its potentially sensitive output is never retained."""


class RolloutError(AgentError):
    """An application rollout changed one or more services before failing."""

    def __init__(self, message: str, changed_services: Sequence[str]):
        super().__init__(message)
        self.changed_services = tuple(changed_services)


@dataclasses.dataclass(frozen=True)
class Settings:
    repository: str
    ghcr_owner: str
    ghcr_username: str
    ghcr_token_file: Path
    production_env_file: Path
    secrets_directory: Path
    state_directory: Path
    backup_directory: Path
    runtime_directory: Path
    compose_file: Path
    caddyfile: Path
    expected_portal_marker: str
    health_timeout_seconds: int
    health_interval_seconds: int
    backup_retain: int
    failed_release_retry_seconds: int


@dataclasses.dataclass(frozen=True)
class ReleaseManifest:
    commit: str
    created_at: str
    bot_image: str
    portal_image: str

    @property
    def release_id(self) -> str:
        return f"release-{self.commit}"

    def images(self) -> dict[str, str]:
        return {
            "migrate": self.bot_image,
            "bot": self.bot_image,
            "worker": self.bot_image,
            "portal": self.portal_image,
        }


@dataclasses.dataclass(frozen=True)
class ReleaseEnvelope:
    manifest: ReleaseManifest
    manifest_sha256: str
    etag: str | None


@dataclasses.dataclass(frozen=True)
class ReleaseState:
    release_id: str
    source: str
    commit: str | None
    images: Mapping[str, str]
    manifest_sha256: str | None
    activated_at: str
    release_etag: str | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaVersion": STATE_SCHEMA_VERSION,
            "releaseId": self.release_id,
            "source": self.source,
            "commit": self.commit,
            "images": dict(self.images),
            "manifestSha256": self.manifest_sha256,
            "activatedAt": self.activated_at,
            "releaseEtag": self.release_etag,
        }


def utc_now() -> str:
    return datetime_module.datetime.now(datetime_module.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_integer(value: str | None, name: str, minimum: int, maximum: int) -> int:
    if value is None:
        raise AgentError(f"Missing required configuration: {name}")
    try:
        result = int(value)
    except ValueError as error:
        raise AgentError(f"Invalid integer configuration: {name}") from error
    if result < minimum or result > maximum:
        raise AgentError(f"Out-of-range configuration: {name}")
    return result


def parse_dotenv(path: Path) -> dict[str, str]:
    """Read only simple KEY=value settings; never source a shell configuration."""

    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as error:
        raise AgentError(f"Could not read configuration file: {path}") from error

    result: dict[str, str] = {}
    for line_number, raw_line in enumerate(lines, start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        if "=" not in line:
            raise AgentError(f"Invalid configuration line {line_number} in {path}")
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise AgentError(f"Invalid configuration key on line {line_number} in {path}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        result[key] = value
    return result


def require_secure_regular_file(path: Path, description: str) -> None:
    try:
        file_status = path.lstat()
    except OSError as error:
        raise AgentError(f"Missing {description}: {path}") from error
    if not stat.S_ISREG(file_status.st_mode) or stat.S_ISLNK(file_status.st_mode):
        raise AgentError(f"{description} must be a regular file: {path}")
    if file_status.st_uid != 0 or file_status.st_gid != 0:
        raise AgentError(f"{description} must be owned by root:root: {path}")
    if file_status.st_mode & 0o077:
        raise AgentError(f"{description} must not be group- or world-readable: {path}")


def require_container_secret_file(path: Path, description: str) -> None:
    """Accept only root-owned secret files with the narrow ACL read mask.

    Docker Compose bind-mounts file-backed secrets and preserves host file
    permissions. The bot, portal and PostgreSQL intentionally run as different
    non-root UIDs, so their explicitly named POSIX ACL entries cause Linux to
    expose a group read mask (0640). The owning group remains root and the
    sealed parent directory is 0700, so the regular deploy user cannot read it.
    """

    try:
        file_status = path.lstat()
    except OSError as error:
        raise AgentError(f"Missing {description}: {path}") from error
    if not stat.S_ISREG(file_status.st_mode) or stat.S_ISLNK(file_status.st_mode):
        raise AgentError(f"{description} must be a regular file: {path}")
    if file_status.st_uid != 0 or file_status.st_gid != 0:
        raise AgentError(f"{description} must be owned by root:root: {path}")
    if stat.S_IMODE(file_status.st_mode) not in {0o600, 0o640}:
        raise AgentError(f"{description} has unsafe permissions: {path}")


def require_root_owned_file(path: Path, description: str) -> None:
    try:
        file_status = path.lstat()
    except OSError as error:
        raise AgentError(f"Missing {description}: {path}") from error
    if not stat.S_ISREG(file_status.st_mode) or stat.S_ISLNK(file_status.st_mode):
        raise AgentError(f"{description} must be a regular file: {path}")
    if file_status.st_uid != 0 or file_status.st_mode & 0o022:
        raise AgentError(f"{description} must be root-owned and not writable by others: {path}")


def require_secure_directory(path: Path, description: str) -> None:
    try:
        directory_status = path.lstat()
    except OSError as error:
        raise AgentError(f"Missing {description}: {path}") from error
    if not stat.S_ISDIR(directory_status.st_mode) or stat.S_ISLNK(directory_status.st_mode):
        raise AgentError(f"{description} must be a directory: {path}")
    if directory_status.st_uid != 0 or directory_status.st_gid != 0:
        raise AgentError(f"{description} must be owned by root:root: {path}")
    if directory_status.st_mode & 0o077:
        raise AgentError(f"{description} must not be accessible by group or others: {path}")


def validate_owner(value: str, name: str) -> str:
    normalized = value.strip().lower()
    if not OWNER_PATTERN.fullmatch(normalized):
        raise AgentError(f"Invalid {name}")
    return normalized


def validate_repository(value: str) -> tuple[str, str]:
    parts = value.strip().split("/")
    if len(parts) != 2:
        raise AgentError("RELEASE_REPOSITORY must use owner/repository form")
    owner = validate_owner(parts[0], "repository owner")
    repository = parts[1].strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", repository):
        raise AgentError("Invalid repository name")
    return owner, repository


def require_absolute_path(value: str | None, name: str) -> Path:
    if value is None or not value.strip():
        raise AgentError(f"Missing required configuration: {name}")
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise AgentError(f"{name} must be an absolute path")
    return path


def load_settings(config_path: Path) -> Settings:
    require_secure_regular_file(config_path, "release-agent configuration")
    source = parse_dotenv(config_path)
    repository_owner, repository_name = validate_repository(source.get("RELEASE_REPOSITORY", ""))
    ghcr_owner = validate_owner(source.get("RELEASE_GHCR_OWNER", repository_owner), "GHCR owner")
    ghcr_username = validate_owner(source.get("RELEASE_GHCR_USERNAME", ""), "GHCR username")
    token_file = require_absolute_path(source.get("RELEASE_GHCR_TOKEN_FILE"), "RELEASE_GHCR_TOKEN_FILE")
    require_secure_regular_file(token_file, "GHCR read token")

    settings = Settings(
        repository=f"{repository_owner}/{repository_name}",
        ghcr_owner=ghcr_owner,
        ghcr_username=ghcr_username,
        ghcr_token_file=token_file,
        production_env_file=require_absolute_path(source.get("RELEASE_PRODUCTION_ENV_FILE"), "RELEASE_PRODUCTION_ENV_FILE"),
        secrets_directory=require_absolute_path(source.get("RELEASE_SECRETS_DIRECTORY"), "RELEASE_SECRETS_DIRECTORY"),
        state_directory=require_absolute_path(source.get("RELEASE_STATE_DIRECTORY"), "RELEASE_STATE_DIRECTORY"),
        backup_directory=require_absolute_path(source.get("RELEASE_BACKUP_DIRECTORY"), "RELEASE_BACKUP_DIRECTORY"),
        runtime_directory=require_absolute_path(source.get("RELEASE_RUNTIME_DIRECTORY"), "RELEASE_RUNTIME_DIRECTORY"),
        compose_file=INSTALL_ROOT / "compose.release.yaml",
        caddyfile=INSTALL_ROOT / "Caddyfile",
        expected_portal_marker=source.get("RELEASE_EXPECTED_PORTAL_MARKER", "").strip(),
        health_timeout_seconds=parse_integer(source.get("RELEASE_HEALTH_TIMEOUT_SECONDS"), "RELEASE_HEALTH_TIMEOUT_SECONDS", 30, 600),
        health_interval_seconds=parse_integer(source.get("RELEASE_HEALTH_INTERVAL_SECONDS"), "RELEASE_HEALTH_INTERVAL_SECONDS", 1, 15),
        backup_retain=parse_integer(source.get("RELEASE_BACKUP_RETAIN"), "RELEASE_BACKUP_RETAIN", 1, 12),
        failed_release_retry_seconds=parse_integer(
            source.get("RELEASE_FAILED_RELEASE_RETRY_SECONDS"), "RELEASE_FAILED_RELEASE_RETRY_SECONDS", 60, 86_400
        ),
    )
    if not settings.expected_portal_marker:
        raise AgentError("RELEASE_EXPECTED_PORTAL_MARKER must not be empty")
    require_secure_regular_file(settings.production_env_file, "sealed production environment")
    require_secure_directory(settings.secrets_directory, "sealed production secrets directory")
    for secret_name in REQUIRED_SECRET_FILENAMES:
        require_container_secret_file(settings.secrets_directory / secret_name, f"sealed production secret {secret_name}")
    require_root_owned_file(settings.compose_file, "installed production Compose file")
    require_root_owned_file(settings.caddyfile, "installed Caddyfile")
    return settings


def parse_timestamp(value: object, field_name: str) -> str:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise AgentError(f"{field_name} must be an ISO-8601 UTC timestamp")
    try:
        parsed = datetime_module.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise AgentError(f"{field_name} must be an ISO-8601 UTC timestamp") from error
    if parsed.tzinfo != datetime_module.timezone.utc:
        raise AgentError(f"{field_name} must be UTC")
    return value


def expected_image_pattern(owner: str, image_name: str) -> re.Pattern[str]:
    return re.compile(rf"^ghcr\.io/{re.escape(owner)}/{re.escape(image_name)}@(sha256:[a-f0-9]{{64}})$")


def validate_release_manifest(value: object, owner: str) -> ReleaseManifest:
    if not isinstance(value, dict):
        raise AgentError("Release manifest must be a JSON object")
    expected_keys = {"schemaVersion", "commit", "createdAt", "botImage", "portalImage"}
    if set(value) != expected_keys:
        raise AgentError("Release manifest has an unexpected schema")
    if type(value["schemaVersion"]) is not int or value["schemaVersion"] != MANIFEST_SCHEMA_VERSION:
        raise AgentError("Release manifest has an unsupported schema version")
    commit = value["commit"]
    if not isinstance(commit, str) or not COMMIT_PATTERN.fullmatch(commit):
        raise AgentError("Release manifest commit must be a lower-case 40-character SHA")
    created_at = parse_timestamp(value["createdAt"], "Release manifest creation timestamp")
    bot_image = value["botImage"]
    portal_image = value["portalImage"]
    if not isinstance(bot_image, str) or not expected_image_pattern(owner, "maerchen-bot").fullmatch(bot_image):
        raise AgentError("Release manifest bot image is not an approved immutable GHCR reference")
    if not isinstance(portal_image, str) or not expected_image_pattern(owner, "maerchen-portal").fullmatch(portal_image):
        raise AgentError("Release manifest portal image is not an approved immutable GHCR reference")
    return ReleaseManifest(commit=commit, created_at=created_at, bot_image=bot_image, portal_image=portal_image)


def validate_asset_url(url: object, repository: str, release_id: str) -> str:
    if not isinstance(url, str):
        raise AgentError("Release manifest asset has no download URL")
    parsed = urlparse(url)
    expected_path = f"/{repository}/releases/download/{quote(release_id, safe='')}/release-manifest.json"
    if parsed.scheme != "https" or parsed.hostname != "github.com" or parsed.path != expected_path or parsed.params or parsed.query or parsed.fragment:
        raise AgentError("Release manifest asset URL is not the expected GitHub release asset")
    return url


def validate_release_metadata(metadata: object, repository: str) -> tuple[str, str, str]:
    if not isinstance(metadata, dict):
        raise AgentError("GitHub release response is malformed")
    target = metadata.get("target_commitish")
    tag_name = metadata.get("tag_name")
    name = metadata.get("name")
    if not isinstance(target, str) or not COMMIT_PATTERN.fullmatch(target):
        raise AgentError("GitHub release target must be an immutable commit SHA")
    release_id = f"release-{target}"
    if metadata.get("draft") is not False or metadata.get("prerelease") is not False:
        raise AgentError("GitHub release must be published and non-prerelease")
    if tag_name != release_id or name != f"Immutable release {target}":
        raise AgentError("GitHub release tag or title does not match its target commit")
    assets = metadata.get("assets")
    if not isinstance(assets, list):
        raise AgentError("GitHub release assets are malformed")
    manifest_assets = [asset for asset in assets if isinstance(asset, dict) and asset.get("name") == "release-manifest.json"]
    if len(manifest_assets) != 1:
        raise AgentError("GitHub release must contain exactly one release manifest asset")
    asset = manifest_assets[0]
    asset_digest = asset.get("digest")
    if not isinstance(asset_digest, str) or not DIGEST_PATTERN.fullmatch(asset_digest):
        raise AgentError("GitHub release manifest asset is missing an immutable SHA-256 digest")
    validate_asset_url(asset.get("browser_download_url"), repository, release_id)
    return target, str(asset["browser_download_url"]), asset_digest


def parse_release_envelope(metadata: object, manifest_bytes: bytes, repository: str, owner: str, etag: str | None) -> ReleaseEnvelope:
    target, _asset_url, asset_digest = validate_release_metadata(metadata, repository)
    computed_digest = f"sha256:{hashlib.sha256(manifest_bytes).hexdigest()}"
    if computed_digest != asset_digest:
        raise AgentError("Downloaded release manifest does not match GitHub's published asset digest")
    try:
        manifest_data = json.loads(manifest_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise AgentError("Downloaded release manifest is not valid UTF-8 JSON") from error
    manifest = validate_release_manifest(manifest_data, owner)
    if manifest.commit != target:
        raise AgentError("Release manifest commit does not match the GitHub release target")
    if manifest.release_id != f"release-{target}":
        raise AgentError("Release manifest release identifier is inconsistent")
    return ReleaseEnvelope(manifest=manifest, manifest_sha256=computed_digest, etag=etag)


def image_is_approved_remote(reference: object, owner: str, image_name: str) -> bool:
    return isinstance(reference, str) and bool(expected_image_pattern(owner, image_name).fullmatch(reference))


def image_is_approved_bootstrap(reference: object, service: str) -> bool:
    if not isinstance(reference, str):
        return False
    return bool(re.fullmatch(rf"maerchen-bot/release-agent-bootstrap-{re.escape(service)}:[0-9]{{8}}T[0-9]{{6}}Z", reference))


def validate_release_state(value: object, owner: str) -> ReleaseState:
    if not isinstance(value, dict):
        raise AgentError("Release state must be a JSON object")
    expected_keys = {
        "schemaVersion",
        "releaseId",
        "source",
        "commit",
        "images",
        "manifestSha256",
        "activatedAt",
        "releaseEtag",
    }
    if set(value) != expected_keys or type(value["schemaVersion"]) is not int or value["schemaVersion"] != STATE_SCHEMA_VERSION:
        raise AgentError("Release state has an unsupported schema")
    source = value["source"]
    release_id = value["releaseId"]
    images = value["images"]
    if source not in {"remote", "bootstrap"} or not isinstance(release_id, str) or not isinstance(images, dict):
        raise AgentError("Release state is malformed")
    if set(images) != {"migrate", "bot", "worker", "portal"}:
        raise AgentError("Release state image set is malformed")
    activated_at = parse_timestamp(value["activatedAt"], "Release state activation timestamp")
    etag = value["releaseEtag"]
    if etag is not None and (not isinstance(etag, str) or not etag):
        raise AgentError("Release state ETag is malformed")

    if source == "remote":
        commit = value["commit"]
        manifest_sha256 = value["manifestSha256"]
        if not isinstance(commit, str) or not COMMIT_PATTERN.fullmatch(commit) or release_id != f"release-{commit}":
            raise AgentError("Remote release state commit is malformed")
        if not isinstance(manifest_sha256, str) or not DIGEST_PATTERN.fullmatch(manifest_sha256):
            raise AgentError("Remote release state manifest digest is malformed")
        if not image_is_approved_remote(images["bot"], owner, "maerchen-bot"):
            raise AgentError("Remote release state bot image is not approved")
        if not image_is_approved_remote(images["portal"], owner, "maerchen-portal"):
            raise AgentError("Remote release state portal image is not approved")
        if images["migrate"] != images["bot"] or images["worker"] != images["bot"]:
            raise AgentError("Remote release state must use the bot digest for migration and worker")
    else:
        if not BOOTSTRAP_RELEASE_PATTERN.fullmatch(release_id):
            raise AgentError("Bootstrap release identifier is malformed")
        if value["commit"] is not None or value["manifestSha256"] is not None or etag is not None:
            raise AgentError("Bootstrap state must not claim a remote release")
        for service in ("bot", "worker", "portal"):
            if not image_is_approved_bootstrap(images[service], service):
                raise AgentError("Bootstrap release image is not an approved captured local image")
        if images["migrate"] != images["bot"]:
            raise AgentError("Bootstrap migration image must equal the captured bot image")

    return ReleaseState(
        release_id=release_id,
        source=source,
        commit=value["commit"],
        images={key: str(images[key]) for key in ("migrate", "bot", "worker", "portal")},
        manifest_sha256=value["manifestSha256"],
        activated_at=activated_at,
        release_etag=etag,
    )


def atomic_write_json(path: Path, value: Mapping[str, Any]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temporary_path = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            os.chmod(temporary_path, 0o600)
            json.dump(value, output, sort_keys=True, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_path, path)
        os.chmod(path, 0o600)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()


def read_json(path: Path, description: str) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise AgentError(f"Could not read {description}: {path}") from error


def state_filename(release_id: str) -> str:
    if not re.fullmatch(r"(?:release-[a-f0-9]{40}|bootstrap-[0-9]{8}T[0-9]{6}Z)", release_id):
        raise AgentError("Unsafe release identifier")
    return f"{release_id}.json"


class ReleaseAgent:
    def __init__(self, settings: Settings):
        self.settings = settings

    @property
    def active_path(self) -> Path:
        return self.settings.state_directory / "active.json"

    @property
    def previous_path(self) -> Path:
        return self.settings.state_directory / "previous.json"

    @property
    def failure_path(self) -> Path:
        return self.settings.state_directory / "last-failure.json"

    @property
    def lock_path(self) -> Path:
        return self.settings.runtime_directory / "release-agent.lock"

    def require_runtime_directories(self) -> None:
        self.settings.state_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.settings.backup_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        (self.settings.state_directory / "history").mkdir(mode=0o700, parents=True, exist_ok=True)
        self.settings.runtime_directory.mkdir(mode=0o700, parents=True, exist_ok=True)

    def compose_environment(self, images: Mapping[str, str]) -> dict[str, str]:
        environment = self.base_environment()
        environment.update(
            {
                "RELEASE_MIGRATE_IMAGE": images["migrate"],
                "RELEASE_BOT_IMAGE": images["bot"],
                "RELEASE_WORKER_IMAGE": images["worker"],
                "RELEASE_PORTAL_IMAGE": images["portal"],
                "RELEASE_SECRETS_DIRECTORY": str(self.settings.secrets_directory),
                "RELEASE_CADDYFILE_PATH": str(self.settings.caddyfile),
            }
        )
        return environment

    @staticmethod
    def base_environment() -> dict[str, str]:
        return {
            "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "HOME": "/nonexistent",
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
        }

    def compose_command(self, images: Mapping[str, str], *arguments: str) -> list[str]:
        return [
            "docker",
            "compose",
            "--project-name",
            "maerchen-bot",
            "--project-directory",
            str(INSTALL_ROOT),
            "--env-file",
            str(self.settings.production_env_file),
            "-f",
            str(self.settings.compose_file),
            *arguments,
        ]

    def run_command(
        self,
        command: Sequence[str],
        *,
        environment: Mapping[str, str] | None = None,
        input_text: str | None = None,
        timeout: int = 180,
        capture_output: bool = False,
        stdout: Any | None = None,
    ) -> str:
        safe_environment = self.base_environment()
        if environment is not None:
            safe_environment.update(environment)
        try:
            completed = subprocess.run(
                list(command),
                check=False,
                cwd=INSTALL_ROOT,
                env=safe_environment,
                input=input_text,
                text=True,
                stdout=subprocess.PIPE if capture_output else stdout,
                stderr=subprocess.PIPE,
                timeout=timeout,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            raise CommandError(f"Command could not complete: {' '.join(command[:3])}") from error
        if completed.returncode != 0:
            raise CommandError(f"Command failed safely: {' '.join(command[:3])}")
        return completed.stdout or ""

    def read_token(self) -> str:
        try:
            token = self.settings.ghcr_token_file.read_text(encoding="utf-8").strip()
        except OSError as error:
            raise AgentError("Could not read GHCR token") from error
        if not token:
            raise AgentError("GHCR token is empty")
        return token

    def request(self, url: str, *, etag: str | None = None) -> tuple[int, bytes, str | None]:
        token = self.read_token()
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "maerchen-bot-release-agent/1",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if etag:
            headers["If-None-Match"] = etag
        request = Request(url, headers=headers, method="GET")
        try:
            with urlopen(request, timeout=20) as response:  # nosec B310: URL is generated from validated settings.
                return response.status, response.read(), response.headers.get("ETag")
        except HTTPError as error:
            if error.code == 304:
                return 304, b"", etag
            raise AgentError(f"GitHub HTTPS request failed with status {error.code}") from error
        except URLError as error:
            raise AgentError("GitHub HTTPS request failed") from error

    def request_public_asset(self, url: str) -> bytes:
        """Download a validated public release asset without forwarding the PAT on redirects."""

        request = Request(url, headers={"User-Agent": "maerchen-bot-release-agent/1"}, method="GET")
        try:
            with urlopen(request, timeout=30) as response:  # nosec B310: URL was validated against the release path.
                return response.read()
        except (HTTPError, URLError) as error:
            raise AgentError("GitHub release manifest download failed") from error

    def fetch_latest_release(self, etag: str | None) -> ReleaseEnvelope | None:
        metadata_url = f"https://api.github.com/repos/{self.settings.repository}/releases/latest"
        status, payload, returned_etag = self.request(metadata_url, etag=etag)
        if status == 304:
            return None
        try:
            metadata = json.loads(payload.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise AgentError("GitHub release response is not valid JSON") from error
        _target, asset_url, _asset_digest = validate_release_metadata(metadata, self.settings.repository)
        asset_payload = self.request_public_asset(asset_url)
        return parse_release_envelope(metadata, asset_payload, self.settings.repository, self.settings.ghcr_owner, returned_etag)

    def load_state_file(self, path: Path, description: str) -> ReleaseState | None:
        if not path.exists():
            return None
        return validate_release_state(read_json(path, description), self.settings.ghcr_owner)

    def load_active(self) -> ReleaseState | None:
        return self.load_state_file(self.active_path, "active release state")

    def write_state(self, path: Path, state: ReleaseState) -> None:
        atomic_write_json(path, state.to_dict())

    def remember_healthy_state(self, state: ReleaseState) -> None:
        history_path = self.settings.state_directory / "history" / state_filename(state.release_id)
        if not history_path.exists():
            self.write_state(history_path, state)

    def record_failure(self, release_id: str, error: Exception, rollback_succeeded: bool | None) -> None:
        retry_at = (
            datetime_module.datetime.now(datetime_module.timezone.utc)
            + datetime_module.timedelta(seconds=self.settings.failed_release_retry_seconds)
        ).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        atomic_write_json(
            self.failure_path,
            {
                "schemaVersion": STATE_SCHEMA_VERSION,
                "releaseId": release_id,
                "failedAt": utc_now(),
                "retryNotBefore": retry_at,
                "rollbackSucceeded": rollback_succeeded,
                "error": str(error)[:400],
            },
        )

    def clear_failure(self) -> None:
        if self.failure_path.exists():
            self.failure_path.unlink()

    def retry_is_deferred(self, release_id: str) -> bool:
        if not self.failure_path.exists():
            return False
        value = read_json(self.failure_path, "last release failure")
        if not isinstance(value, dict) or value.get("releaseId") != release_id:
            return False
        retry_not_before = value.get("retryNotBefore")
        if not isinstance(retry_not_before, str):
            return False
        try:
            retry_at = datetime_module.datetime.fromisoformat(retry_not_before.replace("Z", "+00:00"))
        except ValueError:
            return False
        return retry_at > datetime_module.datetime.now(datetime_module.timezone.utc)

    def image_exists(self, image: str) -> bool:
        try:
            self.run_command(["docker", "image", "inspect", image], timeout=30)
            return True
        except CommandError:
            return False

    def ensure_images(self, state: ReleaseState) -> None:
        missing_images = sorted({image for image in state.images.values() if not self.image_exists(image)})
        if not missing_images:
            return
        if state.source != "remote":
            raise AgentError("A captured bootstrap image is missing; refusing to deploy without a rollback target")
        with tempfile.TemporaryDirectory(prefix="docker-config-", dir=self.settings.runtime_directory) as docker_config:
            os.chmod(docker_config, 0o700)
            environment = self.base_environment()
            environment["DOCKER_CONFIG"] = docker_config
            self.run_command(
                ["docker", "login", "ghcr.io", "--username", self.settings.ghcr_username, "--password-stdin"],
                environment=environment,
                input_text=self.read_token(),
                timeout=60,
            )
            for image in missing_images:
                self.run_command(["docker", "pull", image], environment=environment, timeout=360)
                if not self.image_exists(image):
                    raise AgentError("Pulled image cannot be inspected locally")

    def container_id(self, images: Mapping[str, str], service: str) -> str:
        output = self.run_command(
            self.compose_command(images, "ps", "-q", service),
            environment=self.compose_environment(images),
            timeout=30,
            capture_output=True,
        ).strip()
        if not output or "\n" in output:
            raise AgentError(f"Could not determine the {service} container")
        return output

    def service_status(self, images: Mapping[str, str], service: str) -> str:
        container_id = self.container_id(images, service)
        return self.run_command(
            ["docker", "inspect", "--format", "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}", container_id],
            timeout=30,
            capture_output=True,
        ).strip()

    def wait_for_healthy(self, images: Mapping[str, str], service: str) -> None:
        deadline = time.monotonic() + self.settings.health_timeout_seconds
        while time.monotonic() < deadline:
            status = self.service_status(images, service)
            if status == "healthy":
                return
            if status in {"exited", "dead", "removing"}:
                raise AgentError(f"{service} stopped before becoming healthy")
            time.sleep(self.settings.health_interval_seconds)
        raise AgentError(f"{service} did not become healthy before the release timeout")

    def caddy_domain(self) -> str:
        source = parse_dotenv(self.settings.production_env_file)
        domain = source.get("CADDY_DOMAIN", "").strip().lower()
        if not HOST_PATTERN.fullmatch(domain) or "/" in domain or domain.startswith("."):
            raise AgentError("CADDY_DOMAIN in production.env is invalid")
        return domain

    def verify_public_portal(self) -> None:
        domain = self.caddy_domain()
        body = self.run_command(
            [
                "curl",
                "--fail",
                "--silent",
                "--show-error",
                "--max-time",
                "15",
                "--proto",
                "=https",
                "--tlsv1.2",
                f"https://{domain}/",
            ],
            timeout=30,
            capture_output=True,
        )
        if self.settings.expected_portal_marker not in body:
            raise AgentError("Public portal response does not contain the expected identity marker")

    def verify_healthy(self, images: Mapping[str, str]) -> None:
        expected = {
            "postgres": "healthy",
            "clamav": "healthy",
            "portal": "healthy",
            "bot": "healthy",
            "worker": "healthy",
            "caddy": "running",
        }
        for service, required_status in expected.items():
            if self.service_status(images, service) != required_status:
                raise AgentError(f"Existing {service} service is not {required_status}")
        self.run_command(
            self.compose_command(images, "exec", "-T", "portal", "/app/portal-healthcheck"),
            environment=self.compose_environment(images),
            timeout=30,
        )
        self.verify_public_portal()

    def validate_compose(self, images: Mapping[str, str]) -> None:
        self.run_command(
            self.compose_command(images, "config", "--quiet"),
            environment=self.compose_environment(images),
            timeout=60,
        )

    def emit_admin_notification(self, state: ReleaseState, event: str, severity: str, message: str, dedupe_key: str) -> None:
        """Queue an operations DM without allowing notification failure to affect rollout safety."""
        try:
            self.run_command(
                self.compose_command(
                    state.images,
                    # The immutable bot image already has /usr/bin/node as its
                    # entrypoint. Passing only the script avoids invoking it as
                    # `node node …`, which resolves a nonexistent /app/node.
                    "run", "--rm", "--no-deps", "--pull", "never", "bot", "dist/ops/notify-admin.js",
                    "--event", event, "--severity", severity, "--message", message[:1500], "--dedupe-key", dedupe_key,
                ),
                environment=self.compose_environment(state.images),
                timeout=90,
            )
        except AgentError as error:
            # The first Phase-4 deployment intentionally runs from an older
            # active image which does not yet contain the notifier. A missing
            # alert must never make a healthy release unsafe.
            LOGGER.warning("could not enqueue operations notification %s: %s", event, error)

    def create_checkpoint(self, images: Mapping[str, str], release_id: str) -> Path:
        safe_release_id = state_filename(release_id).removesuffix(".json")
        checkpoint_name = f"checkpoint-{utc_now().replace(':', '').replace('-', '')}-{safe_release_id}.dump"
        checkpoint_path = self.settings.backup_directory / checkpoint_name
        descriptor, temporary_name = tempfile.mkstemp(prefix=".checkpoint-", dir=self.settings.backup_directory)
        temporary_path = Path(temporary_name)
        try:
            with os.fdopen(descriptor, "wb") as output:
                completed = subprocess.run(
                    self.compose_command(images, "exec", "-T", "postgres", "pg_dump", "-U", "maerchen", "-d", "maerchen", "--format=custom"),
                    check=False,
                    cwd=INSTALL_ROOT,
                    env=self.compose_environment(images),
                    stdout=output,
                    stderr=subprocess.PIPE,
                    timeout=300,
                )
                if completed.returncode != 0:
                    raise CommandError("Database checkpoint command failed safely")
                output.flush()
                os.fsync(output.fileno())
            os.chmod(temporary_path, 0o600)
            os.replace(temporary_path, checkpoint_path)
            os.chmod(checkpoint_path, 0o600)
            return checkpoint_path
        finally:
            if temporary_path.exists():
                temporary_path.unlink()

    def prune_checkpoints(self) -> None:
        checkpoints = sorted(
            self.settings.backup_directory.glob("checkpoint-*.dump"), key=lambda candidate: candidate.stat().st_mtime, reverse=True
        )
        for checkpoint in checkpoints[self.settings.backup_retain :]:
            checkpoint.unlink()

    def run_migrations(self, candidate: ReleaseState) -> None:
        self.run_command(
            self.compose_command(candidate.images, "run", "--rm", "--no-deps", "migrate"),
            environment=self.compose_environment(candidate.images),
            timeout=300,
        )

    def rollout_services(self, target: ReleaseState, services: Iterable[str] = ("portal", "bot", "worker")) -> tuple[str, ...]:
        changed: list[str] = []
        for service in services:
            changed.append(service)
            try:
                self.run_command(
                    self.compose_command(
                        target.images,
                        "up",
                        "-d",
                        "--no-build",
                        "--no-deps",
                        "--force-recreate",
                        "--pull",
                        "never",
                        service,
                    ),
                    environment=self.compose_environment(target.images),
                    timeout=180,
                )
                self.wait_for_healthy(target.images, service)
                if service == "portal":
                    self.run_command(
                        self.compose_command(target.images, "exec", "-T", "portal", "/app/portal-healthcheck"),
                        environment=self.compose_environment(target.images),
                        timeout=30,
                    )
                    self.verify_public_portal()
            except AgentError as error:
                raise RolloutError(str(error), changed) from error
        return tuple(changed)

    def rollback_services(self, known_good: ReleaseState, changed_services: Sequence[str]) -> None:
        self.ensure_images(known_good)
        # Undo in the inverse order of a normal rollout. This minimizes the
        # time during which an already-migrated service runs beside an older
        # peer when a candidate must be recovered.
        services = tuple(service for service in ("worker", "bot", "portal") if service in changed_services)
        if services:
            self.rollout_services(known_good, services)
        self.verify_healthy(known_good.images)

    def make_remote_state(self, envelope: ReleaseEnvelope) -> ReleaseState:
        return ReleaseState(
            release_id=envelope.manifest.release_id,
            source="remote",
            commit=envelope.manifest.commit,
            images=envelope.manifest.images(),
            manifest_sha256=envelope.manifest_sha256,
            activated_at=utc_now(),
            release_etag=envelope.etag,
        )

    def finish_success(self, old: ReleaseState, candidate: ReleaseState) -> None:
        self.write_state(self.previous_path, old)
        self.write_state(self.active_path, candidate)
        self.remember_healthy_state(old)
        self.remember_healthy_state(candidate)
        self.clear_failure()
        self.prune_checkpoints()

    def deploy_candidate(self, candidate: ReleaseState, old: ReleaseState) -> None:
        changed_services: tuple[str, ...] = ()
        rollback_succeeded: bool | None = None
        try:
            self.validate_compose(candidate.images)
            self.ensure_images(candidate)
            self.create_checkpoint(old.images, candidate.release_id)
            # Retention is bounded before migration too: a sequence of failed
            # releases must not consume the server disk indefinitely.
            self.prune_checkpoints()
            self.run_migrations(candidate)
            changed_services = self.rollout_services(candidate)
            self.verify_healthy(candidate.images)
            self.finish_success(old, candidate)
            self.emit_admin_notification(candidate, "DEPLOYMENT_SUCCEEDED", "INFO", f"Release {candidate.release_id} is healthy and active.", f"release:{candidate.release_id}:succeeded")
            LOGGER.info("release %s is healthy and active", candidate.release_id)
        except RolloutError as error:
            changed_services = error.changed_services
            try:
                self.rollback_services(old, changed_services)
                rollback_succeeded = True
                LOGGER.error("release %s failed and rollback completed", candidate.release_id)
            except AgentError:
                rollback_succeeded = False
                LOGGER.critical("release %s failed and rollback also failed", candidate.release_id)
            self.record_failure(candidate.release_id, error, rollback_succeeded)
            self.emit_admin_notification(candidate, "DEPLOYMENT_FAILED", "CRITICAL", f"Release {candidate.release_id} failed; rollback completed: {rollback_succeeded}.", f"release:{candidate.release_id}:failed")
            raise
        except AgentError as error:
            if changed_services:
                try:
                    self.rollback_services(old, changed_services)
                    rollback_succeeded = True
                except AgentError:
                    rollback_succeeded = False
            self.record_failure(candidate.release_id, error, rollback_succeeded)
            self.emit_admin_notification(candidate, "DEPLOYMENT_FAILED", "CRITICAL", f"Release {candidate.release_id} failed before activation; rollback completed: {rollback_succeeded}.", f"release:{candidate.release_id}:failed")
            raise

    def active_state_or_error(self) -> ReleaseState:
        active = self.load_active()
        if active is None:
            raise AgentError("No verified active release state exists; run the explicit bootstrap command first")
        return active

    def bootstrap(self) -> None:
        if self.load_active() is not None:
            raise AgentError("A verified active release state already exists; refusing to overwrite it")
        placeholder_images = {
            "migrate": "maerchen-bot/release-agent-bootstrap-bot:20000101T000000Z",
            "bot": "maerchen-bot/release-agent-bootstrap-bot:20000101T000000Z",
            "worker": "maerchen-bot/release-agent-bootstrap-worker:20000101T000000Z",
            "portal": "maerchen-bot/release-agent-bootstrap-portal:20000101T000000Z",
        }
        self.validate_compose(placeholder_images)
        self.verify_healthy(placeholder_images)
        timestamp = utc_now().replace("-", "").replace(":", "")
        captured_images: dict[str, str] = {}
        for service in ("bot", "worker", "portal"):
            container_id = self.container_id(placeholder_images, service)
            image_id = self.run_command(["docker", "inspect", "--format", "{{.Image}}", container_id], timeout=30, capture_output=True).strip()
            image_name = f"maerchen-bot/release-agent-bootstrap-{service}:{timestamp}"
            self.run_command(["docker", "tag", image_id, image_name], timeout=60)
            captured_images[service] = image_name
        captured_images["migrate"] = captured_images["bot"]
        state = ReleaseState(
            release_id=f"bootstrap-{timestamp}",
            source="bootstrap",
            commit=None,
            images=captured_images,
            manifest_sha256=None,
            activated_at=utc_now(),
            release_etag=None,
        )
        validate_release_state(state.to_dict(), self.settings.ghcr_owner)
        self.write_state(self.active_path, state)
        self.remember_healthy_state(state)
        LOGGER.info("captured verified bootstrap rollback release %s", state.release_id)

    def deploy_latest(self, *, dry_run: bool = False) -> None:
        active = self.active_state_or_error()
        envelope = self.fetch_latest_release(active.release_etag)
        if envelope is None:
            LOGGER.info("no newer release manifest is available")
            return
        candidate = self.make_remote_state(envelope)
        if candidate.release_id == active.release_id:
            if candidate.release_etag != active.release_etag:
                refreshed = dataclasses.replace(active, release_etag=candidate.release_etag)
                self.write_state(self.active_path, refreshed)
            LOGGER.info("release %s is already active", candidate.release_id)
            return
        if self.retry_is_deferred(candidate.release_id):
            LOGGER.warning("release %s previously failed; retry is deferred", candidate.release_id)
            return
        if dry_run:
            LOGGER.info("validated eligible release %s without changing production", candidate.release_id)
            return
        self.verify_healthy(active.images)
        LOGGER.info("starting release %s from verified active release %s", candidate.release_id, active.release_id)
        self.emit_admin_notification(active, "DEPLOYMENT_STARTED", "INFO", f"Starting verified release {candidate.release_id} from {active.release_id}.", f"release:{candidate.release_id}:started")
        self.deploy_candidate(candidate, active)

    def known_release(self, release_id: str) -> ReleaseState:
        candidates = [self.active_path, self.previous_path, *(self.settings.state_directory / "history").glob("*.json")]
        for candidate_path in candidates:
            state = self.load_state_file(candidate_path, "known release state")
            if state is not None and state.release_id == release_id:
                return state
        raise AgentError("Requested rollback target is not a known healthy release")

    def rollback(self, release_id: str, *, dry_run: bool = False) -> None:
        current = self.active_state_or_error()
        target = self.known_release(release_id)
        if target.release_id == current.release_id:
            raise AgentError("Requested rollback target is already active")
        self.verify_healthy(current.images)
        self.ensure_images(target)
        if dry_run:
            LOGGER.info("validated manual rollback target %s from active release %s without changing production", target.release_id, current.release_id)
            return
        try:
            self.rollback_services(target, ("portal", "bot", "worker"))
        except AgentError as error:
            try:
                self.rollback_services(current, ("portal", "bot", "worker"))
            except AgentError:
                LOGGER.critical("manual rollback target and automatic recovery both failed")
            raise AgentError("Manual rollback did not complete") from error
        restored = dataclasses.replace(target, activated_at=utc_now(), release_etag=None if target.source == "bootstrap" else target.release_etag)
        self.write_state(self.previous_path, current)
        self.write_state(self.active_path, restored)
        self.remember_healthy_state(current)
        self.remember_healthy_state(restored)
        LOGGER.warning("manual rollback activated known healthy release %s", restored.release_id)

    def status(self) -> dict[str, Any]:
        active = self.load_active()
        previous = self.load_state_file(self.previous_path, "previous release state")
        failure = read_json(self.failure_path, "last release failure") if self.failure_path.exists() else None
        return {
            "active": active.to_dict() if active else None,
            "previous": previous.to_dict() if previous else None,
            "lastFailure": failure,
        }

    def locked(self):
        self.require_runtime_directories()
        lock_output = open(self.lock_path, "a+", encoding="utf-8")

        class LockContext:
            def __enter__(inner_self):
                try:
                    fcntl.flock(lock_output.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError as error:
                    lock_output.close()
                    raise AgentError("Another release-agent invocation already holds the deployment lock") from error
                return inner_self

            def __exit__(inner_self, exc_type, exc_value, traceback):
                fcntl.flock(lock_output.fileno(), fcntl.LOCK_UN)
                lock_output.close()
                return False

        return LockContext()


def configure_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


def require_root() -> None:
    if os.geteuid() != 0:
        raise AgentError("The release agent must run as root")


def parse_arguments(arguments: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT_ENV_DEFAULT)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--once", action="store_true", help="poll once and deploy only a validated newer release")
    action.add_argument("--bootstrap", action="store_true", help="capture the already-healthy local deployment as rollback state")
    action.add_argument("--rollback", metavar="RELEASE_ID", help="activate one known healthy release identifier")
    action.add_argument("--status", action="store_true", help="print sanitized local release state")
    action.add_argument("--validate-manifest", type=Path, metavar="PATH", help="validate a manifest locally without host access")
    parser.add_argument("--owner", default="niklas3852", help="expected GHCR owner for --validate-manifest")
    parser.add_argument("--dry-run", action="store_true", help="validate the latest eligible release without deployment")
    return parser.parse_args(arguments)


def main(arguments: Sequence[str] | None = None) -> int:
    configure_logging()
    parsed = parse_arguments(arguments if arguments is not None else sys.argv[1:])
    try:
        if parsed.validate_manifest:
            owner = validate_owner(parsed.owner, "GHCR owner")
            manifest = validate_release_manifest(read_json(parsed.validate_manifest, "release manifest"), owner)
            print(json.dumps(dataclasses.asdict(manifest), sort_keys=True))
            return 0
        require_root()
        settings = load_settings(parsed.config)
        agent = ReleaseAgent(settings)
        with agent.locked():
            if parsed.bootstrap:
                agent.bootstrap()
            elif parsed.rollback:
                agent.rollback(parsed.rollback, dry_run=parsed.dry_run)
            elif parsed.status:
                print(json.dumps(agent.status(), sort_keys=True, indent=2))
            else:
                agent.deploy_latest(dry_run=parsed.dry_run)
        return 0
    except AgentError as error:
        LOGGER.error("%s", error)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
