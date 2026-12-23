import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { CertificateBackup, CertificateBackupStatus, DriveConnectionStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { BackupQueueService } from "./backup-queue.service";
import { CertificatePdfRenderer } from "./certificate-pdf-renderer.service";
import { DriveBackupConfig } from "./drive-backup.config";
import { DRIVE_BACKUP_MANAGE_PERMISSION } from "./drive-backup.constants";
import { DriveConnectionService, NOT_CONFIGURED_MESSAGE } from "./drive-connection.service";

const LIST_LIMIT = 300;

/** What a client may see of a backup row. No Drive file ids, no
 * checksums, nothing internal — the per-certificate folder link is built
 * here from the stored folder id. */
export interface CertificateBackupView {
  status: CertificateBackupStatus;
  attempts: number;
  lastError: string | null;
  warning: string | null;
  nextAttemptAt: Date | null;
  lastBackedUpAt: Date | null;
  fileCount: number;
  folderUrl: string | null;
}

function toView(backup: CertificateBackup): CertificateBackupView {
  return {
    status: backup.status,
    attempts: backup.attempts,
    lastError: backup.lastError,
    warning: backup.warning,
    nextAttemptAt: backup.nextAttemptAt,
    lastBackedUpAt: backup.lastBackedUpAt,
    fileCount: Array.isArray(backup.files) ? backup.files.length : 0,
    folderUrl: backup.driveFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(backup.driveFolderId)}`
      : null,
  };
}

/**
 * The staff-facing side of Drive backup: status, the per-certificate
 * list, "Retry" and "Back up all missing". Same tenant-scoping convention
 * as every business module (docs/tenant-isolation.md): `laboratoryId`
 * always comes from the authenticated JWT via the controller, every query
 * filters on it, and another laboratory's certificate id answers 404.
 */
@Injectable()
export class CertificateBackupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: DriveBackupConfig,
    private readonly connections: DriveConnectionService,
    private readonly queue: BackupQueueService,
    private readonly renderer: CertificatePdfRenderer,
  ) {}

  async getStatus(laboratoryId: string, permissions: string[]) {
    const configured = this.config.isConfigured();
    const [connection, summary] = await Promise.all([
      configured ? this.connections.getConnectionView(laboratoryId) : Promise.resolve(null),
      this.getSummary(laboratoryId),
    ]);
    return {
      configured,
      notConfiguredMessage: configured ? null : NOT_CONFIGURED_MESSAGE,
      connection,
      summary,
      /** Null when print-identical PDFs can be produced; otherwise the
       * reason every backup will say "PDF copy unavailable". */
      pdfUnavailableReason: this.renderer.unavailableReason(),
      canManage: permissions.includes(DRIVE_BACKUP_MANAGE_PERMISSION),
    };
  }

  private async getSummary(laboratoryId: string) {
    const [issued, grouped, partial] = await Promise.all([
      this.prisma.certificate.count({ where: { laboratoryId, certificateNumber: { not: null } } }),
      this.prisma.certificateBackup.groupBy({
        by: ["status"],
        where: { laboratoryId },
        _count: { _all: true },
      }),
      this.prisma.certificateBackup.count({
        where: { laboratoryId, status: CertificateBackupStatus.DONE, warning: { not: null } },
      }),
    ]);
    const count = (status: CertificateBackupStatus) =>
      grouped.find((row) => row.status === status)?._count._all ?? 0;

    const backedUp = count(CertificateBackupStatus.DONE);
    const failed = count(CertificateBackupStatus.FAILED);
    const needsReconnect = count(CertificateBackupStatus.NEEDS_RECONNECT);
    const waiting =
      count(CertificateBackupStatus.PENDING) + count(CertificateBackupStatus.IN_PROGRESS) + needsReconnect;
    const tracked = grouped.reduce((sum, row) => sum + row._count._all, 0);

    return {
      issued,
      backedUp,
      backedUpWithoutPdf: partial,
      waiting,
      needsReconnect,
      failed,
      /** Issued certificates nobody has asked to back up yet (issued
       * before Drive was connected) — what "Back up all missing" picks up. */
      notBackedUp: Math.max(0, issued - tracked),
    };
  }

  /** Issued certificates (newest first) with their backup state. A
   * certificate with no row yet has `backup: null`. */
  async listCertificates(laboratoryId: string) {
    const certificates = await this.prisma.certificate.findMany({
      where: { laboratoryId, certificateNumber: { not: null } },
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      take: LIST_LIMIT,
      select: {
        id: true,
        certificateNumber: true,
        type: true,
        status: true,
        issuedAt: true,
        backup: true,
      },
    });
    return {
      limit: LIST_LIMIT,
      certificates: certificates.map(({ backup, ...certificate }) => ({
        ...certificate,
        backup: backup ? toView(backup) : null,
      })),
    };
  }

  /** Per-row "Retry": queue this one certificate again, from attempt 0. */
  async retry(laboratoryId: string, certificateId: string) {
    await this.assertCanQueue(laboratoryId);

    const certificate = await this.prisma.certificate.findFirst({
      where: { id: certificateId, laboratoryId, certificateNumber: { not: null } },
      select: { id: true },
    });
    if (!certificate) {
      throw new NotFoundException("Certificate not found");
    }
    await this.queue.upsertRequest(laboratoryId, certificate.id);
    this.queue.kick();

    const backup = await this.prisma.certificateBackup.findUniqueOrThrow({ where: { certificateId: certificate.id } });
    return toView(backup);
  }

  /**
   * "Back up all missing": every issued certificate of this laboratory
   * that is not safely in Drive gets queued —
   *  - never queued (issued before Drive was connected),
   *  - failed (retry from attempt 0),
   *  - parked for reconnection.
   * Certificates already backed up or already waiting are left alone.
   */
  async backupAllMissing(laboratoryId: string): Promise<{ queued: number }> {
    await this.assertCanQueue(laboratoryId);
    const now = new Date();

    const untracked = await this.prisma.certificate.findMany({
      where: { laboratoryId, certificateNumber: { not: null }, backup: { is: null } },
      select: { id: true },
    });
    const created = await this.prisma.certificateBackup.createMany({
      data: untracked.map((certificate) => ({ laboratoryId, certificateId: certificate.id })),
      skipDuplicates: true,
    });
    const requeued = await this.prisma.certificateBackup.updateMany({
      where: {
        laboratoryId,
        status: { in: [CertificateBackupStatus.FAILED, CertificateBackupStatus.NEEDS_RECONNECT] },
      },
      data: {
        status: CertificateBackupStatus.PENDING,
        attempts: 0,
        nextAttemptAt: now,
        lockedAt: null,
        lastError: null,
        requestedAt: now,
      },
    });

    this.queue.kick();
    return { queued: created.count + requeued.count };
  }

  private async assertCanQueue(laboratoryId: string): Promise<void> {
    this.connections.assertConfigured();
    const connection = await this.prisma.driveConnection.findUnique({
      where: { laboratoryId },
      select: { status: true },
    });
    if (!connection || connection.status === DriveConnectionStatus.DISCONNECTED) {
      throw new ConflictException("Connect Google Drive before backing up certificates.");
    }
    if (connection.status === DriveConnectionStatus.NEEDS_RECONNECT) {
      throw new ConflictException("Google Drive access has expired. Reconnect Google Drive, then try again.");
    }
  }
}
