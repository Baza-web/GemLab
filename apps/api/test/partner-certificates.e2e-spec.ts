import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { PartnerRateLimiter } from "../src/partner/partner-rate-limiter.service";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  TestLab,
  createLab,
  createTestApp,
  issueGemstoneCertificate,
  issuePartnerKey,
  newRunId,
  partnerClient,
  staffClient,
} from "./partner-test-helpers";

/**
 * Partner API v1 — certificate lookup + batch status (docs/partner-api.md
 * "Certificate object"). Certificates are created and issued through the
 * real staff endpoints; statuses the staff API cannot produce yet
 * (CANCELLED, PENDING_APPROVAL, AMENDED, SUPERSEDED — there is no amend
 * endpoint in this codebase) are set directly on the row.
 */
describe("Partner API v1 — certificates (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = newRunId();
  const prefixA = `PA${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const prefixB = `PB${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  let labA: TestLab;
  let labB: TestLab;
  let keyA: string;
  let keyB: string;

  const SECRET_CUSTOMER = `Confidential Customer ${runId}`;
  const SECRET_CUSTOMER_EMAIL = `private-${runId}@customer.example`;
  const SECRET_NOTE = `internal-note-${runId}`;
  const SECRET_COMMENT = `certificate-comment-${runId}`;
  const SECRET_SIGNATORY = `Signatory Person ${runId}`;
  const SECRET_REFERENCE = `customer-ref-${runId}`;
  const SECRET_VALUE = 9876543;

  const FULL_GEMSTONE_DATA = {
    species: "Natural corundum",
    variety: "Padparadscha",
    color: "Orangish pink",
    shape: "Cushion",
    cut: "Modified brilliant cut",
    transparency: "Transparent",
    weightCarats: 1.09,
    dimensionsMm: "8.31 x 5.24 x 5.33",
    itemDescription: "A loose faceted gemstone",
    origin: "Not requested",
    treatmentDisclosure: "Indication of heating",
    referenceNumber: SECRET_REFERENCE,
    comments: SECRET_COMMENT,
    grlRating: 92,
    ratingLabel: "Exceptional",
    appraisedValue: SECRET_VALUE,
    appraisedValueCurrency: "LKR",
    authorizedBy: SECRET_SIGNATORY,
  };

  let fullCertificate: { id: string; certificateNumber: string; gemstoneId: string; sampleId: string };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    labA = await createLab(app, prisma, `e2e-pcert-a-${runId}`, {
      name: `Partner Cert Lab A ${runId}`,
      certificateNumberPrefix: prefixA,
    });
    labB = await createLab(app, prisma, `e2e-pcert-b-${runId}`, {
      name: `Partner Cert Lab B ${runId}`,
      certificateNumberPrefix: prefixB,
    });
    keyA = (await issuePartnerKey(app, labA.ownerToken, "ERP A")).rawKey;
    keyB = (await issuePartnerKey(app, labB.ownerToken, "ERP B")).rawKey;

    // A sample that belongs to a named customer, a gemstone with internal
    // notes, and a certificate carrying every field the form has —
    // including the ones that must never leave the laboratory.
    const staff = staffClient(app, labA.ownerToken);
    const customer = await staff.post("/customers", {
      fullName: SECRET_CUSTOMER,
      email: SECRET_CUSTOMER_EMAIL,
      country: "LK",
      notes: SECRET_NOTE,
    });
    expect(customer.status).toBe(201);
    const sample = await staff.post("/samples", { customerId: customer.body.id, description: `sample ${SECRET_NOTE}` });
    const gemstone = await staff.post("/gemstones", {
      sampleId: sample.body.id,
      species: "Sapphire (as declared at intake)",
      notes: SECRET_NOTE,
    });
    fullCertificate = await issueGemstoneCertificate(app, labA.ownerToken, {
      gemstoneId: gemstone.body.id,
      data: FULL_GEMSTONE_DATA,
    });
    fullCertificate.sampleId = sample.body.id;
  });

  beforeEach(() => {
    app.get(PartnerRateLimiter).reset();
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA.laboratoryId, labB.laboratoryId] } } });
    await app.close();
  });

  describe("GET /partner/certificates/:certificateNumber", () => {
    it("returns exactly the contract's Certificate object", async () => {
      const res = await partnerClient(app, keyA).get(`/certificates/${fullCertificate.certificateNumber}`);
      expect(res.status).toBe(200);

      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: fullCertificate.id } });
      expect(res.body).toEqual({
        certificateNumber: fullCertificate.certificateNumber,
        type: "GEMSTONE_IDENTIFICATION",
        status: "ISSUED",
        issuedAt: row.issuedAt!.toISOString(),
        statusChangedAt: row.issuedAt!.toISOString(),
        supersededByCertificateNumber: null,
        verificationUrl: `${process.env.PUBLIC_VERIFICATION_BASE_URL ?? "http://localhost:3000/verify"}/${fullCertificate.certificateNumber}`,
        laboratoryName: labA.name,
        subject: {
          kind: "GEMSTONE",
          species: "Natural corundum",
          variety: "Padparadscha",
          color: "Orangish pink",
          shape: "Cushion",
          cut: "Modified brilliant cut",
          weightCarats: "1.09",
          dimensionsMm: "8.31 x 5.24 x 5.33",
          transparency: "Transparent",
          origin: "Not requested",
          treatment: "Indication of heating",
          description: "A loose faceted gemstone",
        },
        submissionId: null,
      });
      expect(res.body.certificateNumber).toMatch(new RegExp(`^${prefixA}-\\d{4}-\\d{6}$`));
    });

    it("never leaks appraised value, customer data, internal notes, staff names, ids or scan data", async () => {
      // Produce scan data first: one public verification of this certificate.
      const publicLookup = await request(app.getHttpServer())
        .get(`/api/v1/public/verify/${fullCertificate.certificateNumber}`)
        .set("User-Agent", `leak-probe-agent-${runId}`);
      expect(publicLookup.status).toBe(200);
      const scan = await prisma.verificationEvent.findFirstOrThrow({ where: { certificateId: fullCertificate.id } });
      const row = await prisma.certificate.findUniqueOrThrow({
        where: { id: fullCertificate.id },
        include: { qrIdentifier: true, issuedByUser: true },
      });

      const single = await partnerClient(app, keyA).get(`/certificates/${fullCertificate.certificateNumber}`);
      const batch = await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: [fullCertificate.certificateNumber],
      });
      expect(single.status).toBe(200);
      expect(batch.status).toBe(200);

      for (const body of [single.body, batch.body.certificates[0]]) {
        const text = JSON.stringify(body);
        const forbidden = [
          String(SECRET_VALUE), // appraised value
          "LKR",
          SECRET_CUSTOMER,
          SECRET_CUSTOMER_EMAIL,
          SECRET_NOTE, // customer notes, gemstone notes, sample description
          SECRET_COMMENT,
          SECRET_SIGNATORY, // named signatory printed on the certificate
          SECRET_REFERENCE,
          row.issuedByUser!.fullName, // staff name
          row.issuedByUser!.email,
          labA.ownerUserId,
          labA.laboratoryId,
          fullCertificate.id,
          fullCertificate.gemstoneId,
          fullCertificate.sampleId,
          row.qrIdentifier!.qrCode, // QR token
          scan.ipHash,
          `leak-probe-agent-${runId}`,
          "Sapphire (as declared at intake)", // intake claim, not a finding
        ];
        for (const secret of forbidden) {
          expect(text).not.toContain(secret);
        }

        // Allow-list, not block-list: the object has exactly these keys.
        expect(Object.keys(body).sort()).toEqual(
          [
            "certificateNumber",
            "issuedAt",
            "laboratoryName",
            "status",
            "statusChangedAt",
            "subject",
            "submissionId",
            "supersededByCertificateNumber",
            "type",
            "verificationUrl",
          ].sort(),
        );
        expect(Object.keys(body.subject).sort()).toEqual(
          [
            "color",
            "cut",
            "description",
            "dimensionsMm",
            "kind",
            "origin",
            "shape",
            "species",
            "transparency",
            "treatment",
            "variety",
            "weightCarats",
          ].sort(),
        );
        for (const [key, value] of Object.entries(body.subject)) {
          if (key !== "kind") {
            expect(value === null || typeof value === "string").toBe(true);
          }
        }
      }
    });

    it("is not a public verification: a partner lookup records no scan event", async () => {
      const before = await prisma.verificationEvent.count({ where: { certificateId: fullCertificate.id } });
      await partnerClient(app, keyA).get(`/certificates/${fullCertificate.certificateNumber}`);
      await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: [fullCertificate.certificateNumber],
      });
      expect(await prisma.verificationEvent.count({ where: { certificateId: fullCertificate.id } })).toBe(before);
    });

    it("matches the number case-insensitively after trimming", async () => {
      const lower = fullCertificate.certificateNumber.toLowerCase();
      const res = await partnerClient(app, keyA).get(`/certificates/%20${lower}%20`);
      expect(res.status).toBe(200);
      expect(res.body.certificateNumber).toBe(fullCertificate.certificateNumber);
    });

    it("does not treat SQL wildcard characters as wildcards", async () => {
      const wildcard = `${fullCertificate.certificateNumber.slice(0, -1)}_`;
      expect((await partnerClient(app, keyA).get(`/certificates/${wildcard}`)).status).toBe(404);
      expect((await partnerClient(app, keyA).get(`/certificates/${encodeURIComponent(`${prefixA}%`)}`)).status).toBe(404);
    });
  });

  describe("subject mapping for all five certificate types", () => {
    const NULL_SUBJECT = {
      species: null,
      variety: null,
      color: null,
      shape: null,
      cut: null,
      weightCarats: null,
      dimensionsMm: null,
      transparency: null,
      origin: null,
      treatment: null,
      description: null,
    };

    it("DIAMOND_GRADING -> kind GEMSTONE, grades as printed, no money or comments", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken, {
        type: "DIAMOND_GRADING",
        data: {
          shape: "Round brilliant",
          caratWeight: 1.5,
          colorGrade: "F",
          clarityGrade: "VS1",
          cutGrade: "Excellent",
          measurementsMm: "7.30 - 7.34 x 4.52",
          fluorescence: "None",
          comments: SECRET_COMMENT,
        },
      });
      const res = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(res.status).toBe(200);
      expect(res.body.type).toBe("DIAMOND_GRADING");
      expect(res.body.subject).toEqual({
        ...NULL_SUBJECT,
        kind: "GEMSTONE",
        color: "F",
        shape: "Round brilliant",
        weightCarats: "1.5",
        dimensionsMm: "7.30 - 7.34 x 4.52",
        clarity: "VS1",
        cutGrade: "Excellent",
        fluorescence: "None",
      });
      expect(JSON.stringify(res.body)).not.toContain(SECRET_COMMENT);
    });

    it("COLORED_STONE_ORIGIN -> kind GEMSTONE, origin opinion as origin", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken, {
        type: "COLORED_STONE_ORIGIN",
        data: {
          species: "Natural corundum",
          originOpinion: "Sri Lanka (Ceylon)",
          confidenceLevel: "High",
          treatmentDisclosure: "No indication of heating",
          comments: SECRET_COMMENT,
        },
      });
      const res = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(res.body.type).toBe("COLORED_STONE_ORIGIN");
      expect(res.body.subject).toEqual({
        ...NULL_SUBJECT,
        kind: "GEMSTONE",
        species: "Natural corundum",
        origin: "Sri Lanka (Ceylon)",
        treatment: "No indication of heating",
        originConfidence: "High",
      });
      expect(JSON.stringify(res.body)).not.toContain(SECRET_COMMENT);
    });

    it("PEARL_IDENTIFICATION -> kind GEMSTONE, pearl type as species", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken, {
        type: "PEARL_IDENTIFICATION",
        data: {
          pearlType: "Akoya cultured pearl",
          shape: "Round",
          sizeMm: "7.5",
          nacreQuality: "Very good",
          treatmentDisclosure: "None detected",
          comments: SECRET_COMMENT,
        },
      });
      const res = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(res.body.type).toBe("PEARL_IDENTIFICATION");
      expect(res.body.subject).toEqual({
        ...NULL_SUBJECT,
        kind: "GEMSTONE",
        species: "Akoya cultured pearl",
        shape: "Round",
        dimensionsMm: "7.5",
        treatment: "None detected",
        nacreQuality: "Very good",
      });
      expect(JSON.stringify(res.body)).not.toContain(SECRET_COMMENT);
    });

    it("JEWELLERY_APPRAISAL -> kind JEWELLERY, never the estimated value or the intake description", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const sample = await staff.post("/samples", { description: "jewellery fixture" });
      const item = await staff.post("/jewellery-items", {
        sampleId: sample.body.id,
        itemType: "RING",
        description: `Ring for ${SECRET_CUSTOMER}`,
        notes: SECRET_NOTE,
      });
      expect(item.status).toBe(201);
      const draft = await staff.post("/certificates", {
        type: "JEWELLERY_APPRAISAL",
        jewelleryItemId: item.body.id,
        data: {
          metalType: "18K yellow gold",
          grossWeightGrams: 5.2,
          gemstoneSummary: "1 oval blue sapphire, 12 round diamonds",
          estimatedValue: SECRET_VALUE,
          currency: "LKR",
          comments: SECRET_COMMENT,
        },
      });
      expect(draft.status).toBe(201);
      const issued = await staff.post(`/certificates/${draft.body.id}/issue`);

      const res = await partnerClient(app, keyA).get(`/certificates/${issued.body.certificateNumber}`);
      expect(res.status).toBe(200);
      expect(res.body.type).toBe("JEWELLERY_APPRAISAL");
      expect(res.body.subject).toEqual({
        ...NULL_SUBJECT,
        kind: "JEWELLERY",
        itemType: "RING",
        metalType: "18K yellow gold",
        grossWeightGrams: "5.2",
        gemstoneSummary: "1 oval blue sapphire, 12 round diamonds",
      });
      const text = JSON.stringify(res.body);
      for (const secret of [String(SECRET_VALUE), "LKR", SECRET_COMMENT, SECRET_CUSTOMER, SECRET_NOTE]) {
        expect(text).not.toContain(secret);
      }
    });

    it("GEMSTONE_IDENTIFICATION with only the required field -> everything else null", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken, { data: { species: "Natural spinel" } });
      const res = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(res.body.subject).toEqual({ ...NULL_SUBJECT, kind: "GEMSTONE", species: "Natural spinel" });
    });
  });

  describe("what is never returned: unissued, cancelled, another laboratory's", () => {
    let notFoundBody: Record<string, unknown>;

    beforeAll(async () => {
      const res = await partnerClient(app, keyA).get(`/certificates/${prefixA}-1999-999999`);
      expect(res.status).toBe(404);
      notFoundBody = res.body;
      expect(notFoundBody).toEqual({ statusCode: 404, error: "Not Found", message: "Certificate not found" });
    });

    it.each(["DRAFT", "PENDING_APPROVAL", "CANCELLED"] as const)(
      "a %s certificate is a 404 identical to a number that was never issued",
      async (status) => {
        const issued = await issueGemstoneCertificate(app, labA.ownerToken);
        expect((await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`)).status).toBe(200);

        // Keep the number on the row so only the status decides.
        await prisma.certificate.update({ where: { id: issued.id }, data: { status } });

        const single = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
        expect(single.status).toBe(404);
        expect(single.body).toEqual(notFoundBody);

        const batch = await partnerClient(app, keyA).post("/certificates/status", {
          certificateNumbers: [issued.certificateNumber],
        });
        expect(batch.status).toBe(200);
        expect(batch.body).toEqual({ certificates: [], notFound: [issued.certificateNumber] });
      },
    );

    it("another laboratory's certificate is a 404 identical to a number that was never issued", async () => {
      const foreign = await issueGemstoneCertificate(app, labB.ownerToken);
      expect((await partnerClient(app, keyB).get(`/certificates/${foreign.certificateNumber}`)).status).toBe(200);

      const single = await partnerClient(app, keyA).get(`/certificates/${foreign.certificateNumber}`);
      expect(single.status).toBe(404);
      expect(single.body).toEqual(notFoundBody);
      expect(single.headers["content-type"]).toContain("application/json");

      const batch = await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: [foreign.certificateNumber, fullCertificate.certificateNumber],
      });
      expect(batch.status).toBe(200);
      expect(batch.body.notFound).toEqual([foreign.certificateNumber]);
      expect(batch.body.certificates.map((c: { certificateNumber: string }) => c.certificateNumber)).toEqual([
        fullCertificate.certificateNumber,
      ]);
      expect(JSON.stringify(batch.body)).not.toContain(labB.name);
    });

    it("Lab B's key cannot see Lab A's certificate either (isolation holds both ways)", async () => {
      const res = await partnerClient(app, keyB).get(`/certificates/${fullCertificate.certificateNumber}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(notFoundBody);
    });
  });

  describe("POST /partner/certificates/status", () => {
    it("returns found certificates in request order and echoes what was not found", async () => {
      const second = await issueGemstoneCertificate(app, labA.ownerToken, { data: { species: "Natural ruby" } });
      const res = await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: [
          ` ${second.certificateNumber.toLowerCase()} `,
          "NOPE-0000-000000",
          fullCertificate.certificateNumber,
          second.certificateNumber, // duplicate of the first, different case
          "not a certificate number!",
        ],
      });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(["certificates", "notFound"]);
      expect(res.body.certificates.map((c: { certificateNumber: string }) => c.certificateNumber)).toEqual([
        second.certificateNumber,
        fullCertificate.certificateNumber,
      ]);
      expect(res.body.notFound).toEqual(["NOPE-0000-000000", "not a certificate number!"]);

      const single = await partnerClient(app, keyA).get(`/certificates/${second.certificateNumber}`);
      expect(res.body.certificates[0]).toEqual(single.body);
    });

    it("accepts 1 to 100 numbers and rejects anything else with a contract-shaped 400", async () => {
      const client = partnerClient(app, keyA);
      const hundred = Array.from({ length: 100 }, (_, i) => `NOPE-2000-${String(i).padStart(6, "0")}`);
      const ok = await client.post("/certificates/status", { certificateNumbers: hundred });
      expect(ok.status).toBe(200);
      expect(ok.body.certificates).toEqual([]);
      expect(ok.body.notFound).toHaveLength(100);

      const invalidBodies: object[] = [
        {},
        { certificateNumbers: [] },
        { certificateNumbers: [...hundred, "ONE-TOO-MANY"] },
        { certificateNumbers: "GRL-2026-000001" },
        { certificateNumbers: [12345] },
        { certificateNumbers: ["x".repeat(65)] },
        { certificateNumbers: ["GRL-2026-000001"], extra: true },
      ];
      for (const body of invalidBodies) {
        const res = await client.post("/certificates/status", body);
        expect(res.status).toBe(400);
        expect(res.body.statusCode).toBe(400);
        expect(res.body.error).toBe("Bad Request");
        expect(typeof res.body.message).toBe("string");
        expect(res.body.message.length).toBeGreaterThan(0);
      }
    });
  });

  describe("later statuses", () => {
    it("a revoked certificate stays visible as REVOKED, in the lookup and in batch status", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken);
      const before = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(before.body.status).toBe("ISSUED");

      await new Promise((resolve) => setTimeout(resolve, 15));
      // The lab's real "withdraw" action, so this covers the whole path the ERP depends on.
      const revoke = await request(app.getHttpServer())
        .post(`/api/v1/certificates/${issued.id}/revoke`)
        .set("Authorization", `Bearer ${labA.ownerToken}`)
        .send({ reasonCategory: "ISSUED_IN_ERROR", reason: "private withdrawal reason" });
      expect(revoke.status).toBe(201);

      const single = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(single.status).toBe(200);
      expect(single.body.status).toBe("REVOKED");
      expect(single.body.issuedAt).toBe(before.body.issuedAt);
      expect(new Date(single.body.statusChangedAt).getTime()).toBeGreaterThan(new Date(single.body.issuedAt).getTime());
      expect(single.body.subject).toEqual(before.body.subject);

      const batch = await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: [issued.certificateNumber],
      });
      expect(batch.body.certificates).toHaveLength(1);
      expect(batch.body.certificates[0].status).toBe("REVOKED");
      expect(batch.body.notFound).toEqual([]);
    });

    it.each(["AMENDED", "SUPERSEDED"] as const)("a %s certificate is returned with that status", async (status) => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken);
      await prisma.certificate.update({ where: { id: issued.id }, data: { status } });
      const res = await partnerClient(app, keyA).get(`/certificates/${issued.certificateNumber}`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
      expect(res.body.supersededByCertificateNumber).toBeNull();
    });
  });
});
