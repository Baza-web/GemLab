import { Injectable, Logger } from "@nestjs/common";
import { CertificateBackupStatus, DriveConnectionStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { DriveBackupConfig } from "./drive-backup.config";

/**
 * The write side of the backup outbox, deliberately tiny and dependency-
 * light so `CertificateModule` can import it without pulling in (or
 * forming a cycle with) the rest of the Drive backup module.
 *
 * `enqueueAfterIssue` is called once a certificate's issue transaction has
 * COMMITTED. It only inserts/updates one `CertificateBackup` row — no
 * Google call, no PDF, no storage read happens on the issuing request.
 * The scheduled worker does the real work later, from the database row,
 * so it survives a restart between the two.
 */
@Injectable()
export class BackupQueueService {
  private readonly logger = new Logger(BackupQueueService.name);
  private kickListener: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: DriveBackupConfig,
  ) {}

  /** The worker registers itself here so a fresh row is picked up straight
   * away instead of at the next poll. */
  registerKickListener(listener: () => void): void {
    this.kickListener = listener;
  }

  kick(): void {
    this.kickListener?.();
  }

  /**
   * Never throws and never rejects: a backup problem must not fail (or be
   * able to fail) issuing. Callers do not await it.
   *
   *  - feature not configured on this server  -> nothing happens;
   *  - laboratory never connected / disconnected -> nothing is queued; the
   *    certificate shows as "Not backed up" and is picked up by
   *    "Back up all missing" once a Drive is connected;
   *  - connection needs reconnecting -> the row is parked, and released
   *    automatically when the laboratory reconnects;
   *  - connection active -> PENDING, due now.
   */
  async enqueueAfterIssue(laboratoryId: string, certificateId: string): Promise<void> {
    try {
      if (!this.config.isConfigured()) {
        return;
      }
      const connection = await this.prisma.driveConnection.findUnique({
        where: { laboratoryId },
        select: { status: true },
      });
      if (!connection || connection.status === DriveConnectionStatus.DISCONNECTED) {
        return;
      }
      const parked = connection.status === DriveConnectionStatus.NEEDS_RECONNECT;
      await this.upsertRequest(laboratoryId, certificateId, parked);
      if (!parked) {
        this.kick();
      }
    } catch (error) {
      this.logger.warn(
        `Could not queue Drive backup for certificate ${certificateId}: ${error instanceof Error ? error.name : "unknown error"}`,
      );
    }
  }

  /** (Re)queues one certificate. `laboratoryId` is always the caller's
   * tenant; the certificate has already been checked to belong to it. */
  async upsertRequest(laboratoryId: string, certificateId: string, parked = false): Promise<void> {
    const now = new Date();
    const data = {
      status: parked ? CertificateBackupStatus.NEEDS_RECONNECT : CertificateBackupStatus.PENDING,
      attempts: 0,
      nextAttemptAt: parked ? null : now,
      lockedAt: null,
      lastError: parked ? "Google Drive needs to be reconnected before this certificate can be backed up." : null,
      requestedAt: now,
    };
    await this.prisma.certificateBackup.upsert({
      where: { certificateId },
      create: { laboratoryId, certificateId, ...data },
      update: data,
    });
  }
}
