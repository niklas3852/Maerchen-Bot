import type { ButtonInteraction, Message } from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import { ConflictError, UserFacingError } from '../../domain/errors.js';
import type { SubmissionRepository } from '../../db/repository.js';
import type { AttachmentService } from '../../services/attachment-service.js';
import { draftComponents, startIntakeComponents } from '../../discord/messages.js';
import { handleDirectCommand } from './history.js';

export interface IntakeDependencies {
  config: Pick<
    AppConfig,
    | 'discordGuildId'
    | 'interactionSigningSecret'
    | 'maxFilesPerSubmission'
    | 'maxSubmissionCharacters'
    | 'maxSubmissionsPerDay'
    | 'maxDmMessagesPerMinute'
  >;
  repository: SubmissionRepository;
  attachments: AttachmentService;
}

function isStartCommand(value: string): boolean {
  return ['!start', '/start', 'start', '!einsenden', '/einsenden', 'einsenden'].includes(value.toLowerCase());
}

function isCancelCommand(value: string): boolean {
  return ['!abbrechen', '/abbrechen', 'abbrechen', '!cancel', '/cancel', 'cancel'].includes(value.toLowerCase());
}

export async function handleDirectMessage(message: Message, dependencies: IntakeDependencies): Promise<void> {
  if (message.author.bot || message.guildId) {
    return;
  }

  await dependencies.repository.enforceDirectMessageRate(
    message.author.id,
    dependencies.config.maxDmMessagesPerMinute
  );

  if (await handleDirectCommand(message, dependencies)) {
    return;
  }

  const text = message.content.trim();
  const draft = await dependencies.repository.getOpenDraft(message.author.id);

  if (!draft) {
    if (isStartCommand(text)) {
      await dependencies.repository.createDraft({
        guildId: dependencies.config.discordGuildId,
        authorId: message.author.id,
        authorTag: message.author.tag,
        dailyLimit: dependencies.config.maxSubmissionsPerDay
      });
      await message.reply({
        content: 'Wie lautet der Titel deiner Einsendung?',
        allowedMentions: { repliedUser: false }
      });
      return;
    }

    await message.reply({
      content:
        'Willkommen beim Märchenland. Starte eine neue Einsendung per Button oder schreibe !start. Danach frage ich Titel, Text und erlaubte Dateien ab.',
      components: startIntakeComponents(),
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (isCancelCommand(text)) {
    await dependencies.repository.cancelDraft(draft.id, message.author.id);
    await message.reply({
      content: 'Dein Entwurf wurde abgebrochen und nicht an die Moderation gesendet.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (draft.draftStage === 'TITLE') {
    if (!text) {
      await message.reply({
        content: 'Bitte sende einen Titel als Text.',
        allowedMentions: { repliedUser: false }
      });
      return;
    }
    if (text.length > 180) {
      await message.reply({
        content: 'Der Titel darf höchstens 180 Zeichen lang sein.',
        allowedMentions: { repliedUser: false }
      });
      return;
    }

    await dependencies.repository.setTitle(draft.id, message.author.id, text);
    await message.reply({
      content:
        'Danke! Sende jetzt den Inhalt deiner Einsendung. Du kannst Text, Bilder oder PDF-Dateien in mehreren Nachrichten schicken. Mit !abbrechen kannst du jederzeit stoppen.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (draft.draftStage !== 'CONTENT') {
    await message.reply({
      content: 'Diese Einsendung wird bereits verarbeitet. Starte bitte erst eine neue Einsendung, wenn der Vorgang abgeschlossen ist.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (isStartCommand(text)) {
    await message.reply({
      content: 'Du hast bereits einen offenen Entwurf. Sende weitere Inhalte oder nutze !abbrechen.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (message.attachments.size > dependencies.config.maxFilesPerSubmission) {
    await message.reply({
      content: 'Diese Nachricht enthält zu viele Dateien. Bitte sende höchstens ' + dependencies.config.maxFilesPerSubmission + ' Dateien auf einmal.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }
  if (!text && message.attachments.size === 0) {
    return;
  }

  const attachments = [];
  for (const attachment of message.attachments.values()) {
    attachments.push(
      await dependencies.attachments.ingest(draft.id, message.id, {
        id: attachment.id,
        url: attachment.url,
        name: attachment.name ?? 'attachment',
        contentType: attachment.contentType,
        size: attachment.size
      })
    );
  }

  await dependencies.repository.appendPart(
    draft.id,
    message.author.id,
    message.id,
    text,
    attachments,
    dependencies.config.maxSubmissionCharacters,
    dependencies.config.maxFilesPerSubmission
  );
  await message.reply({
    content:
      'Gespeichert. Du kannst weitere Inhalte senden oder die Einsendung jetzt verbindlich an die Moderation geben.',
    components: draftComponents(draft.id),
    allowedMentions: { repliedUser: false }
  });
}

export async function handleIntakeButton(
  interaction: ButtonInteraction,
  dependencies: IntakeDependencies
): Promise<boolean> {
  if (!interaction.customId.startsWith('intake:') || interaction.guildId) {
    return false;
  }

  await interaction.deferUpdate();
  if (interaction.customId === 'intake:start') {
    const draft = await dependencies.repository.createDraft({
      guildId: dependencies.config.discordGuildId,
      authorId: interaction.user.id,
      authorTag: interaction.user.tag,
      dailyLimit: dependencies.config.maxSubmissionsPerDay
    });
    await interaction.message.edit({
      content:
        draft.draftStage === 'TITLE'
          ? 'Wie lautet der Titel deiner Einsendung?'
          : 'Du hast bereits einen offenen Entwurf. Sende weitere Inhalte oder breche ihn mit !abbrechen ab.',
      components: []
    });
    return true;
  }

  const [kind, submissionId] = interaction.customId.split(':').slice(1);
  if ((kind !== 'submit' && kind !== 'cancel') || !submissionId) {
    return true;
  }

  const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
  if (!draft || draft.id !== submissionId) {
    await interaction.followUp({
      content: 'Dieser Entwurf ist nicht mehr offen oder gehört nicht zu dir.',
      ephemeral: true
    });
    return true;
  }

  if (kind === 'cancel') {
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    await interaction.message.edit({
      content: 'Dein Entwurf wurde abgebrochen und nicht an die Moderation gesendet.',
      components: []
    });
    return true;
  }

  const submitted = await dependencies.repository.submitDraft(draft.id, interaction.user.id);
  await interaction.message.edit({
    content:
      'Danke! Deine Einsendung ' + submitted.reference + ' wurde sicher gespeichert und an die Moderation weitergeleitet.',
    components: []
  });
  return true;
}

export function isExpectedUserError(error: unknown): error is UserFacingError | ConflictError {
  return error instanceof UserFacingError || error instanceof ConflictError;
}
