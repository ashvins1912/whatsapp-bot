import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const SCRYPT_PREFIX = 'scrypt:v1:';
const ENC_PREFIX = 'enc:v1:';

// Derive a 256-bit key for AES-256-GCM field-level encryption at rest.
// Uses DATA_ENCRYPTION_KEY when set, or derives an isolated subkey from JWT_SECRET.
export function getFieldEncryptionKey(secretMaterial: string): Buffer {
  const configured = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  const seed = configured || secretMaterial;
  return crypto.createHash('sha256').update(`relaywa:aes256gcm:v1:${seed}`).digest();
}

export function encryptField(plaintext: string, key: Buffer): string {
  if (!plaintext) return '';
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptField(stored: string, key: Buffer): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) {
    // Graceful migration for unencrypted legacy values
    return stored;
  }
  const body = stored.slice(ENC_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export async function hashPasswordScrypt(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${SCRYPT_PREFIX}${salt}:${derived.toString('hex')}`;
}

export async function verifyPasswordHash(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (storedHash.startsWith(SCRYPT_PREFIX)) {
    const rest = storedHash.slice(SCRYPT_PREFIX.length);
    const [salt, expectedHex] = rest.split(':');
    if (!salt || !expectedHex) return { valid: false, needsRehash: false };
    const derived = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (expectedBuf.length !== derived.length) {
      return { valid: false, needsRehash: false };
    }
    return {
      valid: crypto.timingSafeEqual(expectedBuf, derived),
      needsRehash: false,
    };
  }

  // Legacy bcrypt hash support with transparent upgrade flag
  const valid = await bcrypt.compare(password, storedHash);
  return { valid, needsRehash: valid };
}

// Dummy scrypt execution used when user email is not found to prevent timing-based user enumeration
export async function constantTimeDummyVerify(password: string): Promise<void> {
  const dummySalt = '00112233445566778899aabbccddeeff';
  await new Promise<void>((resolve) => {
    crypto.scrypt(password, dummySalt, 64, { N: 16384, r: 8, p: 1 }, () => resolve());
  });
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
