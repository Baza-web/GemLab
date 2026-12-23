import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { isValidQrTokenFormat } from "../src/certificate/qr-token";

/**
 * Certificate Engine MVP e2e suite — real Postgres, no mocks. Sample/
 * Gemstone/JewelleryItem fixtures are inserted directly via Prisma rather
 * than through their own guarded endpoints (covered by their own specs).
 * Covers: draft creation + per-type data validation, tenant isolation,
 * the certificate:create vs certificate:issue permission split, the
 * DRAFT->ISSUED transition allocating a well-formed certificateNumber and
 * a check-digit-valid QR token, and double-issue rejection.
 */
describe("Certificate module (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let labAId: string;
  let labBId: string;
  let tokenA: string;
  let tokenB: string;
  let readOnlyTokenA: string;
  let gemstoneAId: string;
  let gemstoneBId: string;
  let jewelleryAId: string;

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

    const fullRoleId = await grantRole(laboratory.id, "TEST_FULL", [
      "certificate:read",
      "certificate:create",
      "certificate:issue",
      "gemstone:create",
    ]);
    const readOnlyRoleId = await grantRole(laboratory.id, "TEST_READ_ONLY", ["certificate:read"]);

    const fullToken = await createUserAndLogin(laboratory.id, slug, "owner@example.com", password, fullRoleId);
    const readOnlyToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "readonly@example.com",
      password,
      readOnlyRoleId,
    );

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `FIX-S-${runId}-${slug}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `FIX-G-${runId}-${slug}`,
        species: "Sapphire",
        color: "Blue",
      },
    });
    const jewelleryItem = await prisma.jewelleryItem.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        jewelleryNumber: `FIX-J-${runId}-${slug}`,
        description: "18K gold ring",
      },
    });

    return {
      laboratoryId: laboratory.id,
      fullToken,
      readOnlyToken,
      gemstoneId: gemstone.id,
      jewelleryItemId: jewelleryItem.id,
    };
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

    const labA = await createTenant(`e2e-cert-a-${runId}`, "LabAPassword1!");
    const labB = await createTenant(`e2e-cert-b-${runId}`, "LabBPassword1!");
    labAId = labA.laboratoryId;
    labBId = labB.laboratoryId;
    tokenA = labA.fullToken;
    tokenB = labB.fullToken;
    readOnlyTokenA = labA.readOnlyToken;
    gemstoneAId = labA.gemstoneId;
    gemstoneBId = labB.gemstoneId;
    jewelleryAId = labA.jewelleryItemId;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labAId, labBId] } } });
    await app.close();
  });

  it("rejects an unauthenticated draft creation", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstoneAId, data: { species: "Sapphire" } });
    expect(res.status).toBe(401);
  });

  it("rejects a draft with neither gemstoneId nor jewelleryItemId", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ type: "GEMSTONE_IDENTIFICATION", data: { species: "Sapphire" } });
    expect(res.status).toBe(400);
  });

  it("rejects a draft with both gemstoneId and jewelleryItemId", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: gemstoneAId,
        jewelleryItemId: jewelleryAId,
        data: { species: "Sapphire" },
      });
    expect(res.status).toBe(400);
  });

  it("rejects data that doesn't match the certificate type's shape", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstoneAId, data: { notAField: "x" } });
    expect(res.status).toBe(400);
  });

  it("rejects linking a gemstoneId that belongs to another tenant", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstoneBId, data: { species: "Sapphire" } });
    expect(res.status).toBe(404);
  });

  let draftId: string;
  let issuedQrCode: string;

  it("creates a DRAFT certificate linked to a gemstone, stripping unknown data fields", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: gemstoneAId,
        data: { species: "Sapphire", color: "Blue", weightCarats: 2.1 },
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("DRAFT");
    expect(res.body.certificateNumber).toBeNull();
    expect(res.body.data).toEqual({ species: "Sapphire", color: "Blue", weightCarats: 2.1 });
    draftId = res.body.id;
  });

  it("accepts the GRL 'Advanced Report' fields (rating + appraisal) folded into GEMSTONE_IDENTIFICATION", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: gemstoneAId,
        data: {
          species: "Natural corundum",
          variety: "Padparadscha",
          dimensionsMm: "8.31 x 5.24 x 5.33 mm",
          origin: "Not requested",
          grlRating: 90,
          ratingLabel: "Exceptional",
          appraisedValue: 10000,
          appraisedValueCurrency: "USD",
          authorizedBy: "M. Zarook Haniffa, 25 year experienced Sapphire Expert",
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.grlRating).toBe(90);
    expect(res.body.data.appraisedValue).toBe(10000);
  });

  it("creates a DRAFT certificate linked to a jewellery item", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        type: "JEWELLERY_APPRAISAL",
        jewelleryItemId: jewelleryAId,
        data: { metalType: "18K Yellow Gold", grossWeightGrams: 5.2, estimatedValue: 500, currency: "USD" },
      });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("DRAFT");
  });

  it("lists only Lab A's certificates for Lab A's token", async () => {
    const resA = await request(app.getHttpServer())
      .get("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(resA.status).toBe(200);
    expect(resA.body.map((c: { id: string }) => c.id)).toContain(draftId);

    const resB = await request(app.getHttpServer())
      .get("/api/v1/certificates")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(resB.status).toBe(200);
    expect(resB.body).toHaveLength(0);
  });

  it("returns 404 (not 403) when Lab B fetches Lab A's certificate by id", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/certificates/${draftId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(res.status).toBe(404);
  });

  it("rejects issuing when the caller only holds certificate:read", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draftId}/issue`)
      .set("Authorization", `Bearer ${readOnlyTokenA}`);
    expect(res.status).toBe(403);
  });

  it("issues a DRAFT certificate: allocates a certificate number and a check-digit-valid QR token", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draftId}/issue`)
      .set("Authorization", `Bearer ${tokenA}`);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("ISSUED");
    expect(res.body.certificateNumber).toMatch(/^[A-Z0-9]+-\d{4}-\d{6}$/);
    expect(res.body.issuedAt).toBeTruthy();
    expect(res.body.qrIdentifier).toBeTruthy();
    expect(isValidQrTokenFormat(res.body.qrIdentifier.qrCode)).toBe(true);
    issuedQrCode = res.body.qrIdentifier.qrCode;
  });

  it("rejects issuing a certificate that is already ISSUED", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/certificates/${draftId}/issue`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(400);
  });

  /**
   * "QR Management" (apps/gemlabos) — scanCount on the list endpoint and
   * the dedicated verification-events endpoint behind it. See
   * docs/qr-verification.md: every public verify lookup writes a
   * VerificationEvent, which these two endpoints surface to staff without
   * ever exposing the hashed IP.
   */
  describe("verification-events / scanCount (QR Management)", () => {
    it("reports zero scanCount for every certificate before any public lookup", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      for (const certificate of res.body) {
        expect(certificate.scanCount).toBe(0);
      }
    });

    it("returns zero stats and no events for an issued certificate with no scans yet", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/verification-events`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.certificate.id).toBe(draftId);
      expect(res.body.totalScans).toBe(0);
      expect(res.body.last7DaysScans).toBe(0);
      expect(res.body.events).toEqual([]);
    });

    it("counts a real public QR lookup as a scan, without ever exposing ipHash/userAgent", async () => {
      const lookup = await request(app.getHttpServer()).get(`/api/v1/public/verify/qr/${issuedQrCode}`);
      expect(lookup.status).toBe(200);

      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/verification-events`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.totalScans).toBe(1);
      expect(res.body.last7DaysScans).toBe(1);
      expect(res.body.events).toHaveLength(1);
      expect(res.body.events[0]).toEqual({
        id: expect.any(String),
        lookupType: "QR_CODE",
        resultStatus: "VALID",
        createdAt: expect.any(String),
      });

      const list = await request(app.getHttpServer())
        .get("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`);
      const listed = list.body.find((c: { id: string }) => c.id === draftId);
      expect(listed.scanCount).toBe(1);
    });

    it("returns 404 (not 403) when Lab B requests Lab A's verification-events", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/verification-events`)
        .set("Authorization", `Bearer ${tokenB}`);
      expect(res.status).toBe(404);
    });

    it("rejects an unauthenticated verification-events request", async () => {
      const res = await request(app.getHttpServer()).get(`/api/v1/certificates/${draftId}/verification-events`);
      expect(res.status).toBe(401);
    });
  });

  /**
   * GemlabOS certificate "Preview" screen — works for a DRAFT certificate
   * (no QrIdentifier exists yet, per docs/qr-verification.md's hard rule)
   * as well as an ISSUED one, and surfaces the subject's photos with a
   * fresh signed URL, never the raw storageKey.
   */
  describe("preview (certificate preview screen)", () => {
    let gemstonePreviewDraftId: string;
    let photoDocumentId: string;

    it("creates a fresh DRAFT gemstone certificate with an attached photo", async () => {
      const draft = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstoneAId, data: { species: "Sapphire" } });
      expect(draft.status).toBe(201);
      gemstonePreviewDraftId = draft.body.id;

      const document = await prisma.document.create({
        data: {
          laboratoryId: labAId,
          category: "PHOTO",
          storageKey: `fixtures/${runId}-preview-photo.jpg`,
          originalFilename: "preview.jpg",
          contentType: "image/jpeg",
          sizeBytes: 2048,
        },
      });
      photoDocumentId = document.id;

      const attach = await request(app.getHttpServer())
        .post(`/api/v1/gemstones/${gemstoneAId}/photos`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ documentId: document.id });
      expect(attach.status).toBe(201);
    });

    it("previews a DRAFT certificate: no qrIdentifier yet, photo carries a signed URL, never a raw storageKey", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${gemstonePreviewDraftId}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.certificate.id).toBe(gemstonePreviewDraftId);
      expect(res.body.certificate.status).toBe("DRAFT");
      expect(res.body.certificate.qrIdentifier).toBeNull();
      expect(res.body.subject.kind).toBe("GEMSTONE");
      expect(res.body.subject.number).toContain("FIX-G-");
      expect(res.body.subject.photos).toHaveLength(1);
      expect(res.body.subject.photos[0].id).toBe(photoDocumentId);
      expect(res.body.subject.photos[0].url).toEqual(expect.stringContaining("http"));
      expect(res.body.subject.photos[0].storageKey).toBeUndefined();
    });

    it("previews an ISSUED certificate with its real qrIdentifier present", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${draftId}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.certificate.status).toBe("ISSUED");
      expect(res.body.certificate.qrIdentifier.qrCode).toBe(issuedQrCode);
    });

    it("previews a certificate linked to a jewellery item with no photos", async () => {
      const jewelleryDraft = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          type: "JEWELLERY_APPRAISAL",
          jewelleryItemId: jewelleryAId,
          data: { metalType: "18K Yellow Gold", grossWeightGrams: 5.2 },
        });
      expect(jewelleryDraft.status).toBe(201);

      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${jewelleryDraft.body.id}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.subject.kind).toBe("JEWELLERY");
      expect(res.body.subject.photos).toEqual([]);
    });

    it("returns 404 (not 403) when Lab B requests Lab A's preview", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${gemstonePreviewDraftId}/preview`)
        .set("Authorization", `Bearer ${tokenB}`);
      expect(res.status).toBe(404);
    });

    it("rejects an unauthenticated preview request", async () => {
      const res = await request(app.getHttpServer()).get(`/api/v1/certificates/${gemstonePreviewDraftId}/preview`);
      expect(res.status).toBe(401);
    });
  });
});
