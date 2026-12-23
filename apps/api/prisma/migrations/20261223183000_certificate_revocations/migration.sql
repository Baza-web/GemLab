-- CreateEnum
CREATE TYPE "CertificateRevocationReasonCategory" AS ENUM ('ISSUED_IN_ERROR', 'DETAILS_INCORRECT', 'STONE_ALTERED', 'SUSPECTED_FRAUD', 'OTHER');

-- CreateTable
CREATE TABLE "certificate_revocations" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "revokedByUserId" TEXT,
    "reasonCategory" "CertificateRevocationReasonCategory" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_revocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "certificate_revocations_certificateId_key" ON "certificate_revocations"("certificateId");

-- CreateIndex
CREATE INDEX "certificate_revocations_laboratoryId_idx" ON "certificate_revocations"("laboratoryId");

-- AddForeignKey
ALTER TABLE "certificate_revocations" ADD CONSTRAINT "certificate_revocations_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_revocations" ADD CONSTRAINT "certificate_revocations_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_revocations" ADD CONSTRAINT "certificate_revocations_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

