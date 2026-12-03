import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateTestingMethodDto } from "./dto/create-testing-method.dto";
import { CreateTestingMethodVersionDto } from "./dto/create-testing-method-version.dto";

/**
 * Versioned testing method library (master spec §18). A new version is
 * inserted whenever a method's procedure/description changes; existing
 * Examinations keep pointing at the exact version they used —
 * `TestingMethodVersion` rows are never updated in place once an
 * Examination references them (docs/database-design.md).
 */
@Injectable()
export class TestingMethodService {
  constructor(private readonly prisma: PrismaService) {}

  async create(laboratoryId: string, dto: CreateTestingMethodDto) {
    const existing = await this.prisma.testingMethod.findUnique({
      where: { laboratoryId_code: { laboratoryId, code: dto.code } },
    });
    if (existing) {
      throw new ConflictException(`A testing method with code "${dto.code}" already exists`);
    }

    return this.prisma.testingMethod.create({
      data: {
        laboratoryId,
        code: dto.code,
        name: dto.name,
        versions: { create: { versionNumber: 1, description: dto.description } },
      },
      include: { versions: { orderBy: { versionNumber: "desc" } } },
    });
  }

  async createVersion(laboratoryId: string, testingMethodId: string, dto: CreateTestingMethodVersionDto) {
    const method = await this.findOneOrThrow(laboratoryId, testingMethodId);
    const nextVersionNumber = Math.max(...method.versions.map((v) => v.versionNumber)) + 1;

    await this.prisma.testingMethodVersion.create({
      data: { testingMethodId, versionNumber: nextVersionNumber, description: dto.description },
    });

    return this.findOneOrThrow(laboratoryId, testingMethodId);
  }

  findAll(laboratoryId: string) {
    return this.prisma.testingMethod.findMany({
      where: { laboratoryId },
      include: { versions: { orderBy: { versionNumber: "desc" } } },
      orderBy: { createdAt: "asc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const method = await this.prisma.testingMethod.findFirst({
      where: { id, laboratoryId },
      include: { versions: { orderBy: { versionNumber: "desc" } } },
    });
    if (!method) {
      throw new NotFoundException("Testing method not found");
    }
    return method;
  }

  /** Confirms a TestingMethodVersion id belongs to this laboratory before an
   * Examination is allowed to pin it — used by ExaminationService. */
  async findVersionOrThrow(laboratoryId: string, testingMethodVersionId: string) {
    const version = await this.prisma.testingMethodVersion.findFirst({
      where: { id: testingMethodVersionId, testingMethod: { laboratoryId } },
    });
    if (!version) {
      throw new NotFoundException("Testing method version not found");
    }
    return version;
  }
}
