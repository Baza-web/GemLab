import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { CertificateHandlingEventType, CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

export type IssuedCertificateStage = "ISSUED" | "PRINTED" | "CHECKED" | "DISPATCHED";

const STAGE_ORDER: IssuedCertificateStage[] = ["ISSUED", "PRINTED", "CHECKED", "DISPATCHED"];

/** Row shape used by both `list` and `getOne` — deliberately its own
 * lightweight select, not the full Certificate the main CertificateService
 * returns (no `data` JSON blob, no photos): this screen only needs enough
 * to identify and track a physical document, not re-render it. */
const ISSUED_CERTIFICATE_SELECT = {
  id: true,
  certificateNumber: true,
  type: true,
  status: true,
  issuedAt: true,
  gemstoneId: true,
  jewelleryItemId: true,
  printEvents: { select: { id: true, createdAt: true } },
  handlingEvents: {
    orderBy: { createdAt: "desc" as const },
    select: {
      id: true,
      type: true,
      note: true,
      createdAt: true,
      user: { select: { id: true, fullName: true } },
    },
  },
} satisfies Prisma.CertificateSelect;

type IssuedCertificateRow = Prisma.CertificateGetPayload<{ select: typeof ISSUED_CERTIFICATE_SELECT }>;

function computeStage(row: IssuedCertificateRow): IssuedCertificateStage {
  if (row.handlingEvents.some((e) => e.type === CertificateHandlingEventType.DISPATCHED)) return "DISPATCHED";
  if (row.handlingEvents.some((e) => e.type === CertificateHandlingEventType.CHECKED)) return "CHECKED";
  if (row.printEvents.length > 0) return "PRINTED";
  return "ISSUED";
}

/**
 * Issued Certificates list — Issued -> Printed -> Checked -> Dispatched.
 * Deliberately its own service/controller/table, separate from
 * CertificateService/CertificateController and from CertificatePrintEvent
 * (both of which parallel branches — feature/drive-backup,
 * feature/saas — are actively changing): Printed is read from the
 * existing CertificatePrintEvent rows, Checked/Dispatched/problem reports
 * are a new append-only CertificateHandlingEvent table, and nothing here
 * writes to Certificate itself. Same tenant-scoping convention as every
 * other module (docs/tenant-isolation.md): laboratoryId always from the
 * JWT, a cross-tenant id 404s.
 */
@Injectable()
export class CertificateHandlingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(laboratoryId: string, options: { stage?: string; q?: string }) {
    const q = options.q?.trim();
    if (q && (q.length < 2 || q.length > 40)) {
      throw new BadRequestException("Search text must be between 2 and 40 characters");
    }

    const rows = await this.prisma.certificate.findMany({
      where: {
        laboratoryId,
        status: CertificateStatus.ISSUED,
        ...(q ? { certificateNumber: { contains: q, mode: "insensitive" } } : {}),
      },
      orderBy: { issuedAt: "desc" },
      select: ISSUED_CERTIFICATE_SELECT,
    });

    const enriched = await this.enrich(laboratoryId, rows);

    const requestedStage = options.stage?.toUpperCase();
    if (requestedStage) {
      if (!STAGE_ORDER.includes(requestedStage as IssuedCertificateStage)) {
        throw new BadRequestException(`stage must be one of ${STAGE_ORDER.join(", ")}`);
      }
      return enriched.filter((row) => row.stage === requestedStage);
    }
    return enriched;
  }

  async getOne(laboratoryId: string, id: string) {
    const row = await this.prisma.certificate.findFirst({
      where: { id, laboratoryId },
      select: ISSUED_CERTIFICATE_SELECT,
    });
    if (!row) {
      throw new NotFoundException("Certificate not found");
    }
    const [enriched] = await this.enrich(laboratoryId, [row]);
    return enriched;
  }

  private async enrich(laboratoryId: string, rows: IssuedCertificateRow[]) {
    const gemstoneIds = rows.map((r) => r.gemstoneId).filter((id): id is string => Boolean(id));
    const jewelleryIds = rows.map((r) => r.jewelleryItemId).filter((id): id is string => Boolean(id));

    const [gemstones, jewelleryItems] = await Promise.all([
      gemstoneIds.length > 0
        ? this.prisma.gemstone.findMany({
            where: { id: { in: gemstoneIds }, laboratoryId },
            select: { id: true, variety: true, species: true, weightCarats: true },
          })
        : [],
      jewelleryIds.length > 0
        ? this.prisma.jewelleryItem.findMany({
            where: { id: { in: jewelleryIds }, laboratoryId },
            select: { id: true, description: true },
          })
        : [],
    ]);
    const gemstoneById = new Map(gemstones.map((g) => [g.id, g]));
    const jewelleryById = new Map(jewelleryItems.map((j) => [j.id, j]));

    return rows.map((row) => {
      let subjectSummary = "—";
      if (row.gemstoneId) {
        const gemstone = gemstoneById.get(row.gemstoneId);
        if (gemstone) {
          const name = gemstone.variety || gemstone.species;
          subjectSummary = gemstone.weightCarats != null ? `${name} · ${gemstone.weightCarats} ct` : name;
        }
      } else if (row.jewelleryItemId) {
        subjectSummary = jewelleryById.get(row.jewelleryItemId)?.description ?? "—";
      }

      const { printEvents, handlingEvents, ...rest } = row;
      return {
        ...rest,
        subjectSummary,
        printCount: printEvents.length,
        lastPrintedAt: printEvents[0]?.createdAt ?? null,
        handlingEvents,
        stage: computeStage(row),
      };
    });
  }

  private async findIssuedOrThrow(laboratoryId: string, id: string) {
    const certificate = await this.prisma.certificate.findFirst({
      where: { id, laboratoryId },
      select: ISSUED_CERTIFICATE_SELECT,
    });
    if (!certificate) {
      throw new NotFoundException("Certificate not found");
    }
    if (certificate.status !== CertificateStatus.ISSUED) {
      throw new BadRequestException("Only an ISSUED certificate can be checked, dispatched, or flagged");
    }
    return certificate;
  }

  async recordCheck(laboratoryId: string, id: string, userId: string, note?: string) {
    const certificate = await this.findIssuedOrThrow(laboratoryId, id);
    const stage = computeStage(certificate);
    if (stage === "ISSUED") {
      throw new BadRequestException("This certificate must be printed before it can be checked");
    }
    if (stage === "DISPATCHED") {
      throw new BadRequestException("This certificate has already been dispatched");
    }
    await this.prisma.certificateHandlingEvent.create({
      data: { laboratoryId, certificateId: id, userId, type: CertificateHandlingEventType.CHECKED, note },
    });
    return this.getOne(laboratoryId, id);
  }

  async recordDispatch(laboratoryId: string, id: string, userId: string, note?: string) {
    const certificate = await this.findIssuedOrThrow(laboratoryId, id);
    const stage = computeStage(certificate);
    if (stage !== "CHECKED") {
      throw new BadRequestException(
        stage === "DISPATCHED"
          ? "This certificate has already been dispatched"
          : "This certificate must be checked before it can be dispatched",
      );
    }
    await this.prisma.certificateHandlingEvent.create({
      data: { laboratoryId, certificateId: id, userId, type: CertificateHandlingEventType.DISPATCHED, note },
    });
    return this.getOne(laboratoryId, id);
  }

  async reportProblem(laboratoryId: string, id: string, userId: string, note: string) {
    await this.findIssuedOrThrow(laboratoryId, id);
    // No stage prerequisite — a problem (e.g. a damaged card found at any
    // point) can be reported regardless of how far handling has
    // progressed; it never advances or rewinds the computed stage.
    await this.prisma.certificateHandlingEvent.create({
      data: {
        laboratoryId,
        certificateId: id,
        userId,
        type: CertificateHandlingEventType.PROBLEM_REPORTED,
        note,
      },
    });
    return this.getOne(laboratoryId, id);
  }
}
