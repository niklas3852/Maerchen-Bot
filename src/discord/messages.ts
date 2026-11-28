import {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  type MessageCreateOptions
} from 'discord.js';

import { buttonStyle, embedColor, formatMessage, messages } from '../config/messages.js';
import type { SubmissionDetail } from '../domain/submission.js';
import { createDraftButtonId, createReviewButtonId } from '../utils/interaction-id.js';

const textChunkLength = 900;
const visibleTextChunks = 4;

function clamp(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  return value.slice(0, Math.max(0, limit - messages.content.submission.ellipsis.length)) + messages.content.submission.ellipsis;
}

function textChunks(value: string, maximumChunks = visibleTextChunks): { chunks: string[]; truncated: boolean } {
  const visibleLimit = textChunkLength * maximumChunks;
  const truncated = value.length > visibleLimit;
  const visible = truncated
    ? value.slice(0, visibleLimit - messages.content.submission.ellipsis.length) + messages.content.submission.ellipsis
    : value;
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
      name: index === 0
        ? messages.content.submission.textField
        : formatMessage(messages.content.submission.textContinuationField, { number: index + 1 }),
      value: chunk
    }))
  );
  if (truncated) {
    embed.addFields({
      name: messages.content.submission.truncatedField,
      value: messages.content.submission.truncatedDescription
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
  const approveButton = messages.buttons.moderation.approve;
  const rejectButton = messages.buttons.moderation.reject;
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
        .setStyle(buttonStyle(approveButton.style))
        .setEmoji(approveButton.emoji)
        .setLabel(approveButton.label)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(reject)
        .setStyle(buttonStyle(rejectButton.style))
        .setEmoji(rejectButton.emoji)
        .setLabel(rejectButton.label)
        .setDisabled(disabled)
    )
  ];
}

export function moderationMessage(
  submission: SubmissionDetail,
  signingSecret: string
): MessageCreateOptions {
  const body = submissionText(submission);
  const attachmentLabel = submission.attachments.length === 1
    ? messages.content.submission.attachmentOne
    : messages.content.submission.attachmentMany;
  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.orange))
    .setTitle(formatMessage(messages.content.moderation.newTitle, { title: clamp(submission.title ?? messages.content.submission.untitled, 220) }))
    .setDescription(messages.content.moderation.newDescription)
    .addFields(
      { name: messages.content.moderation.referenceField, value: submission.reference, inline: true },
      {
        name: messages.content.moderation.submittedByField,
        value: formatMessage(messages.content.moderation.submittedByValue, {
          authorTag: submission.authorTag,
          authorId: submission.authorId
        }),
        inline: true
      },
      { name: messages.content.moderation.attachmentsField, value: String(submission.attachments.length) + ' ' + attachmentLabel, inline: true }
    )
    .setFooter({ text: formatMessage(messages.content.moderation.internalReferenceFooter, { submissionId: submission.id }) })
    .setTimestamp(submission.createdAt);

  if (body) {
    addReadableTextFields(embed, body);
  } else {
    embed.addFields({ name: messages.content.submission.textField, value: messages.content.submission.attachmentsOnly });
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
    .setColor(embedColor(accepted ? messages.colors.green : messages.colors.red))
    .setTitle(formatMessage(accepted ? messages.content.moderation.approvedTitle : messages.content.moderation.rejectedTitle, { title: clamp(submission.title ?? messages.content.submission.untitled, 220) }))
    .setDescription(accepted ? messages.content.moderation.approvedDescription : messages.content.moderation.rejectedDescription)
    .addFields(
      { name: messages.content.moderation.referenceField, value: submission.reference, inline: true },
      { name: messages.content.moderation.decidedByField, value: moderatorTag, inline: true }
    )
    .setFooter({ text: formatMessage(messages.content.moderation.internalReferenceFooter, { submissionId: submission.id }) })
    .setTimestamp();

  if (body) {
    addReadableTextFields(embed, body);
  }
  return embed;
}

export function publicMessage(submission: SubmissionDetail): MessageCreateOptions {
  const title = clamp(submission.title ?? messages.content.submission.publicFallbackTitle, 240);
  const body = submissionText(submission);
  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.green))
    .setTitle(formatMessage(messages.content.public.title, { title }))
    .setAuthor({ name: formatMessage(messages.content.public.author, { author: clamp(submission.authorTag, 120) }) })
    .setDescription(messages.content.public.description)
    .setFooter({ text: formatMessage(messages.content.public.footer, { reference: submission.reference }) })
    .setTimestamp(submission.createdAt);

  if (body) {
    addReadableTextFields(embed, body);
  } else {
    embed.addFields({ name: messages.content.submission.attachmentsField, value: messages.content.submission.attachmentsOnly });
  }

  return {
    embeds: [embed],
    allowedMentions: { parse: [] }
  };
}

export type IntakeMessageOptions = Pick<MessageCreateOptions, 'content' | 'embeds' | 'components' | 'allowedMentions'>;

