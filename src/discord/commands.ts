import {
  ApplicationIntegrationType,
  InteractionContextType,
  SlashCommandBuilder
} from 'discord.js';

function directMessageCommand(name: string, description: string): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.BotDM)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
}

export const directMessageCommands = [
  directMessageCommand('start', 'Eine neue Einsendung beginnen'),
  directMessageCommand('hilfe', 'Hilfe und verfügbare Befehle anzeigen'),
  directMessageCommand('help', 'Help and available commands'),
  directMessageCommand('einsendungen', 'Eigene Einsendungen und ihren Status ansehen'),
  directMessageCommand('abbrechen', 'Den aktuellen Entwurf löschen')
].map((command) => command.toJSON());
