import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  CertificateStyle,
  CertificateStyleFileKind,
  CertificateStyleStatus,
  CertificateStyleVersion,
  CertificateType,
  Prisma,
} from "@prisma/client";
import { UploadedFileLike } from "../document/document.service";
import { PrismaService } from "../prisma/prisma.service";
import { CertificateStyleFilesService } from "./certificate-style-files.service";
import { CertificateStylePrintService } from "./certificate-style-print.service";
import { DATE_FORMATS, DESIGN_LIMITS, designFileIds, missingForSending, parseDesign, StyleDesign } from "./design";
import { RequestStyleDto } from "./dto/request-style.dto";
import { FONTS } from "./fonts";
import { styleFieldsFor } from "./style-fields";
import { layoutStyle, picturesOf } from "./style-layout";
import { sampleSource } from "./style-values";

const { REQUESTED, DRAFT, WAITING_FOR_LAB, APPROVED, RETIRED } = CertificateStyleStatus;

/** A version someone is still working on or deciding about. */
const IN_PROGRESS: CertificateStyleStatus[] = [REQUESTED, DRAFT, WAITING_FOR_LAB];
const EDITABLE: CertificateStyleStatus[] = [REQUESTED, DRAFT];

/** What the laboratory ticks; stored with the style word for word. */
export const OWNERSHIP_STATEMENT = "This is our own laboratory's design and we may use it.";

/** Used until a laboratory has a plan with its own number. */
const DEFAULT_MAX_STYLES = 10;

type Actor = { userId: string } | { platformUserId: string };

/**
 * A laboratory's own certificate styles, from the uploaded sample to an
 * approved design (docs/certificate-engine.md, "A laboratory's own
 * certificate style").
 *
 *   REQUESTED -> DRAFT -> WAITING_FOR_LAB -> APPROVED -> RETIRED
 *                  ^------------- change asked for
 *
 * Methods taking a `laboratoryId` serve the laboratory and only ever find
 * its own styles. The `platform...` methods serve the platform owner, who
 * prepares the design for every laboratory; only a laboratory can approve.
 */
