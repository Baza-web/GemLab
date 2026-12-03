import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 1 foundation e2e suite. Exercises the full stack (real HTTP layer,
 * real guards/pipes, real PostgreSQL) rather than mocking Prisma — the
 * properties under test (tenant isolation, cross-scope token rejection,
 * numbering/slug uniqueness) are database-enforced, not just
 * application-logic claims (docs/tenant-isolation.md).
 *
 * Requires a reachable PostgreSQL database at process.env.DATABASE_URL
 * (see apps/api/.env.example) with migrations applied.
 */
describe("GEM LABS API (e2e) — Phase 1 foundation", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = Date.now().toString(36);

  let platformToken: string;
  const platformEmail = `e2e-admin-${runId}@baza-boutique.com`;
  const platformPassword = "Sup3rAdminPass!";

  const labASlug = `e2e-lab-a-${runId}`;
  const labBSlug = `e2e-lab-b-${runId}`;
  let labAId: string;
  let labBId: string;

  // Deliberately the SAME email in two different laboratories — Phase 1
  // tenant isolation must keep these fully independent (master spec §5,
  // docs/tenant-isolation.md).
  const sharedEmail = "shared.user@example.com";
  const passwordA = "LabAPassword1!";
  const passwordB = "LabBPassword1!";

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    prisma = app.get(PrismaService);

    // Self-contained fixture: create our own platform user rather than
    // depending on prisma/seed.ts having been run with particular
    // credentials, so this suite can run repeatedly and independently.
    await prisma.platformUser.create({
      data: {
        email: platformEmail,
        fullName: "E2E Platform Admin",
        passwordHash: await argon2.hash(platformPassword),
      },
    });
  });

  afterAll(async () => {
    // Laboratory delete cascades to branches/users/roles via onDelete:
    // Cascade in the schema.
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId].filter(Boolean) } } });
    await prisma.platformUser.deleteMany({ where: { email: platformEmail } });
    await app.close();
  });

  it("GET /api/v1/health returns ok", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("rejects platform routes with no token", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/platform/laboratories");
    expect(res.status).toBe(401);
  });

  it("rejects platform login with wrong password", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/platform/auth/login")
      .send({ email: platformEmail, password: "wrong-password" });
    expect(res.status).toBe(401);
  });

  it("logs in as platform (Super Admin) and issues a platform-scoped token", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/platform/auth/login")
      .send({ email: platformEmail, password: platformPassword });

    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeDefined();
    platformToken = res.body.accessToken;

    const payload = JSON.parse(Buffer.from(platformToken.split(".")[1], "base64").toString());
    expect(payload.scope).toBe("platform");
  });

  it("creates two laboratories (tenants) as Super Admin", async () => {
    const resA = await request(app.getHttpServer())
      .post("/api/v1/platform/laboratories")
      .set("Authorization", `Bearer ${platformToken}`)
      .send({ name: `E2E Lab A ${runId}`, country: "LK" });
    expect(resA.status).toBe(201);
    expect(resA.body.slug).toBe(labASlug);
    expect(resA.body.status).toBe("PENDING");
    expect(resA.body.branches).toHaveLength(1);
    expect(resA.body.branches[0].isHeadOffice).toBe(true);
    labAId = resA.body.id;

    const resB = await request(app.getHttpServer())
      .post("/api/v1/platform/laboratories")
      .set("Authorization", `Bearer ${platformToken}`)
      .send({ name: `E2E Lab B ${runId}`, country: "US" });
    expect(resB.status).toBe(201);
    labBId = resB.body.id;

    expect(labAId).not.toBe(labBId);
  });

  it("rejects a duplicate laboratory name/slug with 409", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/platform/laboratories")
      .set("Authorization", `Bearer ${platformToken}`)
      .send({ name: `E2E Lab A ${runId}`, country: "LK" });
    expect(res.status).toBe(409);
  });

  it("rejects an unknown field in the request body (global whitelist validation)", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/platform/laboratories")
      .set("Authorization", `Bearer ${platformToken}`)
      .send({ name: `E2E Lab C ${runId}`, country: "LK", notARealField: "x" });
    expect(res.status).toBe(400);
  });

  it("activates and suspends a laboratory", async () => {
    const activated = await request(app.getHttpServer())
      .patch(`/api/v1/platform/laboratories/${labAId}/activate`)
      .set("Authorization", `Bearer ${platformToken}`);
    expect(activated.status).toBe(200);
    expect(activated.body.status).toBe("ACTIVE");

    const suspended = await request(app.getHttpServer())
      .patch(`/api/v1/platform/laboratories/${labAId}/suspend`)
      .set("Authorization", `Bearer ${platformToken}`);
    expect(suspended.status).toBe(200);
    expect(suspended.body.status).toBe("SUSPENDED");

    // Re-activate so later tests exercise an ACTIVE tenant.
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/laboratories/${labAId}/activate`)
      .set("Authorization", `Bearer ${platformToken}`);
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/laboratories/${labBId}/activate`)
      .set("Authorization", `Bearer ${platformToken}`);
  });

  describe("cross-tenant isolation (acceptance scenario #18, docs/roadmap.md)", () => {
    beforeAll(async () => {
      // Seed one user per laboratory with the SAME email but different
      // passwords, directly via Prisma (Phase 1 has no "create employee"
      // endpoint yet — that ships with identity/onboarding in a later
      // slice of this phase).
      await prisma.user.create({
        data: {
          laboratoryId: labAId,
          email: sharedEmail,
          fullName: "Shared Email User (Lab A)",
          passwordHash: await argon2.hash(passwordA),
        },
      });
      await prisma.user.create({
        data: {
          laboratoryId: labBId,
          email: sharedEmail,
          fullName: "Shared Email User (Lab B)",
          passwordHash: await argon2.hash(passwordB),
        },
      });
    });

    it("logs the Lab A user in with Lab A's slug + password, scoped to Lab A", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labASlug, email: sharedEmail, password: passwordA });

      expect(res.status).toBe(201);
      const payload = JSON.parse(Buffer.from(res.body.accessToken.split(".")[1], "base64").toString());
      expect(payload.scope).toBe("tenant");
      expect(payload.laboratoryId).toBe(labAId);
    });

    it("logs the Lab B user in with Lab B's slug + password, scoped to Lab B", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labBSlug, email: sharedEmail, password: passwordB });

      expect(res.status).toBe(201);
      const payload = JSON.parse(Buffer.from(res.body.accessToken.split(".")[1], "base64").toString());
      expect(payload.scope).toBe("tenant");
      expect(payload.laboratoryId).toBe(labBId);
    });

    it("never authenticates Lab A's user against Lab B's password, even with the same email", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labASlug, email: sharedEmail, password: passwordB });
      expect(res.status).toBe(401);
    });

    it("never authenticates Lab B's user against Lab A's password, even with the same email", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labBSlug, email: sharedEmail, password: passwordA });
      expect(res.status).toBe(401);
    });

    it("rejects a tenant-scoped (Lab A) access token on a Super-Admin-only platform route", async () => {
      const login = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labASlug, email: sharedEmail, password: passwordA });

      const res = await request(app.getHttpServer())
        .get("/api/v1/platform/laboratories")
        .set("Authorization", `Bearer ${login.body.accessToken}`);

      expect(res.status).toBe(401);
    });

    it("GET /laboratory/me returns the caller's own laboratory profile, never another tenant's", async () => {
      const login = await request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: labASlug, email: sharedEmail, password: passwordA });

      const res = await request(app.getHttpServer())
        .get("/api/v1/laboratory/me")
        .set("Authorization", `Bearer ${login.body.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(labAId);
      expect(res.body.slug).toBe(labASlug);
    });

    it("rejects an unauthenticated GET /laboratory/me", async () => {
      const res = await request(app.getHttpServer()).get("/api/v1/laboratory/me");
      expect(res.status).toBe(401);
    });
  });
});
