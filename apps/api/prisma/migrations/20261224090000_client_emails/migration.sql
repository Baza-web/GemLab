-- CreateEnum
CREATE TYPE "ClientEmailReadyTrigger" AS ENUM ('ISSUED', 'CHECKED');

-- CreateEnum
CREATE TYPE "ClientEmailAudience" AS ENUM ('TRADE', 'ALL');

-- CreateEnum
CREATE TYPE "ClientEmailKind" AS ENUM ('READY', 'DISPATCHED');

-- CreateEnum
CREATE TYPE "ClientEmailStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "certificateEmails" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "client_email_settings" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "audience" "ClientEmailAudience" NOT NULL DEFAULT 'TRADE',
    "readyTrigger" "ClientEmailReadyTrigger" NOT NULL DEFAULT 'CHECKED',
    "sendOnDispatch" BOOLEAN NOT NULL DEFAULT false,
    "replyToEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_email_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_emails" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" "ClientEmailKind" NOT NULL,
    "status" "ClientEmailStatus" NOT NULL DEFAULT 'PENDING',
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "toEmail" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_email_certificates" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "clientEmailId" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "autoKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_email_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_email_settings_laboratoryId_key" ON "client_email_settings"("laboratoryId");

-- CreateIndex
CREATE INDEX "client_emails_status_nextAttemptAt_idx" ON "client_emails"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "client_emails_laboratoryId_status_idx" ON "client_emails"("laboratoryId", "status");

-- CreateIndex
CREATE INDEX "client_emails_customerId_status_idx" ON "client_emails"("customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "client_email_certificates_autoKey_key" ON "client_email_certificates"("autoKey");

-- CreateIndex
CREATE INDEX "client_email_certificates_certificateId_idx" ON "client_email_certificates"("certificateId");

-- CreateIndex
CREATE INDEX "client_email_certificates_laboratoryId_idx" ON "client_email_certificates"("laboratoryId");

-- CreateIndex
CREATE UNIQUE INDEX "client_email_certificates_clientEmailId_certificateId_key" ON "client_email_certificates"("clientEmailId", "certificateId");

-- AddForeignKey
ALTER TABLE "client_email_settings" ADD CONSTRAINT "client_email_settings_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_emails" ADD CONSTRAINT "client_emails_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_emails" ADD CONSTRAINT "client_emails_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_email_certificates" ADD CONSTRAINT "client_email_certificates_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_email_certificates" ADD CONSTRAINT "client_email_certificates_clientEmailId_fkey" FOREIGN KEY ("clientEmailId") REFERENCES "client_emails"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_email_certificates" ADD CONSTRAINT "client_email_certificates_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

