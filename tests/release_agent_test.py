import hashlib
import importlib.util
import json
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


MODULE_PATH = Path(__file__).resolve().parents[1] / "ops" / "release-agent" / "release_agent.py"
SPECIFICATION = importlib.util.spec_from_file_location("release_agent", MODULE_PATH)
assert SPECIFICATION is not None and SPECIFICATION.loader is not None
release_agent = importlib.util.module_from_spec(SPECIFICATION)
sys.modules[SPECIFICATION.name] = release_agent
SPECIFICATION.loader.exec_module(release_agent)


OWNER = "niklas3852"
BOT_IMAGE = f"ghcr.io/{OWNER}/maerchen-bot@sha256:{'b' * 64}"
PORTAL_IMAGE = f"ghcr.io/{OWNER}/maerchen-portal@sha256:{'c' * 64}"
COMMIT = "a" * 40


def manifest_payload(commit=COMMIT, bot_image=BOT_IMAGE, portal_image=PORTAL_IMAGE):
    return {
        "schemaVersion": 1,
        "commit": commit,
        "createdAt": "2026-11-30T00:00:00Z",
        "botImage": bot_image,
        "portalImage": portal_image,
    }


def remote_state(commit=COMMIT):
    manifest = release_agent.validate_release_manifest(manifest_payload(commit=commit), OWNER)
    return release_agent.ReleaseState(
        release_id=manifest.release_id,
        source="remote",
        commit=commit,
        images=manifest.images(),
        manifest_sha256=f"sha256:{'d' * 64}",
        activated_at="2026-11-30T00:00:00Z",
        release_etag='"release-etag"',
    )


def test_settings(root):
    return release_agent.Settings(
        repository=f"{OWNER}/AdventsMaerchenland",
        ghcr_owner=OWNER,
        ghcr_username=OWNER,
        ghcr_token_file=root / "token",
        production_env_file=root / "production.env",
        secrets_directory=root / "secrets",
        state_directory=root / "state",
        backup_directory=root / "state" / "checkpoints",
        runtime_directory=root / "runtime",
        compose_file=root / "compose.release.yaml",
        caddyfile=root / "Caddyfile",
        expected_portal_marker="Marmeladenoma",
        health_timeout_seconds=30,
        health_interval_seconds=1,
        backup_retain=3,
        failed_release_retry_seconds=60,
    )


