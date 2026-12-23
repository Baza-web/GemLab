import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ChainOfCustodyEventType, PartnerSubmissionStatus, Prisma } from "@prisma/client";
import { PartnerAuthContext, TenantJwtPayload } from "../auth/types";
import { CustomerService } from "../customer/customer.service";
import { GemstoneService } from "../gemstone/gemstone.service";
import { JewelleryService } from "../jewellery/jewellery.service";
import { PARTNER_VISIBLE_CERTIFICATE_STATUSES } from "../partner/partner-certificate-visibility";
import { PrismaService } from "../prisma/prisma.service";
import { SampleService } from "../sample/sample.service";
import { AcceptPartnerSubmissionDto } from "./dto/accept-partner-submission.dto";
import { CreatePartnerSubmissionDto } from "./dto/create-partner-submission.dto";
import { ListPartnerSubmissionsQueryDto } from "./dto/list-partner-submissions-query.dto";
import { RejectPartnerSubmissionDto } from "./dto/reject-partner-submission.dto";
import { decodeSubmissionCursor, encodeSubmissionCursor } from "./partner-submission-cursor";
import {
  DECLARED_KEYS,
  OPEN_PARTNER_SUBMISSION_STATUSES,
  PARTNER_SUBMISSION_LIST_DEFAULT_LIMIT,
} from "./partner-submission.constants";
import {
  CertificateSnapshot,
  PARTNER_SUBMISSION_INCLUDE,
  PartnerSubmissionRow,
  PartnerSubmissionView,
  StaffSubmissionCertificate,
  StaffSubmissionView,
  fromPartnerSubmissionId,
  readCertificateSnapshot,
  toPartnerSubmissionView,
  toStaffSubmissionView,
} from "./partner-submission.mapper";

const ENTITY_TYPE = "PartnerSubmission";
const MAX_CREATE_ATTEMPTS = 3;
const STAFF_LIST_LIMIT = 200;

/** One message for "no such id", "malformed id" and "another laboratory's
 * id" — the three must be indistinguishable (docs/tenant-isolation.md). */
const NOT_FOUND_MESSAGE = "Submission not found";

interface AuditEntry {
  laboratoryId: string;
  actorUserId: string | null;
  action: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

interface StaleSubmissionRow {
  id: string;
  status: PartnerSubmissionStatus;
  updatedAt: Date;
  stored: unknown;
  live: unknown;
}

/**
 * Certification requests sent by a partner (docs/partner-api.md).
 *
 * Tenant scoping is the same rule as every business module
 * (docs/tenant-isolation.md): `laboratoryId` always comes from the
 * authenticated principal — the partner credential or the staff JWT —
 * never from the request, and it is part of every query, so another
 * laboratory's request is answered exactly like one that does not exist.
 *
 * Status machine (anything else is a 409, and every arrow writes an
 * AuditLog row):
 *
 *   REQUESTED --accept (staff)--------------> RECEIVED
 *   REQUESTED --cancel (partner)------------> CANCELLED
 *   REQUESTED / RECEIVED --reject (staff)---> REJECTED
 *   RECEIVED  --a certificate is issued-----> CERTIFIED
 *
 * Every transition locks the request row, re-reads its status and only
 * then writes, so two racing actors cannot both win; the loser gets the 409.
 */
@Injectable()
export class PartnerSubmissionService {
  private readonly logger = new Logger(PartnerSubmissionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sampleService: SampleService,
    private readonly customerService: CustomerService,
    private readonly gemstoneService: GemstoneService,
    private readonly jewelleryService: JewelleryService,
  ) {}

  // -------------------------------------------------------------------------
  // Partner-facing (called by apps/api/src/partner, PartnerAuthGuard)
  // -------------------------------------------------------------------------

