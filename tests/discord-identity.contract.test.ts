import { describe, expect, it, vi } from 'vitest';

import { discordBotIdentity, synchronizeDiscordBotIdentity } from '../src/discord/identity.js';

describe('Discord-Bot-Identität', () => {
  it('synchronisiert den Discord-Account auf AdventsMärchenland', async () => {
    expect(discordBotIdentity.name).toBe('AdventsMärchenland');

    const setUsername = vi.fn().mockResolvedValue(undefined);
    const setAvatar = vi.fn().mockResolvedValue(undefined);
    await synchronizeDiscordBotIdentity({ username: 'Marmelade', setUsername, setAvatar });

    expect(setUsername).toHaveBeenCalledWith('AdventsMärchenland');
    expect(setAvatar).toHaveBeenCalledWith(discordBotIdentity.avatarUrl);
  });
});
