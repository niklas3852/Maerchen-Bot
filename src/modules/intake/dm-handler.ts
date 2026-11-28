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
import { embedColor, formatMessage, messages } from '../../config/messages.js';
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
import { portalIntakeEnabledFor, portalIntakeHint } from './portal-link.js';

export interface IntakeDependencies {
  config: Pick<
    AppConfig,
    | 'discordGuildId'
    | 'interactionSigningSecret'
    | 'maxFilesPerSubmission'
    | 'maxSubmissionCharacters'
    | 'maxSubmissionsPerDay'
    | 'dailyLimitBypassUserIds'
    | 'maxDmMessagesPerMinute'
    | 'portalIntakeEnabled'
    | 'portalIntakePilotUserIds'
    | 'portalPublicUrl'
  >;
  repository: SubmissionRepository;
  attachments: AttachmentService;
}

function isStartCommand(value: string): boolean {
  return messages.commands.start.directAliases.map((alias) => alias.toLowerCase()).includes(value.toLowerCase());
}

function isCancelCommand(value: string): boolean {
  return messages.commands.cancel.directAliases.map((alias) => alias.toLowerCase()).includes(value.toLowerCase());
}

function titleIsValid(value: string): value is string {
  return value.trim().length > 0 && value.trim().length <= 180;
}

function textIsValid(value: string): value is string {
  return value.trim().length > 0 && value.trim().length <= 4_000;
}

function welcomeText(): string {
  return messages.content.intake.welcome;
}

export function createStartModal(authorId: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'create', authorId, submissionId: null }, secret))
    .setTitle(messages.modals.start.title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('title')
          .setLabel(messages.modals.start.titleField.label)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(messages.modals.start.titleField.placeholder)
          .setMaxLength(180)
          .setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel(messages.modals.start.contentField.label)
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(messages.modals.start.contentField.placeholder)
          .setMaxLength(4_000)
          .setRequired(false)
      )
    );
}

function renameModal(authorId: string, submissionId: string, secret: string): ModalBuilder {
  const title = new TextInputBuilder()
    .setCustomId('title')
    .setLabel(messages.modals.rename.titleField.label)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(messages.modals.rename.titleField.placeholder)
    .setMaxLength(180)
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'rename', authorId, submissionId }, secret))
    .setTitle(messages.modals.rename.title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(title)
    );
}

function addTextModal(authorId: string, submissionId: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createIntakeModalId({ action: 'addText', authorId, submissionId }, secret))
    .setTitle(messages.modals.addText.title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel(messages.modals.addText.contentField.label)
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(messages.modals.addText.contentField.placeholder)
          .setMaxLength(4_000)
          .setRequired(true)
      )
    );
}

function editTextModal(authorId: string, partId: string, content: string, secret: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(createTextEditModalId({ authorId, partId }, secret))
    .setTitle(messages.modals.editText.title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('content')
          .setLabel(messages.modals.editText.contentField)
          .setStyle(TextInputStyle.Paragraph)
          .setValue(content)
          .setMaxLength(4_000)
          .setRequired(true)
      )
    );
}

function textOptionLabel(content: string, ordinal: number): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  return formatMessage(messages.content.intake.textEditor.optionLabel, {
    ordinal,
    excerpt: compact.length > 72
      ? compact.slice(0, 72 - messages.content.submission.ellipsis.length) + messages.content.submission.ellipsis
      : compact
  });
}

async function detailOrThrow(repository: SubmissionRepository, submissionId: string): Promise<SubmissionDetail> {
  const detail = await repository.getDetail(submissionId);
  if (!detail) {
    throw new ConflictError(messages.content.intake.draftMissing);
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
    await replyWithDashboard(message, draft.id, dependencies, content);
    return;
  }
  await showHomePanel(message, content, dependencies);
}

