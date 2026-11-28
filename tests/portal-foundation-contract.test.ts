import { describe, expect, it } from 'vitest';

import type { Database } from '../src/db/database.js';
import { SubmissionRepository } from '../src/db/repository.js';
import { baselineSubmission } from './fixtures/submission.js';

function submissionRow() {
  return {
    id: baselineSubmission.id,
    reference: baselineSubmission.reference,
    guild_id: baselineSubmission.guildId,
    author_id: baselineSubmission.authorId,
    author_tag: baselineSubmission.authorTag,
    origin: 'DISCORD_DM',
    title: baselineSubmission.title,
    status: 'DRAFT',
    draft_stage: 'CONTENT',
    review_version: baselineSubmission.reviewVersion,
    moderation_message_id: null,
    public_message_id: null,
    reviewed_by: null,
    reviewed_at: null,
    created_at: baselineSubmission.createdAt,
    updated_at: baselineSubmission.updatedAt
  };
}

describe('Portal-Datenvertrag', () => {
  it('hält den privaten Discord-DM-Einstieg von Web-Entwürfen getrennt', async () => {
    const calls: string[] = [];
    const database = {
      pool: {
        query: async (sql: string) => {
          calls.push(sql);
          return { rows: [submissionRow()], rowCount: 1 };
        }
      }
    } as unknown as Database;

    const draft = await new SubmissionRepository(database).getOpenDraft(baselineSubmission.authorId);

    expect(calls[0]).toContain("origin = 'DISCORD_DM'");
    expect(draft).toMatchObject({ id: baselineSubmission.id, origin: 'DISCORD_DM' });
  });

  it('legt für den Legacy-DM-Einstieg einen Discord-Entwurf ohne globalen Unique-Upsert an', async () => {
    const calls: Array<{ sql: string; values: unknown[] | undefined }> = [];
    const database = {
      transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> }) => Promise<T>) =>
        operation({
          query: async (sql, values) => {
            calls.push({ sql, values });
            if (sql.startsWith('SELECT ') && sql.includes("origin = 'DISCORD_DM'")) {
              return { rows: [], rowCount: 0 };
            }
            if (sql.startsWith('INSERT INTO submissions')) {
              return { rows: [submissionRow()], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          }
        })
    } as unknown as Database;

    const draft = await new SubmissionRepository(database).createDraft({
      guildId: baselineSubmission.guildId,
      authorId: baselineSubmission.authorId,
      authorTag: baselineSubmission.authorTag,
      dailyLimit: 5,
      dailyLimitBypassUserIds: [baselineSubmission.authorId]
    });

    const insert = calls.find((call) => call.sql.startsWith('INSERT INTO submissions'));
    expect(insert?.sql).toContain("'DISCORD_DM'");
    expect(insert?.sql).not.toContain('ON CONFLICT');
    expect(draft.origin).toBe('DISCORD_DM');
  });
});
