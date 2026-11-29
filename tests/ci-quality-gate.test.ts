import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const repositoryFile = (fileName: string): string => readFileSync(resolve(process.cwd(), fileName), 'utf8');

describe('CI quality gate contract', () => {
  const workflow = repositoryFile('.github/workflows/ci.yml');

  it('validates pull requests and main changes without executing arbitrary branch pushes', () => {
    expect(workflow).toContain('pull_request:\n    branches:\n      - main');
    expect(workflow).toContain('push:\n    branches:\n      - main');
    expect(workflow).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(workflow).toContain('timeout-minutes: 12');
    expect(workflow).toContain('timeout-minutes: 15');
  });

  it('keeps validation secretless and pins every external action to an immutable SHA', () => {
    const actionReferences = [...workflow.matchAll(/^\s*(?:-\s+)?uses: ([^\s]+)/gm)].map((match) => match[1]);

    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(2);
    expect(workflow).not.toMatch(/\bsecrets\./i);
    expect(workflow).not.toContain('pull_request_target');
    expect(actionReferences.length).toBeGreaterThanOrEqual(8);
    expect(actionReferences.every((reference) => /@[a-f0-9]{40}$/.test(reference))).toBe(true);
  });

  it('requires compose validation, a non-root runtime smoke test, SBOMs, and vulnerability scans', () => {
    const permissionsSmokeTest = repositoryFile('scripts/verify-bot-runtime-permissions.sh');

    expect(workflow).toContain('docker compose config -q');
    expect(workflow).toContain('sh scripts/verify-bot-runtime-permissions.sh');
    expect(workflow).toContain('anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56');
    expect(workflow).toContain('anchore/scan-action@11983a512817154c80a9db660c1a184be7513ed6');
    expect(workflow).toContain('severity-cutoff: high');
    expect(permissionsSmokeTest).toContain('process.getuid() !== expectedUserId');
    expect(permissionsSmokeTest).toContain('JSON.parse(readFileSync(configFile, "utf8"))');
    expect(permissionsSmokeTest).toContain('--read-only');
  });
});
