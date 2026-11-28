import { Client, GatewayIntentBits, Partials, type ButtonInteraction } from 'discord.js';

import { loadConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { Database } from './db/database.js';
import { SubmissionRepository } from './db/repository.js';
import {
  handleIntakeButton,
  handleIntakeModal,
  handleDirectMessage,
  isExpectedUserError
} from './modules/intake/dm-handler.js';
import { handleHistoryButton } from './modules/intake/history.js';
import { handleModerationButton } from './modules/moderation/interaction-handler.js';
import { handleDirectMessageSlashCommand } from './modules/intake/slash-commands.js';
import { AttachmentService } from './services/attachment-service.js';
import { ClamAvScanner } from './services/clamav.js';
import { startHealthServer } from './services/health.js';
import { ObjectStorage } from './services/object-storage.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = new Database(config);
  const repository = new SubmissionRepository(database);
  const storage = new ObjectStorage(config);
  const scanner = new ClamAvScanner(config, logger);
  const attachments = new AttachmentService(config, scanner, storage);
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent],
    partials: [Partials.Channel]
  });

  await database.ping();
  const healthServer = await startHealthServer(config.healthPort, database, logger, () => client.isReady());
  client.once('ready', () => {
    logger.info({ userId: client.user?.id }, 'discord bot connected');
  });

  client.on('messageCreate', async (message) => {
    try {
      await handleDirectMessage(message, {
        config,
        repository,
        attachments
      });
    } catch (error) {
      logger.error({ err: error, authorId: message.author.id }, 'direct message processing failed');
      const content = isExpectedUserError(error)
        ? error.message
        : 'Deine Nachricht konnte gerade nicht verarbeitet werden. Bitte versuche es später erneut.';
      await message.reply({ content, allowedMentions: { repliedUser: false } }).catch(() => undefined);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    if (interaction.isChatInputCommand()) {
      try {
        await handleDirectMessageSlashCommand(interaction, {
          config,
          repository
        });
      } catch (error) {
        logger.error({ err: error, interactionId: interaction.id }, 'slash command processing failed');
        const content = isExpectedUserError(error)
          ? error.message
          : 'Der Befehl konnte gerade nicht verarbeitet werden. Bitte versuche es später erneut.';
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(content).catch(() => undefined);
        } else {
          await interaction.reply({ content }).catch(() => undefined);
        }
      }
      return;
    }

    if (!interaction.isButton()) {
      if (!interaction.isModalSubmit()) {
        return;
      }

      try {
        await handleIntakeModal(interaction, {
          config,
          repository,
          attachments
        });
      } catch (error) {
        logger.error({ err: error, interactionId: interaction.id }, 'modal processing failed');
        const content = isExpectedUserError(error)
          ? error.message
          : 'Das Formular konnte gerade nicht verarbeitet werden. Bitte versuche es später erneut.';
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(content).catch(() => undefined);
        } else {
          await interaction.reply({ content }).catch(() => undefined);
        }
      }
      return;
    }

    try {
      const handledByHistory = await handleHistoryButton(interaction, {
        config,
        repository
      });
      if (handledByHistory) {
        return;
      }

      const handledByIntake = await handleIntakeButton(interaction, {
        config,
        repository,
        attachments
      });
      if (handledByIntake) {
        return;
      }

      await handleModerationButton(interaction as ButtonInteraction, {
        config,
        repository
      });
    } catch (error) {
      logger.error({ err: error, interactionId: interaction.id }, 'button processing failed');
      const fallback = 'Die Aktion konnte nicht verarbeitet werden. Bitte versuche es erneut oder informiere die Administration.';
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(fallback).catch(() => undefined);
      } else {
        await interaction.reply({ content: fallback, ephemeral: true }).catch(() => undefined);
      }
    }
  });

  client.on('error', (error) => logger.error({ err: error }, 'discord client error'));
  await client.login(config.discordToken);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'graceful shutdown started');
    healthServer.close();
    client.destroy();
    await database.close();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
