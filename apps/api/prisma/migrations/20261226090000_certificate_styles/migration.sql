-- CreateEnum
CREATE TYPE "CertificateStyleStatus" AS ENUM ('REQUESTED', 'DRAFT', 'WAITING_FOR_LAB', 'APPROVED', 'RETIRED');

-- CreateEnum
CREATE TYPE "CertificateStyleFileKind" AS ENUM ('SAMPLE', 'ARTWORK', 'LOGO', 'IMAGE', 'PAGE');

-- AlterEnum
ALTER TYPE "DocumentCategory" ADD VALUE 'CERTIFICATE_STYLE';

-- CreateTable
CREATE TABLE "certificate_styles" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "certificateType" "CertificateType" NOT NULL,
    "notes" TEXT,
    "ownershipStatement" TEXT NOT NULL,
    "ownershipConfirmedAt" TIMESTAMP(3) NOT NULL,
    "ownershipConfirmedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certificate_styles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_style_versions" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "styleId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "CertificateStyleStatus" NOT NULL DEFAULT 'REQUESTED',
    "design" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "changeNote" TEXT,
    "sentAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certificate_style_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_style_files" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "styleId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "kind" "CertificateStyleFileKind" NOT NULL,
    "uploadedByPlatform" BOOLEAN NOT NULL DEFAULT false,
    "sourceFileId" TEXT,
    "pageNumber" INTEGER,
    "widthPx" INTEGER,
    "heightPx" INTEGER,
    "widthMm" DOUBLE PRECISION,
    "heightMm" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_style_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_style_uses" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "styleVersionId" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_style_uses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "certificate_styles_ownershipConfirmedByUserId_idx" ON "certificate_styles"("ownershipConfirmedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_styles_laboratoryId_name_key" ON "certificate_styles"("laboratoryId", "name");

-- CreateIndex
CREATE INDEX "certificate_style_versions_laboratoryId_status_idx" ON "certificate_style_versions"("laboratoryId", "status");

-- CreateIndex
CREATE INDEX "certificate_style_versions_status_updatedAt_idx" ON "certificate_style_versions"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "certificate_style_versions_decidedByUserId_idx" ON "certificate_style_versions"("decidedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_style_versions_styleId_version_key" ON "certificate_style_versions"("styleId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_style_files_documentId_key" ON "certificate_style_files"("documentId");

-- CreateIndex
CREATE INDEX "certificate_style_files_laboratoryId_idx" ON "certificate_style_files"("laboratoryId");

-- CreateIndex
CREATE INDEX "certificate_style_files_styleId_idx" ON "certificate_style_files"("styleId");

-- CreateIndex
CREATE INDEX "certificate_style_files_sourceFileId_idx" ON "certificate_style_files"("sourceFileId");

-- CreateIndex
CREATE INDEX "certificate_style_uses_laboratoryId_idx" ON "certificate_style_uses"("laboratoryId");

-- CreateIndex
CREATE INDEX "certificate_style_uses_styleVersionId_idx" ON "certificate_style_uses"("styleVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_style_uses_certificateId_styleVersionId_key" ON "certificate_style_uses"("certificateId", "styleVersionId");

-- AddForeignKey
ALTER TABLE "certificate_styles" ADD CONSTRAINT "certificate_styles_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_styles" ADD CONSTRAINT "certificate_styles_ownershipConfirmedByUserId_fkey" FOREIGN KEY ("ownershipConfirmedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_versions" ADD CONSTRAINT "certificate_style_versions_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_versions" ADD CONSTRAINT "certificate_style_versions_styleId_fkey" FOREIGN KEY ("styleId") REFERENCES "certificate_styles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_versions" ADD CONSTRAINT "certificate_style_versions_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_files" ADD CONSTRAINT "certificate_style_files_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_files" ADD CONSTRAINT "certificate_style_files_styleId_fkey" FOREIGN KEY ("styleId") REFERENCES "certificate_styles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_files" ADD CONSTRAINT "certificate_style_files_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_files" ADD CONSTRAINT "certificate_style_files_sourceFileId_fkey" FOREIGN KEY ("sourceFileId") REFERENCES "certificate_style_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_uses" ADD CONSTRAINT "certificate_style_uses_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_uses" ADD CONSTRAINT "certificate_style_uses_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_style_uses" ADD CONSTRAINT "certificate_style_uses_styleVersionId_fkey" FOREIGN KEY ("styleVersionId") REFERENCES "certificate_style_versions"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

