import { Injectable, NotFoundException } from "@nestjs/common";
import { HourlyLimit } from "../common/hourly-limit";
import { PrismaService } from "../prisma/prisma.service";
import { CreateDemoRequestDto } from "./dto/create-demo-request.dto";

/** Requests for a demonstration from the public website. */
@Injectable()
export class DemoRequestService {
  /** Behind a proxy this needs "trust proxy", or every visitor looks like the
   * same address. */
  private readonly limit = new HourlyLimit(
    5,
    "We already have several requests from you. Please wait an hour before sending another.",
  );

  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateDemoRequestDto, ip: string): Promise<{ received: true }> {
    this.limit.take(ip);
    // A robot is told the same thing as a person, and nothing is stored.
    if (dto.website) return { received: true };
    await this.prisma.demoRequest.create({
      data: {
        laboratoryName: dto.laboratoryName,
        contactName: dto.contactName,
        email: dto.email,
        phone: dto.phone,
        country: dto.country,
        monthlyVolume: dto.monthlyVolume,
        message: dto.message,
      },
    });
    return { received: true };
  }

  /** Waiting requests first, newest first. */
  findAll() {
    return this.prisma.demoRequest.findMany({
      orderBy: [{ handledAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
      take: 500,
    });
  }

  async markHandled(id: string) {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id },
      data: { handledAt: new Date() },
    });
    if (count === 0) throw new NotFoundException("Demo request not found");
    return this.prisma.demoRequest.findUniqueOrThrow({ where: { id } });
  }
}
