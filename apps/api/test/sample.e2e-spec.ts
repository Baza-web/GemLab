import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 2 Sample intake + chain of custody e2e suite — real Postgres, no
 * mocks. Covers tenant-scoped sample numbering, cross-tenant isolation, and
 * the append-only guarantee on ChainOfCustodyEvent (the API exposes no
 * update/delete path for custody events at all; this suite proves the data
 * that *is* exposed is cumulative, not overwritten).
 */
describe("Sample module (e2e)", () => {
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

    const permissionKeys = ["sample:read", "sample:create", "custody:create"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "sample", action: key.split(":")[1] },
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

    const labA = await createTenantWithOwner(`e2e-sample-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-sample-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated registration", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/samples")
      .send({ description: "3 loose sapphires" });
    expect(res.status).toBe(401);
  });

  it("rejects registration with a missing description", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/samples")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  let sampleAId: string;

  it("registers a sample for Lab A with a laboratory-scoped sample number", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/samples")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ description: "3 loose sapphires" });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("REGISTERED");
    expect(res.body.sampleNumber).toMatch(/-S-\d{4}-\d{6}$/);
    sampleAId = res.body.id;
  });

  it("allocates distinct, non-colliding sample numbers under concurrent registration", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer())
          .post("/api/v1/samples")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ description: "concurrent batch" }),
      ),
    );
    const sampleNumbers = results.map((r) => r.body.sampleNumber as string);
    expect(new Set(sampleNumbers).size).toBe(sampleNumbers.length);
  });

  it("rejects linking a customerId that belongs to another tenant", async () => {
    const customerB = await prisma.customer.create({
      data: { laboratoryId: labBId, fullName: "Lab B Customer", country: "LK" },
    });

    const res = await request(app.getHttpServer())
      .post("/api/v1/samples")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ description: "cross tenant attempt", customerId: customerB.id });

    expect(res.status).toBe(404);
  });

  it("lists only Lab A's samples for Lab A's token", async () => {
    const resA = await request(app.getHttpServer())
      .get("/api/v1/samples")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(resA.status).toBe(200);
    expect(resA.body.map((s: { id: string }) => s.id)).toContain(sampleAId);

    const resB = await request(app.getHttpServer())
      .get("/api/v1/samples")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(resB.status).toBe(200);
    expect(resB.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B fetches Lab A's sample by id", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/samples/${sampleAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) when Lab B records a custody event on Lab A's sample", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/samples/${sampleAId}/custody-events`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ eventType: "RECEIVED" });
    expect(res.status).toBe(404);
  });

  it("rejects an invalid custody event type", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/samples/${sampleAId}/custody-events`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ eventType: "NOT_A_REAL_EVENT" });
    expect(res.status).toBe(400);
  });

  it("builds an append-only chain of custody history as events are recorded", async () => {
    const received = await request(app.getHttpServer())
      .post(`/api/v1/samples/${sampleAId}/custody-events`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ eventType: "RECEIVED", note: "Received at front desk" });
    expect(received.status).toBe(201);
    expect(received.body.status).toBe("RECEIVED");
    expect(received.body.custodyEvents).toHaveLength(1);

    const transferred = await request(app.getHttpServer())
      .post(`/api/v1/samples/${sampleAId}/custody-events`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ eventType: "TRANSFERRED", note: "Moved to testing bench" });
    expect(transferred.status).toBe(201);
    expect(transferred.body.status).toBe("TRANSFERRED");

    // The append-only guarantee: the first event is still present, in
    // order, after a second event is recorded — nothing was overwritten.
    expect(transferred.body.custodyEvents).toHaveLength(2);
    expect(transferred.body.custodyEvents[0].eventType).toBe("RECEIVED");
    expect(transferred.body.custodyEvents[1].eventType).toBe("TRANSFERRED");

    const history = await request(app.getHttpServer())
      .get(`/api/v1/samples/${sampleAId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(history.body.custodyEvents).toHaveLength(2);
    expect(history.body.status).toBe("TRANSFERRED");
  });
});
