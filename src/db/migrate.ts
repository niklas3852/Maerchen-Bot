import { loadConfig } from '../config/env.js';
import { createLogger } from '../config/logger.js';
import { Database } from './database.js';
import { migrations } from './migrations.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = new Database(config);

  try {
    await database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(584321097)');
      await client.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
      );

      for (const migration of migrations) {
        const alreadyApplied = await client.query<{ id: string }>(
          'SELECT id FROM schema_migrations WHERE id = $1',
          [migration.id]
        );
        if (alreadyApplied.rowCount === 1) {
          continue;
        }

        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
        logger.info({ migration: migration.id }, 'database migration applied');
      }
    });
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
