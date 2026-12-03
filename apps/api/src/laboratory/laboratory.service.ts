import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { LaboratoryStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateLaboratoryDto } from "./dto/create-laboratory.dto";
import { slugify } from "./slugify";

/** Super Admin (Baza Group) laboratory management — master spec §4.
 * Laboratories start PENDING and must be explicitly activated; onboarding
 * completion alone never implies accreditation (master spec §6). */
@Injectable()
export class LaboratoryService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateLaboratoryDto) {
    const baseSlug = slugify(dto.name);
    const existing = await this.prisma.laboratory.findUnique({ where: { slug: baseSlug } });
    if (existing) {
      throw new ConflictException(`A laboratory with slug "${baseSlug}" already exists`);
    }

    return this.prisma.laboratory.create({
      data: {
        name: dto.name,
        slug: baseSlug,
        legalName: dto.legalName,
        country: dto.country,
        timezone: dto.timezone ?? "UTC",
        certificateNumberPrefix: dto.certificateNumberPrefix,
        status: LaboratoryStatus.PENDING,
        branches: {
          create: {
            name: "Head Office",
            code: "HQ",
            country: dto.country,
            isHeadOffice: true,
          },
        },
      },
      include: { branches: true },
    });
  }

  findAll() {
    return this.prisma.laboratory.findMany({
      include: { branches: true, subscription: { include: { plan: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneOrThrow(id: string) {
    const laboratory = await this.prisma.laboratory.findUnique({ where: { id } });
    if (!laboratory) {
      throw new NotFoundException("Laboratory not found");
    }
    return laboratory;
  }

  async setStatus(id: string, status: LaboratoryStatus) {
    await this.findOneOrThrow(id);
    return this.prisma.laboratory.update({ where: { id }, data: { status } });
  }
}
