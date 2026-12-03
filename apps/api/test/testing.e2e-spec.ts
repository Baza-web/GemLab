import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Phase 3 Testing Engine foundation e2e suite — real Postgres, no mocks.
 * Covers the versioned testing-method library (master spec §18), Examination
 * creation against a Gemstone or JewelleryItem (exactly one of the two, and
 * the per-subject-type `gemstone:examine`/`jewellery:examine` permission
 * nuance from docs/permission-matrix.md), and insert-only Measurement
 * recording with the supersedesId correction chain (docs/database-design.md).
 *
 * Sample/Gemstone/JewelleryItem fixtures are inserted directly via Prisma
 * (covered by their own suites); TestingMethod/Version rows are created
 * through this module's own endpoints, since that's what's under test.
 */
describe("Testing Engine foundation (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const ALL_PERMISSIONS = [
    "testingmethod:read",
    "testingmethod:manage",
    "gemstone:examine",
    "jewellery:examine",
    "examination:read",
  ];
  const GEMSTONE_ONLY_PERMISSIONS = ["testingmethod:read", "gemstone:examine", "examination:read"];

  let labAId: string;
  let labBId: string;
  let tokenA: string; // full permissions
  let tokenAGemstoneOnly: string; // gemstone:examine but not jewellery:examine
  let tokenB: string;
  let gemstoneAId: string;
  let jewelleryAId: string;
  let gemstoneBId: string;
  let methodAId: string;
  let versionAId: string;

  async function ensurePermissions(keys: string[]) {
    for (const key of keys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: key.split(":")[0], action: key.split(":")[1] },
      });
    }
  }

  async function createRoleWithUser(laboratoryId: string, roleKey: string, permissionKeys: string[], email: string, password: string) {
    const role = await prisma.role.create({
      data: { laboratoryId, key: roleKey, name: roleKey },
    });
    for (const key of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }

    const user = await prisma.user.create({
      data: { laboratoryId, email, fullName: roleKey, passwordHash: await argon2.hash(password) },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  }

  async function createTenant(slug: string) {
    const laboratory = await prisma.laboratory.create({
      data: { name: slug, slug, country: "LK" },
    });

    await createRoleWithUser(laboratory.id, "TEST_OWNER", ALL_PERMISSIONS, "owner@example.com", "LabPassword1!");
    await createRoleWithUser(
      laboratory.id,
      "TEST_GEMSTONE_ONLY",
      GEMSTONE_ONLY_PERMISSIONS,
      "gemstone-only@example.com",
      "LabPassword1!",
    );

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-${slug}-${runId}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `FIX-G-${slug}-${runId}`,
        species: "Sapphire",
      },
    });
    const jewelleryItem = await prisma.jewelleryItem.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        jewelleryNumber: `FIX-J-${slug}-${runId}`,
        description: "fixture ring",
      },
    });

    const ownerLogin = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email: "owner@example.com", password: "LabPassword1!" });
    const gemstoneOnlyLogin = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email: "gemstone-only@example.com", password: "LabPassword1!" });

    return {
      laboratoryId: laboratory.id,
      gemstoneId: gemstone.id,
      jewelleryItemId: jewelleryItem.id,
      ownerToken: ownerLogin.body.accessToken as string,
      gemstoneOnlyToken: gemstoneOnlyLogin.body.accessToken as string,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    await ensurePermissions(ALL_PERMISSIONS);

    const labA = await createTenant(`e2e-testing-a-${runId}`);
    const labB = await createTenant(`e2e-testing-b-${runId}`);
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.ownerToken;
    tokenAGemstoneOnly = labA.gemstoneOnlyToken;
    tokenB = labB.ownerToken;
    gemstoneAId = labA.gemstoneId;
    jewelleryAId = labA.jewelleryItemId;
    gemstoneBId = labB.gemstoneId;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  describe("TestingMethod library", () => {
    it("rejects an unauthenticated create", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .send({ code: "RI", name: "Refractive Index" });
      expect(res.status).toBe(401);
    });

    it("rejects a create with a missing name", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ code: "RI" });
      expect(res.status).toBe(400);
    });

    it("rejects a create from a user without testingmethod:manage", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenAGemstoneOnly}`)
        .send({ code: "RI", name: "Refractive Index" });
      expect(res.status).toBe(403);
    });

    it("creates a testing method, auto-creating version 1", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ code: "RI", name: "Refractive Index Test", description: "Refractometer reading" });

      expect(res.status).toBe(201);
      expect(res.body.code).toBe("RI");
      expect(res.body.versions).toHaveLength(1);
      expect(res.body.versions[0].versionNumber).toBe(1);
      expect(res.body.versions[0].description).toBe("Refractometer reading");
      methodAId = res.body.id;
    });

    it("rejects a duplicate method code for the same laboratory", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ code: "RI", name: "Refractive Index Test (dup)" });
      expect(res.status).toBe(409);
    });

    it("creates a new version without mutating version 1", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/testing-methods/${methodAId}/versions`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ description: "Updated procedure with temperature correction" });

      expect(res.status).toBe(201);
      expect(res.body.versions).toHaveLength(2);
      const v1 = res.body.versions.find((v: { versionNumber: number }) => v.versionNumber === 1);
      const v2 = res.body.versions.find((v: { versionNumber: number }) => v.versionNumber === 2);
      expect(v1.description).toBe("Refractometer reading");
      expect(v2.description).toBe("Updated procedure with temperature correction");
    });

    it("lists only Lab A's testing methods for Lab A's token", async () => {
      const resA = await request(app.getHttpServer())
        .get("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(resA.status).toBe(200);
      expect(resA.body.map((m: { id: string }) => m.id)).toContain(methodAId);

      const resB = await request(app.getHttpServer())
        .get("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenB}`);
      expect(resB.status).toBe(200);
      expect(resB.body).toHaveLength(0);
    });

    it("returns 404 (not 403) when Lab B fetches Lab A's testing method by id", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/testing-methods/${methodAId}`)
        .set("Authorization", `Bearer ${tokenB}`);
      expect(res.status).toBe(404);
    });
  });

  describe("Examination", () => {
    let examinationOnGemstoneId: string;
    let examinationOnJewelleryId: string;

    beforeAll(async () => {
      const method = await prisma.testingMethod.findUniqueOrThrow({
        where: { id: methodAId },
        include: { versions: { orderBy: { versionNumber: "desc" } } },
      });
      versionAId = method.versions[0].id;
    });

    it("rejects an unauthenticated create", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .send({ gemstoneId: gemstoneAId, testingMethodVersionId: versionAId });
      expect(res.status).toBe(401);
    });

    it("rejects a create with neither gemstoneId nor jewelleryItemId set", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ testingMethodVersionId: versionAId });
      expect(res.status).toBe(400);
    });

    it("rejects a create with both gemstoneId and jewelleryItemId set", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ gemstoneId: gemstoneAId, jewelleryItemId: jewelleryAId, testingMethodVersionId: versionAId });
      expect(res.status).toBe(400);
    });

    it("rejects linking a gemstoneId that belongs to another tenant", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ gemstoneId: gemstoneBId, testingMethodVersionId: versionAId });
      expect(res.status).toBe(404);
    });

    it("rejects a testingMethodVersionId that belongs to another tenant", async () => {
      // Create a method for Lab B and try to reference its version from Lab A.
      const labBMethod = await request(app.getHttpServer())
        .post("/api/v1/testing-methods")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({ code: "SPECTRO", name: "Spectroscopy" });

      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ gemstoneId: gemstoneAId, testingMethodVersionId: labBMethod.body.versions[0].id });
      expect(res.status).toBe(404);
    });

    it("creates an Examination against a Gemstone (gemstone:examine)", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ gemstoneId: gemstoneAId, testingMethodVersionId: versionAId, findingsSummary: "Clean, eye-visible inclusions only" });

      expect(res.status).toBe(201);
      expect(res.body.gemstoneId).toBe(gemstoneAId);
      expect(res.body.testingMethodVersion.id).toBe(versionAId);
      expect(res.body.testingMethodVersion.testingMethod.code).toBe("RI");
      expect(res.body.measurements).toHaveLength(0);
      examinationOnGemstoneId = res.body.id;
    });

    it("creates an Examination against a JewelleryItem (jewellery:examine)", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ jewelleryItemId: jewelleryAId, testingMethodVersionId: versionAId });

      expect(res.status).toBe(201);
      expect(res.body.jewelleryItemId).toBe(jewelleryAId);
      examinationOnJewelleryId = res.body.id;
    });

    it("rejects a jewellery examination from a user who only holds gemstone:examine", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenAGemstoneOnly}`)
        .send({ jewelleryItemId: jewelleryAId, testingMethodVersionId: versionAId });
      expect(res.status).toBe(403);
    });

    it("allows a gemstone examination from a user who only holds gemstone:examine", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenAGemstoneOnly}`)
        .send({ gemstoneId: gemstoneAId, testingMethodVersionId: versionAId });
      expect(res.status).toBe(201);
    });

    it("lists only Lab A's examinations for Lab A's token", async () => {
      const resA = await request(app.getHttpServer())
        .get("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(resA.status).toBe(200);
      expect(resA.body.map((e: { id: string }) => e.id)).toEqual(
        expect.arrayContaining([examinationOnGemstoneId, examinationOnJewelleryId]),
      );

      const resB = await request(app.getHttpServer())
        .get("/api/v1/examinations")
        .set("Authorization", `Bearer ${tokenB}`);
      expect(resB.status).toBe(200);
      expect(resB.body).toHaveLength(0);
    });

    it("returns 404 (not 403) when Lab B fetches Lab A's examination by id", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/examinations/${examinationOnGemstoneId}`)
        .set("Authorization", `Bearer ${tokenB}`);
      expect(res.status).toBe(404);
    });

    describe("Measurement", () => {
      it("rejects an unauthenticated measurement record", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .send({ parameterName: "Refractive Index", rawValue: "1.762-1.770" });
        expect(res.status).toBe(401);
      });

      it("rejects recording a measurement on a cross-tenant examination (404, not 403)", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .set("Authorization", `Bearer ${tokenB}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.762-1.770" });
        expect(res.status).toBe(404);
      });

      it("rejects recording a measurement on a jewellery examination from a gemstone-only user", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnJewelleryId}/measurements`)
          .set("Authorization", `Bearer ${tokenAGemstoneOnly}`)
          .send({ parameterName: "Metal purity", rawValue: "92%" });
        expect(res.status).toBe(403);
      });

      let measurement1Id: string;

      it("records a measurement under a Gemstone examination", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.762-1.770", unit: "n" });

        expect(res.status).toBe(201);
        expect(res.body.measurements).toHaveLength(1);
        expect(res.body.measurements[0].parameterName).toBe("Refractive Index");
        expect(res.body.measurements[0].rawValue).toBe("1.762-1.770");
        measurement1Id = res.body.measurements[0].id;
      });

      it("rejects a supersedesId that doesn't belong to this examination", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnJewelleryId}/measurements`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.760-1.768", supersedesId: measurement1Id });
        expect(res.status).toBe(404);
      });

      let measurement2Id: string;

      it("records a correction via supersedesId without deleting the original (insert-only)", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.760-1.768", supersedesId: measurement1Id });

        expect(res.status).toBe(201);
        expect(res.body.measurements).toHaveLength(2);
        const original = res.body.measurements.find((m: { id: string }) => m.id === measurement1Id);
        const correction = res.body.measurements.find((m: { id: string }) => m.id !== measurement1Id);
        expect(original).toBeDefined();
        expect(original.rawValue).toBe("1.762-1.770"); // never edited
        expect(correction.supersedesId).toBe(measurement1Id);
        measurement2Id = correction.id;
      });

      it("rejects superseding a measurement that's already been superseded", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.761-1.769", supersedesId: measurement1Id });
        expect(res.status).toBe(409);
      });

      it("still allows a correction chain to continue from the latest measurement", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/examinations/${examinationOnGemstoneId}/measurements`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ parameterName: "Refractive Index", rawValue: "1.760-1.769", supersedesId: measurement2Id });
        expect(res.status).toBe(201);
        expect(res.body.measurements).toHaveLength(3);
      });
    });
  });
});
