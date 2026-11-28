import http, { type Server } from 'node:http';

import type pino from 'pino';

import { Database } from '../db/database.js';

export async function startHealthServer(
  port: number,
  database: Database,
  logger: pino.Logger,
  isReady: () => boolean
): Promise<Server> {
  const server = http.createServer(async (request, response) => {
    if (request.url !== '/healthz') {
      response.writeHead(404).end();
      return;
    }

    try {
      if (!isReady()) {
        response.writeHead(503, { 'content-type': 'application/json' }).end('{"ok":false,"reason":"not-ready"}');
        return;
      }
      await database.ping();
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    } catch (error) {
      logger.error({ err: error }, 'health check failed');
      response.writeHead(503, { 'content-type': 'application/json' }).end('{"ok":false}');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}
