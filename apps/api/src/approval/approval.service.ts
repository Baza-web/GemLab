import { ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { LaboratoryStatus, SubscriptionStatus } from "@prisma/client";
import { isEmail } from "class-validator";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { escapeHtml, Message, oneLine } from "../client-email/client-email.message";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { PrismaService } from "../prisma/prisma.service";

export type Decision = "APPROVE" | "HOLD";

/** The platform owner's list of laboratories, and the decision whether one
 * that signed up online may start (docs/billing.md). */
@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailConfig: ClientEmailConfig,
    private readonly sender: ClientEmailSender,
  ) {}

  private get appBase(): string {
    return (process.env.GEMLABOS_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
  }

  async list() {
    const laboratories = await this.prisma.laboratory.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        country: true,
        status: true,
        signedUpOnline: true,
        createdAt: true,
        subscription: { select: { status: true, stripeSubscriptionId: true, plan: { select: { name: true } } } },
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
    return laboratories.map(({ users, subscription, _count, status, signedUpOnline, ...rest }) => ({
      ...rest,
      state:
        status === LaboratoryStatus.SUSPENDED
          ? ("ON_HOLD" as const)
          : signedUpOnline && status !== LaboratoryStatus.ACTIVE
            ? ("WAITING" as const)
            : ("OPEN" as const),
      signedUpOnline,
      owner: users[0] ?? null,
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
        subscription: { select: { status: true, stripeSubscriptionId: true } },
        users: {
          where: { isActive: true, userRoles: { some: { role: { key: "LABORATORY_OWNER" } } } },
          select: { email: true },
          orderBy: { createdAt: "asc" },
          take: 1,
        },
      },
    });
    if (!laboratory) throw new NotFoundException("Laboratory not found");
    if (decision === "HOLD" && this.cardIsCharged(laboratory.subscription)) {
      // Its people could no longer sign in to cancel, while the card is
      // charged every month.
      throw new ConflictException("This laboratory pays by card. End its plan in Stripe first, then put it on hold.");
    }
    const status = decision === "APPROVE" ? LaboratoryStatus.ACTIVE : LaboratoryStatus.SUSPENDED;
    // Conditional, so two quick presses send one e-mail.
    const { count } = await this.prisma.laboratory.updateMany({ where: { id, status: { not: status } }, data: { status } });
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

    const firstApproval = laboratory.signedUpOnline && laboratory.status === LaboratoryStatus.PENDING;
    const to = laboratory.users[0]?.email;
    if (decision !== "APPROVE" || !firstApproval || !to) return { emailed: false };
    const url = `${this.appBase}/login?lab=${encodeURIComponent(laboratory.slug)}`;
    const lines = [
      "Your laboratory has been checked and is ready.",
      `Your sign-in name: ${laboratory.slug}`,
      "Sign in and open Plan and payment to choose how to start.",
    ];
    return {
      emailed: await this.send(to, `approved-${id}`, {
        subject: "Your laboratory is ready in GemLab OS",
        text: [...lines, url].join("\n\n"),
        html: this.html(lines, url, "Sign in"),
      }),
    };
  }

  /** Tells the platform owner that someone is waiting. Never throws: signing
   * up must not depend on it. */
  async announce(laboratory: { id: string; name: string; country: string; owner: string; email: string }): Promise<void> {
    const to = process.env.SIGNUP_NOTICE_EMAIL?.trim();
    if (!to) return;
    const lines = [
      "A new laboratory has signed up and is waiting for you.",
      `Laboratory: ${oneLine(laboratory.name)}`,
      `Country: ${oneLine(laboratory.country)}`,
      `Owner: ${oneLine(laboratory.owner)}, ${laboratory.email}`,
      "Check that they are who they say before you approve.",
    ];
    const url = `${this.appBase}/admin`;
    await this.send(to, `signup-${laboratory.id}`, {
      subject: "New laboratory waiting for approval",
      text: [...lines, url].join("\n\n"),
      html: this.html(lines, url, "Open the list"),
    }).catch(() => this.logger.warn("The notice of a new laboratory could not be sent"));
  }

  private cardIsCharged(subscription: { status: SubscriptionStatus; stripeSubscriptionId: string | null } | null): boolean {
    return !!subscription?.stripeSubscriptionId && subscription.status !== SubscriptionStatus.CANCELLED;
  }

  private html(lines: string[], url: string, button: string): string {
    return `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1530;max-width:520px">
${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")}
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#f2896b;color:#1f1530;font-weight:bold;text-decoration:none">${button}</a></p>
</div>`;
  }

  private async send(to: string, idempotencyKey: string, message: Message): Promise<boolean> {
    const { apiKey, fromAddress } = this.emailConfig;
    if (!apiKey || !isEmail(fromAddress) || !isEmail(to) || !this.appBase) return false;
    const result = await this.sender.send({ laboratoryName: "GemLab OS", to, replyTo: fromAddress, idempotencyKey, message });
    return result.ok;
  }
}
