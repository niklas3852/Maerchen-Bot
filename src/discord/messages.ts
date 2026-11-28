import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageCreateOptions
} from 'discord.js';

import type { SubmissionDetail } from '../domain/submission.js';
import { createDraftButtonId, createReviewButtonId } from '../utils/interaction-id.js';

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

export type IntakeMessageOptions = Pick<MessageCreateOptions, 'content' | 'embeds' | 'components' | 'allowedMentions'>;

export function startIntakeComponents(): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('home:start')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🎁')
        .setLabel('Neue Einsendung'),
      new ButtonBuilder()
        .setCustomId('home:history')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('📚')
        .setLabel('Meine Einsendungen'),
      new ButtonBuilder()
        .setCustomId('home:help')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('❔')
        .setLabel('Hilfe')
    )
  ];
}

function draftButton(
  action: Parameters<typeof createDraftButtonId>[0]['action'],
  submission: SubmissionDetail,
  signingSecret: string
): string {
  return createDraftButtonId(
    {
      action,
      authorId: submission.authorId,
      submissionId: submission.id
    },
    signingSecret
  );
}

export function draftDashboard(submission: SubmissionDetail, signingSecret: string): IntakeMessageOptions {
  const textParts = submission.parts.filter((part) => part.content.trim()).length;
  const attachmentLabel = submission.attachments.length === 1 ? 'Datei' : 'Dateien';
  const textLabel = textParts === 1 ? 'Textnachricht' : 'Textnachrichten';
  const hasMaterial = textParts > 0 || submission.attachments.length > 0;
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Dein Entwurf')
    .setDescription(
      'Du kannst jetzt weitere Texte, Bilder oder PDFs schicken. Wenn alles drin ist, sieh dir die Vorschau an und sende die Einsendung erst danach ab.'
    )
    .addFields(
      { name: 'Titel', value: clamp(submission.title ?? 'Ohne Titel', 180) },
      {
        name: 'Inhalt',
        value: String(textParts) + ' ' + textLabel + ' · ' + submission.attachments.length + ' ' + attachmentLabel
      }
    )
    .setFooter({ text: 'Noch nichts wird veröffentlicht, bevor du es bestätigst.' });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('rename', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('✏️')
          .setLabel('Titel ändern'),
        new ButtonBuilder()
          .setCustomId(draftButton('add', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('📎')
          .setLabel('Inhalt hinzufügen'),
        new ButtonBuilder()
          .setCustomId(draftButton('preview', submission, signingSecret))
          .setStyle(ButtonStyle.Primary)
          .setEmoji('👀')
          .setLabel('Vorschau')
          .setDisabled(!hasMaterial)
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🗑️')
          .setLabel('Abbrechen')
      )
    ],
    allowedMentions: { parse: [] }
  };
}

export function draftPreview(submission: SubmissionDetail, signingSecret: string): IntakeMessageOptions {
  const attachmentNames = submission.attachments.map((attachment) => attachment.safeName).join('\n');
  const embed = new EmbedBuilder()
    .setColor(0xf0a500)
    .setTitle('Vorschau: ' + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription(clamp(submissionText(submission), 3_500))
    .setFooter({ text: 'Prüfe alles in Ruhe. Erst mit „Jetzt einsenden“ geht es an das Team.' });
  if (attachmentNames) {
    embed.addFields({ name: 'Anhänge', value: clamp(attachmentNames, 900) });
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('back', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('←')
          .setLabel('Weiter bearbeiten'),
        new ButtonBuilder()
          .setCustomId(draftButton('submit', submission, signingSecret))
          .setStyle(ButtonStyle.Success)
          .setEmoji('📨')
          .setLabel('Jetzt einsenden'),
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🗑️')
          .setLabel('Abbrechen')
      )
    ],
    allowedMentions: { parse: [] }
  };
}
