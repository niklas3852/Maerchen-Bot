import {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Message,
  type ModalSubmitInteraction
} from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import { ConflictError, UserFacingError } from '../../domain/errors.js';
import type { Submission, SubmissionDetail } from '../../domain/submission.js';
import type { SubmissionRepository } from '../../db/repository.js';
import { draftDashboard, draftPreview, startIntakeComponents } from '../../discord/messages.js';
import type { AttachmentService } from '../../services/attachment-service.js';
import { createIntakeModalId, parseDraftButtonId, parseIntakeModalId } from '../../utils/interaction-id.js';
import { handleDirectCommand, helpMessage, historyMessage, historyPageSize } from './history.js';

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

function titleIsValid(value: string): value is string {
  return value.trim().length > 0 && value.trim().length <= 180;
}

function welcomeText(): string {
  return 'Willkommen beim Märchenland. Mit „Neue Einsendung“ geht es Schritt für Schritt los. Deine Beiträge bleiben ein Entwurf, bis du sie am Ende selbst bestätigst.';
}

export function createStartModal(authorId: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'create', authorId, submissionId: null }, secret))
    .setTitle('Neue Einsendung')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('title')
          .setLabel('Titel')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Wie soll deine Einsendung heißen?')
          .setMaxLength(180)
          .setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel('Text (optional)')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Du kannst deinen Text auch später in mehreren Nachrichten schicken.')
          .setMaxLength(4_000)
          .setRequired(false)
      )
    );
}

function renameModal(authorId: string, submission: Submission, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'rename', authorId, submissionId: submission.id }, secret))
    .setTitle('Titel ändern')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('title')
          .setLabel('Titel')
          .setStyle(TextInputStyle.Short)
          .setValue(submission.title ?? '')
          .setMaxLength(180)
          .setRequired(true)
      )
    );
}

async function detailOrThrow(repository: SubmissionRepository, submissionId: string): Promise<SubmissionDetail> {
  const detail = await repository.getDetail(submissionId);
  if (!detail) {
    throw new ConflictError('Der Entwurf konnte nicht mehr gefunden werden.');
  }
  return detail;
}

