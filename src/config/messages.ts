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

export const messageConfigSchema = z.object({
  version: z.literal(1),
  colors: z.object({ orange: color, green: color, red: color }).strict(),
  buttons: z.object({
    moderation: z.object({ approve: button, reject: button }).strict()
  }).strict(),
  content: z.object({
    submission: z.object({
      untitled: text,
      publicFallbackTitle: text,
      attachmentOne: text,
      attachmentMany: text,
      textField: text,
      textContinuationField: text,
      truncatedField: text,
      truncatedDescription: text,
      attachmentsField: text,
      attachmentsOnly: text,
      ellipsis: text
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
      cardUpdateFailed: text,
      actionFailed: text
    }).strict(),
    public: z.object({ title: text, author: text, description: text, footer: referenceMarker }).strict(),
    notifications: z.object({ submitted: text, accepted: text, rejected: text }).strict()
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
// incomplete or partly hard-coded Discord message from being deployed.
export const messages = loadMessageConfig();
