import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { GemstoneService } from "../gemstone/gemstone.service";
import { JewelleryService } from "../jewellery/jewellery.service";
import { TestingMethodService } from "./testing-method.service";
import { TenantJwtPayload } from "../auth/types";
import { CreateExaminationDto } from "./dto/create-examination.dto";
import { RecordMeasurementDto } from "./dto/record-measurement.dto";

const EXAMINATION_INCLUDE = {
  testingMethodVersion: { include: { testingMethod: true } },
  measurements: { orderBy: { createdAt: "asc" as const } },
};

/**
 * Same tenant-scoping convention as every business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT, never client input, and a cross-tenant lookup returns
 * 404.
 *
 * Permission matrix nuance (docs/permission-matrix.md "Phase 3 additions"):
 * `gemstone:examine` and `jewellery:examine` are granted to different roles
 * (e.g. Diamond Specialist gets only the former). Because one Examination's
 * subject type can be either a Gemstone or a JewelleryItem, a single static
 * `@RequirePermission` decorator can't express "whichever permission
 * matches this request's subject" — so both the create and
 * measurement-record paths check the matching permission here, against the
 * full permission list embedded in the tenant JWT, instead of in the guard.
 */
@Injectable()
export class ExaminationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gemstoneService: GemstoneService,
    private readonly jewelleryService: JewelleryService,
    private readonly testingMethodService: TestingMethodService,
  ) {}

  async create(laboratoryId: string, user: TenantJwtPayload, dto: CreateExaminationDto) {
    if (Boolean(dto.gemstoneId) === Boolean(dto.jewelleryItemId)) {
      throw new BadRequestException("Exactly one of gemstoneId or jewelleryItemId must be provided");
    }

    const requiredPermission = dto.gemstoneId ? "gemstone:examine" : "jewellery:examine";
    this.assertHasPermission(user, requiredPermission);

    if (dto.gemstoneId) {
      await this.gemstoneService.findOneOrThrow(laboratoryId, dto.gemstoneId);
    } else {
      await this.jewelleryService.findOneOrThrow(laboratoryId, dto.jewelleryItemId!);
    }

    // Confirms the testing method version belongs to this laboratory before
    // an Examination is allowed to pin it, permanently, as its method.
    await this.testingMethodService.findVersionOrThrow(laboratoryId, dto.testingMethodVersionId);

    const examination = await this.prisma.examination.create({
      data: {
        laboratoryId,
        gemstoneId: dto.gemstoneId,
        jewelleryItemId: dto.jewelleryItemId,
        testingMethodVersionId: dto.testingMethodVersionId,
        examinerUserId: user.sub,
        findingsSummary: dto.findingsSummary,
      },
      include: EXAMINATION_INCLUDE,
    });

    return examination;
  }

  findAll(laboratoryId: string, filters: { gemstoneId?: string; jewelleryItemId?: string }) {
    return this.prisma.examination.findMany({
      where: {
        laboratoryId,
        ...(filters.gemstoneId ? { gemstoneId: filters.gemstoneId } : {}),
        ...(filters.jewelleryItemId ? { jewelleryItemId: filters.jewelleryItemId } : {}),
      },
      include: EXAMINATION_INCLUDE,
      orderBy: { occurredAt: "desc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const examination = await this.prisma.examination.findFirst({
      where: { id, laboratoryId },
      include: EXAMINATION_INCLUDE,
    });
    if (!examination) {
      throw new NotFoundException("Examination not found");
    }
    return examination;
  }

  async recordMeasurement(
    laboratoryId: string,
    user: TenantJwtPayload,
    examinationId: string,
    dto: RecordMeasurementDto,
  ) {
    const examination = await this.findOneOrThrow(laboratoryId, examinationId);

    const requiredPermission = examination.gemstoneId ? "gemstone:examine" : "jewellery:examine";
    this.assertHasPermission(user, requiredPermission);

    if (dto.supersedesId) {
      const target = examination.measurements.find((m) => m.id === dto.supersedesId);
      if (!target) {
        throw new NotFoundException("Measurement to correct not found on this examination");
      }
      const alreadySuperseded = examination.measurements.some((m) => m.supersedesId === dto.supersedesId);
      if (alreadySuperseded) {
        throw new ConflictException("That measurement has already been superseded by a correction");
      }
    }

    await this.prisma.measurement.create({
      data: {
        examinationId,
        parameterName: dto.parameterName,
        rawValue: dto.rawValue,
        unit: dto.unit,
        derivedValue: dto.derivedValue,
        calculationMethod: dto.calculationMethod,
        supersedesId: dto.supersedesId,
        recordedByUserId: user.sub,
      },
    });

    return this.findOneOrThrow(laboratoryId, examinationId);
  }

  private assertHasPermission(user: TenantJwtPayload, permission: string) {
    if (!user.permissions?.includes(permission)) {
      throw new ForbiddenException(`Missing required permission: ${permission}`);
    }
  }
}
