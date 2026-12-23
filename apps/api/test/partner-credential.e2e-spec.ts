import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 0 (ERP Integration) — Partner API credential management e2e suite.
 * Exercises the tenant-authenticated half of the Partner API
 * (docs/architecture.md §6): issuing, listing, and revoking a
 * `PartnerCredential`. The partner-authenticated half (`/api/v1/partner/*`)
 * has its own suite, `partner-auth.e2e-spec.ts`.
 */
describe("Partner credential module (e2e)", () => {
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

    // Self-contained fixture: upsert the Phase 0 permission catalogue (it
    // may already exist from prisma/seed.ts, or may not in a fresh CI
    // database) — this test must not depend on seed having run.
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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const labA = await createTenantWithOwner(`e2e-partner-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-partner-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated create", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/partner-credentials")
      .send({ name: "BazaWeb — Baza Boutique" });
    expect(res.status).toBe(401);
  });

  it("rejects an unauthenticated list", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/partner-credentials");
    expect(res.status).toBe(401);
  });

  it("rejects an unauthenticated revoke", async () => {
    const res = await request(app.getHttpServer()).delete("/api/v1/partner-credentials/does-not-matter");
    expect(res.status).toBe(401);
  });

  it("rejects a create with a missing required field (name)", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/partner-credentials")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  const ALL_SCOPES = [
    "partner:ping",
    "partner:certificates:read",
    "partner:submissions:write",
    "partner:submissions:read",
  ];

  let credentialAId: string;
  let rawKeyA: string;

  it("issues a credential for Lab A, returning the raw key exactly once", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/partner-credentials")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "BazaWeb — Baza Boutique" });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe("BazaWeb — Baza Boutique");
    // No `scopes` in the body -> every scope (docs/partner-api.md "Scopes").
    expect(res.body.scopes).toEqual(ALL_SCOPES);
    expect(res.body.revokedAt).toBeNull();
    expect(res.body.hashedKey).toBeUndefined();

    // The raw key format/prefix make sense: a recognizable static prefix
    // followed by base58 payload, and the returned keyPrefix is exactly
    // the leading slice of the raw key — not some unrelated value.
    expect(typeof res.body.rawKey).toBe("string");
    expect(res.body.rawKey.startsWith("glpk_")).toBe(true);
    expect(res.body.rawKey.length).toBeGreaterThan(20);
    expect(res.body.keyPrefix).toBe(res.body.rawKey.slice(0, res.body.keyPrefix.length));
    expect(res.body.rawKey.startsWith(res.body.keyPrefix)).toBe(true);

    credentialAId = res.body.id;
    rawKeyA = res.body.rawKey;
  });

  it("never returns the raw key again — GET /partner-credentials list omits rawKey and hashedKey entirely", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner-credentials")
      .set("Authorization", `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const listed = res.body[0];
    expect(listed.id).toBe(credentialAId);
    expect(listed.keyPrefix).toBe(rawKeyA.slice(0, listed.keyPrefix.length));
    // Explicitly assert the sensitive fields' absence, not just that the
    // test "passes" (docs/security-plan.md — never echo a secret/hash).
    expect(Object.prototype.hasOwnProperty.call(listed, "hashedKey")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(listed, "rawKey")).toBe(false);
  });

  it("returns an empty list for Lab B — Lab A's credential is invisible", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner-credentials")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B tries to revoke Lab A's credential by id", async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/partner-credentials/${credentialAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("confirms the raw key authenticates against /api/v1/partner/me before revocation", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner/me")
      .set("Authorization", `ApiKey ${rawKeyA}`);
    expect(res.status).toBe(200);
    expect(res.body.laboratoryId).toBe(labAId);
  });

  it("lets Lab A revoke its own credential", async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/partner-credentials/${credentialAId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.revokedAt).not.toBeNull();
  });

  it("a revoked credential's raw key no longer authenticates against /api/v1/partner/me", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/partner/me")
      .set("Authorization", `ApiKey ${rawKeyA}`);
    expect(res.status).toBe(401);
  });

  it("revoking an already-revoked credential is idempotent, not an error", async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/partner-credentials/${credentialAId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.revokedAt).not.toBeNull();
  });

  it("returns 404 when revoking an id that never existed", async () => {
    const res = await request(app.getHttpServer())
      .delete("/api/v1/partner-credentials/does-not-exist-at-all")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(404);
  });

  describe("scopes at issue", () => {
    function issue(body: Record<string, unknown>) {
      return request(app.getHttpServer())
        .post("/api/v1/partner-credentials")
        .set("Authorization", `Bearer ${tokenA}`)
        .send(body);
    }

    it("stores exactly the scopes chosen, in catalogue order whatever order they were sent in", async () => {
      const res = await issue({
        name: "Read-only lookup key",
        scopes: ["partner:certificates:read", "partner:ping"],
      });
      expect(res.status).toBe(201);
      expect(res.body.scopes).toEqual(["partner:ping", "partner:certificates:read"]);

      const stored = await prisma.partnerCredential.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(stored.scopes).toEqual(["partner:ping", "partner:certificates:read"]);
    });

    it("records the granted scopes in the audit log", async () => {
      const res = await issue({ name: "Audited scopes", scopes: ["partner:submissions:read"] });
      const audit = await prisma.auditLog.findFirst({
        where: { entityType: "PartnerCredential", entityId: res.body.id, action: "partnerCredential.create" },
      });
      expect((audit!.afterData as { scopes: string[] }).scopes).toEqual(["partner:submissions:read"]);
    });

    it("rejects a scope that is not in the catalogue (400, nothing created)", async () => {
      const before = await prisma.partnerCredential.count({ where: { laboratoryId: labAId } });
      const res = await issue({ name: "Typo scope", scopes: ["partner:ping", "partner:everything"] });
      expect(res.status).toBe(400);
      expect(await prisma.partnerCredential.count({ where: { laboratoryId: labAId } })).toBe(before);
    });

    it("rejects an empty scopes list, a duplicate scope and a non-array (400)", async () => {
      expect((await issue({ name: "No scopes", scopes: [] })).status).toBe(400);
      expect((await issue({ name: "Duplicate", scopes: ["partner:ping", "partner:ping"] })).status).toBe(400);
      expect((await issue({ name: "Not an array", scopes: "partner:ping" })).status).toBe(400);
    });
  });
});
