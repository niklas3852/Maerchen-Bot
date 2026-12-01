import { ChannelType, Client, GatewayIntentBits, type MessageCreateOptions, type PresenceData } from 'discord.js';
import { randomUUID } from 'node:crypto';

import type pino from 'pino';

import type { AppConfig } from '../../config/env.js';
import { formatMessage, messages } from '../../config/messages.js';
import type { ClaimedJob, SubmissionRepository } from '../../db/repository.js';
import { synchronizeDiscordBotIdentity } from '../../discord/identity.js';
import { applyDiscordBotPresence } from '../../discord/presence.js';
import { discordLimits } from '../../discord/limits.js';
import { moderationMessage, publicMessage } from '../../discord/messages.js';
import type { SubmissionDetail } from '../../domain/submission.js';
import { ObjectStorage } from '../../services/object-storage.js';

interface WorkerMessage {
  id: string;
  author: { id: string };
  embeds: { footer?: { text?: string | null } | null }[];
}

interface WorkerMessagePage {
  find(predicate: (message: WorkerMessage) => boolean): WorkerMessage | undefined;
  last?: () => WorkerMessage | undefined;
  size?: number;
}

interface WorkerTextChannel {
  type: ChannelType;
  isTextBased(): boolean;
  messages: {
    fetch(input: { limit: number; before?: string }): Promise<WorkerMessagePage>;
  };
  send(options: MessageCreateOptions & { files: { attachment: Buffer; name: string }[] }): Promise<{ id: string }>;
}

class DiscordPayloadPolicyError extends Error {}

function notificationContent(value: string): string {
  return value.length <= discordLimits.maxMessageContent
    ? value
    : value.slice(0, discordLimits.maxMessageContent);
}

