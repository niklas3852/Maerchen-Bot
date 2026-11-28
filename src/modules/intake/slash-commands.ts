import type { ChatInputCommandInteraction } from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { createStartModal } from './dm-handler.js';
import { helpMessage, historyMessage, historyPageSize } from './history.js';

export interface SlashCommandDependencies {
  config: Pick<AppConfig, 'interactionSigningSecret'>;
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
    await interaction.deferReply();
    const history = await dependencies.repository.listForAuthor(interaction.user.id, 1, historyPageSize);
    await interaction.editReply(
      historyMessage(interaction.user.id, 1, history, dependencies.config.interactionSigningSecret)
    );
    return true;
  }
  if (interaction.commandName === 'start') {
    await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (interaction.commandName === 'abbrechen') {
    await interaction.deferReply();
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!draft) {
      await interaction.editReply('Du hast aktuell keinen offenen Entwurf.');
      return true;
    }
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    await interaction.editReply('Dein Entwurf wird nicht an die Moderation gesendet. Seine gespeicherten Inhalte werden jetzt sicher entfernt.');
    return true;
  }

  return false;
}
