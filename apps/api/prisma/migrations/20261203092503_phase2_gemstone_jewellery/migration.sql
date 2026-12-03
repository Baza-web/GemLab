-- CreateEnum
CREATE TYPE "JewelleryItemType" AS ENUM ('RING', 'NECKLACE', 'BRACELET', 'EARRINGS', 'PENDANT', 'BROOCH', 'OTHER');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "attachedToGemstoneId" TEXT,
ADD COLUMN     "attachedToJewelleryItemId" TEXT;

-- AlterTable
ALTER TABLE "laboratories" ADD COLUMN     "gemstoneSequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "jewellerySequence" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "gemstones" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "sampleId" TEXT NOT NULL,
    "gemstoneNumber" TEXT NOT NULL,
    "species" TEXT NOT NULL,
    "variety" TEXT,
    "color" TEXT,
    "shape" TEXT,
    "weightCarats" DECIMAL(10,3),
    "dimensionsMm" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "isMatchedSet" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gemstones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jewellery_items" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "sampleId" TEXT NOT NULL,
    "jewelleryNumber" TEXT NOT NULL,
    "itemType" "JewelleryItemType" NOT NULL DEFAULT 'OTHER',
    "metalType" TEXT,
    "grossWeightGrams" DECIMAL(10,3),
    "gemstoneCount" INTEGER,
    "description" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jewellery_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gemstones_laboratoryId_idx" ON "gemstones"("laboratoryId");

-- CreateIndex
CREATE INDEX "gemstones_sampleId_idx" ON "gemstones"("sampleId");

-- CreateIndex
CREATE UNIQUE INDEX "gemstones_laboratoryId_gemstoneNumber_key" ON "gemstones"("laboratoryId", "gemstoneNumber");

-- CreateIndex
CREATE INDEX "jewellery_items_laboratoryId_idx" ON "jewellery_items"("laboratoryId");

-- CreateIndex
CREATE INDEX "jewellery_items_sampleId_idx" ON "jewellery_items"("sampleId");

-- CreateIndex
CREATE UNIQUE INDEX "jewellery_items_laboratoryId_jewelleryNumber_key" ON "jewellery_items"("laboratoryId", "jewelleryNumber");

-- CreateIndex
CREATE INDEX "documents_attachedToGemstoneId_idx" ON "documents"("attachedToGemstoneId");

-- CreateIndex
CREATE INDEX "documents_attachedToJewelleryItemId_idx" ON "documents"("attachedToJewelleryItemId");

-- AddForeignKey
ALTER TABLE "gemstones" ADD CONSTRAINT "gemstones_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gemstones" ADD CONSTRAINT "gemstones_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "samples"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jewellery_items" ADD CONSTRAINT "jewellery_items_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jewellery_items" ADD CONSTRAINT "jewellery_items_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "samples"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_attachedToGemstoneId_fkey" FOREIGN KEY ("attachedToGemstoneId") REFERENCES "gemstones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_attachedToJewelleryItemId_fkey" FOREIGN KEY ("attachedToJewelleryItemId") REFERENCES "jewellery_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
