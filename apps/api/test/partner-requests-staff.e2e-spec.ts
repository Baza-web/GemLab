import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { PartnerRateLimiter } from "../src/partner/partner-rate-limiter.service";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  TestLab,
  createLab,
  createStaffUser,
  createTestApp,
  issueGemstoneCertificate,
  issuePartnerKey,
  newRunId,
  partnerClient,
  staffClient,
} from "./partner-test-helpers";

/**
 * Partner API v1 — the laboratory's side of a certification request
 * (`/api/v1/partner-submissions`, GemlabOS "Partner requests"): the queue,
 * accept (registers / links a sample through the normal intake services),
 * reject, and the automatic RECEIVED -> CERTIFIED when a certificate is
 * issued through the ordinary staff flow. Every status change is checked
 * from the partner's side too, since that is who it is for.
 */
describe("Partner API v1 — partner requests, laboratory side (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = newRunId();
  const prefixA = `RA${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const prefixB = `RB${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  let labA: TestLab;
  let labB: TestLab;
  let keyA: string;
  let keyB: string;

  /** Sees the queue but may not act on it. */
  let readOnlyToken: string;
  /** May act on the queue but holds none of the intake permissions. */
  let manageOnlyToken: string;
  /** Ordinary staff with no partner-request permission at all. */
  let noAccessToken: string;

  let nextRef = 0;
  async function createRequest(key: string = keyA, overrides: Record<string, unknown> = {}) {
    nextRef += 1;
    const res = await partnerClient(app, key).post("/submissions", {
      externalReference: `REQ-${nextRef}`,
      itemKind: "GEMSTONE",
      requestedCertificateType: "GEMSTONE_IDENTIFICATION",
      description: "1.09 ct padparadscha sapphire, cushion",
      declared: { variety: "Padparadscha", weightCarats: "1.09", shape: "Cushion" },
      ...overrides,
    });
    expect(res.status).toBe(201);
    const externalId = res.body.id as string;
    return { externalId, id: externalId.replace(/^sub_/, ""), body: res.body };
  }

  function partnerView(externalId: string, key: string = keyA) {
    return partnerClient(app, key).get(`/submissions/${externalId}`);
  }

  async function auditActions(id: string): Promise<string[]> {
    const rows = await prisma.auditLog.findMany({
      where: { entityType: "PartnerSubmission", entityId: id },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    labA = await createLab(app, prisma, `e2e-preq-a-${runId}`, { certificateNumberPrefix: prefixA });
    labB = await createLab(app, prisma, `e2e-preq-b-${runId}`, { certificateNumberPrefix: prefixB });
    keyA = (await issuePartnerKey(app, labA.ownerToken, "BazaWeb ERP")).rawKey;
    keyB = (await issuePartnerKey(app, labB.ownerToken, "Other ERP")).rawKey;

    readOnlyToken = (await createStaffUser(app, prisma, labA, "TEST_QUEUE_VIEWER", ["partnerSubmission:read"])).token;
    manageOnlyToken = (
      await createStaffUser(app, prisma, labA, "TEST_QUEUE_MANAGER", ["partnerSubmission:read", "partnerSubmission:manage"])
    ).token;
    noAccessToken = (await createStaffUser(app, prisma, labA, "TEST_GEMOLOGIST", ["sample:read", "sample:create"])).token;
  });

  beforeEach(() => {
    app.get(PartnerRateLimiter).reset();
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA.laboratoryId, labB.laboratoryId] } } });
    await app.close();
  });

  describe("access control", () => {
    let target: { id: string; externalId: string };

    beforeAll(async () => {
      target = await createRequest();
    });

    it("every staff route is 401 without a token, and with a partner key instead of a staff token", async () => {
      const routes: Array<["get" | "post", string]> = [
        ["get", "/api/v1/partner-submissions"],
        ["get", `/api/v1/partner-submissions/${target.id}`],
        ["post", `/api/v1/partner-submissions/${target.id}/accept`],
        ["post", `/api/v1/partner-submissions/${target.id}/reject`],
      ];
      for (const [method, path] of routes) {
        expect((await request(app.getHttpServer())[method](path)).status).toBe(401);
        expect((await request(app.getHttpServer())[method](path).set("Authorization", `ApiKey ${keyA}`)).status).toBe(401);
        expect((await request(app.getHttpServer())[method](path).set("Authorization", `Bearer ${keyA}`)).status).toBe(401);
      }
    });

    it("a staff user without partnerSubmission:read cannot see the queue (403)", async () => {
      const staff = staffClient(app, noAccessToken);
      expect((await staff.get("/partner-submissions")).status).toBe(403);
      expect((await staff.get(`/partner-submissions/${target.id}`)).status).toBe(403);
      expect((await staff.post(`/partner-submissions/${target.id}/accept`, {})).status).toBe(403);
      expect((await staff.post(`/partner-submissions/${target.id}/reject`, { reason: "no" })).status).toBe(403);
    });

    it("partnerSubmission:read alone can look but not accept or reject (403, nothing changes)", async () => {
      const staff = staffClient(app, readOnlyToken);
      expect((await staff.get("/partner-submissions")).status).toBe(200);
      expect((await staff.get(`/partner-submissions/${target.id}`)).status).toBe(200);
      expect((await staff.post(`/partner-submissions/${target.id}/accept`, {})).status).toBe(403);
      expect((await staff.post(`/partner-submissions/${target.id}/reject`, { reason: "no" })).status).toBe(403);
      expect((await partnerView(target.externalId)).body.status).toBe("REQUESTED");
    });

    it("partnerSubmission:manage without sample:create cannot register a sample by accepting (403, nothing created)", async () => {
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });
      const res = await staffClient(app, manageOnlyToken).post(`/partner-submissions/${target.id}/accept`, {});
      expect(res.status).toBe(403);
      expect(res.body.message).toContain("sample:create");
      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore);
      expect((await partnerView(target.externalId)).body.status).toBe("REQUESTED");
    });

    it("each extra thing an accept registers needs its own intake permission", async () => {
      const intakeOnly = await createStaffUser(app, prisma, labA, "TEST_SAMPLE_ONLY", [
        "partnerSubmission:read",
        "partnerSubmission:manage",
        "sample:create",
      ]);
      const staff = staffClient(app, intakeOnly.token);
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });

      const withGemstone = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
      expect(withGemstone.status).toBe(403);
      expect(withGemstone.body.message).toContain("gemstone:create");

      const withJewellery = await staff.post(`/partner-submissions/${target.id}/accept`, {
        jewellery: { description: "ring" },
      });
      expect(withJewellery.status).toBe(403);
      expect(withJewellery.body.message).toContain("jewellery:create");

      const withCustody = await staff.post(`/partner-submissions/${target.id}/accept`, { recordReceived: true });
      expect(withCustody.status).toBe(403);
      expect(withCustody.body.message).toContain("custody:create");

      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore);
      expect((await partnerView(target.externalId)).body.status).toBe("REQUESTED");
    });

    it("another laboratory's request id is a 404 on every staff route, and is untouched", async () => {
      const foreign = await createRequest(keyB);
      const staff = staffClient(app, labA.ownerToken);

      const missing = await staff.get("/partner-submissions/cdoesnotexist0000000000000");
      expect(missing.status).toBe(404);

      for (const res of [
        await staff.get(`/partner-submissions/${foreign.id}`),
        await staff.post(`/partner-submissions/${foreign.id}/accept`, {}),
        await staff.post(`/partner-submissions/${foreign.id}/reject`, { reason: "not ours" }),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(missing.body);
      }
      expect((await partnerView(foreign.externalId, keyB)).body.status).toBe("REQUESTED");
      expect(await auditActions(foreign.id)).toEqual(["partnerSubmission.create"]);
    });
  });

  describe("GET /partner-submissions (the queue)", () => {
    it("lists this laboratory's requests, newest first, with the credential name and declared details", async () => {
      const mine = await createRequest(keyA, { notes: "Customer needs it by Friday" });
      const foreign = await createRequest(keyB);

      const res = await staffClient(app, labA.ownerToken).get("/partner-submissions");
      expect(res.status).toBe(200);
      const ids = res.body.map((row: { id: string }) => row.id);
      expect(ids[0]).toBe(mine.id);
      expect(ids).not.toContain(foreign.id);

      expect(res.body[0]).toEqual({
        id: mine.id,
        externalReference: mine.body.externalReference,
        status: "REQUESTED",
        itemKind: "GEMSTONE",
        requestedCertificateType: "GEMSTONE_IDENTIFICATION",
        description: "1.09 ct padparadscha sapphire, cushion",
        declared: { species: null, variety: "Padparadscha", weightCarats: "1.09", color: null, shape: "Cushion" },
        notes: "Customer needs it by Friday",
        rejectionReason: null,
        partnerCredential: { id: expect.any(String), name: "BazaWeb ERP" },
        partner: { groupId: expect.any(String), name: "BazaWeb ERP" },
        sample: null,
        certificates: [],
        createdAt: mine.body.createdAt,
        updatedAt: mine.body.updatedAt,
      });
      // Never the key material.
      expect(JSON.stringify(res.body)).not.toContain("hashedKey");
      expect(JSON.stringify(res.body)).not.toContain(keyA);
    });

    it("filters by status and rejects an unknown status (400)", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const rejected = await createRequest();
      await staff.post(`/partner-submissions/${rejected.id}/reject`, { reason: "Not something we test" });

      const onlyRejected = await staff.get("/partner-submissions?status=REJECTED");
      expect(onlyRejected.status).toBe(200);
      expect(onlyRejected.body.map((row: { id: string }) => row.id)).toContain(rejected.id);
      expect(new Set(onlyRejected.body.map((row: { status: string }) => row.status))).toEqual(new Set(["REJECTED"]));

      const requested = await staff.get("/partner-submissions?status=REQUESTED");
      expect(requested.body.map((row: { id: string }) => row.id)).not.toContain(rejected.id);

      expect((await staff.get("/partner-submissions?status=LOST")).status).toBe(400);
    });
  });

  describe("accept: REQUESTED -> RECEIVED", () => {
    it("registers a sample through the normal intake, with what staff confirmed — not what the partner declared", async () => {
      const target = await createRequest();
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });
      await new Promise((resolve) => setTimeout(resolve, 5));

      const res = await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/accept`, {
        sampleDescription: "One loose cushion-cut stone, pink-orange, in a stone paper",
        recordReceived: true,
        gemstone: { species: "Corundum", color: "Pinkish orange", shape: "Cushion", weightCarats: 1.08 },
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("RECEIVED");
      expect(res.body.sample.sampleNumber).toMatch(new RegExp(`^${prefixA}-S-\\d{4}-\\d{6}$`));
      expect(res.body.sample.gemstones).toHaveLength(1);
      expect(res.body.sample.gemstones[0].gemstoneNumber).toMatch(new RegExp(`^${prefixA}-G-\\d{4}-\\d{6}$`));
      expect(res.body.sample.status).toBe("RECEIVED");
      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore + 1);

      // The sample and the gemstone are ordinary intake records.
      const sample = await prisma.sample.findUniqueOrThrow({
        where: { id: res.body.sample.id },
        include: { custodyEvents: true, gemstones: true },
      });
      expect(sample.laboratoryId).toBe(labA.laboratoryId);
      expect(sample.description).toBe("One loose cushion-cut stone, pink-orange, in a stone paper");
      expect(sample.custodyEvents).toHaveLength(1);
      expect(sample.custodyEvents[0].eventType).toBe("RECEIVED");
      expect(sample.custodyEvents[0].performedByUserId).toBe(labA.ownerUserId);
      expect(sample.custodyEvents[0].note).toContain(target.body.externalReference);

      // Staff-confirmed values were saved; the declared claims were not
      // copied ("Padparadscha" / 1.09 were declared, neither was confirmed).
      expect(sample.gemstones[0].species).toBe("Corundum");
      expect(sample.gemstones[0].variety).toBeNull();
      expect(Number(sample.gemstones[0].weightCarats)).toBe(1.08);
      expect(sample.gemstones[0].color).toBe("Pinkish orange");

      // The staff sample list shows it like any other sample.
      const samples = await staffClient(app, labA.ownerToken).get("/samples");
      expect(samples.body.map((s: { id: string }) => s.id)).toContain(sample.id);

      // The partner sees RECEIVED and the sample number; the claims are untouched.
      const partner = await partnerView(target.externalId);
      expect(partner.body.status).toBe("RECEIVED");
      expect(partner.body.sampleNumber).toBe(sample.sampleNumber);
      expect(partner.body.certificateNumbers).toEqual([]);
      expect(partner.body.declared).toEqual(target.body.declared);
      expect(new Date(partner.body.updatedAt).getTime()).toBeGreaterThan(new Date(target.body.updatedAt).getTime());

      const audit = await prisma.auditLog.findMany({
        where: { entityType: "PartnerSubmission", entityId: target.id },
        orderBy: { createdAt: "asc" },
      });
      expect(audit.map((entry) => entry.action)).toEqual(["partnerSubmission.create", "partnerSubmission.accept"]);
      expect(audit[1].actorUserId).toBe(labA.ownerUserId);
      expect(audit[1].beforeData).toEqual({ status: "REQUESTED", sampleId: null });
      expect(audit[1].afterData).toMatchObject({
        status: "RECEIVED",
        sampleId: sample.id,
        sampleNumber: sample.sampleNumber,
        sampleSource: "REGISTERED",
        registeredItem: sample.gemstones[0].gemstoneNumber,
        custodyReceivedRecorded: true,
      });
    });

    it("with an empty body: sample description defaults to the request's, no item, no custody event", async () => {
      const target = await createRequest();
      const res = await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/accept`, {});
      expect(res.status).toBe(200);

      const sample = await prisma.sample.findUniqueOrThrow({
        where: { id: res.body.sample.id },
        include: { custodyEvents: true, gemstones: true, jewelleryItems: true },
      });
      expect(sample.description).toBe(target.body.description);
      expect(sample.status).toBe("REGISTERED");
      expect(sample.custodyEvents).toEqual([]);
      expect(sample.gemstones).toEqual([]);
      expect(sample.jewelleryItems).toEqual([]);
    });

    it("can register a jewellery item instead", async () => {
      const target = await createRequest(keyA, { itemKind: "JEWELLERY", requestedCertificateType: "JEWELLERY_APPRAISAL" });
      const res = await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/accept`, {
        jewellery: { description: "18K yellow gold ring, one blue stone", itemType: "RING", metalType: "18K gold" },
      });
      expect(res.status).toBe(200);
      expect(res.body.sample.jewelleryItems).toHaveLength(1);
      expect(res.body.sample.jewelleryItems[0].jewelleryNumber).toMatch(new RegExp(`^${prefixA}-J-`));
    });

    it("links an existing sample instead of registering one", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const existing = await staff.post("/samples", { description: "walked in before the request was looked at" });
      const target = await createRequest();
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });

      const res = await staff.post(`/partner-submissions/${target.id}/accept`, { existingSampleId: existing.body.id });
      expect(res.status).toBe(200);
      expect(res.body.sample.id).toBe(existing.body.id);
      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore);
      expect((await partnerView(target.externalId)).body.sampleNumber).toBe(existing.body.sampleNumber);

      // That sample now backs this request and no other (409).
      const second = await createRequest();
      const again = await staff.post(`/partner-submissions/${second.id}/accept`, { existingSampleId: existing.body.id });
      expect(again.status).toBe(409);
      expect((await partnerView(second.externalId)).body.status).toBe("REQUESTED");
    });

    it("linking a sample that already has an issued certificate certifies the request straight away", async () => {
      const issued = await issueGemstoneCertificate(app, labA.ownerToken);
      const target = await createRequest();
      const res = await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/accept`, {
        existingSampleId: issued.sampleId,
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("CERTIFIED");
      expect((await partnerView(target.externalId)).body.certificateNumbers).toEqual([issued.certificateNumber]);
      expect(await auditActions(target.id)).toEqual([
        "partnerSubmission.create",
        "partnerSubmission.accept",
        "partnerSubmission.certify",
      ]);
    });

    it("refuses ids from another laboratory (404) and mixed/invalid bodies (400) without creating anything", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const foreignSample = await staffClient(app, labB.ownerToken).post("/samples", { description: "lab B sample" });
      const foreignCustomer = await staffClient(app, labB.ownerToken).post("/customers", {
        fullName: "Lab B customer",
        country: "LK",
      });
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });

      expect(
        (await staff.post(`/partner-submissions/${target.id}/accept`, { existingSampleId: foreignSample.body.id })).status,
      ).toBe(404);
      expect(
        (await staff.post(`/partner-submissions/${target.id}/accept`, { customerId: foreignCustomer.body.id })).status,
      ).toBe(404);

      const badBodies: object[] = [
        { existingSampleId: "x", sampleDescription: "also a new one" },
        { existingSampleId: "x", gemstone: { species: "Corundum" } },
        { gemstone: { species: "Corundum" }, jewellery: { description: "ring" } },
        { gemstone: {} },
        { gemstone: { species: "Corundum", weightCarats: "1.09" } },
        { gemstone: { species: "Corundum", appraisedValue: 5 } },
        { jewellery: { description: "ring", itemType: "CROWN" } },
        { sampleDescription: "" },
        { recordReceived: "yes" },
        { status: "CERTIFIED" },
      ];
      for (const [index, badBody] of badBodies.entries()) {
        const res = await staff.post(`/partner-submissions/${target.id}/accept`, badBody);
        expect([index, res.status]).toEqual([index, 400]);
      }

      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore);
      expect((await partnerView(target.externalId)).body.status).toBe("REQUESTED");
      expect(await auditActions(target.id)).toEqual(["partnerSubmission.create"]);
    });

    it("two staff accepting at once: one wins, the other gets 409, exactly one sample is registered", async () => {
      const target = await createRequest();
      const staff = staffClient(app, labA.ownerToken);
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });

      const responses = await Promise.all([
        staff.post(`/partner-submissions/${target.id}/accept`, {}),
        staff.post(`/partner-submissions/${target.id}/accept`, {}),
        staff.post(`/partner-submissions/${target.id}/accept`, {}),
      ]);
      expect(responses.map((res) => res.status).sort()).toEqual([200, 409, 409]);
      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore + 1);
      expect(await auditActions(target.id)).toEqual(["partnerSubmission.create", "partnerSubmission.accept"]);
    });
  });

  describe("reject", () => {
    it("requires a non-blank reason (400)", async () => {
      const target = await createRequest();
      const staff = staffClient(app, labA.ownerToken);
      for (const badBody of [{}, { reason: "" }, { reason: "   " }, { reason: "r".repeat(501) }, { reason: 5 }]) {
        expect((await staff.post(`/partner-submissions/${target.id}/reject`, badBody)).status).toBe(400);
      }
      expect((await partnerView(target.externalId)).body.status).toBe("REQUESTED");
    });

    it("REQUESTED -> REJECTED: the partner reads the reason", async () => {
      const target = await createRequest();
      const res = await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/reject`, {
        reason: "  We do not certify this material.  ",
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("REJECTED");
      expect(res.body.rejectionReason).toBe("We do not certify this material.");

      const partner = await partnerView(target.externalId);
      expect(partner.body.status).toBe("REJECTED");
      expect(partner.body.rejectionReason).toBe("We do not certify this material.");
      expect(partner.body.sampleNumber).toBeNull();

      const audit = await prisma.auditLog.findMany({
        where: { entityType: "PartnerSubmission", entityId: target.id },
        orderBy: { createdAt: "asc" },
      });
      expect(audit.map((entry) => entry.action)).toEqual(["partnerSubmission.create", "partnerSubmission.reject"]);
      expect(audit[1].actorUserId).toBe(labA.ownerUserId);
      expect(audit[1].afterData).toEqual({ status: "REJECTED", rejectionReason: "We do not certify this material." });
    });

    it("RECEIVED -> REJECTED keeps the sample number so the partner knows what to collect", async () => {
      const target = await createRequest();
      const staff = staffClient(app, labA.ownerToken);
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, {});
      const res = await staff.post(`/partner-submissions/${target.id}/reject`, { reason: "Stone arrived damaged" });
      expect(res.status).toBe(200);

      const partner = await partnerView(target.externalId);
      expect(partner.body.status).toBe("REJECTED");
      expect(partner.body.sampleNumber).toBe(accepted.body.sample.sampleNumber);
    });
  });

  describe("RECEIVED -> CERTIFIED when a certificate is issued through the normal staff flow", () => {
    it("drafting does nothing; issuing certifies immediately, fills certificateNumbers and links the certificate back", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, {
        gemstone: { species: "Corundum" },
      });
      const gemstoneId = accepted.body.sample.gemstones[0].id as string;

      // A staff user who can issue but has nothing to do with partner requests.
      const certifier = await createStaffUser(app, prisma, labA, `TEST_CERTIFIER_${nextRef}`, [
        "certificate:read",
        "certificate:create",
        "certificate:issue",
      ]);
      const certifierClient = staffClient(app, certifier.token);

      const draft = await certifierClient.post("/certificates", {
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId,
        data: { species: "Natural corundum", variety: "Padparadscha", weightCarats: 1.09 },
      });
      expect(draft.status).toBe(201);
      expect((await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("RECEIVED");
      expect((await partnerView(target.externalId)).body.status).toBe("RECEIVED");

      const beforeIssue = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      await new Promise((resolve) => setTimeout(resolve, 5));
      const issued = await certifierClient.post(`/certificates/${draft.body.id}/issue`);
      expect(issued.status).toBeLessThan(300);
      expect(issued.body.status).toBe("ISSUED");
      const certificateNumber = issued.body.certificateNumber as string;

      // Already CERTIFIED in the database — before any partner or staff read.
      const row = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      expect(row.status).toBe("CERTIFIED");
      expect(row.certificateSnapshot).toEqual([[certificateNumber, "ISSUED"]]);
      expect(row.updatedAt.getTime()).toBeGreaterThan(beforeIssue.updatedAt.getTime());

      const audit = await prisma.auditLog.findMany({
        where: { entityType: "PartnerSubmission", entityId: target.id },
        orderBy: { createdAt: "asc" },
      });
      expect(audit.map((entry) => entry.action)).toEqual([
        "partnerSubmission.create",
        "partnerSubmission.accept",
        "partnerSubmission.certify",
      ]);
      expect(audit[2].actorUserId).toBe(certifier.userId);
      expect(audit[2].beforeData).toEqual({ status: "RECEIVED", certificates: [] });
      expect(audit[2].afterData).toEqual({
        status: "CERTIFIED",
        certificates: [{ certificateNumber, status: "ISSUED" }],
      });

      // Partner: the request...
      const partner = await partnerView(target.externalId);
      expect(partner.body.status).toBe("CERTIFIED");
      expect(partner.body.certificateNumbers).toEqual([certificateNumber]);
      expect(partner.body.sampleNumber).toBe(accepted.body.sample.sampleNumber);

      // ...and the certificate, which points back at the request.
      const certificate = await partnerClient(app, keyA).get(`/certificates/${certificateNumber}`);
      expect(certificate.status).toBe(200);
      expect(certificate.body.submissionId).toBe(target.externalId);
      expect(certificate.body.subject.variety).toBe("Padparadscha");

      // Staff queue: links to the sample and the certificate.
      const queue = await staff.get(`/partner-submissions/${target.id}`);
      expect(queue.body.status).toBe("CERTIFIED");
      expect(queue.body.certificates).toEqual([
        { id: draft.body.id, certificateNumber, status: "ISSUED", type: "GEMSTONE_IDENTIFICATION" },
      ]);
    });

    it("a second certificate and a later revocation each move updatedAt and resurface in the updatedSince poll", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
      const gemstoneId = accepted.body.sample.gemstones[0].id as string;
      const first = await issueGemstoneCertificate(app, labA.ownerToken, { gemstoneId });

      async function poll(since: string) {
        const res = await partnerClient(app, keyA).get(`/submissions?updatedSince=${encodeURIComponent(since)}&limit=100`);
        expect(res.status).toBe(200);
        return res.body.submissions as Array<{ id: string; status: string; certificateNumbers: string[]; updatedAt: string }>;
      }

      // The client has caught up...
      const caughtUp = (await partnerView(target.externalId)).body;
      expect(caughtUp.certificateNumbers).toEqual([first.certificateNumber]);
      let watermark = new Date(new Date(caughtUp.updatedAt).getTime() + 1).toISOString();
      expect((await poll(watermark)).map((s) => s.id)).not.toContain(target.externalId);

      // ...then a second certificate is issued for the same stone.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const second = await issueGemstoneCertificate(app, labA.ownerToken, {
        gemstoneId,
        type: "COLORED_STONE_ORIGIN",
        data: { species: "Natural corundum", originOpinion: "Sri Lanka" },
      });
      const afterSecond = (await poll(watermark)).find((s) => s.id === target.externalId);
      expect(afterSecond).toBeDefined();
      expect(afterSecond!.status).toBe("CERTIFIED");
      expect(afterSecond!.certificateNumbers).toEqual([first.certificateNumber, second.certificateNumber]);
      expect(new Date(afterSecond!.updatedAt).getTime()).toBeGreaterThan(new Date(caughtUp.updatedAt).getTime());

      watermark = new Date(new Date(afterSecond!.updatedAt).getTime() + 1).toISOString();
      expect((await poll(watermark)).map((s) => s.id)).not.toContain(target.externalId);

      // ...then the first certificate is revoked. No staff revoke endpoint
      // exists in this codebase, so the status is changed on the row — the
      // same thing any future revoke path will do.
      await new Promise((resolve) => setTimeout(resolve, 5));
      await prisma.certificate.update({ where: { id: first.id }, data: { status: "REVOKED" } });

      const afterRevoke = (await poll(watermark)).find((s) => s.id === target.externalId);
      expect(afterRevoke).toBeDefined();
      expect(afterRevoke!.status).toBe("CERTIFIED"); // the request is not re-opened; the certificate carries the revocation
      expect(afterRevoke!.certificateNumbers).toEqual([first.certificateNumber, second.certificateNumber]);
      expect(new Date(afterRevoke!.updatedAt).getTime()).toBeGreaterThan(new Date(afterSecond!.updatedAt).getTime());

      const statuses = await partnerClient(app, keyA).post("/certificates/status", {
        certificateNumbers: afterRevoke!.certificateNumbers,
      });
      expect(
        statuses.body.certificates.map((c: { certificateNumber: string; status: string }) => [c.certificateNumber, c.status]),
      ).toEqual([
        [first.certificateNumber, "REVOKED"],
        [second.certificateNumber, "ISSUED"],
      ]);
      expect(statuses.body.certificates[0].submissionId).toBe(target.externalId);

      expect(await auditActions(target.id)).toEqual([
        "partnerSubmission.create",
        "partnerSubmission.accept",
        "partnerSubmission.certify",
        "partnerSubmission.certificatesChanged",
        "partnerSubmission.certificatesChanged",
      ]);

      // Reading again changes nothing further (the reconcile is idempotent).
      const stable = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      await poll(watermark);
      await partnerView(target.externalId);
      await staff.get("/partner-submissions");
      const stillStable = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      expect(stillStable.updatedAt.getTime()).toBe(stable.updatedAt.getTime());
      expect(await prisma.auditLog.count({ where: { entityType: "PartnerSubmission", entityId: target.id } })).toBe(5);
    });

    it("a certificate issued by a path with no hook is still picked up on the partner's next read", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
      const draft = await staff.post("/certificates", {
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: accepted.body.sample.gemstones[0].id,
        data: { species: "Natural corundum" },
      });

      // Issue it behind the API's back.
      const number = `${prefixA}-MANUAL-${nextRef}`;
      await prisma.certificate.update({
        where: { id: draft.body.id },
        data: { status: "ISSUED", certificateNumber: number, issuedAt: new Date() },
      });
      expect((await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("RECEIVED");

      const list = await partnerClient(app, keyA).get("/submissions?limit=100");
      const listed = list.body.submissions.find((s: { id: string }) => s.id === target.externalId);
      expect(listed.status).toBe("CERTIFIED");
      expect(listed.certificateNumbers).toEqual([number]);
    });

    it("concurrent reads reconcile a change exactly once", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
      const draft = await staff.post("/certificates", {
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: accepted.body.sample.gemstones[0].id,
        data: { species: "Natural corundum" },
      });
      await prisma.certificate.update({
        where: { id: draft.body.id },
        data: { status: "ISSUED", certificateNumber: `${prefixA}-RACE-${nextRef}`, issuedAt: new Date() },
      });

      const client = partnerClient(app, keyA);
      const reads = await Promise.all(Array.from({ length: 6 }, () => client.get(`/submissions/${target.externalId}`)));
      expect(reads.every((res) => res.status === 200)).toBe(true);
      expect((await partnerView(target.externalId)).body.status).toBe("CERTIFIED");
      expect((await auditActions(target.id)).filter((action) => action === "partnerSubmission.certify")).toHaveLength(1);
    });

    it("another laboratory's certificates never touch this laboratory's requests", async () => {
      const target = await createRequest();
      await staffClient(app, labA.ownerToken).post(`/partner-submissions/${target.id}/accept`, {
        gemstone: { species: "Corundum" },
      });
      await issueGemstoneCertificate(app, labB.ownerToken);
      await partnerClient(app, keyB).get("/submissions");

      const partner = await partnerView(target.externalId);
      expect(partner.body.status).toBe("RECEIVED");
      expect(partner.body.certificateNumbers).toEqual([]);
    });
  });

  describe("transition matrix — every illegal move is a 409 and changes nothing", () => {
    type Status = "REQUESTED" | "RECEIVED" | "CERTIFIED" | "REJECTED" | "CANCELLED";
    type Action = "accept" | "reject" | "cancel";

    /** Drives a fresh request into `status` using only real endpoints. */
    async function requestIn(status: Status) {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      if (status === "RECEIVED" || status === "CERTIFIED") {
        const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
        expect(accepted.status).toBe(200);
        if (status === "CERTIFIED") {
          await issueGemstoneCertificate(app, labA.ownerToken, { gemstoneId: accepted.body.sample.gemstones[0].id });
        }
      } else if (status === "REJECTED") {
        await staff.post(`/partner-submissions/${target.id}/reject`, { reason: "matrix" });
      } else if (status === "CANCELLED") {
        await partnerClient(app, keyA).post(`/submissions/${target.externalId}/cancel`);
      }
      expect((await partnerView(target.externalId)).body.status).toBe(status);
      return target;
    }

    function perform(action: Action, target: { id: string; externalId: string }) {
      if (action === "cancel") {
        return partnerClient(app, keyA).post(`/submissions/${target.externalId}/cancel`);
      }
      return staffClient(app, labA.ownerToken).post(
        `/partner-submissions/${target.id}/${action}`,
        action === "reject" ? { reason: "matrix move" } : {},
      );
    }

    const LEGAL: Array<[Status, Action, Status]> = [
      ["REQUESTED", "accept", "RECEIVED"],
      ["REQUESTED", "reject", "REJECTED"],
      ["REQUESTED", "cancel", "CANCELLED"],
      ["RECEIVED", "reject", "REJECTED"],
    ];
    const ILLEGAL: Array<[Status, Action]> = [
      ["RECEIVED", "accept"],
      ["RECEIVED", "cancel"],
      ["CERTIFIED", "accept"],
      ["CERTIFIED", "reject"],
      ["CERTIFIED", "cancel"],
      ["REJECTED", "accept"],
      ["REJECTED", "reject"],
      ["REJECTED", "cancel"],
      ["CANCELLED", "accept"],
      ["CANCELLED", "reject"],
      ["CANCELLED", "cancel"],
    ];

    it.each(LEGAL)("%s --%s--> %s (200, audited)", async (from, action, to) => {
      const target = await requestIn(from);
      const auditBefore = (await auditActions(target.id)).length;
      const res = await perform(action, target);
      expect(res.status).toBe(200);
      expect((await partnerView(target.externalId)).body.status).toBe(to);
      const audit = await auditActions(target.id);
      expect(audit).toHaveLength(auditBefore + 1);
      expect(audit[audit.length - 1]).toBe(`partnerSubmission.${action}`);
    });

    it.each(ILLEGAL)("%s --%s--> 409", async (from, action) => {
      const target = await requestIn(from);
      const before = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      const auditBefore = await auditActions(target.id);
      const samplesBefore = await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } });

      const res = await perform(action, target);
      expect(res.status).toBe(409);
      expect(typeof res.body.message).toBe("string");

      const after = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: target.id } });
      expect(after.status).toBe(from);
      expect(after.rejectionReason).toBe(before.rejectionReason);
      expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
      expect(await auditActions(target.id)).toEqual(auditBefore);
      expect(await prisma.sample.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(samplesBefore);
    });

    it("a rejected or cancelled request never becomes CERTIFIED, whatever is issued for its sample later", async () => {
      const staff = staffClient(app, labA.ownerToken);
      const target = await createRequest();
      const accepted = await staff.post(`/partner-submissions/${target.id}/accept`, { gemstone: { species: "Corundum" } });
      await staff.post(`/partner-submissions/${target.id}/reject`, { reason: "Withdrawn by the laboratory" });
      await issueGemstoneCertificate(app, labA.ownerToken, { gemstoneId: accepted.body.sample.gemstones[0].id });

      expect((await partnerView(target.externalId)).body.status).toBe("REJECTED");
    });
  });
});
