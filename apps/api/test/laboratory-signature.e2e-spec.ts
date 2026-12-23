import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Laboratory signature e2e suite — real Postgres, no mocks. Covers the
 * per-laboratory signature upload used on ISSUED certificates (Sapphire
 * Report, Advanced Report, PVC Card). GRL is the first of several
 * laboratory tenants (not a special-cased constant), so the central
 * requirement proven here is strict tenant isolation: Lab B must never
 * see Lab A's signature, not as an error, not as a fallback — just none.
 *
 * The uploaded bytes below are a throwaway 1x1 transparent PNG generated
 * for this test only — never the laboratory's real signature file, which
 * must never be committed to this repository.
 */
describe("Laboratory signature (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  // A minimal, valid 1x1 transparent PNG — real PNG magic bytes and a
  // real (tiny) IHDR/IDAT/IEND chain, so the magic-byte check in
  // LaboratorySignatureService genuinely passes, not just the extension.
  const DUMMY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const NOT_A_PNG = Buffer.from("this is definitely not a png file", "utf8");

  let labAId: string;
  let labBId: string;
  let tokenA: string;
  let tokenB: string;
  let noPermTokenA: string;
  let gemstoneAId: string;

  async function grantRole(laboratoryId: string, roleKey: string, permissionKeys: string[]) {
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: key.split(":")[0], action: key.split(":")[1] },
      });
    }
    const role = await prisma.role.create({ data: { laboratoryId, key: roleKey, name: roleKey } });
    for (const key of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    return role.id;
  }

  async function createUserAndLogin(laboratoryId: string, slug: string, email: string, password: string, roleId: string) {
    const user = await prisma.user.create({
      data: { laboratoryId, email, fullName: email, passwordHash: await argon2.hash(password) },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId } });
    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email, password });
    return login.body.accessToken as string;
  }

  async function createTenant(slug: string, password: string) {
    const laboratory = await prisma.laboratory.create({ data: { name: slug, slug, country: "LK" } });

    const fullRoleId = await grantRole(laboratory.id, "TEST_SIG_FULL", [
      "laboratory:read",
      "laboratory:update",
      "certificate:read",
      "certificate:create",
      "certificate:issue",
      "gemstone:create",
    ]);
    const noPermRoleId = await grantRole(laboratory.id, "TEST_SIG_NO_PERM", ["laboratory:read"]);

    const fullToken = await createUserAndLogin(laboratory.id, slug, "owner@example.com", password, fullRoleId);
    const noPermToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "nopermission@example.com",
      password,
      noPermRoleId,
    );

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-SIG-${runId}-${slug}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `FIX-G-SIG-${runId}-${slug}`,
        species: "Sapphire",
        color: "Blue",
      },
    });

    return { laboratoryId: laboratory.id, fullToken, noPermToken, gemstoneId: gemstone.id };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const labA = await createTenant(`e2e-sig-a-${runId}`, "LabAPassword1!");
    const labB = await createTenant(`e2e-sig-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.fullToken;
    tokenB = labB.fullToken;
    noPermTokenA = labA.noPermToken;
    gemstoneAId = labA.gemstoneId;
  });

  afterAll(async () => {
    await prisma.certificate.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.document.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.gemstone.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.sample.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.userRole.deleteMany({ where: { user: { laboratoryId: { in: [labAId, labBId] } } } });
    await prisma.user.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.rolePermission.deleteMany({ where: { role: { laboratoryId: { in: [labAId, labBId] } } } });
    await prisma.role.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("GET /laboratory/signature returns { signature: null } before any upload", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signature: null });
  });

  it("rejects a non-PNG upload even with an image/png content-type (magic-byte check, not just mimetype)", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach("file", NOT_A_PNG, { filename: "signature.png", contentType: "image/png" });
    expect(res.status).toBe(400);
  });

  it("rejects upload without laboratory:update permission", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${noPermTokenA}`)
      .attach("file", DUMMY_PNG, { filename: "signature.png", contentType: "image/png" });
    expect(res.status).toBe(403);
  });

  it("uploads a valid PNG signature for Lab A", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach("file", DUMMY_PNG, { filename: "signature.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.url).toEqual(expect.any(String));
  });

  it("Lab A now sees its own signature URL", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.signature.url).toEqual(expect.any(String));
  });

  it("Lab B gets NO signature (null, not Lab A's, not an error) — no cross-tenant fallback", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signature: null });
  });

  it("replacing the signature keeps the old Document (version history) and moves the attachment", async () => {
    const before = await prisma.document.count({ where: { laboratoryId: labAId } });
    const res = await request(app.getHttpServer())
      .post("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach("file", DUMMY_PNG, { filename: "signature-v2.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    const after = await prisma.document.count({ where: { laboratoryId: labAId } });
    expect(after).toBe(before + 1);

    const laboratory = await prisma.laboratory.findUniqueOrThrow({
      where: { id: labAId },
      select: { signatureDocument: { select: { id: true } } },
    });
    expect(laboratory.signatureDocument).toBeTruthy();
  });

  describe("certificate preview signatureUrl", () => {
    let draftId: string;

    it("a DRAFT certificate's preview never includes a signatureUrl, even though Lab A has one uploaded", async () => {
      const create = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          type: "GEMSTONE_IDENTIFICATION",
          gemstoneId: gemstoneAId,
          data: { species: "Sapphire", color: "Blue" },
        });
      expect(create.status).toBe(201);
      draftId = create.body.id;

      const preview = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(preview.status).toBe(200);
      expect(preview.body.signatureUrl).toBeNull();
    });

    it("once ISSUED, the same certificate's preview exposes a top-level signatureUrl", async () => {
      const issue = await request(app.getHttpServer())
        .post(`/api/v1/certificates/${draftId}/issue`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(issue.status).toBe(201);

      const preview = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(preview.status).toBe(200);
      expect(preview.body.signatureUrl).toEqual(expect.any(String));
    });
  });

  it("DELETE /laboratory/signature removes the signature — Lab A then gets null too", async () => {
    const del = await request(app.getHttpServer())
      .delete("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(del.status).toBe(200);
    expect(del.body.removed).toBe(true);

    const after = await request(app.getHttpServer())
      .get("/api/v1/laboratory/signature")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(after.status).toBe(200);
    expect(after.body).toEqual({ signature: null });
  });
});
