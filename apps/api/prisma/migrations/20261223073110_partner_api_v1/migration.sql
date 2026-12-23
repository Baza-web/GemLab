-- CreateEnum
CREATE TYPE "PartnerSubmissionStatus" AS ENUM ('REQUESTED', 'RECEIVED', 'CERTIFIED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PartnerSubmissionItemKind" AS ENUM ('GEMSTONE', 'JEWELLERY');

-- CreateTable
CREATE TABLE "partner_submissions" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "partnerCredentialId" TEXT NOT NULL,
    "externalReference" TEXT NOT NULL,
    "itemKind" "PartnerSubmissionItemKind" NOT NULL,
    "requestedCertificateType" "CertificateType" NOT NULL,
    "description" TEXT NOT NULL,
    "declared" JSONB NOT NULL DEFAULT '{}',
    "notes" TEXT,
    "status" "PartnerSubmissionStatus" NOT NULL DEFAULT 'REQUESTED',
    "rejectionReason" TEXT,
    "sampleId" TEXT,
    "certificateSnapshot" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partner_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "partner_submissions_sampleId_key" ON "partner_submissions"("sampleId");

-- CreateIndex
CREATE INDEX "partner_submissions_laboratoryId_updatedAt_id_idx" ON "partner_submissions"("laboratoryId", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "partner_submissions_laboratoryId_status_createdAt_idx" ON "partner_submissions"("laboratoryId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "partner_submissions_laboratoryId_externalReference_idx" ON "partner_submissions"("laboratoryId", "externalReference");

-- CreateIndex
CREATE INDEX "partner_submissions_partnerCredentialId_idx" ON "partner_submissions"("partnerCredentialId");

-- AddForeignKey
ALTER TABLE "partner_submissions" ADD CONSTRAINT "partner_submissions_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_submissions" ADD CONSTRAINT "partner_submissions_partnerCredentialId_fkey" FOREIGN KEY ("partnerCredentialId") REFERENCES "partner_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_submissions" ADD CONSTRAINT "partner_submissions_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "samples"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- At most one OPEN request per (laboratory, externalReference). Written by
-- hand: Prisma's schema language cannot express a partial index. This is
-- what makes `POST /api/v1/partner/submissions` idempotent under a race —
-- two concurrent creates for the same reference cannot both insert; the
-- loser gets a unique violation and returns the winner's row instead.
-- REJECTED / CANCELLED / CERTIFIED rows are outside the predicate, so the
-- same reference can be requested again once the earlier request is closed.
CREATE UNIQUE INDEX "partner_submissions_open_external_reference_key"
  ON "partner_submissions"("laboratoryId", "externalReference")
  WHERE "status" IN ('REQUESTED', 'RECEIVED');
