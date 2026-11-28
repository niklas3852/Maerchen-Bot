import type { ButtonInteraction, GuildMember } from 'discord.js';
import type pino from 'pino';

import type { AppConfig } from '../../config/env.js';
import { formatMessage, messages } from '../../config/messages.js';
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
    await interaction.reply({ content: messages.content.moderation.invalidAction, ephemeral: true });
    return true;
  }
  if (
    interaction.guildId !== dependencies.config.discordGuildId ||
    interaction.channelId !== dependencies.config.moderationChannelId
  ) {
    await interaction.reply({ content: messages.content.moderation.wrongChannel, ephemeral: true });
    return true;
  }

  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;
  if (!guild) {
    await interaction.editReply(messages.content.moderation.guildMissing);
    return true;
  }
  const member = await guild.members.fetch(interaction.user.id);
  if (!hasModeratorRole(member, dependencies.config.moderatorRoleIds)) {
    await interaction.editReply(messages.content.moderation.unauthorized);
    return true;
  }

  const detail = await dependencies.repository.getDetail(payload.submissionId);
  if (!detail || detail.moderationMessageId !== interaction.message.id) {
    await interaction.editReply(messages.content.moderation.cardInvalid);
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
    await interaction.editReply(messages.content.moderation.stale);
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
      ? messages.content.moderation.approvedConfirmation
      : messages.content.moderation.rejectedConfirmation;
  await interaction.editReply(
    cardUpdated
      ? confirmation
      : formatMessage(messages.content.moderation.cardUpdateFailed, { confirmation })
  );
  return true;
}
