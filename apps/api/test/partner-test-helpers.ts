import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PARTNER_API_MOUNT_PATH, partnerJsonBodyParser } from "../src/partner/partner-body-limit";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Shared fixtures for the Partner API v1 e2e suites (not itself a spec —
 * the file name deliberately doesn't match `.e2e-spec.ts`). Real Postgres,
 * no mocks, same style as every other suite here: each suite builds its
 * own laboratories under a unique run id and deletes them afterwards.
 *
 * Nothing here contains a credential: staff passwords are generated per
 * run, and partner keys are only ever the ones the API itself issues
 * during the test.
 */

export const ALL_PARTNER_SCOPES = [
  "partner:ping",
  "partner:certificates:read",
  "partner:submissions:write",
  "partner:submissions:read",
];

/** Everything a laboratory Owner would hold that these suites exercise. */
export const OWNER_PERMISSIONS = [
  "partnerCredential:create",
  "partnerCredential:read",
  "partnerSubmission:read",
  "partnerSubmission:manage",
  "sample:read",
  "sample:create",
  "custody:create",
  "customer:create",
  "gemstone:read",
  "gemstone:create",
  "jewellery:read",
  "jewellery:create",
  "certificate:read",
  "certificate:create",
  "certificate:issue",
  "certificate:revoke",
];

export function newRunId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Bootstraps the app the way `src/main.ts` does (global prefix,
 * validation pipe, the partner body-size parser). */
export async function createTestApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.use(PARTNER_API_MOUNT_PATH, partnerJsonBodyParser());
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

export interface TestLab {
  laboratoryId: string;
  slug: string;
  name: string;
  /** Staff access token holding OWNER_PERMISSIONS. */
  ownerToken: string;
  ownerUserId: string;
}

async function ensurePermissions(prisma: PrismaService, keys: string[]) {
  for (const key of keys) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key, module: key.split(":")[0], action: key.split(":")[1] },
    });
  }
}

/** Creates a staff user holding exactly `permissionKeys` and logs it in. */
export async function createStaffUser(
  app: INestApplication,
  prisma: PrismaService,
  lab: { laboratoryId: string; slug: string },
  roleKey: string,
  permissionKeys: string[],
): Promise<{ token: string; userId: string }> {
  await ensurePermissions(prisma, permissionKeys);
  const role = await prisma.role.create({ data: { laboratoryId: lab.laboratoryId, key: roleKey, name: roleKey } });
  for (const key of permissionKeys) {
    const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
  }

  const email = `${roleKey.toLowerCase()}@example.com`;
  const password = `Pw-${newRunId()}-${newRunId()}`;
  const user = await prisma.user.create({
    data: {
      laboratoryId: lab.laboratoryId,
      email,
      fullName: `Staff ${roleKey}`,
      passwordHash: await argon2.hash(password),
    },
  });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });

  const login = await request(app.getHttpServer())
    .post("/api/v1/auth/login")
    .send({ laboratorySlug: lab.slug, email, password });
  if (login.status >= 300 || !login.body.accessToken) {
    throw new Error(`Test login failed for ${email}: ${login.status}`);
  }
  return { token: login.body.accessToken as string, userId: user.id };
}

export async function createLab(
  app: INestApplication,
  prisma: PrismaService,
  slug: string,
  options: { name?: string; certificateNumberPrefix?: string } = {},
): Promise<TestLab> {
  const laboratory = await prisma.laboratory.create({
    data: {
      name: options.name ?? slug,
      slug,
      country: "LK",
      certificateNumberPrefix: options.certificateNumberPrefix,
    },
  });
  const owner = await createStaffUser(app, prisma, { laboratoryId: laboratory.id, slug }, "TEST_OWNER", OWNER_PERMISSIONS);
  return {
    laboratoryId: laboratory.id,
    slug,
    name: laboratory.name,
    ownerToken: owner.token,
    ownerUserId: owner.userId,
  };
}

/** Issues a partner key through the real endpoint and returns it. */
export async function issuePartnerKey(
  app: INestApplication,
  staffToken: string,
  name: string,
  scopes?: string[],
): Promise<{ id: string; rawKey: string }> {
  const res = await request(app.getHttpServer())
    .post("/api/v1/partner-credentials")
    .set("Authorization", `Bearer ${staffToken}`)
    .send(scopes ? { name, scopes } : { name });
  if (res.status !== 201) {
    throw new Error(`Could not issue a partner key: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { id: res.body.id as string, rawKey: res.body.rawKey as string };
}

/** `request(...)` pre-authenticated as a partner. */
export function partnerClient(app: INestApplication, rawKey: string) {
  const auth = `ApiKey ${rawKey}`;
  return {
    get: (path: string) => request(app.getHttpServer()).get(`/api/v1/partner${path}`).set("Authorization", auth),
    post: (path: string, body?: object) =>
      request(app.getHttpServer())
        .post(`/api/v1/partner${path}`)
        .set("Authorization", auth)
        .send(body ?? {}),
  };
}

/** `request(...)` pre-authenticated as a staff user. */
export function staffClient(app: INestApplication, token: string) {
  const auth = `Bearer ${token}`;
  return {
    get: (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set("Authorization", auth),
    post: (path: string, body?: object) =>
      request(app.getHttpServer())
        .post(`/api/v1${path}`)
        .set("Authorization", auth)
        .send(body ?? {}),
  };
}

/**
 * Registers a sample + gemstone, drafts a certificate and issues it — all
 * through the real staff endpoints (the "normal staff flow"). Returns the
 * issued certificate as the staff API returned it.
 */
export async function issueGemstoneCertificate(
  app: INestApplication,
  staffToken: string,
  options: {
    sampleId?: string;
    gemstoneId?: string;
    type?: string;
    data?: Record<string, unknown>;
  } = {},
): Promise<{ id: string; certificateNumber: string; sampleId: string; gemstoneId: string }> {
  const staff = staffClient(app, staffToken);

  let sampleId = options.sampleId;
  if (!sampleId && !options.gemstoneId) {
    const sample = await staff.post("/samples", { description: "fixture sample" });
    sampleId = sample.body.id;
  }

  let gemstoneId = options.gemstoneId;
  if (!gemstoneId) {
    const gemstone = await staff.post("/gemstones", { sampleId, species: "Corundum" });
    if (gemstone.status !== 201) {
      throw new Error(`Could not register gemstone: ${gemstone.status} ${JSON.stringify(gemstone.body)}`);
    }
    gemstoneId = gemstone.body.id as string;
  }

  const draft = await staff.post("/certificates", {
    type: options.type ?? "GEMSTONE_IDENTIFICATION",
    gemstoneId,
    data: options.data ?? { species: "Natural corundum" },
  });
  if (draft.status !== 201) {
    throw new Error(`Could not draft certificate: ${draft.status} ${JSON.stringify(draft.body)}`);
  }
  const issued = await staff.post(`/certificates/${draft.body.id}/issue`);
  if (issued.status >= 300) {
    throw new Error(`Could not issue certificate: ${issued.status} ${JSON.stringify(issued.body)}`);
  }
  return {
    id: issued.body.id as string,
    certificateNumber: issued.body.certificateNumber as string,
    sampleId: sampleId ?? "",
    gemstoneId,
  };
}