export function startIntakeComponents(): ActionRowBuilder<ButtonBuilder>[] {
  const { start, history, help } = messages.buttons.home;
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('home:start')
        .setStyle(buttonStyle(start.style))
        .setEmoji(start.emoji)
        .setLabel(start.label),
      new ButtonBuilder()
        .setCustomId('home:history')
        .setStyle(buttonStyle(history.style))
        .setEmoji(history.emoji)
        .setLabel(history.label),
      new ButtonBuilder()
        .setCustomId('home:help')
        .setStyle(buttonStyle(help.style))
        .setEmoji(help.emoji)
        .setLabel(help.label)
    )
  ];
}

/** The single persistent control panel used in a user's direct-message thread. */
export function intakeHomeMessage(message: string): IntakeMessageOptions {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(embedColor(messages.colors.orange))
        .setTitle(messages.content.home.title)
        .setDescription(message)
        .setFooter({ text: messages.content.home.footer })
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
  const attachmentLabel = submission.attachments.length === 1
    ? messages.content.submission.attachmentOne
    : messages.content.submission.attachmentMany;
  const textLabel = textParts === 1
    ? messages.content.submission.textPartOne
    : messages.content.submission.textPartMany;
  const hasMaterial = textParts > 0 || submission.attachments.length > 0;
  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.orange))
    .setTitle(messages.content.intake.dashboard.title)
    .setDescription(
      notice
        ? formatMessage(messages.content.intake.dashboard.descriptionWithNotice, { notice })
        : messages.content.intake.dashboard.description
    )
    .addFields(
      { name: messages.content.intake.dashboard.titleField, value: clamp(submission.title ?? messages.content.submission.untitled, 180) },
      {
        name: messages.content.intake.dashboard.contentField,
        value: formatMessage(messages.content.intake.dashboard.contentValue, {
          textParts,
          textLabel,
          attachments: submission.attachments.length,
          attachmentLabel
        })
      },
      { name: messages.content.intake.dashboard.nextField, value: messages.content.intake.dashboard.nextValue }
    )
    .setFooter({ text: messages.content.intake.dashboard.footer });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('rename', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.rename.style))
          .setEmoji(messages.buttons.draft.rename.emoji)
          .setLabel(messages.buttons.draft.rename.label),
        new ButtonBuilder()
          .setCustomId(draftButton('addText', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.addText.style))
          .setEmoji(messages.buttons.draft.addText.emoji)
          .setLabel(messages.buttons.draft.addText.label),
        new ButtonBuilder()
          .setCustomId(draftButton('editText', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.editText.style))
          .setEmoji(messages.buttons.draft.editText.emoji)
          .setLabel(messages.buttons.draft.editText.label)
          .setDisabled(textParts === 0),
        new ButtonBuilder()
          .setCustomId(draftButton('addFiles', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.addFiles.style))
          .setEmoji(messages.buttons.draft.addFiles.emoji)
          .setLabel(messages.buttons.draft.addFiles.label),
        new ButtonBuilder()
          .setCustomId(draftButton('preview', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.preview.style))
          .setEmoji(messages.buttons.draft.preview.emoji)
          .setLabel(messages.buttons.draft.preview.label)
          .setDisabled(!hasMaterial)
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.cancel.style))
          .setEmoji(messages.buttons.draft.cancel.emoji)
          .setLabel(messages.buttons.draft.cancel.label)
      )
    ],
    allowedMentions: { parse: [] }
  };
}

export function draftPreview(submission: SubmissionDetail, signingSecret: string): IntakeMessageOptions {
  const body = submissionText(submission);
  const attachmentNames = submission.attachments
    .map((attachment) => messages.content.submission.attachmentBullet + ' ' + attachment.safeName)
    .join('\n');
  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.orange))
    .setTitle(formatMessage(messages.content.intake.preview.title, { title: clamp(submission.title ?? messages.content.submission.untitled, 220) }))
    .setDescription(messages.content.intake.preview.description)
    .setFooter({ text: messages.content.intake.preview.footer });
  if (body) {
    addReadableTextFields(embed, body);
  }
  if (attachmentNames) {
    embed.addFields({ name: messages.content.submission.attachmentsField, value: clamp(attachmentNames, 900) });
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(draftButton('back', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.back.style))
          .setEmoji(messages.buttons.draft.back.emoji)
          .setLabel(messages.buttons.draft.back.label),
        new ButtonBuilder()
          .setCustomId(draftButton('submit', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.submit.style))
          .setEmoji(messages.buttons.draft.submit.emoji)
          .setLabel(messages.buttons.draft.submit.label),
        new ButtonBuilder()
          .setCustomId(draftButton('cancel', submission, signingSecret))
          .setStyle(buttonStyle(messages.buttons.draft.cancel.style))
          .setEmoji(messages.buttons.draft.cancel.emoji)
          .setLabel(messages.buttons.draft.cancel.label)
      )
    ],
    allowedMentions: { parse: [] }
  };
}
