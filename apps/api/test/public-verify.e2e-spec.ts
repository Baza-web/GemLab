import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { CertificateStatus } from "@prisma/client";

/**
 * Public certificate verification e2e suite (docs/qr-verification.md) —
 * real Postgres, no auth header on any request here (these endpoints are
 * intentionally unauthenticated). Covers the full "Verification statuses"
 * contract, that financial data never leaks for JEWELLERY_APPRAISAL, and
 * that every lookup (found or not) writes a VerificationEvent.
 */
describe("Public verify (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let laboratoryId: string;
  let issuedCertificateNumber: string;
  let issuedQrCode: string;
  let revokedCertificateNumber: string;
  let attachedPhotoId: string;
  let advancedReportCertificateNumber: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const slug = `e2e-verify-${runId}`;
    const laboratory = await prisma.laboratory.create({
      data: { name: slug, slug, country: "LK", logoUrl: "https://example.com/logo.png", primaryColor: "#123456" },
    });
    laboratoryId = laboratory.id;

    const permissionKeys = ["certificate:create", "certificate:issue"];
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: "certificate", action: key.split(":")[1] },
      });
    }
    const role = await prisma.role.create({ data: { laboratoryId, key: "TEST_OWNER", name: "Test Owner" } });
    for (const key of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    const user = await prisma.user.create({
      data: {
        laboratoryId,
        email: "owner@example.com",
        fullName: "Test Owner",
        passwordHash: await argon2.hash("LabPassword1!"),
      },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });

    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email: "owner@example.com", password: "LabPassword1!" });
    const token = login.body.accessToken as string;

    const sample = await prisma.sample.create({
      data: { laboratoryId, sampleNumber: `FIX-S-${runId}`, description: "fixture sample" },
    });
    const jewelleryItem = await prisma.jewelleryItem.create({
      data: { laboratoryId, sampleId: sample.id, jewelleryNumber: `FIX-J-${runId}`, description: "ring" },
    });

    const draft = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "JEWELLERY_APPRAISAL",
        jewelleryItemId: jewelleryItem.id,
        data: { metalType: "18K Yellow Gold", grossWeightGrams: 5.2, estimatedValue: 9999, currency: "USD" },
      });
    const issued = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draft.body.id}/issue`)
      .set("Authorization", `Bearer ${token}`);
    issuedCertificateNumber = issued.body.certificateNumber;
    issuedQrCode = issued.body.qrIdentifier.qrCode;

    const photo = await prisma.document.create({
      data: {
        laboratoryId,
        category: "PHOTO",
        storageKey: `${laboratoryId}/gemstone_photo/fixture.jpg`,
        originalFilename: "fixture.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1024,
        uploadedByUserId: user.id,
        attachedToJewelleryItemId: jewelleryItem.id,
      },
    });
    attachedPhotoId = photo.id;

    // A second certificate, directly set to REVOKED via Prisma (simpler
    // fixture setup than going through the real revoke endpoint, which
    // has its own dedicated e2e suite) to prove revoked certificates
    // still verify with status REVOKED, never NOT_FOUND — but with none
    // of a valid certificate's details exposed.
    const draft2 = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "JEWELLERY_APPRAISAL",
        jewelleryItemId: jewelleryItem.id,
        data: { metalType: "Silver", grossWeightGrams: 3 },
      });
    const issued2 = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draft2.body.id}/issue`)
      .set("Authorization", `Bearer ${token}`);
    revokedCertificateNumber = issued2.body.certificateNumber;
    await prisma.certificate.update({
      where: { id: draft2.body.id },
      data: { status: CertificateStatus.REVOKED },
    });

    // A GEMSTONE_IDENTIFICATION certificate using the "Advanced Report"
    // fields (GRL Rating + appraised value folded into this type) — proves
    // appraisedValue/appraisedValueCurrency are redacted the same way
    // JEWELLERY_APPRAISAL's estimatedValue/currency are, while the rating
    // and named-signatory fields (not financial, not personal employee
    // data) remain visible.
    const gemstone = await prisma.gemstone.create({
      data: { laboratoryId, sampleId: sample.id, gemstoneNumber: `FIX-G-${runId}`, species: "Natural corundum" },
    });
    const draft3 = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: gemstone.id,
        data: {
          species: "Natural corundum",
          variety: "Padparadscha",
          grlRating: 90,
          ratingLabel: "Exceptional",
          appraisedValue: 10000,
          appraisedValueCurrency: "USD",
          authorizedBy: "M. Zarook Haniffa, 25 year experienced Sapphire Expert",
        },
      });
    const issued3 = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draft3.body.id}/issue`)
      .set("Authorization", `Bearer ${token}`);
    advancedReportCertificateNumber = issued3.body.certificateNumber;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: laboratoryId } });
    await app.close();
  });

  it("verifies an ISSUED certificate by certificate number as VALID, without leaking financial data", async () => {
    const res = await request(app.getHttpServer()).get(`/api/v1/public/verify/${issuedCertificateNumber}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("VALID");
    expect(res.body.certificateNumber).toBe(issuedCertificateNumber);
    expect(res.body.laboratory.name).toContain("e2e-verify");
    expect(res.body.data.metalType).toBe("18K Yellow Gold");
    expect(res.body.data.estimatedValue).toBeUndefined();
    expect(res.body.data.currency).toBeUndefined();
    expect(res.body.photos).toEqual([{ id: attachedPhotoId, originalFilename: "fixture.jpg" }]);
  });

  it("redacts appraisedValue/appraisedValueCurrency from a GEMSTONE_IDENTIFICATION 'Advanced Report', but keeps the rating and named signatory", async () => {
    const res = await request(app.getHttpServer()).get(
      `/api/v1/public/verify/${advancedReportCertificateNumber}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("VALID");
    expect(res.body.data.grlRating).toBe(90);
    expect(res.body.data.ratingLabel).toBe("Exceptional");
    expect(res.body.data.authorizedBy).toBe("M. Zarook Haniffa, 25 year experienced Sapphire Expert");
    expect(res.body.data.appraisedValue).toBeUndefined();
    expect(res.body.data.appraisedValueCurrency).toBeUndefined();
  });

  it("serves a signed photo URL for a photo attached to the certificate's subject", async () => {
    const res = await request(app.getHttpServer()).get(
      `/api/v1/public/verify/${issuedCertificateNumber}/photos/${attachedPhotoId}`,
    );
    expect(res.status).toBe(200);
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url).toContain("http");
  });

  it("404s a photo id that isn't attached to that certificate's subject", async () => {
    const res = await request(app.getHttpServer()).get(
      `/api/v1/public/verify/${issuedCertificateNumber}/photos/00000000-0000-0000-0000-000000000000`,
    );
    expect(res.status).toBe(404);
  });

  it("404s any photo lookup against a certificate number that doesn't exist", async () => {
    const res = await request(app.getHttpServer()).get(
      `/api/v1/public/verify/NOPE-9999-000000/photos/${attachedPhotoId}`,
    );
    expect(res.status).toBe(404);
  });

  it("verifies the same certificate by its QR token as VALID", async () => {
    const res = await request(app.getHttpServer()).get(`/api/v1/public/verify/qr/${issuedQrCode}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("VALID");
    expect(res.body.certificateNumber).toBe(issuedCertificateNumber);
  });

  it("returns NOT_FOUND for a certificate number that doesn't exist", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/public/verify/NOPE-9999-000000");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("NOT_FOUND");
    expect(res.body.certificateNumber).toBeUndefined();
  });

  it("returns NOT_FOUND for a QR token that fails its check digit, without a DB round trip finding anything", async () => {
    const mutated = issuedQrCode[0] === "1" ? `2${issuedQrCode.slice(1)}` : `1${issuedQrCode.slice(1)}`;
    const res = await request(app.getHttpServer()).get(`/api/v1/public/verify/qr/${mutated}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("NOT_FOUND");
  });

  it("verifies a REVOKED certificate as REVOKED, not NOT_FOUND, with none of a valid certificate's details", async () => {
    const res = await request(app.getHttpServer()).get(`/api/v1/public/verify/${revokedCertificateNumber}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("REVOKED");
    expect(res.body.certificateNumber).toBe(revokedCertificateNumber);
    // Never presents as valid: no subject, certificate data, or photos —
    // and never a revocation reason or who revoked it (not in this
    // response shape at all).
    expect(res.body.subject).toBeUndefined();
    expect(res.body.data).toBeUndefined();
    expect(res.body.photos).toBeUndefined();
    expect(res.body.reason).toBeUndefined();
  });

  it("refuses a REVOKED certificate's photo even with a previously-valid documentId", async () => {
    const res = await request(app.getHttpServer()).get(
      `/api/v1/public/verify/${revokedCertificateNumber}/photos/${attachedPhotoId}`,
    );
    expect(res.status).toBe(404);
  });

  it("writes a VerificationEvent for every lookup, success or not", async () => {
    const before = await prisma.verificationEvent.count();
    await request(app.getHttpServer()).get(`/api/v1/public/verify/${issuedCertificateNumber}`);
    await request(app.getHttpServer()).get("/api/v1/public/verify/DOES-NOT-EXIST-000000");
    const after = await prisma.verificationEvent.count();
    expect(after - before).toBe(2);

    const event = await prisma.verificationEvent.findFirst({
      where: { queryValue: issuedCertificateNumber },
      orderBy: { createdAt: "desc" },
    });
    expect(event).toBeTruthy();
    expect(event?.resultStatus).toBe("VALID");
    expect(event?.lookupType).toBe("CERTIFICATE_NUMBER");
    // Never the raw IP — only a hash.
    expect(event?.ipHash).not.toBe("::1");
    expect(event?.ipHash).not.toBe("127.0.0.1");
  });
});
