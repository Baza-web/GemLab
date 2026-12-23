-- CreateEnum
CREATE TYPE "DriveConnectionStatus" AS ENUM ('ACTIVE', 'NEEDS_RECONNECT', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "CertificateBackupStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE', 'FAILED', 'NEEDS_RECONNECT');

-- CreateTable
CREATE TABLE "drive_connections" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "status" "DriveConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "googleAccountEmail" TEXT NOT NULL,
    "googleAccountSubject" TEXT,
    "encryptedRefreshToken" TEXT,
    "grantedScopes" TEXT NOT NULL,
    "rootFolderId" TEXT,
    "yearFolderIds" JSONB NOT NULL DEFAULT '{}',
    "lastError" TEXT,
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connectedByUserId" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drive_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drive_oauth_states" (
    "id" TEXT NOT NULL,
    "nonceHash" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drive_oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_backups" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "status" "CertificateBackupStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "warning" TEXT,
    "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "driveFolderId" TEXT,
    "drivePhotosFolderId" TEXT,
    "files" JSONB NOT NULL DEFAULT '[]',
    "certificateStatus" "CertificateStatus",
    "statusHistory" JSONB NOT NULL DEFAULT '[]',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastBackedUpAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certificate_backups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "drive_connections_laboratoryId_key" ON "drive_connections"("laboratoryId");

-- CreateIndex
CREATE UNIQUE INDEX "drive_oauth_states_nonceHash_key" ON "drive_oauth_states"("nonceHash");

-- CreateIndex
CREATE INDEX "drive_oauth_states_laboratoryId_idx" ON "drive_oauth_states"("laboratoryId");

-- CreateIndex
CREATE INDEX "drive_oauth_states_expiresAt_idx" ON "drive_oauth_states"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_backups_certificateId_key" ON "certificate_backups"("certificateId");

-- CreateIndex
CREATE INDEX "certificate_backups_status_nextAttemptAt_idx" ON "certificate_backups"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "certificate_backups_laboratoryId_status_idx" ON "certificate_backups"("laboratoryId", "status");

-- AddForeignKey
ALTER TABLE "drive_connections" ADD CONSTRAINT "drive_connections_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drive_connections" ADD CONSTRAINT "drive_connections_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drive_oauth_states" ADD CONSTRAINT "drive_oauth_states_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drive_oauth_states" ADD CONSTRAINT "drive_oauth_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_backups" ADD CONSTRAINT "certificate_backups_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_backups" ADD CONSTRAINT "certificate_backups_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

