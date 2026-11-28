import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageCreateOptions
} from 'discord.js';

import type { SubmissionDetail } from '../domain/submission.js';
import { createDraftButtonId, createReviewButtonId } from '../utils/interaction-id.js';

const ORANGE = 0xf59e0b;
const GREEN = 0x22c55e;
const RED = 0xef4444;
const textChunkLength = 900;
const visibleTextChunks = 4;

function clamp(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  return value.slice(0, Math.max(0, limit - 1)) + '…';
}

function textChunks(value: string, maximumChunks = visibleTextChunks): { chunks: string[]; truncated: boolean } {
  const visibleLimit = textChunkLength * maximumChunks;
  const truncated = value.length > visibleLimit;
  const visible = truncated ? value.slice(0, visibleLimit - 1) + '…' : value;
  const chunks: string[] = [];
  for (let offset = 0; offset < visible.length; offset += textChunkLength) {
    chunks.push(visible.slice(offset, offset + textChunkLength));
  }
  return { chunks, truncated };
}

function addReadableTextFields(embed: EmbedBuilder, value: string, maximumChunks = visibleTextChunks): void {
  const trimmed = value.trim();
  if (!trimmed) {
    return;
  }

  const { chunks, truncated } = textChunks(trimmed, maximumChunks);
  embed.addFields(
    chunks.map((chunk, index) => ({
      name: index === 0 ? '📖 Text' : '📖 Text · Fortsetzung ' + (index + 1),
      value: chunk
    }))
  );
  if (truncated) {
    embed.addFields({
      name: '📝 Hinweis',
      value: 'Dieser Ausschnitt ist gekürzt. Die vollständige Einsendung bleibt sicher gespeichert.'
    });
  }
}

