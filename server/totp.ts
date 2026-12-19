import crypto from 'node:crypto';
import { decryptSecret } from './crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Generates a random RFC 4648 Base32 secret suitable for TOTP authenticator apps.
 */
export function generateTotpSecret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/**
 * Decodes an RFC 4648 Base32 string into raw key bytes.
 */
export function decodeBase32(secret: string): Buffer {
  const plainSecret = decryptSecret(secret);
  const cleaned = String(plainSecret || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  if (!cleaned) {
    throw new Error('Segredo TOTP vazio.');
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Segredo TOTP Base32 inválido.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates an RFC 6238 HMAC-SHA1 TOTP code for a given timestamp.
 */
export function generateTotpCode(
  secret: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6,
): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a 6-digit TOTP code against a Base32 secret with +-window step drift tolerance.
 */
export function verifyTotpCode(
  secret: string | null | undefined,
  code: string,
  timestampMs = Date.now(),
  window = 1,
  stepSeconds = 30,
): boolean {
  const normalized = String(code || '').trim();
  if (!secret || !/^\d{6}$/.test(normalized)) return false;

  try {
    for (let offset = -window; offset <= window; offset++) {
      const candidate = generateTotpCode(
        secret,
        timestampMs + offset * stepSeconds * 1000,
        stepSeconds,
        6,
      );
      if (timingSafeEqualString(candidate, normalized)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Constant-time comparison for DB-configured demo 2FA PIN when demo mode is active.
 */
export function verifyDemoTotpCode(expectedCode: string | null | undefined, actualCode: string): boolean {
  const expected = String(expectedCode || '').trim();
  const actual = String(actualCode || '').trim();
  if (!/^\d{6}$/.test(expected) || !/^\d{6}$/.test(actual)) return false;
  return timingSafeEqualString(expected, actual);
}
