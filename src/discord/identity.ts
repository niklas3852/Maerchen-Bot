export const discordBotIdentity = {
  name: 'AdventsMärchenland',
  avatarUrl: 'https://i.pinimg.com/736x/88/bc/cf/88bccf0ca5acb36ff6894cf68dcc5c3e.jpg'
} as const;

type DiscordBotProfile = {
  username?: string | null;
  setUsername?: (name: string) => Promise<unknown>;
  setAvatar?: (avatar: string) => Promise<unknown>;
};

export async function synchronizeDiscordBotIdentity(profile: DiscordBotProfile | null): Promise<void> {
  if (!profile) return;

  if (profile.setUsername && profile.username !== discordBotIdentity.name) {
    await profile.setUsername(discordBotIdentity.name);
  }
  if (profile.setAvatar) {
    await profile.setAvatar(discordBotIdentity.avatarUrl);
  }
}
