import { describe, expect, it } from 'vitest';

import { SubmissionRepository } from '../src/db/repository.js';
import type { Database } from '../src/db/database.js';
import type { Submission } from '../src/domain/submission.js';
import { baselineSubmission } from './fixtures/submission.js';

type Query = { sql: string; values: unknown[] | undefined };

function row(status: Submission['status']) {
  return {
    id: baselineSubmission.id,
    reference: baselineSubmission.reference,
    guild_id: baselineSubmission.guildId,
    author_id: baselineSubmission.authorId,
    author_tag: baselineSubmission.authorTag,
    origin: baselineSubmission.origin,
    title: baselineSubmission.title,
    embed_color: baselineSubmission.embedColor,
    status,
    draft_stage: baselineSubmission.draftStage,
    review_version: 3,
    moderation_message_id: null,
    public_message_id: null,
    reviewed_by: null,
    reviewed_at: null,
    created_at: baselineSubmission.createdAt,
    updated_at: baselineSubmission.updatedAt
  };
}

function repositoryForDecision(decision: 'APPROVED' | 'REJECTED') {
  const queries: Query[] = [];
  const database = {
    transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> }) => Promise<T>) =>
      operation({
        query: async (sql, values) => {
          queries.push({ sql, values });
          if (sql.startsWith('SELECT id, reference')) return { rows: [row('IN_REVIEW')], rowCount: 1 };
          if (sql.startsWith('UPDATE submissions SET status')) return { rows: [row(decision)], rowCount: 1 };
          return { rows: [], rowCount: 1 };
        }
      })
  } as unknown as Database;

  return { repository: new SubmissionRepository(database), queries };
}

describe('Moderationsentscheidung-Vertrag', () => {
  it.each([
    { approved: true, target: 'APPROVED', job: 'PUBLISH_SUBMISSION', key: 'publish:' },
    { approved: false, target: 'REJECTED', job: 'NOTIFY_REJECTION', key: 'rejection-notice:' }
  ] as const)('schreibt $target und die passende Outbox-Aufgabe', async ({ approved, target, job, key }) => {
    const { repository, queries } = repositoryForDecision(target);

    const result = await repository.decide({
      submissionId: baselineSubmission.id,
      expectedReviewVersion: 3,
      approved,
      moderatorId: '444444444444444444',
      moderatorTag: 'Moderatorin'
    });

    expect(result.kind).toBe('applied');
    expect(queries.some((query) => query.sql.includes("UPDATE submissions SET status = $1::submission_status") && query.values?.[0] === target)).toBe(true);
    const outbox = queries.find((query) => query.sql.startsWith('INSERT INTO outbox_jobs'));
    expect(outbox?.values?.[1]).toBe(job);
    expect(outbox?.values?.[3]).toBe(key + baselineSubmission.id);
    expect(queries.some((query) => query.sql.startsWith('INSERT INTO review_decisions'))).toBe(true);
    expect(queries.some((query) => query.sql.startsWith('INSERT INTO audit_events'))).toBe(true);
  });
});
