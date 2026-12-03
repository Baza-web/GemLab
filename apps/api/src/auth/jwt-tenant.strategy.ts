import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { TenantJwtPayload } from "./types";

@Injectable()
export class JwtTenantStrategy extends PassportStrategy(Strategy, "jwt-tenant") {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_ACCESS_SECRET ?? "dev-only-insecure-secret",
    });
  }

  validate(payload: TenantJwtPayload): TenantJwtPayload {
    if (payload.scope !== "tenant" || !payload.laboratoryId) {
      // A platform token must never be accepted here — tenant and platform
      // auth are fully separate (docs/security-plan.md, docs/tenant-isolation.md).
      throw new UnauthorizedException("Invalid token scope");
    }
    return payload;
  }
}
