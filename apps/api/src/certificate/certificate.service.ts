import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Certificate, CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { GemstoneService } from "../gemstone/gemstone.service";
import { JewelleryService } from "../jewellery/jewellery.service";
import { DocumentService } from "../document/document.service";
import { BackupQueueService } from "../drive-backup/backup-queue.service";
import { CERTIFICATE_DATA_DTO_BY_TYPE } from "./certificate-data-dto-map";
import { normalizeManualCertificateNumber } from "./certificate-number";
import { CreateCertificateDto } from "./dto/create-certificate.dto";
import { IssueCertificateDto } from "./dto/issue-certificate.dto";
import { generateQrToken } from "./qr-token";

const MAX_ISSUE_ATTEMPTS = 5;

/**
 * Same tenant-scoping convention as every business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT, never client input, and a cross-tenant lookup returns
 * 404. `certificateNumber`/`QrIdentifier.qrCode` allocation follows
 * docs/qr-verification.md exactly: both are allocated only at issuance,
 * inside the same transaction, never at draft creation.
 */
@Injectable()
export class CertificateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gemstoneService: GemstoneService,
    private readonly jewelleryService: JewelleryService,
    private readonly documentService: DocumentService,
    private readonly backupQueue: BackupQueueService,
  ) {}

  async createDraft(laboratoryId: string, createdByUserId: string, dto: CreateCertificateDto) {
    if (!!dto.gemstoneId === !!dto.jewelleryItemId) {
      throw new BadRequestException("Exactly one of gemstoneId or jewelleryItemId is required");
    }

    if (dto.gemstoneId) {
      await this.gemstoneService.findOneOrThrow(laboratoryId, dto.gemstoneId);
    }
    if (dto.jewelleryItemId) {
      await this.jewelleryService.findOneOrThrow(laboratoryId, dto.jewelleryItemId);
    }

    const data = await this.validateData(dto.type, dto.data);

    return this.prisma.certificate.create({
      data: {
        laboratoryId,
        type: dto.type,
        gemstoneId: dto.gemstoneId,
        jewelleryItemId: dto.jewelleryItemId,
        data: data as Prisma.InputJsonValue,
        createdByUserId,
      },
    });
  }

  async findAll(laboratoryId: string, status?: CertificateStatus) {
    const certificates = await this.prisma.certificate.findMany({
      where: { laboratoryId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      include: { qrIdentifier: true },
    });

    // `scanCount` feeds the GemlabOS "QR Management" list page (one extra
    // grouped-count query rather than N+1 per-certificate lookups).
    // VerificationEvent has no laboratoryId column of its own
    // (docs/database-design.md — it's keyed only by certificateId), so
    // tenant scoping here comes from having already filtered
    // `certificates` to this laboratory above, never from trusting a
    // client-supplied id.
    const scanCounts = await this.countScansByCertificateId(certificates.map((c) => c.id));

    return certificates.map((certificate) => ({
      ...certificate,
      scanCount: scanCounts.get(certificate.id) ?? 0,
    }));
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const certificate = await this.prisma.certificate.findFirst({
      where: { id, laboratoryId },
      include: { qrIdentifier: true },
    });
    if (!certificate) {
      throw new NotFoundException("Certificate not found");
    }
    return certificate;
  }

  /**
   * Backs the GemlabOS "QR Management" per-certificate detail/analytics
   * page: total scans, scans in the last 7 days, and the most recent scan
   * events for this certificate's QR. Same tenant-scoping convention as
   * every method here — `findOneOrThrow` 404s before any VerificationEvent
   * is queried, so a cross-tenant certificate id can never be probed for
   * its scan activity either. `VerificationEvent.ipHash` and `userAgent`
   * are deliberately never selected: the IP is stored hashed for abuse
   * monitoring only (docs/qr-verification.md), never a staff-facing field,
   * and raw `queryValue` would just redisplay the same QR token the
   * certificate's own `qrIdentifier.qrCode` already carries.
   */
  async getVerificationStats(laboratoryId: string, id: string) {
    const certificate = await this.findOneOrThrow(laboratoryId, id);

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [totalScans, last7DaysScans, events] = await Promise.all([
      this.prisma.verificationEvent.count({ where: { certificateId: id } }),
      this.prisma.verificationEvent.count({
        where: { certificateId: id, createdAt: { gte: sevenDaysAgo } },
      }),
      this.prisma.verificationEvent.findMany({
        where: { certificateId: id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, lookupType: true, resultStatus: true, createdAt: true },
      }),
    ]);

    return { certificate, totalScans, last7DaysScans, events };
  }

  /** Grouped scan counts for a batch of certificate ids in one query —
   * see `findAll`'s `scanCount` field. */
  private async countScansByCertificateId(certificateIds: string[]): Promise<Map<string, number>> {
    if (certificateIds.length === 0) {
      return new Map();
    }
    const grouped = await this.prisma.verificationEvent.groupBy({
      by: ["certificateId"],
      where: { certificateId: { in: certificateIds } },
      _count: { _all: true },
    });
    return new Map(
      grouped
        .filter((row): row is typeof row & { certificateId: string } => row.certificateId !== null)
        .map((row) => [row.certificateId, row._count._all]),
    );
  }

  /**
   * Backs the GemlabOS certificate "Preview" screen: the certificate
   * itself plus its subject's identifying number and photos, each with a
   * fresh signed download URL (never a raw storage key — same convention
   * as every other Document read in this codebase). Works for a DRAFT
   * certificate too — a certificate can be previewed before issuance;
   * it simply has no `qrIdentifier` yet, and the frontend renders a
   * watermarked placeholder QR for that case rather than this endpoint
   * fabricating one (docs/qr-verification.md's hard rule: a QrIdentifier
   * is created only at the ISSUED transition, never earlier, not even for
   * display purposes).
   */
  async getPreview(laboratoryId: string, id: string) {
    const certificate = await this.findOneOrThrow(laboratoryId, id);

    let subject: {
      kind: "GEMSTONE" | "JEWELLERY";
      number: string;
      label: string;
      photos: { id: string; url: string; originalFilename: string }[];
    } | null = null;

    if (certificate.gemstoneId) {
      const gemstone = await this.gemstoneService.findOneOrThrow(laboratoryId, certificate.gemstoneId);
      subject = {
        kind: "GEMSTONE",
        number: gemstone.gemstoneNumber,
        label: [gemstone.variety, gemstone.species].filter(Boolean).join(" ") || gemstone.species,
        photos: await this.signPhotos(laboratoryId, gemstone.photos),
      };
    } else if (certificate.jewelleryItemId) {
      const item = await this.jewelleryService.findOneOrThrow(laboratoryId, certificate.jewelleryItemId);
      subject = {
        kind: "JEWELLERY",
        number: item.jewelleryNumber,
        label: item.description,
        photos: await this.signPhotos(laboratoryId, item.photos),
      };
    }

    return { certificate, subject };
  }

  /** Fresh signed URL per photo (docs/security-plan.md — never a raw
   * storage key, never a long-lived/public URL). Presigning is a local
   * crypto computation (no network round trip), so doing it per-photo
   * here is cheap even for several photos. */
  private async signPhotos(
    laboratoryId: string,
    photos: { id: string; originalFilename: string }[],
  ): Promise<{ id: string; url: string; originalFilename: string }[]> {
    return Promise.all(
      photos.map(async (photo) => {
        const { url } = await this.documentService.getWithSignedUrl(laboratoryId, photo.id);
        return { id: photo.id, url, originalFilename: photo.originalFilename };
      }),
    );
  }

  /**
   * DRAFT -> ISSUED. The certificate number is either allocated from the
   * laboratory's own sequence (the default, `dto.certificateNumber` absent
   * or blank) or supplied by the issuing staff member ("or we put a
   * number"). Either way the QrIdentifier is minted here, server-side, in
   * the same transaction, and nowhere else (docs/qr-verification.md hard
   * rule #1) — a manual number changes what the certificate is called,
   * never how or when its QR comes to exist.
   *
   * A manual number:
   *  - is normalised/validated by `normalizeManualCertificateNumber` (400);
   *  - must not already belong to any certificate of any laboratory, since
   *    `/verify/{certificateNumber}` resolves with no tenant context (409).
   *    The pre-check below only exists to give the common case a friendly
   *    answer; the `certificates.certificateNumber` unique constraint is
   *    what actually decides a race, and a manual number is never retried
   *    with a different value;
   *  - does not touch `Laboratory.certificateSequence`, so the next
   *    auto-generated number continues exactly where it would have;
   *  - is permanent: the write is conditional on the row still being a
   *    DRAFT, so a second (even concurrent) issue call can never replace
   *    the number of an issued certificate.
   */
  async issue(laboratoryId: string, id: string, issuedByUserId: string, dto: IssueCertificateDto = {}) {
    const manualNumber = normalizeManualCertificateNumber(dto.certificateNumber);

    const certificate = await this.findOneOrThrow(laboratoryId, id);
    if (certificate.status !== CertificateStatus.DRAFT) {
      throw new BadRequestException("Only a DRAFT certificate can be issued");
    }

    if (manualNumber) {
      const existing = await this.prisma.certificate.findUnique({
        where: { certificateNumber: manualNumber },
        select: { id: true },
      });
      if (existing) {
        throw this.certificateNumberInUse(manualNumber);
      }
    }

    for (let attempt = 1; attempt <= MAX_ISSUE_ATTEMPTS; attempt++) {
      const certificateNumber = manualNumber ?? (await this.nextCertificateNumber(laboratoryId));
      const qrCode = generateQrToken();

      try {
        const issued = await this.prisma.$transaction(async (tx) => {
          // Conditional on still being this laboratory's DRAFT: two issue
          // calls racing on the same certificate cannot both allocate a
          // number, and an issued certificate's number can never be
          // overwritten.
          const claimed = await tx.certificate.updateMany({
            where: { id, laboratoryId, status: CertificateStatus.DRAFT },
            data: {
              status: CertificateStatus.ISSUED,
              certificateNumber,
              issuedAt: new Date(),
              issuedByUserId,
            },
          });
          if (claimed.count !== 1) {
            throw new BadRequestException("Only a DRAFT certificate can be issued");
          }
          await tx.qrIdentifier.create({ data: { certificateId: id, qrCode } });
          await tx.auditLog.create({
            data: {
              laboratoryId,
              actorUserId: issuedByUserId,
              action: "certificate.issue",
              entityType: "Certificate",
              entityId: id,
              beforeData: { status: CertificateStatus.DRAFT, certificateNumber: null },
              afterData: {
                status: CertificateStatus.ISSUED,
                certificateNumber,
                certificateNumberSource: manualNumber ? "MANUAL" : "AUTO",
              },
            },
          });
          return tx.certificate.findUniqueOrThrow({
            where: { id },
            include: { qrIdentifier: true },
          });
        });

        // The transaction above has COMMITTED. Only now is the Google
        // Drive backup queued — one outbox row, not awaited, and it cannot
        // reject (BackupQueueService.enqueueAfterIssue swallows and logs):
        // a Drive problem can neither fail nor slow down issuing
        // (docs/drive-backup.md).
        void this.backupQueue.enqueueAfterIssue(laboratoryId, id);

        return issued;
      } catch (error) {
        // P2002: unique constraint violation on certificateNumber or qrCode.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          if (manualNumber && !this.isQrCodeCollision(error)) {
            // Someone else took this exact number between the pre-check
            // and the write. Never retried with another value — the
            // caller chose this number, so the caller chooses the next one.
            throw this.certificateNumberInUse(manualNumber);
          }
          // Auto path: astronomically unlikely for the 128-bit random QR
          // token; possible for the number only when an earlier manual
          // number happens to equal the sequence's next value. Retried
          // with fresh values (the sequence simply moves past it).
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException("Could not allocate a unique certificate number/QR code — please retry");
  }

  private certificateNumberInUse(certificateNumber: string): ConflictException {
    return new ConflictException(
      `Certificate number ${certificateNumber} is already in use. Choose another or leave blank to generate one.`,
    );
  }

  private isQrCodeCollision(error: Prisma.PrismaClientKnownRequestError): boolean {
    const target = error.meta?.target;
    const fields = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
    return fields.some((field) => field.toLowerCase().includes("qrcode"));
  }

  /** Validates `rawData` against the DTO shape for `type`, stripping
   * unknown fields and coercing types the same way the global
   * ValidationPipe does for ordinary request bodies — necessary here
   * because `data`'s shape depends on the sibling `type` field, which
   * class-validator decorators can't express directly on CreateCertificateDto. */
  private async validateData(
    type: Certificate["type"],
    rawData: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const dtoClass = CERTIFICATE_DATA_DTO_BY_TYPE[type];
    const instance = plainToInstance(dtoClass, rawData, { excludeExtraneousValues: false });
    const errors = await validate(instance as object, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length > 0) {
      const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
      throw new BadRequestException(messages.length > 0 ? messages : "Invalid certificate data");
    }
    return JSON.parse(JSON.stringify(instance)) as Record<string, unknown>;
  }

  /** Atomically allocates the next certificate number for a laboratory —
   * same row-locked-UPDATE pattern as Sample/Gemstone/JewelleryItem
   * numbering, in its own separate counter/identifier space. Unlike those,
   * this number must be globally resolvable (docs/qr-verification.md), so
   * the schema enforces global uniqueness and `issue()` retries on
   * collision rather than assuming the laboratory prefix is unique. */
  private async nextCertificateNumber(laboratoryId: string): Promise<string> {
    const laboratory = await this.prisma.laboratory.update({
      where: { id: laboratoryId },
      data: { certificateSequence: { increment: 1 } },
    });

    const prefix = laboratory.certificateNumberPrefix ?? laboratory.slug.slice(0, 3).toUpperCase();
    const year = new Date().getUTCFullYear();
    const sequence = laboratory.certificateSequence.toString().padStart(6, "0");
    return `${prefix}-${year}-${sequence}`;
  }
}
