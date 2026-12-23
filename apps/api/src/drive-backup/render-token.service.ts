import { Injectable } from "@nestjs/common";
import { randomBytes } from "crypto";
import { RENDER_TOKEN_TTL_SECONDS } from "./drive-backup.constants";
import { deriveSigningKey, signToken, SignedTokenClaims, verifyToken } from "./signed-token";

const RENDER_TOKEN_PURPOSE = "certificate-render";

export interface RenderTokenClaims extends SignedTokenClaims {
  /** Certificate this token may render — and nothing else. */
  c: string;
  /** Laboratory that certificate belongs to. */
  l: string;
}

/**
 * Mints and verifies the short-lived token the backup worker's headless
 * browser presents to read ONE issued certificate's printable data.
 *
 *  - Lives at most 60 seconds.
 *  - Names exactly one certificate and its laboratory.
 *  - Single purpose: it is not a JWT, is not signed with the staff
 *    access-token secret itself (the key is HKDF-derived for this purpose
 *    alone, or random per process when no secret is configured), and is
 *    carried in its own `X-Render-Token` header — so `JwtTenantAuthGuard`
 *    never accepts it on a staff endpoint, and a staff token is never
 *    accepted by `RenderTokenGuard`.
 */
@Injectable()
export class RenderTokenService {
  private readonly key: Buffer;

  constructor() {
    const secret = process.env.JWT_ACCESS_SECRET;
    // With no configured secret there is nothing safe to derive from, so
    // use a key that exists only in this process's memory.
    this.key = deriveSigningKey(secret && secret.length >= 16 ? secret : randomBytes(32), RENDER_TOKEN_PURPOSE);
  }

  mint(certificateId: string, laboratoryId: string, ttlSeconds: number = RENDER_TOKEN_TTL_SECONDS): string {
    const ttl = Math.min(Math.max(1, ttlSeconds), RENDER_TOKEN_TTL_SECONDS);
    const claims: RenderTokenClaims = {
      c: certificateId,
      l: laboratoryId,
      exp: Math.floor(Date.now() / 1000) + ttl,
    };
    return signToken(claims, this.key, RENDER_TOKEN_PURPOSE);
  }

  /** Throws SignedTokenError when the token is absent, malformed, forged
   * or expired. */
  verify(token: unknown): { certificateId: string; laboratoryId: string } {
    const claims = verifyToken<RenderTokenClaims>(token, this.key, RENDER_TOKEN_PURPOSE);
    if (typeof claims.c !== "string" || typeof claims.l !== "string" || !claims.c || !claims.l) {
      // Signed by us but not shaped like a render token.
      throw new Error("Render token is missing its certificate binding");
    }
    return { certificateId: claims.c, laboratoryId: claims.l };
  }
}
