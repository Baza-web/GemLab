import { PrismaClient, PlanTier, LaboratoryStatus } from "@prisma/client";
import * as argon2 from "argon2";
import { BUILT_IN_ROLE_KEYS } from "@gemlab/shared";

export const prisma = new PrismaClient();

/** A first account to create. Omitting one (see `SeedOptions`) skips that
 * account step entirely — nothing is created and nothing existing changes. */
export interface SeedAccount {
  email: string;
  password: string;
}

/** `prisma/bootstrap.ts` (the production first-run/update command — see
 * DEPLOY.md) calls `seed()` with no accounts to sync reference data only,
 * or with operator-supplied accounts on first run. The local-development
 * entry point at the bottom of this file keeps its convenience defaults. */
export interface SeedOptions {
  platformAdmin?: SeedAccount;
  grlOwner?: SeedAccount;
}

/** Phase 1 permission catalogue. Later phases add module-specific keys
 * (e.g. certificate:issue, gemstone:examine) as those modules are built —
 * see docs/permission-matrix.md and docs/module-plan.md. */
const PHASE_1_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "laboratory:read", module: "laboratory", action: "read", description: "View laboratory profile and branches" },
  { key: "laboratory:update", module: "laboratory", action: "update", description: "Update laboratory profile/branding" },
  { key: "user:read", module: "user", action: "read", description: "View employees" },
  { key: "user:create", module: "user", action: "create", description: "Add employees" },
  { key: "user:update", module: "user", action: "update", description: "Edit employees" },
  { key: "role:read", module: "role", action: "read", description: "View roles and permissions" },
  { key: "role:update", module: "role", action: "update", description: "Edit role permission assignments" },
  { key: "audit:read", module: "audit", action: "read", description: "View audit log" },
];

/** Phase 2 (Core Laboratory) permission catalogue additions. */
const PHASE_2_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "customer:read", module: "customer", action: "read", description: "View customers" },
  { key: "customer:create", module: "customer", action: "create", description: "Add customers" },
  { key: "customer:update", module: "customer", action: "update", description: "Edit customers" },
  { key: "document:read", module: "document", action: "read", description: "View/download documents" },
  { key: "document:create", module: "document", action: "create", description: "Upload documents" },
  { key: "sample:read", module: "sample", action: "read", description: "View samples and their chain-of-custody history" },
  { key: "sample:create", module: "sample", action: "create", description: "Register samples" },
  { key: "custody:create", module: "custody", action: "create", description: "Record a chain-of-custody event (receive/transfer/dispatch/return)" },
  { key: "gemstone:read", module: "gemstone", action: "read", description: "View registered gemstones" },
  { key: "gemstone:create", module: "gemstone", action: "create", description: "Register a gemstone and attach photos" },
  { key: "jewellery:read", module: "jewellery", action: "read", description: "View registered jewellery items" },
  { key: "jewellery:create", module: "jewellery", action: "create", description: "Register a jewellery item and attach photos" },
];

/** Certificate Engine MVP permission catalogue additions — pulled forward
 * ahead of Phase 3 (Owner decision, see docs/certificate-engine.md). */
const CERTIFICATE_ENGINE_MVP_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "certificate:read", module: "certificate", action: "read", description: "View certificates" },
  { key: "certificate:create", module: "certificate", action: "create", description: "Draft a certificate from a registered gemstone or jewellery item" },
  { key: "certificate:issue", module: "certificate", action: "issue", description: "Issue a DRAFT certificate (allocates the certificate number and QR code)" },
];

/** Phase 3 (Testing Engine foundation) permission catalogue additions. */
const PHASE_3_TESTING_ENGINE_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "testingmethod:read", module: "testingmethod", action: "read", description: "View the testing method library and its versions" },
  { key: "testingmethod:manage", module: "testingmethod", action: "manage", description: "Create a testing method or a new version of one" },
  { key: "gemstone:examine", module: "gemstone", action: "examine", description: "Record an examination (and its measurements) against a gemstone" },
  { key: "jewellery:examine", module: "jewellery", action: "examine", description: "Record an examination (and its measurements) against a jewellery item" },
  { key: "examination:read", module: "examination", action: "read", description: "View examinations and their measurements" },
];

/** Phase 0 (ERP Integration) permission catalogue additions — issuing/
 * revoking a Partner API credential (docs/architecture.md §6). Owner/Admin
 * only: see docs/permission-matrix.md. */
const PHASE_0_PARTNER_API_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "partnerCredential:create", module: "partnerCredential", action: "create", description: "Issue or revoke a Partner API credential for an external ERP integration" },
  { key: "partnerCredential:read", module: "partnerCredential", action: "read", description: "View issued Partner API credentials (never the raw key or its hash)" },
];

