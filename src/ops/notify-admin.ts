import { loadConfig } from '../config/env.js';
import { Database } from '../db/database.js';
import { SubmissionRepository, type AdminNotification } from '../db/repository.js';

function value(name: string): string {
  const index = process.argv.indexOf(name);
  const candidate = index < 0 ? undefined : process.argv[index + 1];
  if (!candidate || candidate.startsWith('--')) {
    throw new Error(`Missing ${name}`);
  }
  return candidate;
}

async function main(): Promise<void> {
  const notification: AdminNotification = {
    event: value('--event'),
    severity: value('--severity') as AdminNotification['severity'],
    message: value('--message'),
    dedupeKey: value('--dedupe-key')
  };
  const config = loadConfig();
  const database = new Database(config);
  try {
    await database.ping();
    await new SubmissionRepository(database).enqueueAdminNotification(notification);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
