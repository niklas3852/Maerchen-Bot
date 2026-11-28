import net from 'node:net';

import type pino from 'pino';

import type { AppConfig } from '../config/env.js';
import { messages } from '../config/messages.js';
import { UserFacingError } from '../domain/errors.js';

export class ClamAvScanner {
  constructor(
    private readonly config: Pick<AppConfig, 'clamavHost' | 'clamavPort' | 'clamavRequired'>,
    private readonly logger: pino.Logger
  ) {}

  async scan(buffer: Buffer): Promise<void> {
    if (!this.config.clamavRequired) {
      this.logger.warn('malware scanning is disabled; this is not acceptable for production');
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection({
        host: this.config.clamavHost,
        port: this.config.clamavPort
      });
      const response: Buffer[] = [];
      const timeout = setTimeout(() => {
        socket.destroy(new Error('ClamAV scan timed out'));
      }, 30_000);

      socket.once('connect', () => {
        socket.write('zINSTREAM\0');
        const length = Buffer.allocUnsafe(4);
        length.writeUInt32BE(buffer.length);
        socket.write(length);
        socket.write(buffer);
        socket.write(Buffer.alloc(4));
        socket.end();
      });

      socket.on('data', (chunk: Buffer) => response.push(chunk));
      socket.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      socket.once('close', () => {
        clearTimeout(timeout);
        const verdict = Buffer.concat(response).toString('utf8');
        if (verdict.includes('OK')) {
          resolve();
          return;
        }
        if (verdict.includes('FOUND')) {
          reject(new UserFacingError(messages.content.errors.fileRejected));
          return;
        }
        reject(new Error('ClamAV returned an invalid response.'));
      });
    });
  }
}
