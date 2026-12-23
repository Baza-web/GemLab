import { HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateDemoRequestDto } from "./dto/create-demo-request.dto";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;

/** Requests for a demonstration from the public website. */
@Injectable()
export class DemoRequestService {
  /** In-process, like PartnerRateLimiter: correct while one API container
   * runs. Behind a proxy this needs "trust proxy", or every visitor looks
   * like the same address. */
  private readonly recentByIp = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateDemoRequestDto, ip: string): Promise<{ received: true }> {
    this.limit(ip);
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

  private limit(ip: string, now = Date.now()): void {
    for (const [key, times] of this.recentByIp) {
      const kept = times.filter((at) => at > now - WINDOW_MS);
      if (kept.length) this.recentByIp.set(key, kept);
      else this.recentByIp.delete(key);
    }
    const recent = this.recentByIp.get(ip) ?? [];
    if (recent.length >= MAX_PER_WINDOW) {
      throw new HttpException(
        "We already have several requests from you. Please wait an hour before sending another.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.recentByIp.set(ip, [...recent, now]);
  }
}
