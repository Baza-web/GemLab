-- Partner groups: certification requests are visible only to the partner
-- (group of keys) that created them, not to every key of the laboratory.
--
-- Both columns are added nullable, backfilled, then made NOT NULL, so the
-- migration applies to a database that already holds keys and requests.

-- AlterTable: every existing key becomes a group of its own.
ALTER TABLE "partner_credentials" ADD COLUMN "partnerGroupId" TEXT;
UPDATE "partner_credentials" SET "partnerGroupId" = "id";
ALTER TABLE "partner_credentials" ALTER COLUMN "partnerGroupId" SET NOT NULL;

-- AlterTable: every existing request takes the group of the key that sent it.
ALTER TABLE "partner_submissions" ADD COLUMN "partnerGroupId" TEXT;
UPDATE "partner_submissions" ps
   SET "partnerGroupId" = pc."partnerGroupId"
  FROM "partner_credentials" pc
 WHERE pc."id" = ps."partnerCredentialId";
ALTER TABLE "partner_submissions" ALTER COLUMN "partnerGroupId" SET NOT NULL;

-- DropIndex
DROP INDEX "partner_submissions_laboratoryId_updatedAt_id_idx";

-- CreateIndex
CREATE INDEX "partner_credentials_laboratoryId_partnerGroupId_idx" ON "partner_credentials"("laboratoryId", "partnerGroupId");

-- CreateIndex
CREATE INDEX "partner_submissions_laboratoryId_partnerGroupId_updatedAt_i_idx" ON "partner_submissions"("laboratoryId", "partnerGroupId", "updatedAt", "id");

-- "One open request per reference" is now per partner, not per laboratory:
-- two partners of one laboratory may use the same externalReference.
-- (Hand-written: Prisma's schema language cannot express a partial index.)
DROP INDEX "partner_submissions_open_external_reference_key";
CREATE UNIQUE INDEX "partner_submissions_open_external_reference_key"
  ON "partner_submissions"("laboratoryId", "partnerGroupId", "externalReference")
  WHERE "status" IN ('REQUESTED', 'RECEIVED');
