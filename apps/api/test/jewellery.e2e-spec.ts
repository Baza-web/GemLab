import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 2 Jewellery item registration e2e suite — real Postgres, no mocks.
 * Sample and Document fixtures are inserted directly via Prisma rather than
 * through their own guarded endpoints (covered by sample.e2e-spec.ts and
 * document.e2e-spec.ts).
 */
describe("Jewellery module (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let labAId: string;
  let labBId: string;
  let tokenA: string;
  let tokenB: string;
  let sampleAId: string;
  let sampleBId: string;

  async function createTenantWithOwner(slug: string, password: string) {
    const laboratory = await prisma.laboratory.create({
      data: { name: slug, slug, country: "LK" },
    });

    const permissionKeys = ["jewellery:read", "jewellery:create"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "jewellery", action: key.split(":")[1] },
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

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-${runId}`, description: "fixture sample" },
    });

    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email: "owner@example.com", password });

    return { laboratoryId: laboratory.id, sampleId: sample.id, accessToken: login.body.accessToken as string };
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

    const labA = await createTenantWithOwner(`e2e-jewellery-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-jewellery-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    sampleAId = labA.sampleId;
    sampleBId = labB.sampleId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated registration", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/jewellery-items")
      .send({ sampleId: sampleAId, description: "18K gold ring" });
    expect(res.status).toBe(401);
  });

  it("rejects registration with a missing description", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ sampleId: sampleAId });
    expect(res.status).toBe(400);
  });

  it("rejects linking a sampleId that belongs to another tenant", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ sampleId: sampleBId, description: "cross tenant attempt" });
    expect(res.status).toBe(404);
  });

  let jewelleryAId: string;

  it("registers a jewellery item for Lab A", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        sampleId: sampleAId,
        itemType: "RING",
        metalType: "18K Yellow Gold",
        grossWeightGrams: 5.2,
        gemstoneCount: 1,
        description: "Solitaire ring",
      });

    expect(res.status).toBe(201);
    expect(res.body.jewelleryNumber).toMatch(/-J-\d{4}-\d{6}$/);
    expect(res.body.itemType).toBe("RING");
    expect(Number(res.body.grossWeightGrams)).toBeCloseTo(5.2, 2);
    jewelleryAId = res.body.id;
  });

  it("defaults itemType to OTHER when not provided", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ sampleId: sampleAId, description: "Unidentified metal fragment" });

    expect(res.status).toBe(201);
    expect(res.body.itemType).toBe("OTHER");
  });

  it("lists only Lab A's jewellery items for Lab A's token", async () => {
    const resA = await request(app.getHttpServer())
      .get("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(resA.status).toBe(200);
    expect(resA.body.map((j: { id: string }) => j.id)).toContain(jewelleryAId);

    const resB = await request(app.getHttpServer())
      .get("/api/v1/jewellery-items")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(resB.status).toBe(200);
    expect(resB.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B fetches Lab A's jewellery item by id", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/jewellery-items/${jewelleryAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("attaches a photo document to a jewellery item and never echoes storageKey", async () => {
    const document = await prisma.document.create({
      data: {
        laboratoryId: labAId,
        category: "PHOTO",
        storageKey: `fixtures/${runId}-jewellery-photo.jpg`,
        originalFilename: "ring.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1024,
      },
    });

    const res = await request(app.getHttpServer())
      .post(`/api/v1/jewellery-items/${jewelleryAId}/photos`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ documentId: document.id });

    expect(res.status).toBe(201);
    expect(res.body.photos).toHaveLength(1);
    expect(res.body.photos[0].id).toBe(document.id);
    expect(res.body.photos[0].storageKey).toBeUndefined();
  });

  it("rejects attaching a document that belongs to another tenant", async () => {
    const documentB = await prisma.document.create({
      data: {
        laboratoryId: labBId,
        category: "PHOTO",
        storageKey: `fixtures/${runId}-lab-b-photo.jpg`,
        originalFilename: "lab-b.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1024,
      },
    });

    const res = await request(app.getHttpServer())
      .post(`/api/v1/jewellery-items/${jewelleryAId}/photos`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ documentId: documentB.id });

    expect(res.status).toBe(404);
  });
});
