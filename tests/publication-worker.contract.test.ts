import { ChannelType, type MessageCreateOptions } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import type { SubmissionRepository } from '../src/db/repository.js';
import type { ClaimedJob } from '../src/db/repository.js';
import type { SubmissionDetail } from '../src/domain/submission.js';
import { PublicationWorker, type PublicationDiscordClient } from '../src/modules/publication/worker.js';
import type { ObjectStorage } from '../src/services/object-storage.js';
import { baselineSubmission, detailWith } from './fixtures/submission.js';

type RecordedMessage = MessageCreateOptions & { files: { attachment: Buffer; name: string }[] };
type ExistingDiscordMessage = { id: string; author: { id: string }; embeds: Array<{ footer?: { text?: string | null } | null }> };
type ExistingMessagePage = {
  find: (predicate: (message: ExistingDiscordMessage) => boolean) => ExistingDiscordMessage | undefined;
  last?: () => { id: string } | undefined;
  size?: number;
};

function job(type: ClaimedJob['type']): ClaimedJob {
  return {
    id: 'job-1',
    type,
    submissionId: baselineSubmission.id,
    attempts: 1,
    payload: {}
  };
}

function workerHarness(initial: SubmissionDetail, options: { publicPages?: ExistingMessagePage[] } = {}) {
  let current = initial;
  const moderationMessages: RecordedMessage[] = [];
  const publicMessages: RecordedMessage[] = [];
  const directMessages: Array<Pick<MessageCreateOptions, 'content' | 'allowedMentions'>> = [];
  const publicPages = [...(options.publicPages ?? [])];
  const publicFetch = vi.fn(async () => publicPages.shift() ?? []);

  const moderationChannel = {
    type: ChannelType.GuildText,
    isTextBased: () => true,
    messages: { fetch: async () => [] },
    send: async (message: RecordedMessage) => {
      moderationMessages.push(message);
      return { id: 'moderation-message-1' };
    }
  };
  const publicChannel = {
    type: ChannelType.GuildText,
    isTextBased: () => true,
    messages: { fetch: publicFetch },
    send: async (message: RecordedMessage) => {
      publicMessages.push(message);
      return { id: 'public-message-1' };
    }
  };
  const client: PublicationDiscordClient = {
    login: async () => undefined,
    isReady: () => true,
    once: () => undefined,
    destroy: () => undefined,
    user: { id: 'marmeladenoma-bot' },
    channels: {
      fetch: async (id: string) => id === 'moderation-channel' ? moderationChannel : publicChannel
    },
    users: {
      fetch: async () => ({
        send: async (message) => {
          directMessages.push(message);
        }
      })
    }
  };
  const repository = {
    getDetail: vi.fn(async () => current),
    recordModerationMessage: vi.fn(async () => {
      current = { ...current, moderationMessageId: 'moderation-message-1' };
    }),
    markPublishing: vi.fn(async () => {
      current = { ...current, status: 'PUBLISHING' };
      return current;
    }),
    markPublished: vi.fn(async () => {
      current = { ...current, status: 'PUBLISHED', publicMessageId: 'public-message-1' };
    })
  } as unknown as SubmissionRepository;
  const storage = {
    get: vi.fn(async (key: string) => Buffer.from('stored:' + key))
  } as unknown as ObjectStorage;
  const worker = new PublicationWorker(
    {
      discordToken: 'test-token',
      adminUserId: 'operations-admin',
      moderationChannelId: 'moderation-channel',
      publicChannelId: 'public-channel',
      interactionSigningSecret: 'baseline-contract-signing-secret',
      maxDraftAgeHours: 48,
      expiredRetentionDays: 7,
      rejectedRetentionDays: 30
    },
    repository,
    storage,
    { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    client
  );

  return {
    dispatch: (worker as unknown as { dispatch(next: ClaimedJob): Promise<void> }).dispatch.bind(worker),
    moderationMessages,
    publicMessages,
    directMessages,
    repository,
    storage,
    publicFetch
  };
}

describe('PublicationWorker-Vertrag', () => {
  it('bestätigt eine eingegangene Portal-Einsendung ausschließlich per Discord-DM', async () => {
    const harness = workerHarness(detailWith({ origin: 'WEB_PORTAL', status: 'IN_REVIEW' }));

    await harness.dispatch(job('NOTIFY_SUBMITTED'));

    expect(harness.moderationMessages).toHaveLength(0);
    expect(harness.publicMessages).toHaveLength(0);
    expect(harness.directMessages).toEqual([
      expect.objectContaining({ content: expect.stringContaining('beim Team angekommen') })
    ]);
  });

  it('erstellt für eine Einsendung in Prüfung genau eine Moderationskarte mit allen Bildern', async () => {
    const harness = workerHarness(detailWith({ status: 'IN_REVIEW', moderationMessageId: null }));

    await harness.dispatch(job('SEND_MODERATION_CARD'));
    await harness.dispatch(job('SEND_MODERATION_CARD'));

    expect(harness.moderationMessages).toHaveLength(1);
    expect(harness.moderationMessages[0]!.files).toEqual([
      { attachment: Buffer.from('stored:submissions/6b792d5e/laterne-im-schnee.png'), name: 'laterne-im-schnee.png' },
      { attachment: Buffer.from('stored:submissions/6b792d5e/winterhimmel.avif'), name: 'winterhimmel.avif' }
    ]);
    expect(harness.repository.recordModerationMessage).toHaveBeenCalledWith(baselineSubmission.id, 'moderation-message-1');
  });

  it('übernimmt die gespeicherte Postkartenreihenfolge in den Discord-Beitrag', async () => {
    const attachments = [
      { ...baselineSubmission.attachments[1]!, ordinal: 1 },
      { ...baselineSubmission.attachments[0]!, ordinal: 2 }
    ];
    const harness = workerHarness(detailWith({ status: 'IN_REVIEW', moderationMessageId: null, attachments }));

    await harness.dispatch(job('SEND_MODERATION_CARD'));

    expect(harness.moderationMessages[0]!.files.map((file) => file.name)).toEqual([
      'winterhimmel.avif',
      'laterne-im-schnee.png'
    ]);
  });

  it('lehnt unzulässige gespeicherte Anhangsummen vor dem Discord-Versand ab', async () => {
    const attachments = baselineSubmission.attachments.map((attachment, index) => ({
      ...attachment,
      id: `${attachment.id}-${index}`,
      sizeBytes: 20 * 1024 * 1024
    }));
    const harness = workerHarness(detailWith({ status: 'IN_REVIEW', moderationMessageId: null, attachments }));

    await expect(harness.dispatch(job('SEND_MODERATION_CARD'))).rejects.toThrow('Discord-safe message request size');
    expect(harness.moderationMessages).toHaveLength(0);
    expect(harness.storage.get).not.toHaveBeenCalled();
  });

  it('veröffentlicht eine angenommene Portal-Einsendung nur einmal und informiert per Discord-DM', async () => {
    const harness = workerHarness(detailWith({ origin: 'WEB_PORTAL', status: 'APPROVED', publicMessageId: null }));

    await harness.dispatch(job('PUBLISH_SUBMISSION'));
    await harness.dispatch(job('PUBLISH_SUBMISSION'));

    expect(harness.repository.markPublishing).toHaveBeenCalledWith(baselineSubmission.id);
    expect(harness.publicMessages).toHaveLength(1);
    expect(harness.publicMessages[0]!.embeds![0]!.toJSON().title).toBe('🎄 Die kleine Laterne im Schnee');
    expect(harness.directMessages[0]?.content).toContain('Deine Einsendung wurde veröffentlicht');
  });

  it('findet einen bereits bestätigten Discord-Post auch nach mehr als 100 neueren Nachrichten wieder', async () => {
    const olderPage = {
      find: () => undefined,
      last: () => ({ id: 'oldest-on-first-page' }),
      size: 100
    };
    const recovered = {
      id: 'published-before-crash',
      author: { id: 'marmeladenoma-bot' },
      embeds: [{ footer: { text: baselineSubmission.reference } }]
    };
    const recoveredPage = {
      find: (predicate: (message: typeof recovered) => boolean) => predicate(recovered) ? recovered : undefined,
      last: () => recovered,
      size: 1
    };
    const harness = workerHarness(detailWith({ status: 'PUBLISHING', publicMessageId: null }), { publicPages: [olderPage, recoveredPage] });

    await harness.dispatch(job('PUBLISH_SUBMISSION'));

    expect(harness.publicFetch).toHaveBeenCalledTimes(2);
    expect(harness.publicFetch).toHaveBeenLastCalledWith({ limit: 100, before: 'oldest-on-first-page' });
    expect(harness.publicMessages).toHaveLength(0);
    expect(harness.repository.markPublished).toHaveBeenCalledWith(baselineSubmission.id, 'published-before-crash');
  });

  it('löscht Beitragsobjekte erst über den nach dem Datenbank-Purge angelegten Storage-Job', async () => {
    const storage = { delete: vi.fn(async () => undefined) } as unknown as ObjectStorage;
    const repository = {} as SubmissionRepository;
    const worker = new PublicationWorker(
      {
        discordToken: 'test-token', adminUserId: 'operations-admin', moderationChannelId: 'moderation-channel', publicChannelId: 'public-channel', interactionSigningSecret: 'baseline-contract-signing-secret', maxDraftAgeHours: 48, expiredRetentionDays: 7, rejectedRetentionDays: 30
      },
      repository,
      storage,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      {} as PublicationDiscordClient
    );
    const deleteJob: ClaimedJob = { ...job('DELETE_STORAGE_OBJECTS'), payload: { storageKeys: ['submissions/a/file.png'] } };

    await (worker as unknown as { dispatch(next: ClaimedJob): Promise<void> }).dispatch(deleteJob);

    expect(storage.delete).toHaveBeenCalledWith('submissions/a/file.png');
  });

  it('informiert bei Ablehnung ausschließlich über die Discord-DM', async () => {
    const harness = workerHarness(detailWith({ origin: 'WEB_PORTAL', status: 'REJECTED' }));

    await harness.dispatch(job('NOTIFY_REJECTION'));

    expect(harness.moderationMessages).toHaveLength(0);
    expect(harness.publicMessages).toHaveLength(0);
    expect(harness.directMessages).toEqual([
      expect.objectContaining({ content: expect.stringContaining('Dieses Mal wird sie leider nicht veröffentlicht') })
    ]);
  });

  it('stellt dauerhafte Betriebswarnungen nur an den Administrator zu', async () => {
    const harness = workerHarness(detailWith({ status: 'IN_REVIEW' }));
    await harness.dispatch({ ...job('NOTIFY_ADMIN'), submissionId: null, payload: { event: 'SERVICE_UNHEALTHY', severity: 'CRITICAL', message: 'bot is unhealthy' } });
    expect(harness.directMessages).toEqual([expect.objectContaining({ content: expect.stringContaining('SERVICE_UNHEALTHY') })]);
    expect(harness.moderationMessages).toHaveLength(0);
    expect(harness.publicMessages).toHaveLength(0);
  });

  it('verarbeitet eine Portal-Einsendung durch Moderation, Veröffentlichung und Statusmeldung', async () => {
    const portalDetail = detailWith({
      origin: 'WEB_PORTAL',
      status: 'IN_REVIEW',
      moderationMessageId: null,
      parts: baselineSubmission.parts.map((part) => ({ ...part, origin: 'WEB_PORTAL', sourceId: 'web:' + part.id })),
      attachments: baselineSubmission.attachments.map((attachment) => ({ ...attachment, origin: 'WEB_PORTAL', sourceId: 'web:' + attachment.id }))
    });
    const portal = workerHarness(portalDetail);

    await portal.dispatch(job('SEND_MODERATION_CARD'));

    expect(portal.moderationMessages).toHaveLength(1);

    const approved = workerHarness({ ...portalDetail, status: 'APPROVED' });
    await approved.dispatch(job('PUBLISH_SUBMISSION'));
    expect(approved.publicMessages).toHaveLength(1);
    expect(approved.publicMessages[0]?.files).toEqual(portal.moderationMessages[0]?.files);
    expect(approved.publicMessages[0]?.embeds?.[0]?.toJSON().title).toBe('🎄 Die kleine Laterne im Schnee');
    expect(approved.directMessages[0]?.content).toContain('Deine Einsendung wurde veröffentlicht');

    const rejected = workerHarness({ ...portalDetail, status: 'REJECTED' });
    await rejected.dispatch(job('NOTIFY_REJECTION'));
    expect(rejected.publicMessages).toHaveLength(0);
    expect(rejected.directMessages[0]?.content).toContain('Dieses Mal wird sie leider nicht veröffentlicht');
  });
});
