import { randomUUID } from "crypto";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ClientEmailKind, ClientEmailSettings, ClientEmailStatus, CustomerType, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ClientEmailConfig } from "./client-email.config";
import { buildMessage, Message, MessageCertificate } from "./client-email.message";
import { messageCertificate } from "./client-email.processor";
import { ClientEmailQueueService } from "./client-email-queue.service";
import {
  certificateBlock,
  clientBlock,
  ClientEmailCertificateRow,
  clientOf,
  CLIENT_EMAIL_CERTIFICATE_SELECT,
  isDispatched,
} from "./client-email.rules";
import { ClientEmailSender } from "./client-email.sender";
import { UpdateClientEmailSettingsDto } from "./dto/update-client-email-settings.dto";

export const MAX_STATUS_IDS = 100;
const SUMMARY_DAYS = 30;
const HOUR_MS = 60 * 60 * 1000;
const MAX_TESTS_PER_HOUR = 5;
/** A person pressing Send twice should not mail a client twice. */
const RESEND_PAUSE_MS = 10 * 60 * 1000;
const MAX_MANUAL_PER_DAY = 5;

const NOT_SET_UP = "E-mail is not set up on this server yet. Whoever runs the server can switch it on.";

const DEFAULTS = {
  enabled: false,
  audience: "TRADE",
  readyTrigger: "CHECKED",
  sendOnDispatch: false,
  replyToEmail: null,
} as const;

function view(settings: ClientEmailSettings | null) {
  if (!settings) return { ...DEFAULTS };
  const { enabled, audience, readyTrigger, sendOnDispatch, replyToEmail } = settings;
  return { enabled, audience, readyTrigger, sendOnDispatch, replyToEmail };
}

