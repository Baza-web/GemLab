import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { CertificateHandlingEventType, CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

export type IssuedCertificateStage = "ISSUED" | "PRINTED" | "CHECKED" | "DISPATCHED";

const STAGE_ORDER: IssuedCertificateStage[] = ["ISSUED", "PRINTED", "CHECKED", "DISPATCHED"];

/** Newest-first cap for the un-searched list — see `list`'s `truncated`
 * flag. A search (`q` set) is never capped: "search still covers
 * everything" per the spec this was added for. */
const LIST_CAP = 200;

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
  // Ordered explicitly — without this, Prisma/Postgres give no guarantee
  // which row comes back first, so `printEvents[0]` (the "last printed"
  // date) could silently be the wrong one.
  printEvents: { orderBy: { createdAt: "desc" as const }, select: { id: true, createdAt: true } },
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
type HandlingEventRow = IssuedCertificateRow["handlingEvents"][number];

function computeStage(row: IssuedCertificateRow): IssuedCertificateStage {
  if (row.handlingEvents.some((e) => e.type === CertificateHandlingEventType.DISPATCHED)) return "DISPATCHED";
  if (row.handlingEvents.some((e) => e.type === CertificateHandlingEventType.CHECKED)) return "CHECKED";
  if (row.printEvents.length > 0) return "PRINTED";
  return "ISSUED";
}

/** A problem is "open" when the newest PROBLEM_REPORTED event is more
 * recent than the newest CHECKED event (or there's no CHECKED event at
 * all yet) — i.e. nobody has looked at the certificate again since the
 * problem was reported. `handlingEvents` is already ordered newest-first
 * (see ISSUED_CERTIFICATE_SELECT), so the first match of each type is the
 * latest one. Deliberately independent of `computeStage`/DISPATCHED: a
 * problem reported after dispatch still shows as open until it's
 * checked, even though that doesn't change the certificate's stage. */
function getOpenProblem(handlingEvents: HandlingEventRow[]): HandlingEventRow | null {
  const latestProblem = handlingEvents.find((e) => e.type === CertificateHandlingEventType.PROBLEM_REPORTED);
  if (!latestProblem) return null;
  const latestCheck = handlingEvents.find((e) => e.type === CertificateHandlingEventType.CHECKED);
  if (latestCheck && latestCheck.createdAt.getTime() > latestProblem.createdAt.getTime()) return null;
  return latestProblem;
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

    const where: Prisma.CertificateWhereInput = {
      laboratoryId,
      status: CertificateStatus.ISSUED,
      ...(q ? { certificateNumber: { contains: q, mode: "insensitive" as const } } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.certificate.findMany({
        where,
        orderBy: { issuedAt: "desc" },
        select: ISSUED_CERTIFICATE_SELECT,
        // A search is expected to cover every match, however old — only
        // the unfiltered "browse everything" view is capped.
        ...(q ? {} : { take: LIST_CAP }),
      }),
      q ? Promise.resolve(0) : this.prisma.certificate.count({ where }),
    ]);

    const enriched = await this.enrich(laboratoryId, rows);

    const requestedStage = options.stage?.toUpperCase();
    const filtered = !requestedStage
      ? enriched
      : requestedStage === "PROBLEM"
        ? enriched.filter((row) => row.openProblem)
        : STAGE_ORDER.includes(requestedStage as IssuedCertificateStage)
          ? enriched.filter((row) => row.stage === requestedStage)
          : (() => {
              throw new BadRequestException(`stage must be one of ${[...STAGE_ORDER, "PROBLEM"].join(", ")}`);
            })();

    return { certificates: filtered, truncated: !q && total > LIST_CAP, total: q ? filtered.length : total };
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
        openProblem: getOpenProblem(handlingEvents),
      };
    });
  }

  /**
   * Runs `fn` with the certificate row locked (`SELECT ... FOR UPDATE`)
   * for the lifetime of a single DB transaction — without this, two
   * concurrent requests (two staff members both pressing "Dispatch") can
   * each read "not yet dispatched" before either has written its event,
   * and both go on to create a DISPATCHED row. Locking the row serializes
   * them: the second request's lock acquisition blocks until the first
   * transaction commits, then it re-reads the now-current state (including
   * the first request's new event) before its own stage/problem checks
   * run, so it correctly rejects instead of double-writing.
   */
  private async withLockedCertificate<T>(
    laboratoryId: string,
    id: string,
    fn: (tx: Prisma.TransactionClient, certificate: IssuedCertificateRow) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM certificates WHERE id = ${id} AND "laboratoryId" = ${laboratoryId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException("Certificate not found");
      }
      const certificate = await tx.certificate.findFirstOrThrow({
        where: { id, laboratoryId },
        select: ISSUED_CERTIFICATE_SELECT,
      });
      if (certificate.status !== CertificateStatus.ISSUED) {
        throw new BadRequestException("Only an ISSUED certificate can be checked, dispatched, or flagged");
      }
      return fn(tx, certificate);
    });
  }

  async recordCheck(laboratoryId: string, id: string, userId: string, note?: string) {
    await this.withLockedCertificate(laboratoryId, id, async (tx, certificate) => {
      const stage = computeStage(certificate);
      const openProblem = getOpenProblem(certificate.handlingEvents);
      if (stage === "ISSUED") {
        throw new BadRequestException("This certificate must be printed before it can be checked");
      }
      // Dispatched is normally final, but a Check is still allowed once
      // more in that state specifically to close an open problem
      // reported after dispatch — it never changes the computed stage
      // (that's still "any DISPATCHED event exists"), it only closes the
      // problem banner.
      if (stage === "DISPATCHED" && !openProblem) {
        throw new BadRequestException("This certificate has already been dispatched");
      }
      await tx.certificateHandlingEvent.create({
        data: { laboratoryId, certificateId: id, userId, type: CertificateHandlingEventType.CHECKED, note },
      });
    });
    return this.getOne(laboratoryId, id);
  }

  async recordDispatch(laboratoryId: string, id: string, userId: string, note?: string) {
    await this.withLockedCertificate(laboratoryId, id, async (tx, certificate) => {
      const stage = computeStage(certificate);
      if (stage !== "CHECKED") {
        throw new BadRequestException(
          stage === "DISPATCHED"
            ? "This certificate has already been dispatched"
            : "This certificate must be checked before it can be dispatched",
        );
      }
      if (getOpenProblem(certificate.handlingEvents)) {
        throw new BadRequestException("A problem is open on this certificate — check it again first.");
      }
      await tx.certificateHandlingEvent.create({
        data: { laboratoryId, certificateId: id, userId, type: CertificateHandlingEventType.DISPATCHED, note },
      });
    });
    return this.getOne(laboratoryId, id);
  }

  async reportProblem(laboratoryId: string, id: string, userId: string, note: string) {
    // No stage prerequisite — a problem (e.g. a damaged card found at any
    // point) can be reported regardless of how far handling has
    // progressed; it never advances or rewinds the computed stage, it
    // only opens the problem banner (see `getOpenProblem`).
    await this.withLockedCertificate(laboratoryId, id, async (tx) => {
      await tx.certificateHandlingEvent.create({
        data: {
          laboratoryId,
          certificateId: id,
          userId,
          type: CertificateHandlingEventType.PROBLEM_REPORTED,
          note,
        },
      });
    });
    return this.getOne(laboratoryId, id);
  }
}
