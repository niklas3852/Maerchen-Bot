import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageCreateOptions
} from 'discord.js';

import type { SubmissionDetail } from '../domain/submission.js';
import { createReviewButtonId } from '../utils/interaction-id.js';

function clamp(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  return value.slice(0, Math.max(0, limit - 1)) + '…';
}

export function submissionText(submission: SubmissionDetail): string {
  const text = submission.parts
    .map((part) => part.content.trim())
    .filter(Boolean)
    .join('\n\n');
  return text || '*(Diese Einsendung besteht nur aus Dateianhängen.)*';
}

export function moderationComponents(
  submission: SubmissionDetail,
  signingSecret: string,
  disabled = false
): ActionRowBuilder<ButtonBuilder>[] {
  const approve = createReviewButtonId(
    {
      action: 'approve',
      submissionId: submission.id,
      reviewVersion: submission.reviewVersion
    },
    signingSecret
  );
  const reject = createReviewButtonId(
    {
      action: 'reject',
      submissionId: submission.id,
      reviewVersion: submission.reviewVersion
    },
    signingSecret
  );

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(approve)
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅')
        .setLabel('Annehmen')
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(reject)
        .setStyle(ButtonStyle.Danger)
        .setEmoji('❌')
        .setLabel('Ablehnen')
        .setDisabled(disabled)
    )
  ];
}

export function moderationMessage(
  submission: SubmissionDetail,
  signingSecret: string
): MessageCreateOptions {
  const body = submissionText(submission);
  const attachmentLabel = submission.attachments.length === 1 ? 'Datei' : 'Dateien';
  const embed = new EmbedBuilder()
    .setColor(0xf0a500)
    .setTitle('Neue Einsendung: ' + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription(clamp(body, 3_700))
    .addFields(
      { name: 'Referenz', value: submission.reference, inline: true },
      { name: 'Eingesendet von', value: submission.authorTag + ' (' + submission.authorId + ')', inline: true },
      { name: 'Anhänge', value: String(submission.attachments.length) + ' ' + attachmentLabel, inline: true }
    )
    .setFooter({ text: 'Interne Referenz: ' + submission.id })
    .setTimestamp(submission.createdAt);

  return {
    embeds: [embed],
    components: moderationComponents(submission, signingSecret),
    allowedMentions: { parse: [] }
  };
}

export function moderationDecisionEmbed(
  submission: SubmissionDetail,
  decision: 'approved' | 'rejected',
  moderatorTag: string
): EmbedBuilder {
  const color = decision === 'approved' ? 0x2ecc71 : 0xe74c3c;
  const label = decision === 'approved' ? 'Angenommen' : 'Abgelehnt';
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(label + ': ' + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription(clamp(submissionText(submission), 3_700))
    .addFields(
      { name: 'Referenz', value: submission.reference, inline: true },
      { name: 'Entschieden von', value: moderatorTag, inline: true }
    )
    .setFooter({ text: 'Interne Referenz: ' + submission.id })
    .setTimestamp();
}

export function publicMessage(submission: SubmissionDetail): MessageCreateOptions {
  const title = clamp(submission.title ?? 'Eine neue Einsendung', 240);
  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setTitle('🎄 ' + title)
    .setAuthor({ name: 'Eingesendet von ' + clamp(submission.authorTag, 120) })
    .setDescription(clamp(submissionText(submission), 3_800))
    .setFooter({ text: 'Einsendung ' + submission.reference })
    .setTimestamp(submission.createdAt);

  return {
    embeds: [embed],
    allowedMentions: { parse: [] }
  };
}

export function startIntakeComponents(): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('intake:start')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🎁')
        .setLabel('Einsendung starten')
    )
  ];
}

export function draftComponents(submissionId: string): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('intake:submit:' + submissionId)
        .setStyle(ButtonStyle.Success)
        .setEmoji('📨')
        .setLabel('Einsendung absenden'),
      new ButtonBuilder()
        .setCustomId('intake:cancel:' + submissionId)
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('🗑️')
        .setLabel('Abbrechen')
    )
  ];
}
