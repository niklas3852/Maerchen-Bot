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
  discordApplicationId: z.string().regex(/^\d+$/),
  discordGuildId: z.string().regex(/^\d+$/),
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
  maxFilesPerSubmission: z.number().int().min(1).max(10).default(10),
  maxFileBytes: z.number().int().min(1_024).max(20 * 1024 * 1024).default(10 * 1024 * 1024),
  maxSubmissionCharacters: z.number().int().min(1).max(50_000).default(12_000),
  maxDraftAgeHours: z.number().int().min(1).max(168).default(48),
  maxSubmissionsPerDay: z.number().int().min(1).max(100).default(5),
  dailyLimitBypassUserIds: z.array(z.string().regex(/^\d+$/)).default([]),
  maxDmMessagesPerMinute: z.number().int().min(1).max(120).default(12),
  expiredRetentionDays: z.number().int().min(1).max(365).default(7),
  rejectedRetentionDays: z.number().int().min(1).max(3650).default(30),
  clamavHost: z.string().min(1),
  clamavPort: z.number().int().min(1).max(65_535).default(3310),
  clamavRequired: z.boolean(),
  healthPort: z.number().int().min(1).max(65_535).default(3000),
  portalIntakeEnabled: z.boolean().default(false),
  portalIntakePilotUserIds: z.array(z.string().regex(/^\d+$/)).default([]),
  portalPublicUrl: z.string().url().optional()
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

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = scalarSchema.parse({
    nodeEnv: source.NODE_ENV ?? 'development',
    logLevel: source.LOG_LEVEL ?? 'info',
    discordApplicationId: source.DISCORD_APPLICATION_ID,
    discordGuildId: source.DISCORD_GUILD_ID,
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
    maxFilesPerSubmission: integer(source.MAX_FILES_PER_SUBMISSION, 10),
    maxFileBytes: integer(source.MAX_FILE_BYTES, 10 * 1024 * 1024),
    maxSubmissionCharacters: integer(source.MAX_SUBMISSION_CHARACTERS, 12_000),
    maxDraftAgeHours: integer(source.MAX_DRAFT_AGE_HOURS, 48),
    maxSubmissionsPerDay: integer(source.MAX_SUBMISSIONS_PER_DAY, 5),
    dailyLimitBypassUserIds: csv(source.DAILY_LIMIT_BYPASS_USER_IDS ?? ''),
    maxDmMessagesPerMinute: integer(source.MAX_DM_MESSAGES_PER_MINUTE, 12),
    expiredRetentionDays: integer(source.EXPIRED_RETENTION_DAYS, 7),
    rejectedRetentionDays: integer(source.REJECTED_RETENTION_DAYS, 30),
    clamavHost: source.CLAMAV_HOST ?? 'clamav',
    clamavPort: integer(source.CLAMAV_PORT, 3310),
    clamavRequired: bool(source.CLAMAV_REQUIRED, true),
    healthPort: integer(source.HEALTH_PORT, 3000),
    portalIntakeEnabled: bool(source.PORTAL_INTAKE_ENABLED, false),
    portalIntakePilotUserIds: csv(source.PORTAL_INTAKE_PILOT_USER_IDS ?? ''),
    portalPublicUrl: source.PORTAL_PUBLIC_URL || undefined
  });

  const portalIntakeActive = parsed.portalIntakeEnabled || parsed.portalIntakePilotUserIds.length > 0;
  if (portalIntakeActive && !parsed.portalPublicUrl) {
    throw new Error('PORTAL_PUBLIC_URL is required when portal intake is enabled for everyone or a pilot group');
  }
  if (parsed.nodeEnv === 'production' && portalIntakeActive && !parsed.portalPublicUrl?.startsWith('https://')) {
    throw new Error('PORTAL_PUBLIC_URL must use HTTPS when portal intake is active in production');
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
