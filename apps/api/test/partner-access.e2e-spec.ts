import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { PartnerRateLimiter } from "../src/partner/partner-rate-limiter.service";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  ALL_PARTNER_SCOPES,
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
 * Partner API v1 — everything that decides whether a call is let in at
 * all (docs/partner-api.md): the key (401), the scope of each route (403),
 * the per-key rate limit (429 + Retry-After), the body size cap (413), and
 * the one error shape all of those answer in.
 */
describe("Partner API v1 — keys, scopes and limits (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = newRunId();

  let lab: TestLab;
  let fullKey: string;
  let certificateNumber: string;
  let submissionId: string;

  type Route = { name: string; scope: string; call: (key: string) => request.Test };
  let routes: Route[];

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    lab = await createLab(app, prisma, `e2e-pacc-${runId}`, {
      certificateNumberPrefix: `PX${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    });
    fullKey = (await issuePartnerKey(app, lab.ownerToken, "Full key")).rawKey;
    certificateNumber = (await issueGemstoneCertificate(app, lab.ownerToken)).certificateNumber;

    const created = await partnerClient(app, fullKey).post("/submissions", {
      externalReference: "ACCESS-1",
      itemKind: "GEMSTONE",
      requestedCertificateType: "GEMSTONE_IDENTIFICATION",
      description: "fixture request",
    });
    submissionId = created.body.id;

    let n = 0;
    routes = [
      { name: "GET /me", scope: "partner:ping", call: (key) => partnerClient(app, key).get("/me") },
      {
        name: "GET /certificates/:number",
        scope: "partner:certificates:read",
        call: (key) => partnerClient(app, key).get(`/certificates/${certificateNumber}`),
      },
      {
        name: "POST /certificates/status",
        scope: "partner:certificates:read",
        call: (key) => partnerClient(app, key).post("/certificates/status", { certificateNumbers: [certificateNumber] }),
      },
      {
        name: "POST /submissions",
        scope: "partner:submissions:write",
        call: (key) =>
          partnerClient(app, key).post("/submissions", {
            externalReference: `ACCESS-NEW-${(n += 1)}`,
            itemKind: "GEMSTONE",
            requestedCertificateType: "GEMSTONE_IDENTIFICATION",
            description: "scope probe",
          }),
      },
      {
        name: "POST /submissions/:id/cancel",
        scope: "partner:submissions:write",
        // an unknown id: 404 once the scope check has passed, 403 if it has not
        call: (key) => partnerClient(app, key).post("/submissions/sub_cscopeprobe000000000000000/cancel"),
      },
      {
        name: "GET /submissions",
        scope: "partner:submissions:read",
        call: (key) => partnerClient(app, key).get("/submissions?limit=1"),
      },
      {
        name: "GET /submissions/:id",
        scope: "partner:submissions:read",
        call: (key) => partnerClient(app, key).get(`/submissions/${submissionId}`),
      },
    ];
  });

  beforeEach(() => {
    app.get(PartnerRateLimiter).reset();
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: lab.laboratoryId } });
    await app.close();
  });

  describe("401 — missing, invalid or revoked key", () => {
    const UNAUTHORIZED = { statusCode: 401, error: "Unauthorized" };

    it("every route refuses a request with no key, a malformed header, an unknown key or a staff token", async () => {
      const unknownKey = `glpk_${"z".repeat(40)}`;
      const headers: Array<string | null> = [
        null,
        "ApiKey",
        "ApiKey ",
        `Bearer ${fullKey}`,
        `apikey ${fullKey}`,
        `ApiKey ${unknownKey}`,
        `ApiKey ${fullKey.slice(0, -3)}abc`,
        `Bearer ${lab.ownerToken}`,
        `ApiKey ${lab.ownerToken}`,
      ];
      for (const route of routes) {
        for (const header of headers) {
          const req = route.call("placeholder");
          const res = header === null ? await req.unset("Authorization") : await req.set("Authorization", header);
          expect([route.name, header, res.status]).toEqual([route.name, header, 401]);
          expect(res.body).toMatchObject(UNAUTHORIZED);
          expect(typeof res.body.message).toBe("string");
        }
      }
    });

    it("a revoked key is refused on every route, with the same body as a key that never existed", async () => {
      const issued = await issuePartnerKey(app, lab.ownerToken, "To be revoked");
      for (const route of routes) {
        expect((await route.call(issued.rawKey)).status).toBeLessThan(500);
      }
      app.get(PartnerRateLimiter).reset();

      const revoke = await request(app.getHttpServer())
        .delete(`/api/v1/partner-credentials/${issued.id}`)
        .set("Authorization", `Bearer ${lab.ownerToken}`);
      expect(revoke.status).toBe(200);

      for (const route of routes) {
        const revoked = await route.call(issued.rawKey);
        const neverExisted = await route.call(`glpk_${"y".repeat(40)}`);
        expect([route.name, revoked.status]).toEqual([route.name, 401]);
        expect(revoked.body).toEqual(neverExisted.body);
      }
    });
  });

  describe("403 — each scope is enforced on its own", () => {
    it.each(ALL_PARTNER_SCOPES)("a key holding only %s reaches exactly that scope's routes", async (scope) => {
      const key = (await issuePartnerKey(app, lab.ownerToken, `Only ${scope}`, [scope])).rawKey;

      for (const route of routes) {
        const res = await route.call(key);
        if (route.scope === scope) {
          // Past the scope check: a real answer (2xx, or the 404 probe).
          expect([route.name, res.status === 403]).toEqual([route.name, false]);
          expect([200, 201, 404]).toContain(res.status);
        } else {
          expect([route.name, res.status]).toEqual([route.name, 403]);
          expect(res.body).toEqual({
            statusCode: 403,
            error: "Forbidden",
            message: `Missing required scope: ${route.scope}`,
          });
        }
      }
    });

    it("a key issued before v1 (only partner:ping) keeps working for /me and gets 403 everywhere else", async () => {
      // Exactly what Phase 0 stored for every credential.
      const legacy = await issuePartnerKey(app, lab.ownerToken, "Phase 0 key");
      await prisma.partnerCredential.update({ where: { id: legacy.id }, data: { scopes: ["partner:ping"] } });

      const me = await partnerClient(app, legacy.rawKey).get("/me");
      expect(me.status).toBe(200);
      expect(me.body).toEqual({
        laboratoryId: lab.laboratoryId,
        laboratoryName: lab.name,
        scopes: ["partner:ping"],
        credentialName: "Phase 0 key",
      });

      for (const route of routes.filter((r) => r.scope !== "partner:ping")) {
        expect([route.name, (await route.call(legacy.rawKey)).status]).toEqual([route.name, 403]);
      }
    });

    it("a 403 leaks nothing and changes nothing", async () => {
      const key = (await issuePartnerKey(app, lab.ownerToken, "Ping only", ["partner:ping"])).rawKey;
      const before = await prisma.partnerSubmission.count({ where: { laboratoryId: lab.laboratoryId } });

      const lookup = await partnerClient(app, key).get(`/certificates/${certificateNumber}`);
      expect(lookup.status).toBe(403);
      expect(JSON.stringify(lookup.body)).not.toContain(certificateNumber);

      const create = await partnerClient(app, key).post("/submissions", {
        externalReference: "FORBIDDEN-1",
        itemKind: "GEMSTONE",
        requestedCertificateType: "GEMSTONE_IDENTIFICATION",
        description: "must not be created",
      });
      expect(create.status).toBe(403);
      expect(await prisma.partnerSubmission.count({ where: { laboratoryId: lab.laboratoryId } })).toBe(before);
    });

    it("the full key reaches every route", async () => {
      const me = await partnerClient(app, fullKey).get("/me");
      expect(me.body.scopes).toEqual(ALL_PARTNER_SCOPES);
      for (const route of routes) {
        expect([200, 201, 404]).toContain((await route.call(fullKey)).status);
      }
    });
  });

  describe("429 — 60 requests per minute per key", () => {
    it("the 61st request in a minute is refused with Retry-After; other keys are unaffected", async () => {
      const limiter = app.get(PartnerRateLimiter);
      expect(limiter.limit).toBe(60);

      const key = (await issuePartnerKey(app, lab.ownerToken, "Busy key")).rawKey;
      const otherKey = (await issuePartnerKey(app, lab.ownerToken, "Quiet key")).rawKey;
      const client = partnerClient(app, key);

      // Mixed traffic: every authenticated call counts, whatever it returns.
      for (let i = 0; i < 60; i++) {
        const res = i % 3 === 0 ? await client.get("/submissions?limit=1") : await client.get("/me");
        expect([i, res.status]).toEqual([i, 200]);
      }

      const limited = await client.get("/me");
      expect(limited.status).toBe(429);
      expect(limited.body.statusCode).toBe(429);
      expect(limited.body.error).toBe("Too Many Requests");
      expect(typeof limited.body.message).toBe("string");
      const retryAfter = Number(limited.headers["retry-after"]);
      expect(Number.isInteger(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(60);

      // Still limited on a different route, and a write is refused before it runs.
      const before = await prisma.partnerSubmission.count({ where: { laboratoryId: lab.laboratoryId } });
      const write = await client.post("/submissions", {
        externalReference: "RATE-LIMITED",
        itemKind: "GEMSTONE",
        requestedCertificateType: "GEMSTONE_IDENTIFICATION",
        description: "must not be created",
      });
      expect(write.status).toBe(429);
      expect(write.headers["retry-after"]).toBeDefined();
      expect(await prisma.partnerSubmission.count({ where: { laboratoryId: lab.laboratoryId } })).toBe(before);

      // Per key, not per laboratory or per IP.
      expect((await partnerClient(app, otherKey).get("/me")).status).toBe(200);

      // An unauthenticated request is a 401, not a 429 — the limit is keyed on a valid key.
      expect((await request(app.getHttpServer()).get("/api/v1/partner/me")).status).toBe(401);
    }, 60_000);
  });

  describe("request body", () => {
    const base = {
      externalReference: "BODY-1",
      itemKind: "GEMSTONE",
      requestedCertificateType: "GEMSTONE_IDENTIFICATION",
      description: "body size probe",
    };

    it("a body over 64 KB is refused with a contract-shaped 413 before anything runs", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/partner/submissions")
        .set("Authorization", `ApiKey ${fullKey}`)
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ ...base, notes: "x".repeat(70 * 1024) }));
      expect(res.status).toBe(413);
      expect(res.headers["content-type"]).toContain("application/json");
      expect(res.body).toEqual({
        statusCode: 413,
        error: "Payload Too Large",
        message: "Request body is larger than the 64 KB limit",
      });
      expect(
        await prisma.partnerSubmission.count({ where: { laboratoryId: lab.laboratoryId, externalReference: "BODY-1" } }),
      ).toBe(0);
    });

    it("a body just under 64 KB is parsed (and then fails field validation with a 400, not a 413)", async () => {
      const res = await partnerClient(app, fullKey).post("/submissions", { ...base, notes: "x".repeat(60 * 1024) });
      expect(res.status).toBe(400);
      expect(res.body.message).toContain("notes");
    });

    it("malformed JSON is a contract-shaped 400", async () => {
      const res = await request(app.getHttpServer())
        .post("/api/v1/partner/certificates/status")
        .set("Authorization", `ApiKey ${fullKey}`)
        .set("Content-Type", "application/json")
        .send('{"certificateNumbers": ["GRL-2026-000001"');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, error: "Bad Request", message: "Request body is not valid JSON" });
    });

    it("the 64 KB cap is the Partner API's own — staff routes keep the API-wide limit", async () => {
      const res = await staffClient(app, lab.ownerToken).post("/samples", { description: "y".repeat(80 * 1024) });
      expect(res.status).toBe(201);
    });
  });

  describe("unchanged from Phase 0", () => {
    it("lastUsedAt is still updated by an authenticated call, and never by a refused one", async () => {
      const issued = await issuePartnerKey(app, lab.ownerToken, "Usage tracking");
      expect((await prisma.partnerCredential.findUniqueOrThrow({ where: { id: issued.id } })).lastUsedAt).toBeNull();

      await request(app.getHttpServer())
        .get("/api/v1/partner/me")
        .set("Authorization", `ApiKey ${issued.rawKey.slice(0, -2)}zz`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect((await prisma.partnerCredential.findUniqueOrThrow({ where: { id: issued.id } })).lastUsedAt).toBeNull();

      const startedAt = Date.now();
      expect((await partnerClient(app, issued.rawKey).get("/submissions?limit=1")).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 150)); // fire-and-forget write
      const used = await prisma.partnerCredential.findUniqueOrThrow({ where: { id: issued.id } });
      expect(used.lastUsedAt).not.toBeNull();
      expect(used.lastUsedAt!.getTime()).toBeGreaterThanOrEqual(startedAt - 1000);
    });

    it("an unknown route under /partner is a plain 404, not a way around the guards", async () => {
      const res = await partnerClient(app, fullKey).get("/samples");
      expect(res.status).toBe(404);
    });
  });
});
