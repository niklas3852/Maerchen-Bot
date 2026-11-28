import {
  ActionRowBuilder,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Message,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from 'discord.js';

import type { AppConfig } from '../../config/env.js';
import { ConflictError, UserFacingError } from '../../domain/errors.js';
import type { SubmissionDetail } from '../../domain/submission.js';
import type { NewAttachment, SubmissionRepository } from '../../db/repository.js';
import { draftDashboard, draftPreview, intakeHomeMessage } from '../../discord/messages.js';
import type { AttachmentService } from '../../services/attachment-service.js';
import {
  createIntakeModalId,
  createTextEditModalId,
  createTextSelectId,
  parseDraftButtonId,
  parseIntakeModalId,
  parseTextEditModalId,
  parseTextSelectId
} from '../../utils/interaction-id.js';
import { clearDirectMessagePanel, renderDirectMessagePanel } from './direct-message-panel.js';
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

function textIsValid(value: string): value is string {
  return value.trim().length > 0 && value.trim().length <= 4_000;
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

function renameModal(authorId: string, submissionId: string, secret: string): ModalBuilder {
  const title = new TextInputBuilder()
    .setCustomId('title')
    .setLabel('Titel')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Neuen Titel eingeben')
    .setMaxLength(180)
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'rename', authorId, submissionId }, secret))
    .setTitle('Titel ändern')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(title)
    );
}

function addTextModal(authorId: string, submissionId: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'addText', authorId, submissionId }, secret))
    .setTitle('Text ergänzen')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel('Dein Text')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Du kannst weitere Abschnitte später genauso ergänzen.')
          .setMaxLength(4_000)
          .setRequired(true)
      )
    );
}

function editTextModal(authorId: string, partId: string, content: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createTextEditModalId({ authorId, partId }, secret))
    .setTitle('Text bearbeiten')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel('Dein Text')
          .setStyle(TextInputStyle.Paragraph)
          .setValue(content)
          .setMaxLength(4_000)
          .setRequired(true)
      )
    );
}

function textOptionLabel(content: string, ordinal: number): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  return 'Abschnitt ' + ordinal + ' · ' + (compact.length > 72 ? compact.slice(0, 71) + '…' : compact);
}

async function detailOrThrow(repository: SubmissionRepository, submissionId: string): Promise<SubmissionDetail> {
  const detail = await repository.getDetail(submissionId);
  if (!detail) {
    throw new ConflictError('Der Entwurf konnte nicht mehr gefunden werden.');
  }
  return detail;
}

async function replyWithDashboard(
  message: Message,
  submissionId: string,
  dependencies: IntakeDependencies,
  notice?: string
): Promise<void> {
  const detail = await detailOrThrow(dependencies.repository, submissionId);
  await renderDirectMessagePanel(
    message.channel,
    message.author.id,
    submissionId,
    draftDashboard(detail, dependencies.config.interactionSigningSecret, notice),
    dependencies.repository
  );
}

async function showHomePanel(message: Message, content: string, dependencies: IntakeDependencies): Promise<void> {
  await renderDirectMessagePanel(
    message.channel,
    message.author.id,
    null,
    intakeHomeMessage(content),
    dependencies.repository
  );
}

/** Keeps recoverable validation failures on the one persistent DM panel as well. */
export async function renderDirectMessageError(
  message: Message,
  content: string,
  dependencies: IntakeDependencies
): Promise<void> {
  const draft = await dependencies.repository.getOpenDraft(message.author.id);
  if (draft) {
    await replyWithDashboard(message, draft.id, dependencies, '⚠️ ' + content);
    return;
  }
  await showHomePanel(message, '⚠️ ' + content, dependencies);
}

