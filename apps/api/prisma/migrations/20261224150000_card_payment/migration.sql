-- Card payment (docs/billing.md). Postgres 16; the new values are not used here.

ALTER TYPE "SubscriptionStatus" ADD VALUE 'INCOMPLETE';
ALTER TYPE "SubscriptionStatus" ADD VALUE 'TRIALING';

-- AlterTable
ALTER TABLE "certificates" ADD COLUMN     "fromPack" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "laboratories" ADD COLUMN     "signedUpOnline" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "arrangedByHand" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cardPriceMonthly" DECIMAL(12,2),
ADD COLUMN     "packCertificatesLeft" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "starterPackPaidAt" TIMESTAMP(3),
ADD COLUMN     "starterPackSessionId" TEXT,
ADD COLUMN     "stripeCustomerId" TEXT,
ADD COLUMN     "stripeSubscriptionId" TEXT,
ADD COLUMN     "trialEndsAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_stripeCustomerId_key" ON "subscriptions"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_stripeSubscriptionId_key" ON "subscriptions"("stripeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_starterPackSessionId_key" ON "subscriptions"("starterPackSessionId");

