import type { ChatInputCommandInteraction, MessageCreateOptions } from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { draftDashboard, intakeHomeMessage } from '../../discord/messages.js';
import { ConflictError } from '../../domain/errors.js';
import { createStartModal } from './dm-handler.js';
import { clearDirectMessagePanel, renderDirectMessagePanel } from './direct-message-panel.js';
import { helpMessage, historyMessage, historyPageSize } from './history.js';

export interface SlashCommandDependencies {
  config: Pick<AppConfig, 'interactionSigningSecret'>;
  repository: SubmissionRepository;
}

async function replaceSlashResponseWithPanel(
  interaction: ChatInputCommandInteraction,
  submissionId: string | null,
  options: MessageCreateOptions,
  repository: SubmissionRepository
): Promise<void> {
  if (!interaction.channel) {
    throw new ConflictError('Der private Chat konnte nicht mehr gefunden werden.');
  }
  await renderDirectMessagePanel(
    interaction.channel,
    interaction.user.id,
    submissionId,
    options,
    repository
  );
  // Slash-command acknowledgements must not leave a second bot message behind.
  await interaction.deleteReply().catch(() => undefined);
}

export async function handleDirectMessageSlashCommand(
  interaction: ChatInputCommandInteraction,
  dependencies: SlashCommandDependencies
): Promise<boolean> {
  if (interaction.guildId) {
    return false;
  }

  if (interaction.commandName === 'hilfe' || interaction.commandName === 'help') {
    await interaction.deferReply();
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    await replaceSlashResponseWithPanel(interaction, draft?.id ?? null, helpMessage(), dependencies.repository);
    return true;
  }
  if (interaction.commandName === 'einsendungen') {
    await interaction.deferReply();
    const [history, draft] = await Promise.all([
      dependencies.repository.listForAuthor(interaction.user.id, 1, historyPageSize),
      dependencies.repository.getOpenDraft(interaction.user.id)
    ]);
    await replaceSlashResponseWithPanel(
      interaction,
      draft?.id ?? null,
      historyMessage(interaction.user.id, 1, history, dependencies.config.interactionSigningSecret),
      dependencies.repository
    );
    return true;
  }
  if (interaction.commandName === 'start') {
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (draft) {
      await interaction.deferReply();
      const detail = await dependencies.repository.getDetail(draft.id);
      if (!detail) {
        throw new ConflictError('Der offene Entwurf konnte nicht mehr gefunden werden.');
      }
      await replaceSlashResponseWithPanel(
        interaction,
        draft.id,
        draftDashboard(detail, dependencies.config.interactionSigningSecret),
        dependencies.repository
      );
      return true;
    }
    await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (interaction.commandName === 'abbrechen') {
    await interaction.deferReply();
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!draft) {
      await replaceSlashResponseWithPanel(
        interaction,
        null,
        intakeHomeMessage('Du hast aktuell keinen offenen Entwurf.'),
        dependencies.repository
      );
      return true;
    }
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    if (interaction.channel) {
      await clearDirectMessagePanel(interaction.channel, interaction.user.id, dependencies.repository);
    } else {
      await dependencies.repository.clearDirectMessagePanel(interaction.user.id);
    }
    await interaction.deleteReply().catch(() => undefined);
    return true;
  }

  return false;
}
