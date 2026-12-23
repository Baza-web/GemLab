import { createHmac, hkdfSync, timingSafeEqual } from "crypto";

/**
 * Minimal purpose-bound signed token: `<payload b64url>.<HMAC-SHA256 b64url>`.
 *
 * Used for two unrelated things — the OAuth `state` parameter and the
 * PDF render token — which is exactly why the purpose is part of what is
 * signed: a token minted for one purpose can never verify for another,
 * even if both happened to share a key. Deliberately NOT a JWT and not
 * signed with the staff access-token secret, so neither kind of token is
 * ever accepted by `JwtTenantAuthGuard`, and a staff token is never
 * accepted here.
 */
export interface SignedTokenClaims {
  /** Expiry, seconds since the epoch. */
  exp: number;
  [claim: string]: unknown;
}

export type SignedTokenFailure = "malformed" | "bad_signature" | "expired";

export class SignedTokenError extends Error {
  constructor(public readonly reason: SignedTokenFailure) {
    super(`Signed token rejected: ${reason}`);
    this.name = "SignedTokenError";
  }
}

/** Derives an independent 32-byte signing key from a secret for one purpose. */
export function deriveSigningKey(secret: Buffer | string, purpose: string): Buffer {
  const input = typeof secret === "string" ? Buffer.from(secret, "utf8") : secret;
  return Buffer.from(hkdfSync("sha256", input, Buffer.alloc(0), Buffer.from(`gemlab/${purpose}/v1`, "utf8"), 32));
}

function mac(key: Buffer, purpose: string, payloadB64: string): Buffer {
  return createHmac("sha256", key).update(`${purpose}.${payloadB64}`).digest();
}

export function signToken(claims: SignedTokenClaims, key: Buffer, purpose: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${payloadB64}.${mac(key, purpose, payloadB64).toString("base64url")}`;
}

export function verifyToken<T extends SignedTokenClaims>(
  token: unknown,
  key: Buffer,
  purpose: string,
  nowMs: number = Date.now(),
): T {
  if (typeof token !== "string" || token.length > 2048) {
    throw new SignedTokenError("malformed");
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new SignedTokenError("malformed");
  }
  const [payloadB64, signatureB64] = parts;
  const expected = mac(key, purpose, payloadB64);
  const provided = Buffer.from(signatureB64, "base64url");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    throw new SignedTokenError("bad_signature");
  }
  let claims: T;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as T;
  } catch {
    throw new SignedTokenError("malformed");
  }
  if (!claims || typeof claims !== "object" || typeof claims.exp !== "number") {
    throw new SignedTokenError("malformed");
  }
  if (claims.exp * 1000 <= nowMs) {
    throw new SignedTokenError("expired");
  }
  return claims;
}
