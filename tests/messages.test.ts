import { ButtonStyle } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { embedColor, messages } from '../src/config/messages.js';
import { moderationMessage, publicMessage } from '../src/discord/messages.js';
import { discordLimits } from '../src/discord/limits.js';
import type { SubmissionDetail } from '../src/domain/submission.js';

const submission: SubmissionDetail = {
  id: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
  reference: 'M-2026-ABCD1234',
  guildId: '123456789',
  authorId: '987654321',
  authorTag: 'Marmeladenoma',
  origin: 'WEB_PORTAL',
  title: 'Ein Wintermärchen',
  embedColor: '#B52F52',
  status: 'IN_REVIEW',
  draftStage: 'COMPLETE',
  reviewVersion: 1,
  moderationMessageId: null,
  publicMessageId: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: new Date('2026-11-28T12:00:00.000Z'),
  updatedAt: new Date('2026-11-28T12:00:00.000Z'),
  parts: [{
    id: 'e5ef87c6-4b07-40cf-8b01-2c580d93fd6a',
    submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
    discordMessageId: 'web:123',
    origin: 'WEB_PORTAL',
    sourceId: 'web:123',
    content: 'Es war einmal ein langer, aber gut lesbarer Text. '.repeat(90),
    ordinal: 1,
    createdAt: new Date('2026-11-28T12:00:00.000Z')
  }],
  attachments: []
};

const secret = 'a-long-random-test-secret';

describe('Discord message presentation', () => {
  it('offers exactly the final approve and reject actions on a moderation card', () => {
    const message = moderationMessage(submission, secret);
    const buttons = message.components![0]!.toJSON().components;

    expect(message.embeds![0]!.toJSON().color).toBe(embedColor(messages.colors.orange));
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.style).toBe(ButtonStyle.Success);
    expect(buttons[1]!.style).toBe(ButtonStyle.Danger);
  });

  it('keeps moderation text readable and within Discord embed field limits', () => {
    const embed = moderationMessage(submission, secret).embeds![0]!.toJSON();

    expect(embed.color).toBe(embedColor(messages.colors.orange));
    expect(embed.fields?.every((field) => field.value.length <= 1_024)).toBe(true);
    expect(embed.fields?.some((field) => field.name.startsWith(messages.content.submission.textField))).toBe(true);
  });

  it('uses the selected colour and direct description for a public embed', () => {
    const embed = publicMessage({ ...submission, embedColor: '#2F6FA3' }).embeds![0]!.toJSON();

    expect(embed.color).toBe(0x2f6fa3);
    expect(embed.description).toHaveLength(4_096);
    expect(embed.fields).toBeUndefined();
  });

  it('keeps the selected colour on contributions created before the palette refresh', () => {
    const embed = publicMessage({ ...submission, embedColor: '#5865F2' }).embeds![0]!.toJSON();

    expect(embed.color).toBe(0x5865f2);
  });

  it('keeps every generated public embed within Discord field and aggregate limits', () => {
    const oversized = publicMessage({
      ...submission,
      title: '🎄'.repeat(300),
      authorTag: '✨'.repeat(300),
      parts: [{ ...submission.parts[0]!, content: 'x'.repeat(20_000) }]
    }).embeds![0]!.toJSON();
    const fieldCharacters = (oversized.fields ?? []).reduce((total, field) => total + field.name.length + field.value.length, 0);
    const totalCharacters = (oversized.title?.length ?? 0)
      + (oversized.description?.length ?? 0)
      + (oversized.author?.name?.length ?? 0)
      + (oversized.footer?.text?.length ?? 0)
      + fieldCharacters;

    expect(oversized.title?.length).toBeLessThanOrEqual(discordLimits.maxEmbedTitle);
    expect(oversized.description?.length).toBeLessThanOrEqual(discordLimits.maxEmbedDescription);
    expect(oversized.author?.name?.length).toBeLessThanOrEqual(discordLimits.maxEmbedAuthor);
    expect(oversized.footer?.text?.length).toBeLessThanOrEqual(discordLimits.maxEmbedFooter);
    expect(totalCharacters).toBeLessThanOrEqual(discordLimits.maxEmbedCharacters);
  });
});
