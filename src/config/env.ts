import { readFileSync } from 'node:fs';

import { z } from 'zod';

function readSecret(name: string, source: NodeJS.ProcessEnv): string {
  const fileName = source[name + '_FILE'];
  const directValue = source[name];
  const value = fileName ? readFileSync(fileName, 'utf8') : directValue;

  if (!value || !value.trim()) {
    throw new Error('Missing required secret: ' + name);
  }

  return value.trim();
}

function csv(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const scalarSchema = z.object({
  nodeEnv: z.enum(['development', 'test', 'production']).default('development'),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  discordGuildId: z.string().regex(/^\d+$/),
  adminUserId: z.string().regex(/^\d+$/).optional(),
  moderationChannelId: z.string().regex(/^\d+$/),
  publicChannelId: z.string().regex(/^\d+$/),
  moderatorRoleIds: z.array(z.string().regex(/^\d+$/)).min(1),
  databaseUrl: z.string().url(),
  databaseSsl: z.boolean(),
  s3Region: z.string().min(1),
  s3Bucket: z.string().min(3),
  s3Endpoint: z.string().url().optional(),
  s3ForcePathStyle: z.boolean(),
  s3ServerSideEncryption: z.enum(['AES256', 'none']).default('AES256'),
  maxDraftAgeHours: z.number().int().min(1).max(168).default(48),
  expiredRetentionDays: z.number().int().min(1).max(365).default(7),
  rejectedRetentionDays: z.number().int().min(1).max(3650).default(30),
  healthPort: z.number().int().min(1).max(65_535).default(3000)
});

export type AppConfig = z.infer<typeof scalarSchema> & {
  discordToken: string;
  interactionSigningSecret: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
};

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  throw new Error('Expected true or false, received: ' + value);
}

function integer(value: string | undefined, fallback: number): number {
  return value === undefined ? fallback : Number(value);
}

function optionalValue(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = scalarSchema.parse({
    nodeEnv: source.NODE_ENV ?? 'development',
    logLevel: source.LOG_LEVEL ?? 'info',
    discordGuildId: source.DISCORD_GUILD_ID,
    adminUserId: optionalValue(source.ADMIN_USER_ID),
    moderationChannelId: source.MODERATION_CHANNEL_ID,
    publicChannelId: source.PUBLIC_CHANNEL_ID,
    moderatorRoleIds: csv(source.MODERATOR_ROLE_IDS ?? ''),
    databaseUrl: readSecret('DATABASE_URL', source),
    databaseSsl: bool(source.DATABASE_SSL, true),
    s3Region: source.S3_REGION ?? 'eu-central-1',
    s3Bucket: source.S3_BUCKET,
    s3Endpoint: source.S3_ENDPOINT || undefined,
    s3ForcePathStyle: bool(source.S3_FORCE_PATH_STYLE, false),
    s3ServerSideEncryption: source.S3_SERVER_SIDE_ENCRYPTION ?? 'AES256',
    maxDraftAgeHours: integer(source.MAX_DRAFT_AGE_HOURS, 48),
    expiredRetentionDays: integer(source.EXPIRED_RETENTION_DAYS, 7),
    rejectedRetentionDays: integer(source.REJECTED_RETENTION_DAYS, 30),
    healthPort: integer(source.HEALTH_PORT, 3000)
  });

  if (parsed.nodeEnv === 'production' && !parsed.adminUserId) {
    throw new Error('Missing required production configuration: ADMIN_USER_ID');
  }

  return {
    ...parsed,
    discordToken: readSecret('DISCORD_TOKEN', source),
    interactionSigningSecret: readSecret('INTERACTION_SIGNING_SECRET', source),
    s3AccessKeyId: readSecret('S3_ACCESS_KEY_ID', source),
    s3SecretAccessKey: readSecret('S3_SECRET_ACCESS_KEY', source)
  };
}

export function loadDiscordCommandConfig(source: NodeJS.ProcessEnv = process.env): {
  discordToken: string;
  discordApplicationId: string;
} {
  return {
    discordToken: readSecret('DISCORD_TOKEN', source),
    discordApplicationId: z.string().regex(/^\d+$/).parse(source.DISCORD_APPLICATION_ID)
  };
}
