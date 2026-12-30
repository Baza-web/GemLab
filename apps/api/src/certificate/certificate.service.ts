import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Certificate, CertificateRevocationReasonCategory, CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { GemstoneService } from "../gemstone/gemstone.service";
import { JewelleryService } from "../jewellery/jewellery.service";
import { DocumentService } from "../document/document.service";
import { withFreePrefix } from "../laboratory/number-prefix";
import { SubscriptionService } from "../subscription/subscription.service";
import { ClientEmailQueueService } from "../client-email/client-email-queue.service";
import { BackupQueueService } from "../drive-backup/backup-queue.service";
import { LaboratorySignatureService } from "../laboratory/laboratory-signature.service";
import { CertificateStylePrintService, styleVersionIdFromKey } from "../certificate-style/certificate-style-print.service";
import { CERTIFICATE_DATA_DTO_BY_TYPE } from "./certificate-data-dto-map";
import { normalizeManualCertificateNumber } from "./certificate-number";
import { CreateCertificateDto } from "./dto/create-certificate.dto";
import { IssueCertificateDto } from "./dto/issue-certificate.dto";
import { generateQrToken } from "./qr-token";

const MAX_ISSUE_ATTEMPTS = 5;

/** Row shape of the raw `search()` query — kept minimal (no photos, no
 * signed URLs) since this only ever feeds a results list, never a full
 * preview. */
