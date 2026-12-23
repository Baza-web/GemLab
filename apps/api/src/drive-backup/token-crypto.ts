import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

/**
 * Encryption at rest for a live external credential — the laboratory's
 * Google refresh token (docs/drive-backup.md, docs/security-plan.md).
 *
 * AES-256-GCM, a fresh random 96-bit IV for every value, the 128-bit
 * authentication tag stored next to the ciphertext. Stored form:
 *
 *     v1:<iv base64>:<auth tag base64>:<ciphertext base64>
 *
 * The key is passed in by the caller and comes only from the
 * DRIVE_TOKEN_ENCRYPTION_KEY environment variable (DriveBackupConfig) —
 * it is never derived from, stored with, or logged next to the data.
 * Errors thrown here deliberately say nothing about the plaintext.
 */
const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class TokenCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenCryptoError";
  }
}

function assertKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TokenCryptoError("Encryption key must be exactly 32 bytes");
  }
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(stored: string, key: Buffer): string {
  assertKey(key);
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new TokenCryptoError("Stored credential is not in a recognised format");
  }
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new TokenCryptoError("Stored credential is not in a recognised format");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    // Wrong key or tampered value. Never include the underlying error or
    // any part of the stored value.
    throw new TokenCryptoError("Stored credential could not be decrypted (wrong key or modified value)");
  }
}
