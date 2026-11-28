import type { ChatInputCommandInteraction } from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { helpMessage, historyMessage } from './history.js';

const historyPageSize = 8;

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
    const draft = await dependencies.repository.createDraft({
      guildId: dependencies.config.discordGuildId,
      authorId: interaction.user.id,
      authorTag: interaction.user.tag,
      dailyLimit: dependencies.config.maxSubmissionsPerDay
    });
    await interaction.reply(
      draft.draftStage === 'TITLE'
        ? 'Wie lautet der Titel deiner Einsendung?'
        : 'Du hast bereits einen offenen Entwurf. Sende weitere Inhalte oder breche ihn mit /abbrechen ab.'
    );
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
