import { BadRequestException, Injectable } from "@nestjs/common";
import { DocumentCategory } from "@prisma/client";
import { DocumentService, UploadedFileLike } from "../document/document.service";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";

const MAX_SIGNATURE_BYTES = 500 * 1024; // 500 KB
// The PNG magic bytes (89 50 4E 47 0D 0A 1A 0A) — checked on the actual
// buffer, never inferred from the client-supplied extension/content-type
// alone, which a caller can set to anything.
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(buffer: Buffer): boolean {
  return buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

/**
 * The laboratory's gemmologist-signature image, shown on ISSUED
 * certificates across every print layout (Sapphire Report, Advanced
 * Report, PVC Card). Strictly per-laboratory (docs/tenant-isolation.md —
 * GRL is the first of several laboratory tenants): a laboratory that
 * hasn't uploaded one gets none, never GRL's or any other tenant's image
 * as a fallback. Stored as an ordinary Document (category SIGNATURE),
 * one-to-one via Laboratory.signatureDocument / Document's unique
 * attachedAsSignatureForLaboratoryId, with the same replace-keeps-history
 * convention as every other Document version chain in this codebase.
 */
@Injectable()
export class LaboratorySignatureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documentService: DocumentService,
    private readonly storage: StorageService,
  ) {}

  async get(laboratoryId: string) {
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { signatureDocument: true },
    });
    if (!laboratory.signatureDocument) {
      return null;
    }
    return this.documentService.getWithSignedUrl(laboratoryId, laboratory.signatureDocument.id);
  }

  /** The signature as a `data:` URL, for the Drive backup's PDF render
   * only. The layouts paint the signature as a CSS mask, which (unlike an
   * <img>) fails silently when its address can't be loaded, so an archived
   * PDF could lose its signature without anyone noticing. Read inline, a
   * storage problem fails the render instead, and the backup retries. */
  async getAsDataUrl(laboratoryId: string): Promise<string | null> {
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { signatureDocument: { select: { storageKey: true } } },
    });
    if (!laboratory.signatureDocument) {
      return null;
    }
    const png = await this.storage.getObject(laboratory.signatureDocument.storageKey);
    return `data:image/png;base64,${png.toString("base64")}`;
  }

  async upload(laboratoryId: string, uploadedByUserId: string, file: UploadedFileLike) {
    if (!file || file.size === 0) {
      throw new BadRequestException("A non-empty file is required");
    }
    if (file.size > MAX_SIGNATURE_BYTES) {
      throw new BadRequestException("Signature image must be 500 KB or smaller");
    }
    if (file.mimetype !== "image/png" || !isPng(file.buffer)) {
      throw new BadRequestException("Signature image must be a PNG file");
    }

    const existing = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { signatureDocument: { select: { id: true } } },
    });
    const existingDocumentId = existing.signatureDocument?.id;

    const document = await this.documentService.upload(
      laboratoryId,
      uploadedByUserId,
      DocumentCategory.SIGNATURE,
      file,
      existingDocumentId,
    );

    // Move the one-to-one pointer in a transaction: free the old
    // Document's unique attachment field before claiming it on the new
    // one (two Document rows can never hold the same laboratoryId here).
    await this.prisma.$transaction([
      ...(existingDocumentId
        ? [
            this.prisma.document.update({
              where: { id: existingDocumentId },
              data: { attachedAsSignatureForLaboratoryId: null },
            }),
          ]
        : []),
      this.prisma.document.update({
        where: { id: document.id },
        data: { attachedAsSignatureForLaboratoryId: laboratoryId },
      }),
    ]);

    return this.get(laboratoryId);
  }

  async remove(laboratoryId: string) {
    const existing = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { signatureDocument: { select: { id: true } } },
    });
    if (existing.signatureDocument) {
      await this.prisma.document.update({
        where: { id: existing.signatureDocument.id },
        data: { attachedAsSignatureForLaboratoryId: null },
      });
    }
    return { removed: Boolean(existing.signatureDocument) };
  }
}
