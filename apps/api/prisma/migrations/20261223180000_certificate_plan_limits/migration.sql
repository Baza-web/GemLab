-- AlterTable
ALTER TABLE "plans" ADD COLUMN     "maxCertificatesPerMonth" INTEGER,
ALTER COLUMN "priceMonthly" DROP NOT NULL;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "agreedCertificatesPerMonth" INTEGER;

-- CreateIndex
CREATE INDEX "certificates_laboratoryId_issuedAt_idx" ON "certificates"("laboratoryId", "issuedAt");


-- The four plans are reference data: issuing a certificate reads them, so a
-- database must hold them even when the demo seed was never run. An existing
-- plan row keeps its id, name, price and limits; only the new allowance is
-- filled in. Starting figures only: the platform admin edits them.
INSERT INTO "plans" ("id", "tier", "name", "priceMonthly", "maxUsers", "maxBranches", "maxCertificatesPerMonth", "updatedAt") VALUES
  ('plan_starter',      'STARTER',      'Starter',      NULL,   5,    1,    25,   CURRENT_TIMESTAMP),
  ('plan_professional', 'PROFESSIONAL', 'Professional', 199.00, 20,   3,    150,  CURRENT_TIMESTAMP),
  ('plan_business',     'BUSINESS',     'Business',     499.00, 100,  10,   500,  CURRENT_TIMESTAMP),
  ('plan_enterprise',   'ENTERPRISE',   'Enterprise',   NULL,   NULL, NULL, NULL, CURRENT_TIMESTAMP)
ON CONFLICT ("tier") DO UPDATE SET "maxCertificatesPerMonth" = EXCLUDED."maxCertificatesPerMonth";

-- 0.00 was a stand-in for "no price set", not a free plan.
UPDATE "plans" SET "priceMonthly" = NULL WHERE "priceMonthly" = 0 AND "tier" IN ('STARTER', 'ENTERPRISE');
