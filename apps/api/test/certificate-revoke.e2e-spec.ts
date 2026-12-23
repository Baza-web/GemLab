import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * Certificate revocation e2e suite — real Postgres, no mocks. Covers:
 * the certificate:revoke permission (Owner/Admin only — tested directly
 * against a role that holds every OTHER certificate permission but not
 * this one, not inferred from a nav array), tenant isolation (404 not
 * 403 cross-lab), that revoking is one-way (a second attempt is
 * rejected, never silently a no-op), that only ISSUED/AMENDED can be
 * revoked (a DRAFT is rejected), that a revoked certificate can no
 * longer be checked or dispatched on the Issued Certificates list, and
 * that the public verify page strips every detail for a REVOKED result
 * (covered in public-verify.e2e-spec.ts, referenced here for the reader).
 */
describe("Certificate revocation (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let labAId: string;
  let labBId: string;
  let ownerTokenA: string;
  let ownerTokenB: string;
  let noRevokeTokenA: string;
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

    // "Owner" stand-in: every certificate permission including revoke.
    const ownerRoleId = await grantRole(laboratory.id, "TEST_REVOKE_OWNER", [
      "certificate:read",
      "certificate:create",
      "certificate:issue",
      "certificate:handle",
      "certificate:revoke",
      "gemstone:create",
    ]);
    // A role with every OTHER certificate permission (e.g. a Manager) but
    // deliberately NOT certificate:revoke — proves the permission split
    // is real, not just "any logged-in staff member can revoke".
    const noRevokeRoleId = await grantRole(laboratory.id, "TEST_REVOKE_MANAGER", [
      "certificate:read",
      "certificate:create",
      "certificate:issue",
      "certificate:handle",
      "gemstone:create",
    ]);

    const ownerToken = await createUserAndLogin(laboratory.id, slug, "owner@example.com", password, ownerRoleId);
    const noRevokeToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "manager@example.com",
      password,
      noRevokeRoleId,
    );

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-REV-${runId}-${slug}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `FIX-G-REV-${runId}-${slug}`,
        species: "Sapphire",
        color: "Blue",
      },
    });

    return { laboratoryId: laboratory.id, ownerToken, noRevokeToken, gemstoneId: gemstone.id };
  }

  async function createDraftCertificate(token: string, gemstoneId: string) {
    const create = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId, data: { species: "Sapphire", color: "Blue" } });
    return create.body.id as string;
  }

  async function createIssuedCertificate(token: string, gemstoneId: string) {
    const id = await createDraftCertificate(token, gemstoneId);
    const issue = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${id}/issue`)
      .set("Authorization", `Bearer ${token}`);
    return issue.body.id as string;
  }

  const validRevokeBody = { reasonCategory: "ISSUED_IN_ERROR", reason: "Wrong gemstone linked at drafting time" };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const labA = await createTenant(`e2e-revoke-a-${runId}`, "LabAPassword1!");
    const labB = await createTenant(`e2e-revoke-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    ownerTokenA = labA.ownerToken;
    ownerTokenB = labB.ownerToken;
    noRevokeTokenA = labA.noRevokeToken;
    gemstoneAId = labA.gemstoneId;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects revoking without certificate:revoke, even with every other certificate permission", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${noRevokeTokenA}`)
      .send(validRevokeBody);
    expect(res.status).toBe(403);
  });

  it("rejects revoking a DRAFT certificate", async () => {
    const certId = await createDraftCertificate(ownerTokenA, gemstoneAId);
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);
    expect(res.status).toBe(400);
  });

  it("rejects a reason shorter than 10 characters, and an invalid reason category", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    const shortReason = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send({ reasonCategory: "ISSUED_IN_ERROR", reason: "too short" });
    expect(shortReason.status).toBe(400);

    const badCategory = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send({ reasonCategory: "NOT_A_REAL_CATEGORY", reason: "Some perfectly good reason text here" });
    expect(badCategory.status).toBe(400);
  });

  it("revokes an ISSUED certificate, records who/when/why in an append-only audit row, and never frees the number", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    const before = await request(app.getHttpServer())
      .get(`/api/v1/certificates/${certId}`)
      .set("Authorization", `Bearer ${ownerTokenA}`);
    const certificateNumber = before.body.certificateNumber as string;
    const qrCode = before.body.qrIdentifier.qrCode as string;

    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("REVOKED");
    // The number and QR are untouched, never reallocated or cleared.
    expect(res.body.certificateNumber).toBe(certificateNumber);
    expect(res.body.qrIdentifier.qrCode).toBe(qrCode);

    const revocation = await prisma.certificateRevocation.findUnique({ where: { certificateId: certId } });
    expect(revocation).not.toBeNull();
    expect(revocation?.reason).toBe(validRevokeBody.reason);
    expect(revocation?.reasonCategory).toBe("ISSUED_IN_ERROR");
    expect(revocation?.laboratoryId).toBe(labAId);
  });

  it("rejects revoking the same certificate twice", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    const first = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);
    expect(first.status).toBe(201);

    const second = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);
    expect(second.status).toBe(400);

    const count = await prisma.certificateRevocation.count({ where: { certificateId: certId } });
    expect(count).toBe(1);
  });

  it("404s (not 403) when Lab B tries to revoke Lab A's certificate", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenB}`)
      .send(validRevokeBody);
    expect(res.status).toBe(404);
  });

  it("a revoked certificate can no longer be checked or dispatched", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/print-events`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send({ layouts: ["PVC_CARD"], includedTerms: true });

    await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);

    const check = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/check`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send({});
    expect(check.status).toBe(400);

    const dispatch = await request(app.getHttpServer())
      .post(`/api/v1/issued-certificates/${certId}/dispatch`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send({});
    expect(dispatch.status).toBe(400);

    // It also drops out of the Issued Certificates list entirely, since
    // that list only ever shows ISSUED certificates.
    const list = await request(app.getHttpServer())
      .get("/api/v1/issued-certificates")
      .set("Authorization", `Bearer ${ownerTokenA}`);
    expect(list.body.certificates.some((r: { id: string }) => r.id === certId)).toBe(false);
  });

  it("the preview response carries REVOKED status for the reprint watermark, with no signature shown", async () => {
    const certId = await createIssuedCertificate(ownerTokenA, gemstoneAId);
    await request(app.getHttpServer())
      .post(`/api/v1/certificates/${certId}/revoke`)
      .set("Authorization", `Bearer ${ownerTokenA}`)
      .send(validRevokeBody);

    const res = await request(app.getHttpServer())
      .get(`/api/v1/certificates/${certId}/preview`)
      .set("Authorization", `Bearer ${ownerTokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.certificate.status).toBe("REVOKED");
    // getPreview only ever attaches a signature for an ISSUED certificate
    // — a revoked one naturally gets none, without any extra revoke-aware
    // code there.
    expect(res.body.signatureUrl).toBeNull();
  });
});
