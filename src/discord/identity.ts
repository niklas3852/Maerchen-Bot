export const discordBotIdentity = {
  name: 'AdventsMärchenland'
} as const;

type DiscordBotProfile = {
  username?: string | null;
  setUsername?: (name: string) => Promise<unknown>;
};

export async function synchronizeDiscordBotIdentity(profile: DiscordBotProfile | null): Promise<void> {
  if (!profile) return;

  if (profile.setUsername && profile.username !== discordBotIdentity.name) {
    await profile.setUsername(discordBotIdentity.name);
  }
}
