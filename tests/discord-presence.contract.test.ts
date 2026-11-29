import { ActivityType } from 'discord.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { applyDiscordBotPresence, discordBotPresence } from '../src/discord/presence.js';

const botSource = readFileSync(resolve(process.cwd(), 'src/bot.ts'), 'utf8');
const workerSource = readFileSync(resolve(process.cwd(), 'src/modules/publication/worker.ts'), 'utf8');

describe('Discord-Bot-Präsenz', () => {
  it('setzt Watching mit dem gewünschten Statustext', () => {
    expect(discordBotPresence).toEqual({
      activities: [{ name: 'Einsendungen von adventsspecial.de', type: ActivityType.Watching }]
    });

    const setPresence = vi.fn();
    applyDiscordBotPresence({ setPresence });
    expect(setPresence).toHaveBeenCalledWith(discordBotPresence);
  });

  it('setzt die Präsenz für Interaktions-Bot und Veröffentlichungs-Worker', () => {
    expect(botSource).toContain('applyDiscordBotPresence(client.user);');
    expect(workerSource).toContain('applyDiscordBotPresence(this.client.user);');
  });
});
