import { createHash } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import { ClientEmailKind, ClientEmailStatus, LaboratoryStatus, Prisma } from "@prisma/client";
import { backoffDelayMs } from "../drive-backup/backup-backoff";
import { PrismaService } from "../prisma/prisma.service";
import { ClientEmailConfig } from "./client-email.config";
import { buildMessage, MessageCertificate } from "./client-email.message";
import {
  audienceIncludes,
  certificateBlock,
  clientBlock,
  ClientEmailCertificateRow,
  clientOf,
  CLIENT_EMAIL_CERTIFICATE_SELECT,
  isDispatched,
} from "./client-email.rules";
import { ClientEmailSender } from "./client-email.sender";

/** About a day of retries (see backoffDelayMs), then it waits for a person. */
export const MAX_EMAIL_ATTEMPTS = 8;
/** An automatic message older than this is dropped: after a long outage
 * nobody wants last month's "your certificate is ready". */
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ClaimedEmail {
  id: string;
  lockedAt: Date;
}

export function messageCertificate(certificate: ClientEmailCertificateRow): MessageCertificate {
  const gemstone = certificate.gemstone;
  const item = gemstone
    ? `${gemstone.variety || gemstone.species}${gemstone.weightCarats != null ? `, ${gemstone.weightCarats} ct` : ""}`
    : (certificate.jewelleryItem?.description ?? "");
  return { certificateNumber: certificate.certificateNumber ?? "", item, issuedAt: certificate.issuedAt };
}

/** Sends one claimed message. Everything is decided again here, at the moment
 * of sending: between queueing and now the certificate may have been revoked
 * or flagged, the client may have asked to stop, or the laboratory may have
 * switched the feature off. */
@Injectable()
export class ClientEmailProcessor {
  private readonly logger = new Logger(ClientEmailProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ClientEmailConfig,
    private readonly sender: ClientEmailSender,
  ) {}

  async process(claim: ClaimedEmail): Promise<void> {
    try {
      await this.tryProcess(claim);
    } catch (error) {
      this.logger.error(`Client e-mail ${claim.id} failed: ${error instanceof Error ? error.name : "unknown error"}`);
      await this.failed(claim, true, "Something went wrong while preparing this e-mail.").catch(() => undefined);
    }
  }

  private async tryProcess(claim: ClaimedEmail): Promise<void> {
    const email = await this.prisma.clientEmail.findUnique({
      where: { id: claim.id },
      include: {
        customer: true,
        laboratory: { select: { name: true, timezone: true, status: true, clientEmailSettings: true } },
        certificates: { select: { id: true, certificate: { select: CLIENT_EMAIL_CERTIFICATE_SELECT } } },
      },
    });
    if (!email) return;

    const settings = email.laboratory.clientEmailSettings;
    if (email.laboratory.status === LaboratoryStatus.SUSPENDED) {
      return this.skipped(claim, "The laboratory's account is suspended.");
    }
    if (!settings?.enabled || !settings.replyToEmail) {
      return this.skipped(claim, "E-mails to clients were switched off.");
    }
    if (!email.manual && Date.now() - email.createdAt.getTime() > STALE_MS) {
      return this.skipped(claim, "It waited too long to be sent. Send it by hand if the client still needs it.");
    }
    const blocked = clientBlock(email.customer);
    if (blocked) return this.skipped(claim, blocked);
    if (!email.manual && !audienceIncludes(settings.audience, email.customer.type)) {
      return this.skipped(claim, "The settings only e-mail trade clients.");
    }

    const reasons = new Map<string, string>();
    for (const { id, certificate } of email.certificates) {
      const reason =
        certificateBlock(certificate) ??
        (clientOf(certificate)?.id !== email.customerId ? "The item now belongs to another client." : null) ??
        // The client is about to hear it has left the laboratory: "ready"
        // would only be a second e-mail about the same thing.
        (!email.manual &&
        email.kind === ClientEmailKind.READY &&
        settings.sendOnDispatch &&
        isDispatched(certificate)
          ? "The certificate was dispatched before this went out."
          : null);
      if (reason) reasons.set(id, reason);
    }
    const included = email.certificates.filter((row) => !reasons.has(row.id));
    if (included.length === 0) {
      return this.skipped(claim, [...reasons.values()][0] ?? "There was nothing left to send.");
    }
    if (reasons.size > 0) {
      // Taken out of the message, and free to be announced later (a
      // certificate held back by a problem is, once it is checked again).
      await this.prisma.clientEmailCertificate.deleteMany({ where: { id: { in: [...reasons.keys()] } } });
    }

    const to = email.customer.email as string;
    const message = buildMessage({
      kind: email.kind,
      laboratory: email.laboratory,
      clientName: email.customer.fullName || email.customer.companyName || "client",
      certificates: included
        .map((row) => messageCertificate(row.certificate))
        .sort((a, b) => a.certificateNumber.localeCompare(b.certificateNumber, "en", { numeric: true })),
      verificationBaseUrl: this.config.verificationBaseUrl,
    });
    const digest = createHash("sha256").update(JSON.stringify([to, settings.replyToEmail, message])).digest("hex");
    const result = await this.sender.send({
      laboratoryName: email.laboratory.name,
      to,
      replyTo: settings.replyToEmail,
      message,
      idempotencyKey: `${email.id}-${digest.slice(0, 32)}`,
    });

    if (!result.ok) return this.failed(claim, result.retry, result.reason);
    await this.finish(claim, {
      status: ClientEmailStatus.SENT,
      toEmail: to,
      sentAt: new Date(),
      providerMessageId: result.id,
      attempts: { increment: 1 },
      nextAttemptAt: null,
      lastError: null,
    });
  }

  private async skipped(claim: ClaimedEmail, reason: string): Promise<void> {
    const kept = await this.finish(claim, {
      status: ClientEmailStatus.SKIPPED,
      nextAttemptAt: null,
      lastError: reason,
    });
    // Not announced, so it may still be announced by a later step.
    if (kept) {
      await this.prisma.clientEmailCertificate.updateMany({ where: { clientEmailId: claim.id }, data: { autoKey: null } });
    }
  }

  private async failed(claim: ClaimedEmail, retry: boolean, reason: string): Promise<void> {
    const row = await this.prisma.clientEmail.findUnique({ where: { id: claim.id }, select: { attempts: true } });
    if (!row) return;
    const attempts = row.attempts + 1;
    const again = retry && attempts < MAX_EMAIL_ATTEMPTS;
    await this.finish(claim, {
      status: again ? ClientEmailStatus.PENDING : ClientEmailStatus.FAILED,
      attempts,
      nextAttemptAt: again ? new Date(Date.now() + backoffDelayMs(attempts)) : null,
      lastError: reason,
    });
  }

  /** Only while this claim still holds the row: a worker that was presumed
   * dead must not overwrite what its replacement recorded. */
  private async finish(claim: ClaimedEmail, data: Prisma.ClientEmailUpdateManyMutationInput): Promise<boolean> {
    const { count } = await this.prisma.clientEmail.updateMany({
      where: { id: claim.id, status: ClientEmailStatus.SENDING, lockedAt: claim.lockedAt },
      data: { ...data, lockedAt: null },
    });
    return count === 1;
  }
}
