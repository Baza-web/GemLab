import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { PrismaService } from "../prisma/prisma.service";
import { PlatformAccessService, SWITCHED_OFF_MESSAGE } from "../platform-access/platform-access.service";
import { TenantJwtPayload } from "./types";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly platformAccess: PlatformAccessService,
  ) {}

  async login(laboratorySlug: string, email: string, password: string) {
    // Email is unique only within a laboratory (docs/tenant-isolation.md),
    // so the laboratory must be resolved first — by slug here, standing in
    // for the subdomain/branding the real customer-facing app will use.
    // Never resolve the laboratory from anything else the client sends.
    const laboratory = await this.prisma.laboratory.findUnique({
      where: { slug: laboratorySlug },
    });

    if (!laboratory) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const user = await this.prisma.user.findUnique({
      where: { laboratoryId_email: { laboratoryId: laboratory.id, email } },
      include: {
        userRoles: {
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordValid = await argon2.verify(user.passwordHash, password);
    if (!passwordValid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    // Said only to someone who has proved who they are.
    if (!(await this.platformAccess.mayUse(laboratory.id))) {
      throw new ForbiddenException(SWITCHED_OFF_MESSAGE);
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
