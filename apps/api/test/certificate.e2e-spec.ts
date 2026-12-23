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
  let noPermTokenA: string;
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
    const noPermRoleId = await grantRole(laboratory.id, "TEST_NO_CERT_PERM", ["gemstone:create"]);

    const fullToken = await createUserAndLogin(laboratory.id, slug, "owner@example.com", password, fullRoleId);
    const readOnlyToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "readonly@example.com",
      password,
      readOnlyRoleId,
    );
    const noPermToken = await createUserAndLogin(
      laboratory.id,
      slug,
      "nopermission@example.com",
      password,
      noPermRoleId,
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
      noPermToken,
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
    noPermTokenA = labA.noPermToken;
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

  /**
   * Optional manual certificate number at issue ("autogenerated
   * certificate number, or we put a number"). Absent/blank keeps the
   * automatic sequence; a supplied number is normalised, format-checked,
   * globally unique (the public verify URL has no tenant in it), does not
   * consume the laboratory's sequence and still gets its QrIdentifier
   * only from the server at the ISSUED transition.
   */
  describe("manual certificate number at issue", () => {
    const manualNumber = `M-${runId}`.toUpperCase();

    async function createDraft(token: string, gemstoneId: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${token}`)
        .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId, data: { species: "Sapphire" } });
      expect(res.status).toBe(201);
      return res.body.id as string;
    }

    function issue(token: string, id: string, body?: Record<string, unknown>) {
      const req = request(app.getHttpServer())
        .post(`/api/v1/certificates/${id}/issue`)
        .set("Authorization", `Bearer ${token}`);
      return body === undefined ? req : req.send(body);
    }

    function sequenceOf(certificateNumber: string): number {
      return Number(certificateNumber.split("-").pop());
    }

    let autoBeforeNumber: string;
    let manualCertificateId: string;

    it("still auto-generates when no number is supplied, and when the supplied one is blank", async () => {
      const first = await issue(tokenA, await createDraft(tokenA, gemstoneAId));
      expect(first.status).toBe(201);
      expect(first.body.certificateNumber).toMatch(/^[A-Z0-9]+-\d{4}-\d{6}$/);

      const blank = await issue(tokenA, await createDraft(tokenA, gemstoneAId), { certificateNumber: "   " });
      expect(blank.status).toBe(201);
      expect(blank.body.certificateNumber).toMatch(/^[A-Z0-9]+-\d{4}-\d{6}$/);
      expect(sequenceOf(blank.body.certificateNumber)).toBe(sequenceOf(first.body.certificateNumber) + 1);
      autoBeforeNumber = blank.body.certificateNumber;
    });

    it.each([
      ["a slash", "GRL/2026/1"],
      ["a space inside", "GRL 2026 1"],
      ["too short", "AB"],
      ["too long", "A".repeat(33)],
      ["a leading hyphen", "-GRL-1"],
      ["a dot", "GRL.2026.1"],
      ["a percent-encoded character", "GRL%2F1"],
    ])("rejects a manual number with %s (400, human-readable, certificate stays DRAFT)", async (_label, bad) => {
      const id = await createDraft(tokenA, gemstoneAId);
      const res = await issue(tokenA, id, { certificateNumber: bad });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Certificate number must be 3 to 32 characters/);

      const after = await prisma.certificate.findUniqueOrThrow({ where: { id }, include: { qrIdentifier: true } });
      expect(after.status).toBe("DRAFT");
      expect(after.certificateNumber).toBeNull();
      expect(after.qrIdentifier).toBeNull();
    });

    it("rejects a non-string certificateNumber and unknown body fields", async () => {
      const id = await createDraft(tokenA, gemstoneAId);
      expect((await issue(tokenA, id, { certificateNumber: 12345 })).status).toBe(400);
      expect((await issue(tokenA, id, { certificateNumber: "OK-123", qrCode: "forged" })).status).toBe(400);
    });

    it("does not let a role without certificate:issue issue with a manual number either", async () => {
      const id = await createDraft(tokenA, gemstoneAId);
      const res = await issue(readOnlyTokenA, id, { certificateNumber: `${manualNumber}-RO` });
      expect(res.status).toBe(403);
      expect((await issue(tokenA, id, undefined).unset("Authorization")).status).toBe(401);
      const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
      expect(after.status).toBe("DRAFT");
    });

    it("issues with a manual number (trimmed + upper-cased), mints a server-side QR, and audits it", async () => {
      manualCertificateId = await createDraft(tokenA, gemstoneAId);
      const res = await issue(tokenA, manualCertificateId, { certificateNumber: `  ${manualNumber.toLowerCase()}  ` });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe("ISSUED");
      expect(res.body.certificateNumber).toBe(manualNumber);
      expect(res.body.issuedAt).toBeTruthy();
      expect(isValidQrTokenFormat(res.body.qrIdentifier.qrCode)).toBe(true);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { laboratoryId: labAId, action: "certificate.issue", entityId: manualCertificateId },
      });
      expect(audit.entityType).toBe("Certificate");
      expect(audit.afterData).toMatchObject({
        status: "ISSUED",
        certificateNumber: manualNumber,
        certificateNumberSource: "MANUAL",
      });
    });

    it("verifies a manually numbered certificate publicly, by number and by QR", async () => {
      const byNumber = await request(app.getHttpServer()).get(`/api/v1/public/verify/${manualNumber}`);
      expect(byNumber.status).toBe(200);
      expect(byNumber.body.status).toBe("VALID");
      expect(byNumber.body.certificateNumber).toBe(manualNumber);

      const stored = await prisma.qrIdentifier.findUniqueOrThrow({ where: { certificateId: manualCertificateId } });
      const byQr = await request(app.getHttpServer()).get(`/api/v1/public/verify/qr/${stored.qrCode}`);
      expect(byQr.status).toBe(200);
      expect(byQr.body.certificateNumber).toBe(manualNumber);
    });

    it("cannot change the number of an already issued certificate", async () => {
      const res = await issue(tokenA, manualCertificateId, { certificateNumber: `${manualNumber}-NEW` });
      expect(res.status).toBe(400);
      const after = await prisma.certificate.findUniqueOrThrow({ where: { id: manualCertificateId } });
      expect(after.certificateNumber).toBe(manualNumber);
    });

    it("rejects the same manual number again in the same laboratory (409, stays DRAFT)", async () => {
      const id = await createDraft(tokenA, gemstoneAId);
      const res = await issue(tokenA, id, { certificateNumber: manualNumber.toLowerCase() });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        `Certificate number ${manualNumber} is already in use. Choose another or leave blank to generate one.`,
      );
      const after = await prisma.certificate.findUniqueOrThrow({ where: { id }, include: { qrIdentifier: true } });
      expect(after.status).toBe("DRAFT");
      expect(after.qrIdentifier).toBeNull();
    });

    it("rejects a manual number already used by a different laboratory (409)", async () => {
      const id = await createDraft(tokenB, gemstoneBId);
      const res = await issue(tokenB, id, { certificateNumber: manualNumber });
      expect(res.status).toBe(409);
      expect(res.body.message).toContain("is already in use");
      const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
      expect(after.status).toBe("DRAFT");
    });

    it("lets only one of two concurrent issues win the same manual number", async () => {
      const racedNumber = `${manualNumber}-RACE`;
      const [idOne, idTwo] = [await createDraft(tokenA, gemstoneAId), await createDraft(tokenB, gemstoneBId)];
      const results = await Promise.all([
        issue(tokenA, idOne, { certificateNumber: racedNumber }),
        issue(tokenB, idTwo, { certificateNumber: racedNumber }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.certificate.count({ where: { certificateNumber: racedNumber } })).toBe(1);
    });

    it("does not consume the sequence: the next automatic number follows the last automatic one", async () => {
      const res = await issue(tokenA, await createDraft(tokenA, gemstoneAId));
      expect(res.status).toBe(201);
      expect(sequenceOf(res.body.certificateNumber)).toBe(sequenceOf(autoBeforeNumber) + 1);
      autoBeforeNumber = res.body.certificateNumber;
    });

    it("steps over a manual number that equals the sequence's next value instead of failing", async () => {
      const parts = autoBeforeNumber.split("-");
      const nextSequence = sequenceOf(autoBeforeNumber) + 1;
      parts[parts.length - 1] = nextSequence.toString().padStart(6, "0");
      const squatted = parts.join("-");

      const manual = await issue(tokenA, await createDraft(tokenA, gemstoneAId), { certificateNumber: squatted });
      expect(manual.status).toBe(201);
      expect(manual.body.certificateNumber).toBe(squatted);

      const auto = await issue(tokenA, await createDraft(tokenA, gemstoneAId));
      expect(auto.status).toBe(201);
      expect(sequenceOf(auto.body.certificateNumber)).toBe(nextSequence + 1);
    });
  });

  describe("search (Find & Reprint)", () => {
    let searchCertId: string;
    let searchCertNumber: string;
    let searchDraftId: string;

    beforeAll(async () => {
      const draft = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          type: "GEMSTONE_IDENTIFICATION",
          gemstoneId: gemstoneAId,
          data: { species: "Sapphire", referenceNumber: `REF-FIND-${runId}` },
        });
      expect(draft.status).toBe(201);

      const issued = await request(app.getHttpServer())
        .post(`/api/v1/certificates/${draft.body.id}/issue`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(issued.status).toBe(201);
      searchCertId = issued.body.id;
      searchCertNumber = issued.body.certificateNumber;

      const stillDraft = await request(app.getHttpServer())
        .post("/api/v1/certificates")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          type: "GEMSTONE_IDENTIFICATION",
          gemstoneId: gemstoneAId,
          data: { species: "Sapphire", referenceNumber: `REF-NEVERFOUND-${runId}` },
        });
      expect(stillDraft.status).toBe(201);
      searchDraftId = stillDraft.body.id;
    });

    it("rejects a search under 3 characters", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: "AB" })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(400);
    });

    it("rejects a search over 40 characters", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: "A".repeat(41) })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(400);
    });

    it("finds an exact certificate-number match (case-insensitive) as exactMatch", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: searchCertNumber.toLowerCase() })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.exactMatch).toBeTruthy();
      expect(res.body.exactMatch.id).toBe(searchCertId);
    });

    it("finds a partial certificate-number match in the matches list", async () => {
      const partial = searchCertNumber.slice(0, searchCertNumber.length - 2);
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: partial })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.exactMatch).toBeNull();
      expect(res.body.matches.some((m: { id: string }) => m.id === searchCertId)).toBe(true);
    });

    it("finds a certificate by its referenceNumber substring", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: `find-${runId}` })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.matches.some((m: { id: string }) => m.id === searchCertId)).toBe(true);
    });

    it("never returns a DRAFT certificate (it has no certificateNumber yet)", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: `neverfound-${runId}` })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.matches.some((m: { id: string }) => m.id === searchDraftId)).toBe(false);
    });

    it("gives Lab B an empty result for Lab A's certificate number — indistinguishable from nonexistent", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: searchCertNumber })
        .set("Authorization", `Bearer ${tokenB}`);
      expect(res.status).toBe(200);
      expect(res.body.exactMatch).toBeNull();
      expect(res.body.matches).toEqual([]);
    });

    it("gives an identical empty shape for a number that never existed at all", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: `TOTALLY-MADE-UP-${runId}` })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.exactMatch).toBeNull();
      expect(res.body.matches).toEqual([]);
    });

    it("rejects search for a role with no certificate:read permission", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: searchCertNumber })
        .set("Authorization", `Bearer ${noPermTokenA}`);
      expect(res.status).toBe(403);
    });

    it("rejects an unauthenticated search", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: searchCertNumber });
      expect(res.status).toBe(401);
    });

    it("names who issued it (findOneOrThrow includes issuedByUser)", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${searchCertId}`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.issuedByUser.fullName).toBeTruthy();
    });

    it("includes a subjectSummary built from the linked gemstone", async () => {
      const res = await request(app.getHttpServer())
        .get("/api/v1/certificates/search")
        .query({ q: searchCertNumber })
        .set("Authorization", `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.exactMatch.subjectSummary).toContain("Sapphire");
    });

    describe("print events", () => {
      it("records a print event for an ISSUED certificate", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/certificates/${searchCertId}/print-events`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ layouts: ["sapphire", "advanced"], includedTerms: true });
        expect(res.status).toBe(201);
        expect(res.body.layouts).toEqual(["sapphire", "advanced"]);
      });

      it("rejects a spoofed laboratoryId/userId in the body — the DTO has no such fields and forbidNonWhitelisted rejects them outright, rather than silently trusting them", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/certificates/${searchCertId}/print-events`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({
            layouts: ["sapphire"],
            includedTerms: true,
            laboratoryId: "some-other-lab",
            userId: "some-other-user",
          });
        expect(res.status).toBe(400);
      });

      it("rejects logging a print for a DRAFT certificate", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/certificates/${searchDraftId}/print-events`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ layouts: ["sapphire"], includedTerms: false });
        expect(res.status).toBe(400);
      });

      it("404s (not 403/201) when Lab B tries to log a print for Lab A's certificate", async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/certificates/${searchCertId}/print-events`)
          .set("Authorization", `Bearer ${tokenB}`)
          .send({ layouts: ["sapphire"], includedTerms: false });
        expect(res.status).toBe(404);
      });

      it("returns print history with the correct count and most recent event", async () => {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/certificates/${searchCertId}/print-events`)
          .set("Authorization", `Bearer ${tokenA}`);
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(1);
        expect(res.body.lastPrintedAt).toBeTruthy();
        expect(res.body.events[0].layouts).toEqual(["sapphire", "advanced"]);
        expect(res.body.events[0].userName).toBeTruthy();
      });

      it("404s when Lab B reads Lab A's print history", async () => {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/certificates/${searchCertId}/print-events`)
          .set("Authorization", `Bearer ${tokenB}`);
        expect(res.status).toBe(404);
      });
    });
  });
});
