import { describe, expect, it } from 'vitest';

import { defaultDiscordEmbedColor, discordEmbedColors } from './discord-preview';

describe('Discord embed colour palette', () => {
  it('offers the Christmas palette with Marmeladenrot as the default', () => {
    expect(discordEmbedColors).toEqual([
      { value: '#B52F52', label: 'Marmeladenrot' },
      { value: '#2F6FA3', label: 'Winterblau' },
      { value: '#D4A72C', label: 'Kerzengold' },
      { value: '#286B52', label: 'Tannengrün' },
      { value: '#7A3E63', label: 'Pflaumenbeere' },
      { value: '#C86F3C', label: 'Mandarinenorange' }
    ]);
    expect(defaultDiscordEmbedColor).toBe('#B52F52');
  });
});
