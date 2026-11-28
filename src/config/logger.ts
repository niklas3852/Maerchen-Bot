import pino from 'pino';

import type { AppConfig } from './env.js';

export function createLogger(config: Pick<AppConfig, 'logLevel' | 'nodeEnv'>): pino.Logger {
  return pino({
    level: config.logLevel,
    base: {
      service: 'maerchen-bot',
      environment: config.nodeEnv
    },
    redact: {
      paths: [
        'discordToken',
        'interactionSigningSecret',
        's3AccessKeyId',
        's3SecretAccessKey',
        'databaseUrl',
        'content',
        'body'
      ],
      censor: '[REDACTED]'
    }
  });
}
