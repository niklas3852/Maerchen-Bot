import type { ChatInputCommandInteraction } from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { draftDashboard } from '../../discord/messages.js';
import { createStartModal } from './dm-handler.js';
import { helpMessage, historyMessage, historyPageSize } from './history.js';

export interface SlashCommandDependencies {
  config: Pick<
    AppConfig,
    'discordGuildId' | 'interactionSigningSecret' | 'maxSubmissionsPerDay'
  >;
  repository: SubmissionRepository;
}

export async function handleDirectMessageSlashCommand(
  interaction: ChatInputCommandInteraction,
  dependencies: SlashCommandDependencies
): Promise<boolean> {
  if (interaction.guildId) {
    return false;
  }

  if (interaction.commandName === 'hilfe' || interaction.commandName === 'help') {
    await interaction.reply(helpMessage());
    return true;
  }
  if (interaction.commandName === 'einsendungen') {
    const history = await dependencies.repository.listForAuthor(interaction.user.id, 1, historyPageSize);
    await interaction.reply(
      historyMessage(interaction.user.id, 1, history, dependencies.config.interactionSigningSecret)
    );
    return true;
  }
  if (interaction.commandName === 'start') {
    const existing = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!existing) {
      await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
      return true;
    }
    if (existing.draftStage === 'TITLE') {
      await interaction.reply('Dieser Entwurf wartet noch auf seinen Titel. Schreib ihn einfach als nächste Nachricht.');
      return true;
    }
    const detail = await dependencies.repository.getDetail(existing.id);
    if (!detail) {
      await interaction.reply('Der Entwurf konnte nicht mehr gefunden werden. Bitte starte neu.');
      return true;
    }
    await interaction.reply(draftDashboard(detail, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (interaction.commandName === 'abbrechen') {
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!draft) {
      await interaction.reply('Du hast aktuell keinen offenen Entwurf.');
      return true;
    }
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    await interaction.reply('Dein Entwurf wurde abgebrochen und nicht an die Moderation gesendet.');
    return true;
  }

  return false;
}
