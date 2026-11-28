import { randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

import type { Submission, SubmissionAttachment, SubmissionDetail, SubmissionPart } from '../domain/submission.js';
import type { DraftStage, JobType, SubmissionOrigin, SubmissionStatus } from '../domain/submission.js';
import { formatMessage, messages } from '../config/messages.js';
import { ConflictError, UserFacingError } from '../domain/errors.js';
import { Database } from './database.js';

type SubmissionRow = {
  id: string;
  reference: string;
  guild_id: string;
  author_id: string;
  author_tag: string;
  origin: string;
  title: string | null;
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
  created_at: Date;
};

type OutboxRow = {
  id: string;
  type: JobType;
  submission_id: string;
  dedupe_key: string;
  attempts: number;
  payload: Record<string, unknown>;
};

export interface NewAttachment {
  sourceMessageId: string;
  originalName: string;
  safeName: string;
  declaredMime: string | null;
  detectedMime: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
}

export interface ClaimedJob {
  id: string;
  type: JobType;
  submissionId: string;
  attempts: number;
  payload: Record<string, unknown>;
}

export interface SubmissionHistoryPage {
  items: Submission[];
  total: number;
}

export interface DirectMessagePanel {
  authorId: string;
  messageId: string;
  submissionId: string | null;
}

export type DraftStartResult =
  | { kind: 'created'; submission: Submission }
  | { kind: 'existing'; submission: Submission };

export type AppendPartResult = 'stored' | 'already_processed';

export interface PurgeCandidate {
  submissionId: string;
  storageKeys: string[];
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

function submissionFromRow(row: SubmissionRow): Submission {
  return {
    id: row.id,
    reference: row.reference,
    guildId: row.guild_id,
    authorId: row.author_id,
    authorTag: row.author_tag,
    origin: row.origin as SubmissionOrigin,
    title: row.title,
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
    createdAt: row.created_at
  };
}

function reference(): string {
  const year = new Date().getUTCFullYear();
  return ['M', year, randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()].join('-');
}

export function bypassesDailySubmissionLimit(authorId: string, bypassUserIds: readonly string[]): boolean {
  return bypassUserIds.includes(authorId);
}

export class SubmissionRepository {
  constructor(private readonly database: Database) {}

  async createDraft(input: {
    guildId: string;
    authorId: string;
    authorTag: string;
    dailyLimit: number;
    dailyLimitBypassUserIds: readonly string[];
  }): Promise<Submission> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [input.authorId]);
      const existing = await client.query<SubmissionRow>(
        'SELECT ' + submissionColumns + " FROM submissions WHERE author_id = $1 AND origin = 'DISCORD_DM' AND status = 'DRAFT' ORDER BY created_at DESC LIMIT 1",
        [input.authorId]
      );
      if (existing.rowCount === 1) {
        return submissionFromRow(existing.rows[0]!);
      }

      if (!bypassesDailySubmissionLimit(input.authorId, input.dailyLimitBypassUserIds)) {
        const today = await client.query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM submissions WHERE author_id = $1 AND origin = 'DISCORD_DM' AND created_at >= date_trunc('day', NOW())",
          [input.authorId]
        );
        if (Number(today.rows[0]?.count ?? 0) >= input.dailyLimit) {
          throw new UserFacingError(messages.content.errors.dailyLimit);
        }
      }

      const created = await client.query<SubmissionRow>(
        "INSERT INTO submissions (id, reference, guild_id, author_id, author_tag, origin) VALUES ($1, $2, $3, $4, $5, 'DISCORD_DM') RETURNING " + submissionColumns,
        [randomUUID(), reference(), input.guildId, input.authorId, input.authorTag]
      );
      const submission = submissionFromRow(created.rows[0]!);
      await this.audit(client, submission.id, 'USER', input.authorId, 'DRAFT_CREATED', { reference: submission.reference });
      return submission;
    });
  }

  async createDraftWithInitialContent(input: {
    guildId: string;
    authorId: string;
    authorTag: string;
    title: string;
    content: string;
    interactionId: string;
    dailyLimit: number;
    dailyLimitBypassUserIds: readonly string[];
    maxCharacters: number;
  }): Promise<DraftStartResult> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [input.authorId]);
      if (input.content.length > input.maxCharacters) {
        throw new UserFacingError(messages.content.errors.submissionTooLong);
      }
      const existing = await client.query<SubmissionRow>(
        'SELECT ' + submissionColumns + " FROM submissions WHERE author_id = $1 AND origin = 'DISCORD_DM' AND status = 'DRAFT' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
        [input.authorId]
      );
      if (existing.rowCount === 1) {
        const current = submissionFromRow(existing.rows[0]!);
        if (current.draftStage !== 'TITLE') {
          return { kind: 'existing', submission: current };
        }

        const resumed = await client.query<SubmissionRow>(
          "UPDATE submissions SET title = $1, author_tag = $2, draft_stage = 'CONTENT', updated_at = NOW() WHERE id = $3 RETURNING " + submissionColumns,
          [input.title, input.authorTag, current.id]
        );
        const submission = submissionFromRow(resumed.rows[0]!);
        if (input.content) {
          await client.query(
            "INSERT INTO submission_parts (id, submission_id, discord_message_id, source_id, origin, content, ordinal) VALUES ($1, $2, $3, $3, 'DISCORD_DM', $4, 1) ON CONFLICT (discord_message_id) DO NOTHING",
            [randomUUID(), submission.id, input.interactionId, input.content]
          );
        }
        await this.audit(client, submission.id, 'USER', input.authorId, 'DRAFT_RESUMED', {
          hasText: Boolean(input.content)
        });
        return { kind: 'created', submission };
      }

      if (!bypassesDailySubmissionLimit(input.authorId, input.dailyLimitBypassUserIds)) {
        const today = await client.query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM submissions WHERE author_id = $1 AND origin = 'DISCORD_DM' AND created_at >= date_trunc('day', NOW())",
          [input.authorId]
        );
        if (Number(today.rows[0]?.count ?? 0) >= input.dailyLimit) {
          throw new UserFacingError(messages.content.errors.dailyLimit);
        }
      }

      const created = await client.query<SubmissionRow>(
        "INSERT INTO submissions (id, reference, guild_id, author_id, author_tag, title, draft_stage, origin) VALUES ($1, $2, $3, $4, $5, $6, 'CONTENT', 'DISCORD_DM') RETURNING " + submissionColumns,
        [randomUUID(), reference(), input.guildId, input.authorId, input.authorTag, input.title]
      );
      const submission = submissionFromRow(created.rows[0]!);
      await this.audit(client, submission.id, 'USER', input.authorId, 'DRAFT_CREATED', { reference: submission.reference });

      if (input.content) {
        await client.query(
          "INSERT INTO submission_parts (id, submission_id, discord_message_id, source_id, origin, content, ordinal) VALUES ($1, $2, $3, $3, 'DISCORD_DM', $4, 1)",
          [randomUUID(), submission.id, input.interactionId, input.content]
        );
        await this.audit(client, submission.id, 'USER', input.authorId, 'CONTENT_ADDED', {
          attachments: 0,
          hasText: true,
          source: 'initial_modal'
        });
      }

      return { kind: 'created', submission };
    });
  }

  async getOpenDraft(authorId: string): Promise<Submission | null> {
    const result = await this.database.pool.query<SubmissionRow>(
      'SELECT ' + submissionColumns + " FROM submissions WHERE author_id = $1 AND origin = 'DISCORD_DM' AND status = 'DRAFT' ORDER BY created_at DESC LIMIT 1",
      [authorId]
    );
    return result.rowCount === 1 ? submissionFromRow(result.rows[0]!) : null;
  }

  async getSubmissionForAuthor(submissionId: string, authorId: string): Promise<Submission | null> {
    const result = await this.database.pool.query<SubmissionRow>(
      'SELECT ' + submissionColumns + ' FROM submissions WHERE id = $1 AND author_id = $2',
      [submissionId, authorId]
    );
    return result.rowCount === 1 ? submissionFromRow(result.rows[0]!) : null;
  }

  async getDirectMessagePanel(authorId: string): Promise<DirectMessagePanel | null> {
    const result = await this.database.pool.query<{
      author_id: string;
      message_id: string;
      submission_id: string | null;
    }>(
      'SELECT author_id, message_id, submission_id FROM direct_message_panels WHERE author_id = $1',
      [authorId]
    );
    if (result.rowCount !== 1) {
      return null;
    }
    const row = result.rows[0]!;
    return { authorId: row.author_id, messageId: row.message_id, submissionId: row.submission_id };
  }

  async recordDirectMessagePanel(input: {
    authorId: string;
    messageId: string;
    submissionId: string | null;
  }): Promise<DirectMessagePanel | null> {
    return this.database.transaction(async (client) => {
      // The lock covers the select/upsert pair even if the bot is scaled to several replicas.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [input.authorId]);
      const previous = await client.query<{
        author_id: string;
        message_id: string;
        submission_id: string | null;
      }>('SELECT author_id, message_id, submission_id FROM direct_message_panels WHERE author_id = $1 FOR UPDATE', [input.authorId]);
      await client.query(
        'INSERT INTO direct_message_panels (author_id, message_id, submission_id) VALUES ($1, $2, $3) ON CONFLICT (author_id) DO UPDATE SET message_id = EXCLUDED.message_id, submission_id = EXCLUDED.submission_id, updated_at = NOW()',
        [input.authorId, input.messageId, input.submissionId]
      );
      const row = previous.rows[0];
      return row
        ? { authorId: row.author_id, messageId: row.message_id, submissionId: row.submission_id }
        : null;
    });
  }

  async clearDirectMessagePanel(authorId: string): Promise<DirectMessagePanel | null> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [authorId]);
      const result = await client.query<{
        author_id: string;
        message_id: string;
        submission_id: string | null;
      }>(
        'DELETE FROM direct_message_panels WHERE author_id = $1 RETURNING author_id, message_id, submission_id',
        [authorId]
      );
      if (result.rowCount !== 1) {
        return null;
      }
      const row = result.rows[0]!;
      return { authorId: row.author_id, messageId: row.message_id, submissionId: row.submission_id };
    });
  }

  async enforceDirectMessageRate(authorId: string, maximumPerMinute: number): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [authorId]);
      const recent = await client.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM dm_rate_events WHERE author_id = $1 AND created_at > NOW() - INTERVAL '1 minute'",
        [authorId]
      );
      if (Number(recent.rows[0]?.count ?? 0) >= maximumPerMinute) {
        throw new UserFacingError(messages.content.errors.messageRateLimit);
      }

      await client.query(
        'INSERT INTO dm_rate_events (id, author_id) VALUES ($1, $2)',
        [randomUUID(), authorId]
      );
    });
  }

  async listForAuthor(authorId: string, page: number, pageSize: number): Promise<SubmissionHistoryPage> {
    const safePage = Math.max(1, Math.floor(page));
    const offset = (safePage - 1) * pageSize;
    const [total, items] = await Promise.all([
      this.database.pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM submissions WHERE author_id = $1',
        [authorId]
      ),
      this.database.pool.query<SubmissionRow>(
        'SELECT ' + submissionColumns + ' FROM submissions WHERE author_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
        [authorId, pageSize, offset]
      )
    ]);

    return {
      total: Number(total.rows[0]?.count ?? 0),
      items: items.rows.map(submissionFromRow)
    };
  }

  async setTitle(submissionId: string, authorId: string, title: string): Promise<Submission> {
    const result = await this.database.pool.query<SubmissionRow>(
      "UPDATE submissions SET title = $1, draft_stage = 'CONTENT', updated_at = NOW() WHERE id = $2 AND author_id = $3 AND status = 'DRAFT' AND draft_stage = 'TITLE' RETURNING " + submissionColumns,
      [title, submissionId, authorId]
    );
    if (result.rowCount !== 1) {
      throw new ConflictError(messages.content.errors.draftUnexpectedState);
    }
    return submissionFromRow(result.rows[0]!);
  }

  async renameDraft(submissionId: string, authorId: string, title: string): Promise<Submission> {
    const result = await this.database.pool.query<SubmissionRow>(
      "UPDATE submissions SET title = $1, updated_at = NOW() WHERE id = $2 AND author_id = $3 AND status = 'DRAFT' AND draft_stage = 'CONTENT' RETURNING " + submissionColumns,
      [title, submissionId, authorId]
    );
    if (result.rowCount !== 1) {
      throw new ConflictError(messages.content.errors.draftNotOpen);
    }
    return submissionFromRow(result.rows[0]!);
  }

  async appendPart(
    submissionId: string,
    authorId: string,
    discordMessageId: string,
    content: string,
    attachments: NewAttachment[],
    maxCharacters: number,
    maxAttachments: number
  ): Promise<AppendPartResult> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<SubmissionRow>(
        "SELECT " + submissionColumns + " FROM submissions WHERE id = $1 AND author_id = $2 AND status = 'DRAFT' AND draft_stage = 'CONTENT' FOR UPDATE",
        [submissionId, authorId]
      );
      if (locked.rowCount !== 1) {
        throw new ConflictError(messages.content.errors.draftNotOpen);
      }

      const duplicate = await client.query<{ submission_id: string }>(
        'SELECT submission_id FROM submission_parts WHERE discord_message_id = $1',
        [discordMessageId]
      );
      if (duplicate.rowCount === 1) {
        if (duplicate.rows[0]!.submission_id === submissionId) {
          return 'already_processed';
        }
        throw new ConflictError(messages.content.errors.messageAlreadyAssigned);
      }

      const existing = await client.query<{ total: string; ordinal: number }>(
        "SELECT COALESCE(SUM(char_length(content)), 0)::text AS total, COALESCE(MAX(ordinal), 0) AS ordinal FROM submission_parts WHERE submission_id = $1",
        [submissionId]
      );
      const aggregate = existing.rows[0]!;
      if (Number(aggregate.total) + content.length > maxCharacters) {
        throw new UserFacingError(messages.content.errors.submissionTooLong);
      }

      const existingAttachments = await client.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM attachments WHERE submission_id = $1',
        [submissionId]
      );
      if (Number(existingAttachments.rows[0]?.count ?? 0) + attachments.length > maxAttachments) {
        throw new UserFacingError(formatMessage(messages.content.errors.tooManyAttachments, { maxFiles: maxAttachments }));
      }

      await client.query(
        "INSERT INTO submission_parts (id, submission_id, discord_message_id, source_id, origin, content, ordinal) VALUES ($1, $2, $3, $3, 'DISCORD_DM', $4, $5)",
        [randomUUID(), submissionId, discordMessageId, content, aggregate.ordinal + 1]
      );

      for (const attachment of attachments) {
        await client.query(
          "INSERT INTO attachments (id, submission_id, source_message_id, source_id, origin, original_name, safe_name, declared_mime, detected_mime, size_bytes, sha256, storage_key, scan_status) VALUES ($1, $2, $3, $3, 'DISCORD_DM', $4, $5, $6, $7, $8, $9, $10, 'CLEAN')",
          [
            randomUUID(),
            submissionId,
            attachment.sourceMessageId,
            attachment.originalName,
            attachment.safeName,
            attachment.declaredMime,
            attachment.detectedMime,
            attachment.sizeBytes,
            attachment.sha256,
            attachment.storageKey
          ]
        );
      }

      await client.query('UPDATE submissions SET updated_at = NOW() WHERE id = $1', [submissionId]);
      await this.audit(client, submissionId, 'USER', authorId, 'CONTENT_ADDED', {
        attachments: attachments.length,
        hasText: Boolean(content.trim())
      });
      return 'stored';
    });
  }

  async listEditableTextParts(submissionId: string, authorId: string): Promise<SubmissionPart[]> {
    const result = await this.database.pool.query<PartRow>(
      "SELECT parts.id, parts.submission_id, parts.discord_message_id, parts.origin, parts.source_id, parts.content, parts.ordinal, parts.created_at FROM submission_parts AS parts INNER JOIN submissions AS submissions ON submissions.id = parts.submission_id WHERE parts.submission_id = $1 AND submissions.author_id = $2 AND submissions.status = 'DRAFT' AND submissions.draft_stage = 'CONTENT' AND btrim(parts.content) <> '' ORDER BY parts.ordinal",
      [submissionId, authorId]
    );
    return result.rows.map(partFromRow);
  }

  async getEditableTextPart(authorId: string, partId: string): Promise<SubmissionPart | null> {
    const result = await this.database.pool.query<PartRow>(
      "SELECT parts.id, parts.submission_id, parts.discord_message_id, parts.origin, parts.source_id, parts.content, parts.ordinal, parts.created_at FROM submission_parts AS parts INNER JOIN submissions AS submissions ON submissions.id = parts.submission_id WHERE parts.id = $1 AND submissions.author_id = $2 AND submissions.status = 'DRAFT' AND submissions.draft_stage = 'CONTENT' AND btrim(parts.content) <> ''",
      [partId, authorId]
    );
    return result.rowCount === 1 ? partFromRow(result.rows[0]!) : null;
  }

  async updateTextPart(
    authorId: string,
    partId: string,
    content: string,
    maxCharacters: number
  ): Promise<void> {
    await this.database.transaction(async (client) => {
      const partResult = await client.query<PartRow>(
        "SELECT parts.id, parts.submission_id, parts.discord_message_id, parts.origin, parts.source_id, parts.content, parts.ordinal, parts.created_at FROM submission_parts AS parts INNER JOIN submissions AS submissions ON submissions.id = parts.submission_id WHERE parts.id = $1 AND submissions.author_id = $2 AND submissions.status = 'DRAFT' AND submissions.draft_stage = 'CONTENT' FOR UPDATE OF parts, submissions",
        [partId, authorId]
      );
      if (partResult.rowCount !== 1) {
        throw new ConflictError(messages.content.intake.textNoLongerEditable);
      }

      const part = partResult.rows[0]!;
      const totalResult = await client.query<{ total: string }>(
        "SELECT COALESCE(SUM(char_length(content)), 0)::text AS total FROM submission_parts WHERE submission_id = $1",
        [part.submission_id]
      );
      const newTotal = Number(totalResult.rows[0]?.total ?? 0) - part.content.length + content.length;
      if (newTotal > maxCharacters) {
        throw new UserFacingError(messages.content.errors.textWouldBeTooLong);
      }

      await client.query('UPDATE submission_parts SET content = $1 WHERE id = $2', [content, part.id]);
      await client.query('UPDATE submissions SET updated_at = NOW() WHERE id = $1', [part.submission_id]);
      await this.audit(client, part.submission_id, 'USER', authorId, 'TEXT_PART_UPDATED', {
        partId: part.id,
        characters: content.length
      });
    });
  }

  async cancelDraft(submissionId: string, authorId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<SubmissionRow>(
        'SELECT ' + submissionColumns + " FROM submissions WHERE id = $1 AND author_id = $2 FOR UPDATE",
        [submissionId, authorId]
      );
      const current = locked.rows[0];
      if (!current || current.status !== 'DRAFT') {
        return false;
      }

      await client.query(
        "UPDATE submissions SET status = 'CANCELLED', draft_stage = 'COMPLETE', updated_at = NOW() WHERE id = $1",
        [submissionId]
      );
      await this.enqueue(client, submissionId, 'PURGE_CANCELLED_CONTENT', 'cancelled-content:' + submissionId, {});
      await this.audit(client, submissionId, 'USER', authorId, 'DRAFT_CANCELLED', {});
      return true;
    });
  }

  async submitDraft(submissionId: string, authorId: string): Promise<Submission> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<SubmissionRow>(
        "SELECT " + submissionColumns + " FROM submissions WHERE id = $1 AND author_id = $2 FOR UPDATE",
        [submissionId, authorId]
      );
      const current = locked.rows[0];
      if (!current || current.status !== 'DRAFT' || current.draft_stage !== 'CONTENT' || !current.title) {
        throw new ConflictError(messages.content.errors.submissionCannotBeSent);
      }

      const material = await client.query<{ parts: string; attachments: string }>(
        'SELECT (SELECT COUNT(*)::text FROM submission_parts WHERE submission_id = $1) AS parts, (SELECT COUNT(*)::text FROM attachments WHERE submission_id = $1) AS attachments',
        [submissionId]
      );
      if (Number(material.rows[0]?.parts ?? 0) + Number(material.rows[0]?.attachments ?? 0) === 0) {
        throw new UserFacingError(messages.content.errors.submissionNeedsMaterial);
      }

      const transitioned = await client.query<SubmissionRow>(
        "UPDATE submissions SET status = 'IN_REVIEW', draft_stage = 'COMPLETE', review_version = review_version + 1, updated_at = NOW() WHERE id = $1 RETURNING " + submissionColumns,
        [submissionId]
      );
      const submission = submissionFromRow(transitioned.rows[0]!);
      await this.enqueue(client, submissionId, 'SEND_MODERATION_CARD', 'moderation-card:' + submissionId, {});
      await this.audit(client, submissionId, 'USER', authorId, 'SUBMITTED_FOR_REVIEW', { reference: submission.reference });
      return submission;
    });
  }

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
        'SELECT id, submission_id, source_message_id, origin, source_id, original_name, safe_name, declared_mime, detected_mime, size_bytes, sha256, storage_key, scan_status, created_at FROM attachments WHERE submission_id = $1 ORDER BY created_at',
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
      "WITH candidate AS (SELECT id FROM outbox_jobs WHERE status IN ('PENDING', 'RETRY') AND run_at <= NOW() AND (locked_until IS NULL OR locked_until < NOW()) ORDER BY run_at, created_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE outbox_jobs AS jobs SET status = 'PROCESSING', locked_by = $1, locked_until = NOW() + INTERVAL '5 minutes', attempts = attempts + 1, updated_at = NOW() FROM candidate WHERE jobs.id = candidate.id RETURNING jobs.id, jobs.type, jobs.submission_id, jobs.dedupe_key, jobs.attempts, jobs.payload",
      [workerId]
    );
    if (result.rowCount !== 1) {
      return null;
    }
    const row = result.rows[0]!;
    return {
      id: row.id,
      type: row.type,
      submissionId: row.submission_id,
      attempts: row.attempts,
      payload: row.payload
    };
  }

  async completeJob(jobId: string): Promise<void> {
    await this.database.pool.query(
      "UPDATE outbox_jobs SET status = 'COMPLETED', locked_by = NULL, locked_until = NULL, updated_at = NOW() WHERE id = $1",
      [jobId]
    );
  }

  async retryJob(jobId: string, attempts: number, error: string): Promise<void> {
    const delaySeconds = Math.min(3600, Math.max(5, 2 ** Math.min(attempts, 10)));
    await this.database.pool.query(
      "UPDATE outbox_jobs SET status = $1::outbox_status, locked_by = NULL, locked_until = NULL, run_at = NOW() + ($2 * INTERVAL '1 second'), last_error = $3, updated_at = NOW() WHERE id = $4",
      ['RETRY', delaySeconds, error.slice(0, 1_000), jobId]
    );
  }

  async recoverDeadJobs(): Promise<number> {
    return this.database.transaction(async (client) => {
      const result = await client.query<{ type: JobType; submission_id: string }>(
        "UPDATE outbox_jobs SET status = 'RETRY', locked_by = NULL, locked_until = NULL, run_at = NOW(), updated_at = NOW() WHERE status = 'DEAD' RETURNING type, submission_id"
      );
      const publicationIds = result.rows
        .filter((job) => job.type === 'PUBLISH_SUBMISSION')
        .map((job) => job.submission_id);
      if (publicationIds.length > 0) {
        await client.query(
          "UPDATE submissions SET status = 'PUBLISHING', updated_at = NOW() WHERE id = ANY($1::uuid[]) AND status = 'PUBLISH_FAILED'",
          [publicationIds]
        );
      }
      return result.rowCount ?? 0;
    });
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

  async listPurgeCandidates(input: {
    expiredRetentionDays: number;
    rejectedRetentionDays: number;
    limit: number;
  }): Promise<PurgeCandidate[]> {
    const result = await this.database.pool.query<{
      id: string;
      storage_keys: string[] | null;
    }>(
      "SELECT submissions.id, COALESCE(array_agg(attachments.storage_key) FILTER (WHERE attachments.storage_key IS NOT NULL), ARRAY[]::text[]) AS storage_keys FROM submissions LEFT JOIN attachments ON attachments.submission_id = submissions.id WHERE submissions.content_purged_at IS NULL AND ((submissions.status = 'EXPIRED' AND submissions.updated_at < NOW() - ($1 * INTERVAL '1 day')) OR (submissions.status = 'REJECTED' AND submissions.reviewed_at < NOW() - ($2 * INTERVAL '1 day'))) GROUP BY submissions.id ORDER BY submissions.id LIMIT $3",
      [input.expiredRetentionDays, input.rejectedRetentionDays, input.limit]
    );
    return result.rows.map((row) => ({
      submissionId: row.id,
      storageKeys: row.storage_keys ?? []
    }));
  }

  async getCancelledPurgeCandidate(submissionId: string): Promise<PurgeCandidate | null> {
    const result = await this.database.pool.query<{ storage_keys: string[] | null }>(
      "SELECT COALESCE(array_agg(attachments.storage_key) FILTER (WHERE attachments.storage_key IS NOT NULL), ARRAY[]::text[]) AS storage_keys FROM submissions LEFT JOIN attachments ON attachments.submission_id = submissions.id WHERE submissions.id = $1 AND submissions.status = 'CANCELLED' AND submissions.content_purged_at IS NULL GROUP BY submissions.id",
      [submissionId]
    );
    if (result.rowCount !== 1) {
      return null;
    }
    return { submissionId, storageKeys: result.rows[0]!.storage_keys ?? [] };
  }

  async purgeSubmissionContent(submissionId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const locked = await client.query<{ status: string; content_purged_at: Date | null }>(
        'SELECT status, content_purged_at FROM submissions WHERE id = $1 FOR UPDATE',
        [submissionId]
      );
      const current = locked.rows[0];
      if (
        !current ||
        current.content_purged_at ||
        (current.status !== 'EXPIRED' && current.status !== 'REJECTED' && current.status !== 'CANCELLED')
      ) {
        return false;
      }

      await client.query('DELETE FROM attachments WHERE submission_id = $1', [submissionId]);
      await client.query('DELETE FROM submission_parts WHERE submission_id = $1', [submissionId]);
      await client.query(
        'UPDATE submissions SET title = NULL, author_tag = $1, content_purged_at = NOW(), updated_at = NOW() WHERE id = $2',
        [messages.content.submission.purgedAuthor, submissionId]
      );
      await this.audit(client, submissionId, 'SYSTEM', null, 'CONTENT_PURGED', {});
      return true;
    });
  }

  async cleanupRateEvents(): Promise<number> {
    const result = await this.database.pool.query(
      "DELETE FROM dm_rate_events WHERE created_at < NOW() - INTERVAL '2 days'"
    );
    return result.rowCount ?? 0;
  }

  private async enqueue(
    client: PoolClient,
    submissionId: string,
    type: JobType,
    dedupeKey: string,
    payload: Record<string, unknown>
  ): Promise<void> {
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