async function replyWithDashboard(message: Message, submissionId: string, dependencies: IntakeDependencies): Promise<void> {
  const detail = await detailOrThrow(dependencies.repository, submissionId);
  await message.reply({
    ...draftDashboard(detail, dependencies.config.interactionSigningSecret),
    allowedMentions: { parse: [], repliedUser: false }
  });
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
    await message.reply({
      content: isStartCommand(text) ? 'Klicke auf „Neue Einsendung“, dann trägst du Titel und auf Wunsch den ersten Text direkt ein.' : welcomeText(),
      components: startIntakeComponents(),
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (isCancelCommand(text)) {
    await dependencies.repository.cancelDraft(draft.id, message.author.id);
    await message.reply({
      content: 'Dein Entwurf wurde gelöscht und nicht an das Team geschickt.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (draft.draftStage === 'TITLE') {
    if (!titleIsValid(text)) {
      await message.reply({
        content: 'Für diesen älteren Entwurf brauche ich noch einen Titel mit höchstens 180 Zeichen.',
        allowedMentions: { repliedUser: false }
      });
      return;
    }
    await dependencies.repository.setTitle(draft.id, message.author.id, text);
    await message.reply({
      content: 'Der Titel ist gespeichert. Schick jetzt Text, Bilder oder PDFs – du kannst mehrere Nachrichten senden.',
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (draft.draftStage !== 'CONTENT') {
    await message.reply({
      content: 'Diese Einsendung ist bereits unterwegs. Über „Meine Einsendungen“ siehst du jederzeit den aktuellen Stand.',
      components: startIntakeComponents(),
      allowedMentions: { repliedUser: false }
    });
    return;
  }

  if (isStartCommand(text)) {
    await replyWithDashboard(message, draft.id, dependencies);
    return;
  }

  if (message.attachments.size > dependencies.config.maxFilesPerSubmission) {
    await message.reply({
      content: 'In einer Einsendung sind höchstens ' + dependencies.config.maxFilesPerSubmission + ' Dateien möglich.',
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
  await replyWithDashboard(message, draft.id, dependencies);
}

async function showExistingDraft(
  interaction: ButtonInteraction,
  draft: Submission,
  dependencies: IntakeDependencies
): Promise<void> {
  if (draft.draftStage === 'TITLE') {
    await interaction.reply('Dieser Entwurf wartet noch auf seinen Titel. Schreib ihn einfach als nächste Nachricht.');
    return;
  }
  await interaction.reply(draftDashboard(await detailOrThrow(dependencies.repository, draft.id), dependencies.config.interactionSigningSecret));
}

export async function handleIntakeButton(
  interaction: ButtonInteraction,
  dependencies: IntakeDependencies
): Promise<boolean> {
  if (interaction.guildId) {
    return false;
  }

  if (interaction.customId.startsWith('home:')) {
    if (interaction.customId === 'home:help') {
      await interaction.reply(helpMessage());
      return true;
    }
    if (interaction.customId === 'home:history') {
      const history = await dependencies.repository.listForAuthor(interaction.user.id, 1, historyPageSize);
      await interaction.reply(
        historyMessage(interaction.user.id, 1, history, dependencies.config.interactionSigningSecret)
      );
      return true;
    }
    if (interaction.customId === 'home:start') {
      const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
      if (draft) {
        await showExistingDraft(interaction, draft, dependencies);
      } else {
        await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
      }
      return true;
    }
    return true;
  }

  if (!interaction.customId.startsWith('draft:')) {
    return false;
  }

  const payload = parseDraftButtonId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || payload.authorId !== interaction.user.id) {
    await interaction.reply({ content: 'Dieser Entwurf gehört nicht zu deinem Account.', ephemeral: true });
    return true;
  }

  const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
  if (!draft || draft.id !== payload.submissionId) {
    await interaction.reply({
      content: 'Dieser Entwurf ist nicht mehr offen. Über „Meine Einsendungen“ siehst du den aktuellen Stand.',
      ephemeral: true
    });
    return true;
  }

  if (payload.action === 'rename') {
    await interaction.showModal(renameModal(interaction.user.id, draft, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'add') {
    await interaction.reply('Schick jetzt einfach Text, Bilder oder PDFs. Du kannst so viele Nachrichten senden, wie du für deine Einsendung brauchst.');
    return true;
  }

  await interaction.deferUpdate();
  const detail = await detailOrThrow(dependencies.repository, draft.id);
  if (payload.action === 'preview') {
    await interaction.message.edit(draftPreview(detail, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'back') {
    await interaction.message.edit(draftDashboard(detail, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'cancel') {
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    await interaction.message.edit({
      content: 'Dein Entwurf wurde gelöscht und nicht an das Team geschickt.',
      embeds: [],
      components: []
    });
    return true;
  }

  const submitted = await dependencies.repository.submitDraft(draft.id, interaction.user.id);
  await interaction.message.edit({
    content:
      'Deine Einsendung ' + submitted.reference + ' ist jetzt sicher beim Team. Du bekommst hier Bescheid, sobald es eine Entscheidung gibt.',
    embeds: [],
    components: []
  });
  return true;
}

export async function handleIntakeModal(
  interaction: ModalSubmitInteraction,
  dependencies: IntakeDependencies
): Promise<boolean> {
  if (interaction.guildId || !interaction.customId.startsWith('intake-modal:')) {
    return false;
  }

  const payload = parseIntakeModalId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || payload.authorId !== interaction.user.id) {
    await interaction.reply({ content: 'Dieses Formular ist nicht mehr gültig.', ephemeral: true });
    return true;
  }

  const title = interaction.fields.getTextInputValue('title').trim();
  if (!titleIsValid(title)) {
    await interaction.reply('Bitte gib einen Titel mit höchstens 180 Zeichen ein.');
    return true;
  }

  if (payload.action === 'rename') {
    await dependencies.repository.renameDraft(payload.submissionId!, interaction.user.id, title);
    const detail = await detailOrThrow(dependencies.repository, payload.submissionId!);
    await interaction.reply(draftDashboard(detail, dependencies.config.interactionSigningSecret));
    return true;
  }

  const existing = await dependencies.repository.getOpenDraft(interaction.user.id);
  if (existing) {
    if (existing.draftStage === 'TITLE') {
      await interaction.reply('Dieser Entwurf wartet noch auf seinen Titel. Schreib ihn einfach als nächste Nachricht.');
    } else {
      await interaction.reply(
        draftDashboard(
          await detailOrThrow(dependencies.repository, existing.id),
          dependencies.config.interactionSigningSecret
        )
      );
    }
    return true;
  }

  const draft = await dependencies.repository.createDraft({
    guildId: dependencies.config.discordGuildId,
    authorId: interaction.user.id,
    authorTag: interaction.user.tag,
    dailyLimit: dependencies.config.maxSubmissionsPerDay
  });
  await dependencies.repository.setTitle(draft.id, interaction.user.id, title);
  const content = interaction.fields.getTextInputValue('content').trim();
  if (content) {
    await dependencies.repository.appendPart(
      draft.id,
      interaction.user.id,
      interaction.id,
      content,
      [],
      dependencies.config.maxSubmissionCharacters,
      dependencies.config.maxFilesPerSubmission
    );
  }

  await interaction.reply(
    draftDashboard(await detailOrThrow(dependencies.repository, draft.id), dependencies.config.interactionSigningSecret)
  );
  return true;
}

export function isExpectedUserError(error: unknown): error is UserFacingError | ConflictError {
  return error instanceof UserFacingError || error instanceof ConflictError;
}
