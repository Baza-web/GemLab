import { Module } from "@nestjs/common";
import { BackupQueueService } from "./backup-queue.service";
import { DriveBackupConfig } from "./drive-backup.config";

/** The part of the Drive backup feature other modules may depend on:
 * "please back this certificate up". See BackupQueueService. */
@Module({
  providers: [DriveBackupConfig, BackupQueueService],
  exports: [DriveBackupConfig, BackupQueueService],
})
export class BackupQueueModule {}
