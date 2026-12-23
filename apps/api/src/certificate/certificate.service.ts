import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Certificate, CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { GemstoneService } from "../gemstone/gemstone.service";
import { JewelleryService } from "../jewellery/jewellery.service";
import { CERTIFICATE_DATA_DTO_BY_TYPE } from "./certificate-data-dto-map";
import { CreateCertificateDto } from "./dto/create-certificate.dto";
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

  async issue(laboratoryId: string, id: string, issuedByUserId: string) {
    const certificate = await this.findOneOrThrow(laboratoryId, id);
    if (certificate.status !== CertificateStatus.DRAFT) {
      throw new BadRequestException("Only a DRAFT certificate can be issued");
    }

    for (let attempt = 1; attempt <= MAX_ISSUE_ATTEMPTS; attempt++) {
      const certificateNumber = await this.nextCertificateNumber(laboratoryId);
      const qrCode = generateQrToken();

      try {
        return await this.prisma.$transaction(async (tx) => {
          await tx.certificate.update({
            where: { id },
            data: {
              status: CertificateStatus.ISSUED,
              certificateNumber,
              issuedAt: new Date(),
              issuedByUserId,
            },
          });
          await tx.qrIdentifier.create({ data: { certificateId: id, qrCode } });
          return tx.certificate.findUniqueOrThrow({
            where: { id },
            include: { qrIdentifier: true },
          });
        });
      } catch (error) {
        // P2002: unique constraint violation on certificateNumber or qrCode.
        // Astronomically unlikely (128-bit random token, lab-prefixed
        // sequential number) but retried defensively with fresh values
        // rather than assumed impossible.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException("Could not allocate a unique certificate number/QR code — please retry");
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
