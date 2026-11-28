import { InteractionContextType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { messages } from '../src/config/messages.js';
import { directMessageCommands } from '../src/discord/commands.js';

describe('private slash commands', () => {
  it('registers the complete command set for bot DMs only', () => {
    expect(directMessageCommands.map((command) => command.name)).toEqual([
      messages.commands.start.name,
      messages.commands.help.name,
      messages.commands.helpEnglish.name,
      messages.commands.history.name,
      messages.commands.cancel.name
    ]);

    for (const command of directMessageCommands) {
      expect(command.contexts).toEqual([InteractionContextType.BotDM]);
    }
  });
});
