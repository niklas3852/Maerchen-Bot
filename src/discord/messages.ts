import {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  type MessageCreateOptions
} from 'discord.js';

import { buttonStyle, embedColor, formatMessage, messages } from '../config/messages.js';
import type { SubmissionDetail } from '../domain/submission.js';
import { createReviewButtonId } from '../utils/interaction-id.js';
import { discordLimits } from './limits.js';

const textChunkLength = 900;
const visibleTextChunks = 4;
const publicEmbedColors = new Set([
  '#B52F52', '#2F6FA3', '#D4A72C', '#286B52', '#7A3E63', '#C86F3C',
  // Preserve the colours of existing published submissions and old browser tabs.
  '#5865F2', '#57F287', '#FEE75C', '#EB459E', '#ED4245',
  '#00B0F4', '#9B59B6', '#1ABC9C', '#E67E22', '#2F3136'
]);

function clamp(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  const ellipsis = messages.content.submission.ellipsis.slice(0, limit);
  let end = Math.max(0, limit - ellipsis.length);
  // Never split a surrogate pair while preserving the UTF-16 limit Discord
  // applies to its payload strings.
  if (end > 0 && end < value.length && /[\uD800-\uDBFF]/.test(value.charAt(end - 1)) && /[\uDC00-\uDFFF]/.test(value.charAt(end))) {
    end -= 1;
  }
  return value.slice(0, end) + ellipsis;
}

class EmbedTextBudget {
  private remaining = discordLimits.maxEmbedCharacters;

  take(value: string, maximum: number): string {
    const result = clamp(value, Math.max(0, Math.min(maximum, this.remaining)));
    this.remaining -= result.length;
    return result;
  }

  takeRequiredMarker(value: string, marker: string, maximum: number): string {
    const limit = Math.max(0, Math.min(maximum, this.remaining));
    let result = clamp(value, limit);
    if (!result.includes(marker) && marker.length <= limit) {
      result = clamp(value, limit - marker.length) + marker;
    }
    this.remaining -= result.length;
    return result;
  }

  field(name: string, value: string, inline?: boolean): { name: string; value: string; inline?: boolean } | undefined {
    if (this.remaining < 2) return undefined;
    const safeName = this.take(name, Math.min(discordLimits.maxEmbedFieldName, this.remaining - 1));
    const safeValue = this.take(value, discordLimits.maxEmbedFieldValue);
    if (!safeName || !safeValue) return undefined;
    return inline === undefined ? { name: safeName, value: safeValue } : { name: safeName, value: safeValue, inline };
  }
}

function addBudgetedField(
  embed: EmbedBuilder,
  budget: EmbedTextBudget,
  name: string,
  value: string,
  inline?: boolean
): void {
  const field = budget.field(name, value, inline);
  if (field) embed.addFields(field);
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

function addReadableTextFields(embed: EmbedBuilder, budget: EmbedTextBudget, value: string, maximumChunks = visibleTextChunks): void {
  const trimmed = value.trim();
  if (!trimmed) {
    return;
  }

  const { chunks, truncated } = textChunks(trimmed, maximumChunks);
  for (const [index, chunk] of chunks.entries()) {
    addBudgetedField(
      embed,
      budget,
      index === 0
        ? messages.content.submission.textField
        : formatMessage(messages.content.submission.textContinuationField, { number: index + 1 }),
      chunk
    );
  }
  if (truncated) {
    addBudgetedField(embed, budget, messages.content.submission.truncatedField, messages.content.submission.truncatedDescription);
  }
}

function publicEmbedColor(value: string): string {
  const color = value.trim().toUpperCase();
  return publicEmbedColors.has(color) ? color : '#B52F52';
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
        .setLabel(clamp(approveButton.label, discordLimits.maxButtonLabel))
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(reject)
        .setStyle(buttonStyle(rejectButton.style))
        .setEmoji(rejectButton.emoji)
        .setLabel(clamp(rejectButton.label, discordLimits.maxButtonLabel))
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
  const budget = new EmbedTextBudget();
  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.orange))
    .setTitle(budget.take(formatMessage(messages.content.moderation.newTitle, { title: clamp(submission.title ?? messages.content.submission.untitled, 220) }), discordLimits.maxEmbedTitle))
    .setFooter({ text: budget.takeRequiredMarker(formatMessage(messages.content.moderation.internalReferenceFooter, { submissionId: submission.id }), submission.id, discordLimits.maxEmbedFooter) })
    .setDescription(budget.take(messages.content.moderation.newDescription, discordLimits.maxEmbedDescription))
    .setTimestamp(submission.createdAt);

  addBudgetedField(embed, budget, messages.content.moderation.referenceField, submission.reference, true);
  addBudgetedField(
    embed,
    budget,
    messages.content.moderation.submittedByField,
    formatMessage(messages.content.moderation.submittedByValue, { authorTag: submission.authorTag, authorId: submission.authorId }),
    true
  );
  addBudgetedField(embed, budget, messages.content.moderation.attachmentsField, String(submission.attachments.length) + ' ' + attachmentLabel, true);

  if (body) {
    addReadableTextFields(embed, budget, body);
  } else {
    addBudgetedField(embed, budget, messages.content.submission.textField, messages.content.submission.attachmentsOnly);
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
  const budget = new EmbedTextBudget();
  const embed = new EmbedBuilder()
    .setColor(embedColor(accepted ? messages.colors.green : messages.colors.red))
    .setTitle(budget.take(formatMessage(accepted ? messages.content.moderation.approvedTitle : messages.content.moderation.rejectedTitle, { title: clamp(submission.title ?? messages.content.submission.untitled, 220) }), discordLimits.maxEmbedTitle))
    .setFooter({ text: budget.takeRequiredMarker(formatMessage(messages.content.moderation.internalReferenceFooter, { submissionId: submission.id }), submission.id, discordLimits.maxEmbedFooter) })
    .setDescription(budget.take(accepted ? messages.content.moderation.approvedDescription : messages.content.moderation.rejectedDescription, discordLimits.maxEmbedDescription))
    .setTimestamp();

  addBudgetedField(embed, budget, messages.content.moderation.referenceField, submission.reference, true);
  addBudgetedField(embed, budget, messages.content.moderation.decidedByField, moderatorTag, true);

  if (body) {
    addReadableTextFields(embed, budget, body);
  }
  return embed;
}

export function publicMessage(submission: SubmissionDetail): MessageCreateOptions {
  const title = clamp(submission.title ?? messages.content.submission.publicFallbackTitle, 256);
  const body = submissionText(submission);
  const budget = new EmbedTextBudget();
  const embed = new EmbedBuilder()
    .setColor(embedColor(publicEmbedColor(submission.embedColor)))
    .setTitle(budget.take(formatMessage(messages.content.public.title, { title }), discordLimits.maxEmbedTitle))
    .setAuthor({ name: budget.take(formatMessage(messages.content.public.author, { author: clamp(submission.authorTag, 120) }), discordLimits.maxEmbedAuthor) })
    .setFooter({ text: budget.takeRequiredMarker(formatMessage(messages.content.public.footer, { reference: submission.reference }), submission.reference, discordLimits.maxEmbedFooter) })
    .setDescription(budget.take(body || messages.content.submission.attachmentsOnly, discordLimits.maxEmbedDescription))
    .setTimestamp(submission.createdAt);

  return {
    embeds: [embed],
    allowedMentions: { parse: [] }
  };
}