@Injectable()
export class CertificateStyleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: CertificateStyleFilesService,
    private readonly print: CertificateStylePrintService,
  ) {}

  // --- Laboratory ---------------------------------------------------------

  async list(laboratoryId: string) {
    const styles = await this.prisma.certificateStyle.findMany({
      where: { laboratoryId },
      include: {
        versions: { orderBy: { version: "desc" }, include: { decidedByUser: { select: { fullName: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    return {
      ownershipStatement: OWNERSHIP_STATEMENT,
      limit: await this.limitFor(this.prisma, laboratoryId),
      inUse: styles.filter((style) => style.versions.some((version) => version.status !== RETIRED)).length,
      styles: await Promise.all(
        styles.map(async (style) => ({
          id: style.id,
          name: style.name,
          certificateType: style.certificateType,
          notes: style.notes,
          createdAt: style.createdAt,
          versions: style.versions.map((version) => this.versionSummary(version)),
          files: await this.files.list(style),
        })),
      ),
    };
  }

  async request(laboratoryId: string, userId: string, dto: RequestStyleDto, uploads: UploadedFileLike[] | undefined) {
    await this.assertRoomForStyle(this.prisma, laboratoryId);
    await this.assertNameFree(laboratoryId, dto.name);
    const prepared = await this.files.prepare(uploads);

    let style: CertificateStyle;
    try {
      style = await this.prisma.$transaction(async (tx) => {
        // One request at a time per laboratory, so the limit holds.
        await tx.$queryRaw`SELECT id FROM laboratories WHERE id = ${laboratoryId} FOR UPDATE`;
        await this.assertRoomForStyle(tx, laboratoryId);
        const created = await tx.certificateStyle.create({
          data: {
            laboratoryId,
            name: dto.name,
            certificateType: dto.certificateType,
            notes: dto.notes || null,
            ownershipStatement: OWNERSHIP_STATEMENT,
            ownershipConfirmedAt: new Date(),
            ownershipConfirmedByUserId: userId,
            versions: { create: { laboratoryId, version: 1 } },
          },
        });
        await this.audit(tx, created, { userId }, "certificate_style.request", null, {
          name: created.name,
          certificateType: created.certificateType,
          ownershipStatement: OWNERSHIP_STATEMENT,
          files: prepared.map((file) => file.originalname),
        });
        return created;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw this.nameTaken();
      throw error;
    }
    try {
      await this.files.store(style, prepared, CertificateStyleFileKind.SAMPLE, userId);
    } catch (error) {
      // A request without its samples is no use to anyone, and would keep
      // the name taken when the laboratory tries again.
      await this.prisma.certificateStyle.delete({ where: { id: style.id } }).catch(() => undefined);
      throw error;
    }
    return this.list(laboratoryId);
  }

  async addSamples(laboratoryId: string, userId: string, styleId: string, uploads: UploadedFileLike[] | undefined) {
    const style = await this.findOrThrow(styleId, laboratoryId);
    const active = await this.prisma.certificateStyleVersion.count({ where: { styleId, status: { not: RETIRED } } });
    if (active === 0) throw new ConflictException("This design is no longer in use. Send a new one instead.");
    await this.assertRoomForFiles(style.id);
    const prepared = await this.files.prepare(uploads);
    await this.files.store(style, prepared, CertificateStyleFileKind.SAMPLE, userId);
    await this.audit(this.prisma, style, { userId }, "certificate_style.add_files", null, {
      files: prepared.map((file) => file.originalname),
    });
    return this.list(laboratoryId);
  }

  /** The finished design with an example stone, as the laboratory decides on
   * it. Work in progress is not shown. */
  async previewForLaboratory(laboratoryId: string, styleId: string, sample: "normal" | "long") {
    const style = await this.findOrThrow(styleId, laboratoryId);
    const version = await this.prisma.certificateStyleVersion.findFirst({
      where: { styleId, laboratoryId, status: { in: [WAITING_FOR_LAB, APPROVED] } },
      orderBy: { version: "desc" },
    });
    if (!version?.design) throw new NotFoundException("There is no finished design to show yet");
    return {
      version: this.versionSummary(version),
      name: style.name,
      ...(await this.example(style, version.design as unknown as StyleDesign, sample)),
    };
  }

  async approve(laboratoryId: string, userId: string, styleId: string, revision: number) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId, laboratoryId);
      const version = await this.waiting(tx, styleId, revision);
      await tx.certificateStyleVersion.updateMany({
        where: { styleId, status: APPROVED },
        data: { status: RETIRED },
      });
      await tx.certificateStyleVersion.update({
        where: { id: version.id },
        data: { status: APPROVED, decidedAt: new Date(), decidedByUserId: userId },
      });
      await this.audit(tx, style, { userId }, "certificate_style.approve", version, {
        status: APPROVED,
        version: version.version,
      });
    });
    return this.list(laboratoryId);
  }

  /** On a design waiting for a decision: back to the platform owner. On one
   * in use: a new version, while the present one keeps being used. */
  async requestChange(laboratoryId: string, userId: string, styleId: string, revision: number, note: string) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId, laboratoryId);
      const current = await tx.certificateStyleVersion.findFirst({
        where: { styleId, status: { in: [...IN_PROGRESS, APPROVED] } },
        orderBy: { version: "desc" },
      });
      if (current && EDITABLE.includes(current.status)) {
        throw new ConflictException("We are already working on a new version of this design. You will see it here soon.");
      }
      if (current?.status === APPROVED) {
        await this.startVersion(tx, style, current, note);
      } else {
        const version = await this.waiting(tx, styleId, revision);
        await tx.certificateStyleVersion.update({
          where: { id: version.id },
          data: { status: DRAFT, changeNote: note, decidedAt: new Date(), decidedByUserId: userId },
        });
      }
      await this.audit(tx, style, { userId }, "certificate_style.request_change", current, { note });
    });
    return this.list(laboratoryId);
  }

  async stop(laboratoryId: string, userId: string, styleId: string) {
    await this.retire(styleId, { userId }, laboratoryId);
    return this.list(laboratoryId);
  }

  // --- Platform owner -----------------------------------------------------

  async platformList() {
    const styles = await this.prisma.certificateStyle.findMany({
      include: {
        laboratory: { select: { id: true, name: true } },
        versions: { orderBy: { version: "desc" }, include: { decidedByUser: { select: { fullName: true } } } },
      },
      orderBy: { updatedAt: "desc" },
      take: 500,
    });
    return styles.map((style) => ({
      id: style.id,
      name: style.name,
      certificateType: style.certificateType,
      notes: style.notes,
      createdAt: style.createdAt,
      laboratory: style.laboratory,
      versions: style.versions.map((version) => this.versionSummary(version)),
    }));
  }

  async platformDetail(styleId: string) {
    const style = await this.prisma.certificateStyle.findUnique({
      where: { id: styleId },
      include: {
        laboratory: { select: { id: true, name: true, legalName: true, logoUrl: true } },
        ownershipConfirmedByUser: { select: { fullName: true } },
        versions: { orderBy: { version: "desc" }, include: { decidedByUser: { select: { fullName: true } } } },
      },
    });
    if (!style) throw new NotFoundException("Certificate design not found");
    return {
      id: style.id,
      name: style.name,
      certificateType: style.certificateType,
      notes: style.notes,
      createdAt: style.createdAt,
      laboratory: style.laboratory,
      ownership: {
        statement: style.ownershipStatement,
        confirmedAt: style.ownershipConfirmedAt,
        confirmedBy: style.ownershipConfirmedByUser?.fullName ?? null,
      },
      versions: style.versions.map((version) => ({ ...this.versionSummary(version), design: version.design })),
      files: await this.files.list(style),
      catalogue: this.catalogue(style.certificateType),
    };
  }

  /** What the builder offers to place. */
  private catalogue(type: CertificateType) {
    return {
      fields: styleFieldsFor(type).map(({ key, label, group, kind, unit }) => ({
        key,
        label,
        group,
        kind,
        unit: unit ?? "",
      })),
      fonts: Object.entries(FONTS).map(([key, font]) => ({ key, ...font })),
      dateFormats: DATE_FORMATS,
      limits: DESIGN_LIMITS,
    };
  }

  async platformUpload(
    styleId: string,
    platformUserId: string,
    kind: CertificateStyleFileKind,
    uploads: UploadedFileLike[] | undefined,
  ) {
    const style = await this.findOrThrow(styleId);
    await this.assertRoomForFiles(style.id);
    const prepared = await this.files.prepare(uploads);
    const rows = await this.files.store(style, prepared, kind, null);
    await this.audit(this.prisma, style, { platformUserId }, "certificate_style.add_files", null, {
      kind,
      files: prepared.map((file) => file.originalname),
    });
    return { added: rows.filter((row) => row.widthPx !== null).map((row) => row.id), files: await this.files.list(style) };
  }

  async saveDesign(styleId: string, platformUserId: string, raw: unknown, revision: number) {
    const style = await this.findOrThrow(styleId);
    const design = await this.readDesign(style, raw);
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, styleId);
      const version = await tx.certificateStyleVersion.findFirst({
        where: { styleId, status: { in: IN_PROGRESS } },
      });
      if (!version || !EDITABLE.includes(version.status)) {
        throw new ConflictException(
          version
            ? "The laboratory is looking at this design. Take it back first to change it."
            : "This design is finished. Start a new version to change it.",
        );
      }
      if (version.revision !== revision) {
        throw new ConflictException({
          statusCode: 409,
          error: "Conflict",
          code: "STYLE_CHANGED_ELSEWHERE",
          message: "This design was saved in another window. Reload the page to see that version.",
        });
      }
      const saved = await tx.certificateStyleVersion.update({
        where: { id: version.id },
        data: {
          design: design as unknown as Prisma.InputJsonValue,
          revision: { increment: 1 },
          status: DRAFT,
        },
      });
      await tx.certificateStyle.update({ where: { id: styleId }, data: { updatedAt: new Date() } });
      await this.audit(tx, style, { platformUserId }, "certificate_style.save_design", version, {
        status: DRAFT,
        version: saved.version,
        revision: saved.revision,
      });
      return { ...this.versionSummary({ ...saved, decidedByUser: null }), design: saved.design };
    });
  }

  /** Draws a design that may not have been saved yet, with example values. */
  async platformPreview(styleId: string, raw: unknown, sample: "normal" | "long") {
    const style = await this.findOrThrow(styleId);
    const design = await this.readDesign(style, raw);
    return { ...(await this.example(style, design, sample)), missing: missingForSending(design) };
  }

  async send(styleId: string, platformUserId: string, revision: number) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId);
      const version = await tx.certificateStyleVersion.findFirst({ where: { styleId, status: DRAFT } });
      if (!version?.design || version.revision !== revision) {
        throw new ConflictException("Save the design first, then send it. If it was changed elsewhere, reload the page.");
      }
      const design = version.design as unknown as StyleDesign;
      const laboratory = await tx.laboratory.findUniqueOrThrow({
        where: { id: style.laboratoryId },
        select: { name: true, legalName: true, timezone: true },
      });
      const { problems } = layoutStyle(
        design,
        style.certificateType,
        sampleSource(style.certificateType, "normal", laboratory),
      );
      const stops = [...missingForSending(design), ...problems.map((problem) => problem.message)];
      if (stops.length > 0) throw new BadRequestException(`Not sent yet. ${[...new Set(stops)].join(" ")}`);
      await tx.certificateStyleVersion.update({
        where: { id: version.id },
        data: { status: WAITING_FOR_LAB, sentAt: new Date(), decidedAt: null, decidedByUserId: null },
      });
      await this.audit(tx, style, { platformUserId }, "certificate_style.send", version, {
        status: WAITING_FOR_LAB,
        version: version.version,
      });
    });
    return this.platformDetail(styleId);
  }

  async recall(styleId: string, platformUserId: string) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId);
      const version = await tx.certificateStyleVersion.findFirst({ where: { styleId, status: WAITING_FOR_LAB } });
      if (!version) throw new ConflictException("The laboratory has already decided. Reload the page.");
      await tx.certificateStyleVersion.update({ where: { id: version.id }, data: { status: DRAFT } });
      await this.audit(tx, style, { platformUserId }, "certificate_style.recall", version, { status: DRAFT });
    });
    return this.platformDetail(styleId);
  }

  async platformNewVersion(styleId: string, platformUserId: string) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId);
      const latest = await tx.certificateStyleVersion.findFirst({ where: { styleId }, orderBy: { version: "desc" } });
      if (!latest || IN_PROGRESS.includes(latest.status)) {
        throw new ConflictException("A new version is already being prepared.");
      }
      const created = await this.startVersion(tx, style, latest, null);
      await this.audit(tx, style, { platformUserId }, "certificate_style.new_version", latest, {
        version: created.version,
      });
    });
    return this.platformDetail(styleId);
  }

  async platformStop(styleId: string, platformUserId: string) {
    await this.retire(styleId, { platformUserId });
    return this.platformDetail(styleId);
  }

  // --- Shared -------------------------------------------------------------

  /** The style, or 404. With `laboratoryId`, another laboratory's style is
   * "not found" too, exactly like one that does not exist. */
  async findOrThrow(styleId: string, laboratoryId?: string): Promise<CertificateStyle> {
    const style = await this.prisma.certificateStyle.findFirst({
      where: { id: styleId, ...(laboratoryId === undefined ? {} : { laboratoryId }) },
    });
    if (!style) throw new NotFoundException("Certificate design not found");
    return style;
  }

  private async example(style: CertificateStyle, design: StyleDesign, sample: "normal" | "long") {
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: style.laboratoryId },
      select: { name: true, legalName: true, timezone: true },
    });
    const layout = layoutStyle(design, style.certificateType, sampleSource(style.certificateType, sample, laboratory));
    return { layout, pictures: await this.print.pictureUrls(style.laboratoryId, picturesOf(layout)) };
  }

  /** Checks a design and that every picture in it belongs to this style. */
  private async readDesign(style: CertificateStyle, raw: unknown): Promise<StyleDesign> {
    const design = parseDesign(raw, style.certificateType);
    const ids = designFileIds(design);
    const found = await this.prisma.certificateStyleFile.count({
      where: { id: { in: ids }, styleId: style.id, laboratoryId: style.laboratoryId, widthPx: { not: null } },
    });
    if (found !== ids.length) throw new BadRequestException("The design uses a picture that does not belong to it.");
    return design;
  }

  private async lock(tx: Prisma.TransactionClient, styleId: string, laboratoryId?: string): Promise<CertificateStyle> {
    await tx.$queryRaw`SELECT id FROM certificate_styles WHERE id = ${styleId} FOR UPDATE`;
    const style = await tx.certificateStyle.findFirst({
      where: { id: styleId, ...(laboratoryId === undefined ? {} : { laboratoryId }) },
    });
    if (!style) throw new NotFoundException("Certificate design not found");
    return style;
  }

  /** The version the laboratory is deciding on, exactly as it saw it. */
  private async waiting(tx: Prisma.TransactionClient, styleId: string, revision: number) {
    const version = await tx.certificateStyleVersion.findFirst({ where: { styleId, status: WAITING_FOR_LAB } });
    if (!version || version.revision !== revision) {
      throw new ConflictException("This design has changed since you opened it. Reload the page and look again.");
    }
    return version;
  }

  private async startVersion(
    tx: Prisma.TransactionClient,
    style: CertificateStyle,
    from: CertificateStyleVersion,
    changeNote: string | null,
  ) {
    const last = await tx.certificateStyleVersion.aggregate({ where: { styleId: style.id }, _max: { version: true } });
    return tx.certificateStyleVersion.create({
      data: {
        laboratoryId: style.laboratoryId,
        styleId: style.id,
        version: (last._max.version ?? 0) + 1,
        design: from.design ?? Prisma.DbNull,
        // Asked for by the laboratory, or started by us.
        status: changeNote ? REQUESTED : DRAFT,
        changeNote,
      },
    });
  }

  private async retire(styleId: string, actor: Actor, laboratoryId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const style = await this.lock(tx, styleId, laboratoryId);
      const { count } = await tx.certificateStyleVersion.updateMany({
        where: { styleId, status: { not: RETIRED } },
        data: { status: RETIRED },
      });
      if (count > 0) await this.audit(tx, style, actor, "certificate_style.stop", null, { status: RETIRED });
    });
  }

  private versionSummary(version: CertificateStyleVersion & { decidedByUser?: { fullName: string } | null }) {
    const design = version.design as unknown as StyleDesign | null;
    return {
      id: version.id,
      version: version.version,
      status: version.status,
      revision: version.revision,
      changeNote: version.changeNote,
      sentAt: version.sentAt,
      decidedAt: version.decidedAt,
      decidedBy: version.decidedByUser?.fullName ?? null,
      updatedAt: version.updatedAt,
      page: design ? { widthMm: design.widthMm, heightMm: design.heightMm, count: design.pages.length } : null,
    };
  }

  private async limitFor(db: Prisma.TransactionClient | PrismaService, laboratoryId: string): Promise<number> {
    const subscription = await db.subscription.findUnique({
      where: { laboratoryId },
      select: { plan: { select: { maxTemplates: true } } },
    });
    return subscription?.plan.maxTemplates ?? DEFAULT_MAX_STYLES;
  }

  private async assertRoomForStyle(db: Prisma.TransactionClient | PrismaService, laboratoryId: string) {
    const [limit, used] = await Promise.all([
      this.limitFor(db, laboratoryId),
      db.certificateStyle.count({ where: { laboratoryId, versions: { some: { status: { not: RETIRED } } } } }),
    ]);
    if (used >= limit) {
      throw new ConflictException(
        `Your plan has room for ${limit} certificate design${limit === 1 ? "" : "s"}. Stop one you no longer use, or ask us for a larger plan.`,
      );
    }
  }

  private async assertRoomForFiles(styleId: string) {
    const files = await this.prisma.certificateStyleFile.count({ where: { styleId } });
    if (files >= 60) throw new ConflictException("This design already has a lot of files. Send a new design instead.");
  }

  private async assertNameFree(laboratoryId: string, name: string) {
    const taken = await this.prisma.certificateStyle.count({ where: { laboratoryId, name } });
    if (taken > 0) throw this.nameTaken();
  }

  private nameTaken() {
    return new ConflictException("You already have a design with this name. Choose another name.");
  }

  /** AuditLog's actor is a laboratory's user; a platform owner is named in
   * the data instead, as for plans and subscriptions. */
  private async audit(
    db: Prisma.TransactionClient | PrismaService,
    style: CertificateStyle,
    actor: Actor,
    action: string,
    before: CertificateStyleVersion | null,
    after: Prisma.InputJsonObject,
  ) {
    await db.auditLog.create({
      data: {
        laboratoryId: style.laboratoryId,
        actorUserId: "userId" in actor ? actor.userId : null,
        action,
        entityType: "CertificateStyle",
        entityId: style.id,
        ...(before
          ? { beforeData: { status: before.status, version: before.version, revision: before.revision } }
          : {}),
        afterData: { ...after, ...("platformUserId" in actor ? { platformUserId: actor.platformUserId } : {}) },
      },
    });
  }
}
