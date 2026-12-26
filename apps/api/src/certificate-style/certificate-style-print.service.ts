import { BadRequestException, Injectable } from "@nestjs/common";
import { Certificate, CertificateStatus, CertificateStyleStatus, CertificateType, Prisma } from "@prisma/client";
import { DocumentService } from "../document/document.service";
import { PrismaService } from "../prisma/prisma.service";
import { StyleDesign } from "./design";
import { LaidOutStyle, layoutStyle, picturesOf, StyleProblem } from "./style-layout";
import { StyleSource, StyleValue } from "./style-values";

type Db = PrismaService | Prisma.TransactionClient;

/** A certificate drawn in one of its laboratory's own styles. */
export interface StyledCertificate {
  /** The layout's name for printing and backups (`STYLE_...`). */
  key: string;
  versionId: string;
  name: string;
  version: number;
  layout: LaidOutStyle;
  /** Address of every picture the layout draws, by its key. */
  pictures: Record<string, string>;
}

export interface UsableStyle {
  /** The version in use. */
  versionId: string;
  styleId: string;
  name: string;
  version: number;
  design: StyleDesign;
}

/** One style as the backup's PDF renderer sees it (see PrintLayout). */
export interface StylePrintLayout {
  key: string;
  fileLabel: string;
  page: { widthMm: number; heightMm: number };
  pageCount: number;
}

const STYLE_KEY_PREFIX = "STYLE_";

/** Ids are lower case letters and digits, so this can be undone. */
export function styleLayoutKey(versionId: string): string {
  return `${STYLE_KEY_PREFIX}${versionId.toUpperCase()}`;
}

export function styleVersionIdFromKey(key: string): string | null {
  return key.startsWith(STYLE_KEY_PREFIX) ? key.slice(STYLE_KEY_PREFIX.length).toLowerCase() : null;
}

const DRAFT_NUMBER = "DRAFT";

/**
 * The laboratory's own styles as certificates use them: what a draft would
 * look like, whether its text fits, and the frozen record an issued
 * certificate is drawn from for ever after.
 */