  /**
   * Idempotent on (laboratory, partner, externalReference) while an open
   * request exists: a repeat returns that request (`created: false`) instead of
   * making a second one. The find-then-insert below is only the fast path;
   * what actually guarantees it under concurrency is the partial unique
   * index `partner_submissions_open_external_reference_key` — the loser of
   * a race gets a unique violation, loops, and finds the winner's row.
   */
  async createFromPartner(
    partner: PartnerAuthContext,
    dto: CreatePartnerSubmissionDto,
  ): Promise<{ submission: PartnerSubmissionView; created: boolean }> {
    const { laboratoryId, partnerGroupId } = partner;
    const declared: Record<string, string | null> = {};
    for (const key of DECLARED_KEYS) {
      const value = dto.declared?.[key];
      declared[key] = typeof value === "string" && value.length > 0 ? value : null;
    }

    for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt++) {
      const existing = await this.prisma.partnerSubmission.findFirst({
        where: {
          laboratoryId,
          partnerGroupId,
          externalReference: dto.externalReference,
          status: { in: [...OPEN_PARTNER_SUBMISSION_STATUSES] },
        },
        include: PARTNER_SUBMISSION_INCLUDE,
      });
      if (existing) {
        return { submission: toPartnerSubmissionView(existing), created: false };
      }

      try {
        const created = await this.prisma.$transaction(async (tx) => {
          const row = await tx.partnerSubmission.create({
            data: {
              laboratoryId,
              partnerCredentialId: partner.credentialId,
              partnerGroupId,
              externalReference: dto.externalReference,
              itemKind: dto.itemKind,
              requestedCertificateType: dto.requestedCertificateType,
              description: dto.description,
              declared,
              notes: dto.notes ? dto.notes : null,
            },
            include: PARTNER_SUBMISSION_INCLUDE,
          });
          await this.writeAudit(tx, {
            laboratoryId,
            actorUserId: null,
            action: "partnerSubmission.create",
            entityId: row.id,
            after: {
              status: row.status,
              externalReference: row.externalReference,
              itemKind: row.itemKind,
              requestedCertificateType: row.requestedCertificateType,
              partnerCredentialId: partner.credentialId,
              partnerGroupId,
            },
          });
          return row;
        });
        return { submission: toPartnerSubmissionView(created), created: true };
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          // A concurrent create for the same reference won — go round and
          // return its row.
          continue;
        }
        throw error;
      }
    }

