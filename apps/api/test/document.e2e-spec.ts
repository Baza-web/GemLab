import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 2 Document module e2e suite — real HTTP multipart upload, a real
 * S3-compatible object store (not mocked in-process), and a real signed-URL
 * round trip: upload, fetch a signed URL, GET that URL directly, and check
 * the bytes come back unchanged. Also re-proves cross-tenant isolation for
 * both document listing and the version-chain link.
 *
 * Requires DATABASE_URL and STORAGE_* env vars pointing at a reachable
 * Postgres and S3-compatible endpoint (see apps/api/.env.example).
 */
describe("Document module (e2e)", () => {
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

    const permissionKeys = ["document:read", "document:create"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "document", action: key.split(":")[1] },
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

    const labA = await createTenantWithOwner(`e2e-doc-a-${runId}`, "LabAPassword1!");
    const labB = await createTenantWithOwner(`e2e-doc-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.accessToken;
    tokenB = labB.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated upload", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .field("category", "PHOTO")
      .attach("file", Buffer.from("hello"), "hello.txt");
    expect(res.status).toBe(401);
  });

  it("rejects an invalid category", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenA}`)
      .field("category", "NOT_A_REAL_CATEGORY")
      .attach("file", Buffer.from("hello"), "hello.txt");
    expect(res.status).toBe(400);
  });

  it("rejects an empty file", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenA}`)
      .field("category", "PHOTO")
      .attach("file", Buffer.alloc(0), "empty.txt");
    expect(res.status).toBe(400);
  });

  let documentAId: string;
  const fileContent = `gem labs test content ${runId}`;

  it("uploads a document for Lab A and never echoes the raw storage key", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenA}`)
      .field("category", "PHOTO")
      .attach("file", Buffer.from(fileContent), "sample.txt");

    expect(res.status).toBe(201);
    expect(res.body.originalFilename).toBe("sample.txt");
    expect(res.body.storageKey).toBeUndefined();
    documentAId = res.body.id;
  });

  it("lists only Lab A's documents for Lab A's token", async () => {
    const resA = await request(app.getHttpServer())
      .get("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(resA.status).toBe(200);
    expect(resA.body.map((d: { id: string }) => d.id)).toContain(documentAId);

    const resB = await request(app.getHttpServer())
      .get("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(resB.status).toBe(200);
    expect(resB.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B fetches Lab A's document by id", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/documents/${documentAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("returns a signed URL for Lab A that actually serves the uploaded bytes back", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/documents/${documentAId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.url).toContain("X-Amz-Signature");

    const downloaded = await fetch(res.body.url as string);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.text()).toBe(fileContent);
  });

  it("links a new upload to a previous version within the same tenant", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenA}`)
      .field("category", "PHOTO")
      .field("previousVersionId", documentAId)
      .attach("file", Buffer.from("version 2"), "sample-v2.txt");

    expect(res.status).toBe(201);
    expect(res.body.previousVersionId).toBe(documentAId);
  });

  it("rejects linking a previousVersionId that belongs to another tenant", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${tokenB}`)
      .field("category", "PHOTO")
      .field("previousVersionId", documentAId) // belongs to Lab A, not Lab B
      .attach("file", Buffer.from("cross tenant attempt"), "bad.txt");

    expect(res.status).toBe(404);
  });
});
