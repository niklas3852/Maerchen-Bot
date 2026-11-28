import { REST, Routes } from 'discord.js';

import { loadDiscordCommandConfig } from '../config/env.js';
import { directMessageCommands } from './commands.js';

async function main(): Promise<void> {
  const config = loadDiscordCommandConfig();
  const rest = new REST({ version: '10' }).setToken(config.discordToken);
  await rest.put(Routes.applicationCommands(config.discordApplicationId), {
    body: directMessageCommands
  });
  console.log('Discord-DM-Befehle wurden registriert.');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