/** Google Drive backup (docs/drive-backup.md). Connecting a laboratory's
 * Google Drive stores a live external credential and decides where every
 * issued certificate is copied to, so it is reserved for the top
 * laboratory role: **Laboratory Owner only** — deliberately not part of
 * ALL_PERMISSIONS, which Laboratory Admin also receives wholesale. Seeing
 * backup status needs no new permission (it is `certificate:read`). */
const DRIVE_BACKUP_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "driveBackup:manage", module: "driveBackup", action: "manage", description: "Connect or disconnect the laboratory's Google Drive, back up all missing certificates, retry a backup" },
];

/** Issued Certificates list (Issued -> Printed -> Checked -> Dispatched) —
 * a separate permission from certificate:read/issue since checking a
 * certificate off and dispatching it to a client is a physical-handling
 * action, not a drafting/issuing one, and is usually front-office staff's
 * job rather than a gemologist's. */
const CERTIFICATE_HANDLING_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "certificate:handle", module: "certificate", action: "handle", description: "Mark an issued certificate as checked, dispatched, or report a problem with it" },
];

/** Revoking a certificate is deliberately Owner/Admin only — not added to
 * any other role's explicit grant list below, so it reaches them only
 * through their existing ALL_PERMISSIONS wildcard. */
const CERTIFICATE_REVOCATION_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "certificate:revoke", module: "certificate", action: "revoke", description: "Revoke an issued certificate (Owner/Admin only — cannot be undone)" },
];

/** Partner API v1 permission catalogue additions — the laboratory side of
 * partner certification requests (GemlabOS "Partner requests",
 * docs/permission-matrix.md "Partner API v1 additions"). */
const PARTNER_API_V1_PERMISSIONS: Array<{ key: string; module: string; action: string; description: string }> = [
  { key: "partnerSubmission:read", module: "partnerSubmission", action: "read", description: "View certification requests sent by a partner (ERP)" },
  { key: "partnerSubmission:manage", module: "partnerSubmission", action: "manage", description: "Accept (register a sample for) or reject a partner certification request" },
];

const ALL_PERMISSIONS = [
  ...PHASE_1_PERMISSIONS,
  ...PHASE_2_PERMISSIONS,
  ...CERTIFICATE_ENGINE_MVP_PERMISSIONS,
  ...PHASE_3_TESTING_ENGINE_PERMISSIONS,
  ...PHASE_0_PARTNER_API_PERMISSIONS,
  ...CERTIFICATE_HANDLING_PERMISSIONS,
  ...CERTIFICATE_REVOCATION_PERMISSIONS,
  ...PARTNER_API_V1_PERMISSIONS,
];

/** Every permission that must exist in the catalogue, including the ones
 * that are not handed to Laboratory Admin via ALL_PERMISSIONS. */
const PERMISSION_CATALOGUE = [...ALL_PERMISSIONS, ...DRIVE_BACKUP_PERMISSIONS];

/** Minimal starting permission grants per built-in role. Full grants (per
 * docs/permission-matrix.md) are filled in as each module ships. */
