import { createHash, randomUUID } from 'node:crypto';

import { fileTypeFromBuffer } from 'file-type';

import type { AppConfig } from '../config/env.js';
import { UserFacingError } from '../domain/errors.js';
import { isAllowedMimeType, safeFileName } from '../domain/file-policy.js';
import type { NewAttachment } from '../db/repository.js';
import { ClamAvScanner } from './clamav.js';
import { ObjectStorage } from './object-storage.js';

export interface DiscordAttachmentInput {
  id: string;
  url: string;
  name: string;
  contentType: string | null;
  size: number;
}

export class AttachmentService {
  constructor(
    private readonly config: Pick<AppConfig, 'maxFileBytes' | 's3Bucket'>,
    private readonly scanner: ClamAvScanner,
    private readonly storage: ObjectStorage
  ) {}

  async ingest(submissionId: string, messageId: string, attachment: DiscordAttachmentInput): Promise<NewAttachment> {
    if (attachment.size > this.config.maxFileBytes) {
      throw new UserFacingError('Eine Datei ist größer als das erlaubte Limit.');
    }

    const body = await this.downloadDiscordAttachment(attachment.url);
    const detected = await fileTypeFromBuffer(body);
    if (!detected || !isAllowedMimeType(detected.mime)) {
      throw new UserFacingError('Dieser Dateityp ist nicht erlaubt. Erlaubt sind Bilder und PDF-Dateien.');
    }

    await this.scanner.scan(body);
    const safeName = safeFileName(attachment.name);
    const storageKey = ['submissions', submissionId, randomUUID() + '-' + safeName].join('/');
    await this.storage.put(storageKey, body, detected.mime);

    return {
      sourceMessageId: messageId,
      originalName: attachment.name,
      safeName,
      declaredMime: attachment.contentType,
      detectedMime: detected.mime,
      sizeBytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      storageKey
    };
  }

  async discard(attachments: readonly NewAttachment[]): Promise<void> {
    await Promise.allSettled(attachments.map(async (attachment) => this.storage.delete(attachment.storageKey)));
  }

  private async downloadDiscordAttachment(url: string): Promise<Buffer> {
    const parsed = new URL(url);
    const safeHosts = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
    if (parsed.protocol !== 'https:' || !safeHosts.has(parsed.hostname.toLowerCase())) {
      throw new UserFacingError('Die Datei stammt nicht von einem erlaubten Discord-Dateiserver.');
    }

    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok || !response.body) {
      throw new UserFacingError('Die Datei konnte nicht sicher abgerufen werden.');
    }

    const declaredSize = Number(response.headers.get('content-length') ?? 0);
    if (declaredSize > this.config.maxFileBytes) {
      throw new UserFacingError('Eine Datei ist größer als das erlaubte Limit.');
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const item = await reader.read();
      if (item.done) {
        break;
      }
      total += item.value.byteLength;
      if (total > this.config.maxFileBytes) {
        await reader.cancel();
        throw new UserFacingError('Eine Datei ist größer als das erlaubte Limit.');
      }
      chunks.push(item.value);
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  }
}
