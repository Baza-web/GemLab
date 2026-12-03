import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SampleService } from "../sample/sample.service";
import { DocumentService } from "../document/document.service";
import { DOCUMENT_PUBLIC_SELECT } from "../document/document-public-select";
import { RegisterGemstoneDto } from "./dto/register-gemstone.dto";
import { AttachPhotoDto } from "./dto/attach-photo.dto";

/**
 * Same tenant-scoping convention as every Phase 2 business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT, never client input, and a cross-tenant lookup returns
 * 404. `gemstoneNumber` is the digital passport identifier (master spec
 * §20) — allocated once at registration and never reused or reassigned.
 */
@Injectable()
export class GemstoneService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sampleService: SampleService,
    private readonly documentService: DocumentService,
  ) {}

  async register(laboratoryId: string, dto: RegisterGemstoneDto) {
    // Confirms the sample belongs to this laboratory before linking.
    await this.sampleService.findOneOrThrow(laboratoryId, dto.sampleId);

    const gemstoneNumber = await this.nextGemstoneNumber(laboratoryId);

    return this.prisma.gemstone.create({
      data: {
        laboratoryId,
        sampleId: dto.sampleId,
        gemstoneNumber,
        species: dto.species,
        variety: dto.variety,
        color: dto.color,
        shape: dto.shape,
        weightCarats: dto.weightCarats,
        dimensionsMm: dto.dimensionsMm,
        quantity: dto.quantity,
        isMatchedSet: dto.isMatchedSet,
        notes: dto.notes,
      },
      include: { photos: { select: DOCUMENT_PUBLIC_SELECT } },
    });
  }

  findAll(laboratoryId: string, sampleId?: string) {
    return this.prisma.gemstone.findMany({
      where: { laboratoryId, ...(sampleId ? { sampleId } : {}) },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const gemstone = await this.prisma.gemstone.findFirst({
      where: { id, laboratoryId },
      include: { photos: { select: DOCUMENT_PUBLIC_SELECT } },
    });
    if (!gemstone) {
      throw new NotFoundException("Gemstone not found");
    }
    return gemstone;
  }

  async attachPhoto(laboratoryId: string, gemstoneId: string, dto: AttachPhotoDto) {
    await this.findOneOrThrow(laboratoryId, gemstoneId);
    // Confirms the document belongs to this laboratory before linking.
    await this.documentService.findOneOrThrow(laboratoryId, dto.documentId);

    await this.prisma.document.update({
      where: { id: dto.documentId },
      data: { attachedToGemstoneId: gemstoneId },
    });

    return this.findOneOrThrow(laboratoryId, gemstoneId);
  }

  /** Atomically allocates the next gemstone number for a laboratory — same
   * row-locked-UPDATE pattern as SampleService.nextSampleNumber, in its own
   * separate counter/identifier space (docs/qr-verification.md §8 rule). */
  private async nextGemstoneNumber(laboratoryId: string): Promise<string> {
    const laboratory = await this.prisma.laboratory.update({
      where: { id: laboratoryId },
      data: { gemstoneSequence: { increment: 1 } },
    });

    const prefix = laboratory.certificateNumberPrefix ?? laboratory.slug.slice(0, 3).toUpperCase();
    const year = new Date().getUTCFullYear();
    const sequence = laboratory.gemstoneSequence.toString().padStart(6, "0");
    return `${prefix}-G-${year}-${sequence}`;
  }
}
