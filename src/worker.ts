import { loadConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { Database } from './db/database.js';
import { SubmissionRepository } from './db/repository.js';
import { PublicationWorker } from './modules/publication/worker.js';
import { startHealthServer } from './services/health.js';
import { ObjectStorage } from './services/object-storage.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = new Database(config);
  const repository = new SubmissionRepository(database);
  const storage = new ObjectStorage(config);
  const worker = new PublicationWorker(config, repository, storage, logger);

  await database.ping();
  await storage.verifyWritable();
  const healthServer = await startHealthServer(config.healthPort, database, logger, () => worker.isReady());
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'worker shutdown started');
    healthServer.close();
    await worker.stop();
    await database.close();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  await worker.start();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
