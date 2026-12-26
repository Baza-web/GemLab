import { Module } from "@nestjs/common";
import { CertificateModule } from "../certificate/certificate.module";
import { CertificateStyleModule } from "../certificate-style/certificate-style.module";
import { DocumentModule } from "../document/document.module";
import { LaboratoryModule } from "../laboratory/laboratory.module";
import { BackupQueueModule } from "./backup-queue.module";
import { CertificateBackupProcessor } from "./certificate-backup.processor";
import { CertificateBackupService } from "./certificate-backup.service";
import { CertificateBackupWorker } from "./certificate-backup.worker";
import { CertificatePdfRenderer } from "./certificate-pdf-renderer.service";
import { DriveBackupController, DriveOAuthCallbackController } from "./drive-backup.controller";
import { DriveConnectionService } from "./drive-connection.service";
import { GoogleDriveClient } from "./google-drive.client";
import { RenderTokenGuard } from "./render-token.guard";
import { RenderTokenService } from "./render-token.service";
import { RenderController } from "./render.controller";

/**
 * Automatic Google Drive backup of every issued certificate, per
 * laboratory (docs/drive-backup.md).
 *
 * `CertificateModule` only depends on `BackupQueueModule` (to queue a row
 * after issuing); this module depends on `CertificateModule` (to read the
 * preview data it renders) — one direction each, no cycle.
 */
@Module({
  imports: [BackupQueueModule, CertificateModule, CertificateStyleModule, DocumentModule, LaboratoryModule],
  controllers: [DriveBackupController, DriveOAuthCallbackController, RenderController],
  providers: [
    GoogleDriveClient,
    DriveConnectionService,
    RenderTokenService,
    RenderTokenGuard,
    CertificatePdfRenderer,
    CertificateBackupProcessor,
    CertificateBackupService,
    CertificateBackupWorker,
  ],
})
export class DriveBackupModule {}
