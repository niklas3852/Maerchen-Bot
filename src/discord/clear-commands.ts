import { REST, Routes } from 'discord.js';

import { loadDiscordCommandConfig } from '../config/env.js';

/**
 * Deletes the application's global slash commands. Run once during the deployment
 * that switches from the former Discord-DM intake to the web portal.
 */
async function main(): Promise<void> {
  const config = loadDiscordCommandConfig();
  const rest = new REST({ version: '10' }).setToken(config.discordToken);
  await rest.put(Routes.applicationCommands(config.discordApplicationId), { body: [] });
  console.log('Discord-Slash-Befehle wurden entfernt.');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
