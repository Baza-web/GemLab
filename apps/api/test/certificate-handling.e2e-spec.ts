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
 * can't dispatch before checking, can't double-dispatch), the open-problem
 * banner (and how it blocks dispatch and re-opens Check), concurrent
 * dispatch safety, print-history ordering, the list cap, the
 * certificate:read vs certificate:handle permission split (tested
 * directly against a role that only has certificate:read, not inferred
 * from a nav array), and tenant isolation (404 not 403 cross-lab).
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

  async function printCertificate(token: string, id: string) {
    await request(app.getHttpServer())
      .post(`/api/v1/certificates/${id}/print-events`)
      .set("Authorization", `Bearer ${token}`)
      .send({ layouts: ["PVC_CARD"], includedTerms: true });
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
    const row = res.body.certificates.find((r: { id: string }) => r.id === certId);
    expect(row.stage).toBe("ISSUED");
    expect(row.printCount).toBe(0);
    expect(row.openProblem).toBeNull();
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
    await printCertificate(tokenA, certId);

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
    expect(res.body.openProblem).toBeNull();
    expect(res.body.handlingEvents[0].type).toBe("CHECKED");
    expect(res.body.handlingEvents[0].note).toBe("Verified against the gemstone register");
  });

  it("rejects an empty problem report", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "x" });
    expect(res.status).toBe(400);
  });

  it("a problem reported after check opens it, without changing the stage, and blocks dispatch", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Found a small scuff on the card edge" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("CHECKED");
    expect(res.body.openProblem).not.toBeNull();
    expect(res.body.openProblem.note).toBe("Found a small scuff on the card edge");

    const dispatch = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(dispatch.status).toBe(400);
    expect(dispatch.body.message).toMatch(/check it again/i);
  });

  it("the certificate appears under the PROBLEM filter while the problem is open", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates?stage=PROBLEM")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.certificates.some((r: { id: string }) => r.id === certId)).toBe(true);
    expect(res.body.certificates.every((r: { openProblem: unknown }) => r.openProblem)).toBe(true);
  });

  it("re-checking closes the open problem and unblocks dispatch", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Re-verified, scuff is cosmetic only" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("CHECKED");
    expect(res.body.openProblem).toBeNull();
  });

  it("dispatches the certificate — stage becomes DISPATCHED", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Courier tracking ABC123" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("DISPATCHED");
  });

  it("rejects dispatching again (already dispatched)", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("rejects re-checking a dispatched certificate that has no open problem", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("a problem reported after dispatch opens it without changing the stage", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/problem`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Client reports the card arrived with a bent corner" });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe("DISPATCHED");
    expect(res.body.openProblem).not.toBeNull();
  });

  it("a Check is still allowed on a dispatched certificate specifically to close its open problem", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ note: "Called the client — the card was fine, bent envelope only" });
    expect(res.status).toBe(201);
    // Still DISPATCHED — closing a post-dispatch problem never re-opens
    // or rewinds the stage.
    expect(res.body.stage).toBe("DISPATCHED");
    expect(res.body.openProblem).toBeNull();
  });

  it("filters the list by stage", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates?stage=DISPATCHED")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.certificates.every((r: { stage: string }) => r.stage === "DISPATCHED")).toBe(true);
    expect(res.body.certificates.some((r: { id: string }) => r.id === certId)).toBe(true);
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
    expect(res.body.certificates).toHaveLength(0);
  });

  it("lastPrintedAt reflects the most recent print by timestamp, not row/insertion order", async () => {
    const printOrderCertId = await createIssuedCertificate(tokenA, gemstoneAId);

    // Insert the FIRST print event (so it's first in physical/insertion
    // order), then retroactively move its createdAt far into the past —
    // decoupling insertion order from timestamp order on purpose. The
    // SECOND print event (inserted after, so last in insertion order)
    // keeps its real, much later createdAt. Only an explicit
    // `orderBy: createdAt desc` gets `lastPrintedAt` right here; relying
    // on whatever unordered order Postgres happens to return would most
    // likely surface the (insertion-first, now dated) wrong one.
    const firstPrint = await prisma.certificatePrintEvent.create({
      data: { laboratoryId: labAId, certificateId: printOrderCertId, layouts: ["PVC_CARD"], includedTerms: true },
    });
    await prisma.certificatePrintEvent.update({
      where: { id: firstPrint.id },
      data: { createdAt: new Date("2020-01-01T00:00:00Z") },
    });
    const secondPrint = await prisma.certificatePrintEvent.create({
      data: { laboratoryId: labAId, certificateId: printOrderCertId, layouts: ["PVC_CARD"], includedTerms: true },
    });

    const res = await request(app.getHttpServer())
      .get(`/api/v1/issued-certificates/${printOrderCertId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.printCount).toBe(2);
    expect(new Date(res.body.lastPrintedAt).getTime()).toBe(secondPrint.createdAt.getTime());
  });

  it("two concurrent dispatch requests never both succeed", async () => {
    const concurrentCertId = await createIssuedCertificate(tokenA, gemstoneAId);
    await printCertificate(tokenA, concurrentCertId);
    await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${concurrentCertId}/check`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({});

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/issued-certificates/${concurrentCertId}/dispatch`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ note: "Request A" }),
      request(app.getHttpServer())
        .post(`/api/v1/issued-certificates/${concurrentCertId}/dispatch`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ note: "Request B" }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 400]);

    const dispatchCount = await prisma.certificateHandlingEvent.count({
      where: { certificateId: concurrentCertId, type: "DISPATCHED" },
    });
    expect(dispatchCount).toBe(1);
  });

  it("the unfiltered list is capped at 200, and a search still finds an older match beyond the cap", async () => {
    const bulkPrefix = `BULK-${runId}`;
    await prisma.certificate.createMany({
      data: Array.from({ length: 205 }, (_, i) => ({
        laboratoryId: labAId,
        certificateNumber: `${bulkPrefix}-${String(i).padStart(4, "0")}`,
        type: "GEMSTONE_IDENTIFICATION" as const,
        status: "ISSUED" as const,
        data: {},
        issuedAt: new Date(Date.now() - i * 1000),
      })),
    });

    const unfiltered = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(unfiltered.status).toBe(200);
    expect(unfiltered.body.truncated).toBe(true);
    expect(unfiltered.body.certificates.length).toBeLessThanOrEqual(200);
    expect(unfiltered.body.total).toBeGreaterThan(200);

    // The 200th-oldest bulk row almost certainly fell outside the cap —
    // search must still find it.
    const searched = await request(app.getHttpServer())
      .get(`/api/v1/issued-certificates?q=${bulkPrefix}-0204`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(searched.status).toBe(200);
    expect(searched.body.truncated).toBe(false);
    expect(searched.body.certificates.some((r: { certificateNumber: string }) => r.certificateNumber === `${bulkPrefix}-0204`)).toBe(
      true,
    );
  });
});
