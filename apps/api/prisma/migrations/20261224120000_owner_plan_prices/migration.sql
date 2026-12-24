-- The prices the owner approved on 24 Dec 2026. Only the draft figures from
-- 20261223180000 are replaced: a price the platform admin has already set
-- stays as it is.
UPDATE "plans" SET "priceMonthly" = 39.00,  "updatedAt" = CURRENT_TIMESTAMP WHERE "tier" = 'STARTER'      AND "priceMonthly" IS NULL  AND "currency" = 'USD';
UPDATE "plans" SET "priceMonthly" = 99.00,  "updatedAt" = CURRENT_TIMESTAMP WHERE "tier" = 'PROFESSIONAL' AND "priceMonthly" = 199.00 AND "currency" = 'USD';
UPDATE "plans" SET "priceMonthly" = 199.00, "updatedAt" = CURRENT_TIMESTAMP WHERE "tier" = 'BUSINESS'     AND "priceMonthly" = 499.00 AND "currency" = 'USD';
