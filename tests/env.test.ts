import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/env.js';

function environment(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DISCORD_GUILD_ID: '123456789',
    MODERATION_CHANNEL_ID: '123456789',
    PUBLIC_CHANNEL_ID: '123456789',
    MODERATOR_ROLE_IDS: '123456789',
    DATABASE_URL: 'postgresql://bot:password@localhost:5432/maerchen',
    DATABASE_SSL: 'false',
    S3_REGION: 'eu-central-1',
    S3_BUCKET: 'maerchen-submissions',
    S3_ENDPOINT: 'http://minio:9000',
    S3_FORCE_PATH_STYLE: 'true',
    DISCORD_TOKEN: 'test-token',
    INTERACTION_SIGNING_SECRET: 'test-signing-secret',
    S3_ACCESS_KEY_ID: 'test-access-key',
    S3_SECRET_ACCESS_KEY: 'test-secret-key',
    ...overrides
  };
}

describe('worker configuration', () => {
  it('requires a numeric operations administrator ID in production', () => {
    expect(() => loadConfig(environment({ NODE_ENV: 'production' }))).toThrow(
      'Missing required production configuration: ADMIN_USER_ID'
    );
    expect(() => loadConfig(environment({ NODE_ENV: 'production', ADMIN_USER_ID: '' }))).toThrow(
      'Missing required production configuration: ADMIN_USER_ID'
    );
    expect(() => loadConfig(environment({ NODE_ENV: 'production', ADMIN_USER_ID: 'not-a-discord-id' }))).toThrow();

    expect(loadConfig(environment({ NODE_ENV: 'production', ADMIN_USER_ID: '123456789' })).adminUserId).toBe('123456789');
  });

  it('treats a blank optional administrator ID as absent outside production', () => {
    expect(loadConfig(environment({ ADMIN_USER_ID: '' })).adminUserId).toBeUndefined();
    expect(loadConfig(environment({ ADMIN_USER_ID: '   ' })).adminUserId).toBeUndefined();
  });

  it('permits a KMS-free local S3-compatible store explicitly', () => {
    expect(loadConfig(environment({ S3_SERVER_SIDE_ENCRYPTION: 'none' })).s3ServerSideEncryption).toBe('none');
  });

  it('keeps AES256 as the secure default outside Docker Compose', () => {
    expect(loadConfig(environment()).s3ServerSideEncryption).toBe('AES256');
  });

  it('rejects misspelled encryption settings before the worker starts', () => {
    expect(() => loadConfig(environment({ S3_SERVER_SIDE_ENCRYPTION: 'something-else' }))).toThrow();
  });

  it('does not require Discord-DM intake or slash-command configuration', () => {
    const config = loadConfig(environment());

    expect(config).not.toHaveProperty('portalIntakeEnabled');
    expect(config).not.toHaveProperty('maxDmMessagesPerMinute');
    expect(config).not.toHaveProperty('discordApplicationId');
  });
});
