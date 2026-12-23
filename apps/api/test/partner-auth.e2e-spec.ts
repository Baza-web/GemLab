import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 0 (ERP Integration) — Partner API authentication e2e suite.
 * Exercises `PartnerAuthGuard` / the `partner-api-key` Passport strategy
 * against `GET /api/v1/partner/me`, including a cross-tenant isolation
 * block in the same style as `app.e2e-spec.ts`'s acceptance-scenario-#18
 * platform-login block: two laboratories, each with their own issued
 * credential, and proof that one can never resolve or act as the other.
 */
describe("Partner API authentication (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let labAId: string;
  let labBId: string;
  let tokenA: string;
  let tokenB: string;

  async function createTenantWithOwner(slug: string, password: string) {
    const laboratory = await prisma.laboratory.create({
      data: { name: slug, slug, country: "LK" },
    });

    const permissionKeys = ["partnerCredential:create", "partnerCredential:read"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "partnerCredential", action: key.split(":")[1] },
      });
    }

    const role = await prisma.role.create({
      data: { laboratoryId: laboratory.id, key: "TEST_OWNER", name: "Test Owner" },
    });

    for (const key of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }

    const user = await prisma.user.create({
      data: {
        laboratoryId: laboratory.id,
        email: "owner@example.com",
        fullName: "Test Owner",
        passwordHash: await argon2.hash(password),
      },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });

    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email: "owner@example.com", password });

    return { laboratoryId: laboratory.id, accessToken: login.body.accessToken as string };
  }

  async function issueCredential(tenantToken: string, name: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post("/api/v1/partner-credentials")
      .set("Authorization", `Bearer ${tenantToken}`)
      .send({ name });
    return res.body.rawKey as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const labA = await createTenantWithOwner(`e2e-partner-auth-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-partner-auth-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects a request with no Authorization header at all", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/partner/me");
    expect(res.status).toBe(401);
  });

  it("rejects a request using the wrong auth scheme (Bearer instead of ApiKey)", async () => {
    const rawKey = await issueCredential(tokenA, "Scheme test");
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner/me")
      .set("Authorization", `Bearer ${rawKey}`);
    expect(res.status).toBe(401);
  });

  it("rejects a garbage/tampered key with a valid prefix but wrong suffix", async () => {
    const rawKey = await issueCredential(tokenA, "Tamper test");
    const tampered = `${rawKey.slice(0, -4)}zzzz`;
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner/me")
      .set("Authorization", `ApiKey ${tampered}`);
    expect(res.status).toBe(401);
  });

  it("rejects a key that never existed at all", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner/me")
      .set("Authorization", "ApiKey glpk_thiskeywasneverissuedbyanyone000000");
    expect(res.status).toBe(401);
  });

  describe("cross-tenant isolation", () => {
    let rawKeyA: string;
    let rawKeyB: string;

    beforeAll(async () => {
      rawKeyA = await issueCredential(tokenA, "BazaWeb — Lab A integration");
      rawKeyB = await issueCredential(tokenB, "BazaWeb — Lab B integration");
    });

    it("Lab A's credential resolves Lab A's laboratoryId", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKeyA}`);
      expect(res.status).toBe(200);
      expect(res.body.laboratoryId).toBe(labAId);
      // Issued without choosing scopes -> every scope (docs/partner-api.md).
      expect(res.body.scopes).toEqual([
        "partner:ping",
        "partner:certificates:read",
        "partner:submissions:write",
        "partner:submissions:read",
      ]);
      expect(res.body.laboratoryName).toBe(`e2e-partner-auth-a-${runId}`);
      expect(res.body.credentialName).toBe("BazaWeb — Lab A integration");
    });

    it("Lab B's credential resolves Lab B's laboratoryId, never Lab A's", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKeyB}`);
      expect(res.status).toBe(200);
      expect(res.body.laboratoryId).toBe(labBId);
      expect(res.body.laboratoryId).not.toBe(labAId);
    });

    it("Lab A's raw key never authenticates as Lab B and vice versa (tokens are not interchangeable)", async () => {
      const resAasB = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKeyA}`);
      const resBasA = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKeyB}`);

      expect(resAasB.body.laboratoryId).not.toBe(resBasA.body.laboratoryId);
    });

    it("a tenant JWT (not a partner key) is rejected on the partner-authenticated route", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(401);
    });
  });

  describe("expired-via-revocation vs never-existed", () => {
    it("a revoked key and a key that never existed both return 401 (docs/api-architecture.md Partner API error-shape note)", async () => {
      const rawKey = await issueCredential(tokenA, "Revocation collapse test");
      const meBeforeRevoke = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKey}`);
      expect(meBeforeRevoke.status).toBe(200);

      const credential = await prisma.partnerCredential.findFirst({
        where: { laboratoryId: labAId, name: "Revocation collapse test" },
      });
      await request(app.getHttpServer())
        .delete(`/api/v1/partner-credentials/${credential!.id}`)
        .set("Authorization", `Bearer ${tokenA}`);

      const afterRevoke = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${rawKey}`);
      const neverExisted = await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", "ApiKey glpk_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz");

      expect(afterRevoke.status).toBe(401);
      expect(neverExisted.status).toBe(401);
      expect(afterRevoke.body).toEqual(neverExisted.body);
    });
  });
});
