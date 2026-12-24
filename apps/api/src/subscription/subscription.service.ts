import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { LaboratoryStatus, Plan, PlanTier, Prisma, SubscriptionStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SetSubscriptionDto } from "./dto/set-subscription.dto";
import { UpdatePlanDto } from "./dto/update-plan.dto";
import { monthWindow } from "./month-window";

/** Staff see a warning from this share of the allowance onwards. */
const WARN_FROM = 0.8;

const TIER_ORDER: PlanTier[] = [PlanTier.STARTER, PlanTier.PROFESSIONAL, PlanTier.BUSINESS, PlanTier.ENTERPRISE];

export type AllowanceState = "NO_LIMIT" | "OK" | "NEARLY_USED" | "USED_UP" | "STOPPED" | "NOT_STARTED";

export interface CertificateAllowance {
  plan: { tier: PlanTier; name: string };
  state: AllowanceState;
  /** null = no limit. */
  limit: number | null;
  used: number;
  remaining: number | null;
  /** Signed up online and not activated yet: nothing can be issued. */
  awaitingApproval: boolean;
  /** Certificates left in a starter pack. Used only when the plan itself
   * allows no more. */
  packRemaining: number;
  /** The month being counted, on the laboratory's own clock. */
  periodStart: Date;
  renewsAt: Date;
  timeZone: string;
}

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Subscription plans and the monthly certificate allowance
 * (docs/subscription-plans.md). A plan is sold by how many certificates a
 * laboratory may newly issue in a calendar month. Every number lives in the
 * `plans`/`subscriptions` tables, never in code.
 *
 * What counts: the moment a certificate becomes ISSUED, once, whatever
 * formats are printed from it, and it keeps counting if it is later revoked
 * or replaced. Drafts, previews, reprints and QR checks never count and are
 * never blocked by this service.
 */
@Injectable()
export class SubscriptionService {
  constructor(private readonly prisma: PrismaService) {}

  getAllowance(laboratoryId: string): Promise<CertificateAllowance> {
    return this.readAllowance(this.prisma, laboratoryId);
  }

  /** Throws when the laboratory may not issue another certificate now.
   * A plain read: use it before doing work that should not be wasted.
   * `reserveIssue` is what actually decides. */
  async assertCanIssue(laboratoryId: string): Promise<void> {
    this.refuseIfNotAllowed(await this.readAllowance(this.prisma, laboratoryId));
  }

  /**
   * The deciding check. Call it inside the transaction that marks the
   * certificate ISSUED: it locks the laboratory's row until that transaction
   * ends, so two people issuing the last certificate of the month at the
   * same moment are handled one after the other and only one succeeds.
   * (NO KEY UPDATE: does not block other rows that merely reference the
   * laboratory from being inserted.)
   * Returns whether the certificate comes out of a starter pack, which this
   * has then already taken one from.
   */
  async reserveIssue(tx: Prisma.TransactionClient, laboratoryId: string): Promise<{ fromPack: boolean }> {
    await tx.$queryRaw`SELECT "id" FROM "laboratories" WHERE "id" = ${laboratoryId} FOR NO KEY UPDATE`;
    const allowance = await this.readAllowance(tx, laboratoryId);
    this.refuseIfNotAllowed(allowance);
    const fromPack = !this.planAllows(allowance);
    if (fromPack) {
      await tx.subscription.update({ where: { laboratoryId }, data: { packCertificatesLeft: { decrement: 1 } } });
    }
    return { fromPack };
  }

  /** What the public pricing page shows. Nothing about any laboratory. */
  async listPublicPlans() {
    const plans = await this.listPlans();
    return plans.map((plan) => ({
      tier: plan.tier,
      name: plan.name,
      priceMonthly: plan.priceMonthly === null ? null : Number(plan.priceMonthly),
      currency: plan.currency,
      maxCertificatesPerMonth: plan.maxCertificatesPerMonth,
      maxUsers: plan.maxUsers,
      maxBranches: plan.maxBranches,
    }));
  }

  async listPlans(): Promise<Plan[]> {
    const plans = await this.prisma.plan.findMany();
    return plans.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  }

