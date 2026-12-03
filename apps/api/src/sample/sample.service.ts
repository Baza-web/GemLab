import { Injectable, NotFoundException } from "@nestjs/common";
import { ChainOfCustodyEventType, SampleStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CustomerService } from "../customer/customer.service";
import { RegisterSampleDto } from "./dto/register-sample.dto";
import { RecordCustodyEventDto } from "./dto/record-custody-event.dto";

/**
 * Same tenant-scoping convention as every Phase 2 business module
 * (docs/tenant-isolation.md): laboratoryId always comes from the
 * authenticated JWT, never client input, and a cross-tenant lookup returns
 * 404. ChainOfCustodyEvent rows are append-only — this service never
 * exposes an update or delete path for them (docs/database-design.md §9).
 */
@Injectable()
export class SampleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customerService: CustomerService,
  ) {}

  async register(laboratoryId: string, dto: RegisterSampleDto) {
    if (dto.customerId) {
      // Confirms the customer belongs to this laboratory before linking.
      await this.customerService.findOneOrThrow(laboratoryId, dto.customerId);
    }

    const sampleNumber = await this.nextSampleNumber(laboratoryId);

    return this.prisma.sample.create({
      data: {
        laboratoryId,
        customerId: dto.customerId,
        description: dto.description,
        sampleNumber,
      },
    });
  }

  findAll(laboratoryId: string, status?: SampleStatus) {
    return this.prisma.sample.findMany({
      where: { laboratoryId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const sample = await this.prisma.sample.findFirst({
      where: { id, laboratoryId },
      include: { custodyEvents: { orderBy: { occurredAt: "asc" } } },
    });
    if (!sample) {
      throw new NotFoundException("Sample not found");
    }
    return sample;
  }

  async recordCustodyEvent(
    laboratoryId: string,
    sampleId: string,
    performedByUserId: string,
    dto: RecordCustodyEventDto,
  ) {
    await this.findOneOrThrow(laboratoryId, sampleId);

    await this.prisma.chainOfCustodyEvent.create({
      data: {
        laboratoryId,
        sampleId,
        performedByUserId,
        eventType: dto.eventType,
        note: dto.note,
      },
    });

    await this.prisma.sample.update({
      where: { id: sampleId },
      data: { status: this.statusForEvent(dto.eventType) },
    });

    return this.findOneOrThrow(laboratoryId, sampleId);
  }

  private statusForEvent(eventType: ChainOfCustodyEventType): SampleStatus {
    const statusByEventType: Record<ChainOfCustodyEventType, SampleStatus> = {
      RECEIVED: SampleStatus.RECEIVED,
      TRANSFERRED: SampleStatus.TRANSFERRED,
      DISPATCHED: SampleStatus.DISPATCHED,
      RETURNED: SampleStatus.RETURNED,
    };
    return statusByEventType[eventType];
  }

  /** Atomically allocates the next sample number for a laboratory: a single
   * UPDATE ... SET sampleSequence = sampleSequence + 1 is row-locked by
   * Postgres, so concurrent registrations can never collide on the same
   * number. Deliberately a separate counter/identifier space from
   * certificate numbering (docs/qr-verification.md §8 rule). */
  private async nextSampleNumber(laboratoryId: string): Promise<string> {
    const laboratory = await this.prisma.laboratory.update({
      where: { id: laboratoryId },
      data: { sampleSequence: { increment: 1 } },
    });

    const prefix = laboratory.certificateNumberPrefix ?? laboratory.slug.slice(0, 3).toUpperCase();
    const year = new Date().getUTCFullYear();
    const sequence = laboratory.sampleSequence.toString().padStart(6, "0");
    return `${prefix}-S-${year}-${sequence}`;
  }
}
