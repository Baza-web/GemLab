import { randomBytes } from "crypto";

/**
 * Opaque QR token design (docs/qr-verification.md "Token design"):
 * cryptographically random, ≥128 bits of entropy, base58-encoded (no
 * ambiguous 0/O/I/l characters, loupe/scan-friendly), with a trailing
 * check digit so a single misread/mistyped character fails fast rather
 * than silently resolving to a different certificate.
 */
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58Encode(buffer: Buffer): string {
  let num = BigInt(`0x${buffer.toString("hex")}`);
  if (num === 0n) {
    return BASE58_ALPHABET[0];
  }
  let encoded = "";
  while (num > 0n) {
    const remainder = num % 58n;
    num = num / 58n;
    encoded = BASE58_ALPHABET[Number(remainder)] + encoded;
  }
  return encoded;
}

/** Positional weighting so a single substitution or transposition changes
 * the checksum, not a cryptographic integrity check — just a fast
 * "did you mistype this" sanity check, per docs/qr-verification.md. */
function computeCheckDigit(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    sum += BASE58_ALPHABET.indexOf(body[i]) * (i + 1);
  }
  return BASE58_ALPHABET[sum % 58];
}

export function generateQrToken(): string {
  const body = base58Encode(randomBytes(16));
  return `${body}${computeCheckDigit(body)}`;
}

export function isValidQrTokenFormat(token: string): boolean {
  if (token.length < 2) {
    return false;
  }
  const body = token.slice(0, -1);
  const checkDigit = token.slice(-1);
  for (const char of body) {
    if (!BASE58_ALPHABET.includes(char)) {
      return false;
    }
  }
  return computeCheckDigit(body) === checkDigit;
}
