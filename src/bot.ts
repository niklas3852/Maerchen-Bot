import { Client, GatewayIntentBits, type ButtonInteraction } from 'discord.js';

import { loadConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { messages } from './config/messages.js';
import { Database } from './db/database.js';
import { SubmissionRepository } from './db/repository.js';
import { applyDiscordBotPresence } from './discord/presence.js';
import { handleModerationButton } from './modules/moderation/interaction-handler.js';
import { startHealthServer } from './services/health.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = new Database(config);
  const repository = new SubmissionRepository(database);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  await database.ping();
  const healthServer = await startHealthServer(config.healthPort, database, logger, () => client.isReady());
  client.once('ready', () => {
    applyDiscordBotPresence(client.user);
    logger.info({ userId: client.user?.id }, 'discord bot connected');
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isButton() || !interaction.customId.startsWith('review:')) {
      return;
    }

    try {
      await handleModerationButton(interaction as ButtonInteraction, {
        config,
        repository,
        logger
      });
    } catch (error) {
      logger.error(
        { err: error, interactionId: interaction.id, customId: interaction.customId },
        'moderation button processing failed'
      );
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(messages.content.moderation.actionFailed).catch(() => undefined);
      } else {
        await interaction.reply({ content: messages.content.moderation.actionFailed, ephemeral: true }).catch(() => undefined);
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
