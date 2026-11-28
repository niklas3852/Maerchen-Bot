import type { ButtonInteraction, GuildMember } from 'discord.js';
import type pino from 'pino';

import type { AppConfig } from '../../config/env.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { moderationComponents, moderationDecisionEmbed } from '../../discord/messages.js';
import { parseReviewButtonId } from '../../utils/interaction-id.js';

export interface ModerationDependencies {
  config: Pick<AppConfig, 'discordGuildId' | 'moderationChannelId' | 'moderatorRoleIds' | 'interactionSigningSecret'>;
  repository: SubmissionRepository;
  logger: pino.Logger;
}

function hasModeratorRole(member: GuildMember, allowedRoleIds: string[]): boolean {
  return allowedRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

export async function handleModerationButton(
  interaction: ButtonInteraction,
  dependencies: ModerationDependencies
): Promise<boolean> {
  if (!interaction.customId.startsWith('review:')) {
    return false;
  }

  const payload = parseReviewButtonId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || !interaction.inGuild()) {
    await interaction.reply({ content: 'Ungültige Moderationsaktion.', ephemeral: true });
    return true;
  }
  if (
    interaction.guildId !== dependencies.config.discordGuildId ||
    interaction.channelId !== dependencies.config.moderationChannelId
  ) {
    await interaction.reply({ content: 'Diese Aktion ist nur im Moderationskanal erlaubt.', ephemeral: true });
    return true;
  }

  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;
  if (!guild) {
    await interaction.editReply('Der Server konnte nicht aufgelöst werden.');
    return true;
  }
  const member = await guild.members.fetch(interaction.user.id);
  if (!hasModeratorRole(member, dependencies.config.moderatorRoleIds)) {
    await interaction.editReply('Du hast keine Berechtigung, Einsendungen zu moderieren.');
    return true;
  }

  const detail = await dependencies.repository.getDetail(payload.submissionId);
  if (!detail || detail.moderationMessageId !== interaction.message.id) {
    await interaction.editReply('Diese Moderationskarte ist nicht mehr gültig.');
    return true;
  }

  const decision = await dependencies.repository.decide({
    submissionId: payload.submissionId,
    expectedReviewVersion: payload.reviewVersion,
    approved: payload.action === 'approve',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag
  });
  if (decision.kind === 'stale') {
    await interaction.editReply('Diese Einsendung wurde bereits entschieden oder die Karte ist veraltet.');
    return true;
  }

  let cardUpdated = true;
  const changed = await dependencies.repository.getDetail(payload.submissionId);
  if (changed) {
    try {
      await interaction.message.edit({
        embeds: [
          moderationDecisionEmbed(
            changed,
            payload.action === 'approve' ? 'approved' : 'rejected',
            interaction.user.tag
          )
        ],
        components: moderationComponents(changed, dependencies.config.interactionSigningSecret, true),
        allowedMentions: { parse: [] }
      });
    } catch (error) {
      cardUpdated = false;
      dependencies.logger.error(
        { err: error, interactionId: interaction.id, submissionId: payload.submissionId },
        'moderation card update failed after a persisted decision'
      );
    }
  }

  const confirmation = payload.action === 'approve'
      ? 'Angenommen. Die Veröffentlichung wird jetzt zuverlässig im Hintergrund ausgeführt.'
      : 'Abgelehnt. Die einsendende Person wird benachrichtigt.';
  await interaction.editReply(
    cardUpdated
      ? confirmation
      : confirmation + ' Die Entscheidung wurde gespeichert; die Moderationskarte konnte nur nicht aktualisiert werden.'
  );
  return true;
}
