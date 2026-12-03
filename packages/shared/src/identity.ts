/** Built-in role keys seeded per laboratory (master spec §35). Laboratories
 * may add custom roles on top of these; this list is a starting point, not
 * an exhaustive enum enforced by the database. */
export const BUILT_IN_ROLE_KEYS = [
  "LABORATORY_OWNER",
  "LABORATORY_ADMIN",
  "LABORATORY_MANAGER",
  "SENIOR_GEMOLOGIST",
  "GEMOLOGIST",
  "DIAMOND_SPECIALIST",
  "JEWELLERY_TESTING_SPECIALIST",
  "PRECIOUS_METAL_ANALYST",
  "LABORATORY_ASSISTANT",
  "RECEPTION_OFFICER",
  "QUALITY_MANAGER",
  "TECHNICAL_REVIEWER",
  "CERTIFICATE_APPROVAL_OFFICER",
  "CERTIFICATION_OFFICER",
  "FINANCE_OFFICER",
  "CUSTOMER_SERVICE",
  "AUDITOR",
  "READ_ONLY_USER",
] as const;

export type BuiltInRoleKey = (typeof BUILT_IN_ROLE_KEYS)[number];

/** Platform-level role. Never assignable to a tenant user (docs/tenant-isolation.md). */
export const SUPER_ADMIN_ROLE_KEY = "SUPER_ADMIN" as const;

/** Permission strings are `module:action` (docs/permission-matrix.md). */
export type PermissionKey = `${string}:${string}`;

export interface AuthenticatedUserContext {
  userId: string;
  laboratoryId: string | null; // null for platform (Super Admin) users
  roles: string[];
  permissions: PermissionKey[];
}
