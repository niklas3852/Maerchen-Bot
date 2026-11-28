import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type PutObjectCommandInput,
  type S3ClientConfig
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

import type { AppConfig } from '../config/env.js';

export class ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly config: Pick<AppConfig, 's3AccessKeyId' | 's3SecretAccessKey' | 's3Bucket' | 's3Endpoint' | 's3ForcePathStyle' | 's3Region' | 's3ServerSideEncryption'>) {
    const clientConfig: S3ClientConfig = {
      region: config.s3Region,
      forcePathStyle: config.s3ForcePathStyle,
      credentials: {
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey
      }
    };
    if (config.s3Endpoint) {
      clientConfig.endpoint = config.s3Endpoint;
    }
    this.client = new S3Client(clientConfig);
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const input: PutObjectCommandInput = {
      Bucket: this.config.s3Bucket,
      Key: key,
      Body: body,
      ContentType: contentType
    };
    if (this.config.s3ServerSideEncryption === 'AES256') {
      input.ServerSideEncryption = 'AES256';
    }
    await this.client.send(new PutObjectCommand(input));
  }

  async verifyWritable(): Promise<void> {
    const key = ['health-probes', randomUUID()].join('/');
    let written = false;
    try {
      await this.put(key, Buffer.from('ready'), 'text/plain');
      written = true;
    } finally {
      if (written) {
        await this.delete(key);
      }
    }
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.config.s3Bucket,
        Key: key
      })
    );
    if (!response.Body) {
      throw new Error('Stored attachment had no response body.');
    }

    const chunks: Buffer[] = [];
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.config.s3Bucket,
        Key: key
      })
    );
  }
}
