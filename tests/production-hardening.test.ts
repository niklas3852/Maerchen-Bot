import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const repositoryFile = (fileName: string): string => readFileSync(resolve(process.cwd(), fileName), 'utf8');

describe('production hardening contract', () => {
  it('uses immutable image digests for every externally pulled production image', () => {
    const compose = repositoryFile('compose.yaml');
    const imageReferences = [...compose.matchAll(/^\s*image:\s*(\S+)\s*$/gm)].map((match) => match[1]);

    expect(imageReferences).toHaveLength(4);
    expect(imageReferences).toEqual(expect.arrayContaining([
      expect.stringMatching(/^postgres:19\.0@sha256:[a-f0-9]{64}$/),
      expect.stringMatching(/^clamav\/clamav:1\.5\.5-debian@sha256:[a-f0-9]{64}$/),
      expect.stringMatching(/^caddy:2\.10\.0-alpine@sha256:[a-f0-9]{64}$/),
      expect.stringMatching(/^pgsty\/silo@sha256:[a-f0-9]{64}$/)
    ]));
  });

  it('pins every build stage and keeps the bot configuration readable by its unprivileged user', () => {
    const botDockerfile = repositoryFile('docker/Dockerfile');
    const portalDockerfile = repositoryFile('portal-api/Dockerfile');
    const stages = [...`${botDockerfile}\n${portalDockerfile}`.matchAll(/^FROM\s+(\S+)/gm)].map((match) => match[1]);

    expect(stages).toHaveLength(5);
    expect(stages.every((image) => image.includes('@sha256:'))).toBe(true);
    expect(botDockerfile).toContain('node:26.13.1-bookworm-slim@sha256:');
    expect(botDockerfile).toContain('install -d --mode=0755 --owner=bot --group=bot /app/config');
    expect(botDockerfile).toContain(
      'COPY --from=build --chown=10001:10001 --chmod=0444 /app/config/message_config.json ./config/message_config.json'
    );
  });

  it('runs the portal test suite and both production-image builds in CI', () => {
    const workflow = repositoryFile('.github/workflows/ci.yml');

    expect(workflow).toContain('npm --prefix web ci');
    expect(workflow).toContain('npm --prefix web test');
    expect(workflow).toContain('docker/Dockerfile');
    expect(workflow).toContain('portal-api/Dockerfile');
  });
});
