import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import * as argon2 from "argon2";
import { PrismaService } from "../prisma/prisma.service";
import { CreatePartnerCredentialDto } from "./dto/create-partner-credential.dto";
import { PARTNER_CREDENTIAL_PUBLIC_SELECT } from "./partner-credential-public-select";
import { derivePartnerKeyPrefix, generatePartnerRawKey } from "./partner-key";

/** Phase 0 fixed scope set (docs/architecture.md §6). Not yet client-
 * suppliable — `CreatePartnerCredentialDto` has no `scopes` field — but the
 * schema (`PartnerCredential.scopes` is a `String[]`, not a single enum)
 * is deliberately shaped so a later phase (e.g. `partner:sample:create`)
 * is an additive data change, not a migration. */
export const PHASE_0_PARTNER_SCOPES = ["partner:ping"] as const;

/**
 * Same tenant-scoping convention as every business module
 * (docs/tenant-isolation.md): `laboratoryId` always comes from the
 * authenticated tenant JWT via the controller, never client input, and a
 * cross-tenant lookup/revoke-by-id returns 404, never 403 — a partner
 * credential's existence in another laboratory must never be revealed.
 *
 * Password-hashing mechanism intentionally identical to `AuthService`/
 * `PlatformAuthService` (argon2id via the `argon2` package) — see
 * docs/security-plan.md "Passwords hashed with argon2id."
 */
@Injectable()
export class PartnerCredentialService {
  constructor(private readonly prisma: PrismaService) {}

  /** Issues a new partner API key. Returns the **raw key exactly once** —
   * it is never persisted and can never be retrieved again; only its
   * `keyPrefix` (clear text) and `hashedKey` (argon2id) are stored. If the
   * tenant loses the raw key, the only remedy is revoking this credential
   * and issuing a new one. */
  async create(laboratoryId: string, createdByUserId: string, dto: CreatePartnerCredentialDto) {
    const rawKey = generatePartnerRawKey();
    const keyPrefix = derivePartnerKeyPrefix(rawKey);
    const hashedKey = await argon2.hash(rawKey);

    const credential = await this.prisma.partnerCredential.create({
      data: {
        laboratoryId,
        name: dto.name,
        keyPrefix,
        hashedKey,
        scopes: [...PHASE_0_PARTNER_SCOPES],
        createdByUserId,
      },
      select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
    });

    await this.writeAuditLog(laboratoryId, createdByUserId, "partnerCredential.create", credential.id, {
      after: { name: credential.name, keyPrefix: credential.keyPrefix, scopes: credential.scopes },
    });

    // The ONLY time the raw key is ever returned or exists outside this
    // function's stack — callers (the controller/e2e tests) must treat
    // this response as unrepeatable.
    return { ...credential, rawKey };
  }

  findAll(laboratoryId: string) {
    return this.prisma.partnerCredential.findMany({
      where: { laboratoryId },
      orderBy: { createdAt: "desc" },
      select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const credential = await this.prisma.partnerCredential.findFirst({
      where: { id, laboratoryId },
      select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
    });
    if (!credential) {
      throw new NotFoundException("Partner credential not found");
    }
    return credential;
  }

  /** Soft-revoke only — the row is never deleted, matching this repo's
   * append-only/audit convention for security-sensitive records (e.g.
   * ChainOfCustodyEvent, Measurement). Revoking an already-revoked
   * credential is treated as a no-op success (idempotent), not an error. */
  async revoke(laboratoryId: string, revokedByUserId: string, id: string) {
    const existing = await this.prisma.partnerCredential.findFirst({ where: { id, laboratoryId } });
    if (!existing) {
      throw new NotFoundException("Partner credential not found");
    }

    if (existing.revokedAt) {
      return this.findOneOrThrow(laboratoryId, id);
    }

    const updated = await this.prisma.partnerCredential.update({
      where: { id },
      data: { revokedAt: new Date() },
      select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
    });

    await this.writeAuditLog(laboratoryId, revokedByUserId, "partnerCredential.revoke", id, {
      before: { revokedAt: null },
      after: { revokedAt: updated.revokedAt },
    });

    return updated;
  }

  /**
   * Authenticates a raw partner API key for `PartnerAuthGuard`
   * (apps/api/src/auth/partner-api-key.strategy.ts). The prefix narrows
   * candidate rows (it is NOT trusted alone — see docs/architecture.md
   * §6), then every candidate is argon2-verified against the raw key,
   * since `keyPrefix` is only a lookup hint, not a uniqueness guarantee.
   * Returns `null` (never throws) on any failure — "no match", "revoked",
   * and "wrong key" are all simply "cannot authenticate" from this
   * method's point of view; the strategy decides how to respond.
   */
  async validateRawKey(rawKey: string) {
    const keyPrefix = derivePartnerKeyPrefix(rawKey);
    const candidates = await this.prisma.partnerCredential.findMany({ where: { keyPrefix } });

    for (const candidate of candidates) {
      if (candidate.revokedAt) {
        continue;
      }
      const matches = await argon2.verify(candidate.hashedKey, rawKey);
      if (matches) {
        // Fire-and-forget — must never block or fail the authenticated
        // request itself (docs/architecture.md §6).
        this.prisma.partnerCredential
          .update({ where: { id: candidate.id }, data: { lastUsedAt: new Date() } })
          .catch(() => undefined);
        return candidate;
      }
    }

    return null;
  }

  /** Explicit scope check, mirroring `ExaminationService.assertHasPermission`
   * (docs/permission-matrix.md "Phase 3 additions" pattern) rather than a
   * static decorator — Phase 0 has exactly one scope, but this keeps the
   * check pattern consistent with how this repo already does per-request,
   * per-subject authorization decisions that a single `@RequirePermission`
   * can't express. */
  assertHasScope(scopes: string[], requiredScope: string) {
    if (!scopes.includes(requiredScope)) {
      throw new ForbiddenException(`Missing required scope: ${requiredScope}`);
    }
  }

  private async writeAuditLog(
    laboratoryId: string,
    actorUserId: string,
    action: string,
    entityId: string,
    data: { before?: unknown; after?: unknown },
  ) {
    await this.prisma.auditLog.create({
      data: {
        laboratoryId,
        actorUserId,
        action,
        entityType: "PartnerCredential",
        entityId,
        beforeData: data.before === undefined ? undefined : (data.before as object),
        afterData: data.after === undefined ? undefined : (data.after as object),
      },
    });
  }
}
