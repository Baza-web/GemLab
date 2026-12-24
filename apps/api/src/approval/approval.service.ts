import { Injectable, NotFoundException } from "@nestjs/common";
import { LaboratoryStatus, SubscriptionStatus } from "@prisma/client";
import { BillingService } from "../billing/billing.service";
import { oneLine } from "../client-email/client-email.message";
import { PrismaService } from "../prisma/prisma.service";
import { ApprovalMail } from "./approval.mail";

export type Decision = "APPROVE" | "HOLD";

/** The platform owner's list of laboratories, and the decision whether one
 * that signed up online may start (docs/billing.md). */
@Injectable()
export class ApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly mail: ApprovalMail,
  ) {}

  async list() {
    const laboratories = await this.prisma.laboratory.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        country: true,
        status: true,
        signedUpOnline: true,
        approvedAt: true,
        createdAt: true,
        subscription: { select: { status: true, stripeSubscriptionId: true, arrangedByHand: true, plan: { select: { name: true } } } },
        users: {
          where: { userRoles: { some: { role: { key: "LABORATORY_OWNER" } } } },
          select: { fullName: true, email: true },
          orderBy: { createdAt: "asc" },
          take: 1,
        },
        _count: { select: { certificates: { where: { issuedAt: { not: null } } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    return laboratories.map(({ users, subscription, _count, status, signedUpOnline, approvedAt, name, country, ...rest }) => ({
      ...rest,
      // Typed by strangers: without characters that change how text reads.
      name: oneLine(name),
      country: oneLine(country),
      state:
        status === LaboratoryStatus.SUSPENDED
          ? ("ON_HOLD" as const)
          : signedUpOnline && status !== LaboratoryStatus.ACTIVE
            ? ("WAITING" as const)
            : ("OPEN" as const),
      signedUpOnline,
      /** Signed up and never approved: approving it needs the identity check. */
      neverApproved: signedUpOnline && !approvedAt && status !== LaboratoryStatus.ACTIVE,
      owner: users[0] ? { fullName: oneLine(users[0].fullName), email: users[0].email } : null,
      plan: subscription?.status === SubscriptionStatus.INCOMPLETE ? null : (subscription?.plan.name ?? null),
      cardIsCharged: this.cardIsCharged(subscription),
      certificatesIssued: _count.certificates,
    }));
  }

  async decide(id: string, decision: Decision, platformUserId: string): Promise<{ emailed: boolean }> {
    const laboratory = await this.prisma.laboratory.findUnique({
      where: { id },
      select: {
        slug: true,
        status: true,
        signedUpOnline: true,
        approvedAt: true,
        users: {
          where: { isActive: true, userRoles: { some: { role: { key: "LABORATORY_OWNER" } } } },
          select: { email: true },
          orderBy: { createdAt: "asc" },
          take: 1,
        },
      },
    });
    if (!laboratory) throw new NotFoundException("Laboratory not found");
    const status = decision === "APPROVE" ? LaboratoryStatus.ACTIVE : LaboratoryStatus.SUSPENDED;
    const firstApproval = decision === "APPROVE" && laboratory.signedUpOnline && !laboratory.approvedAt;
    // Conditional, so two quick presses send one e-mail.
    const save = () =>
      this.prisma.laboratory.updateMany({
        where: { id, status: { not: status } },
        data: { status, ...(firstApproval ? { approvedAt: new Date() } : {}) },
      });
    const { count } =
      decision === "APPROVE"
        ? await save()
        : // Its people can no longer sign in to cancel afterwards, so no card
          // may be charged and no payment page may be open.
          await this.billing.whileNotPaying(id, save);
    if (count === 0) return { emailed: false };
    await this.prisma.auditLog.create({
      data: {
        laboratoryId: id,
        action: decision === "APPROVE" ? "laboratory.approve" : "laboratory.hold",
        entityType: "Laboratory",
        entityId: id,
        beforeData: { status: laboratory.status },
        afterData: { status, platformUserId },
      },
    });

    const to = laboratory.users[0]?.email;
    if (!firstApproval || !to) return { emailed: false };
    return { emailed: await this.mail.approved({ id, slug: laboratory.slug, to }) };
  }

  private cardIsCharged(
    subscription: { status: SubscriptionStatus; stripeSubscriptionId: string | null; arrangedByHand: boolean } | null,
  ): boolean {
    return !!subscription?.stripeSubscriptionId && !subscription.arrangedByHand && subscription.status !== SubscriptionStatus.CANCELLED;
  }
}