const ROLE_PERMISSION_GRANTS: Record<string, string[]> = {
  LABORATORY_OWNER: [...ALL_PERMISSIONS, ...DRIVE_BACKUP_PERMISSIONS].map((p) => p.key),
  LABORATORY_ADMIN: ALL_PERMISSIONS.map((p) => p.key),
  LABORATORY_MANAGER: [
    "laboratory:read",
    "user:read",
    "role:read",
    "audit:read",
    "customer:read",
    "customer:create",
    "customer:update",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:handle",
    "testingmethod:read",
    "examination:read",
    "partnerSubmission:read",
  ],
  RECEPTION_OFFICER: [
    "customer:read",
    "customer:create",
    "customer:update",
    "document:read",
    "document:create",
    "sample:read",
    "sample:create",
    "custody:create",
    "gemstone:read",
    "gemstone:create",
    "jewellery:read",
    "jewellery:create",
    "certificate:read",
    "certificate:handle",
    "partnerSubmission:read",
    "partnerSubmission:manage",
  ],
  CUSTOMER_SERVICE: [
    "customer:read",
    "customer:create",
    "customer:update",
    "document:read",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
  ],
  SENIOR_GEMOLOGIST: [
    "document:read",
    "document:create",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:create",
    "testingmethod:read",
    "gemstone:examine",
    "jewellery:examine",
    "examination:read",
  ],
  GEMOLOGIST: [
    "document:read",
    "document:create",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:create",
    "testingmethod:read",
    "gemstone:examine",
    "jewellery:examine",
    "examination:read",
  ],
  DIAMOND_SPECIALIST: [
    "document:read",
    "document:create",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:create",
    "testingmethod:read",
    "gemstone:examine",
    "examination:read",
  ],
  JEWELLERY_TESTING_SPECIALIST: [
    "document:read",
    "document:create",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:create",
    "testingmethod:read",
    "jewellery:examine",
    "examination:read",
  ],
  PRECIOUS_METAL_ANALYST: [
    "document:read",
    "document:create",
    "sample:read",
    "gemstone:read",
    "jewellery:read",
    "certificate:read",
    "certificate:create",
    "testingmethod:read",
    "jewellery:examine",
    "examination:read",
  ],
  LABORATORY_ASSISTANT: [
    "document:read",
    "document:create",
    "sample:read",
    "sample:create",
    "custody:create",
    "gemstone:read",
    "gemstone:create",
    "jewellery:read",
    "jewellery:create",
    "testingmethod:read",
    "examination:read",
    "partnerSubmission:read",
    "partnerSubmission:manage",
  ],
  CERTIFICATION_OFFICER: ["certificate:read", "certificate:create", "certificate:issue", "gemstone:read", "jewellery:read"],
  QUALITY_MANAGER: ["testingmethod:read", "testingmethod:manage", "examination:read"],
  TECHNICAL_REVIEWER: ["testingmethod:read", "examination:read"],
  AUDITOR: ["audit:read", "testingmethod:read", "examination:read"],
  READ_ONLY_USER: [
    "laboratory:read",
    "user:read",
    "role:read",
    "customer:read",
    "document:read",
    "sample:read",
    "gemstone:read",
    "certificate:read",
    "jewellery:read",
    "testingmethod:read",
    "examination:read",
  ],
};