async function refreshDraftPanelAfterModal(
  interaction: ModalSubmitInteraction,
  submissionId: string,
  dependencies: IntakeDependencies,
  notice?: string
): Promise<void> {
  if (!interaction.channel) {
    throw new ConflictError('Der private Chat konnte nicht mehr gefunden werden.');
  }
  const detail = await detailOrThrow(dependencies.repository, submissionId);
  await renderDirectMessagePanel(
    interaction.channel,
    interaction.user.id,
    submissionId,
    draftDashboard(detail, dependencies.config.interactionSigningSecret, notice),
    dependencies.repository
  );
  await interaction.deleteReply();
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
    await showHomePanel(
      message,
      isStartCommand(text) ? 'Klicke auf „Neue Einsendung“, dann trägst du Titel und auf Wunsch den ersten Text direkt ein.' : welcomeText(),
      dependencies
    );
    return;
  }

  if (isCancelCommand(text)) {
    await dependencies.repository.cancelDraft(draft.id, message.author.id);
    await clearDirectMessagePanel(message.channel, message.author.id, dependencies.repository);
    return;
  }

  if (draft.draftStage === 'TITLE') {
    if (!titleIsValid(text)) {
      await replyWithDashboard(
        message,
        draft.id,
        dependencies,
        '⚠️ Für diesen älteren Entwurf brauche ich noch einen Titel mit höchstens 180 Zeichen.'
      );
      return;
    }
    await dependencies.repository.setTitle(draft.id, message.author.id, text);
    await replyWithDashboard(message, draft.id, dependencies);
    return;
  }

  if (draft.draftStage !== 'CONTENT') {
    await showHomePanel(message, 'Diese Einsendung ist bereits unterwegs. Über „Meine Einsendungen“ siehst du jederzeit den aktuellen Stand.', dependencies);
    return;
  }

  if (isStartCommand(text)) {
    await replyWithDashboard(message, draft.id, dependencies);
    return;
  }

  if (message.attachments.size > dependencies.config.maxFilesPerSubmission) {
    await replyWithDashboard(
      message,
      draft.id,
      dependencies,
      '⚠️ In einer Einsendung sind höchstens ' + dependencies.config.maxFilesPerSubmission + ' Dateien möglich.'
    );
    return;
  }
  if (!text && message.attachments.size === 0) {
    return;
  }

  const attachments: NewAttachment[] = [];
  try {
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

    const result = await dependencies.repository.appendPart(
      draft.id,
      message.author.id,
      message.id,
      text,
      attachments,
      dependencies.config.maxSubmissionCharacters,
      dependencies.config.maxFilesPerSubmission
    );
    if (result === 'already_processed') {
      await dependencies.attachments.discard(attachments);
    }
  } catch (error) {
    await dependencies.attachments.discard(attachments);
    throw error;
  }
  await replyWithDashboard(message, draft.id, dependencies);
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
      await interaction.deferUpdate();
      await interaction.editReply(helpMessage());
      return true;
    }
    if (interaction.customId === 'home:history') {
      await interaction.deferUpdate();
      const history = await dependencies.repository.listForAuthor(interaction.user.id, 1, historyPageSize);
      await interaction.editReply(
        historyMessage(interaction.user.id, 1, history, dependencies.config.interactionSigningSecret)
      );
      return true;
    }
    if (interaction.customId === 'home:start') {
      const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
      if (draft) {
        await interaction.deferUpdate();
        await interaction.editReply(
          draftDashboard(
            await detailOrThrow(dependencies.repository, draft.id),
            dependencies.config.interactionSigningSecret
          )
        );
      } else {
        await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
      }
      return true;
    }
    await interaction.reply({ content: 'Diese Schaltfläche ist nicht mehr gültig. Bitte öffne eine neue Übersicht.', ephemeral: true });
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

  if (payload.action === 'rename') {
    await interaction.showModal(
      renameModal(interaction.user.id, payload.submissionId, dependencies.config.interactionSigningSecret)
    );
    return true;
  }
  if (payload.action === 'add' || payload.action === 'addText') {
    await interaction.showModal(addTextModal(interaction.user.id, payload.submissionId, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'addFiles') {
    await interaction.deferUpdate();
    const detail = await detailOrThrow(dependencies.repository, payload.submissionId);
    await interaction.editReply(
      draftDashboard(
        detail,
        dependencies.config.interactionSigningSecret,
        '📎 Schick Bilder oder PDFs jetzt einfach als normale Nachricht hier in den Chat.'
      )
    );
    return true;
  }
  if (payload.action === 'editText') {
    await interaction.deferUpdate();
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!draft || draft.id !== payload.submissionId) {
      await interaction.editReply({
        content: 'Dieser Entwurf ist nicht mehr offen. Über „Meine Einsendungen“ siehst du den aktuellen Stand.',
        embeds: [],
        components: []
      });
      return true;
    }
    const parts = await dependencies.repository.listEditableTextParts(draft.id, interaction.user.id);
    if (parts.length === 0) {
      await interaction.editReply({
        content: 'Für diesen Entwurf gibt es noch keinen Text zum Bearbeiten.',
        embeds: [],
        components: []
      });
      return true;
    }
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xf59e0b)
          .setTitle('🖊️ Text bearbeiten')
          .setDescription('Wähle den Abschnitt aus, den du ändern möchtest.')
      ],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(createTextSelectId({ authorId: interaction.user.id, submissionId: draft.id }, dependencies.config.interactionSigningSecret))
            .setPlaceholder('Textabschnitt auswählen')
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
              parts.slice(0, 25).map((part) => ({
                label: textOptionLabel(part.content, part.ordinal),
                value: part.id,
                description: part.content.length + ' Zeichen'
              }))
            )
        )
      ]
    });
    return true;
  }

  await interaction.deferUpdate();
  const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
  if (!draft || draft.id !== payload.submissionId) {
    const submission = await dependencies.repository.getSubmissionForAuthor(payload.submissionId, interaction.user.id);
    const content = submission?.status === 'IN_REVIEW'
      ? '📨 Diese Einsendung ist bereits sicher beim Team und wird geprüft.'
      : 'Dieser Entwurf ist nicht mehr offen. Über „Meine Einsendungen“ siehst du den aktuellen Stand.';
    await interaction.editReply({ content, embeds: [], components: [] });
    return true;
  }
  if (payload.action === 'preview') {
    const detail = await detailOrThrow(dependencies.repository, draft.id);
    await interaction.editReply(draftPreview(detail, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'back') {
    const detail = await detailOrThrow(dependencies.repository, draft.id);
    await interaction.editReply(draftDashboard(detail, dependencies.config.interactionSigningSecret));
    return true;
  }
  if (payload.action === 'cancel') {
    await dependencies.repository.cancelDraft(draft.id, interaction.user.id);
    if (interaction.channel) {
      await clearDirectMessagePanel(interaction.channel, interaction.user.id, dependencies.repository);
    } else {
      await dependencies.repository.clearDirectMessagePanel(interaction.user.id);
    }
    await interaction.message.delete().catch(() => undefined);
    return true;
  }

  if (payload.action === 'submit') {
    await dependencies.repository.submitDraft(draft.id, interaction.user.id);
    if (interaction.channel) {
      await clearDirectMessagePanel(interaction.channel, interaction.user.id, dependencies.repository);
    } else {
      await dependencies.repository.clearDirectMessagePanel(interaction.user.id);
    }
    await interaction.message.delete().catch(() => undefined);
    return true;
  }

  await interaction.editReply({
    content: 'Diese Entwurfsaktion ist nicht mehr gültig. Bitte öffne deinen Entwurf erneut.',
    components: []
  });
  return true;
}

export async function handleTextPartSelect(
  interaction: StringSelectMenuInteraction,
  dependencies: IntakeDependencies
): Promise<boolean> {
  if (interaction.guildId || !interaction.customId.startsWith('text-select:')) {
    return false;
  }

  const payload = parseTextSelectId(interaction.customId, dependencies.config.interactionSigningSecret);
  const partId = interaction.values[0];
  if (!payload || payload.authorId !== interaction.user.id || !partId) {
    await interaction.reply({ content: 'Diese Textauswahl ist nicht mehr gültig.', ephemeral: true });
    return true;
  }

  const part = await dependencies.repository.getEditableTextPart(interaction.user.id, partId);
  if (!part || part.submissionId !== payload.submissionId) {
    await interaction.reply({ content: 'Dieser Textabschnitt kann nicht mehr bearbeitet werden.', ephemeral: true });
    return true;
  }

  await interaction.showModal(
    editTextModal(interaction.user.id, part.id, part.content, dependencies.config.interactionSigningSecret)
  );
  return true;
}

export async function handleIntakeModal(
  interaction: ModalSubmitInteraction,
  dependencies: IntakeDependencies
): Promise<boolean> {
  if (interaction.guildId) {
    return false;
  }

  const isTextEdit = interaction.customId.startsWith('text-edit:');
  const isIntakeModal = interaction.customId.startsWith('intake-modal:');
  if (!isTextEdit && !isIntakeModal) {
    return false;
  }

  await interaction.deferReply();

  if (isTextEdit) {
    const editPayload = parseTextEditModalId(interaction.customId, dependencies.config.interactionSigningSecret);
    if (!editPayload || editPayload.authorId !== interaction.user.id) {
      await interaction.editReply('Dieses Formular ist nicht mehr gültig.');
      return true;
    }

    const content = interaction.fields.getTextInputValue('content').trim();
    if (!textIsValid(content)) {
      await interaction.editReply('Bitte gib einen Text mit höchstens 4.000 Zeichen ein.');
      return true;
    }

    const part = await dependencies.repository.getEditableTextPart(interaction.user.id, editPayload.partId);
    if (!part) {
      await interaction.editReply('Dieser Textabschnitt kann nicht mehr bearbeitet werden.');
      return true;
    }
    await dependencies.repository.updateTextPart(
      interaction.user.id,
      part.id,
      content,
      dependencies.config.maxSubmissionCharacters
    );
    await refreshDraftPanelAfterModal(interaction, part.submissionId, dependencies);
    return true;
  }

  const payload = parseIntakeModalId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || payload.authorId !== interaction.user.id) {
    await interaction.editReply('Dieses Formular ist nicht mehr gültig.');
    return true;
  }

  if (payload.action === 'addText') {
    const content = interaction.fields.getTextInputValue('content').trim();
    if (!textIsValid(content)) {
      await interaction.editReply('Bitte gib einen Text mit höchstens 4.000 Zeichen ein.');
      return true;
    }
    await dependencies.repository.appendPart(
      payload.submissionId!,
      interaction.user.id,
      interaction.id,
      content,
      [],
      dependencies.config.maxSubmissionCharacters,
      dependencies.config.maxFilesPerSubmission
    );
    await refreshDraftPanelAfterModal(interaction, payload.submissionId!, dependencies);
    return true;
  }

  const title = interaction.fields.getTextInputValue('title').trim();
  if (!titleIsValid(title)) {
    await interaction.editReply('Bitte gib einen Titel mit höchstens 180 Zeichen ein.');
    return true;
  }

  if (payload.action === 'rename') {
    await dependencies.repository.renameDraft(payload.submissionId!, interaction.user.id, title);
    await refreshDraftPanelAfterModal(interaction, payload.submissionId!, dependencies);
    return true;
  }

  const content = interaction.fields.getTextInputValue('content').trim();
  const result = await dependencies.repository.createDraftWithInitialContent({
    guildId: dependencies.config.discordGuildId,
    authorId: interaction.user.id,
    authorTag: interaction.user.tag,
    title,
    content,
    interactionId: interaction.id,
    dailyLimit: dependencies.config.maxSubmissionsPerDay,
    maxCharacters: dependencies.config.maxSubmissionCharacters
  });
  await refreshDraftPanelAfterModal(
    interaction,
    result.submission.id,
    dependencies,
    result.kind === 'existing' ? 'ℹ️ Du hast bereits einen offenen Entwurf. Hier kannst du ihn direkt weiter bearbeiten.' : undefined
  );
  return true;
}

export function isExpectedUserError(error: unknown): error is UserFacingError | ConflictError {
  return error instanceof UserFacingError || error instanceof ConflictError;
}
