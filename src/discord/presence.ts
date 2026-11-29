import { ActivityType, type PresenceData } from 'discord.js';

export const discordBotPresence: PresenceData = {
  activities: [{ name: 'Einsendungen von adventsspecial.de', type: ActivityType.Watching }]
};

type DiscordPresenceUser = {
  setPresence?: (presence: PresenceData) => unknown;
};

export function applyDiscordBotPresence(user: DiscordPresenceUser | null | undefined): void {
  user?.setPresence?.(discordBotPresence);
}