class ReleaseManifestValidationTests(unittest.TestCase):
    def test_accepts_only_exact_digest_references(self):
        manifest = release_agent.validate_release_manifest(manifest_payload(), OWNER)
        self.assertEqual(manifest.release_id, f"release-{COMMIT}")
        self.assertEqual(manifest.images()["worker"], BOT_IMAGE)

    def test_rejects_schema_and_mutable_image_regressions(self):
        for invalid in (
            {**manifest_payload(), "schemaVersion": 2},
            {**manifest_payload(), "schemaVersion": "1"},
            {**manifest_payload(), "botImage": f"ghcr.io/{OWNER}/maerchen-bot:latest"},
            {**manifest_payload(), "portalImage": f"ghcr.io/other-owner/maerchen-portal@sha256:{'c' * 64}"},
        ):
            with self.assertRaises(release_agent.AgentError):
                release_agent.validate_release_manifest(invalid, OWNER)

    def test_binds_downloaded_manifest_to_exact_release_metadata_and_asset_digest(self):
        raw_manifest = json.dumps(manifest_payload(), sort_keys=True).encode("utf-8")
        digest = f"sha256:{hashlib.sha256(raw_manifest).hexdigest()}"
        release_id = f"release-{COMMIT}"
        metadata = {
            "draft": False,
            "prerelease": False,
            "target_commitish": COMMIT,
            "tag_name": release_id,
            "name": f"Immutable release {COMMIT}",
            "assets": [
                {
                    "name": "release-manifest.json",
                    "digest": digest,
                    "browser_download_url": f"https://github.com/{OWNER}/AdventsMaerchenland/releases/download/{release_id}/release-manifest.json",
                }
            ],
        }
        envelope = release_agent.parse_release_envelope(metadata, raw_manifest, f"{OWNER}/AdventsMaerchenland", OWNER, '"etag"')
        self.assertEqual(envelope.manifest.commit, COMMIT)
        self.assertEqual(envelope.manifest_sha256, digest)

        with self.assertRaises(release_agent.AgentError):
            release_agent.parse_release_envelope(metadata, b"{}", f"{OWNER}/AdventsMaerchenland", OWNER, None)

        metadata["tag_name"] = "release-not-the-target"
        with self.assertRaises(release_agent.AgentError):
            release_agent.parse_release_envelope(metadata, raw_manifest, f"{OWNER}/AdventsMaerchenland", OWNER, None)

    def test_release_manifest_download_does_not_forward_the_ghcr_token(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            settings = test_settings(root)
            settings.ghcr_token_file.write_text("private-ghcr-token\n", encoding="utf-8")
            agent = release_agent.ReleaseAgent(settings)
            requests = []

            class Response:
                status = 200
                headers = {}

                def read(self):
                    return b"manifest"

                def __enter__(self):
                    return self

                def __exit__(self, exception_type, exception_value, traceback):
                    return False

            def fake_urlopen(request, timeout):
                requests.append(request)
                return Response()

            with mock.patch.object(release_agent, "urlopen", side_effect=fake_urlopen):
                self.assertEqual(
                    agent.request_public_asset(
                        f"https://github.com/{OWNER}/AdventsMaerchenland/releases/download/release-{COMMIT}/release-manifest.json"
                    ),
                    b"manifest",
                )

            self.assertEqual(len(requests), 1)
            headers = {name.lower(): value for name, value in requests[0].header_items()}
            self.assertNotIn("authorization", headers)
            self.assertNotIn("private-ghcr-token", str(headers))

    def test_github_metadata_request_uses_conditional_read_only_authentication(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            settings = test_settings(root)
            settings.ghcr_token_file.write_text("private-ghcr-token\n", encoding="utf-8")
            agent = release_agent.ReleaseAgent(settings)
            requests = []

            class Response:
                status = 200
                headers = {"ETag": '"metadata-etag"'}

                def read(self):
                    return b"{}"

                def __enter__(self):
                    return self

                def __exit__(self, exception_type, exception_value, traceback):
                    return False

            def fake_urlopen(request, timeout):
                requests.append(request)
                return Response()

            with mock.patch.object(release_agent, "urlopen", side_effect=fake_urlopen):
                status, payload, etag = agent.request("https://api.github.com/repos/example/repo/releases/latest", etag='"old-etag"')

            self.assertEqual((status, payload, etag), (200, b"{}", '"metadata-etag"'))
            headers = {name.lower(): value for name, value in requests[0].header_items()}
            self.assertEqual(headers["authorization"], "Bearer private-ghcr-token")
            self.assertEqual(headers["if-none-match"], '"old-etag"')


class StateAndRollbackTests(unittest.TestCase):
    def test_remote_and_bootstrap_state_have_distinct_strict_allowlists(self):
        state = remote_state()
        self.assertEqual(release_agent.validate_release_state(state.to_dict(), OWNER), state)

        bootstrap = release_agent.ReleaseState(
            release_id="bootstrap-20261130T000000Z",
            source="bootstrap",
            commit=None,
            images={
                "migrate": "maerchen-bot/release-agent-bootstrap-bot:20261130T000000Z",
                "bot": "maerchen-bot/release-agent-bootstrap-bot:20261130T000000Z",
                "worker": "maerchen-bot/release-agent-bootstrap-worker:20261130T000000Z",
                "portal": "maerchen-bot/release-agent-bootstrap-portal:20261130T000000Z",
            },
            manifest_sha256=None,
            activated_at="2026-11-30T00:00:00Z",
            release_etag=None,
        )
        self.assertEqual(release_agent.validate_release_state(bootstrap.to_dict(), OWNER), bootstrap)

        forged = bootstrap.to_dict()
        forged["images"]["portal"] = "alpine:latest"
        with self.assertRaises(release_agent.AgentError):
            release_agent.validate_release_state(forged, OWNER)

    def test_rollout_failure_restores_prior_healthy_state_without_rewriting_active_state(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            settings = test_settings(root)

            class FailingRolloutAgent(release_agent.ReleaseAgent):
                def __init__(self, agent_settings, failing_release_id):
                    super().__init__(agent_settings)
                    self.failing_release_id = failing_release_id
                    self.rollback_targets = []

                def validate_compose(self, images):
                    return None

                def ensure_images(self, state):
                    return None

                def create_checkpoint(self, images, release_id):
                    return self.settings.backup_directory / "checkpoint.dump"

                def run_migrations(self, candidate):
                    return None

                def rollout_services(self, target, services=("portal", "bot", "worker")):
                    if target.release_id == self.failing_release_id:
                        raise release_agent.RolloutError("candidate health check failed", ("portal",))
                    return tuple(services)

                def rollback_services(self, known_good, changed_services):
                    self.rollback_targets.append((known_good.release_id, tuple(changed_services)))

                def verify_healthy(self, images):
                    return None

            previous = remote_state("a" * 40)
            candidate = remote_state("e" * 40)
            agent = FailingRolloutAgent(settings, candidate.release_id)
            agent.require_runtime_directories()
            agent.write_state(agent.active_path, previous)

            with self.assertRaises(release_agent.RolloutError):
                agent.deploy_candidate(candidate, previous)

            self.assertEqual(agent.load_active(), previous)
            self.assertEqual(agent.rollback_targets, [(previous.release_id, ("portal",))])
            recorded_failure = release_agent.read_json(agent.failure_path, "failure")
            self.assertEqual(recorded_failure["releaseId"], candidate.release_id)
            self.assertTrue(recorded_failure["rollbackSucceeded"])

    def test_failed_migration_never_starts_a_candidate_service(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            settings = test_settings(root)

            class FailingMigrationAgent(release_agent.ReleaseAgent):
                def __init__(self, agent_settings):
                    super().__init__(agent_settings)
                    self.rollout_called = False

                def validate_compose(self, images):
                    return None

                def ensure_images(self, state):
                    return None

                def create_checkpoint(self, images, release_id):
                    return self.settings.backup_directory / "checkpoint.dump"

                def run_migrations(self, candidate):
                    raise release_agent.AgentError("migration rejected")

                def rollout_services(self, target, services=("portal", "bot", "worker")):
                    self.rollout_called = True
                    return tuple(services)

            previous = remote_state("a" * 40)
            candidate = remote_state("e" * 40)
            agent = FailingMigrationAgent(settings)
            agent.require_runtime_directories()
            agent.write_state(agent.active_path, previous)

            with self.assertRaisesRegex(release_agent.AgentError, "migration rejected"):
                agent.deploy_candidate(candidate, previous)

            self.assertFalse(agent.rollout_called)
            self.assertEqual(agent.load_active(), previous)
            recorded_failure = release_agent.read_json(agent.failure_path, "failure")
            self.assertEqual(recorded_failure["releaseId"], candidate.release_id)
            self.assertIsNone(recorded_failure["rollbackSucceeded"])

    def test_promotes_state_only_after_a_healthy_candidate(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            settings = test_settings(root)

            class HealthyAgent(release_agent.ReleaseAgent):
                def validate_compose(self, images):
                    return None

                def ensure_images(self, state):
                    return None

                def create_checkpoint(self, images, release_id):
                    checkpoint = self.settings.backup_directory / "checkpoint.dump"
                    checkpoint.touch()
                    return checkpoint

                def run_migrations(self, candidate):
                    return None

                def rollout_services(self, target, services=("portal", "bot", "worker")):
                    return tuple(services)

                def verify_healthy(self, images):
                    return None

            previous = remote_state("a" * 40)
            candidate = remote_state("e" * 40)
            agent = HealthyAgent(settings)
            agent.require_runtime_directories()
            agent.write_state(agent.active_path, previous)

            agent.deploy_candidate(candidate, previous)

            self.assertEqual(agent.load_active(), candidate)
            self.assertEqual(agent.load_state_file(agent.previous_path, "previous"), previous)
            self.assertFalse(agent.failure_path.exists())
            self.assertTrue((settings.state_directory / "history" / release_agent.state_filename(previous.release_id)).is_file())
            self.assertTrue((settings.state_directory / "history" / release_agent.state_filename(candidate.release_id)).is_file())

    def test_secure_file_and_directory_guards_reject_group_or_world_access(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            file_path = root / "input"
            file_path.write_text("value", encoding="utf-8")
            file_path.chmod(0o644)
            with self.assertRaises(release_agent.AgentError):
                release_agent.require_secure_regular_file(file_path, "test input")

            directory_path = root / "secrets"
            directory_path.mkdir()
            directory_path.chmod(0o755)
            with self.assertRaises(release_agent.AgentError):
                release_agent.require_secure_directory(directory_path, "test directory")

    def test_container_secret_guard_accepts_only_the_root_acl_permission_mask(self):
        root_acl_secret = mock.Mock(st_mode=stat.S_IFREG | 0o640, st_uid=0, st_gid=0)
        with mock.patch.object(Path, "lstat", return_value=root_acl_secret):
            release_agent.require_container_secret_file(Path("/sealed/secret"), "test secret")

        insecure_secret = mock.Mock(st_mode=stat.S_IFREG | 0o644, st_uid=0, st_gid=0)
        with mock.patch.object(Path, "lstat", return_value=insecure_secret):
            with self.assertRaises(release_agent.AgentError):
                release_agent.require_container_secret_file(Path("/sealed/secret"), "test secret")


if __name__ == "__main__":
    unittest.main()