export async function seed(options: SeedOptions = {}) {
  // --- Plans (master spec §42 — Super Admin configures prices/limits/features) ---
  const planDefs: Array<{ tier: PlanTier; name: string; priceMonthly: string | null; maxUsers: number | null; maxBranches: number | null; maxCertificatesPerMonth: number | null }> = [
    { tier: PlanTier.STARTER, name: "Starter", priceMonthly: "39.00", maxUsers: 5, maxBranches: 1, maxCertificatesPerMonth: 25 },
    { tier: PlanTier.PROFESSIONAL, name: "Professional", priceMonthly: "99.00", maxUsers: 20, maxBranches: 3, maxCertificatesPerMonth: 150 },
    { tier: PlanTier.BUSINESS, name: "Business", priceMonthly: "199.00", maxUsers: 100, maxBranches: 10, maxCertificatesPerMonth: 500 },
    { tier: PlanTier.ENTERPRISE, name: "Enterprise", priceMonthly: null, maxUsers: null, maxBranches: null, maxCertificatesPerMonth: null },
  ];

  for (const planDef of planDefs) {
    await prisma.plan.upsert({
      where: { tier: planDef.tier },
      update: {},
      create: {
        tier: planDef.tier,
        name: planDef.name,
        priceMonthly: planDef.priceMonthly,
        maxUsers: planDef.maxUsers,
        maxBranches: planDef.maxBranches,
        maxCertificatesPerMonth: planDef.maxCertificatesPerMonth,
      },
    });
  }

  // --- Permission catalogue ---
  for (const permission of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      update: {},
      create: permission,
    });
  }

  // --- Platform Super Admin (Baza Group) ---
  if (options.platformAdmin) {
    await prisma.platformUser.upsert({
      where: { email: options.platformAdmin.email },
      update: {},
      create: {
        email: options.platformAdmin.email,
        fullName: "Baza Group Platform Admin",
        passwordHash: await argon2.hash(options.platformAdmin.password),
      },
    });
  }

  // --- First tenant: Gem Research Lab Ceylon (master spec §51) ---
  const grl = await prisma.laboratory.upsert({
    where: { slug: "gem-research-lab-ceylon" },
    update: {},
    create: {
      name: "Gem Research Lab Ceylon",
      slug: "gem-research-lab-ceylon",
      legalName: "Gem Research Lab Ceylon (Pvt) Ltd",
      country: "LK",
      timezone: "Asia/Colombo",
      status: LaboratoryStatus.ACTIVE,
      certificateNumberPrefix: "GRL",
      branches: {
        create: { name: "Head Office", code: "HQ", country: "LK", isHeadOffice: true },
      },
    },
  });

  await prisma.subscription.upsert({
    where: { laboratoryId: grl.id },
    update: {},
    create: {
      laboratoryId: grl.id,
      planId: (await prisma.plan.findUniqueOrThrow({ where: { tier: PlanTier.ENTERPRISE } })).id,
    },
  });

  // Seed built-in roles for GRL and grant Phase 1 permissions.
  const roleByKey = new Map<string, string>();
  // Laboratories that signed up online (docs/billing.md) get the same roles
  // and, with each update, the same new permissions.
  const signedUp = await prisma.laboratory.findMany({
    where: { id: { not: grl.id }, roles: { some: { key: "LABORATORY_OWNER", isBuiltIn: true } } },
    select: { id: true },
  });
  for (const { laboratoryId, roleKey } of [grl, ...signedUp].flatMap(({ id }) =>
    BUILT_IN_ROLE_KEYS.map((roleKey) => ({ laboratoryId: id, roleKey })),
  )) {
    const role = await prisma.role.upsert({
      where: { laboratoryId_key: { laboratoryId, key: roleKey } },
      update: {},
      create: {
        laboratoryId,
        key: roleKey,
        name: roleKey.replace(/_/g, " "),
        isBuiltIn: true,
      },
    });
    if (laboratoryId === grl.id) roleByKey.set(roleKey, role.id);

    const grants = ROLE_PERMISSION_GRANTS[roleKey] ?? [];
    for (const permissionKey of grants) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key: permissionKey } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id },
      });
    }
  }

  // First GRL Owner user.
  if (options.grlOwner) {
    const owner = await prisma.user.upsert({
      where: { laboratoryId_email: { laboratoryId: grl.id, email: options.grlOwner.email } },
      update: {},
      create: {
        laboratoryId: grl.id,
        email: options.grlOwner.email,
        fullName: "Gem Research Lab Ceylon - Owner",
        passwordHash: await argon2.hash(options.grlOwner.password),
      },
    });

    const ownerRoleId = roleByKey.get("LABORATORY_OWNER")!;
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: owner.id, roleId: ownerRoleId } },
      update: {},
      create: { userId: owner.id, roleId: ownerRoleId },
    });
  }

  // --- Phase 3: starter testing method library for GRL (master spec §18) ---
  const testingMethodDefs: Array<{ code: string; name: string; description: string }> = [
    { code: "STD_GEM_EXAM", name: "Standard Gemological Examination", description: "Visual/microscopic examination: optical properties, inclusions, and general characteristics." },
    { code: "RI", name: "Refractive Index Test", description: "Refractometer reading of refractive index and birefringence." },
    { code: "SPECTRO", name: "Spectroscopy", description: "Absorption spectrum analysis via desk-model or UV-Vis spectrophotometer." },
  ];
  for (const methodDef of testingMethodDefs) {
    const method = await prisma.testingMethod.upsert({
      where: { laboratoryId_code: { laboratoryId: grl.id, code: methodDef.code } },
      update: {},
      create: { laboratoryId: grl.id, code: methodDef.code, name: methodDef.name },
    });
    await prisma.testingMethodVersion.upsert({
      where: { testingMethodId_versionNumber: { testingMethodId: method.id, versionNumber: 1 } },
      update: {},
      create: { testingMethodId: method.id, versionNumber: 1, description: methodDef.description },
    });
  }

  return { laboratory: grl };
}

/** Local-development entry point (`pnpm --filter @gemlab/api prisma:seed`):
 * well-known convenience credentials, printed to the console. Refuses to
 * run in production — a live system must never receive default or echoed
 * passwords; production uses `prisma/bootstrap.ts` instead (DEPLOY.md). */
async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "prisma/seed.ts is for local development only (it uses default passwords and prints them). " +
        "In production run the bootstrap command instead - see DEPLOY.md.",
    );
  }

  const platformEmail = process.env.SEED_PLATFORM_ADMIN_EMAIL ?? "admin@baza-boutique.com";
  const platformPassword = process.env.SEED_PLATFORM_ADMIN_PASSWORD ?? "ChangeMe123!";
  const ownerEmail = process.env.SEED_GRL_OWNER_EMAIL ?? "owner@grl.lk";
  const ownerPassword = process.env.SEED_GRL_OWNER_PASSWORD ?? "ChangeMe123!";

  await seed({
    platformAdmin: { email: platformEmail, password: platformPassword },
    grlOwner: { email: ownerEmail, password: ownerPassword },
  });

  // eslint-disable-next-line no-console
  console.log("Seed complete.");
  // eslint-disable-next-line no-console
  console.log(`Platform admin: ${platformEmail} / ${platformPassword}`);
  // eslint-disable-next-line no-console
  console.log(`GRL owner: ${ownerEmail} / ${ownerPassword}`);
}

if (require.main === module) {
  main()
    .catch((error) => {
      // eslint-disable-next-line no-console
      console.error(error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
