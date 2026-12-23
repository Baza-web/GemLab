import { randomBytes } from "crypto";

/**
 * Partner API key format (docs/api-architecture.md "Partner API"):
 * cryptographically random (256 bits), base58-encoded (same alphabet as
 * `apps/api/src/certificate/qr-token.ts` — no ambiguous 0/O/I/l
 * characters), with a fixed, human-recognizable prefix so a key is
 * visually identifiable at a glance — similar in spirit to GitHub's PAT
 * prefixes (`ghp_`, `github_pat_`).
 *
 * Only `keyPrefix` (the first `KEY_PREFIX_DISPLAY_LENGTH` characters of the
 * raw key, including the static prefix) is ever stored in clear — enough
 * to narrow candidate rows before the argon2 compare and for display in
 * the tenant UI ("BazaWeb — Baza Boutique: glpk_7x3k...") without ever
 * revealing enough of the key to reconstruct it.
 */
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const PARTNER_RAW_KEY_STATIC_PREFIX = "glpk_";
export const KEY_PREFIX_DISPLAY_LENGTH = 12;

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

/** Generates a brand-new raw partner API key. Returned to the issuer
 * exactly once (PartnerCredentialService.create) — never stored itself,
 * only its hash and its display prefix. */
export function generatePartnerRawKey(): string {
  return `${PARTNER_RAW_KEY_STATIC_PREFIX}${base58Encode(randomBytes(32))}`;
}

/** The portion of a raw key that is safe to store/display in clear text —
 * used both when issuing (to persist `keyPrefix`) and when authenticating
 * (to narrow candidate `PartnerCredential` rows before the per-candidate
 * argon2 verify — docs/architecture.md §6). */
export function derivePartnerKeyPrefix(rawKey: string): string {
  return rawKey.slice(0, KEY_PREFIX_DISPLAY_LENGTH);
}
