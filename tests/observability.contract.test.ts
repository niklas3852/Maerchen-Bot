import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Phase-4-Observability-Vertrag', () => {
  it('persistiert Betriebswarnungen über die Outbox und liefert sie per Administrator-DM aus', () => {
    expect(source('src/db/migrations.ts')).toContain('013_durable_admin_notifications');
    expect(source('src/db/migrations.ts')).toContain("'NOTIFY_ADMIN'");
    expect(source('src/db/repository.ts')).toContain('enqueueAdminNotification');
    expect(source('src/modules/publication/worker.ts')).toContain("job.type === 'NOTIFY_ADMIN'");
    expect(source('src/modules/publication/worker.ts')).toContain('notifyAdministrator');
    expect(source('src/ops/notify-admin.ts')).toContain('enqueueAdminNotification');
  });

  it('installs a fail-closed root watchdog without destructive recovery actions', () => {
    const watchdog = source('ops/runtime-watchdog/runtime_watchdog.py');
    const installer = source('ops/release-agent/install-release-agent.sh');
    const service = source('ops/runtime-watchdog/maerchen-runtime-watchdog.service');
    expect(watchdog).toContain('APPLICATION_SERVICES');
    expect(watchdog).toContain('"--no-build"');
    expect(watchdog).toContain('"--pull", "never"');
    expect(watchdog).toContain('"bot", "dist/ops/notify-admin.js"');
    expect(watchdog).not.toContain('"bot", "node", "dist/ops/notify-admin.js"');
    expect(watchdog).not.toContain('volume rm');
    expect(watchdog).not.toContain('system prune');
    expect(installer).toContain('enable-watchdog');
    expect(service).toContain('User=root');
    expect(service).toContain('ProtectSystem=strict');
    expect(statSync(resolve(process.cwd(), 'ops/runtime-watchdog/runtime_watchdog.py')).mode & 0o111).not.toBe(0);
  });

  it('keeps the public availability check independent from production SSH', () => {
    const workflow = source('.github/workflows/external-availability.yml');
    expect(workflow).toContain('OPERATIONS_WEBHOOK_URL');
    expect(workflow).toContain('https://adventsspecial.de/');
    expect(workflow).toContain('ADVENTSSPECIAL_AVAILABILITY');
    expect(workflow).not.toContain('ssh');
  });
});
