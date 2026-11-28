import { describe, expect, it, vi } from 'vitest';

import type { SubmissionRepository } from '../src/db/repository.js';
import { handleDirectMessage, handleIntakeButton, handleIntakeModal } from '../src/modules/intake/dm-handler.js';
import { handleDirectMessageSlashCommand } from '../src/modules/intake/slash-commands.js';
import { portalIntakeEnabledFor } from '../src/modules/intake/portal-link.js';
import { createIntakeModalId } from '../src/utils/interaction-id.js';
import { detailWith } from './fixtures/submission.js';

const secret = 'portal-rollout-signing-secret';
const portalURL = 'https://portal.example.test';
const authorId = '123456789012345678';

const portalConfig = {
  interactionSigningSecret: secret,
  portalIntakeEnabled: true,
  portalIntakePilotUserIds: [],
  portalPublicUrl: portalURL,
  discordGuildId: '123456789',
  maxFilesPerSubmission: 10,
  maxSubmissionCharacters: 12_000,
  maxSubmissionsPerDay: 5,
  dailyLimitBypassUserIds: [],
  maxDmMessagesPerMinute: 12
};

function portalRepository(overrides: Record<string, unknown> = {}): SubmissionRepository {
  return {
    getOpenDraft: vi.fn(async () => null),
    getDirectMessagePanel: vi.fn(async () => null),
    recordDirectMessagePanel: vi.fn(async () => null),
    enforceDirectMessageRate: vi.fn(async () => undefined),
    ...overrides
  } as unknown as SubmissionRepository;
}

describe('portal intake rollout', () => {
  it('limits a pilot rollout to its configured Discord user IDs', () => {
    const pilotConfig = { ...portalConfig, portalIntakeEnabled: false, portalIntakePilotUserIds: [authorId] };

    expect(portalIntakeEnabledFor(pilotConfig, authorId)).toBe(true);
    expect(portalIntakeEnabledFor(pilotConfig, '987654321098765432')).toBe(false);
  });

  it('keeps a non-pilot on the legacy start modal while a pilot sees the portal', async () => {
    const pilotConfig = { ...portalConfig, portalIntakeEnabled: false, portalIntakePilotUserIds: [authorId] };
    const interaction = {
      guildId: null,
      customId: 'home:start',
      user: { id: '987654321098765432' },
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined)
    };

    await handleIntakeButton(interaction as never, {
      config: pilotConfig,
      repository: portalRepository(),
      attachments: {} as never
    });

    expect(interaction.showModal).toHaveBeenCalledOnce();
    expect(interaction.editReply).not.toHaveBeenCalled();
  });

  it('sends a pilot’s fresh !start DM to the configured portal panel', async () => {
    const panel = { id: 'panel-1', author: { bot: true }, components: [], delete: vi.fn(async () => undefined) };
    const message = {
      guildId: null,
      content: '!start',
      author: { bot: false, id: authorId },
      channel: {
        isSendable: () => true,
        messages: { fetch: vi.fn(async (input: unknown) => typeof input === 'object' && input && 'limit' in input ? [] : panel) },
        send: vi.fn(async () => panel)
      }
    };

    await handleDirectMessage(message as never, {
      config: { ...portalConfig, portalIntakeEnabled: false, portalIntakePilotUserIds: [authorId] },
      repository: portalRepository(),
      attachments: {} as never
    });

    expect(message.channel.send.mock.calls[0]?.[0].embeds[0].toJSON().description).toContain(portalURL);
  });

  it('sends a fresh DM start to the configured portal instead of opening a legacy modal', async () => {
    const interaction = {
      guildId: null,
      customId: 'home:start',
      user: { id: authorId },
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined)
    };

    const handled = await handleIntakeButton(interaction as never, {
      config: portalConfig,
      repository: portalRepository(),
      attachments: {} as never
    });

    expect(handled).toBe(true);
    expect(interaction.deferUpdate).toHaveBeenCalledOnce();
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.editReply.mock.calls[0]?.[0].embeds[0].toJSON().description).toContain(portalURL);
  });

  it('keeps an existing Discord-DM draft on its original editable dashboard', async () => {
    const draft = detailWith({ status: 'DRAFT', origin: 'DISCORD_DM' });
    const interaction = {
      guildId: null,
      customId: 'home:start',
      user: { id: draft.authorId },
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined)
    };

    await handleIntakeButton(interaction as never, {
      config: portalConfig,
      repository: portalRepository({ getOpenDraft: vi.fn(async () => draft), getDetail: vi.fn(async () => draft) }),
      attachments: {} as never
    });

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.editReply.mock.calls[0]?.[0].embeds[0].toJSON().title).toContain('Dein kleiner Entwurf');
  });

  it('does not let a stale legacy start modal create a new DM draft after the switch', async () => {
    const interaction = {
      guildId: null,
      customId: createIntakeModalId({ action: 'create', authorId, submissionId: null }, secret),
      user: { id: authorId },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      fields: { getTextInputValue: vi.fn(() => 'Ein Titel') }
    };

    const handled = await handleIntakeModal(interaction as never, {
      config: portalConfig,
      repository: portalRepository(),
      attachments: {} as never
    });

    expect(handled).toBe(true);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining(portalURL));
  });

  it('sends /start to the same portal panel while legacy creation is switched off', async () => {
    const panel = { id: 'panel-1', author: { bot: true }, components: [], delete: vi.fn(async () => undefined) };
    const interaction = {
      guildId: null,
      commandName: 'start',
      user: { id: authorId },
      channel: {
        isSendable: () => true,
        messages: { fetch: vi.fn(async (input: unknown) => typeof input === 'object' && input && 'limit' in input ? [] : panel) },
        send: vi.fn(async () => panel)
      },
      deferReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined)
    };

    const handled = await handleDirectMessageSlashCommand(interaction as never, {
      config: portalConfig,
      repository: portalRepository()
    });

    expect(handled).toBe(true);
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.channel.send.mock.calls[0]?.[0].embeds[0].toJSON().description).toContain(portalURL);
  });
});
