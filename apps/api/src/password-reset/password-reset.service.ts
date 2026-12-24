import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { LaboratoryStatus } from "@prisma/client";
import { isEmail } from "class-validator";
import { createHash, randomBytes, randomUUID } from "crypto";
import { AuthService } from "../auth/auth.service";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { escapeHtml } from "../client-email/client-email.message";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { HourlyLimit } from "../common/hourly-limit";
import { PrismaService } from "../prisma/prisma.service";

const LINK_LIFE_MS = 60 * 60 * 1000;
const MAX_LINKS_AN_HOUR = 3;
const EXPIRED = "This link has expired or was already used. Ask for a new one.";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * "Forgot password" for laboratory staff. The answer never says whether an
 * address is known. One e-mail holds a link for each laboratory the address
 * belongs to, with its sign-in name, since people forget that as well.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly asking = new HourlyLimit(10, "Too many requests from here. Please wait an hour and try again.");
  private readonly setting = new HourlyLimit(20, "Too many attempts from here. Please wait an hour and try again.");

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailConfig: ClientEmailConfig,
    private readonly sender: ClientEmailSender,
  ) {}

  /** The staff app's address. Never taken from the request, or a forged one
   * could put another site's address into the e-mail. */
  private get appBase(): string {
    return (process.env.GEMLABOS_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
  }

  ask(email: string, ip: string): { asked: true } {
    if (!this.emailConfig.apiKey || !isEmail(this.emailConfig.fromAddress) || !this.appBase) {
      throw new ServiceUnavailableException("We can't send emails right now. Please contact your provider.");
    }
    this.asking.take(ip);
    // Not awaited: the time taken would tell whether the address is known.
    void this.sendLinks(email).catch((error: unknown) =>
      this.logger.error(`A password e-mail could not be prepared (${error instanceof Error ? error.name : "unknown"})`),
    );
    return { asked: true };
  }

  async set(token: string, password: string, ip: string): Promise<{ laboratoryCode: string }> {
    this.setting.take(ip);
    const usable = { tokenHash: hash(token), usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } };
    const found = await this.prisma.passwordReset.findFirst({
      where: usable,
      select: { id: true, userId: true, user: { select: { laboratoryId: true, laboratory: { select: { slug: true } } } } },
    });
    if (!found) throw new BadRequestException(EXPIRED);

    const passwordHash = await AuthService.hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      // One at a time for each person, also with two different links.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${found.userId} FOR UPDATE`;
      // Taken after the slow hashing, so a sign-in with the old password while
      // it ran is ended as well. (One within this very second is not: tokens
      // count whole seconds. It ends when the token does.)
      const now = new Date();
      // Conditional, so one link works once even when opened twice at once.
      const { count } = await tx.passwordReset.updateMany({ where: usable, data: { usedAt: now } });
      if (count !== 1) throw new BadRequestException(EXPIRED);
      await tx.user.update({ where: { id: found.userId }, data: { passwordHash, passwordChangedAt: now } });
      await tx.passwordReset.deleteMany({ where: { userId: found.userId, id: { not: found.id } } });
      await tx.auditLog.create({
        data: {
          laboratoryId: found.user.laboratoryId,
          actorUserId: found.userId,
          action: "user.password-reset",
          entityType: "User",
          entityId: found.userId,
        },
      });
    });
    return { laboratoryCode: found.user.laboratory.slug };
  }

  private async sendLinks(typed: string): Promise<void> {
    const links = await this.prisma.$transaction(async (tx) => {
      // One request at a time for each address, or many at once would each
      // see the hour's allowance unused.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`password:${typed.toLowerCase()}`}))`;
      await tx.passwordReset.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
      // An exact comparison. Prisma's `mode: "insensitive"` is a pattern match:
      // john_doe@ would find john.doe@ too, and send one the other's link.
      const ids = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "users" WHERE lower("email") = lower(${typed})`;
      const users = await tx.user.findMany({
        where: {
          id: { in: ids.map(({ id }) => id) },
          isActive: true,
          laboratory: { status: { not: LaboratoryStatus.SUSPENDED } },
        },
        select: {
          id: true,
          email: true,
          laboratory: { select: { slug: true } },
          _count: { select: { passwordResets: { where: { createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } } } } },
        },
        orderBy: { createdAt: "asc" },
        take: 20,
      });

      const made: Array<{ id: string; to: string; slug: string; url: string }> = [];
      for (const user of users) {
        // The same rule once more, whatever the query above becomes one day.
        if (user.email.toLowerCase() !== typed.toLowerCase() || user._count.passwordResets >= MAX_LINKS_AN_HOUR) continue;
        const token = randomBytes(32).toString("base64url");
        const { id } = await tx.passwordReset.create({
          data: { userId: user.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + LINK_LIFE_MS) },
        });
        made.push({
          id,
          to: user.email,
          slug: user.laboratory.slug,
          // After "#", so it is in no server log and is not passed on to other
          // sites. The address lets a password manager save the right name.
          url: `${this.appBase}/reset-password#${token}~${encodeURIComponent(user.email)}`,
        });
      }
      return made;
    });
    if (links.length === 0) return;

    // Only sign-in names (letters, digits, dashes): a laboratory's own name is
    // typed by whoever signed up, and must not speak through our e-mail.
    const intro = "Someone, probably you, asked for a new password for GemLab OS. The link works once, for one hour.";
    const outro = "If it wasn't you, do nothing: your password stays as it is.";
    const result = await this.sender.send({
      laboratoryName: "GemLab OS",
      to: links[0].to,
      replyTo: this.emailConfig.fromAddress,
      idempotencyKey: `password-${randomUUID()}`,
      message: {
        subject: "Set a new password for GemLab OS",
        text: [intro, ...links.map(({ slug, url }) => `Laboratory sign-in name: ${slug}\nSet a new password: ${url}`), outro].join("\n\n"),
        html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1530;max-width:520px">
<p>${intro}</p>
${links
  .map(
    ({ slug, url }) =>
      `<p>Laboratory sign-in name: <b>${slug}</b><br><a href="${escapeHtml(url)}" style="display:inline-block;margin-top:8px;padding:12px 20px;border-radius:8px;background:#f2896b;color:#1f1530;font-weight:bold;text-decoration:none">Set a new password</a></p>`,
  )
  .join("\n")}
<p>${outro}</p>
</div>`,
      },
    });
    if (!result.ok) {
      this.logger.warn("A password e-mail was not accepted by the e-mail service");
      // They must not use up the hour's allowance. The links stay usable: when
      // only the service's answer was lost, the e-mail may still arrive.
      await this.prisma.passwordReset.updateMany({
        where: { id: { in: links.map(({ id }) => id) } },
        data: { createdAt: new Date(Date.now() - 61 * 60 * 1000) },
      });
    }
  }
}
