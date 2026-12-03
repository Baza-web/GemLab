/** Tenant lifecycle status, controlled by the Super Admin (master spec §4). */
export enum LaboratoryStatus {
  PENDING = "PENDING",
  ACTIVE = "ACTIVE",
  SUSPENDED = "SUSPENDED",
}

/** Subscription plan tiers (master spec §42). Limits/features/pricing are
 * configured data (Plan/PlanFeature tables), never hard-coded per tier. */
export enum PlanTier {
  STARTER = "STARTER",
  PROFESSIONAL = "PROFESSIONAL",
  BUSINESS = "BUSINESS",
  ENTERPRISE = "ENTERPRISE",
}

export interface LaboratorySummary {
  id: string;
  name: string;
  slug: string;
  country: string;
  timezone: string;
  status: LaboratoryStatus;
  planTier: PlanTier;
}
