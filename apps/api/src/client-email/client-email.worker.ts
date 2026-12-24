import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ClientEmailStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ClientEmailConfig } from "./client-email.config";
import { ClientEmailQueueService } from "./client-email-queue.service";
import { ClaimedEmail, ClientEmailProcessor, MAX_EMAIL_ATTEMPTS } from "./client-email.processor";

/** Far above the 15 seconds one message may take: a row still SENDING after
 * this was abandoned by a process that stopped. */
export const LOCK_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_PER_TICK = 100;
/** The e-mail service accepts a few requests per second. */
const PAUSE_BETWEEN_MS = 600;

/** Sends due messages, one at a time. Same design as CertificateBackupWorker:
 * all state is in the database, rows are claimed with `FOR UPDATE SKIP
 * LOCKED`, and overlapping calls share the pass that is running. */
@Injectable()
export class ClientEmailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ClientEmailWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private rerunRequested = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ClientEmailConfig,
    private readonly queue: ClientEmailQueueService,
    private readonly processor: ClientEmailProcessor,
  ) {}

  onModuleInit(): void {
    this.queue.registerKickListener(() => this.kick());
    if (!this.config.workerEnabled) return;
    this.timer = setInterval(() => void this.safeTick(), this.config.workerPollMs);
    this.timer.unref();
    if (this.config.isConfigured()) {
      this.logger.log(`Client e-mail worker started (every ${Math.round(this.config.workerPollMs / 1000)}s)`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
  }

  /** A no-op while the scheduled worker is off (tests call `runOnce`). */
  kick(): void {
    if (!this.config.workerEnabled || this.stopped) return;
    setImmediate(() => void this.safeTick());
  }

  private async safeTick(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(`Client e-mail worker failed: ${error instanceof Error ? error.name : "unknown error"}`);
    }
  }

  runOnce(): Promise<number> {
    if (this.running) {
      this.rerunRequested = true;
      return this.running;
    }
    this.running = this.pass().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass(): Promise<number> {
    if (!this.config.isConfigured()) return 0;
    let processed = 0;
    do {
      this.rerunRequested = false;
      await this.reclaimStuck();
      while (!this.stopped && processed < MAX_PER_TICK) {
        const claim = await this.claim();
        if (!claim) break;
        if (processed > 0 && this.config.workerEnabled) {
          await new Promise((resolve) => setTimeout(resolve, PAUSE_BETWEEN_MS));
        }
        await this.processor.process(claim);
        processed++;
      }
    } while (this.rerunRequested && !this.stopped && processed < MAX_PER_TICK);
    return processed;
  }

  private async claim(): Promise<ClaimedEmail | null> {
    const now = new Date();
    const rows = await this.prisma.$queryRaw<ClaimedEmail[]>`
      UPDATE "client_emails" AS e
         SET "status" = 'SENDING'::"ClientEmailStatus", "lockedAt" = ${now}, "updatedAt" = ${now}
       WHERE e."id" = (
               SELECT q."id" FROM "client_emails" AS q
                WHERE q."status" = 'PENDING'::"ClientEmailStatus" AND q."nextAttemptAt" <= ${now}
                ORDER BY q."nextAttemptAt" ASC
                LIMIT 1
                  FOR UPDATE SKIP LOCKED
             )
      RETURNING e."id", e."lockedAt"
    `;
    return rows[0] ?? null;
  }

  private async reclaimStuck(): Promise<void> {
    const stuck = {
      status: ClientEmailStatus.SENDING,
      lockedAt: { lt: new Date(Date.now() - LOCK_TIMEOUT_MS) },
    };
    await this.prisma.clientEmail.updateMany({
      where: { ...stuck, attempts: { gte: MAX_EMAIL_ATTEMPTS - 1 } },
      data: {
        status: ClientEmailStatus.FAILED,
        attempts: { increment: 1 },
        lockedAt: null,
        nextAttemptAt: null,
        lastError: "Sending was interrupted repeatedly.",
      },
    });
    await this.prisma.clientEmail.updateMany({
      where: stuck,
      data: {
        status: ClientEmailStatus.PENDING,
        attempts: { increment: 1 },
        lockedAt: null,
        nextAttemptAt: new Date(),
        lastError: "Sending was interrupted (the server restarted). Trying again.",
      },
    });
  }
}
