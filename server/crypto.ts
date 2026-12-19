import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ENC_PREFIX = 'enc:v1:';
const DATA_DIR = path.resolve(process.cwd(), 'data');

let cachedKey: Buffer | null = null;

function resolveEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (cachedKey) return cachedKey;

  const explicit = String(env.ENCRYPTION_KEY || '').trim();
  if (explicit) {
    cachedKey = crypto.createHash('sha256').update(explicit, 'utf8').digest();
    return cachedKey;
  }

  const jwtSecret = String(env.JWT_SECRET || '').trim();
  if (jwtSecret) {
    cachedKey = crypto.createHash('sha256').update(`contacrm-enc:${jwtSecret}`, 'utf8').digest();
    return cachedKey;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keyPath = path.join(DATA_DIR, '.encryption_key');
  try {
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing.length >= 32) {
        cachedKey = crypto.createHash('sha256').update(existing, 'utf8').digest();
        return cachedKey;
      }
    }
  } catch {
    // regenerate below
  }

  const generated = crypto.randomBytes(48).toString('base64url');
  try {
    fs.writeFileSync(keyPath, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // fallback in-memory
  }
  cachedKey = crypto.createHash('sha256').update(generated, 'utf8').digest();
  return cachedKey;
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/**
 * Encrypts a sensitive string at rest using AES-256-GCM.
 * Idempotent: returns already-encrypted or empty values untouched.
 */
export function encryptSecret(plaintext: string | null | undefined): string {
  const raw = String(plaintext ?? '');
  if (!raw) return '';
  if (raw.startsWith(ENC_PREFIX)) return raw;

  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Transparently decrypts AES-256-GCM payloads prefixed with `enc:v1:`.
 * Returns plaintext values unchanged for seamless backward compatibility.
 */
export function decryptSecret(stored: string | null | undefined): string {
  const raw = String(stored ?? '');
  if (!raw) return '';
  if (!raw.startsWith(ENC_PREFIX)) return raw;

  const parts = raw.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return '';

  try {
    const [ivB64, tagB64, dataB64] = parts;
    const key = resolveEncryptionKey();
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
