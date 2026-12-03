-- CreateEnum
CREATE TYPE "CertificateType" AS ENUM ('GEMSTONE_IDENTIFICATION', 'DIAMOND_GRADING', 'COLORED_STONE_ORIGIN', 'JEWELLERY_APPRAISAL', 'PEARL_IDENTIFICATION');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ISSUED', 'AMENDED', 'SUPERSEDED', 'REVOKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VerificationLookupType" AS ENUM ('CERTIFICATE_NUMBER', 'QR_CODE');

-- AlterTable
ALTER TABLE "laboratories" ADD COLUMN     "certificateSequence" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "certificates" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "certificateNumber" TEXT,
    "type" "CertificateType" NOT NULL,
    "status" "CertificateStatus" NOT NULL DEFAULT 'DRAFT',
    "gemstoneId" TEXT,
    "jewelleryItemId" TEXT,
    "data" JSONB NOT NULL,
    "issuedAt" TIMESTAMP(3),
    "issuedByUserId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_identifiers" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "qrCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qr_identifiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_events" (
    "id" TEXT NOT NULL,
    "lookupType" "VerificationLookupType" NOT NULL,
    "queryValue" TEXT NOT NULL,
    "resultStatus" TEXT NOT NULL,
    "certificateId" TEXT,
    "ipHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "certificates_certificateNumber_key" ON "certificates"("certificateNumber");

-- CreateIndex
CREATE INDEX "certificates_laboratoryId_idx" ON "certificates"("laboratoryId");

-- CreateIndex
CREATE INDEX "certificates_gemstoneId_idx" ON "certificates"("gemstoneId");

-- CreateIndex
CREATE INDEX "certificates_jewelleryItemId_idx" ON "certificates"("jewelleryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "qr_identifiers_certificateId_key" ON "qr_identifiers"("certificateId");

-- CreateIndex
CREATE UNIQUE INDEX "qr_identifiers_qrCode_key" ON "qr_identifiers"("qrCode");

-- CreateIndex
CREATE INDEX "verification_events_certificateId_idx" ON "verification_events"("certificateId");

-- CreateIndex
CREATE INDEX "verification_events_createdAt_idx" ON "verification_events"("createdAt");

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_gemstoneId_fkey" FOREIGN KEY ("gemstoneId") REFERENCES "gemstones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_jewelleryItemId_fkey" FOREIGN KEY ("jewelleryItemId") REFERENCES "jewellery_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_issuedByUserId_fkey" FOREIGN KEY ("issuedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_identifiers" ADD CONSTRAINT "qr_identifiers_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
