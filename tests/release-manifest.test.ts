import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { validateReleaseManifest } from '../scripts/create-release-manifest.mjs';

const scriptPath = resolve(process.cwd(), 'scripts/create-release-manifest.mjs');
const temporaryDirectories: string[] = [];

const baseEnvironment = {
  RELEASE_SHA: 'a'.repeat(40),
  RELEASE_CREATED_AT: '2026-11-29T22:00:00Z',
  BOT_IMAGE: 'ghcr.io/niklas3852/maerchen-bot',
  BOT_IMAGE_DIGEST: `sha256:${'b'.repeat(64)}`,
  PORTAL_IMAGE: 'ghcr.io/niklas3852/maerchen-portal',
  PORTAL_IMAGE_DIGEST: `sha256:${'c'.repeat(64)}`
};

function createTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'maerchen-release-manifest-'));
  temporaryDirectories.push(directory);
  return directory;
}

function runManifestGenerator(overrides: Partial<typeof baseEnvironment> = {}): Record<string, unknown> {
  const directory = createTemporaryDirectory();
  const outputPath = join(directory, 'release-manifest.json');

  execFileSync(process.execPath, [scriptPath], {
    cwd: directory,
    env: {
      ...baseEnvironment,
      ...overrides,
      RELEASE_MANIFEST_PATH: outputPath
    },
    stdio: 'pipe'
  });

  return JSON.parse(readFileSync(outputPath, 'utf8')) as Record<string, unknown>;
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('immutable release manifest', () => {
  it('records the exact commit and immutable image digests', () => {
    expect(runManifestGenerator()).toEqual({
      schemaVersion: 1,
      commit: baseEnvironment.RELEASE_SHA,
      createdAt: baseEnvironment.RELEASE_CREATED_AT,
      botImage: `${baseEnvironment.BOT_IMAGE}@${baseEnvironment.BOT_IMAGE_DIGEST}`,
      portalImage: `${baseEnvironment.PORTAL_IMAGE}@${baseEnvironment.PORTAL_IMAGE_DIGEST}`
    });
  });

  it('rejects mutable image tags and malformed digests', () => {
    expect(() => runManifestGenerator({ BOT_IMAGE: 'ghcr.io/niklas3852/maerchen-bot:latest' })).toThrow();
    expect(() => runManifestGenerator({ PORTAL_IMAGE_DIGEST: 'sha256:not-a-digest' })).toThrow();
  });

  it('rejects a stored manifest that changes its repository image or schema', () => {
    const manifest = runManifestGenerator();

    expect(validateReleaseManifest(manifest, {
      botImage: baseEnvironment.BOT_IMAGE,
      portalImage: baseEnvironment.PORTAL_IMAGE
    })).toEqual(manifest);
    expect(() => validateReleaseManifest({ ...manifest, unexpected: true })).toThrow();
    expect(() => validateReleaseManifest({
      ...manifest,
      botImage: `ghcr.io/other-owner/maerchen-bot@${baseEnvironment.BOT_IMAGE_DIGEST}`
    }, { botImage: baseEnvironment.BOT_IMAGE })).toThrow();
    expect(() => validateReleaseManifest({ ...manifest, schemaVersion: 2 })).toThrow(/unsupported schema version/);
    expect(() => validateReleaseManifest({ ...manifest, schemaVersion: null })).toThrow(/unsupported schema version/);
    expect(() => validateReleaseManifest({ ...manifest, schemaVersion: '1' })).toThrow(/unsupported schema version/);
  });

  it('validates the stored manifest through the same CLI mode used by the release workflow', () => {
    const directory = createTemporaryDirectory();
    const outputPath = join(directory, 'release-manifest.json');

    execFileSync(process.execPath, [scriptPath], {
      cwd: directory,
      env: { ...baseEnvironment, RELEASE_MANIFEST_PATH: outputPath },
      stdio: 'pipe'
    });

    expect(() => execFileSync(process.execPath, [scriptPath, '--validate', outputPath], {
      cwd: directory,
      env: baseEnvironment,
      stdio: 'pipe'
    })).not.toThrow();
  });
});