export interface PublicationDiscordClient {
  login(token: string): Promise<unknown>;
  isReady(): boolean;
  once(event: 'ready', listener: () => void): unknown;
  destroy(): void;
  user: {
    id: string;
    username?: string | null;
    setUsername?: (name: string) => Promise<unknown>;
    setAvatar?: (avatar: string) => Promise<unknown>;
    setPresence?: (presence: PresenceData) => unknown;
  } | null;
  channels: { fetch(id: string): Promise<unknown> };
  users: {
    fetch(id: string): Promise<{
      send(options: Pick<MessageCreateOptions, 'content' | 'allowedMentions'>): Promise<unknown>;
    }>;
  };
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class PublicationWorker {
  private readonly client: PublicationDiscordClient;
  private stopped = false;
  private readonly workerId = 'worker-' + randomUUID();
  private lastMaintenanceAt = 0;

  constructor(
    private readonly config: Pick<
      AppConfig,
      | 'discordToken'
      | 'adminUserId'
      | 'moderationChannelId'
      | 'publicChannelId'
      | 'interactionSigningSecret'
      | 'maxDraftAgeHours'
      | 'expiredRetentionDays'
      | 'rejectedRetentionDays'
    >,
    private readonly repository: SubmissionRepository,
    private readonly storage: ObjectStorage,
    private readonly logger: pino.Logger,
    client: PublicationDiscordClient = new Client({ intents: [GatewayIntentBits.Guilds] })
  ) {
    this.client = client;
  }

  async start(): Promise<void> {
    await this.client.login(this.config.discordToken);
    if (!this.client.isReady()) {
      await new Promise<void>((resolve) => this.client.once('ready', () => resolve()));
    }
    applyDiscordBotPresence(this.client.user);
    try {
      await synchronizeDiscordBotIdentity(this.client.user);
    } catch (error) {
      this.logger.warn({ err: error }, 'could not synchronize discord bot identity');
    }
    this.logger.info({ workerId: this.workerId }, 'publication worker connected');
    const recoveredJobs = await this.repository.recoverAbandonedJobs();
    if (recoveredJobs > 0) {
      this.logger.warn({ recoveredJobs }, 'recovered abandoned outbox jobs');
    }

    while (!this.stopped) {
      try {
        await this.repository.heartbeat(this.workerId);
        await this.runMaintenance();
        const job = await this.repository.claimNextJob(this.workerId);
        if (!job) {
          await wait(1_000);
          continue;
        }

        try {
          await this.dispatch(job);
          await this.repository.completeJob(job.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unknown worker error';
          this.logger.error({ err: error, jobId: job.id, type: job.type, submissionId: job.submissionId }, 'job failed');
          if (error instanceof DiscordPayloadPolicyError) {
            // A malformed legacy record must never turn into an endless retry
            // loop. New portal writes cannot reach this branch because API and
            // database-transaction checks enforce the same policy first.
            if (job.type === 'PUBLISH_SUBMISSION' && job.submissionId) {
              await this.repository.markPublicationFailure(job.submissionId, message);
            }
            await this.repository.completeJob(job.id);
            continue;
          }
          const status = await this.repository.failJob(job, message);
          if (status === 'DEAD') {
            this.logger.error({ jobId: job.id, type: job.type, submissionId: job.submissionId, attempts: job.attempts }, 'job reached its retry limit and requires operator action');
          }
        }
      } catch (error) {
        this.logger.error({ err: error }, 'worker iteration failed');
        await wait(2_000);
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.client.destroy();
  }

  isReady(): boolean {
    return !this.stopped && this.client.isReady();
  }

  private async runMaintenance(): Promise<void> {
    const now = Date.now();
    if (now - this.lastMaintenanceAt < 60_000) {
      return;
    }

    const expired = await this.repository.expireDrafts(this.config.maxDraftAgeHours);
    const candidates = await this.repository.listPurgeCandidates({
      expiredRetentionDays: this.config.expiredRetentionDays,
      rejectedRetentionDays: this.config.rejectedRetentionDays,
      limit: 25
    });
    let purged = 0;
    for (const candidate of candidates) {
      if (await this.repository.purgeSubmissionContent(candidate.submissionId)) {
        purged += 1;
      }
    }
    const expiredUploads = await this.repository.listExpiredPortalUploads(25);
    for (const upload of expiredUploads) {
      // Delete the object first. A failed object deletion deliberately keeps
      // its database record, so the next maintenance cycle can retry safely.
      await this.storage.delete(upload.storageKey);
      await this.repository.removeExpiredPortalUpload(upload.id);
    }
    const expiredAuth = await this.repository.purgeExpiredPortalAuth();
    this.lastMaintenanceAt = now;
    if (expired > 0 || purged > 0 || expiredUploads.length > 0 || expiredAuth.sessions > 0 || expiredAuth.attempts > 0) {
      this.logger.info({ expired, purged, expiredUploads: expiredUploads.length, expiredSessions: expiredAuth.sessions, expiredOAuthAttempts: expiredAuth.attempts }, 'retention maintenance completed');
    }
  }

  private async dispatch(job: ClaimedJob): Promise<void> {
    if (job.type === 'NOTIFY_ADMIN') {
      await this.notifyAdministrator(job.payload);
      return;
    }
    if (!job.submissionId) {
      throw new Error('submission outbox job is missing its submission ID');
    }
    if (job.type === 'SEND_MODERATION_CARD') {
      await this.sendModerationCard(job.submissionId);
      return;
    }
    if (job.type === 'PUBLISH_SUBMISSION') {
      await this.publish(job.submissionId);
      return;
    }
    if (job.type === 'NOTIFY_SUBMITTED') {
      await this.notifySubmitted(job.submissionId);
      return;
    }
    if (job.type === 'NOTIFY_REJECTION') {
      await this.notifyRejected(job.submissionId);
      return;
    }
    if (job.type === 'PURGE_CANCELLED_CONTENT') {
      await this.purgeCancelledContent(job.submissionId);
      return;
    }
    await this.deleteStorageObjects(job.payload);
  }

  private async notifyAdministrator(payload: Record<string, unknown>): Promise<void> {
    const event = payload.event;
    const severity = payload.severity;
    const message = payload.message;
    if (typeof event !== 'string' || typeof severity !== 'string' || typeof message !== 'string' || !this.config.adminUserId) {
      throw new Error('admin notification job has an invalid payload or administrator configuration');
    }
    const administrator = await this.client.users.fetch(this.config.adminUserId);
    await administrator.send({
      content: notificationContent(`**[${severity}] ${event}**\n${message}`),
      allowedMentions: { parse: [] }
    });
  }

  private async sendModerationCard(submissionId: string): Promise<void> {
    const submission = await this.requiredDetail(submissionId);
    if (submission.moderationMessageId || submission.status !== 'IN_REVIEW') {
      return;
    }

    const channel = await this.textChannel(this.config.moderationChannelId);
    const recovered = await this.findExistingMessage(channel, submission.id);
    if (recovered) {
      await this.repository.recordModerationMessage(submission.id, recovered.id);
      return;
    }

    const message = await channel.send({
      ...moderationMessage(submission, this.config.interactionSigningSecret),
      files: await this.discordFiles(submission)
    });
    await this.repository.recordModerationMessage(submission.id, message.id);
  }

  private async publish(submissionId: string): Promise<void> {
    let submission = await this.requiredDetail(submissionId);
    if (submission.status === 'PUBLISHED' && submission.publicMessageId) {
      await this.notifyAccepted(submission);
      return;
    }
    if (submission.status === 'APPROVED') {
      await this.repository.markPublishing(submissionId);
      submission = await this.requiredDetail(submissionId);
    }
    if (submission.status !== 'PUBLISHING') {
      return;
    }

    const channel = await this.textChannel(this.config.publicChannelId);
    const recovered = await this.findExistingMessage(channel, submission.reference);
    if (recovered) {
      await this.repository.markPublished(submission.id, recovered.id);
      await this.notifyAccepted(submission);
      return;
    }

    const published = await channel.send({
      ...publicMessage(submission),
      files: await this.discordFiles(submission)
    });
    await this.repository.markPublished(submission.id, published.id);
    await this.notifyAccepted(submission);
  }

  private async notifyAccepted(submission: SubmissionDetail): Promise<void> {
    await this.trySendNotification(submission.authorId, formatMessage(messages.content.notifications.accepted, {
      reference: submission.reference,
      publicChannelId: this.config.publicChannelId
    }));
  }

  private async notifySubmitted(submissionId: string): Promise<void> {
    const submission = await this.requiredDetail(submissionId);
    await this.trySendNotification(submission.authorId, formatMessage(messages.content.notifications.submitted, { reference: submission.reference }));
  }

  private async notifyRejected(submissionId: string): Promise<void> {
    const submission = await this.requiredDetail(submissionId);
    if (submission.status !== 'REJECTED') {
      return;
    }
    await this.trySendNotification(submission.authorId, formatMessage(messages.content.notifications.rejected, { reference: submission.reference }));
  }

  private async trySendNotification(authorId: string, content: string): Promise<void> {
    try {
      const user = await this.client.users.fetch(authorId);
      await user.send({ content: notificationContent(content), allowedMentions: { parse: [] } });
    } catch (error) {
      // Discord users may disable DMs. This must never requeue or block the
      // moderation/publication job that has already completed successfully.
      this.logger.warn({ err: error, authorId }, 'could not deliver Discord status DM');
    }
  }

  private async purgeCancelledContent(submissionId: string): Promise<void> {
    const candidate = await this.repository.getCancelledPurgeCandidate(submissionId);
    if (!candidate) {
      return;
    }
    await this.repository.purgeSubmissionContent(submissionId);
  }

  private async deleteStorageObjects(payload: Record<string, unknown>): Promise<void> {
    const storageKeys = payload.storageKeys;
    if (!Array.isArray(storageKeys) || storageKeys.some((key) => typeof key !== 'string' || key.length === 0)) {
      throw new Error('storage deletion job has an invalid payload');
    }
    for (const storageKey of storageKeys) {
      await this.storage.delete(storageKey);
    }
  }

  private async requiredDetail(submissionId: string): Promise<SubmissionDetail> {
    const submission = await this.repository.getDetail(submissionId);
    if (!submission) {
      throw new Error('Submission does not exist: ' + submissionId);
    }
    return submission;
  }

  private async textChannel(id: string): Promise<WorkerTextChannel> {
    const channel = await this.client.channels.fetch(id);
    if (
      !isWorkerTextChannel(channel) ||
      channel.type === ChannelType.DM ||
      channel.type === ChannelType.GroupDM
    ) {
      throw new Error('Configured channel is not text-based: ' + id);
    }
    return channel;
  }

  private async discordFiles(submission: SubmissionDetail): Promise<{ attachment: Buffer; name: string }[]> {
    if (submission.attachments.length > discordLimits.maxAttachments) {
      throw new DiscordPayloadPolicyError(`submission has more than ${discordLimits.maxAttachments} attachments`);
    }
    let totalBytes = 0;
    for (const attachment of submission.attachments) {
      if (!Number.isSafeInteger(attachment.sizeBytes) || attachment.sizeBytes < 1 || attachment.sizeBytes > discordLimits.maxAttachmentBytes) {
        throw new DiscordPayloadPolicyError(`attachment ${attachment.id} exceeds Discord's file-size limit`);
      }
      totalBytes += attachment.sizeBytes;
      if (totalBytes > discordLimits.maxTotalAttachmentBytes) {
        throw new DiscordPayloadPolicyError('submission attachments exceed Discord-safe message request size');
      }
    }
    return Promise.all(
      submission.attachments.map(async (attachment) => ({
        attachment: await this.storage.get(attachment.storageKey),
        name: attachment.safeName
      }))
    );
  }

  private async findExistingMessage(channel: WorkerTextChannel, marker: string): Promise<WorkerMessage | undefined> {
    let before: string | undefined;
    for (;;) {
      const messages = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      const found = messages.find(
        (message) =>
          message.author.id === this.client.user?.id &&
          message.embeds.some((embed) => embed.footer?.text?.includes(marker))
      );
      if (found) {
        return found;
      }
      const oldest = messages.last?.();
      if (!oldest || oldest.id === before || messages.size === 0) {
        return undefined;
      }
      before = oldest.id;
    }
  }
}

function isWorkerTextChannel(value: unknown): value is WorkerTextChannel {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const channel = value as Partial<WorkerTextChannel>;
  return typeof channel.isTextBased === 'function' && channel.isTextBased() && Boolean(channel.messages) && typeof channel.send === 'function';
}
