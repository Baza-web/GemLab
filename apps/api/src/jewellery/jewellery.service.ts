import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SampleService } from "../sample/sample.service";
import { DocumentService } from "../document/document.service";
import { DOCUMENT_PUBLIC_SELECT } from "../document/document-public-select";
import { RegisterJewelleryItemDto } from "./dto/register-jewellery-item.dto";
import { AttachPhotoDto } from "./dto/attach-photo.dto";

/**
 * Same tenant-scoping convention as every Phase 2 business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT, never client input, and a cross-tenant lookup returns
 * 404.
 */
@Injectable()
export class JewelleryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sampleService: SampleService,
    private readonly documentService: DocumentService,
  ) {}

  async register(laboratoryId: string, dto: RegisterJewelleryItemDto) {
    // Confirms the sample belongs to this laboratory before linking.
    await this.sampleService.findOneOrThrow(laboratoryId, dto.sampleId);

    const jewelleryNumber = await this.nextJewelleryNumber(laboratoryId);

    return this.prisma.jewelleryItem.create({
      data: {
        laboratoryId,
        sampleId: dto.sampleId,
        jewelleryNumber,
        itemType: dto.itemType,
        metalType: dto.metalType,
        grossWeightGrams: dto.grossWeightGrams,
        gemstoneCount: dto.gemstoneCount,
        description: dto.description,
        notes: dto.notes,
      },
      include: { photos: { select: DOCUMENT_PUBLIC_SELECT } },
    });
  }

  findAll(laboratoryId: string, sampleId?: string) {
    return this.prisma.jewelleryItem.findMany({
      where: { laboratoryId, ...(sampleId ? { sampleId } : {}) },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const jewelleryItem = await this.prisma.jewelleryItem.findFirst({
      where: { id, laboratoryId },
      include: { photos: { select: DOCUMENT_PUBLIC_SELECT } },
    });
    if (!jewelleryItem) {
      throw new NotFoundException("Jewellery item not found");
    }
    return jewelleryItem;
  }

  async attachPhoto(laboratoryId: string, jewelleryItemId: string, dto: AttachPhotoDto) {
    await this.findOneOrThrow(laboratoryId, jewelleryItemId);
    // Confirms the document belongs to this laboratory before linking.
    await this.documentService.findOneOrThrow(laboratoryId, dto.documentId);

    await this.prisma.document.update({
      where: { id: dto.documentId },
      data: { attachedToJewelleryItemId: jewelleryItemId },
    });

    return this.findOneOrThrow(laboratoryId, jewelleryItemId);
  }

  /** Atomically allocates the next jewellery item number for a laboratory —
   * same row-locked-UPDATE pattern as SampleService.nextSampleNumber, in
   * its own separate counter/identifier space. */
  private async nextJewelleryNumber(laboratoryId: string): Promise<string> {
    const laboratory = await this.prisma.laboratory.update({
      where: { id: laboratoryId },
      data: { jewellerySequence: { increment: 1 } },
    });

    const prefix = laboratory.certificateNumberPrefix ?? laboratory.slug.slice(0, 3).toUpperCase();
    const year = new Date().getUTCFullYear();
    const sequence = laboratory.jewellerySequence.toString().padStart(6, "0");
    return `${prefix}-J-${year}-${sequence}`;
  }
}
