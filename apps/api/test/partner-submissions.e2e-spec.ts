import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PartnerRateLimiter } from "../src/partner/partner-rate-limiter.service";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  TestLab,
  createLab,
  createTestApp,
  issuePartnerKey,
  newRunId,
  partnerClient,
} from "./partner-test-helpers";

/**
 * Partner API v1 — certification requests as the partner sees them
 * (docs/partner-api.md "Submission object"): create (idempotent), read,
 * list with cursor pagination, cancel. The laboratory's side (accept,
 * reject, CERTIFIED) is `partner-requests-staff.e2e-spec.ts`.
 */
describe("Partner API v1 — submissions (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = newRunId();

  let labA: TestLab;
  let labB: TestLab;
  let keyA: string;
  let keyAId: string;
  let keyB: string;

  const VALID_BODY = {
    externalReference: "INV-000123",
    itemKind: "GEMSTONE",
    requestedCertificateType: "GEMSTONE_IDENTIFICATION",
    description: "1.09 ct padparadscha sapphire, cushion",
    declared: { species: null, variety: "Padparadscha", weightCarats: "1.09", color: null, shape: "Cushion" },
    notes: "Customer needs it by Friday",
  };

  function body(overrides: Record<string, unknown> = {}) {
    return { ...VALID_BODY, ...overrides };
  }

  let nextRef = 0;
  function ref(label: string) {
    nextRef += 1;
    return `${label}-${nextRef}`;
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    labA = await createLab(app, prisma, `e2e-psub-a-${runId}`);
    labB = await createLab(app, prisma, `e2e-psub-b-${runId}`);
    const issuedA = await issuePartnerKey(app, labA.ownerToken, "ERP A");
    keyA = issuedA.rawKey;
    keyAId = issuedA.id;
    keyB = (await issuePartnerKey(app, labB.ownerToken, "ERP B")).rawKey;
  });

  beforeEach(() => {
    app.get(PartnerRateLimiter).reset();
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA.laboratoryId, labB.laboratoryId] } } });
    await app.close();
  });

  describe("POST /partner/submissions", () => {
    it("creates a request (201) and returns exactly the contract's Submission object", async () => {
      const res = await partnerClient(app, keyA).post("/submissions", VALID_BODY);
      expect(res.status).toBe(201);

      const row = await prisma.partnerSubmission.findFirstOrThrow({
        where: { laboratoryId: labA.laboratoryId, externalReference: "INV-000123" },
      });
      expect(res.body).toEqual({
        id: `sub_${row.id}`,
        externalReference: "INV-000123",
        status: "REQUESTED",
        itemKind: "GEMSTONE",
        requestedCertificateType: "GEMSTONE_IDENTIFICATION",
        description: "1.09 ct padparadscha sapphire, cushion",
        declared: { species: null, variety: "Padparadscha", weightCarats: "1.09", color: null, shape: "Cushion" },
        notes: "Customer needs it by Friday",
        sampleNumber: null,
        certificateNumbers: [],
        rejectionReason: null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      });
      expect(row.partnerCredentialId).toBe(keyAId);

      // Internal ids never appear.
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(labA.laboratoryId);
      expect(text).not.toContain(keyAId);

      const audit = await prisma.auditLog.findMany({ where: { entityType: "PartnerSubmission", entityId: row.id } });
      expect(audit).toHaveLength(1);
      expect(audit[0].action).toBe("partnerSubmission.create");
      expect(audit[0].laboratoryId).toBe(labA.laboratoryId);
      expect(audit[0].actorUserId).toBeNull();
      expect((audit[0].afterData as { partnerCredentialId: string }).partnerCredentialId).toBe(keyAId);
    });

    it("fills in what is optional: no declared, no notes -> all five declared keys null, notes null", async () => {
      const res = await partnerClient(app, keyA).post("/submissions", {
        externalReference: ref("MINIMAL"),
        itemKind: "JEWELLERY",
        requestedCertificateType: "JEWELLERY_APPRAISAL",
        description: "  18K ring with a blue stone  ",
      });
      expect(res.status).toBe(201);
      expect(res.body.description).toBe("18K ring with a blue stone");
      expect(res.body.declared).toEqual({ species: null, variety: null, weightCarats: null, color: null, shape: null });
      expect(res.body.notes).toBeNull();
      expect(res.body.itemKind).toBe("JEWELLERY");
    });

    it("rejects invalid bodies with a contract-shaped 400 and creates nothing", async () => {
      const before = await prisma.partnerSubmission.count({ where: { laboratoryId: labA.laboratoryId } });
      const invalid: Array<Record<string, unknown>> = [
        body({ externalReference: undefined }),
        body({ externalReference: "" }),
        body({ externalReference: "   " }),
        body({ externalReference: "x".repeat(65) }),
        body({ externalReference: 123 }),
        body({ itemKind: "WATCH" }),
        body({ itemKind: undefined }),
        body({ requestedCertificateType: "MAGIC_REPORT" }),
        body({ requestedCertificateType: undefined }),
        body({ description: undefined }),
        body({ description: "" }),
        body({ description: "d".repeat(501) }),
        body({ notes: "n".repeat(1001) }),
        body({ declared: { weightCarats: 1.09 } }),
        body({ declared: { species: ["corundum"] } }),
        body({ declared: { clarity: "VS1" } }),
        body({ declared: "padparadscha" }),
        body({ declared: [] }),
        body({ status: "CERTIFIED" }),
        body({ sampleNumber: "GRL-S-2026-000001" }),
        body({ laboratoryId: labB.laboratoryId }),
      ];
      for (const [index, invalidBody] of invalid.entries()) {
        const res = await partnerClient(app, keyA).post("/submissions", {
          ...invalidBody,
          // keep each attempt distinct so idempotency can't mask a bug
          ...(typeof invalidBody.externalReference === "string" && invalidBody.externalReference === "INV-000123"
            ? { externalReference: `INVALID-${index}` }
            : {}),
        });
        expect([index, res.status]).toEqual([index, 400]);
        expect(res.body.statusCode).toBe(400);
        expect(res.body.error).toBe("Bad Request");
        expect(typeof res.body.message).toBe("string");
      }
      expect(await prisma.partnerSubmission.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(before);
    });

    it("accepts the documented maximum lengths", async () => {
      const res = await partnerClient(app, keyA).post(
        "/submissions",
        body({ externalReference: "r".repeat(64), description: "d".repeat(500), notes: "n".repeat(1000) }),
      );
      expect(res.status).toBe(201);
    });

    describe("idempotency on (laboratory, externalReference)", () => {
      it("a repeat while the request is open returns 200 with the existing request, unchanged", async () => {
        const externalReference = ref("IDEM-SEQ");
        const first = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        expect(first.status).toBe(201);

        const repeat = await partnerClient(app, keyA).post(
          "/submissions",
          body({ externalReference, description: "a different description", notes: null }),
        );
        expect(repeat.status).toBe(200);
        expect(repeat.body).toEqual(first.body);

        expect(
          await prisma.partnerSubmission.count({ where: { laboratoryId: labA.laboratoryId, externalReference } }),
        ).toBe(1);
        // No second audit entry either: nothing happened.
        const row = await prisma.partnerSubmission.findFirstOrThrow({
          where: { laboratoryId: labA.laboratoryId, externalReference },
        });
        expect(await prisma.auditLog.count({ where: { entityType: "PartnerSubmission", entityId: row.id } })).toBe(1);
      });

      it("the reference is trimmed before it is compared", async () => {
        const externalReference = ref("IDEM-TRIM");
        const first = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        const repeat = await partnerClient(app, keyA).post(
          "/submissions",
          body({ externalReference: `  ${externalReference}  ` }),
        );
        expect(repeat.status).toBe(200);
        expect(repeat.body.id).toBe(first.body.id);
      });

      it("concurrent creates for one reference produce exactly one request (one 201, the rest 200)", async () => {
        const externalReference = ref("IDEM-RACE");
        const client = partnerClient(app, keyA);
        const responses = await Promise.all(
          Array.from({ length: 8 }, () => client.post("/submissions", body({ externalReference }))),
        );

        const statuses = responses.map((res) => res.status).sort();
        expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
        expect(new Set(responses.map((res) => res.body.id)).size).toBe(1);
        expect(
          await prisma.partnerSubmission.count({ where: { laboratoryId: labA.laboratoryId, externalReference } }),
        ).toBe(1);
      });

      it("the database itself refuses a second open request for the same reference", async () => {
        const externalReference = ref("IDEM-DB");
        await partnerClient(app, keyA).post("/submissions", body({ externalReference }));

        const duplicate = prisma.partnerSubmission.create({
          data: {
            laboratoryId: labA.laboratoryId,
            partnerCredentialId: keyAId,
            partnerGroupId: keyAId,
            externalReference,
            itemKind: "GEMSTONE",
            requestedCertificateType: "GEMSTONE_IDENTIFICATION",
            description: "inserted behind the service's back",
          },
        });
        await expect(duplicate).rejects.toMatchObject({ code: "P2002" });
        await expect(duplicate).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      });

      it("once the earlier request is closed (cancelled), the same reference creates a new one", async () => {
        const externalReference = ref("IDEM-REOPEN");
        const first = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        const cancelled = await partnerClient(app, keyA).post(`/submissions/${first.body.id}/cancel`);
        expect(cancelled.body.status).toBe("CANCELLED");

        const second = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        expect(second.status).toBe(201);
        expect(second.body.id).not.toBe(first.body.id);
        expect(second.body.status).toBe("REQUESTED");

        // ...and that new one is idempotent again.
        const repeat = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        expect(repeat.status).toBe(200);
        expect(repeat.body.id).toBe(second.body.id);
      });

      it("the same reference in another laboratory is a separate request", async () => {
        const externalReference = ref("IDEM-TENANT");
        const inA = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        const inB = await partnerClient(app, keyB).post("/submissions", body({ externalReference }));
        expect(inA.status).toBe(201);
        expect(inB.status).toBe(201);
        expect(inB.body.id).not.toBe(inA.body.id);
      });

      it("a separately issued key of the same laboratory is another partner: its own reference space", async () => {
        // (Keys of one partner — a key and its replacement — do share it:
        // partner-groups.e2e-spec.ts.)
        const secondKey = (await issuePartnerKey(app, labA.ownerToken, "Another business")).rawKey;
        const externalReference = ref("IDEM-KEYS");
        const first = await partnerClient(app, keyA).post("/submissions", body({ externalReference }));
        const viaSecondKey = await partnerClient(app, secondKey).post("/submissions", body({ externalReference }));
        expect(viaSecondKey.status).toBe(201);
        expect(viaSecondKey.body.id).not.toBe(first.body.id);
      });
    });
  });

  describe("GET /partner/submissions/:id", () => {
    it("returns the request", async () => {
      const created = await partnerClient(app, keyA).post("/submissions", body({ externalReference: ref("GET") }));
      const res = await partnerClient(app, keyA).get(`/submissions/${created.body.id}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(created.body);
    });

    it("another laboratory's request is a 404 identical to one that does not exist", async () => {
      const inB = await partnerClient(app, keyB).post("/submissions", body({ externalReference: ref("FOREIGN") }));
      expect(inB.status).toBe(201);

      const missing = await partnerClient(app, keyA).get("/submissions/sub_cdoesnotexist0000000000000");
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ statusCode: 404, error: "Not Found", message: "Submission not found" });

      const foreign = await partnerClient(app, keyA).get(`/submissions/${inB.body.id}`);
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);

      // A malformed id and a raw database id (no `sub_` prefix) too.
      const rawId = (inB.body.id as string).replace(/^sub_/, "");
      for (const id of ["not-an-id", rawId, "sub_", "sub_%27%20OR%201=1"]) {
        const res = await partnerClient(app, keyA).get(`/submissions/${id}`);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(missing.body);
      }
    });
  });

  describe("POST /partner/submissions/:id/cancel", () => {
    it("cancels a REQUESTED request (200), audits it, and a second cancel is a 409", async () => {
      const created = await partnerClient(app, keyA).post("/submissions", body({ externalReference: ref("CANCEL") }));
      await new Promise((resolve) => setTimeout(resolve, 5));

      const res = await partnerClient(app, keyA).post(`/submissions/${created.body.id}/cancel`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ...created.body, status: "CANCELLED", updatedAt: res.body.updatedAt });
      expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThan(new Date(created.body.updatedAt).getTime());

      const rowId = (created.body.id as string).replace(/^sub_/, "");
      const audit = await prisma.auditLog.findMany({
        where: { entityType: "PartnerSubmission", entityId: rowId },
        orderBy: { createdAt: "asc" },
      });
      expect(audit.map((entry) => entry.action)).toEqual(["partnerSubmission.create", "partnerSubmission.cancel"]);
      expect(audit[1].beforeData).toEqual({ status: "REQUESTED" });
      expect((audit[1].afterData as { status: string }).status).toBe("CANCELLED");

      const again = await partnerClient(app, keyA).post(`/submissions/${created.body.id}/cancel`);
      expect(again.status).toBe(409);
      expect(again.body.statusCode).toBe(409);
      expect(again.body.error).toBe("Conflict");
      expect(typeof again.body.message).toBe("string");
      expect(await prisma.auditLog.count({ where: { entityType: "PartnerSubmission", entityId: rowId } })).toBe(2);
    });

    it("cannot cancel another laboratory's request: 404, and it stays REQUESTED", async () => {
      const inB = await partnerClient(app, keyB).post("/submissions", body({ externalReference: ref("CANCEL-FOREIGN") }));
      const res = await partnerClient(app, keyA).post(`/submissions/${inB.body.id}/cancel`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, error: "Not Found", message: "Submission not found" });

      const still = await partnerClient(app, keyB).get(`/submissions/${inB.body.id}`);
      expect(still.body.status).toBe("REQUESTED");
    });

    it("concurrent cancels: exactly one wins, the rest get 409", async () => {
      const created = await partnerClient(app, keyA).post("/submissions", body({ externalReference: ref("CANCEL-RACE") }));
      const client = partnerClient(app, keyA);
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => client.post(`/submissions/${created.body.id}/cancel`)),
      );
      expect(responses.map((res) => res.status).sort()).toEqual([200, 409, 409, 409, 409]);
    });
  });

  describe("GET /partner/submissions (updatedSince, limit, cursor)", () => {
    let labC: TestLab;
    let keyC: string;
    let ids: string[];
    const base = new Date("2026-06-01T10:00:00.000Z");

    /** Seven requests in their own laboratory with controlled `updatedAt`:
     * four share one millisecond (the hard case for a cursor), three don't. */
    beforeAll(async () => {
      labC = await createLab(app, prisma, `e2e-psub-c-${runId}`);
      const issued = await issuePartnerKey(app, labC.ownerToken, "ERP C");
      keyC = issued.rawKey;

      ids = [];
      for (let i = 0; i < 7; i++) {
        const res = await partnerClient(app, keyC).post("/submissions", body({ externalReference: `PAGE-${i}` }));
        ids.push((res.body.id as string).replace(/^sub_/, ""));
      }
      const offsetsMs = [0, 1000, 1000, 1000, 1000, 2000, 3000];
      for (const [i, id] of ids.entries()) {
        await prisma.partnerSubmission.update({
          where: { id },
          data: { updatedAt: new Date(base.getTime() + offsetsMs[i]) },
        });
      }
      // A request in another laboratory with a timestamp inside the range.
      const foreign = await partnerClient(app, keyB).post("/submissions", body({ externalReference: "PAGE-FOREIGN" }));
      await prisma.partnerSubmission.update({
        where: { id: (foreign.body.id as string).replace(/^sub_/, "") },
        data: { updatedAt: new Date(base.getTime() + 1000) },
      });
    });

    afterAll(async () => {
      await prisma.laboratory.deleteMany({ where: { id: labC.laboratoryId } });
    });

    /** Expected order: updatedAt ascending, then id ascending. */
    async function expectedOrder(): Promise<string[]> {
      const rows = await prisma.partnerSubmission.findMany({
        where: { laboratoryId: labC.laboratoryId },
        select: { id: true, updatedAt: true },
      });
      return rows
        .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((row) => `sub_${row.id}`);
    }

    it("returns { submissions, nextCursor } ordered by updatedAt ascending, own laboratory only", async () => {
      const res = await partnerClient(app, keyC).get("/submissions");
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(["nextCursor", "submissions"]);
      expect(res.body.nextCursor).toBeNull();
      expect(res.body.submissions.map((s: { id: string }) => s.id)).toEqual(await expectedOrder());
      expect(res.body.submissions.map((s: { externalReference: string }) => s.externalReference)).not.toContain(
        "PAGE-FOREIGN",
      );
    });

    it.each([1, 2, 3, 4, 6, 7, 100])(
      "pages of %i walk every request exactly once, in order, through rows sharing one updatedAt",
      async (limit) => {
        const expected = await expectedOrder();
        const seen: string[] = [];
        let cursor: string | null = null;
        let pages = 0;

        do {
          const query: string = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
          const res = await partnerClient(app, keyC).get(`/submissions${query}`);
          expect(res.status).toBe(200);
          expect(res.body.submissions.length).toBeLessThanOrEqual(limit);
          seen.push(...res.body.submissions.map((s: { id: string }) => s.id));
          cursor = res.body.nextCursor as string | null;
          pages += 1;
          if (cursor !== null) {
            expect(res.body.submissions).toHaveLength(limit);
          }
          app.get(PartnerRateLimiter).reset();
        } while (cursor !== null && pages < 20);

        expect(seen).toEqual(expected);
        expect(new Set(seen).size).toBe(7);
        expect(pages).toBe(Math.max(1, Math.ceil(7 / limit)));
      },
    );

    it("updatedSince is inclusive and combines with the cursor", async () => {
      const expected = await expectedOrder();
      const since = new Date(base.getTime() + 1000).toISOString();

      const all = await partnerClient(app, keyC).get(`/submissions?updatedSince=${encodeURIComponent(since)}`);
      expect(all.status).toBe(200);
      // Everything from the shared millisecond on: 4 + 2 rows, the first excluded.
      expect(all.body.submissions.map((s: { id: string }) => s.id)).toEqual(expected.slice(1));

      const firstPage = await partnerClient(app, keyC).get(
        `/submissions?updatedSince=${encodeURIComponent(since)}&limit=3`,
      );
      expect(firstPage.body.submissions.map((s: { id: string }) => s.id)).toEqual(expected.slice(1, 4));
      const secondPage = await partnerClient(app, keyC).get(
        `/submissions?updatedSince=${encodeURIComponent(since)}&limit=3&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
      );
      expect(secondPage.body.submissions.map((s: { id: string }) => s.id)).toEqual(expected.slice(4, 7));
      expect(secondPage.body.nextCursor).toBeNull();

      const future = await partnerClient(app, keyC).get(
        `/submissions?updatedSince=${encodeURIComponent(new Date(base.getTime() + 3001).toISOString())}`,
      );
      expect(future.body).toEqual({ submissions: [], nextCursor: null });
    });

    it("a change moves the request to the end of the list (and past a client's last updatedSince)", async () => {
      const lastSeen = new Date().toISOString();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const cancelled = await partnerClient(app, keyC).post(`/submissions/sub_${ids[2]}/cancel`);
      expect(cancelled.status).toBe(200);

      const poll = await partnerClient(app, keyC).get(`/submissions?updatedSince=${encodeURIComponent(lastSeen)}`);
      expect(poll.body.submissions.map((s: { id: string }) => s.id)).toEqual([`sub_${ids[2]}`]);
      expect(poll.body.submissions[0].status).toBe("CANCELLED");

      const everything = await partnerClient(app, keyC).get("/submissions");
      const order = everything.body.submissions.map((s: { id: string }) => s.id);
      expect(order[order.length - 1]).toBe(`sub_${ids[2]}`);
    });

    it("rejects a bad limit, updatedSince or cursor with a contract-shaped 400", async () => {
      const badQueries = [
        "?limit=0",
        "?limit=101",
        "?limit=abc",
        "?limit=2.5",
        "?updatedSince=yesterday",
        "?updatedSince=2026-13-45T00:00:00Z",
        "?cursor=not-a-cursor",
        `?cursor=${Buffer.from("garbage").toString("base64url")}`,
        "?unknown=1",
      ];
      for (const query of badQueries) {
        const res = await partnerClient(app, keyC).get(`/submissions${query}`);
        expect([query, res.status]).toEqual([query, 400]);
        expect(res.body.error).toBe("Bad Request");
        expect(typeof res.body.message).toBe("string");
      }
    });
  });
});
