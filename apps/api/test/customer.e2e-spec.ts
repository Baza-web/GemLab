import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 2 Customer module e2e suite. This is the first truly tenant-scoped
 * *business* module (Phase 1 only had auth + Super Admin platform routes),
 * so it re-proves cross-tenant isolation (acceptance scenario #18) against
 * real business data, not just auth tokens — and in particular, that a
 * cross-tenant lookup-by-id returns 404, not 403, so a tenant can never
 * learn that a record exists in another laboratory at all.
 */
describe("Customer module (e2e)", () => {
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

    // Self-contained fixture: upsert the Phase 2 permission catalogue (it
    // may already exist from prisma/seed.ts, or may not in a fresh CI
    // database — either way this test must not depend on seed having run).
    const permissionKeys = ["customer:read", "customer:create", "customer:update"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "customer", action: key.split(":")[1] },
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

    const labA = await createTenantWithOwner(`e2e-cust-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-cust-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated request", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/customers");
    expect(res.status).toBe(401);
  });

  it("creates a customer requiring either fullName or companyName", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/customers")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ country: "LK" });
    expect(res.status).toBe(400);
  });

  let customerAId: string;

  it("creates a customer for Lab A", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/customers")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ fullName: "Alice Customer", country: "LK", email: "alice@example.com" });
    expect(res.status).toBe(201);
    expect(res.body.fullName).toBe("Alice Customer");
    customerAId = res.body.id;
  });

  it("lists only Lab A's customers for Lab A's token", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/customers")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(customerAId);
  });

  it("returns an empty list for Lab B — Lab A's customer is invisible", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/customers")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B tries to fetch Lab A's customer by id", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/customers/${customerAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 when Lab B tries to update Lab A's customer by id", async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/customers/${customerAId}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ city: "Nowhere" });
    expect(res.status).toBe(404);
  });

  it("lets Lab A fetch and update its own customer", async () => {
    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/customers/${customerAId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(getRes.status).toBe(200);

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/customers/${customerAId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ city: "Colombo" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.city).toBe("Colombo");
  });
});
