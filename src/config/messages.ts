import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ButtonStyle } from 'discord.js';
import { z } from 'zod';

const text = z.string().min(1);
const submissionIdMarker = text.refine((value) => value.includes('{{submissionId}}'), {
  message: 'The moderation footer must contain {{submissionId}} for duplicate recovery.'
});
const referenceMarker = text.refine((value) => value.includes('{{reference}}'), {
  message: 'The public footer must contain {{reference}} for duplicate recovery.'
});
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const button = z.object({
  label: text,
  emoji: z.string().min(1),
  style: z.enum(['primary', 'secondary', 'success', 'danger'])
}).strict();
const textField = z.object({ label: text, placeholder: text }).strict();

export const messageConfigSchema = z.object({
  version: z.literal(1),
  colors: z.object({ orange: color, green: color, red: color }).strict(),
  commands: z.object({
    start: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,32}$/), description: text, directAliases: z.array(text).min(1) }).strict(),
    help: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,32}$/), description: text, directAliases: z.array(text).min(1) }).strict(),
    helpEnglish: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,32}$/), description: text, directAliases: z.array(text).min(1) }).strict(),
    history: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,32}$/), description: text, directAliases: z.array(text).min(1) }).strict(),
    cancel: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,32}$/), description: text, directAliases: z.array(text).min(1) }).strict()
  }).strict(),
  buttons: z.object({
    home: z.object({ start: button, history: button, help: button }).strict(),
    history: z.object({ previous: button, next: button }).strict(),
    moderation: z.object({ approve: button, reject: button }).strict(),
    draft: z.object({
      rename: button,
      addText: button,
      editText: button,
      addFiles: button,
      preview: button,
      cancel: button,
      back: button,
      submit: button
    }).strict()
  }).strict(),
  modals: z.object({
    start: z.object({ title: text, titleField: textField, contentField: textField }).strict(),
    rename: z.object({ title: text, titleField: textField }).strict(),
    addText: z.object({ title: text, contentField: textField }).strict(),
    editText: z.object({ title: text, contentField: text }).strict()
  }).strict(),
  content: z.object({
    submission: z.object({
      untitled: text,
      publicFallbackTitle: text,
      attachmentOne: text,
      attachmentMany: text,
      textPartOne: text,
      textPartMany: text,
      textField: text,
      textContinuationField: text,
      truncatedField: text,
      truncatedDescription: text,
      attachmentsField: text,
      attachmentsOnly: text,
      attachmentBullet: text,
      ellipsis: text,
      unnamedAttachment: text,
      purgedAuthor: text
    }).strict(),
    home: z.object({ title: text, footer: text }).strict(),
    intake: z.object({
      welcome: text,
      startHint: text,
      portalEnabledHint: text,
      titleLegacyInvalid: text,
      inReviewHint: text,
      tooManyFiles: text,
      attachmentPrompt: text,
      dashboard: z.object({
        title: text,
        description: text,
        descriptionWithNotice: text,
        titleField: text,
        contentField: text,
        contentValue: text,
        nextField: text,
        nextValue: text,
        footer: text
      }).strict(),
      preview: z.object({ title: text, description: text, footer: text }).strict(),
      textEditor: z.object({
        title: text,
        description: text,
        selectorPlaceholder: text,
        optionLabel: text,
        optionDescription: text
      }).strict(),
      draftUnavailable: text,
      noEditableText: text,
      submittedForReview: text,
      actionInvalid: text,
      textSelectInvalid: text,
      textNoLongerEditable: text,
      modalInvalid: text,
      textInvalid: text,
      titleInvalid: text,
      draftMissing: text,
      privateChatMissing: text,
      existingDraftNotice: text
    }).strict(),
    history: z.object({
      title: text,
      emptyDescription: text,
      footer: text,
      entry: text,
      helpTitle: text,
      helpDescription: text,
      helpFooter: text,
      status: z.object({
        DRAFT: text,
        IN_REVIEW: text,
        APPROVED: text,
        REJECTED: text,
        PUBLISHING: text,
        PUBLISHED: text,
        PUBLISH_FAILED: text,
        CANCELLED: text,
        EXPIRED: text
      }).strict()
    }).strict(),
    moderation: z.object({
      newTitle: text,
      newDescription: text,
      referenceField: text,
      submittedByField: text,
      submittedByValue: text,
      attachmentsField: text,
      internalReferenceFooter: submissionIdMarker,
      approvedTitle: text,
      rejectedTitle: text,
      approvedDescription: text,
      rejectedDescription: text,
      decidedByField: text,
      invalidAction: text,
      wrongChannel: text,
      guildMissing: text,
      unauthorized: text,
      cardInvalid: text,
      stale: text,
      approvedConfirmation: text,
      rejectedConfirmation: text,
      cardUpdateFailed: text
    }).strict(),
    public: z.object({ title: text, author: text, description: text, footer: referenceMarker }).strict(),
    notifications: z.object({ accepted: text, rejected: text }).strict(),
    system: z.object({
      messageProcessingFailed: text,
      privateCommandOnly: text,
      commandFailed: text,
      selectInvalid: text,
      selectFailed: text,
      modalInvalid: text,
      modalFailed: text,
      buttonInvalid: text,
      buttonFailed: text
    }).strict(),
    errors: z.object({
      fileRejected: text,
      fileTooLarge: text,
      fileTypeNotAllowed: text,
      fileHostNotAllowed: text,
      fileFetchFailed: text,
      dailyLimit: text,
      submissionTooLong: text,
      messageRateLimit: text,
      tooManyAttachments: text,
      textWouldBeTooLong: text,
      draftUnexpectedState: text,
      draftNotOpen: text,
      messageAlreadyAssigned: text,
      submissionCannotBeSent: text,
      submissionNeedsMaterial: text
    }).strict()
  }).strict()
}).strict();

export type MessageConfig = z.infer<typeof messageConfigSchema>;
export type ButtonConfig = z.infer<typeof button>;

export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/{{([a-zA-Z0-9_]+)}}/g, (placeholder, key: string) => {
    const value = values[key];
    return value === undefined ? placeholder : String(value);
  });
}

export function buttonStyle(style: ButtonConfig['style']): ButtonStyle {
  const styles: Record<ButtonConfig['style'], ButtonStyle> = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success: ButtonStyle.Success,
    danger: ButtonStyle.Danger
  };
  return styles[style];
}

export function embedColor(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

export function loadMessageConfig(fileName = process.env.MESSAGE_CONFIG_FILE ?? 'config/message_config.json'): MessageConfig {
  const path = resolve(process.cwd(), fileName);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error('Could not load message configuration from ' + path, { cause: error });
  }
  return messageConfigSchema.parse(raw);
}

// The bot loads its message catalogue once at startup. A malformed catalogue prevents an
// incomplete or partly hard-coded user interface from being deployed.
export const messages = loadMessageConfig();