@Injectable()
export class CertificateStylePrintService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentService,
  ) {}

  /** The laboratory's approved styles for this kind of certificate. */
  async usable(laboratoryId: string, type: CertificateType, db: Db = this.prisma): Promise<UsableStyle[]> {
    const versions = await db.certificateStyleVersion.findMany({
      where: { laboratoryId, status: CertificateStyleStatus.APPROVED, style: { certificateType: type } },
      include: { style: { select: { name: true } } },
      orderBy: { style: { createdAt: "asc" } },
    });
    return versions.flatMap((row) =>
      row.design
        ? [
            {
              versionId: row.id,
              styleId: row.styleId,
              name: row.style.name,
              version: row.version,
              design: row.design as unknown as StyleDesign,
            },
          ]
        : [],
    );
  }

  /** The approved styles of every kind, for the "issue" tick boxes. */
  async listUsable(laboratoryId: string) {
    const versions = await this.prisma.certificateStyleVersion.findMany({
      where: { laboratoryId, status: CertificateStyleStatus.APPROVED },
      include: { style: { select: { name: true, certificateType: true } } },
      orderBy: { style: { createdAt: "asc" } },
    });
    return versions.map((row) => {
      const design = row.design as unknown as StyleDesign | null;
      return {
        styleId: row.styleId,
        name: row.style.name,
        certificateType: row.style.certificateType,
        widthMm: design?.widthMm ?? null,
        heightMm: design?.heightMm ?? null,
        pageCount: design?.pages.length ?? null,
      };
    });
  }

  /** `styleIds` absent means every approved style; an empty list means none. */
  async chooseForIssue(
    laboratoryId: string,
    type: CertificateType,
    styleIds: string[] | undefined,
    db: Db = this.prisma,
  ): Promise<UsableStyle[]> {
    const usable = await this.usable(laboratoryId, type, db);
    if (styleIds === undefined) return usable;
    const chosen = usable.filter((style) => styleIds.includes(style.styleId));
    if (chosen.length !== new Set(styleIds).size) {
      throw new BadRequestException(
        "One of the chosen certificate designs is no longer in use. Reload the page and choose again.",
      );
    }
    return chosen;
  }

  /** Collects every detail a style may show for this certificate, now. */
  async sourceFor(
    certificate: Pick<Certificate, "laboratoryId" | "gemstoneId" | "jewelleryItemId" | "data">,
    issue: { number: string; at: Date; byUserId: string | null; signed: boolean },
    db: Db = this.prisma,
  ): Promise<StyleSource> {
    const { laboratoryId } = certificate;
    const laboratory = await db.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: {
        name: true,
        legalName: true,
        timezone: true,
        signatureDocument: { select: { id: true } },
      },
    });
    const photos = { select: { id: true }, orderBy: { createdAt: "asc" as const } };
    const gemstone = certificate.gemstoneId
      ? await db.gemstone.findFirst({ where: { id: certificate.gemstoneId, laboratoryId }, include: { photos } })
      : null;
    const item = certificate.jewelleryItemId
      ? await db.jewelleryItem.findFirst({ where: { id: certificate.jewelleryItemId, laboratoryId }, include: { photos } })
      : null;
    const issuer = issue.byUserId
      ? await db.user.findFirst({ where: { id: issue.byUserId, laboratoryId }, select: { fullName: true } })
      : null;

    const values: Record<string, StyleValue> = {
      "certificate.number": issue.number,
      "certificate.issueDate": issue.at.toISOString(),
      "certificate.verifyAddress": `${verificationBaseUrl()}/${issue.number}`,
      "certificate.issuedBy": issuer?.fullName ?? null,
      "subject.number": gemstone?.gemstoneNumber ?? item?.jewelleryNumber ?? null,
      "subject.species": gemstone?.species ?? null,
      "subject.variety": gemstone?.variety ?? null,
      "subject.color": gemstone?.color ?? null,
      "subject.shape": gemstone?.shape ?? null,
      "subject.weightCarats": gemstone?.weightCarats?.toNumber() ?? null,
      "subject.dimensionsMm": gemstone?.dimensionsMm ?? null,
      "subject.description": item?.description ?? null,
      "subject.metalType": item?.metalType ?? null,
      "subject.grossWeightGrams": item?.grossWeightGrams?.toNumber() ?? null,
      "lab.name": laboratory.name,
      "lab.legalName": laboratory.legalName ?? laboratory.name,
    };
    for (const [key, value] of Object.entries((certificate.data ?? {}) as Record<string, unknown>)) {
      if (typeof value === "string" || typeof value === "number") values[`data.${key}`] = value;
    }
    return {
      timezone: laboratory.timezone,
      values,
      photoDocumentIds: (gemstone?.photos ?? item?.photos ?? []).map((photo) => photo.id),
      signatureDocumentId: issue.signed ? (laboratory.signatureDocument?.id ?? null) : null,
    };
  }

  /** Every place where the text would not fit, per style. */
  problems(styles: UsableStyle[], type: CertificateType, source: StyleSource): Array<StyleProblem & { styleName: string }> {
    return styles.flatMap((style) =>
      layoutStyle(style.design, type, source).problems.map((problem) => ({ ...problem, styleName: style.name })),
    );
  }

  /** Refuses to issue a certificate whose text would be cut or overflow. */
  assertFits(styles: UsableStyle[], type: CertificateType, source: StyleSource): void {
    const problems = this.problems(styles, type, source);
    if (problems.length === 0) return;
    const lines = [...new Set(problems.map((problem) => problem.message))];
    throw new BadRequestException({
      statusCode: 400,
      error: "Bad Request",
      code: "CERTIFICATE_TEXT_DOES_NOT_FIT",
      message:
        `Not issued: ${lines.join(" ")} ` +
        "A draft cannot be changed, so make a new one with the shorter text, or untick this certificate design.",
      problems,
    });
  }

  /** Freezes what the certificate looks like. Call inside the issue transaction. */
  async recordUse(
    tx: Prisma.TransactionClient,
    certificate: { id: string; laboratoryId: string },
    styles: UsableStyle[],
    source: StyleSource,
  ): Promise<void> {
    if (styles.length === 0) return;
    await tx.certificateStyleUse.createMany({
      data: styles.map((style) => ({
        laboratoryId: certificate.laboratoryId,
        certificateId: certificate.id,
        styleVersionId: style.versionId,
        snapshot: source as unknown as Prisma.InputJsonValue,
      })),
    });
  }

  /**
   * The certificate in its laboratory's styles. A draft uses the styles
   * approved now; an issued certificate only ever the ones it was issued
   * with, drawn from the details frozen at that moment.
   */
  async styled(certificate: Certificate): Promise<StyledCertificate[]> {
    const { laboratoryId, type } = certificate;
    if (certificate.status === CertificateStatus.DRAFT || certificate.status === CertificateStatus.PENDING_APPROVAL) {
      const styles = await this.usable(laboratoryId, type);
      if (styles.length === 0) return [];
      const source = await this.sourceFor(certificate, {
        number: DRAFT_NUMBER,
        at: new Date(),
        byUserId: null,
        signed: false,
      });
      return Promise.all(styles.map((style) => this.draw(laboratoryId, type, style, source)));
    }

    const uses = await this.prisma.certificateStyleUse.findMany({
      where: { laboratoryId, certificateId: certificate.id },
      include: { styleVersion: { include: { style: { select: { name: true, createdAt: true } } } } },
    });
    uses.sort((a, b) => a.styleVersion.style.createdAt.getTime() - b.styleVersion.style.createdAt.getTime());
    return Promise.all(
      uses.map((use) => {
        const source = use.snapshot as unknown as StyleSource;
        // Same rule as every other layout: only a valid certificate is signed.
        const signed = certificate.status === CertificateStatus.ISSUED;
        return this.draw(
          laboratoryId,
          type,
          {
            versionId: use.styleVersionId,
            styleId: use.styleVersion.styleId,
            name: use.styleVersion.style.name,
            version: use.styleVersion.version,
            design: use.styleVersion.design as unknown as StyleDesign,
          },
          signed ? source : { ...source, signatureDocumentId: null },
        );
      }),
    );
  }

  private async draw(
    laboratoryId: string,
    type: CertificateType,
    style: UsableStyle,
    source: StyleSource,
  ): Promise<StyledCertificate> {
    const layout = layoutStyle(style.design, type, source);
    return {
      key: styleLayoutKey(style.versionId),
      versionId: style.versionId,
      name: style.name,
      version: style.version,
      layout,
      pictures: await this.pictureUrls(laboratoryId, picturesOf(layout)),
    };
  }

  /** Short-lived links, only ever to this laboratory's own documents. With
   * `internal`, for the PDF renderer's browser (see DocumentService). */
  async pictureUrls(laboratoryId: string, keys: string[], internal = false): Promise<Record<string, string>> {
    const fileIds = keys.filter((key) => key.startsWith("file:")).map((key) => key.slice(5));
    const files = fileIds.length
      ? await this.prisma.certificateStyleFile.findMany({
          where: { laboratoryId, id: { in: fileIds } },
          select: { id: true, documentId: true },
        })
      : [];
    const documentOf = new Map(files.map((file) => [`file:${file.id}`, file.documentId]));
    const entries = await Promise.all(
      keys.map(async (key) => {
        const documentId = documentOf.get(key) ?? key.slice(key.indexOf(":") + 1);
        const url = internal
          ? await this.documents.getInternalSignedUrl(laboratoryId, documentId)
          : (await this.documents.getWithSignedUrl(laboratoryId, documentId)).url;
        return [key, url] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  /** The styles an issued certificate is printed in, for the backup's PDFs. */
  async printLayouts(laboratoryId: string, certificateId: string): Promise<StylePrintLayout[]> {
    const uses = await this.prisma.certificateStyleUse.findMany({
      where: { laboratoryId, certificateId },
      include: { styleVersion: { include: { style: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    });
    return uses.map((use) => {
      const design = use.styleVersion.design as unknown as StyleDesign;
      return {
        key: styleLayoutKey(use.styleVersionId),
        fileLabel: use.styleVersion.style.name.slice(0, 80),
        page: { widthMm: design.widthMm, heightMm: design.heightMm },
        pageCount: design.pages.length,
      };
    });
  }

  /** Readable names for the style keys in a print history. */
  async layoutNames(laboratoryId: string, keys: string[]): Promise<Map<string, string>> {
    const ids = keys.flatMap((key) => styleVersionIdFromKey(key) ?? []);
    if (ids.length === 0) return new Map();
    const versions = await this.prisma.certificateStyleVersion.findMany({
      where: { laboratoryId, id: { in: ids } },
      include: { style: { select: { name: true } } },
    });
    return new Map(versions.map((row) => [styleLayoutKey(row.id), row.style.name]));
  }

  /** Whether the draft form's text fits every approved style. */
  async check(
    laboratoryId: string,
    input: { type: CertificateType; gemstoneId?: string; jewelleryItemId?: string; data: Record<string, unknown> },
  ) {
    const styles = await this.usable(laboratoryId, input.type);
    if (styles.length === 0) return { problems: [] };
    const source = await this.sourceFor(
      {
        laboratoryId,
        gemstoneId: input.gemstoneId ?? null,
        jewelleryItemId: input.jewelleryItemId ?? null,
        data: input.data as Prisma.JsonObject,
      },
      { number: DRAFT_NUMBER, at: new Date(), byUserId: null, signed: false },
    );
    return { problems: this.problems(styles, input.type, source) };
  }
}

function verificationBaseUrl(): string {
  return (process.env.PUBLIC_VERIFICATION_BASE_URL?.trim() || "http://localhost:3000/verify").replace(/\/+$/, "");
}
