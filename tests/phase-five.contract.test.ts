import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Phase-5 drill and runbook contract', () => {
  it('offers a non-mutating rollback drill and retains the known-release gate', () => {
    const agent = source('ops/release-agent/release_agent.py');
    expect(agent).toContain('validated manual rollback target');
    expect(agent).toContain('if dry_run:');
    expect(agent).toContain('Requested rollback target is not a known healthy release');
  });
  it('restores checkpoints only into a disposable container', () => {
    const drill = source('ops/drills/verify_restore.py');
    expect(drill).toContain("'docker', 'run', '-d', '--rm'");
    expect(drill).toContain("'docker', 'rm', '-f', name");
    expect(drill).toContain('BACKUP_DIRECTORY');
    expect(drill).toContain("'CREATE ROLE maerchen NOLOGIN'");
    expect(drill).toContain("'ON_ERROR_STOP=1'");
    expect(drill).not.toContain('docker compose');
    expect(statSync(resolve(process.cwd(), 'ops/drills/verify_restore.py')).mode & 0o111).not.toBe(0);
  });
  it('documents short safe procedures for rollback, restore and notification fallback', () => {
    const runbook = source('docs/OPERATIONS_RUNBOOK.md');
    expect(runbook).toContain('Rollback-Drill');
    expect(runbook).toContain('Datenbank-Restore-Drill');
    expect(runbook).toContain('OPERATIONS_WEBHOOK_URL');
  });
});
