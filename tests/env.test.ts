import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/env.js';
import { bypassesDailySubmissionLimit } from '../src/db/repository.js';

function environment(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DISCORD_APPLICATION_ID: '123456789',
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

describe('object storage encryption configuration', () => {
  it('permits a KMS-free local S3-compatible store explicitly', () => {
    expect(loadConfig(environment({ S3_SERVER_SIDE_ENCRYPTION: 'none' })).s3ServerSideEncryption).toBe('none');
  });

  it('keeps AES256 as the secure default outside Docker Compose', () => {
    expect(loadConfig(environment()).s3ServerSideEncryption).toBe('AES256');
  });

  it('rejects misspelled encryption settings before the bot starts', () => {
    expect(() => loadConfig(environment({ S3_SERVER_SIDE_ENCRYPTION: 'something-else' }))).toThrow();
  });

  it('reads an explicit comma-separated admin bypass list', () => {
    const config = loadConfig(environment({ DAILY_LIMIT_BYPASS_USER_IDS: '123456789, 987654321' }));

    expect(config.dailyLimitBypassUserIds).toEqual(['123456789', '987654321']);
    expect(bypassesDailySubmissionLimit('987654321', config.dailyLimitBypassUserIds)).toBe(true);
    expect(bypassesDailySubmissionLimit('111111111', config.dailyLimitBypassUserIds)).toBe(false);
  });

  it('rejects malformed bypass entries before the bot starts', () => {
    expect(() => loadConfig(environment({ DAILY_LIMIT_BYPASS_USER_IDS: 'not-a-discord-id' }))).toThrow();
  });
});

describe('portal intake rollout configuration', () => {
  it('keeps the legacy Discord-DM intake as the default', () => {
    const config = loadConfig(environment());

    expect(config.portalIntakeEnabled).toBe(false);
    expect(config.portalIntakePilotUserIds).toEqual([]);
    expect(config.portalPublicUrl).toBeUndefined();
  });

  it('requires a public portal URL before redirecting fresh DM starts', () => {
    expect(() => loadConfig(environment({ PORTAL_INTAKE_ENABLED: 'true' }))).toThrow('PORTAL_PUBLIC_URL');
    expect(() => loadConfig(environment({ PORTAL_INTAKE_PILOT_USER_IDS: '123456789' }))).toThrow('PORTAL_PUBLIC_URL');
  });

  it('requires HTTPS for the enabled production portal', () => {
    expect(() => loadConfig(environment({
      NODE_ENV: 'production',
      PORTAL_INTAKE_ENABLED: 'true',
      PORTAL_PUBLIC_URL: 'http://portal.example.test'
    }))).toThrow('HTTPS');
    expect(() => loadConfig(environment({
      NODE_ENV: 'production',
      PORTAL_INTAKE_PILOT_USER_IDS: '123456789',
      PORTAL_PUBLIC_URL: 'http://portal.example.test'
    }))).toThrow('HTTPS');
  });

  it('accepts an HTTPS portal URL for a staged rollout', () => {
    const config = loadConfig(environment({
      PORTAL_INTAKE_ENABLED: 'true',
      PORTAL_PUBLIC_URL: 'https://portal.example.test'
    }));

    expect(config.portalIntakeEnabled).toBe(true);
    expect(config.portalPublicUrl).toBe('https://portal.example.test');
  });

  it('accepts only numeric Discord user IDs for a pilot rollout', () => {
    const config = loadConfig(environment({
      PORTAL_INTAKE_PILOT_USER_IDS: '123456789,987654321',
      PORTAL_PUBLIC_URL: 'https://portal.example.test'
    }));

    expect(config.portalIntakeEnabled).toBe(false);
    expect(config.portalIntakePilotUserIds).toEqual(['123456789', '987654321']);
    expect(() => loadConfig(environment({
      PORTAL_INTAKE_PILOT_USER_IDS: 'not-a-discord-id',
      PORTAL_PUBLIC_URL: 'https://portal.example.test'
    }))).toThrow();
  });
});