@Injectable()
export class ClientEmailService {
  /** In-process, like the demo-request limiter: one API container runs. */
  private readonly testsByLaboratory = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ClientEmailConfig,
    private readonly queue: ClientEmailQueueService,
    private readonly sender: ClientEmailSender,
  ) {}

  async getSettings(laboratoryId: string) {
    const reachable = { laboratoryId, isActive: true, certificateEmails: true, email: { not: null } };
    const [settings, clients, reachableAll, reachableTrade, counts] = await Promise.all([
      this.prisma.clientEmailSettings.findUnique({ where: { laboratoryId } }),
      this.prisma.customer.count({ where: { laboratoryId, isActive: true } }),
      this.prisma.customer.count({ where: reachable }),
      this.prisma.customer.count({ where: { ...reachable, type: { not: CustomerType.INDIVIDUAL } } }),
      this.prisma.clientEmail.groupBy({
        by: ["status"],
        where: { laboratoryId, createdAt: { gt: new Date(Date.now() - SUMMARY_DAYS * 24 * HOUR_MS) } },
        _count: { _all: true },
      }),
    ]);
    const count = (...statuses: ClientEmailStatus[]) =>
      counts.filter((c) => statuses.includes(c.status)).reduce((sum, c) => sum + c._count._all, 0);
    return {
      configured: this.config.isConfigured(),
      fromAddress: this.config.isConfigured() ? this.config.fromAddress : null,
      waitMinutes: Math.round(this.config.collectMs / 60_000),
      settings: view(settings),
      /** How many clients each choice of audience would reach today. */
      reach: { clients, TRADE: reachableTrade, ALL: reachableAll },
      lastDays: {
        days: SUMMARY_DAYS,
        sent: count(ClientEmailStatus.SENT),
        waiting: count(ClientEmailStatus.PENDING, ClientEmailStatus.SENDING),
        failed: count(ClientEmailStatus.FAILED),
        notSent: count(ClientEmailStatus.SKIPPED),
      },
    };
  }

  async updateSettings(laboratoryId: string, userId: string, dto: UpdateClientEmailSettingsDto) {
    const data = {
      enabled: dto.enabled,
      audience: dto.audience,
      readyTrigger: dto.readyTrigger,
      sendOnDispatch: dto.sendOnDispatch,
      replyToEmail: dto.replyToEmail ?? null,
    };
    if (data.enabled && !this.config.isConfigured()) throw new BadRequestException(NOT_SET_UP);
    if (data.enabled && !data.replyToEmail) {
      throw new BadRequestException("Enter the address that should receive your clients' replies.");
    }
    const before = await this.prisma.clientEmailSettings.findUnique({ where: { laboratoryId } });
    await this.prisma.$transaction([
      this.prisma.clientEmailSettings.upsert({
        where: { laboratoryId },
        create: { laboratoryId, ...data },
        update: data,
      }),
      this.prisma.auditLog.create({
        data: {
          laboratoryId,
          actorUserId: userId,
          action: "clientEmail.settings",
          entityType: "ClientEmailSettings",
          entityId: laboratoryId,
          beforeData: view(before),
          afterData: data,
        },
      }),
    ]);
    return this.getSettings(laboratoryId);
  }

  /** What a client would receive, built from the laboratory's own latest
   * certificates, or from an example while it has none. */
  async preview(laboratoryId: string, kind: ClientEmailKind): Promise<Message> {
    const [laboratory, latest] = await Promise.all([
      this.prisma.laboratory.findUniqueOrThrow({
        where: { id: laboratoryId },
        select: { name: true, timezone: true, certificateNumberPrefix: true },
      }),
      this.prisma.certificate.findMany({
        where: { laboratoryId, status: "ISSUED", certificateNumber: { not: null } },
        orderBy: { issuedAt: "desc" },
        take: 2,
        select: CLIENT_EMAIL_CERTIFICATE_SELECT,
      }),
    ]);
    const now = new Date();
    const prefix = laboratory.certificateNumberPrefix ?? "LAB";
    const examples: MessageCertificate[] = [
      { certificateNumber: `${prefix}-${now.getUTCFullYear()}-000001`, item: "Blue Sapphire, 2.35 ct", issuedAt: now },
    ];
    return buildMessage({
      kind,
      laboratory,
      clientName: "Example Gems Ltd",
      certificates: latest.length > 0 ? latest.map(messageCertificate) : examples,
      verificationBaseUrl: this.config.verificationBaseUrl || "https://…",
    });
  }

  /** To the signed-in person's own address, never to one from the request:
   * this must not become a way to e-mail strangers. */
  async sendTest(laboratoryId: string, userId: string) {
    if (!this.config.isConfigured()) throw new BadRequestException(NOT_SET_UP);
    const user = await this.prisma.user.findFirstOrThrow({
      where: { id: userId, laboratoryId },
      select: { email: true, laboratory: { select: { name: true, clientEmailSettings: true } } },
    });
    const now = Date.now();
    const recent = (this.testsByLaboratory.get(laboratoryId) ?? []).filter((at) => at > now - HOUR_MS);
    if (recent.length >= MAX_TESTS_PER_HOUR) {
      throw new HttpException("That is enough test e-mails for now. Try again in an hour.", HttpStatus.TOO_MANY_REQUESTS);
    }
    this.testsByLaboratory.set(laboratoryId, [...recent, now]);

    const message = await this.preview(laboratoryId, ClientEmailKind.READY);
    const result = await this.sender.send({
      laboratoryName: user.laboratory.name,
      to: user.email,
      replyTo: user.laboratory.clientEmailSettings?.replyToEmail ?? user.email,
      message: { ...message, subject: `Test: ${message.subject}` },
      idempotencyKey: `test-${randomUUID()}`,
    });
    if (!result.ok) throw new HttpException(result.reason, HttpStatus.BAD_GATEWAY);
    return { sentTo: user.email };
  }

  /** The client and the e-mails so far, for the given certificates of this
   * laboratory. Ids of other laboratories are simply absent. */
  async statuses(laboratoryId: string, ids: string[]) {
    const wanted = [...new Set(ids)].filter(Boolean);
    if (wanted.length > MAX_STATUS_IDS) {
      throw new BadRequestException(`Ask for at most ${MAX_STATUS_IDS} certificates at a time`);
    }
    const [settings, certificates] = await Promise.all([
      this.prisma.clientEmailSettings.findUnique({ where: { laboratoryId } }),
      this.prisma.certificate.findMany({
        where: { laboratoryId, id: { in: wanted } },
        select: {
          ...CLIENT_EMAIL_CERTIFICATE_SELECT,
          clientEmails: {
            orderBy: { createdAt: "desc" },
            take: 10,
            select: {
              clientEmail: {
                select: {
                  id: true,
                  kind: true,
                  status: true,
                  manual: true,
                  toEmail: true,
                  lastError: true,
                  nextAttemptAt: true,
                  sentAt: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      }),
    ]);
    const enabled = this.config.isConfigured() && Boolean(settings?.enabled);
    return {
      enabled,
      certificates: certificates.map(({ clientEmails, ...certificate }) => {
        const customer = clientOf(certificate);
        return {
          certificateId: certificate.id,
          client: customer
            ? { id: customer.id, name: customer.companyName || customer.fullName || "Client", email: customer.email }
            : null,
          sampleNumber: (certificate.gemstone ?? certificate.jewelleryItem)?.sample.sampleNumber ?? null,
          /** Why Send is not possible, or null. */
          blocked: enabled
            ? (clientBlock(customer) ?? certificateBlock(certificate))
            : "E-mails to clients are switched off in Settings.",
          emails: clientEmails.map((row) => row.clientEmail),
        };
      }),
    };
  }

  /** "Send" / "Send again" on one certificate. */
  async sendNow(laboratoryId: string, userId: string, certificateId: string) {
    if (!this.config.isConfigured()) throw new BadRequestException(NOT_SET_UP);
    const settings = await this.prisma.clientEmailSettings.findUnique({ where: { laboratoryId } });
    if (!settings?.enabled) {
      throw new BadRequestException("E-mails to clients are switched off. An Owner or Admin can switch them on in Settings.");
    }

    await this.prisma.$transaction(async (tx) => {
      // Two people pressing Send on the same certificate: one after the other.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "certificates" WHERE "id" = ${certificateId} AND "laboratoryId" = ${laboratoryId} FOR UPDATE
      `;
      if (locked.length === 0) throw new NotFoundException("Certificate not found");
      const certificate = await tx.certificate.findFirstOrThrow({
        where: { id: certificateId, laboratoryId },
        select: CLIENT_EMAIL_CERTIFICATE_SELECT,
      });
      const customer = this.sendable(certificate);
      await this.queueNow(tx, laboratoryId, customer.id, certificate);
      await tx.auditLog.create({
        data: {
          laboratoryId,
          actorUserId: userId,
          action: "clientEmail.send",
          entityType: "Certificate",
          entityId: certificateId,
        },
      });
    });
    this.queue.kick();
    return this.statuses(laboratoryId, [certificateId]);
  }

  private sendable(certificate: ClientEmailCertificateRow) {
    const customer = clientOf(certificate);
    const blocked = clientBlock(customer) ?? certificateBlock(certificate);
    if (blocked || !customer) throw new BadRequestException(blocked ?? "No client is recorded for this item.");
    return customer;
  }

  private async queueNow(
    tx: Prisma.TransactionClient,
    laboratoryId: string,
    customerId: string,
    certificate: ClientEmailCertificateRow,
  ): Promise<void> {
    const kind = isDispatched(certificate) ? ClientEmailKind.DISPATCHED : ClientEmailKind.READY;
    const now = new Date();
    const earlier = await tx.clientEmail.findMany({
      where: { laboratoryId, kind, certificates: { some: { certificateId: certificate.id } } },
      select: { id: true, status: true, manual: true, sentAt: true, createdAt: true },
    });
    if (earlier.some((e) => e.status === ClientEmailStatus.SENDING)) {
      throw new ConflictException("This e-mail is being sent right now.");
    }
    const waiting = earlier.find((e) => e.status === ClientEmailStatus.PENDING);
    if (waiting) {
      // Already on its way (perhaps with other certificates): send that one
      // now rather than a second message.
      await tx.clientEmail.updateMany({
        where: { id: waiting.id, status: ClientEmailStatus.PENDING },
        data: { nextAttemptAt: now },
      });
      return;
    }
    if (earlier.some((e) => e.sentAt && e.sentAt.getTime() > now.getTime() - RESEND_PAUSE_MS)) {
      throw new ConflictException("This e-mail was sent a few minutes ago. Wait a little before sending it again.");
    }
    if (earlier.filter((e) => e.manual && e.createdAt.getTime() > now.getTime() - 24 * HOUR_MS).length >= MAX_MANUAL_PER_DAY) {
      throw new ConflictException("This e-mail was already sent several times today. Check the client's address, or call them.");
    }
    await tx.clientEmail.create({
      data: {
        laboratoryId,
        customerId,
        kind,
        manual: true,
        nextAttemptAt: now,
        certificates: { create: { laboratoryId, certificateId: certificate.id } },
      },
    });
  }
}