    throw new ConflictException("Another request for this externalReference is being created — retry");
  }

  async findOneForPartner(partner: PartnerAuthContext, externalId: string): Promise<PartnerSubmissionView> {
    await this.syncCertificateState(partner.laboratoryId);
    return toPartnerSubmissionView(await this.findRowForPartnerOrThrow(partner, externalId));
  }

  /**
   * `updatedAt` ascending, then `id` — a total order, so the cursor is
   * exact even when several rows share one `updatedAt`. The certificate
   * state is reconciled first, so a certificate issued or revoked since the
   * last poll has already moved its request's `updatedAt` by the time the
   * page is read.
   */
  async listForPartner(
    partner: PartnerAuthContext,
    query: ListPartnerSubmissionsQueryDto,
  ): Promise<{ submissions: PartnerSubmissionView[]; nextCursor: string | null }> {
    const { laboratoryId, partnerGroupId } = partner;
    await this.syncCertificateState(laboratoryId);

    const limit = query.limit ?? PARTNER_SUBMISSION_LIST_DEFAULT_LIMIT;
    const filters: Prisma.PartnerSubmissionWhereInput[] = [];
    if (query.updatedSince) {
      filters.push({ updatedAt: { gte: new Date(query.updatedSince) } });
    }
    if (query.cursor) {
      const cursor = decodeSubmissionCursor(query.cursor);
      filters.push({
        OR: [{ updatedAt: { gt: cursor.updatedAt } }, { updatedAt: cursor.updatedAt, id: { gt: cursor.id } }],
      });
    }

    const rows = await this.prisma.partnerSubmission.findMany({
      where: { laboratoryId, partnerGroupId, AND: filters },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: limit + 1,
      include: PARTNER_SUBMISSION_INCLUDE,
    });

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      submissions: page.map(toPartnerSubmissionView),
      nextCursor: rows.length > limit && last ? encodeSubmissionCursor({ updatedAt: last.updatedAt, id: last.id }) : null,
    };
  }

  /** Partner cancel — only while REQUESTED (the item has not been taken in
   * yet). Anything later is the laboratory's to close, so it is a 409. */
  async cancelFromPartner(partner: PartnerAuthContext, externalId: string): Promise<PartnerSubmissionView> {
    const laboratoryId = partner.laboratoryId;
    const existing = await this.findRowForPartnerOrThrow(partner, externalId);

    await this.prisma.$transaction(async (tx) => {
      const status = await this.lockAndReadStatus(tx, laboratoryId, existing.id);
      if (status !== PartnerSubmissionStatus.REQUESTED) {
        throw new ConflictException(`Only a REQUESTED submission can be cancelled (this one is ${status})`);
      }
      await tx.partnerSubmission.update({
        where: { id: existing.id },
        data: { status: PartnerSubmissionStatus.CANCELLED },
      });
      await this.writeAudit(tx, {
        laboratoryId,
        actorUserId: null,
        action: "partnerSubmission.cancel",
        entityId: existing.id,
        before: { status: PartnerSubmissionStatus.REQUESTED },
        after: { status: PartnerSubmissionStatus.CANCELLED, partnerCredentialId: partner.credentialId },
      });
    });

    return toPartnerSubmissionView(await this.findRowForPartnerOrThrow(partner, externalId));
  }

  /**
   * The one lookup-by-id every partner route goes through. Scoped by the
   * laboratory AND the partner (key group): a request that belongs to
   * another laboratory, or to another partner of the same laboratory, is
   * the same 404 as one that does not exist.
   */
  private async findRowForPartnerOrThrow(partner: PartnerAuthContext, externalId: string): Promise<PartnerSubmissionRow> {
    const id = fromPartnerSubmissionId(externalId);
    const row = id
      ? await this.prisma.partnerSubmission.findFirst({
          where: { id, laboratoryId: partner.laboratoryId, partnerGroupId: partner.partnerGroupId },
          include: PARTNER_SUBMISSION_INCLUDE,
        })
      : null;
    if (!row) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    return row;
  }

  // -------------------------------------------------------------------------
  // Staff-facing (GemlabOS "Partner requests", JwtTenantAuthGuard)
  // -------------------------------------------------------------------------

  async listForStaff(laboratoryId: string, status?: PartnerSubmissionStatus): Promise<StaffSubmissionView[]> {
    await this.syncCertificateState(laboratoryId);

    const rows = await this.prisma.partnerSubmission.findMany({
      where: { laboratoryId, ...(status ? { status } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: STAFF_LIST_LIMIT,
      include: PARTNER_SUBMISSION_INCLUDE,
    });
    return this.toStaffViews(laboratoryId, rows);
  }

  async findOneForStaff(laboratoryId: string, id: string): Promise<StaffSubmissionView> {
    const row = await this.prisma.partnerSubmission.findFirst({
      where: { id, laboratoryId },
      include: PARTNER_SUBMISSION_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    const [view] = await this.toStaffViews(laboratoryId, [row]);
    return view;
  }

  /**
   * REQUESTED -> RECEIVED: the laboratory takes the request in and a Sample
   * now stands for the physical item.
   *
   * The sample (and, optionally, the item and a RECEIVED custody event) is
   * created by calling the normal intake services — SampleService.register,
   * GemstoneService.register / JewelleryService.register,
   * SampleService.recordCustodyEvent — never by writing those tables here,
   * so numbering, tenant checks and the append-only custody trail behave
   * exactly as they do for a walk-in. Each needs the same permission the
   * ordinary screen needs (`sample:create`, `gemstone:create` /
   * `jewellery:create`, `custody:create`), checked up front, before
   * anything is written.
   *
   * What is saved is what the staff member confirmed in this call. The
   * partner's `declared` values only pre-fill the form; they are claims,
   * not findings, and are never copied anywhere by the server on its own.
   *
   * The request row is locked (`SELECT ... FOR UPDATE`) for the duration,
   * so a concurrent cancel/reject/second accept waits and then sees
   * RECEIVED -> 409, instead of racing the sample registration. The intake
   * services commit on their own connections, so if this fails after the
   * sample exists (only an outage mid-way can do that — everything
   * checkable is checked first) the request simply stays REQUESTED and the
   * sample can be attached on the retry with `existingSampleId`.
   */
  async accept(user: TenantJwtPayload, id: string, dto: AcceptPartnerSubmissionDto): Promise<StaffSubmissionView> {
    const laboratoryId = user.laboratoryId;
    const linkingExisting = Boolean(dto.existingSampleId);

    if (dto.gemstone && dto.jewellery) {
      throw new BadRequestException("Register either a gemstone or a jewellery item, not both");
    }
    if (
      linkingExisting &&
      (dto.sampleDescription || dto.customerId || dto.recordReceived || dto.gemstone || dto.jewellery)
    ) {
      throw new BadRequestException(
        "existingSampleId links a sample that is already registered — it cannot be combined with new-sample fields",
      );
    }

    if (!linkingExisting) {
      this.assertHasPermission(user, "sample:create");
    }
    if (dto.gemstone) {
      this.assertHasPermission(user, "gemstone:create");
    }
    if (dto.jewellery) {
      this.assertHasPermission(user, "jewellery:create");
    }
    if (dto.recordReceived) {
      this.assertHasPermission(user, "custody:create");
    }

    const before = await this.prisma.partnerSubmission.findFirst({ where: { id, laboratoryId } });
    if (!before) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    if (before.status !== PartnerSubmissionStatus.REQUESTED) {
      throw new ConflictException(`Only a REQUESTED submission can be accepted (this one is ${before.status})`);
    }

    // Both 404 for another laboratory's id, before anything is written.
    const existingSample = dto.existingSampleId
      ? await this.sampleService.findOneOrThrow(laboratoryId, dto.existingSampleId)
      : null;
    if (dto.customerId) {
      await this.customerService.findOneOrThrow(laboratoryId, dto.customerId);
    }

    try {
      await this.prisma.$transaction(
        async (tx) => {
          const status = await this.lockAndReadStatus(tx, laboratoryId, id);
          if (status !== PartnerSubmissionStatus.REQUESTED) {
            throw new ConflictException(`Only a REQUESTED submission can be accepted (this one is ${status})`);
          }

          let sampleId: string;
          let sampleNumber: string;
          let registeredItem: string | null = null;

          if (existingSample) {
            const alreadyLinked = await tx.partnerSubmission.findFirst({
              where: { sampleId: existingSample.id },
              select: { id: true },
            });
            if (alreadyLinked) {
              throw new ConflictException("That sample is already linked to another partner request");
            }
            sampleId = existingSample.id;
            sampleNumber = existingSample.sampleNumber;
          } else {
            const sample = await this.sampleService.register(laboratoryId, {
              customerId: dto.customerId,
              description: dto.sampleDescription?.trim() || before.description,
            });
            sampleId = sample.id;
            sampleNumber = sample.sampleNumber;

            if (dto.gemstone) {
              const gemstone = await this.gemstoneService.register(laboratoryId, { sampleId, ...dto.gemstone });
              registeredItem = gemstone.gemstoneNumber;
            }
            if (dto.jewellery) {
              const item = await this.jewelleryService.register(laboratoryId, { sampleId, ...dto.jewellery });
              registeredItem = item.jewelleryNumber;
            }
            if (dto.recordReceived) {
              await this.sampleService.recordCustodyEvent(laboratoryId, sampleId, user.sub, {
                eventType: ChainOfCustodyEventType.RECEIVED,
                note: `Received against partner request ${before.externalReference}`,
              });
            }
          }

          await tx.partnerSubmission.update({
            where: { id },
            data: { status: PartnerSubmissionStatus.RECEIVED, sampleId },
          });
          await this.writeAudit(tx, {
            laboratoryId,
            actorUserId: user.sub,
            action: "partnerSubmission.accept",
            entityId: id,
            before: { status: PartnerSubmissionStatus.REQUESTED, sampleId: null },
            after: {
              status: PartnerSubmissionStatus.RECEIVED,
              sampleId,
              sampleNumber,
              sampleSource: existingSample ? "LINKED" : "REGISTERED",
              registeredItem,
              custodyReceivedRecorded: Boolean(dto.recordReceived),
            },
          });
        },
        { timeout: 20_000 },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        // partner_submissions.sampleId is unique — a second request raced
        // us onto the same existing sample.
        throw new ConflictException("That sample is already linked to another partner request");
      }
      throw error;
    }

    // A sample linked after the fact may already carry an issued certificate.
    await this.syncCertificateState(laboratoryId, user.sub);
    return this.findOneForStaff(laboratoryId, id);
  }

  /** REQUESTED or RECEIVED -> REJECTED, with the reason the partner will
   * read. A request that was already taken in keeps its sample link, so
   * the partner still sees which sample number to ask about. */
  async reject(user: TenantJwtPayload, id: string, dto: RejectPartnerSubmissionDto): Promise<StaffSubmissionView> {
    const laboratoryId = user.laboratoryId;

    await this.prisma.$transaction(async (tx) => {
      const status = await this.lockAndReadStatus(tx, laboratoryId, id);
      if (!OPEN_PARTNER_SUBMISSION_STATUSES.some((open) => open === status)) {
        throw new ConflictException(
          `Only a REQUESTED or RECEIVED submission can be rejected (this one is ${status})`,
        );
      }
      await tx.partnerSubmission.update({
        where: { id },
        data: { status: PartnerSubmissionStatus.REJECTED, rejectionReason: dto.reason },
      });
      await this.writeAudit(tx, {
        laboratoryId,
        actorUserId: user.sub,
        action: "partnerSubmission.reject",
        entityId: id,
        before: { status, rejectionReason: null },
        after: { status: PartnerSubmissionStatus.REJECTED, rejectionReason: dto.reason },
      });
    });

    return this.findOneForStaff(laboratoryId, id);
  }

  // -------------------------------------------------------------------------
  // Certificate state -> submission (RECEIVED -> CERTIFIED, and resurfacing)
  // -------------------------------------------------------------------------

  /**
   * Brings every request of this laboratory in line with the certificates
   * that now exist for its sample (sample -> gemstone / jewellery item ->
   * certificate, partner-visible statuses only):
   *
   *  - RECEIVED with at least one such certificate becomes CERTIFIED;
   *  - any change to the list — a second certificate, ISSUED -> REVOKED,
   *    ... — rewrites the stored snapshot. That write is the point: it
   *    moves `updatedAt`, so the request shows up again in the partner's
   *    `updatedSince` poll and the partner re-reads the certificate status.
   *
   * It is a comparison of live state against stored state, not an event
   * handler, which makes it idempotent and safe to call from anywhere:
   * right after a staff certificate action (CertificateChangeInterceptor —
   * the prompt path) and at the start of every submission read (the safety
   * net, which also covers a certificate changed by any path that has no
   * hook, now or in the future). When nothing changed it is one indexed
   * query that returns no rows.
   *
   * Each change is a conditional write keyed on the row's previous
   * `updatedAt`, so two reconciles running at once apply it — and audit
   * it — exactly once.
   */
  async syncCertificateState(laboratoryId: string, actorUserId: string | null = null): Promise<number> {
    const visibleStatuses = Prisma.join([...PARTNER_VISIBLE_CERTIFICATE_STATUSES]);
    const stale = await this.prisma.$queryRaw<StaleSubmissionRow[]>`
      SELECT ps."id", ps."status"::text AS "status", ps."updatedAt",
             ps."certificateSnapshot" AS "stored", live."snapshot" AS "live"
      FROM "partner_submissions" ps
      CROSS JOIN LATERAL (
        SELECT COALESCE(
                 jsonb_agg(jsonb_build_array(c."certificateNumber", c."status"::text)
                           ORDER BY c."issuedAt", c."certificateNumber"),
                 '[]'::jsonb
               ) AS "snapshot"
        FROM (
          SELECT gc."certificateNumber", gc."status", gc."issuedAt"
          FROM "gemstones" g
          JOIN "certificates" gc ON gc."gemstoneId" = g."id"
          WHERE g."sampleId" = ps."sampleId" AND gc."laboratoryId" = ps."laboratoryId"
          UNION ALL
          SELECT jc."certificateNumber", jc."status", jc."issuedAt"
          FROM "jewellery_items" j
          JOIN "certificates" jc ON jc."jewelleryItemId" = j."id"
          WHERE j."sampleId" = ps."sampleId" AND jc."laboratoryId" = ps."laboratoryId"
        ) c
        WHERE c."certificateNumber" IS NOT NULL
          AND c."status"::text IN (${visibleStatuses})
      ) live
      WHERE ps."laboratoryId" = ${laboratoryId}
        AND ps."sampleId" IS NOT NULL
        AND live."snapshot" <> ps."certificateSnapshot"`;

    let changed = 0;
    for (const row of stale) {
      const live = readCertificateSnapshot(row.live);
      const stored = readCertificateSnapshot(row.stored);
      const becomesCertified = row.status === PartnerSubmissionStatus.RECEIVED && live.length > 0;
      const nextStatus = becomesCertified ? PartnerSubmissionStatus.CERTIFIED : row.status;

      const applied = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.partnerSubmission.updateMany({
          where: { id: row.id, laboratoryId, status: row.status, updatedAt: row.updatedAt },
          data: { status: nextStatus, certificateSnapshot: live },
        });
        if (claimed.count !== 1) {
          return false; // someone else reconciled (or transitioned) it first
        }
        await this.writeAudit(tx, {
          laboratoryId,
          actorUserId,
          action: becomesCertified ? "partnerSubmission.certify" : "partnerSubmission.certificatesChanged",
          entityId: row.id,
          before: { status: row.status, certificates: this.describeSnapshot(stored) },
          after: { status: nextStatus, certificates: this.describeSnapshot(live) },
        });
        return true;
      });
      if (applied) {
        changed += 1;
      }
    }
    return changed;
  }

  /** `syncCertificateState` for callers that must never fail because of it
   * (the certificate action that triggered it has already succeeded). */
  async syncCertificateStateQuietly(laboratoryId: string, actorUserId: string | null = null): Promise<void> {
    try {
      await this.syncCertificateState(laboratoryId, actorUserId);
    } catch (error) {
      // Not lost: the next submission read reconciles the same difference.
      this.logger.error(
        `Could not reconcile partner submissions for laboratory ${laboratoryId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // -------------------------------------------------------------------------

  private describeSnapshot(snapshot: CertificateSnapshot): Prisma.InputJsonValue {
    return snapshot.map(([certificateNumber, status]) => ({ certificateNumber, status }));
  }

  /** Certificates (drafts included) of each request's sample, for the
   * staff view — one query for the whole page, grouped in memory. */
  private async toStaffViews(laboratoryId: string, rows: PartnerSubmissionRow[]): Promise<StaffSubmissionView[]> {
    const sampleIds = rows.map((row) => row.sampleId).filter((sampleId): sampleId is string => Boolean(sampleId));
    const bySampleId = new Map<string, StaffSubmissionCertificate[]>();

    if (sampleIds.length > 0) {
      const certificates = await this.prisma.certificate.findMany({
        where: {
          laboratoryId,
          OR: [{ gemstone: { sampleId: { in: sampleIds } } }, { jewelleryItem: { sampleId: { in: sampleIds } } }],
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          certificateNumber: true,
          status: true,
          type: true,
          gemstone: { select: { sampleId: true } },
          jewelleryItem: { select: { sampleId: true } },
        },
      });
      for (const certificate of certificates) {
        const sampleId = certificate.gemstone?.sampleId ?? certificate.jewelleryItem?.sampleId;
        if (!sampleId) {
          continue;
        }
        const list = bySampleId.get(sampleId) ?? [];
        list.push({
          id: certificate.id,
          certificateNumber: certificate.certificateNumber,
          status: certificate.status,
          type: certificate.type,
        });
        bySampleId.set(sampleId, list);
      }
    }

    // A partner is named after its group's first key (whose id is the
    // group id), so a request sent with a replacement key still shows
    // under the same partner.
    const groupIds = [...new Set(rows.map((row) => row.partnerGroupId))];
    const groupNames = new Map<string, string>();
    if (groupIds.length > 0) {
      const firstKeys = await this.prisma.partnerCredential.findMany({
        where: { laboratoryId, id: { in: groupIds } },
        select: { id: true, name: true },
      });
      for (const key of firstKeys) {
        groupNames.set(key.id, key.name);
      }
    }

    return rows.map((row) =>
      toStaffSubmissionView(
        row,
        row.sampleId ? (bySampleId.get(row.sampleId) ?? []) : [],
        groupNames.get(row.partnerGroupId) ?? row.partnerCredential.name,
      ),
    );
  }

  /**
   * Locks one request row for the rest of the transaction and returns its
   * status — 404 when it is not this laboratory's. Every transition reads
   * the status through here, so the check and the write that follows are
   * one atomic step: a concurrent accept / reject / cancel on the same
   * request waits for this transaction and then sees the new status.
   */
  private async lockAndReadStatus(
    tx: Prisma.TransactionClient,
    laboratoryId: string,
    id: string,
  ): Promise<PartnerSubmissionStatus> {
    const locked = await tx.$queryRaw<{ status: PartnerSubmissionStatus }[]>`
      SELECT "status"::text AS "status"
      FROM "partner_submissions"
      WHERE "id" = ${id} AND "laboratoryId" = ${laboratoryId}
      FOR UPDATE`;
    if (locked.length !== 1) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    return locked[0].status;
  }

  /** Same dynamic check as ExaminationService.assertHasPermission
   * (docs/permission-matrix.md "Phase 3 additions"): which permissions an
   * accept needs depends on what the body asks it to register. */
  private assertHasPermission(user: TenantJwtPayload, permission: string) {
    if (!user.permissions?.includes(permission)) {
      throw new ForbiddenException(`Missing required permission: ${permission}`);
    }
  }

  private async writeAudit(client: Prisma.TransactionClient, entry: AuditEntry) {
    await client.auditLog.create({
      data: {
        laboratoryId: entry.laboratoryId,
        actorUserId: entry.actorUserId,
        action: entry.action,
        entityType: ENTITY_TYPE,
        entityId: entry.entityId,
        beforeData: entry.before,
        afterData: entry.after,
      },
    });
  }
}
