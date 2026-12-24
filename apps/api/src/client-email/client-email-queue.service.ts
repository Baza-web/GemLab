import { Injectable, Logger } from "@nestjs/common";
import { ClientEmailKind, ClientEmailReadyTrigger, CertificateHandlingEventType, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ClientEmailConfig } from "./client-email.config";
import {
  audienceIncludes,
  autoKey,
  certificateBlock,
  clientBlock,
  clientOf,
  CLIENT_EMAIL_CERTIFICATE_SELECT,
  isDispatched,
} from "./client-email.rules";

export type ClientEmailEvent = "ISSUED" | "CHECKED" | "DISPATCHED";

/** Certificates in one message; the next one starts a new message. */
export const MAX_CERTIFICATES_PER_EMAIL = 50;
/** A message still being added to goes out after this long regardless. */
const MAX_COLLECT_MS = 60 * 60 * 1000;

/**
 * The write side of the client e-mail outbox, kept small so the certificate
 * modules can import it without depending on the rest of the feature.
 *
 * `enqueue` is called after a certificate was issued, checked or dispatched
 * and that change has COMMITTED. It only writes database rows; the worker
 * sends later.
 */
@Injectable()
export class ClientEmailQueueService {
  private readonly logger = new Logger(ClientEmailQueueService.name);
  private kickListener: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ClientEmailConfig,
  ) {}

  registerKickListener(listener: () => void): void {
    this.kickListener = listener;
  }

  kick(): void {
    this.kickListener?.();
  }

  /** Never throws and never rejects; callers do not await it. */
  async enqueue(laboratoryId: string, certificateId: string, event: ClientEmailEvent): Promise<void> {
    try {
      await this.tryEnqueue(laboratoryId, certificateId, event);
    } catch (error) {
      // Lost a race for the same certificate: it is already announced.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
      this.logger.warn(
        `Could not queue a client e-mail for certificate ${certificateId}: ${error instanceof Error ? error.name : "unknown error"}`,
      );
    }
  }

  private async tryEnqueue(laboratoryId: string, certificateId: string, event: ClientEmailEvent): Promise<void> {
    if (!this.config.isConfigured()) return;
    const settings = await this.prisma.clientEmailSettings.findUnique({ where: { laboratoryId } });
    if (!settings?.enabled) return;

    const certificate = await this.prisma.certificate.findFirst({
      where: { id: certificateId, laboratoryId },
      select: CLIENT_EMAIL_CERTIFICATE_SELECT,
    });
    if (!certificate || certificateBlock(certificate)) return;

    let kind: ClientEmailKind;
    if (event === "DISPATCHED") {
      if (!settings.sendOnDispatch) return;
      kind = ClientEmailKind.DISPATCHED;
    } else {
      // A laboratory that announces at issue may have had this one held back
      // by a reported problem: checking it again is then what releases it.
      const wasHeldBack =
        event === "CHECKED" &&
        certificate.handlingEvents.some((e) => e.type === CertificateHandlingEventType.PROBLEM_REPORTED);
      if (settings.readyTrigger !== ClientEmailReadyTrigger[event] && !wasHeldBack) return;
      // Checked once more after it left (a problem reported later): too late
      // for "ready".
      if (isDispatched(certificate)) return;
      kind = ClientEmailKind.READY;
    }

    const customer = clientOf(certificate);
    if (!customer || clientBlock(customer) || !audienceIncludes(settings.audience, customer.type)) return;

    const key = autoKey(certificateId, kind);
    await this.prisma.$transaction(async (tx) => {
      // One at a time per client, so certificates finished together land in
      // the same message.
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${customer.id} FOR UPDATE`;
      if (await tx.clientEmailCertificate.findUnique({ where: { autoKey: key }, select: { id: true } })) return;

      const now = new Date();
      // SKIP LOCKED: a message the worker is claiming at this moment is
      // closed; start a new one instead of waiting.
      const [open] = await tx.$queryRaw<Array<{ id: string; createdAt: Date }>>`
        SELECT e."id", e."createdAt"
          FROM "client_emails" AS e
         WHERE e."laboratoryId" = ${laboratoryId}
           AND e."customerId" = ${customer.id}
           AND e."kind" = ${kind}::"ClientEmailKind"
           AND e."status" = 'PENDING'::"ClientEmailStatus"
           AND e."manual" = false
           AND e."attempts" = 0
           AND (SELECT count(*) FROM "client_email_certificates" AS c WHERE c."clientEmailId" = e."id")
               < ${MAX_CERTIFICATES_PER_EMAIL}
         ORDER BY e."createdAt" DESC
         LIMIT 1
           FOR UPDATE OF e SKIP LOCKED
      `;
      const sendAt = new Date(now.getTime() + this.config.collectMs);
      if (open) {
        const latest = open.createdAt.getTime() + MAX_COLLECT_MS;
        await tx.clientEmail.update({
          where: { id: open.id },
          data: {
            nextAttemptAt: new Date(Math.min(sendAt.getTime(), Math.max(latest, now.getTime()))),
            certificates: { create: { laboratoryId, certificateId, autoKey: key } },
          },
        });
      } else {
        await tx.clientEmail.create({
          data: {
            laboratoryId,
            customerId: customer.id,
            kind,
            nextAttemptAt: sendAt,
            certificates: { create: { laboratoryId, certificateId, autoKey: key } },
          },
        });
      }
    });
    if (this.config.collectMs === 0) this.kick();
  }
}