async function refreshDraftPanelAfterModal(
  interaction: ModalSubmitInteraction,
  submissionId: string,
  dependencies: IntakeDependencies,
  notice?: string
): Promise<void> {
  if (!interaction.channel) {
    throw new ConflictError(messages.content.intake.privateChatMissing);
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
      portalIntakeEnabledFor(dependencies.config, message.author.id)
        ? portalIntakeHint(dependencies.config)
        : isStartCommand(text) ? messages.content.intake.startHint : welcomeText(),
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
        messages.content.intake.titleLegacyInvalid
      );
      return;
    }
    await dependencies.repository.setTitle(draft.id, message.author.id, text);
    await replyWithDashboard(message, draft.id, dependencies);
    return;
  }

  if (draft.draftStage !== 'CONTENT') {
    await showHomePanel(message, messages.content.intake.inReviewHint, dependencies);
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
      formatMessage(messages.content.intake.tooManyFiles, { maxFiles: dependencies.config.maxFilesPerSubmission })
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
          name: attachment.name ?? messages.content.submission.unnamedAttachment,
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
      } else if (portalIntakeEnabledFor(dependencies.config, interaction.user.id)) {
        await interaction.deferUpdate();
        await interaction.editReply(intakeHomeMessage(portalIntakeHint(dependencies.config)));
      } else {
        await interaction.showModal(createStartModal(interaction.user.id, dependencies.config.interactionSigningSecret));
      }
      return true;
    }
    await interaction.reply({ content: messages.content.system.buttonInvalid, ephemeral: true });
    return true;
  }

  if (!interaction.customId.startsWith('draft:')) {
    return false;
  }

  const payload = parseDraftButtonId(interaction.customId, dependencies.config.interactionSigningSecret);
  if (!payload || payload.authorId !== interaction.user.id) {
    await interaction.reply({ content: messages.content.intake.actionInvalid, ephemeral: true });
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
        messages.content.intake.attachmentPrompt
      )
    );
    return true;
  }
  if (payload.action === 'editText') {
    await interaction.deferUpdate();
    const draft = await dependencies.repository.getOpenDraft(interaction.user.id);
    if (!draft || draft.id !== payload.submissionId) {
      await interaction.editReply({
        content: messages.content.intake.draftUnavailable,
        embeds: [],
        components: []
      });
      return true;
    }
    const parts = await dependencies.repository.listEditableTextParts(draft.id, interaction.user.id);
    if (parts.length === 0) {
      await interaction.editReply({
        content: messages.content.intake.noEditableText,
        embeds: [],
        components: []
      });
      return true;
    }
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(embedColor(messages.colors.orange))
          .setTitle(messages.content.intake.textEditor.title)
          .setDescription(messages.content.intake.textEditor.description)
      ],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(createTextSelectId({ authorId: interaction.user.id, submissionId: draft.id }, dependencies.config.interactionSigningSecret))
            .setPlaceholder(messages.content.intake.textEditor.selectorPlaceholder)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
              parts.slice(0, 25).map((part) => ({
                label: textOptionLabel(part.content, part.ordinal),
                value: part.id,
                description: formatMessage(messages.content.intake.textEditor.optionDescription, { characters: part.content.length })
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
      ? messages.content.intake.submittedForReview
      : messages.content.intake.draftUnavailable;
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
    content: messages.content.intake.actionInvalid,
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
    await interaction.reply({ content: messages.content.intake.textSelectInvalid, ephemeral: true });
    return true;
  }

  const part = await dependencies.repository.getEditableTextPart(interaction.user.id, partId);
  if (!part || part.submissionId !== payload.submissionId) {
    await interaction.reply({ content: messages.content.intake.textNoLongerEditable, ephemeral: true });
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
      await interaction.editReply(messages.content.intake.modalInvalid);
      return true;
    }

    const content = interaction.fields.getTextInputValue('content').trim();
    if (!textIsValid(content)) {
      await interaction.editReply(messages.content.intake.textInvalid);
      return true;
    }

    const part = await dependencies.repository.getEditableTextPart(interaction.user.id, editPayload.partId);
    if (!part) {
      await interaction.editReply(messages.content.intake.textNoLongerEditable);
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
    await interaction.editReply(messages.content.intake.modalInvalid);
    return true;
  }

  if (payload.action === 'create' && portalIntakeEnabledFor(dependencies.config, interaction.user.id)) {
    await interaction.editReply(portalIntakeHint(dependencies.config));
    return true;
  }

  if (payload.action === 'addText') {
    const content = interaction.fields.getTextInputValue('content').trim();
    if (!textIsValid(content)) {
      await interaction.editReply(messages.content.intake.textInvalid);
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
    await interaction.editReply(messages.content.intake.titleInvalid);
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
    dailyLimitBypassUserIds: dependencies.config.dailyLimitBypassUserIds,
    maxCharacters: dependencies.config.maxSubmissionCharacters
  });
  await refreshDraftPanelAfterModal(
    interaction,
    result.submission.id,
    dependencies,
    result.kind === 'existing' ? messages.content.intake.existingDraftNotice : undefined
  );
  return true;
}

export function isExpectedUserError(error: unknown): error is UserFacingError | ConflictError {
  return error instanceof UserFacingError || error instanceof ConflictError;
}
