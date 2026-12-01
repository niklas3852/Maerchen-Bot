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

    expect(stages).toHaveLength(6);
    expect(stages.every((image) => image.includes('@sha256:'))).toBe(true);
    expect(botDockerfile).toContain('node:26.13.1-alpine3.24@sha256:');
    expect(botDockerfile).toContain('cgr.dev/chainguard/node@sha256:7433beeb774f19e8b435f7028d2ceac9866b66b1b19ca90c433f39c44a7f531f');
    expect(botDockerfile).toContain('COPY --from=production-dependencies --chown=10001:10001 /app/node_modules ./node_modules');
    expect(botDockerfile).toContain('USER 10001');
    expect(botDockerfile).toContain('COPY --from=build --chown=10001:10001 --chmod=0755 /app/config/ ./config/');
    expect(botDockerfile).toContain(
      'COPY --from=build --chown=10001:10001 --chmod=0444 /app/config/message_config.json ./config/message_config.json'
    );

    const runtimeSection = botDockerfile.split('AS runtime')[1];
    expect(runtimeSection).toBeDefined();
    expect(runtimeSection).not.toMatch(/^RUN\s/m);
    expect(runtimeSection).not.toMatch(/\bnpm\b/);
  });

  it('runs the portal test suite and both production-image builds in CI', () => {
    const workflow = repositoryFile('.github/workflows/ci.yml');

    expect(workflow).toContain('npm --prefix web ci');
    expect(workflow).toContain('npm --prefix web test');
    expect(workflow).toContain('docker/Dockerfile');
    expect(workflow).toContain('portal-api/Dockerfile');
  });

  it('keeps the documented one-time command compatible with the runtime entrypoint', () => {
    const readme = repositoryFile('README.md');

    expect(readme).toContain('docker compose --env-file config/.env.local run --rm bot dist/discord/clear-commands.js');
    expect(readme).not.toContain('run --rm bot node dist/discord/clear-commands.js');
  });
});