export function submissionText(submission: SubmissionDetail): string {
  const text = submission.parts
    .map((part) => part.content.trim())
    .filter(Boolean)
    .join('\n\n');
  return text || '';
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
    .setColor(ORANGE)
    .setTitle('🧡 Neue Einsendung · ' + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription('Bitte lies die Einsendung in Ruhe und triff anschließend die Entscheidung.')
    .addFields(
      { name: '🔖 Referenz', value: submission.reference, inline: true },
      { name: '👤 Eingesendet von', value: submission.authorTag + ' (' + submission.authorId + ')', inline: true },
      { name: '📎 Anhänge', value: String(submission.attachments.length) + ' ' + attachmentLabel, inline: true }
    )
    .setFooter({ text: 'Interne Referenz: ' + submission.id })
    .setTimestamp(submission.createdAt);

  if (body) {
    addReadableTextFields(embed, body);
  } else {
    embed.addFields({ name: '📖 Text', value: 'Diese Einsendung besteht aus Dateianhängen.' });
  }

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
  const accepted = decision === 'approved';
  const body = submissionText(submission);
  const embed = new EmbedBuilder()
    .setColor(accepted ? GREEN : RED)
    .setTitle((accepted ? '✅ Angenommen · ' : '❌ Abgelehnt · ') + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription(accepted ? 'Die Veröffentlichung wird zuverlässig im Hintergrund vorbereitet.' : 'Die einsendende Person wird privat benachrichtigt.')
    .addFields(
      { name: '🔖 Referenz', value: submission.reference, inline: true },
      { name: '🛡️ Entschieden von', value: moderatorTag, inline: true }
    )
    .setFooter({ text: 'Interne Referenz: ' + submission.id })
    .setTimestamp();

  if (body) {
    addReadableTextFields(embed, body);
  }
  return embed;
}

export function publicMessage(submission: SubmissionDetail): MessageCreateOptions {
  const title = clamp(submission.title ?? 'Eine neue Einsendung', 240);
  const body = submissionText(submission);
  const embed = new EmbedBuilder()
    .setColor(GREEN)
    .setTitle('🎄 ' + title)
    .setAuthor({ name: '✨ Eingesendet von ' + clamp(submission.authorTag, 120) })
    .setDescription('Viel Freude beim Lesen!')
    .setFooter({ text: 'Einsendung ' + submission.reference })
    .setTimestamp(submission.createdAt);

  if (body) {
    addReadableTextFields(embed, body);
  } else {
    embed.addFields({ name: '📎 Anhänge', value: 'Diese Einsendung besteht aus Dateianhängen.' });
  }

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
        .setStyle(ButtonStyle.Secondary)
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

/** The single persistent control panel used in a user's direct-message thread. */
export function intakeHomeMessage(message: string): IntakeMessageOptions {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(ORANGE)
        .setTitle('📮 Einsendungen ins Märchenland')
        .setDescription(message)
        .setFooter({ text: 'Eine Einsendung bleibt privat, bis du sie selbst absendest.' })
    ],
    components: startIntakeComponents(),
    allowedMentions: { parse: [] }
  };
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

export function draftDashboard(
  submission: SubmissionDetail,
  signingSecret: string,
  notice?: string
): IntakeMessageOptions {
  const textParts = submission.parts.filter((part) => part.content.trim()).length;
  const attachmentLabel = submission.attachments.length === 1 ? 'Datei' : 'Dateien';
  const textLabel = textParts === 1 ? 'Textabschnitt' : 'Textabschnitte';
  const hasMaterial = textParts > 0 || submission.attachments.length > 0;
  const embed = new EmbedBuilder()
    .setColor(ORANGE)
    .setTitle('🧡 Dein Entwurf')
    .setDescription(
      notice
        ? notice + '\n\nAlles bleibt privat, bis du es mit „Jetzt einsenden“ selbst an das Team schickst.'
        : 'Alles bleibt privat, bis du es mit „Jetzt einsenden“ selbst an das Team schickst.'
    )
    .addFields(
      { name: '✏️ Titel', value: clamp(submission.title ?? 'Ohne Titel', 180) },
      {
        name: '📦 Inhalt',
        value: String(textParts) + ' ' + textLabel + ' · ' + submission.attachments.length + ' ' + attachmentLabel
      },
      { name: '✨ Nächster Schritt', value: 'Text ergänzen, Dateien senden oder deinen vorhandenen Text direkt bearbeiten.' }
    )
    .setFooter({ text: '💡 Erst die Vorschau prüfen, dann absenden.' });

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
          .setCustomId(draftButton('addText', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('📝')
          .setLabel('Text ergänzen'),
        new ButtonBuilder()
          .setCustomId(draftButton('editText', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('🖊️')
          .setLabel('Text bearbeiten')
          .setDisabled(textParts === 0),
        new ButtonBuilder()
          .setCustomId(draftButton('addFiles', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('📎')
          .setLabel('Dateien senden'),
        new ButtonBuilder()
          .setCustomId(draftButton('preview', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('👀')
          .setLabel('Vorschau')
          .setDisabled(!hasMaterial)
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🗑️')
          .setLabel('Entwurf verwerfen')
      )
    ],
    allowedMentions: { parse: [] }
  };
}

export function draftPreview(submission: SubmissionDetail, signingSecret: string): IntakeMessageOptions {
  const body = submissionText(submission);
  const attachmentNames = submission.attachments.map((attachment) => '• ' + attachment.safeName).join('\n');
  const embed = new EmbedBuilder()
    .setColor(ORANGE)
    .setTitle('👀 Vorschau · ' + clamp(submission.title ?? 'Ohne Titel', 220))
    .setDescription('So sieht die Einsendung für das Team aus. Du kannst jederzeit zurückgehen und etwas ändern.')
    .setFooter({ text: '📨 Erst mit „Jetzt einsenden“ geht die Einsendung an das Team.' });
  if (body) {
    addReadableTextFields(embed, body);
  }
  if (attachmentNames) {
    embed.addFields({ name: '📎 Anhänge', value: clamp(attachmentNames, 900) });
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('back', submission, signingSecret))
          .setStyle(ButtonStyle.Secondary)
          .setLabel('Zurück zum Bearbeiten'),
        new ButtonBuilder()
          .setCustomId(draftButton('submit', submission, signingSecret))
          .setStyle(ButtonStyle.Success)
          .setEmoji('📨')
          .setLabel('Jetzt einsenden'),
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🗑️')
          .setLabel('Entwurf verwerfen')
      )
    ],
    allowedMentions: { parse: [] }
  };
}
