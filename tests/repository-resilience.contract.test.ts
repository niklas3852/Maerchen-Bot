import { describe, expect, it, vi } from 'vitest';

import { maximumOutboxJobAttempts, SubmissionRepository } from '../src/db/repository.js';
import type { Database } from '../src/db/database.js';
import type { ClaimedJob } from '../src/db/repository.js';
import { baselineSubmission } from './fixtures/submission.js';

function publicationJob(attempts: number): ClaimedJob {
  return {
    id: 'job-1',
    type: 'PUBLISH_SUBMISSION',
    submissionId: baselineSubmission.id,
    attempts,
    payload: {}
  };
}

describe('Outbox- und Retention-Resilienz', () => {
  it('eskaliert dauerhaft fehlgeschlagene Veröffentlichungen dauerhaft zu DEAD', async () => {
    const queries: Array<{ sql: string; values?: unknown[] }> = [];
    const database = {
      transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rowCount: number; rows: unknown[] }> }) => Promise<T>) => operation({
        query: async (sql, values) => {
          queries.push({ sql, values });
          return { rowCount: 1, rows: [] };
        }
      })
    } as unknown as Database;
    const repository = new SubmissionRepository(database);

    const result = await repository.failJob(publicationJob(maximumOutboxJobAttempts), 'Discord outage');

    expect(result).toBe('DEAD');
    expect(queries[0]?.values?.[0]).toBe('DEAD');
    expect(queries.some((query) => query.sql.includes("status = 'PUBLISH_FAILED'"))).toBe(true);
    expect(queries.some((query) => query.sql.startsWith('INSERT INTO audit_events'))).toBe(true);
  });

  it('retries only abandoned PROCESSING jobs and never revives DEAD jobs at startup', async () => {
    const query = vi.fn(async () => ({ rowCount: 3, rows: [] }));
    const database = { pool: { query } } as unknown as Database;
    const repository = new SubmissionRepository(database);

    await expect(repository.recoverAbandonedJobs()).resolves.toBe(3);

    expect(query.mock.calls[0]?.[0]).toContain("status = 'PROCESSING' AND locked_until < NOW()");
    expect(query.mock.calls[0]?.[0]).not.toContain("status = 'DEAD'");
  });

  it('commits the metadata purge and durable storage-deletion job in one transaction', async () => {
    const queries: string[] = [];
    const database = {
      transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rowCount: number; rows: Array<Record<string, unknown>> }> }) => Promise<T>) => operation({
        query: async (sql) => {
          queries.push(sql);
          if (sql.startsWith('SELECT status')) return { rowCount: 1, rows: [{ status: 'EXPIRED', content_purged_at: null }] };
          if (sql.startsWith('SELECT storage_key')) return { rowCount: 1, rows: [{ storage_key: 'submissions/a/file.png' }] };
          return { rowCount: 1, rows: [] };
        }
      })
    } as unknown as Database;
    const repository = new SubmissionRepository(database);

    await expect(repository.purgeSubmissionContent(baselineSubmission.id)).resolves.toBe(true);

    const attachmentDelete = queries.findIndex((sql) => sql.startsWith('DELETE FROM attachments'));
    const purgeUpdate = queries.findIndex((sql) => sql.startsWith('UPDATE submissions SET title'));
    const storageOutbox = queries.findIndex((sql) => sql.startsWith('INSERT INTO outbox_jobs'));
    expect(attachmentDelete).toBeGreaterThan(-1);
    expect(purgeUpdate).toBeGreaterThan(attachmentDelete);
    expect(storageOutbox).toBeGreaterThan(purgeUpdate);
  });

  it('selects only unattached expired uploads and removes expired browser-auth records', async () => {
    const query = vi.fn(async () => ({ rowCount: 2, rows: [{ id: 'upload-1', storage_key: 'temporary/object' }] }));
    const database = { pool: { query } } as unknown as Database;
    const repository = new SubmissionRepository(database);

    await expect(repository.listExpiredPortalUploads(25)).resolves.toEqual([{ id: 'upload-1', storageKey: 'temporary/object' }]);
    await expect(repository.purgeExpiredPortalAuth()).resolves.toEqual({ sessions: 2, attempts: 2 });

    expect(query.mock.calls[0]?.[0]).toContain('attachment_id IS NULL AND expires_at < NOW()');
    expect(query.mock.calls.slice(1).map((call) => call[0])).toEqual([
      'DELETE FROM web_sessions WHERE expires_at < NOW()',
      'DELETE FROM oauth_login_attempts WHERE expires_at < NOW()'
    ]);
  });
});
