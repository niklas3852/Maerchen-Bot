import { ButtonStyle } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { draftDashboard, draftPreview, intakeHomeMessage, moderationMessage, publicMessage } from '../src/discord/messages.js';
import { helpMessage, historyMessage } from '../src/modules/intake/history.js';
import type { SubmissionDetail } from '../src/domain/submission.js';

const submission: SubmissionDetail = {
  id: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
  reference: 'M-2026-ABCD1234',
  guildId: '123456789',
  authorId: '987654321',
  authorTag: 'Marmeladenoma',
  title: 'Ein Wintermärchen',
  status: 'DRAFT',
  draftStage: 'CONTENT',
  reviewVersion: 1,
  moderationMessageId: null,
  publicMessageId: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: new Date('2026-11-28T12:00:00.000Z'),
  updatedAt: new Date('2026-11-28T12:00:00.000Z'),
  parts: [
    {
      id: 'e5ef87c6-4b07-40cf-8b01-2c580d93fd6a',
      submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
      discordMessageId: '123',
      content: 'Es war einmal ein langer, aber gut lesbarer Text. '.repeat(90),
      ordinal: 1,
      createdAt: new Date('2026-11-28T12:00:00.000Z')
    }
  ],
  attachments: []
};

const secret = 'a-long-random-test-secret';

describe('Discord message presentation', () => {
  it('uses calm grey draft controls and reserves green and red for the final actions', () => {
    const dashboard = draftDashboard(submission, secret);
    const preview = draftPreview(submission, secret);
    const dashboardButtons = dashboard.components!.flatMap((row) => row.toJSON().components);
    const previewButtons = preview.components!.flatMap((row) => row.toJSON().components);

    expect(dashboard.embeds![0]!.toJSON().color).toBe(0xf59e0b);
    expect(dashboardButtons.filter((button) => button.style !== ButtonStyle.Danger).every((button) => button.style === ButtonStyle.Secondary)).toBe(true);
    expect(previewButtons.find((button) => button.label === 'Jetzt einsenden')?.style).toBe(ButtonStyle.Success);
    expect(previewButtons.find((button) => button.label === 'Entwurf verwerfen')?.style).toBe(ButtonStyle.Danger);
    expect([...dashboardButtons, ...previewButtons].every((button) => (button.custom_id?.length ?? 0) <= 100)).toBe(true);
    expect(previewButtons.find((button) => button.label === 'Zurück zum Bearbeiten')?.emoji).toBeUndefined();
  });

  it('keeps long text readable and within Discord embed field limits', () => {
    const messages = [moderationMessage(submission, secret), publicMessage(submission), draftPreview(submission, secret)];

    for (const message of messages) {
      const embed = message.embeds![0]!.toJSON();
      expect([0xf59e0b, 0x22c55e, 0xef4444]).toContain(embed.color);
      expect(embed.fields?.every((field) => field.value.length <= 1_024)).toBe(true);
      expect(embed.fields?.some((field) => field.name.startsWith('📖 Text'))).toBe(true);
    }
  });

  it('keeps every home, help and history screen actionable from the same panel', () => {
    const history = historyMessage('987654321', 1, { items: [], total: 0 }, secret);
    const screens = [intakeHomeMessage('Willkommen'), helpMessage(), history];

    for (const screen of screens) {
      expect(screen.embeds).toHaveLength(1);
      expect(screen.embeds![0]!.toJSON().color).toBe(0xf59e0b);
      expect(screen.components!.flatMap((row) => row.toJSON().components).some((button) => button.label === 'Neue Einsendung')).toBe(true);
    }
  });
});
