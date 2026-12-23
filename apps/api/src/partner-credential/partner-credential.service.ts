import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import * as argon2 from "argon2";
import { PrismaService } from "../prisma/prisma.service";
import { CreatePartnerCredentialDto } from "./dto/create-partner-credential.dto";
import { CreateReplacementPartnerCredentialDto } from "./dto/create-replacement-partner-credential.dto";
import { PARTNER_CREDENTIAL_PUBLIC_SELECT } from "./partner-credential-public-select";
import { derivePartnerKeyPrefix, generatePartnerRawKey } from "./partner-key";
import { DEFAULT_PARTNER_SCOPES, PARTNER_SCOPES } from "./partner-scopes";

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
   * and issuing a new one.
   *
   * A key issued here always starts a NEW partner (group): its
   * `partnerGroupId` is its own id, so it sees no certification request
   * created with any other key. To give an existing partner a new key that
   * keeps its history, use `createReplacement`. */
  create(laboratoryId: string, createdByUserId: string, dto: CreatePartnerCredentialDto) {
    return this.issue(laboratoryId, createdByUserId, { name: dto.name, scopes: dto.scopes ?? DEFAULT_PARTNER_SCOPES });
  }

  /**
   * Issues a second key for the partner that `sourceId` belongs to: the
   * new key joins the same group, so it sees — and can cancel — that
   * partner's existing certification requests. The source key is left
   * exactly as it is (still active unless it was already revoked), so the
   * partner can switch over before staff revoke the old one.
   *
   * Name and scopes default to the source key's: a replacement is the same
   * partner with the same access unless staff say otherwise. Works for a
   * revoked source too — a partner whose key was pulled after a leak still
   * needs a way back to its own history.
   */
  async createReplacement(
    laboratoryId: string,
    createdByUserId: string,
    sourceId: string,
    dto: CreateReplacementPartnerCredentialDto,
  ) {
    // Cross-tenant id -> 404, like every other lookup here.
    const source = await this.prisma.partnerCredential.findFirst({ where: { id: sourceId, laboratoryId } });
    if (!source) {
      throw new NotFoundException("Partner credential not found");
    }
    return this.issue(
      laboratoryId,
      createdByUserId,
      { name: dto.name ?? source.name, scopes: dto.scopes ?? source.scopes },
      { partnerGroupId: source.partnerGroupId, replacesCredentialId: source.id },
    );
  }

  private async issue(
    laboratoryId: string,
    createdByUserId: string,
    input: { name: string; scopes: readonly string[] },
    replacement?: { partnerGroupId: string; replacesCredentialId: string },
  ) {
    // Stored in the catalogue's own order whatever order the issuer sent,
    // so two keys with the same grants always list identically. Anything
    // not in the catalogue (possible only for a replacement copying an old
    // row) is dropped rather than carried forward.
    const requested = new Set<string>(input.scopes);
    const scopes = PARTNER_SCOPES.filter((scope) => requested.has(scope));

    const rawKey = generatePartnerRawKey();
    const keyPrefix = derivePartnerKeyPrefix(rawKey);
    const hashedKey = await argon2.hash(rawKey);

    const credential = await this.prisma.$transaction(async (tx) => {
      const created = await tx.partnerCredential.create({
        data: {
          laboratoryId,
          name: input.name,
          keyPrefix,
          hashedKey,
          scopes,
          createdByUserId,
          ...(replacement ? { partnerGroupId: replacement.partnerGroupId } : {}),
        },
        select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
      });
      if (replacement) {
        return created;
      }
      // A new partner: the group is named after its first key. Done in the
      // same transaction as the insert, so the key is never visible (or
      // usable) with any other group id.
      return tx.partnerCredential.update({
        where: { id: created.id },
        data: { partnerGroupId: created.id },
        select: PARTNER_CREDENTIAL_PUBLIC_SELECT,
      });
    });

    await this.writeAuditLog(
      laboratoryId,
      createdByUserId,
      replacement ? "partnerCredential.createReplacement" : "partnerCredential.create",
      credential.id,
      {
        after: {
          name: credential.name,
          keyPrefix: credential.keyPrefix,
          scopes: credential.scopes,
          partnerGroupId: credential.partnerGroupId,
          ...(replacement ? { replacesCredentialId: replacement.replacesCredentialId } : {}),
        },
      },
    );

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

  /** The one place a partner scope is actually compared. Routes declare
   * what they need with `@RequirePartnerScope(...)` and `PartnerScopeGuard`
   * calls this; it stays public for the rare check a decorator can't
   * express. A scope grants only itself — nothing is implied by another. */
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
