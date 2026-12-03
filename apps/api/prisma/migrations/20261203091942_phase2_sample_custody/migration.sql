-- CreateEnum
CREATE TYPE "SampleStatus" AS ENUM ('REGISTERED', 'RECEIVED', 'TRANSFERRED', 'DISPATCHED', 'RETURNED');

-- CreateEnum
CREATE TYPE "ChainOfCustodyEventType" AS ENUM ('RECEIVED', 'TRANSFERRED', 'DISPATCHED', 'RETURNED');

-- AlterTable
ALTER TABLE "laboratories" ADD COLUMN     "sampleSequence" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "samples" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "sampleNumber" TEXT NOT NULL,
    "customerId" TEXT,
    "description" TEXT NOT NULL,
    "status" "SampleStatus" NOT NULL DEFAULT 'REGISTERED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chain_of_custody_events" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "sampleId" TEXT NOT NULL,
    "eventType" "ChainOfCustodyEventType" NOT NULL,
    "note" TEXT,
    "performedByUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chain_of_custody_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "samples_laboratoryId_idx" ON "samples"("laboratoryId");

-- CreateIndex
CREATE UNIQUE INDEX "samples_laboratoryId_sampleNumber_key" ON "samples"("laboratoryId", "sampleNumber");

-- CreateIndex
CREATE INDEX "chain_of_custody_events_laboratoryId_idx" ON "chain_of_custody_events"("laboratoryId");

-- CreateIndex
CREATE INDEX "chain_of_custody_events_sampleId_idx" ON "chain_of_custody_events"("sampleId");

-- AddForeignKey
ALTER TABLE "samples" ADD CONSTRAINT "samples_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "samples" ADD CONSTRAINT "samples_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chain_of_custody_events" ADD CONSTRAINT "chain_of_custody_events_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chain_of_custody_events" ADD CONSTRAINT "chain_of_custody_events_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "samples"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chain_of_custody_events" ADD CONSTRAINT "chain_of_custody_events_performedByUserId_fkey" FOREIGN KEY ("performedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