interface CertificateSearchRow {
  id: string;
  certificateNumber: string | null;
  type: Certificate["type"];
  status: CertificateStatus;
  data: Prisma.JsonValue;
  issuedAt: Date | null;
  gemstoneId: string | null;
  jewelleryItemId: string | null;
  createdAt: Date;
}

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
    private readonly subscriptions: SubscriptionService,
    private readonly backupQueue: BackupQueueService,
    private readonly clientEmails: ClientEmailQueueService,
    private readonly laboratorySignatureService: LaboratorySignatureService,
    private readonly certificateStyles: CertificateStylePrintService,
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

  /**
   * Backs the GemlabOS "Find & Reprint" screen (lost-certificate recovery):
   * a tenant-scoped, case-insensitive substring search over
   * `certificateNumber` and the free-text `data.referenceNumber`, capped to
   * 20 results. Parameterised (tagged-template `$queryRaw`, never a
   * string-built query) because Prisma's JSON-field filters don't support
   * case-insensitive `string_contains` on Postgres. Only a certificate that
   * has actually been issued (and so has a certificateNumber — DRAFT/
   * PENDING_APPROVAL never do) is searchable here; REVOKED/SUPERSEDED ones
   * still show up, just flagged specially by the frontend using `status`.
   * Scoped to `laboratoryId` the same as every other method here, so a
   * number belonging to another lab simply never appears in the rows —
   * indistinguishable from a number that doesn't exist anywhere, with no
   * separate error path that could leak which is true.
   */
  async search(laboratoryId: string, rawQuery: string) {
    const q = rawQuery.trim();
    if (q.length < 3) {
      throw new BadRequestException("Search text must be at least 3 characters");
    }
    if (q.length > 40) {
      throw new BadRequestException("Search text must be at most 40 characters");
    }

    const pattern = `%${q}%`;
    const rows = await this.prisma.$queryRaw<CertificateSearchRow[]>`
      SELECT id, "certificateNumber", type, status, data, "issuedAt", "gemstoneId", "jewelleryItemId", "createdAt"
      FROM certificates
      WHERE "laboratoryId" = ${laboratoryId}
        AND "certificateNumber" IS NOT NULL
        AND ("certificateNumber" ILIKE ${pattern} OR (data ->> 'referenceNumber') ILIKE ${pattern})
      ORDER BY "createdAt" DESC
      LIMIT 20
    `;

    const matches = await this.enrichSearchRows(laboratoryId, rows);
    const exactMatch =
      matches.find((row) => row.certificateNumber?.toLowerCase() === q.toLowerCase()) ?? null;

    return { exactMatch, matches };
  }

  /** Attaches "<variety> · <weight>" (gemstone) or the jewellery
   * description to each search row, batched (one extra query per subject
   * kind, not N+1) — the same subject-summary need `getPreview` already
   * has, just lighter (no photos, no signed URLs; a search result list
   * doesn't show a photo). */
  private async enrichSearchRows(laboratoryId: string, rows: CertificateSearchRow[]) {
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
      return {
        id: row.id,
        certificateNumber: row.certificateNumber,
        type: row.type,
        status: row.status,
        issuedAt: row.issuedAt,
        createdAt: row.createdAt,
        subjectSummary,
      };
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const certificate = await this.prisma.certificate.findFirst({
      where: { id, laboratoryId },
      include: {
        qrIdentifier: true,
        // Only the name — "who issued it" for the Find & Reprint result
        // view, never anything else about the staff account.
        issuedByUser: { select: { id: true, fullName: true } },
      },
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

    // Signature only for an ISSUED certificate, never a DRAFT (a report
    // isn't signed off until it's actually issued), and always the
    // signature of the laboratory that owns THIS certificate (never a
    // cross-tenant fallback) — getSignature already enforces that
    // scoping. Named `signatureUrl` at the top level, not nested, so the
    // parallel Drive-backup branch picks it up unchanged.
    let signatureUrl: string | null = null;
    if (certificate.status === CertificateStatus.ISSUED) {
      const signature = await this.laboratorySignatureService.get(laboratoryId);
      signatureUrl = signature?.url ?? null;
    }

    // The laboratory's own designs (docs/certificate-engine.md): for a draft
    // the ones in use now, for an issued certificate the ones it was issued
    // with. Empty when it has none; the standard layouts are used then.
    const styles = await this.certificateStyles.styled(certificate);

    return { certificate, subject, signatureUrl, styles };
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
   * Records one print event (the Preview screen's Print button, ISSUED
   * certificates only — DRAFT prints are not logged, there's nothing to
   * dispute yet). `findOneOrThrow` 404s a cross-tenant id before anything
   * is written, so laboratoryId/userId here always come from the session,
   * never the request body (the controller doesn't even accept them as
   * body fields). A failed write must not block printing — the controller
   * catches and swallows this, logging to console only.
   */
  async recordPrintEvent(
    laboratoryId: string,
    certificateId: string,
    userId: string,
    layouts: string[],
    includedTerms: boolean,
  ) {
    const certificate = await this.findOneOrThrow(laboratoryId, certificateId);
    if (certificate.status !== CertificateStatus.ISSUED) {
      throw new BadRequestException("Only an ISSUED certificate's prints are logged");
    }
    if (layouts.some((layout) => styleVersionIdFromKey(layout) !== null)) {
      const own = await this.certificateStyles.printLayouts(laboratoryId, certificateId);
      if (layouts.some((layout) => styleVersionIdFromKey(layout) !== null && !own.some((style) => style.key === layout))) {
        throw new BadRequestException("This certificate was not issued in that design");
      }
    }
    return this.prisma.certificatePrintEvent.create({
      data: { laboratoryId, certificateId, userId, layouts, includedTerms },
    });
  }

  /** Print history for one certificate — "Printed N times · last on <date>
   * by <name>" plus the expandable list, shown on Find & Reprint's result
   * view and the preview page header. Tenant-scoped via `findOneOrThrow`
   * the same as every other per-certificate read here. */
  async getPrintHistory(laboratoryId: string, certificateId: string) {
    await this.findOneOrThrow(laboratoryId, certificateId);
    const events = await this.prisma.certificatePrintEvent.findMany({
      where: { laboratoryId, certificateId },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { id: true, fullName: true } } },
    });
    const styleNames = await this.certificateStyles.layoutNames(laboratoryId, events.flatMap((e) => e.layouts));
    return {
      count: events.length,
      lastPrintedAt: events[0]?.createdAt ?? null,
      events: events.map((e) => ({
        id: e.id,
        layouts: e.layouts.map((layout) => styleNames.get(layout) ?? layout),
        includedTerms: e.includedTerms,
        createdAt: e.createdAt,
        userName: e.user?.fullName ?? "—",
      })),
    };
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
   *
   * The laboratory's own designs are fixed here too: what the certificate
   * looks like is frozen in the same transaction, and a text that would not
   * fit its place refuses the issue instead of being cut on paper.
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

    // Checked here so a refused request does not use up a certificate
    // number, and again under a lock in the transaction below, which is the
    // check that decides (docs/subscription-plans.md).
    await this.subscriptions.assertCanIssue(laboratoryId);

    // Also before a number is used up: the same check runs again below with
    // the real number.
    const likely = manualNumber ?? (await this.numberLikeNext(laboratoryId));
    const styles = await this.certificateStyles.chooseForIssue(laboratoryId, certificate.type, dto.styleIds);
    if (styles.length > 0) {
      const source = await this.certificateStyles.sourceFor(certificate, {
        number: likely,
        at: new Date(),
        byUserId: issuedByUserId,
        signed: true,
      });
      this.certificateStyles.assertFits(styles, certificate.type, source);
    }

    for (let attempt = 1; attempt <= MAX_ISSUE_ATTEMPTS; attempt++) {
      const certificateNumber = manualNumber ?? (await this.nextCertificateNumber(laboratoryId));
      const qrCode = generateQrToken();

      try {
        const issued = await this.prisma.$transaction(async (tx) => {
          const issuedAt = new Date();
          // Locks the laboratory's allowance for this month first, so two
          // people issuing at once cannot both take the last certificate.
          const { fromPack } = await this.subscriptions.reserveIssue(tx, laboratoryId);

          // Conditional on still being this laboratory's DRAFT: two issue
          // calls racing on the same certificate cannot both allocate a
          // number, and an issued certificate's number can never be
          // overwritten.
          const claimed = await tx.certificate.updateMany({
            where: { id, laboratoryId, status: CertificateStatus.DRAFT },
            data: {
              status: CertificateStatus.ISSUED,
              certificateNumber,
              issuedAt,
              fromPack,
              issuedByUserId,
            },
          });
          if (claimed.count !== 1) {
            throw new BadRequestException("Only a DRAFT certificate can be issued");
          }
          await tx.qrIdentifier.create({ data: { certificateId: id, qrCode } });
          // Read again inside the transaction: a design may have been
          // approved or stopped since the first check.
          const chosen = await this.certificateStyles.chooseForIssue(laboratoryId, certificate.type, dto.styleIds, tx);
          if (chosen.length > 0) {
            const source = await this.certificateStyles.sourceFor(
              certificate,
              { number: certificateNumber, at: issuedAt, byUserId: issuedByUserId, signed: true },
              tx,
            );
            this.certificateStyles.assertFits(chosen, certificate.type, source);
            await this.certificateStyles.recordUse(tx, certificate, chosen, source);
          }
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
                ...(chosen.length > 0
                  ? { styles: chosen.map((style) => ({ versionId: style.versionId, name: style.name, version: style.version })) }
                  : {}),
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
        // Same rule for telling the client (docs/client-emails.md).
        void this.clientEmails.enqueue(laboratoryId, id, "ISSUED");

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

  /** A number as long as the next one will be, without using it up. */
  private async numberLikeNext(laboratoryId: string): Promise<string> {
    const { certificateNumberPrefix } = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { certificateNumberPrefix: true },
    });
    return `${certificateNumberPrefix ?? "LAB"}-${new Date().getUTCFullYear()}-000000`;
  }

  /** Atomically allocates the next certificate number for a laboratory —
   * same row-locked-UPDATE pattern as Sample/Gemstone/JewelleryItem
   * numbering, in its own separate counter/identifier space. Unlike those,
   * this number must be globally resolvable (docs/qr-verification.md), so
   * each laboratory has a prefix no other one uses (number-prefix.ts), and
   * `issue()` still retries on the schema's own uniqueness check. */
  private async nextCertificateNumber(laboratoryId: string): Promise<string> {
    const laboratory = await this.prisma.laboratory.update({
      where: { id: laboratoryId },
      data: { certificateSequence: { increment: 1 } },
    });

    const prefix =
      laboratory.certificateNumberPrefix ??
      (await withFreePrefix(this.prisma, { name: laboratory.name, laboratoryId }, async (free) => {
        // Only fills an empty prefix, so two first certificates issued at
        // the same moment end up under one prefix, not two.
        await this.prisma.laboratory.updateMany({
          where: { id: laboratoryId, certificateNumberPrefix: null },
          data: { certificateNumberPrefix: free },
        });
        const saved = await this.prisma.laboratory.findUniqueOrThrow({ where: { id: laboratoryId } });
        return saved.certificateNumberPrefix ?? free;
      }));
    const year = new Date().getUTCFullYear();
    const sequence = laboratory.certificateSequence.toString().padStart(6, "0");
    return `${prefix}-${year}-${sequence}`;
  }

  /**
   * Revokes an ISSUED (or, if the amendment workflow is ever reachable,
   * AMENDED) certificate — final and irreversible: the certificate's
   * number and QR are never freed for reuse, the status transition to
   * REVOKED is one-way (this method's own status guard rejects a second
   * call, so there's no "un-revoke" path at all), and the audit record is
   * append-only (a `CertificateRevocation` row is never updated, only
   * created once — its `certificateId` unique constraint is the backstop
   * against two concurrent revoke requests both succeeding, the same
   * class of race the Issued Certificates list's dispatch-locking fixes
   * for a different table). Every other read path — public verify, the
   * preview/print watermark, the issued-certificates list, the Partner
   * API — keys off `Certificate.status === REVOKED`, never this table
   * directly, so nothing else needs to change for a revocation to take
   * effect everywhere at once.
   */
  async revoke(
    laboratoryId: string,
    id: string,
    revokedByUserId: string,
    reasonCategory: CertificateRevocationReasonCategory,
    reason: string,
  ) {
    const certificate = await this.findOneOrThrow(laboratoryId, id);
    if (certificate.status !== CertificateStatus.ISSUED && certificate.status !== CertificateStatus.AMENDED) {
      throw new BadRequestException("Only an ISSUED or AMENDED certificate can be revoked");
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.certificate.update({ where: { id }, data: { status: CertificateStatus.REVOKED } });
        await tx.certificateRevocation.create({
          data: { laboratoryId, certificateId: id, revokedByUserId, reasonCategory, reason },
        });
        return tx.certificate.findUniqueOrThrow({ where: { id }, include: { qrIdentifier: true } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new BadRequestException("This certificate has already been revoked");
      }
      throw error;
    }
  }
}
