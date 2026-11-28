import type { Message, MessageCreateOptions, TextBasedChannel } from 'discord.js';

import type { SubmissionRepository } from '../../db/repository.js';

type DirectMessageChannel = TextBasedChannel;
export type DirectMessagePanelOptions = Pick<
  MessageCreateOptions,
  'content' | 'embeds' | 'components' | 'allowedMentions'
>;

const panelQueues = new Map<string, Promise<unknown>>();

async function serializePanelOperation<T>(authorId: string, operation: () => Promise<T>): Promise<T> {
  const previous = panelQueues.get(authorId) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  panelQueues.set(authorId, current);
  try {
    return await current;
  } finally {
    if (panelQueues.get(authorId) === current) {
      panelQueues.delete(authorId);
    }
  }
}

async function removeOwnedMessage(channel: DirectMessageChannel, messageId: string): Promise<void> {
  try {
    const message = await channel.messages.fetch(messageId);
    if (message.author.bot) {
      await message.delete();
    }
  } catch {
    // The message may already have been deleted manually or by Discord.
  }
}

/**
 * One-time housekeeping for panels created before their message IDs were persisted.
 * Only interactive bot messages are removed; decision and other plain notifications stay intact.
 */
async function removeLegacyInteractivePanels(channel: DirectMessageChannel, keepMessageId: string): Promise<void> {
  try {
    const recent = await channel.messages.fetch({ limit: 50 });
    await Promise.all(
      recent
        .filter((message) => message.id !== keepMessageId && message.author.bot && message.components.length > 0)
        .map((message) => message.delete().catch(() => undefined))
    );
  } catch {
    // A missing read-history permission must never block an otherwise valid submission flow.
  }
}

export async function renderDirectMessagePanel(
  channel: DirectMessageChannel,
  authorId: string,
  submissionId: string | null,
  options: DirectMessagePanelOptions,
  repository: SubmissionRepository
): Promise<Message> {
  return serializePanelOperation(authorId, async () => {
    const current = await repository.getDirectMessagePanel(authorId);
    if (current) {
      try {
        const message = await channel.messages.fetch(current.messageId);
        if (message.author.bot) {
          const updated = await message.edit(options);
          const replaced = await repository.recordDirectMessagePanel({
            authorId,
            messageId: updated.id,
            submissionId
          });
          if (replaced && replaced.messageId !== updated.id) {
            await removeOwnedMessage(channel, replaced.messageId);
          }
          return updated;
        }
      } catch {
        // A fresh panel is created below when the remembered message is unavailable.
      }
    }

    if (!channel.isSendable()) {
      throw new Error('The direct-message channel is not sendable.');
    }
    const created = await channel.send(options);
    const replaced = await repository.recordDirectMessagePanel({ authorId, messageId: created.id, submissionId });
    if (replaced && replaced.messageId !== created.id) {
      await removeOwnedMessage(channel, replaced.messageId);
    }
    await removeLegacyInteractivePanels(channel, created.id);
    return created;
  });
}

export async function clearDirectMessagePanel(
  channel: DirectMessageChannel,
  authorId: string,
  repository: SubmissionRepository
): Promise<void> {
  await serializePanelOperation(authorId, async () => {
    const current = await repository.clearDirectMessagePanel(authorId);
    if (current) {
      await removeOwnedMessage(channel, current.messageId);
    }
  });
}
