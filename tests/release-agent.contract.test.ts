import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const repositoryFile = (fileName: string): string => readFileSync(resolve(process.cwd(), fileName), 'utf8');

describe('pull-based production release agent contract', () => {
  const agent = repositoryFile('ops/release-agent/release_agent.py');
  const compose = repositoryFile('ops/release-agent/compose.release.yaml');
  const service = repositoryFile('ops/release-agent/maerchen-release-agent.service');
  const timer = repositoryFile('ops/release-agent/maerchen-release-agent.timer');
  const installer = repositoryFile('ops/release-agent/install-release-agent.sh');

  it('accepts only exact release assets and immutable GHCR digests', () => {
    expect(agent).toContain('Downloaded release manifest does not match GitHub\'s published asset digest');
    expect(agent).toContain('Release manifest asset URL is not the expected GitHub release asset');
    expect(agent).toContain('Release manifest bot image is not an approved immutable GHCR reference');
    expect(agent).toContain('Release manifest portal image is not an approved immutable GHCR reference');
    expect(agent).toContain('sealed production environment');
    expect(agent).toContain('sealed production secrets directory');
    expect(agent).toContain('require_secure_directory');
    expect(agent).toContain('require_container_secret_file');
    expect(agent).toContain('ghcr.io');
    expect(agent).not.toContain('shell=True');
  });

  it('uses a root-owned sealed production compose document with no build path', () => {
    expect(compose).not.toContain('build:');
    expect(compose).toContain('pull_policy: never');
    expect(compose).toContain('RELEASE_MIGRATE_IMAGE');
    expect(compose).toContain('RELEASE_BOT_IMAGE');
    expect(compose).toContain('RELEASE_WORKER_IMAGE');
    expect(compose).toContain('RELEASE_PORTAL_IMAGE');
    expect(compose).toContain('RELEASE_CADDYFILE_PATH');
  });

  it('pulls before migration, deploys without local build, verifies health, and rolls back only known state', () => {
    expect(agent).toContain('fcntl.flock');
    expect(agent).toContain('["docker", "pull", image]');
    expect(agent).toContain('"--no-build"');
    expect(agent).toContain('"--no-deps"');
    expect(agent).toContain('"--pull"');
    expect(agent).toContain('"never"');
    expect(agent).toContain('self.create_checkpoint(old.images, candidate.release_id)');
    expect(agent).toContain('self.prune_checkpoints()');
    expect(agent).toContain('self.run_migrations(candidate)');
    expect(agent).toContain('self.rollback_services(old, changed_services)');
    expect(agent).toContain('Requested rollback target is not a known healthy release');
    expect(agent).not.toContain('docker image prune');
    expect(agent).not.toContain('volume rm');
  });

  it('requires an explicit healthy bootstrap and installs a hardened root service', () => {
    expect(agent).toContain('run the explicit bootstrap command first');
    expect(agent).toContain('captured verified bootstrap rollback release');
    expect(installer).toContain('The timer was not enabled automatically.');
    expect(installer).toContain('Refusing to enable the timer before a verified bootstrap state exists.');
    expect(installer).toContain('seal_runtime_inputs');
    expect(installer).toContain('Sealed root-only production environment and ACL-restricted secrets');
    expect(installer).toContain('grant_container_secret_read_access');
    expect(installer).toContain('setfacl -m');
    expect(installer).toContain('flock -n 9');
    expect(installer).toContain('Wait for it to finish before updating host files.');
    expect(statSync(resolve(process.cwd(), 'ops/release-agent/install-release-agent.sh')).mode & 0o111).not.toBe(0);
    expect(service).toContain('User=root');
    expect(service).toContain('UMask=0077');
    expect(service).toContain('PYTHONDONTWRITEBYTECODE=1');
    expect(service).toContain('NoNewPrivileges=yes');
    expect(service).toContain('ProtectSystem=strict');
    expect(service).toContain('PrivateTmp=yes');
    expect(service).toContain('TimeoutStartSec=1h');
    expect(timer).toContain('OnUnitActiveSec=1min');
  });
});
