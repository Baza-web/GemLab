import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { TenantJwtPayload } from "./types";
import { getRequiredAuthSecret } from "./secrets";

@Injectable()
export class JwtTenantStrategy extends PassportStrategy(Strategy, "jwt-tenant") {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getRequiredAuthSecret("JWT_ACCESS_SECRET"),
    });
  }

  validate(payload: TenantJwtPayload): TenantJwtPayload {
    if (payload.scope !== "tenant" || !payload.laboratoryId) {
      throw new UnauthorizedException("Invalid token scope");
    }
    return payload;
  }
}
