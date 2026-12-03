import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { PrismaService } from "../prisma/prisma.service";
import { TenantJwtPayload } from "./types";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    // Email is unique per laboratory, not globally — a user must be looked up
    // together with their laboratory. Login does not accept a laboratoryId
    // from the client; if an email exists in multiple laboratories, the
    // customer-facing login flow (added with the customer portal) will
    // disambiguate by laboratory slug/subdomain, not by trusting client input.
    const user = await this.prisma.user.findFirst({
      where: { email, isActive: true },
      include: {
        userRoles: {
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordValid = await argon2.verify(user.passwordHash, password);
    if (!passwordValid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const roles = user.userRoles.map((ur) => ur.role.key);
    const permissions = Array.from(
      new Set(
        user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.key)),
      ),
    );

    const payload: TenantJwtPayload = {
      sub: user.id,
      laboratoryId: user.laboratoryId,
      scope: "tenant",
      roles,
      permissions,
    };

    return this.issueTokens(payload);
  }

  async issueTokens(payload: TenantJwtPayload) {
    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET ?? "dev-only-insecure-secret",
      expiresIn: process.env.JWT_ACCESS_TTL ?? "15m",
    });
    const refreshToken = this.jwt.sign(
      { sub: payload.sub, laboratoryId: payload.laboratoryId, scope: payload.scope },
      {
        secret: process.env.JWT_REFRESH_SECRET ?? "dev-only-insecure-refresh-secret",
        expiresIn: process.env.JWT_REFRESH_TTL ?? "30d",
      },
    );
    return { accessToken, refreshToken };
  }

  static async hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain);
  }
}
