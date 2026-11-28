import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type ButtonInteraction,
  type Message,
  type MessageCreateOptions
} from 'discord.js';

import type { AppConfig } from '../../config/env.js';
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
  if (['!hilfe', '/hilfe', '!help', '/help'].includes(normalized)) {
    return 'help';
  }
  if (
    ['!einsendungen', '/einsendungen', '!meine-einsendungen', '/meine-einsendungen'].includes(
      normalized
    )
  ) {
    return 'history';
  }
  return null;
}

function statusLabel(status: SubmissionStatus): string {
  const labels: Record<SubmissionStatus, string> = {
    DRAFT: '📝 Entwurf',
    IN_REVIEW: '🕐 In Prüfung',
    APPROVED: '✅ Angenommen – Veröffentlichung geplant',
    REJECTED: '❌ Abgelehnt',
    PUBLISHING: '📨 Angenommen – wird veröffentlicht',
    PUBLISHED: '🎄 Veröffentlicht',
    PUBLISH_FAILED: '⚠️ Angenommen – Veröffentlichung wird geprüft',
    CANCELLED: '🗑️ Abgebrochen',
    EXPIRED: '⌛ Entwurf abgelaufen'
  };
  return labels[status];
}

function compactTitle(submission: Submission): string {
  const title = submission.title?.trim() || 'Ohne Titel';
  return title.length > 80 ? title.slice(0, 79) + '…' : title;
}

function historyLine(submission: Submission): string {
  const date = Math.floor(submission.createdAt.getTime() / 1_000);
  return [
    '**' + submission.reference + '** — ' + statusLabel(submission.status),
    compactTitle(submission),
    '<t:' + date + ':d>'
  ].join('\n');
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
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(createHistoryButtonId({ authorId, page: previousPage }, secret))
        .setLabel('Zurück')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(currentPage <= 1),
      new ButtonBuilder()
        .setCustomId(createHistoryButtonId({ authorId, page: nextPage }, secret))
        .setLabel('Weiter')
        .setStyle(ButtonStyle.Secondary)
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
          .setColor(0xf59e0b)
          .setTitle('📚 Deine Einsendungen')
          .setDescription('Du hast bisher noch keine Einsendungen erstellt. Mit „Neue Einsendung“ geht es los.')
      ],
      components: startIntakeComponents(),
      allowedMentions: { parse: [] }
    };
  }

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle('📚 Deine Einsendungen')
    .setDescription(history.items.map(historyLine).join('\n\n'))
    .setFooter({ text: 'Seite ' + page + ' von ' + totalPages + ' · ' + history.total + ' Einsendungen' });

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
        .setColor(0xf59e0b)
        .setTitle('✨ Hilfe für Einsendungen')
        .setDescription(
          [
            '🎁 **Neue Einsendung** — direkt per Button beginnen',
            '📚 **!einsendungen** oder **/einsendungen** — Status und Übersicht ansehen',
            '❔ **!hilfe** oder **/help** — diese Übersicht anzeigen',
            '🗑️ **!abbrechen** — deinen aktuellen Entwurf verwerfen'
          ].join('\n')
        )
        .setFooter({ text: 'Sende Inhalte und erlaubte Dateien erst nach dem Titel.' })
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
      content: 'Diese Übersicht gehört nicht zu deinem Account.',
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
