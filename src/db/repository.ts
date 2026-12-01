import { randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

import type { Submission, SubmissionAttachment, SubmissionDetail, SubmissionPart } from '../domain/submission.js';
import type { DraftStage, JobType, SubmissionOrigin, SubmissionStatus } from '../domain/submission.js';
import { Database } from './database.js';

type SubmissionRow = {
  id: string;
  reference: string;
  guild_id: string;
  author_id: string;
  author_tag: string;
  origin: string;
  title: string | null;
  embed_color: string;
  status: string;
  draft_stage: string;
  review_version: number;
  moderation_message_id: string | null;
  public_message_id: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

type PartRow = {
  id: string;
  submission_id: string;
  discord_message_id: string;
  origin: string;
  source_id: string;
  content: string;
  ordinal: number;
  created_at: Date;
};

type AttachmentRow = {
  id: string;
  submission_id: string;
  source_message_id: string;
  origin: string;
  source_id: string;
  original_name: string;
  safe_name: string;
  declared_mime: string | null;
  detected_mime: string;
  size_bytes: string;
  sha256: string;
  storage_key: string;
  scan_status: 'CLEAN';
  ordinal: number;
  created_at: Date;
};

type OutboxRow = {
  id: string;
  type: JobType;
  submission_id: string | null;
  attempts: number;
  payload: Record<string, unknown>;
};

export interface ClaimedJob {
  id: string;
  type: JobType;
  submissionId: string | null;
  attempts: number;
  payload: Record<string, unknown>;
}

export interface PurgeCandidate {
  submissionId: string;
  storageKeys: string[];
}

export interface ExpiredPortalUpload {
  id: string;
  storageKey: string;
}

export type DecisionResult =
  | { kind: 'applied'; submission: Submission }
  | { kind: 'stale' };

const submissionColumns = [
  'id',
  'reference',
  'guild_id',
  'author_id',
  'author_tag',
  'origin',
  'title',
  'embed_color',
  'status',
  'draft_stage',
  'review_version',
  'moderation_message_id',
  'public_message_id',
  'reviewed_by',
  'reviewed_at',
  'created_at',
  'updated_at'
].join(', ');

export const maximumOutboxJobAttempts = 8;

export type AdminNotification = {
  event: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  dedupeKey: string;
};

function submissionFromRow(row: SubmissionRow): Submission {
  return {
    id: row.id,
    reference: row.reference,
    guildId: row.guild_id,
    authorId: row.author_id,
    authorTag: row.author_tag,
    origin: row.origin as SubmissionOrigin,
    title: row.title,
    embedColor: row.embed_color,
    status: row.status as SubmissionStatus,
    draftStage: row.draft_stage as DraftStage,
    reviewVersion: row.review_version,
    moderationMessageId: row.moderation_message_id,
    publicMessageId: row.public_message_id,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function partFromRow(row: PartRow): SubmissionPart {
  return {
    id: row.id,
    submissionId: row.submission_id,
    discordMessageId: row.discord_message_id,
    origin: row.origin as SubmissionOrigin,
    sourceId: row.source_id,
    content: row.content,
    ordinal: row.ordinal,
    createdAt: row.created_at
  };
}

function attachmentFromRow(row: AttachmentRow): SubmissionAttachment {
  return {
    id: row.id,
    submissionId: row.submission_id,
    sourceMessageId: row.source_message_id,
    origin: row.origin as SubmissionOrigin,
    sourceId: row.source_id,
    originalName: row.original_name,
    safeName: row.safe_name,
    declaredMime: row.declared_mime,
    detectedMime: row.detected_mime,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    storageKey: row.storage_key,
    scanStatus: row.scan_status,
    ordinal: row.ordinal,
    createdAt: row.created_at
  };
}

/** Data access used only after a portal submission has entered the moderation flow. */
export class SubmissionRepository {
  constructor(private readonly database: Database) {}

  async getDetail(submissionId: string): Promise<SubmissionDetail | null> {
    const submission = await this.database.pool.query<SubmissionRow>(
      'SELECT ' + submissionColumns + ' FROM submissions WHERE id = $1',
      [submissionId]
    );
    if (submission.rowCount !== 1) {
      return null;
    }

    const [parts, attachments] = await Promise.all([
      this.database.pool.query<PartRow>(
        'SELECT id, submission_id, discord_message_id, origin, source_id, content, ordinal, created_at FROM submission_parts WHERE submission_id = $1 ORDER BY ordinal',
        [submissionId]
      ),
      this.database.pool.query<AttachmentRow>(
        'SELECT id, submission_id, source_message_id, origin, source_id, original_name, safe_name, declared_mime, detected_mime, size_bytes, sha256, storage_key, scan_status, ordinal, created_at FROM attachments WHERE submission_id = $1 ORDER BY ordinal',
        [submissionId]
      )
    ]);

    return {
      ...submissionFromRow(submission.rows[0]!),
      parts: parts.rows.map(partFromRow),
      attachments: attachments.rows.map(attachmentFromRow)
    };
  }

  async recordModerationMessage(submissionId: string, messageId: string): Promise<void> {
    await this.database.pool.query(
      "UPDATE submissions SET moderation_message_id = $1, updated_at = NOW() WHERE id = $2 AND moderation_message_id IS NULL",
      [messageId, submissionId]
    );
  }

  async decide(input: {
    submissionId: string;
    expectedReviewVersion: number;
    approved: boolean;
    moderatorId: string;
    moderatorTag: string;
  }): Promise<DecisionResult> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<SubmissionRow>(
        'SELECT ' + submissionColumns + ' FROM submissions WHERE id = $1 FOR UPDATE',
        [input.submissionId]
      );
      const current = locked.rows[0];
      if (!current || current.status !== 'IN_REVIEW' || current.review_version !== input.expectedReviewVersion) {
        return { kind: 'stale' };
      }

      const action = input.approved ? 'APPROVE' : 'REJECT';
      const targetStatus = input.approved ? 'APPROVED' : 'REJECTED';
      const changed = await client.query<SubmissionRow>(
        "UPDATE submissions SET status = $1::submission_status, reviewed_by = $2, reviewed_at = NOW(), review_version = review_version + 1, updated_at = NOW() WHERE id = $3 RETURNING " + submissionColumns,
        [targetStatus, input.moderatorId, input.submissionId]
      );
      const submission = submissionFromRow(changed.rows[0]!);

      await client.query(
        'INSERT INTO review_decisions (id, submission_id, action, moderator_id, moderator_tag, review_version) VALUES ($1, $2, $3, $4, $5, $6)',
        [randomUUID(), input.submissionId, action, input.moderatorId, input.moderatorTag, input.expectedReviewVersion]
      );
      await this.enqueue(
        client,
        input.submissionId,
        input.approved ? 'PUBLISH_SUBMISSION' : 'NOTIFY_REJECTION',
        (input.approved ? 'publish:' : 'rejection-notice:') + input.submissionId,
        {}
      );
      await this.audit(client, input.submissionId, 'MODERATOR', input.moderatorId, input.approved ? 'APPROVED' : 'REJECTED', {
        reviewVersion: input.expectedReviewVersion
      });
      return { kind: 'applied', submission };
    });
  }

  async markPublishing(submissionId: string): Promise<Submission | null> {
    const result = await this.database.pool.query<SubmissionRow>(
      "UPDATE submissions SET status = 'PUBLISHING', updated_at = NOW() WHERE id = $1 AND status = 'APPROVED' AND public_message_id IS NULL RETURNING " + submissionColumns,
      [submissionId]
    );
    return result.rowCount === 1 ? submissionFromRow(result.rows[0]!) : null;
  }

  async markPublished(submissionId: string, publicMessageId: string): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query(
        "UPDATE submissions SET status = 'PUBLISHED', public_message_id = $1, updated_at = NOW() WHERE id = $2 AND status IN ('APPROVED', 'PUBLISHING')",
        [publicMessageId, submissionId]
      );
      await this.audit(client, submissionId, 'SYSTEM', null, 'PUBLISHED', { publicMessageId });
    });
  }

  async markPublicationFailure(submissionId: string, error: string): Promise<void> {
    await this.database.pool.query(
      "UPDATE submissions SET status = 'PUBLISH_FAILED', updated_at = NOW() WHERE id = $1 AND status = 'PUBLISHING'",
      [submissionId]
    );
    await this.database.pool.query(
      'INSERT INTO audit_events (id, submission_id, actor_type, event_type, metadata) VALUES ($1, $2, $3, $4, $5::jsonb)',
      [randomUUID(), submissionId, 'SYSTEM', 'PUBLICATION_FAILED', JSON.stringify({ error: error.slice(0, 400) })]
    );
  }

  async claimNextJob(workerId: string): Promise<ClaimedJob | null> {
    const result = await this.database.pool.query<OutboxRow>(
      "WITH candidate AS (SELECT id FROM outbox_jobs WHERE status IN ('PENDING', 'RETRY') AND run_at <= NOW() AND (locked_until IS NULL OR locked_until < NOW()) ORDER BY run_at, created_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE outbox_jobs AS jobs SET status = 'PROCESSING', locked_by = $1, locked_until = NOW() + INTERVAL '5 minutes', attempts = attempts + 1, updated_at = NOW() FROM candidate WHERE jobs.id = candidate.id RETURNING jobs.id, jobs.type, jobs.submission_id, jobs.attempts, jobs.payload",
      [workerId]
    );
    if (result.rowCount !== 1) {
      return null;
    }
    const row = result.rows[0]!;
    return { id: row.id, type: row.type, submissionId: row.submission_id, attempts: row.attempts, payload: row.payload };
  }

  async completeJob(jobId: string): Promise<void> {
    await this.database.pool.query(
      "UPDATE outbox_jobs SET status = 'COMPLETED', locked_by = NULL, locked_until = NULL, updated_at = NOW() WHERE id = $1",
      [jobId]
    );
  }

  /**
   * Persist an operations notification before Discord delivery.  This is kept
   * separate from a submission so host-side monitors can report safely even
   * when no user submission exists.
   */
  async enqueueAdminNotification(notification: AdminNotification): Promise<void> {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(notification.event)) {
      throw new Error('admin notification event is invalid');
    }
    if (!['INFO', 'WARNING', 'CRITICAL'].includes(notification.severity)) {
      throw new Error('admin notification severity is invalid');
    }
    if (!notification.dedupeKey || notification.dedupeKey.length > 180 || notification.message.length > 1_800) {
      throw new Error('admin notification payload is invalid');
    }
    await this.database.pool.query(
      "INSERT INTO outbox_jobs (id, type, submission_id, dedupe_key, payload) VALUES ($1, 'NOTIFY_ADMIN', NULL, $2, $3::jsonb) ON CONFLICT (dedupe_key) DO NOTHING",
      [randomUUID(), notification.dedupeKey, JSON.stringify({ event: notification.event, severity: notification.severity, message: notification.message })]
    );
  }

  async failJob(job: ClaimedJob, error: string): Promise<'RETRY' | 'DEAD'> {
    const delaySeconds = Math.min(3600, Math.max(5, 2 ** Math.min(job.attempts, 10)));
    const status = job.attempts >= maximumOutboxJobAttempts ? 'DEAD' : 'RETRY';
    await this.database.transaction(async (client) => {
      const updated = await client.query(
        "UPDATE outbox_jobs SET status = $1::outbox_status, locked_by = NULL, locked_until = NULL, run_at = CASE WHEN $1 = 'RETRY' THEN NOW() + ($2 * INTERVAL '1 second') ELSE run_at END, last_error = $3, updated_at = NOW() WHERE id = $4 AND status = 'PROCESSING'",
        [status, delaySeconds, error.slice(0, 1_000), job.id]
      );
      if (updated.rowCount !== 1 || status !== 'DEAD' || job.type !== 'PUBLISH_SUBMISSION' || !job.submissionId) {
        return;
      }
      await client.query(
        "UPDATE submissions SET status = 'PUBLISH_FAILED', updated_at = NOW() WHERE id = $1 AND status = 'PUBLISHING'",
        [job.submissionId]
      );
      await this.audit(client, job.submissionId, 'SYSTEM', null, 'PUBLICATION_FAILED', { error: error.slice(0, 400) });
    });
    return status;
  }

  async recoverAbandonedJobs(): Promise<number> {
    const result = await this.database.pool.query(
      "UPDATE outbox_jobs SET status = 'RETRY', locked_by = NULL, locked_until = NULL, run_at = NOW(), updated_at = NOW() WHERE status = 'PROCESSING' AND locked_until < NOW()"
    );
    return result.rowCount ?? 0;
  }

  async heartbeat(workerId: string): Promise<void> {
    await this.database.pool.query(
      'INSERT INTO worker_heartbeats (worker_id, observed_at) VALUES ($1, NOW()) ON CONFLICT (worker_id) DO UPDATE SET observed_at = EXCLUDED.observed_at',
      [workerId]
    );
  }

  async expireDrafts(hours: number): Promise<number> {
    const result = await this.database.pool.query(
      "UPDATE submissions SET status = 'EXPIRED', updated_at = NOW() WHERE status = 'DRAFT' AND created_at < NOW() - ($1 * INTERVAL '1 hour')",
      [hours]
    );
    return result.rowCount ?? 0;
  }

  async listPurgeCandidates(input: { expiredRetentionDays: number; rejectedRetentionDays: number; limit: number }): Promise<PurgeCandidate[]> {
    const result = await this.database.pool.query<{ id: string; storage_keys: string[] | null }>(
      "SELECT submissions.id, COALESCE(array_agg(attachments.storage_key) FILTER (WHERE attachments.storage_key IS NOT NULL), ARRAY[]::text[]) AS storage_keys FROM submissions LEFT JOIN attachments ON attachments.submission_id = submissions.id WHERE submissions.content_purged_at IS NULL AND ((submissions.status = 'EXPIRED' AND submissions.updated_at < NOW() - ($1 * INTERVAL '1 day')) OR (submissions.status = 'REJECTED' AND submissions.reviewed_at < NOW() - ($2 * INTERVAL '1 day'))) GROUP BY submissions.id ORDER BY submissions.id LIMIT $3",
      [input.expiredRetentionDays, input.rejectedRetentionDays, input.limit]
    );
    return result.rows.map((row) => ({ submissionId: row.id, storageKeys: row.storage_keys ?? [] }));
  }

  async getCancelledPurgeCandidate(submissionId: string): Promise<PurgeCandidate | null> {
    const result = await this.database.pool.query<{ storage_keys: string[] | null }>(
      "SELECT COALESCE(array_agg(attachments.storage_key) FILTER (WHERE attachments.storage_key IS NOT NULL), ARRAY[]::text[]) AS storage_keys FROM submissions LEFT JOIN attachments ON attachments.submission_id = submissions.id WHERE submissions.id = $1 AND submissions.status = 'CANCELLED' AND submissions.content_purged_at IS NULL GROUP BY submissions.id",
      [submissionId]
    );
    return result.rowCount === 1 ? { submissionId, storageKeys: result.rows[0]!.storage_keys ?? [] } : null;
  }

  async listExpiredPortalUploads(limit: number): Promise<ExpiredPortalUpload[]> {
    const result = await this.database.pool.query<{ id: string; storage_key: string }>(
      'SELECT id, storage_key FROM portal_uploads WHERE attachment_id IS NULL AND expires_at < NOW() ORDER BY expires_at LIMIT $1',
      [limit]
    );
    return result.rows.map((row) => ({ id: row.id, storageKey: row.storage_key }));
  }

  async removeExpiredPortalUpload(id: string): Promise<void> {
    await this.database.pool.query('DELETE FROM portal_uploads WHERE id = $1 AND attachment_id IS NULL AND expires_at < NOW()', [id]);
  }

  async purgeExpiredPortalAuth(): Promise<{ sessions: number; attempts: number }> {
    const [sessions, attempts] = await Promise.all([
      this.database.pool.query('DELETE FROM web_sessions WHERE expires_at < NOW()'),
      this.database.pool.query('DELETE FROM oauth_login_attempts WHERE expires_at < NOW()')
    ]);
    return { sessions: sessions.rowCount ?? 0, attempts: attempts.rowCount ?? 0 };
  }

  async purgeSubmissionContent(submissionId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<{ status: string; content_purged_at: Date | null }>(
        'SELECT status, content_purged_at FROM submissions WHERE id = $1 FOR UPDATE',
        [submissionId]
      );
      const current = locked.rows[0];
      if (!current || current.content_purged_at || !['EXPIRED', 'REJECTED', 'CANCELLED'].includes(current.status)) {
        return false;
      }

      const attachments = await client.query<{ storage_key: string }>('SELECT storage_key FROM attachments WHERE submission_id = $1', [submissionId]);
      const storageKeys = attachments.rows.map((attachment) => attachment.storage_key);
      await client.query('DELETE FROM attachments WHERE submission_id = $1', [submissionId]);
      await client.query('DELETE FROM submission_parts WHERE submission_id = $1', [submissionId]);
      await client.query(
        'UPDATE submissions SET title = NULL, author_tag = $1, content_purged_at = NOW(), updated_at = NOW() WHERE id = $2',
        ['Gelöschte Einsendung', submissionId]
      );
      await this.audit(client, submissionId, 'SYSTEM', null, 'CONTENT_PURGED', {});
      if (storageKeys.length > 0) {
        await this.enqueue(client, submissionId, 'DELETE_STORAGE_OBJECTS', 'delete-storage:' + submissionId, { storageKeys });
      }
      return true;
    });
  }

  private async enqueue(client: PoolClient, submissionId: string, type: JobType, dedupeKey: string, payload: Record<string, unknown>): Promise<void> {
    await client.query(
      'INSERT INTO outbox_jobs (id, type, submission_id, dedupe_key, payload) VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT (dedupe_key) DO NOTHING',
      [randomUUID(), type, submissionId, dedupeKey, JSON.stringify(payload)]
    );
  }

  private async audit(
    client: PoolClient,
    submissionId: string,
    actorType: 'USER' | 'MODERATOR' | 'SYSTEM',
    actorId: string | null,
    eventType: string,
    metadata: Record<string, unknown>
  ): Promise<void> {
    await client.query(
      'INSERT INTO audit_events (id, submission_id, actor_type, actor_id, event_type, metadata) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
      [randomUUID(), submissionId, actorType, actorId, eventType, JSON.stringify(metadata)]
    );
  }
}
