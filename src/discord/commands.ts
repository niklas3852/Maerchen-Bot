import {
  ApplicationIntegrationType,
  InteractionContextType,
  SlashCommandBuilder
} from 'discord.js';

import { messages } from '../config/messages.js';

function directMessageCommand(name: string, description: string): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.BotDM)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
}

export const directMessageCommands = [
  directMessageCommand(messages.commands.start.name, messages.commands.start.description),
  directMessageCommand(messages.commands.help.name, messages.commands.help.description),
  directMessageCommand(messages.commands.helpEnglish.name, messages.commands.helpEnglish.description),
  directMessageCommand(messages.commands.history.name, messages.commands.history.description),
  directMessageCommand(messages.commands.cancel.name, messages.commands.cancel.description)
].map((command) => command.toJSON());
