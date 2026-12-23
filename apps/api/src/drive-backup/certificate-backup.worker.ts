import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { CertificateBackupStatus, DriveConnectionStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { MAX_BACKUP_ATTEMPTS } from "./backup-backoff";
import { BackupQueueService } from "./backup-queue.service";
import { CertificateBackupProcessor, ClaimedBackup } from "./certificate-backup.processor";
import { DriveBackupConfig } from "./drive-backup.config";
import { DriveConnectionService } from "./drive-connection.service";

/** A row IN_PROGRESS for longer than this was abandoned (the process that
 * claimed it died or was restarted) and is taken back. Comfortably above
 * the worst-case duration of one backup. */
export const LOCK_TIMEOUT_MS = 15 * 60 * 1000;

const CLAIM_BATCH = 5;
const MAX_PER_TICK = 100;
/** How many never-queued certificates one pass adds to the queue. A larger
 * backlog (a laboratory connecting Drive for the first time) is worked
 * through over the following passes. */
const MISSING_BATCH = 200;

/**
 * The scheduled worker behind the backup outbox.
 *
 * State lives in the database, not in this process: each tick it
 *  1. takes back rows stuck IN_PROGRESS (crash/restart),
 *  2. queues issued certificates that have no row at all (issued before
 *     Drive was connected, while it was disconnected, or just before a
 *     crash) for laboratories whose connection is ACTIVE,
 *  3. re-queues DONE rows whose certificate status has since changed, so
 *     the JSON in Drive stays true after a revoke / supersede / reissue,
 *  4. claims due rows with `FOR UPDATE SKIP LOCKED` — safe with several
 *     API processes running — and processes them one at a time.
 *
 * Only rows of laboratories with an ACTIVE connection are claimable, so a
 * laboratory that needs to reconnect simply waits without burning attempts.
 */
@Injectable()
export class CertificateBackupWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CertificateBackupWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private rerunRequested = false;
  private stopped = false;
  private ticks = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: DriveBackupConfig,
    private readonly queue: BackupQueueService,
    private readonly connections: DriveConnectionService,
    private readonly processor: CertificateBackupProcessor,
  ) {}

  onModuleInit(): void {
    this.queue.registerKickListener(() => this.kick());
    if (!this.config.workerEnabled) {
      return;
    }
    this.timer = setInterval(() => void this.safeTick(), this.config.workerPollMs);
    // Never keep the process alive just for the poll.
    this.timer.unref();
    if (this.config.isConfigured()) {
      this.logger.log(`Drive backup worker started (every ${Math.round(this.config.workerPollMs / 1000)}s)`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.running?.catch(() => undefined);
  }

  /** Something was just queued: run soon instead of waiting for the poll.
   * A no-op when the scheduled worker is disabled (tests call `runOnce`). */
  kick(): void {
    if (!this.config.workerEnabled || this.stopped) {
      return;
    }
    setImmediate(() => void this.safeTick());
  }

  private async safeTick(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(`Drive backup worker tick failed: ${error instanceof Error ? error.name : "unknown error"}`);
    }
  }

  /**
   * One full pass. Returns how many rows were processed. Overlapping calls
   * share the pass that is already running and ask it to go round once
   * more, so nothing queued during a pass waits for the next poll.
   */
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
    if (!this.config.isConfigured()) {
      return 0;
    }
    let processed = 0;
    do {
      this.rerunRequested = false;
      await this.reclaimStuck();
      await this.queueMissing();
      await this.requeueStatusChanges();
      if (this.ticks++ % 240 === 0) {
        await this.connections.sweepExpiredStates().catch(() => undefined);
      }

      while (!this.stopped && processed < MAX_PER_TICK) {
        const claimed = await this.claim(CLAIM_BATCH);
        if (claimed.length === 0) {
          break;
        }
        for (const claim of claimed) {
          await this.processor.process(claim);
          processed++;
        }
      }
    } while (this.rerunRequested && !this.stopped && processed < MAX_PER_TICK);
    return processed;
  }

  /**
   * Claims due rows atomically. `FOR UPDATE ... SKIP LOCKED` means a row
   * another worker is in the middle of claiming is skipped, not waited
   * for, so two workers never take the same row. The join restricts the
   * claim to laboratories whose connection is ACTIVE. Parameterised — no
   * value here comes from a request.
   */
  private claim(limit: number): Promise<ClaimedBackup[]> {
    const now = new Date();
    return this.prisma.$queryRaw<ClaimedBackup[]>`
      UPDATE "certificate_backups" AS b
         SET "status" = 'IN_PROGRESS'::"CertificateBackupStatus",
             "lockedAt" = ${now},
             "updatedAt" = ${now}
       WHERE b."id" IN (
               SELECT q."id"
                 FROM "certificate_backups" AS q
                 JOIN "drive_connections" AS c
                   ON c."laboratoryId" = q."laboratoryId"
                  AND c."status" = 'ACTIVE'::"DriveConnectionStatus"
                WHERE q."status" IN ('PENDING'::"CertificateBackupStatus", 'FAILED'::"CertificateBackupStatus")
                  AND q."nextAttemptAt" IS NOT NULL
                  AND q."nextAttemptAt" <= ${now}
                ORDER BY q."nextAttemptAt" ASC
                LIMIT ${limit}
                  FOR UPDATE OF q SKIP LOCKED
             )
      RETURNING b."id", b."laboratoryId", b."certificateId", b."lockedAt"
    `;
  }

  /** Rows left IN_PROGRESS by a process that is gone. Counted as an
   * attempt (so a backup that keeps killing the worker cannot loop
   * forever), then retried — or stopped once attempts are used up. */
  private async reclaimStuck(): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - LOCK_TIMEOUT_MS);
    const stuck = { status: CertificateBackupStatus.IN_PROGRESS, lockedAt: { lt: cutoff } };

    await this.prisma.certificateBackup.updateMany({
      where: { ...stuck, attempts: { gte: MAX_BACKUP_ATTEMPTS - 1 } },
      data: {
        status: CertificateBackupStatus.FAILED,
        attempts: { increment: 1 },
        lockedAt: null,
        nextAttemptAt: null,
        lastError: "The backup was interrupted repeatedly and has stopped — press Retry to try again.",
      },
    });
    await this.prisma.certificateBackup.updateMany({
      where: stuck,
      data: {
        status: CertificateBackupStatus.PENDING,
        attempts: { increment: 1 },
        lockedAt: null,
        nextAttemptAt: now,
        lastError: "The previous attempt was interrupted (the server restarted). Trying again.",
      },
    });
  }

  /** Every issued certificate must end up in Drive without anyone pressing
   * a button: any that has no backup row yet is queued as soon as its own
   * laboratory has an ACTIVE connection. Laboratories without one are left
   * alone, and a row that already exists (including FAILED, which waits
   * for a person) is never touched. `skipDuplicates` covers a certificate
   * being queued by `enqueueAfterIssue` at the same moment. */
  private async queueMissing(): Promise<void> {
    const missing = await this.prisma.certificate.findMany({
      where: {
        certificateNumber: { not: null },
        backup: { is: null },
        laboratory: { driveConnection: { is: { status: DriveConnectionStatus.ACTIVE } } },
      },
      orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
      take: MISSING_BATCH,
      select: { id: true, laboratoryId: true },
    });
    if (missing.length === 0) {
      return;
    }
    await this.prisma.certificateBackup.createMany({
      data: missing.map((certificate) => ({ certificateId: certificate.id, laboratoryId: certificate.laboratoryId })),
      skipDuplicates: true,
    });
  }

  /** A certificate that was backed up and has since been revoked,
   * superseded, amended or cancelled: the JSON in Drive now states a
   * status that is no longer true, so back it up again. Driven by the
   * data, not by a hook, so it holds no matter which code path (now or in
   * a later phase) changes the status. */
  private async requeueStatusChanges(): Promise<void> {
    const now = new Date();
    await this.prisma.$executeRaw`
      UPDATE "certificate_backups" AS b
         SET "status" = 'PENDING'::"CertificateBackupStatus",
             "attempts" = 0,
             "nextAttemptAt" = ${now},
             "lastError" = NULL,
             "requestedAt" = ${now},
             "updatedAt" = ${now}
        FROM "certificates" AS c
       WHERE c."id" = b."certificateId"
         AND b."status" = 'DONE'::"CertificateBackupStatus"
         AND b."certificateStatus" IS DISTINCT FROM c."status"
    `;
  }
}
