-- AlterEnum
ALTER TYPE "DocumentCategory" ADD VALUE 'SIGNATURE';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "attachedAsSignatureForLaboratoryId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "documents_attachedAsSignatureForLaboratoryId_key" ON "documents"("attachedAsSignatureForLaboratoryId");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_attachedAsSignatureForLaboratoryId_fkey" FOREIGN KEY ("attachedAsSignatureForLaboratoryId") REFERENCES "laboratories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

