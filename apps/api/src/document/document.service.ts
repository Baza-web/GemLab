import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { DocumentCategory } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";

export interface UploadedFileLike {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(-100);
}

/**
 * Same tenant-scoping convention as every Phase 2 business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT via the controller, never from client input, and a
 * cross-tenant lookup returns 404.
 */
@Injectable()
export class DocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async upload(
    laboratoryId: string,
    uploadedByUserId: string,
    category: DocumentCategory,
    file: UploadedFileLike,
    previousVersionId?: string,
  ) {
    if (!file || file.size === 0) {
      throw new BadRequestException("A non-empty file is required");
    }

    if (previousVersionId) {
      // Confirms the previous version belongs to this laboratory before
      // linking — never trust a client-supplied id across tenants.
      await this.findOneOrThrow(laboratoryId, previousVersionId);
    }

    const key = `${laboratoryId}/${category.toLowerCase()}/${randomUUID()}-${sanitizeFilename(file.originalname)}`;
    await this.storage.putObject(key, file.buffer, file.mimetype);

    const document = await this.prisma.document.create({
      data: {
        laboratoryId,
        category,
        storageKey: key,
        originalFilename: file.originalname,
        contentType: file.mimetype,
        sizeBytes: file.size,
        uploadedByUserId,
        previousVersionId,
      },
    });

    return this.stripStorageKey(document);
  }

  list(laboratoryId: string, category?: DocumentCategory) {
    return this.prisma.document.findMany({
      where: { laboratoryId, ...(category ? { category } : {}) },
      orderBy: { createdAt: "desc" },
      select: this.publicSelect,
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const document = await this.prisma.document.findFirst({ where: { id, laboratoryId } });
    if (!document) {
      throw new NotFoundException("Document not found");
    }
    return document;
  }

  async getWithSignedUrl(laboratoryId: string, id: string) {
    const document = await this.findOneOrThrow(laboratoryId, id);
    const url = await this.storage.getSignedDownloadUrl(document.storageKey);
    return { ...this.stripStorageKey(document), url };
  }

  /** Never echo the raw storage key back to clients — it's bucket-layout
   * detail, not something a caller needs; they get a fresh signed URL
   * instead (docs/security-plan.md). */
  private stripStorageKey<T extends { storageKey: string }>(document: T) {
    const { storageKey, ...rest } = document;
    void storageKey;
    return rest;
  }

  /** Excludes storageKey from list responses — clients fetch a fresh signed
   * URL per document via getWithSignedUrl rather than learning bucket layout. */
  private readonly publicSelect = {
    id: true,
    laboratoryId: true,
    category: true,
    originalFilename: true,
    contentType: true,
    sizeBytes: true,
    uploadedByUserId: true,
    previousVersionId: true,
    createdAt: true,
  } as const;
}
