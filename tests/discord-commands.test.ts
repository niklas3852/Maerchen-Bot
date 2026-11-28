import { InteractionContextType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { directMessageCommands } from '../src/discord/commands.js';

describe('private slash commands', () => {
  it('registers the complete command set for bot DMs only', () => {
    expect(directMessageCommands.map((command) => command.name)).toEqual([
      'start',
      'hilfe',
      'help',
      'einsendungen',
      'abbrechen'
    ]);

    for (const command of directMessageCommands) {
      expect(command.contexts).toEqual([InteractionContextType.BotDM]);
    }
  });
});
