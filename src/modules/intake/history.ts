import {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  type ButtonInteraction,
  type Message,
  type MessageCreateOptions
} from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import { buttonStyle, embedColor, formatMessage, messages } from '../../config/messages.js';
import type { SubmissionHistoryPage, SubmissionRepository } from '../../db/repository.js';
import type { Submission, SubmissionStatus } from '../../domain/submission.js';
import { startIntakeComponents } from '../../discord/messages.js';
import { createHistoryButtonId, parseHistoryButtonId } from '../../utils/interaction-id.js';
import { renderDirectMessagePanel } from './direct-message-panel.js';

export const historyPageSize = 8;

export interface HistoryDependencies {
  config: Pick<AppConfig, 'interactionSigningSecret'>;
  repository: SubmissionRepository;
}

type DirectCommand = 'help' | 'history' | null;

function parseCommand(text: string): DirectCommand {
  const normalized = text.trim().toLowerCase();
  if (
    [...messages.commands.help.directAliases, ...messages.commands.helpEnglish.directAliases]
      .map((command) => command.toLowerCase())
      .includes(normalized)
  ) {
    return 'help';
  }
  if (messages.commands.history.directAliases.map((command) => command.toLowerCase()).includes(normalized)) {
    return 'history';
  }
  return null;
}

function statusLabel(status: SubmissionStatus): string {
  return messages.content.history.status[status];
}

function compactTitle(submission: Submission): string {
  const title = submission.title?.trim() || messages.content.submission.untitled;
  return title.length > 80
    ? title.slice(0, 80 - messages.content.submission.ellipsis.length) + messages.content.submission.ellipsis
    : title;
}

function historyLine(submission: Submission): string {
  const date = Math.floor(submission.createdAt.getTime() / 1_000);
  return formatMessage(messages.content.history.entry, {
    reference: submission.reference,
    status: statusLabel(submission.status),
    title: compactTitle(submission),
    date: '<t:' + date + ':d>'
  });
}

function historyComponents(
  authorId: string,
  currentPage: number,
  totalPages: number,
  secret: string
): ActionRowBuilder<ButtonBuilder>[] {
  if (totalPages <= 1) {
    return [];
  }

  const previousPage = Math.max(1, currentPage - 1);
  const nextPage = Math.min(totalPages, currentPage + 1);
  const previous = messages.buttons.history.previous;
  const next = messages.buttons.history.next;
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(createHistoryButtonId({ authorId, page: previousPage }, secret))
        .setLabel(previous.label)
        .setEmoji(previous.emoji)
        .setStyle(buttonStyle(previous.style))
        .setDisabled(currentPage <= 1),
      new ButtonBuilder()
        .setCustomId(createHistoryButtonId({ authorId, page: nextPage }, secret))
        .setLabel(next.label)
        .setEmoji(next.emoji)
        .setStyle(buttonStyle(next.style))
        .setDisabled(currentPage >= totalPages)
    )
  ];
}

export type CommonMessageOptions = Pick<MessageCreateOptions, 'embeds' | 'components' | 'allowedMentions'>;

export function historyMessage(
  authorId: string,
  page: number,
  history: SubmissionHistoryPage,
  secret: string
): CommonMessageOptions {
  const totalPages = Math.max(1, Math.ceil(history.total / historyPageSize));
  if (history.total === 0) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(embedColor(messages.colors.orange))
          .setTitle(messages.content.history.title)
          .setDescription(messages.content.history.emptyDescription)
      ],
      components: startIntakeComponents(),
      allowedMentions: { parse: [] }
    };
  }

  const embed = new EmbedBuilder()
    .setColor(embedColor(messages.colors.orange))
    .setTitle(messages.content.history.title)
    .setDescription(history.items.map(historyLine).join('\n\n'))
    .setFooter({ text: formatMessage(messages.content.history.footer, { page, totalPages, total: history.total }) });

  return {
    embeds: [embed],
    components: [...historyComponents(authorId, page, totalPages, secret), ...startIntakeComponents()],
    allowedMentions: { parse: [] }
  };
}

export function helpMessage(): CommonMessageOptions {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(embedColor(messages.colors.orange))
        .setTitle(messages.content.history.helpTitle)
        .setDescription(messages.content.history.helpDescription)
        .setFooter({ text: messages.content.history.helpFooter })
    ],
    components: startIntakeComponents(),
    allowedMentions: { parse: [] }
  };
}

export async function handleDirectCommand(
  message: Message,
  dependencies: HistoryDependencies
): Promise<boolean> {
  if (message.author.bot || message.guildId) {
    return false;
  }

  const command = parseCommand(message.content);
  if (command === 'help') {
    const draft = await dependencies.repository.getOpenDraft(message.author.id);
    await renderDirectMessagePanel(
      message.channel,
      message.author.id,
      draft?.id ?? null,
      helpMessage(),
      dependencies.repository
    );
    return true;
  }
  if (command === 'history') {
    const history = await dependencies.repository.listForAuthor(message.author.id, 1, historyPageSize);
    const draft = await dependencies.repository.getOpenDraft(message.author.id);
    await renderDirectMessagePanel(
      message.channel,
      message.author.id,
      draft?.id ?? null,
      historyMessage(message.author.id, 1, history, dependencies.config.interactionSigningSecret),
      dependencies.repository
    );
    return true;
  }
  return false;
}

export async function handleHistoryButton(
  interaction: ButtonInteraction,
  dependencies: HistoryDependencies
): Promise<boolean> {
  if (!interaction.customId.startsWith('history:') || interaction.guildId) {
    return false;
  }

  const payload = parseHistoryButtonId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || payload.authorId !== interaction.user.id) {
    await interaction.reply({
      content: messages.content.intake.actionInvalid,
      ephemeral: true
    });
    return true;
  }

  await interaction.deferUpdate();
  const first = await dependencies.repository.listForAuthor(interaction.user.id, payload.page, historyPageSize);
  const totalPages = Math.max(1, Math.ceil(first.total / historyPageSize));
  const page = Math.min(payload.page, totalPages);
  const history =
    page === payload.page
      ? first
      : await dependencies.repository.listForAuthor(interaction.user.id, page, historyPageSize);

  await interaction.editReply(historyMessage(interaction.user.id, page, history, dependencies.config.interactionSigningSecret));
  return true;
}
