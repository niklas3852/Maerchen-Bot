import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const repositoryFile = (fileName: string): string => readFileSync(resolve(process.cwd(), fileName), 'utf8');

describe('immutable release pipeline contract', () => {
  const workflow = repositoryFile('.github/workflows/publish-release.yml');

  it('only publishes after successful trusted main CI and serializes releases', () => {
    expect(workflow).toContain('workflow_run:');
    expect(workflow).toContain('- CI quality gate');
    expect(workflow).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(workflow).toContain("github.event.workflow_run.event == 'push'");
    expect(workflow).toContain("github.event.workflow_run.head_branch == 'main'");
    expect(workflow).toContain('github.event.workflow_run.head_repository.full_name == github.repository');
    expect(workflow).toContain('group: immutable-release');
    expect(workflow).toContain('queue: max');
    expect(workflow).toContain('cancel-in-progress: false');
  });

  it('uses only narrowly scoped workflow permissions and immutable action revisions', () => {
    const actionReferences = [...workflow.matchAll(/^\s*(?:-\s+)?uses: ([^\s]+)/gm)].map((match) => match[1]);

    expect(workflow).toContain('permissions: {}');
    expect(workflow).toContain('contents: write');
    expect(workflow).toContain('deployments: write');
    expect(workflow).toContain('packages: write');
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('docker/login-action@dbcb813823bdd20940b903addbd779551569679f');
    expect(workflow).not.toContain('pull_request_target');
    expect(workflow).not.toMatch(/\bsecrets\./i);
    expect(actionReferences.every((reference) => /@[a-f0-9]{40}$/.test(reference))).toBe(true);
  });

  it('reuses an existing release before publishing only SHA-tagged images and digest-only release records', () => {
    expect(workflow).toContain('Reuse an existing immutable manifest before building');
    expect(workflow).toContain('scripts/create-release-manifest.mjs --validate');
    expect(workflow).toContain("steps.existing_release.outputs.exists != 'true'");
    expect(workflow).toContain('--draft=false');
    expect(workflow).toContain('--cleanup-tag');
    expect(workflow).toContain('Existing release is missing its immutable manifest; refusing to replace it.');
    expect(workflow).toContain('ghcr.io/niklas3852/maerchen-bot');
    expect(workflow).toContain('ghcr.io/niklas3852/maerchen-portal');
    expect(workflow).toContain('tags: ${{ env.BOT_IMAGE }}:${{ env.RELEASE_SHA }}');
    expect(workflow).toContain('tags: ${{ env.PORTAL_IMAGE }}:${{ env.RELEASE_SHA }}');
    expect(workflow).toContain('node scripts/create-release-manifest.mjs');
    expect(workflow).toContain('release-manifest.json');
    expect(workflow).not.toContain(':latest');
  });

  it('records a truthful pending deployment and defers destructive cleanup until it is state-aware', () => {
    expect(workflow).toContain("state: 'pending'");
    expect(workflow).toContain('production remains unchanged until the Phase 3 pull-based agent runs');
    expect(workflow).toContain('Report untagged package versions without deleting them');
    expect(workflow).toContain('select((.metadata.container.tags // []) | length == 0)');
    expect(workflow).not.toContain('packages/container/${package}/versions/${version_id}');
    expect(workflow).not.toContain('--method DELETE');
  });
});
