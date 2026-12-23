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
 * Partner groups (docs/partner-api.md "Partners and keys").
 *
 * A laboratory can hold keys for several unrelated businesses. Their
 * certification requests must never be visible to one another — while one
 * business that replaces its key must keep its own history. So:
 *
 *   - a normally issued key is a partner (group) of its own;
 *   - a replacement key joins the group of the key it replaces;
 *   - every partner-side submission operation is scoped by
 *     (laboratory, group), and another group's request is the same 404 as
 *     one that does not exist.
 */
describe("Partner API v1 — partner groups (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = newRunId();
  const prefix = `PG${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  let lab: TestLab;
  let otherLab: TestLab;

  /** Partner A's first key. */
  let keyA: { id: string; rawKey: string };
  /** Partner B — an unrelated business with a key for the same laboratory. */
  let keyB: { id: string; rawKey: string };
  /** A replacement key for partner A (same group as keyA). */
  let keyA2: { id: string; rawKey: string };

  const NOT_FOUND = { statusCode: 404, error: "Not Found", message: "Submission not found" };

  let nextRef = 0;
  function body(externalReference?: string, overrides: Record<string, unknown> = {}) {
    nextRef += 1;
    return {
      externalReference: externalReference ?? `GRP-${nextRef}`,
      itemKind: "GEMSTONE",
      requestedCertificateType: "GEMSTONE_IDENTIFICATION",
      description: `Partner item ${nextRef} — confidential description`,
      declared: { variety: "Padparadscha" },
      notes: "confidential note",
      ...overrides,
    };
  }

  function issueReplacement(token: string, credentialId: string, payload: object = {}) {
    return request(app.getHttpServer())
      .post(`/api/v1/partner-credentials/${credentialId}/replacement`)
      .set("Authorization", `Bearer ${token}`)
      .send(payload);
  }

  async function listIds(rawKey: string, query = "?limit=100"): Promise<string[]> {
    const res = await partnerClient(app, rawKey).get(`/submissions${query}`);
    expect(res.status).toBe(200);
    return res.body.submissions.map((s: { id: string }) => s.id);
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    lab = await createLab(app, prisma, `e2e-pgrp-a-${runId}`, { certificateNumberPrefix: prefix });
    otherLab = await createLab(app, prisma, `e2e-pgrp-b-${runId}`);
    keyA = await issuePartnerKey(app, lab.ownerToken, "Business A");
    keyB = await issuePartnerKey(app, lab.ownerToken, "Business B");

    const replacement = await issueReplacement(lab.ownerToken, keyA.id, { name: "Business A (rotated key)" });
    expect(replacement.status).toBe(201);
    keyA2 = { id: replacement.body.id, rawKey: replacement.body.rawKey };
  });

  beforeEach(() => {
    app.get(PartnerRateLimiter).reset();
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [lab.laboratoryId, otherLab.laboratoryId] } } });
    await app.close();
  });

  describe("issuing keys", () => {
    it("a normally issued key starts a group of its own: partnerGroupId is its own id", async () => {
      const rows = await prisma.partnerCredential.findMany({ where: { id: { in: [keyA.id, keyB.id] } } });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.partnerGroupId).toBe(row.id);
      }
      // Two ordinary keys with the very same name are still two partners.
      const sameName = await issuePartnerKey(app, lab.ownerToken, "Business A");
      const stored = await prisma.partnerCredential.findUniqueOrThrow({ where: { id: sameName.id } });
      expect(stored.partnerGroupId).toBe(sameName.id);
      expect(stored.partnerGroupId).not.toBe(keyA.id);
    });

    it("a replacement key is a new key in the same group; the old key is untouched and still works", async () => {
      expect(keyA2.id).not.toBe(keyA.id);
      expect(keyA2.rawKey).not.toBe(keyA.rawKey);

      const [original, replacement] = await Promise.all([
        prisma.partnerCredential.findUniqueOrThrow({ where: { id: keyA.id } }),
        prisma.partnerCredential.findUniqueOrThrow({ where: { id: keyA2.id } }),
      ]);
      expect(replacement.partnerGroupId).toBe(keyA.id);
      expect(replacement.laboratoryId).toBe(lab.laboratoryId);
      expect(replacement.name).toBe("Business A (rotated key)");
      expect(replacement.hashedKey).not.toBe(original.hashedKey);
      expect(original.revokedAt).toBeNull();
      expect(original.partnerGroupId).toBe(keyA.id);

      expect((await partnerClient(app, keyA.rawKey).get("/me")).status).toBe(200);
      const me = await partnerClient(app, keyA2.rawKey).get("/me");
      expect(me.status).toBe(200);
      expect(me.body.credentialName).toBe("Business A (rotated key)");
    });

    it("/me does not reveal the group", async () => {
      const me = await partnerClient(app, keyA2.rawKey).get("/me");
      expect(Object.keys(me.body).sort()).toEqual(["credentialName", "laboratoryId", "laboratoryName", "scopes"]);
      expect(JSON.stringify(me.body)).not.toContain(keyA.id);
    });

    it("a replacement takes the replaced key's name and scopes unless told otherwise, and returns the raw key once", async () => {
      const narrow = await issuePartnerKey(app, lab.ownerToken, "Lookup only", [
        "partner:certificates:read",
        "partner:ping",
      ]);

      const copy = await issueReplacement(lab.ownerToken, narrow.id);
      expect(copy.status).toBe(201);
      expect(copy.body.name).toBe("Lookup only");
      expect(copy.body.scopes).toEqual(["partner:ping", "partner:certificates:read"]);
      expect(copy.body.partnerGroupId).toBe(narrow.id);
      expect(copy.body.rawKey).toMatch(/^glpk_/);
      expect(copy.body.hashedKey).toBeUndefined();

      const widened = await issueReplacement(lab.ownerToken, narrow.id, {
        scopes: ["partner:submissions:read", "partner:ping"],
      });
      expect(widened.status).toBe(201);
      expect(widened.body.scopes).toEqual(["partner:ping", "partner:submissions:read"]);
      expect(widened.body.partnerGroupId).toBe(narrow.id);

      // A replacement of a replacement stays in the original group.
      const chained = await issueReplacement(lab.ownerToken, copy.body.id);
      expect(chained.body.partnerGroupId).toBe(narrow.id);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityType: "PartnerCredential", entityId: copy.body.id },
      });
      expect(audit.action).toBe("partnerCredential.createReplacement");
      expect(audit.actorUserId).toBe(lab.ownerUserId);
      expect(audit.afterData).toMatchObject({ partnerGroupId: narrow.id, replacesCredentialId: narrow.id });
      expect(JSON.stringify(audit.afterData)).not.toContain(copy.body.rawKey);
    });

    it("rejects an invalid replacement body (400) and creates nothing", async () => {
      const before = await prisma.partnerCredential.count({ where: { laboratoryId: lab.laboratoryId } });
      for (const bad of [
        { scopes: [] },
        { scopes: ["partner:everything"] },
        { name: "x" },
        { partnerGroupId: keyB.id },
        { laboratoryId: otherLab.laboratoryId },
      ]) {
        expect((await issueReplacement(lab.ownerToken, keyA.id, bad)).status).toBe(400);
      }
      expect(await prisma.partnerCredential.count({ where: { laboratoryId: lab.laboratoryId } })).toBe(before);
    });

    it("the replacement route needs a staff token with partnerCredential:create, and never crosses laboratories", async () => {
      const path = `/api/v1/partner-credentials/${keyA.id}/replacement`;
      expect((await request(app.getHttpServer()).post(path)).status).toBe(401);
      // A partner key can never mint itself a sibling.
      expect(
        (await request(app.getHttpServer()).post(path).set("Authorization", `ApiKey ${keyA.rawKey}`)).status,
      ).toBe(401);

      const reader = await createStaffUser(app, prisma, lab, "TEST_KEY_READER", ["partnerCredential:read"]);
      expect((await issueReplacement(reader.token, keyA.id)).status).toBe(403);

      const before = await prisma.partnerCredential.count();
      const foreign = await issueReplacement(otherLab.ownerToken, keyA.id);
      expect(foreign.status).toBe(404);
      const missing = await issueReplacement(otherLab.ownerToken, "cdoesnotexist0000000000000");
      expect(missing.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      expect(await prisma.partnerCredential.count()).toBe(before);
    });

    it("staff see the group on every listed key, and still never the key itself", async () => {
      const res = await staffClient(app, lab.ownerToken).get("/partner-credentials");
      expect(res.status).toBe(200);
      const byId = new Map<string, { partnerGroupId: string }>(
        res.body.map((c: { id: string; partnerGroupId: string }) => [c.id, c]),
      );
      expect(byId.get(keyA.id)!.partnerGroupId).toBe(keyA.id);
      expect(byId.get(keyA2.id)!.partnerGroupId).toBe(keyA.id);
      expect(byId.get(keyB.id)!.partnerGroupId).toBe(keyB.id);

      const text = JSON.stringify(res.body);
      for (const secret of [keyA.rawKey, keyA2.rawKey, keyB.rawKey, "hashedKey", "rawKey"]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe("requests are private to the partner that sent them", () => {
    let submissionA: { id: string; externalReference: string };

    beforeAll(async () => {
      const created = await partnerClient(app, keyA.rawKey).post("/submissions", body("INV-SHARED-1"));
      expect(created.status).toBe(201);
      submissionA = created.body;
    });

    it("partner B cannot read partner A's request: 404, identical to one that does not exist", async () => {
      const missing = await partnerClient(app, keyB.rawKey).get("/submissions/sub_cdoesnotexist0000000000000");
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual(NOT_FOUND);

      const other = await partnerClient(app, keyB.rawKey).get(`/submissions/${submissionA.id}`);
      expect(other.status).toBe(404);
      expect(other.body).toEqual(missing.body);
      expect(JSON.stringify(other.body)).not.toContain("confidential");
    });

    it("partner B cannot cancel partner A's request: 404, it stays REQUESTED, nothing is audited", async () => {
      const rowId = submissionA.id.replace(/^sub_/, "");
      const auditBefore = await prisma.auditLog.count({ where: { entityType: "PartnerSubmission", entityId: rowId } });

      const res = await partnerClient(app, keyB.rawKey).post(`/submissions/${submissionA.id}/cancel`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);

      const row = await prisma.partnerSubmission.findUniqueOrThrow({ where: { id: rowId } });
      expect(row.status).toBe("REQUESTED");
      expect(await prisma.auditLog.count({ where: { entityType: "PartnerSubmission", entityId: rowId } })).toBe(
        auditBefore,
      );
    });

    it("partner B's list never contains partner A's requests — plain, with updatedSince, or paged", async () => {
      const mine = await partnerClient(app, keyB.rawKey).post("/submissions", body());
      for (let i = 0; i < 3; i++) {
        await partnerClient(app, keyA.rawKey).post("/submissions", body());
      }
      const idsOfA = new Set(await listIds(keyA.rawKey));
      expect(idsOfA.has(submissionA.id)).toBe(true);
      expect(idsOfA.size).toBeGreaterThanOrEqual(4);

      const plain = await listIds(keyB.rawKey);
      expect(plain).toEqual([mine.body.id]);

      const since = await listIds(keyB.rawKey, `?updatedSince=${encodeURIComponent("2000-01-01T00:00:00.000Z")}`);
      expect(since).toEqual([mine.body.id]);

      // Page through everything B can see, one at a time.
      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const res: request.Response = await partnerClient(app, keyB.rawKey).get(
          `/submissions?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        paged.push(...res.body.submissions.map((s: { id: string }) => s.id));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(paged).toEqual([mine.body.id]);
      expect(paged.some((id) => idsOfA.has(id))).toBe(false);

      // A cursor taken from partner A's listing gives partner B nothing of A's.
      const pageOfA = await partnerClient(app, keyA.rawKey).get("/submissions?limit=1");
      const replayed = await partnerClient(app, keyB.rawKey).get(
        `/submissions?limit=100&cursor=${encodeURIComponent(pageOfA.body.nextCursor)}`,
      );
      expect(replayed.status).toBe(200);
      expect(replayed.body.submissions.some((s: { id: string }) => idsOfA.has(s.id))).toBe(false);
    });

    it("partner B can use the same externalReference: a separate request, both open at once", async () => {
      const mine = await partnerClient(app, keyB.rawKey).post("/submissions", body("INV-SHARED-1"));
      expect(mine.status).toBe(201);
      expect(mine.body.id).not.toBe(submissionA.id);
      expect(mine.body.externalReference).toBe("INV-SHARED-1");

      // Each partner's repeat is idempotent on its own request only.
      const repeatB = await partnerClient(app, keyB.rawKey).post("/submissions", body("INV-SHARED-1"));
      expect(repeatB.status).toBe(200);
      expect(repeatB.body.id).toBe(mine.body.id);
      const repeatA = await partnerClient(app, keyA.rawKey).post("/submissions", body("INV-SHARED-1"));
      expect(repeatA.status).toBe(200);
      expect(repeatA.body.id).toBe(submissionA.id);

      const open = await prisma.partnerSubmission.findMany({
        where: { laboratoryId: lab.laboratoryId, externalReference: "INV-SHARED-1", status: "REQUESTED" },
      });
      expect(open.map((row) => row.partnerGroupId).sort()).toEqual([keyA.id, keyB.id].sort());

      // The database still refuses a second open request inside one group.
      await expect(
        prisma.partnerSubmission.create({
          data: {
            laboratoryId: lab.laboratoryId,
            partnerCredentialId: keyB.id,
            partnerGroupId: keyB.id,
            externalReference: "INV-SHARED-1",
            itemKind: "GEMSTONE",
            requestedCertificateType: "GEMSTONE_IDENTIFICATION",
            description: "inserted behind the service's back",
          },
        }),
      ).rejects.toMatchObject({ code: "P2002" });
    });

    it("concurrent creates of one reference by two partners: exactly one request each", async () => {
      const reference = "INV-RACE-GROUPS";
      const responses = await Promise.all([
        ...Array.from({ length: 4 }, () => partnerClient(app, keyA.rawKey).post("/submissions", body(reference))),
        ...Array.from({ length: 4 }, () => partnerClient(app, keyB.rawKey).post("/submissions", body(reference))),
      ]);
      expect(responses.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 201, 201]);
      expect(new Set(responses.slice(0, 4).map((res) => res.body.id)).size).toBe(1);
      expect(new Set(responses.slice(4).map((res) => res.body.id)).size).toBe(1);
      expect(responses[0].body.id).not.toBe(responses[4].body.id);
    });
  });

  describe("a replacement key keeps the partner's history", () => {
    it("sees the requests made with the old key — get, list and idempotent create", async () => {
      const created = await partnerClient(app, keyA.rawKey).post("/submissions", body("INV-ROTATE-1"));
      expect(created.status).toBe(201);

      const got = await partnerClient(app, keyA2.rawKey).get(`/submissions/${created.body.id}`);
      expect(got.status).toBe(200);
      expect(got.body).toEqual(created.body);

      expect(await listIds(keyA2.rawKey)).toEqual(await listIds(keyA.rawKey));

      // The ERP retrying a create after switching keys must not duplicate it.
      const repeat = await partnerClient(app, keyA2.rawKey).post("/submissions", body("INV-ROTATE-1"));
      expect(repeat.status).toBe(200);
      expect(repeat.body.id).toBe(created.body.id);

      // ...and the old key sees what the new key creates.
      const viaNewKey = await partnerClient(app, keyA2.rawKey).post("/submissions", body("INV-ROTATE-2"));
      expect(viaNewKey.status).toBe(201);
      expect((await partnerClient(app, keyA.rawKey).get(`/submissions/${viaNewKey.body.id}`)).status).toBe(200);
      // Partner B still sees neither.
      expect((await partnerClient(app, keyB.rawKey).get(`/submissions/${viaNewKey.body.id}`)).status).toBe(404);

      const row = await prisma.partnerSubmission.findUniqueOrThrow({
        where: { id: (viaNewKey.body.id as string).replace(/^sub_/, "") },
      });
      expect(row.partnerCredentialId).toBe(keyA2.id);
      expect(row.partnerGroupId).toBe(keyA.id);
    });

    it("can cancel a request made with the old key, and the audit entry names the key that did it", async () => {
      const created = await partnerClient(app, keyA.rawKey).post("/submissions", body());
      const cancelled = await partnerClient(app, keyA2.rawKey).post(`/submissions/${created.body.id}/cancel`);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe("CANCELLED");

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: {
          entityType: "PartnerSubmission",
          entityId: (created.body.id as string).replace(/^sub_/, ""),
          action: "partnerSubmission.cancel",
        },
      });
      expect((audit.afterData as { partnerCredentialId: string }).partnerCredentialId).toBe(keyA2.id);
    });

    it("revoking the old key ends the switch-over: the old key is refused, the new one keeps the history", async () => {
      const partner = await issuePartnerKey(app, lab.ownerToken, "Business C");
      const created = await partnerClient(app, partner.rawKey).post("/submissions", body("INV-C-1"));
      const replacement = await issueReplacement(lab.ownerToken, partner.id);

      const revoke = await request(app.getHttpServer())
        .delete(`/api/v1/partner-credentials/${partner.id}`)
        .set("Authorization", `Bearer ${lab.ownerToken}`);
      expect(revoke.status).toBe(200);

      expect((await partnerClient(app, partner.rawKey).get(`/submissions/${created.body.id}`)).status).toBe(401);
      const viaNew = await partnerClient(app, replacement.body.rawKey).get(`/submissions/${created.body.id}`);
      expect(viaNew.status).toBe(200);
      expect(viaNew.body.id).toBe(created.body.id);

      // A partner whose only key was revoked first can still be given a key
      // back into its own history.
      const afterTheFact = await issueReplacement(lab.ownerToken, partner.id);
      expect(afterTheFact.status).toBe(201);
      expect(
        (await partnerClient(app, afterTheFact.body.rawKey).get(`/submissions/${created.body.id}`)).status,
      ).toBe(200);
      // The revoked key itself stays revoked.
      expect((await partnerClient(app, partner.rawKey).get("/me")).status).toBe(401);
    });
  });

  describe("certificates stay laboratory-wide, but do not point at another partner's request", () => {
    it("any key of the laboratory can look a certificate up; only the owning partner gets submissionId", async () => {
      const staff = staffClient(app, lab.ownerToken);
      const created = await partnerClient(app, keyA.rawKey).post("/submissions", body("INV-CERT-1"));
      const rowId = (created.body.id as string).replace(/^sub_/, "");
      const accepted = await staff.post(`/partner-submissions/${rowId}/accept`, { gemstone: { species: "Corundum" } });
      expect(accepted.status).toBe(200);
      const issued = await issueGemstoneCertificate(app, lab.ownerToken, {
        gemstoneId: accepted.body.sample.gemstones[0].id,
      });

      const forA = await partnerClient(app, keyA.rawKey).get(`/certificates/${issued.certificateNumber}`);
      const forA2 = await partnerClient(app, keyA2.rawKey).get(`/certificates/${issued.certificateNumber}`);
      const forB = await partnerClient(app, keyB.rawKey).get(`/certificates/${issued.certificateNumber}`);
      expect([forA.status, forA2.status, forB.status]).toEqual([200, 200, 200]);

      expect(forA.body.submissionId).toBe(created.body.id);
      expect(forA2.body.submissionId).toBe(created.body.id);
      expect(forB.body.submissionId).toBeNull();
      // Apart from that one field, every partner gets the same certificate.
      expect({ ...forB.body, submissionId: created.body.id }).toEqual(forA.body);
      expect(JSON.stringify(forB.body)).not.toContain(rowId);
      expect(JSON.stringify(forB.body)).not.toContain("INV-CERT-1");

      const batchB = await partnerClient(app, keyB.rawKey).post("/certificates/status", {
        certificateNumbers: [issued.certificateNumber],
      });
      expect(batchB.status).toBe(200);
      expect(batchB.body.certificates[0].submissionId).toBeNull();
      const batchA = await partnerClient(app, keyA2.rawKey).post("/certificates/status", {
        certificateNumbers: [issued.certificateNumber],
      });
      expect(batchA.body.certificates[0].submissionId).toBe(created.body.id);

      // The request itself: CERTIFIED for partner A (either key), invisible to B.
      expect((await partnerClient(app, keyA2.rawKey).get(`/submissions/${created.body.id}`)).body.status).toBe(
        "CERTIFIED",
      );
      expect((await partnerClient(app, keyB.rawKey).get(`/submissions/${created.body.id}`)).status).toBe(404);
    });
  });

  describe("laboratory staff see every partner's requests, labelled by partner", () => {
    it("the queue names the partner (group) and the key each request came from", async () => {
      const viaOld = await partnerClient(app, keyA.rawKey).post("/submissions", body());
      const viaNew = await partnerClient(app, keyA2.rawKey).post("/submissions", body());
      const fromB = await partnerClient(app, keyB.rawKey).post("/submissions", body());

      const res = await staffClient(app, lab.ownerToken).get("/partner-submissions");
      expect(res.status).toBe(200);
      type Row = { id: string; partner: { groupId: string; name: string }; partnerCredential: { id: string; name: string } };
      const byId = new Map<string, Row>(res.body.map((row: Row) => [`sub_${row.id}`, row]));

      expect(byId.get(viaOld.body.id)).toMatchObject({
        partner: { groupId: keyA.id, name: "Business A" },
        partnerCredential: { id: keyA.id, name: "Business A" },
      });
      // Sent with the replacement key: same partner, different key.
      expect(byId.get(viaNew.body.id)).toMatchObject({
        partner: { groupId: keyA.id, name: "Business A" },
        partnerCredential: { id: keyA2.id, name: "Business A (rotated key)" },
      });
      expect(byId.get(fromB.body.id)).toMatchObject({
        partner: { groupId: keyB.id, name: "Business B" },
        partnerCredential: { id: keyB.id, name: "Business B" },
      });
    });

    it("another laboratory's staff and keys see none of it", async () => {
      const created = await partnerClient(app, keyA.rawKey).post("/submissions", body());
      const rowId = (created.body.id as string).replace(/^sub_/, "");
      const foreignKey = await issuePartnerKey(app, otherLab.ownerToken, "Other lab ERP");

      expect((await partnerClient(app, foreignKey.rawKey).get(`/submissions/${created.body.id}`)).status).toBe(404);
      expect((await partnerClient(app, foreignKey.rawKey).post(`/submissions/${created.body.id}/cancel`)).status).toBe(404);
      expect(await listIds(foreignKey.rawKey)).toEqual([]);
      expect((await staffClient(app, otherLab.ownerToken).get(`/partner-submissions/${rowId}`)).status).toBe(404);
      expect((await staffClient(app, otherLab.ownerToken).get("/partner-submissions")).body).toEqual([]);
    });
  });
});
