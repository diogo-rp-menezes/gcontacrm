import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { UPLOADS_DIR } from './db';

export interface StorageProvider {
  readonly driver: 'local' | 's3';
  exists(storageKey: string): Promise<boolean>;
  existsSync?(storageKey: string): boolean;
  putBuffer(storageKey: string, data: Buffer, contentType?: string): Promise<void>;
  getReadStream(storageKey: string): Promise<Readable | null>;
  deleteObject(storageKey: string): Promise<boolean>;
  resolveLocalPath?(storageKey: string): string | null;
}

class LocalDiskStorageProvider implements StorageProvider {
  readonly driver = 'local' as const;
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  resolveLocalPath(storageKey: string): string | null {
    const safeName = path.basename(String(storageKey || ''));
    if (!safeName) return null;
    const full = path.resolve(this.baseDir, safeName);
    if (!full.startsWith(this.baseDir + path.sep)) return null;
    return full;
  }

  existsSync(storageKey: string): boolean {
    const full = this.resolveLocalPath(storageKey);
    return Boolean(full && fs.existsSync(full));
  }

  async exists(storageKey: string): Promise<boolean> {
    return this.existsSync(storageKey);
  }

  async putBuffer(storageKey: string, data: Buffer): Promise<void> {
    const full = this.resolveLocalPath(storageKey);
    if (!full) throw new Error('Chave de armazenamento inválida.');
    await fs.promises.writeFile(full, data);
  }

  async getReadStream(storageKey: string): Promise<Readable | null> {
    const full = this.resolveLocalPath(storageKey);
    if (!full || !fs.existsSync(full)) return null;
    return fs.createReadStream(full);
  }

  async deleteObject(storageKey: string): Promise<boolean> {
    const full = this.resolveLocalPath(storageKey);
    if (!full || !fs.existsSync(full)) return false;
    try {
      await fs.promises.unlink(full);
      return true;
    } catch {
      return false;
    }
  }
}

interface S3Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/**
 * Lightweight S3-compatible provider (AWS S3, Cloudflare R2, MinIO) using native SigV4 + fetch.
 */
export class S3CompatibleStorageProvider implements StorageProvider {
  readonly driver = 's3' as const;
  private readonly cfg: S3Config;

  constructor(cfg: S3Config) {
    this.cfg = {
      ...cfg,
      endpoint: cfg.endpoint.replace(/\/+$/, ''),
    };
  }

  private buildSignedHeaders(
    method: 'GET' | 'PUT' | 'DELETE' | 'HEAD',
    storageKey: string,
    payload: Buffer | string = '',
    contentType?: string,
  ): { url: string; headers: Record<string, string> } {
    const safeKey = encodeURIComponent(path.basename(storageKey));
    const urlStr = `${this.cfg.endpoint}/${this.cfg.bucket}/${safeKey}`;
    const parsed = new URL(urlStr);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(payload);

    const headers: Record<string, string> = {
      host: parsed.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    if (contentType) headers['content-type'] = contentType;

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [
      method,
      parsed.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join(
      '\n',
    );

    const kDate = hmacSha256(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.cfg.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    headers.Authorization = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return { url: urlStr, headers };
  }

  async exists(storageKey: string): Promise<boolean> {
    const { url, headers } = this.buildSignedHeaders('HEAD', storageKey);
    const res = await fetch(url, { method: 'HEAD', headers });
    return res.ok;
  }

  async putBuffer(storageKey: string, data: Buffer, contentType = 'application/octet-stream'): Promise<void> {
    const { url, headers } = this.buildSignedHeaders('PUT', storageKey, data, contentType);
    const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(data) });
    if (!res.ok) throw new Error(`S3 PUT failed with status ${res.status}`);
  }

  async getReadStream(storageKey: string): Promise<Readable | null> {
    const { url, headers } = this.buildSignedHeaders('GET', storageKey);
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok || !res.body) return null;
    const { Readable: NodeReadable } = await import('node:stream');
    return NodeReadable.fromWeb(res.body as any);
  }

  async deleteObject(storageKey: string): Promise<boolean> {
    const { url, headers } = this.buildSignedHeaders('DELETE', storageKey);
    const res = await fetch(url, { method: 'DELETE', headers });
    return res.ok || res.status === 404;
  }
}

export function createStorageProvider(env: NodeJS.ProcessEnv = process.env): StorageProvider {
  const driver = String(env.STORAGE_DRIVER || 'local').trim().toLowerCase();
  if (
    driver === 's3' &&
    env.S3_ENDPOINT &&
    env.S3_BUCKET &&
    env.S3_ACCESS_KEY_ID &&
    env.S3_SECRET_ACCESS_KEY
  ) {
    return new S3CompatibleStorageProvider({
      endpoint: env.S3_ENDPOINT,
      bucket: env.S3_BUCKET,
      region: env.S3_REGION || 'auto',
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }
  return new LocalDiskStorageProvider(UPLOADS_DIR);
}

export const storageProvider: StorageProvider = createStorageProvider();

export async function streamStoredDownload(
  res: {
    setHeader: (name: string, value: string) => void;
    headersSent?: boolean;
  } & NodeJS.WritableStream,
  storageKey: string | null | undefined,
  downloadName: string,
  contentType = 'application/octet-stream',
  provider: StorageProvider = storageProvider,
): Promise<boolean> {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const safeKey = storageKey ? path.basename(String(storageKey)) : '';
  if (!safeKey) return false;

  const stream = await provider.getReadStream(safeKey);
  if (!stream) return false;

  const safeAscii = String(downloadName || safeKey).replace(/["\r\n\\]/g, '_');
  const encoded = encodeURIComponent(String(downloadName || safeKey));
  res.setHeader('Content-Type', contentType || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`,
  );

  await new Promise<void>((resolve, reject) => {
    stream.on('error', reject);
    res.on('finish', resolve);
    res.on('close', resolve);
    stream.pipe(res);
  });
  return true;
}
