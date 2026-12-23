import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { Strategy } from "passport-custom";
import type { Request } from "express";
import { PartnerCredentialService } from "../partner-credential/partner-credential.service";
import { PartnerAuthContext } from "./types";

/**
 * Partner API authentication scheme (docs/api-architecture.md "Partner
 * API"): a static, scoped bearer-style key — not a JWT, so `passport-jwt`
 * doesn't apply — sent as `Authorization: ApiKey <rawkey>`. Deliberately a
 * different scheme word (`ApiKey`, not `Bearer`) so the two auth types can
 * never be confused by a client or a proxy/log line at a glance.
 */
export const PARTNER_AUTH_SCHEME = "ApiKey";

@Injectable()
export class PartnerApiKeyStrategy extends PassportStrategy(Strategy, "partner-api-key") {
  constructor(private readonly partnerCredentialService: PartnerCredentialService) {
    super();
  }

  async validate(req: Request): Promise<PartnerAuthContext> {
    const header = req.headers.authorization;
    if (!header) {
      throw new UnauthorizedException("Missing Authorization header");
    }

    const [scheme, rawKey] = header.split(" ");
    if (scheme !== PARTNER_AUTH_SCHEME || !rawKey) {
      throw new UnauthorizedException(`Expected 'Authorization: ${PARTNER_AUTH_SCHEME} <key>'`);
    }

    // validateRawKey narrows by keyPrefix then argon2-verifies every
    // candidate — never assumes the prefix alone is unique
    // (docs/architecture.md §6). Revoked or no-match both resolve to the
    // same generic 401 here; see docs/api-architecture.md for why these
    // two cases are not distinguished in the error response.
    const credential = await this.partnerCredentialService.validateRawKey(rawKey);
    if (!credential) {
      throw new UnauthorizedException("Invalid or revoked partner API key");
    }

    return {
      laboratoryId: credential.laboratoryId,
      credentialId: credential.id,
      credentialName: credential.name,
      partnerGroupId: credential.partnerGroupId,
      scopes: credential.scopes,
      authType: "partner",
    };
  }
}