  async updatePlan(tier: PlanTier, dto: UpdatePlanDto, platformUserId: string): Promise<Plan> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planOrThrow(tx, tier);
      const after = await tx.plan.update({
        where: { tier },
        data: {
          name: dto.name,
          priceMonthly: dto.priceMonthly,
          maxCertificatesPerMonth: dto.maxCertificatesPerMonth,
          maxUsers: dto.maxUsers,
          maxBranches: dto.maxBranches,
        },
      });
      await tx.auditLog.create({
        data: {
          action: "plan.update",
          entityType: "Plan",
          entityId: after.id,
          beforeData: this.planForAudit(before),
          afterData: { ...this.planForAudit(after), platformUserId },
        },
      });
      return after;
    });
  }

  async setSubscription(laboratoryId: string, dto: SetSubscriptionDto, platformUserId: string) {
    await this.prisma.$transaction(async (tx) => {
      const laboratory = await tx.laboratory.findUnique({
        where: { id: laboratoryId },
        include: { subscription: { include: { plan: true } } },
      });
      if (!laboratory) {
        throw new NotFoundException("Laboratory not found");
      }
      const current = laboratory.subscription;
      if (current?.stripeSubscriptionId && !current.arrangedByHand && current.status !== SubscriptionStatus.CANCELLED) {
        throw new ConflictException(
          "This laboratory pays by card, so its plan follows Stripe. Cancel the card subscription there first.",
        );
      }
      const plan = await this.planOrThrow(tx, dto.tier);
      const status = dto.status ?? SubscriptionStatus.ACTIVE;
      const data = {
        planId: plan.id,
        status,
        agreedCertificatesPerMonth: dto.agreedCertificatesPerMonth ?? null,
        cancelledAt: status === SubscriptionStatus.CANCELLED ? new Date() : null,
        // Without this the next notice about an old card plan would undo it.
        arrangedByHand: true,
        renewsAt: null,
        cancelAtPeriodEnd: false,
        cardPriceMonthly: null,
      };
      const subscription = await tx.subscription.upsert({
        where: { laboratoryId },
        update: data,
        create: { laboratoryId, ...data },
      });
      const before = laboratory.subscription;
      await tx.auditLog.create({
        data: {
          laboratoryId,
          action: "subscription.set",
          entityType: "Subscription",
          entityId: subscription.id,
          beforeData: before
            ? {
                tier: before.plan.tier,
                status: before.status,
                agreedCertificatesPerMonth: before.agreedCertificatesPerMonth,
              }
            : Prisma.JsonNull,
          afterData: {
            tier: plan.tier,
            status,
            agreedCertificatesPerMonth: data.agreedCertificatesPerMonth,
            platformUserId,
          },
        },
      });
    });
    return this.getAllowance(laboratoryId);
  }

  private async readAllowance(db: Db, laboratoryId: string): Promise<CertificateAllowance> {
    const laboratory = await db.laboratory.findUnique({
      where: { id: laboratoryId },
      select: { timezone: true, status: true, signedUpOnline: true, subscription: { include: { plan: true } } },
    });
    if (!laboratory) {
      throw new NotFoundException("Laboratory not found");
    }
    const { subscription } = laboratory;
    // A laboratory nobody has put on a plan gets the smallest one, never an
    // unlimited one.
    const plan = subscription?.plan ?? (await this.planOrThrow(db, PlanTier.STARTER));
    const limit = subscription?.agreedCertificatesPerMonth ?? plan.maxCertificatesPerMonth;

    const { start, end, timeZone } = monthWindow(new Date(), laboratory.timezone);
    const used = await db.certificate.count({ where: { laboratoryId, fromPack: false, issuedAt: { gte: start, lt: end } } });

    let state: AllowanceState = "OK";
    if (subscription?.status === SubscriptionStatus.CANCELLED) state = "STOPPED";
    else if (subscription?.status === SubscriptionStatus.INCOMPLETE) state = "NOT_STARTED";
    else if (limit === null) state = "NO_LIMIT";
    else if (used >= limit) state = "USED_UP";
    else if (used >= limit * WARN_FROM) state = "NEARLY_USED";

    return {
      plan: { tier: plan.tier, name: plan.name },
      state,
      limit,
      used,
      remaining: limit === null ? null : Math.max(0, limit - used),
      awaitingApproval: laboratory.signedUpOnline && laboratory.status !== LaboratoryStatus.ACTIVE,
      packRemaining: subscription?.packCertificatesLeft ?? 0,
      periodStart: start,
      renewsAt: end,
      timeZone,
    };
  }

  private planAllows({ state }: CertificateAllowance): boolean {
    return state !== "STOPPED" && state !== "USED_UP" && state !== "NOT_STARTED";
  }

  private refuseIfNotAllowed(allowance: CertificateAllowance): void {
    if (allowance.awaitingApproval) {
      throw new ForbiddenException({
        statusCode: 403,
        error: "Forbidden",
        code: "LABORATORY_NOT_APPROVED",
        message: "We are still checking your laboratory, so certificates can't be issued yet. The draft is kept.",
      });
    }
    if (allowance.packRemaining > 0) return;
    if (allowance.state === "NOT_STARTED") {
      throw new ForbiddenException({
        statusCode: 403,
        error: "Forbidden",
        code: "SUBSCRIPTION_NOT_STARTED",
        message: "Choose a plan first, then you can issue certificates. The draft is kept.",
      });
    }
    if (allowance.state === "STOPPED") {
      throw new ForbiddenException({
        statusCode: 403,
        error: "Forbidden",
        code: "SUBSCRIPTION_STOPPED",
        message:
          "This laboratory's subscription has ended, so new certificates can't be issued. The draft is kept, and certificates already issued can still be checked and reprinted.",
      });
    }
    if (allowance.state === "USED_UP") {
      const renews = new Intl.DateTimeFormat("en-GB", {
        timeZone: allowance.timeZone,
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(allowance.renewsAt);
      throw new ForbiddenException({
        statusCode: 403,
        error: "Forbidden",
        code: "CERTIFICATE_LIMIT_REACHED",
        message: `All ${allowance.limit} certificates in this month's plan have been issued. The draft is kept. You can issue it from ${renews}, or sooner on a larger plan.`,
      });
    }
  }

  private async planOrThrow(db: Db, tier: PlanTier): Promise<Plan> {
    const plan = await db.plan.findUnique({ where: { tier } });
    if (!plan) {
      throw new NotFoundException(`The ${tier} plan is missing from the database`);
    }
    return plan;
  }

  private planForAudit(plan: Plan) {
    return {
      name: plan.name,
      priceMonthly: plan.priceMonthly?.toString() ?? null,
      maxCertificatesPerMonth: plan.maxCertificatesPerMonth,
      maxUsers: plan.maxUsers,
      maxBranches: plan.maxBranches,
    };
  }
}
