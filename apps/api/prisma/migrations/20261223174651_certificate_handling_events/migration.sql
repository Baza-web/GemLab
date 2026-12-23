-- CreateEnum
CREATE TYPE "CertificateHandlingEventType" AS ENUM ('CHECKED', 'DISPATCHED', 'PROBLEM_REPORTED');

-- CreateTable
CREATE TABLE "certificate_handling_events" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "userId" TEXT,
    "type" "CertificateHandlingEventType" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_handling_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "certificate_handling_events_laboratoryId_idx" ON "certificate_handling_events"("laboratoryId");

-- CreateIndex
CREATE INDEX "certificate_handling_events_certificateId_createdAt_idx" ON "certificate_handling_events"("certificateId", "createdAt");

-- AddForeignKey
ALTER TABLE "certificate_handling_events" ADD CONSTRAINT "certificate_handling_events_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_handling_events" ADD CONSTRAINT "certificate_handling_events_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_handling_events" ADD CONSTRAINT "certificate_handling_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

