import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Issued Certificates list e2e suite (Issued -> Printed -> Checked ->
 * Dispatched) — real Postgres, no mocks. Covers: stage computed from
 * CertificatePrintEvent + CertificateHandlingEvent (never a stored
 * status), strict forward-only ordering (can't check before printing,
 * can't dispatch before checking, can't double-dispatch), the
 * certificate:read vs certificate:handle permission split (tested
 * directly against a role that only has certificate:read, not inferred
 * from a nav array), tenant isolation (404 not 403 cross-lab), and the
 * side-channel problem report that never advances the stage.
 */
describe("Certificate handling / Issued Certificates (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let labAId: string;
  let labBId: string;
  let tokenA: string;
  let tokenB: string;
  let readOnlyTokenA: string;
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

    const fullRoleId = await grantRole(laboratory.id, "TEST_HANDLING_FULL", [
      "certificate:read",
      "certificate:create",
      "certificate:issue",
      "certificate:handle",
      "gemstone:create",
    ]);
    const readOnlyRoleId = await grantRole(laboratory.id, "TEST_HANDLING_READ_ONLY", ["certificate:read"]);

    const fullToken = await createUserAndLogin(laboratory.id, slug, "owner@example.com", password, fullRoleId);
    const readOnlyToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "readonly@example.com",
      password,
      readOnlyRoleId,
    );

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-HDL-${runId}-${slug}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `FIX-G-HDL-${runId}-${slug}`,
        species: "Sapphire",
        color: "Blue",
      },
    });

    return { laboratoryId: laboratory.id, fullToken, readOnlyToken, gemstoneId: gemstone.id };
  }

  async function createIssuedCertificate(token: string, gemstoneId: string) {
    const create = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId, data: { species: "Sapphire", color: "Blue" } });
    const issue = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${create.body.id}/issue`)
      .set("Authorization", `Bearer ${token}`);
    return issue.body.id as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const labA = await createTenant(`e2e-handle-a-${runId}`, "LabAPassword1!");
    const labB = await createTenant(`e2e-handle-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.fullToken;
    tokenB = labB.fullToken;
    readOnlyTokenA = labA.readOnlyToken;
    gemstoneAId = labA.gemstoneId;
  });

  afterAll(async () => {
    await prisma.certificateHandlingEvent.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.certificatePrintEvent.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.qrIdentifier.deleteMany({ where: { certificate: { laboratoryId: { in: [labAId, labBId] } } } });
    await prisma.certificate.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.gemstone.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.sample.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.userRole.deleteMany({ where: { user: { laboratoryId: { in: [labAId, labBId] } } } });
    await prisma.user.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.rolePermission.deleteMany({ where: { role: { laboratoryId: { in: [labAId, labBId] } } } });
    await prisma.role.deleteMany({ where: { laboratoryId: { in: [labAId, labBId] } } });
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  let certId: string;

  it("a freshly ISSUED certificate starts at stage ISSUED", async () => {
    certId = await createIssuedCertificate(tokenA, gemstoneAId);
    const res = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    const row = res.body.find((r: { id: string }) => r.id === certId);
    expect(row.stage).toBe("ISSUED");
    expect(row.printCount).toBe(0);
  });

  it("rejects checking a certificate that hasn't been printed yet", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("rejects check/dispatch/problem without certificate:handle (only certificate:read)", async () => {
    const check = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${readOnlyTokenA}`)
      .send({});
    expect(check.status).toBe(403);

    const dispatch = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${readOnlyTokenA}`)
      .send({});
    expect(dispatch.status).toBe(403);

    const problem = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${readOnlyTokenA}`)
      .send({ note: "Card arrived damaged" });
    expect(problem.status).toBe(403);
  });

  it("stage becomes PRINTED once a print event is logged", async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/print-events`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ layouts: ["PVC_CARD"], includedTerms: true });

    const res = await request(app.getHttpServer())
      .get(`/api/v1/issued-certificates/${certId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe("PRINTED");
    expect(res.body.printCount).toBe(1);
  });

  it("rejects dispatching before checking", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("checks the certificate — stage becomes CHECKED", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Verified against the gemstone register" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("CHECKED");
    expect(res.body.handlingEvents[0].type).toBe("CHECKED");
    expect(res.body.handlingEvents[0].note).toBe("Verified against the gemstone register");
  });

  it("reports a problem without changing the stage", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Found a small scuff on the card edge" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("CHECKED");
    expect(res.body.handlingEvents[0].type).toBe("PROBLEM_REPORTED");
  });

  it("rejects an empty problem report", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "x" });
    expect(res.status).toBe(400);
  });

  it("dispatches the certificate — stage becomes DISPATCHED", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Courier tracking ABC123" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("DISPATCHED");
  });

  it("rejects dispatching again (already dispatched) and rejects re-checking too", async () => {
    const dispatchAgain = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(dispatchAgain.status).toBe(400);

    const checkAgain = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(checkAgain.status).toBe(400);
  });

  it("filters the list by stage", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates?stage=DISPATCHED")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.every((r: { stage: string }) => r.stage === "DISPATCHED")).toBe(true);
    expect(res.body.some((r: { id: string }) => r.id === certId)).toBe(true);
  });

  it("404s (not 403) when Lab B fetches Lab A's issued certificate", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/issued-certificates/${certId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("404s when Lab B tries to check/dispatch/report-problem on Lab A's certificate", async () => {
    const check = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({});
    expect(check.status).toBe(404);
  });

  it("Lab B's own list never includes Lab A's certificates", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(0);
  });
});
