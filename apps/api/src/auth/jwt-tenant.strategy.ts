import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { PlatformAccessService, SWITCHED_OFF_MESSAGE } from "../platform-access/platform-access.service";
import { TenantJwtPayload } from "./types";

@Injectable()
export class JwtTenantStrategy extends PassportStrategy(Strategy, "jwt-tenant") {
  constructor(private readonly platformAccess: PlatformAccessService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_ACCESS_SECRET ?? "dev-only-insecure-secret",
    });
  }

  async validate(payload: TenantJwtPayload): Promise<TenantJwtPayload> {
    if (payload.scope !== "tenant" || !payload.laboratoryId) {
      // A platform token must never be accepted here — tenant and platform
      // auth are fully separate (docs/security-plan.md, docs/tenant-isolation.md).
      throw new UnauthorizedException("Invalid token scope");
    }
    // Someone already signed in is stopped too, not only the next sign-in.
    if (!(await this.platformAccess.mayUse(payload.laboratoryId))) {
      throw new UnauthorizedException(SWITCHED_OFF_MESSAGE);
    }
    return payload;
  }
}
