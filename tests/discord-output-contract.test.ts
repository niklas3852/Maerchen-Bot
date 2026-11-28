import { ButtonStyle } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { embedColor, messages } from '../src/config/messages.js';
import { moderationComponents, moderationMessage, publicMessage } from '../src/discord/messages.js';
import { createReviewButtonId, parseReviewButtonId } from '../src/utils/interaction-id.js';
import { baselineSubmission } from './fixtures/submission.js';

const signingSecret = 'baseline-contract-signing-secret';

describe('Discord-Ausgabe-Vertrag', () => {
  it('erzeugt die unveränderte Moderationskarte für Text, Bild und PDF', () => {
    const message = moderationMessage(baselineSubmission, signingSecret);
    const embed = message.embeds![0]!.toJSON();

    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(embed).toMatchObject({
      color: embedColor(messages.colors.orange),
      title: '🎁 Neue Einsendung · Die kleine Laterne im Schnee',
      description: messages.content.moderation.newDescription,
      footer: { text: 'Interne Referenz: 6b792d5e-27ac-47f6-8b87-8b5c01084ea0' },
      timestamp: '2026-11-28T12:00:00.000Z',
      fields: [
        { name: '🔖 Referenz', value: 'M-2026-WINTER01', inline: true },
        { name: '👤 Eingesendet von', value: 'Winterfeder (987654321098765432)', inline: true },
        { name: '📎 Anhänge', value: '2 Dateien', inline: true },
        { name: '📖 Text', value: 'Unter dem Apfelbaum stand eine kleine Laterne und wartete auf den ersten Schnee.\n\nAls die Flocken kamen, leuchtete sie den Spatzen den Weg nach Hause.' }
      ]
    });
  });

  it('erzeugt die unveränderte Public-Message aus derselben Einsendung', () => {
    const message = publicMessage(baselineSubmission);
    const embed = message.embeds![0]!.toJSON();

    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(embed).toMatchObject({
      color: embedColor(messages.colors.green),
      title: '🎄 Die kleine Laterne im Schnee',
      author: { name: '✨ Mit Liebe eingesendet von Winterfeder' },
      description: 'Viel Freude beim Lesen, Anschauen und Mitfreuen! 🧡',
      footer: { text: '🎁 Einsendung M-2026-WINTER01' },
      timestamp: '2026-11-28T12:00:00.000Z',
      fields: [
        { name: '📖 Text', value: 'Unter dem Apfelbaum stand eine kleine Laterne und wartete auf den ersten Schnee.\n\nAls die Flocken kamen, leuchtete sie den Spatzen den Weg nach Hause.' }
      ]
    });
  });

  it('bindet die signierten Moderationsbuttons an Version und Einsendung', () => {
    const components = moderationComponents(baselineSubmission, signingSecret);
    const buttons = components[0]!.toJSON().components;
    const approveId = createReviewButtonId(
      { action: 'approve', submissionId: baselineSubmission.id, reviewVersion: 3 },
      signingSecret
    );
    const rejectId = createReviewButtonId(
      { action: 'reject', submissionId: baselineSubmission.id, reviewVersion: 3 },
      signingSecret
    );

    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toMatchObject({ custom_id: approveId, label: 'Annehmen', style: ButtonStyle.Success, disabled: false });
    expect(buttons[1]).toMatchObject({ custom_id: rejectId, label: 'Ablehnen', style: ButtonStyle.Danger, disabled: false });
    expect(parseReviewButtonId(buttons[0]!.custom_id!, signingSecret)).toEqual({
      action: 'approve', submissionId: baselineSubmission.id, reviewVersion: 3
    });
    expect(parseReviewButtonId(buttons[1]!.custom_id!, signingSecret)).toEqual({
      action: 'reject', submissionId: baselineSubmission.id, reviewVersion: 3
    });
  });
});
