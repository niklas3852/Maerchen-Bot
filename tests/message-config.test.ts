import { describe, expect, it } from 'vitest';

import { buttonStyle, embedColor, formatMessage, messageConfigSchema, messages } from '../src/config/messages.js';

describe('message catalogue', () => {
  it('loads the complete versioned catalogue and validates its visual settings', () => {
    expect(messageConfigSchema.safeParse(messages).success).toBe(true);
    expect(embedColor(messages.colors.orange)).toBe(0xf59e0b);
    expect(buttonStyle(messages.buttons.moderation.approve.style)).toBe(3);
    expect(messages).not.toHaveProperty('commands');
    expect(messages.buttons).toEqual({ moderation: messages.buttons.moderation });
  });

  it('renders only configured templates with their dynamic values', () => {
    const accepted = formatMessage(messages.content.notifications.accepted, {
      publicChannelId: '123456789'
    });

    expect(accepted).toContain('<#123456789>');
    expect(messages.content.notifications.submitted).toContain('Einsendung ist beim Team angekommen');
  });

  it('protects the stable identifiers needed to recover a partially completed publication', () => {
    const invalid = structuredClone(messages);
    invalid.content.public.footer = 'Ein Beitrag';

    expect(messageConfigSchema.safeParse(invalid).success).toBe(false);
  });
});
