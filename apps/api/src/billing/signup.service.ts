import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { LaboratoryStatus, PlanTier, Prisma, SubscriptionStatus } from "@prisma/client";
import { ApprovalService } from "../approval/approval.service";
import { AuthService } from "../auth/auth.service";
import { HourlyLimit } from "../common/hourly-limit";
import { withFreePrefix } from "../laboratory/number-prefix";
import { slugify } from "../laboratory/slugify";
import { PrismaService } from "../prisma/prisma.service";
import { BillingConfig } from "./billing.config";
import { SignupDto } from "./dto/signup.dto";

const TESTING_METHODS = [
  ["STD_GEM_EXAM", "Standard Gemological Examination", "Visual/microscopic examination: optical properties, inclusions, and general characteristics."],
  ["RI", "Refractive Index Test", "Refractometer reading of refractive index and birefringence."],
  ["SPECTRO", "Spectroscopy", "Absorption spectrum analysis via desk-model or UV-Vis spectrophotometer."],
] as const;

function validTimezone(timezone: string | undefined): string {
  try {
    if (timezone) return new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    // Not a time zone this server knows.
  }
  return "UTC";
}

/** Online sign-up (docs/billing.md): a laboratory and its owner. Nothing can
 * be paid or issued until the platform admin has activated the laboratory. */
@Injectable()
export class SignupService {
  private readonly limit = new HourlyLimit(5, "Too many sign-ups from here. Please wait an hour and try again.");

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly config: BillingConfig,
    private readonly approvals: ApprovalService,
  ) {}

  async signUp(dto: SignupDto, ip: string) {
    if (!this.config.enabled) throw new NotFoundException();
    this.limit.take(ip);
    if (dto.website) throw new BadRequestException("Please try again");

    const passwordHash = await AuthService.hashPassword(dto.password);
    const slug = await this.freeSlug(dto.laboratoryName);
    try {
      const id = await withFreePrefix(this.prisma, { name: dto.laboratoryName }, (prefix) =>
        this.create(dto, slug, prefix, passwordHash),
      );
      void this.approvals.announce({
        id,
        name: dto.laboratoryName,
        country: dto.country,
        owner: dto.fullName,
        email: dto.email,
      });
    } catch (error) {
      const target = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && error.meta?.target;
      if (target) throw new ConflictException("Someone just took that laboratory name. Please try again.");
      throw error;
    }
    const { accessToken } = await this.auth.login(slug, dto.email, dto.password);
    return { accessToken, laboratoryCode: slug };
  }

  private create(dto: SignupDto, slug: string, certificateNumberPrefix: string, passwordHash: string) {
    return this.prisma.$transaction(async (tx) => {
      // One at a time for each address, or two quick presses make two.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`signup:${dto.email}`}))`;
      const existing = await tx.user.findFirst({
        where: { email: dto.email, laboratory: { signedUpOnline: true } },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException("There is already a laboratory for this email address. Please sign in instead.");
      }
      const laboratory = await tx.laboratory.create({
        data: {
          name: dto.laboratoryName,
          slug,
          country: dto.country,
          timezone: validTimezone(dto.timezone),
          certificateNumberPrefix,
          status: LaboratoryStatus.PENDING,
          signedUpOnline: true,
          branches: { create: { name: "Head Office", code: "HQ", country: dto.country, isHeadOffice: true } },
          subscription: {
            create: { status: SubscriptionStatus.INCOMPLETE, plan: { connect: { tier: PlanTier.STARTER } } },
          },
        },
        include: { branches: true },
      });
      // An owner holds the whole catalogue, as in prisma/seed.ts, which also
      // adds the other built-in roles at the next deploy.
      const permissions = await tx.permission.findMany({ select: { id: true } });
      const role = await tx.role.create({
        data: {
          laboratoryId: laboratory.id,
          key: "LABORATORY_OWNER",
          name: "LABORATORY OWNER",
          isBuiltIn: true,
          rolePermissions: { create: permissions.map(({ id }) => ({ permissionId: id })) },
        },
      });
      await tx.user.create({
        data: {
          laboratoryId: laboratory.id,
          branchId: laboratory.branches[0].id,
          email: dto.email,
          fullName: dto.fullName,
          passwordHash,
          userRoles: { create: { roleId: role.id } },
        },
      });
      for (const [code, name, description] of TESTING_METHODS) {
        await tx.testingMethod.create({
          data: { laboratoryId: laboratory.id, code, name, versions: { create: { versionNumber: 1, description } } },
        });
      }
      await tx.auditLog.create({
        data: {
          laboratoryId: laboratory.id,
          action: "laboratory.signup",
          entityType: "Laboratory",
          entityId: laboratory.id,
          beforeData: Prisma.JsonNull,
          afterData: { slug, country: dto.country },
        },
      });
      return laboratory.id;
    });
  }

  private async freeSlug(name: string): Promise<string> {
    const base = slugify(name).slice(0, 60) || "laboratory";
    for (let n = 1; n < 1000; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      if (!(await this.prisma.laboratory.findUnique({ where: { slug }, select: { id: true } }))) return slug;
    }
    throw new ConflictException("Please choose a slightly different laboratory name.");
  }
}
