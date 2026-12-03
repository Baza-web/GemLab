-- CreateTable
CREATE TABLE "testing_methods" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "testing_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "testing_method_versions" (
    "id" TEXT NOT NULL,
    "testingMethodId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "description" TEXT,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "testing_method_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "examinations" (
    "id" TEXT NOT NULL,
    "laboratoryId" TEXT NOT NULL,
    "gemstoneId" TEXT,
    "jewelleryItemId" TEXT,
    "testingMethodVersionId" TEXT NOT NULL,
    "examinerUserId" TEXT,
    "findingsSummary" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "examinations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "measurements" (
    "id" TEXT NOT NULL,
    "examinationId" TEXT NOT NULL,
    "parameterName" TEXT NOT NULL,
    "rawValue" TEXT NOT NULL,
    "unit" TEXT,
    "derivedValue" TEXT,
    "calculationMethod" TEXT,
    "supersedesId" TEXT,
    "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "measurements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "testing_methods_laboratoryId_idx" ON "testing_methods"("laboratoryId");

-- CreateIndex
CREATE UNIQUE INDEX "testing_methods_laboratoryId_code_key" ON "testing_methods"("laboratoryId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "testing_method_versions_testingMethodId_versionNumber_key" ON "testing_method_versions"("testingMethodId", "versionNumber");

-- CreateIndex
CREATE INDEX "examinations_laboratoryId_idx" ON "examinations"("laboratoryId");

-- CreateIndex
CREATE INDEX "examinations_gemstoneId_idx" ON "examinations"("gemstoneId");

-- CreateIndex
CREATE INDEX "examinations_jewelleryItemId_idx" ON "examinations"("jewelleryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "measurements_supersedesId_key" ON "measurements"("supersedesId");

-- CreateIndex
CREATE INDEX "measurements_examinationId_idx" ON "measurements"("examinationId");

-- AddForeignKey
ALTER TABLE "testing_methods" ADD CONSTRAINT "testing_methods_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "testing_method_versions" ADD CONSTRAINT "testing_method_versions_testingMethodId_fkey" FOREIGN KEY ("testingMethodId") REFERENCES "testing_methods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_laboratoryId_fkey" FOREIGN KEY ("laboratoryId") REFERENCES "laboratories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_gemstoneId_fkey" FOREIGN KEY ("gemstoneId") REFERENCES "gemstones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_jewelleryItemId_fkey" FOREIGN KEY ("jewelleryItemId") REFERENCES "jewellery_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_testingMethodVersionId_fkey" FOREIGN KEY ("testingMethodVersionId") REFERENCES "testing_method_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_examinerUserId_fkey" FOREIGN KEY ("examinerUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "examinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "measurements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
