import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const botSource = readFileSync(resolve(process.cwd(), 'src/bot.ts'), 'utf8');
const clearCommandsSource = readFileSync(resolve(process.cwd(), 'src/discord/clear-commands.ts'), 'utf8');

describe('Discord gateway architecture', () => {
  it('uses only guild interactions and does not process user messages, commands or forms', () => {
    expect(botSource).toContain('intents: [GatewayIntentBits.Guilds]');
    expect(botSource).toContain("client.on('interactionCreate'");
    expect(botSource).not.toContain("client.on('messageCreate'");
    expect(botSource).not.toContain('isChatInputCommand');
    expect(botSource).not.toContain('isModalSubmit');
    expect(botSource).not.toContain('isStringSelectMenu');
  });

  it('keeps only moderation buttons interactive and provides a command-removal migration step', () => {
    expect(botSource).toContain('handleModerationButton');
    expect(botSource).not.toContain('handleIntakeButton');
    expect(clearCommandsSource).toContain('Routes.applicationCommands(config.discordApplicationId)');
    expect(clearCommandsSource).toContain('body: []');
  });
});
