import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { CertificateStatus, PlanTier, SubscriptionStatus } from "@prisma/client";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { monthWindow } from "../src/subscription/month-window";

/**
 * Subscription plans e2e — real Postgres, no mocks. Covers what counts
 * towards the monthly certificate allowance and what never does, the refusal
 * at the limit (including several people issuing at once), tenant isolation,
 * and who may read or change plans (docs/subscription-plans.md).
 */
describe("Subscription plans (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const testPassword = `Pw-${runId}-${runId}`;
  const TIMEZONE = "Asia/Colombo";

  interface Lab {
    id: string;
    slug: string;
    gemstoneId: string;
    ownerToken: string;
    outsiderToken: string;
  }
  let labA: Lab;
  let labB: Lab;
  let platformToken: string;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(slug: string, laboratoryId: string, email: string, permissionKeys: string[]) {
    const role = await prisma.role.create({ data: { laboratoryId, key: email, name: email } });
    for (const key of permissionKeys) {
      const [module, action] = key.split(":");
      const permission = await prisma.permission.upsert({ where: { key }, update: {}, create: { key, module, action } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    const user = await prisma.user.create({
      data: { laboratoryId, email, fullName: email, passwordHash: await argon2.hash(testPassword) },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const res = await http().post("/api/v1/auth/login").send({ laboratorySlug: slug, email, password: testPassword });
    return res.body.accessToken as string;
  }

  async function createLab(name: string): Promise<Lab> {
    const slug = `plan-${name}-${runId}`;
    const { id } = await prisma.laboratory.create({ data: { name: slug, slug, country: "LK", timezone: TIMEZONE } });
    const sample = await prisma.sample.create({
      data: { laboratoryId: id, sampleNumber: `PLAN-S-${slug}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: { laboratoryId: id, sampleId: sample.id, gemstoneNumber: `PLAN-G-${slug}`, species: "Corundum" },
    });
    return {
      id,
      slug,
      gemstoneId: gemstone.id,
      ownerToken: await login(slug, id, "owner@example.com", ["certificate:read", "certificate:create", "certificate:issue"]),
      outsiderToken: await login(slug, id, "outsider@example.com", ["gemstone:create"]),
    };
  }

  async function draft(lab: Lab): Promise<string> {
    const res = await http()
      .post("/api/v1/certificates")
      .set(auth(lab.ownerToken))
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: lab.gemstoneId, data: { species: "Corundum", variety: "Sapphire" } });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }
  const issue = (lab: Lab, id: string) => http().post(`/api/v1/certificates/${id}/issue`).set(auth(lab.ownerToken));
  const allowance = async (lab: Lab) =>
    (await http().get("/api/v1/laboratory/certificate-allowance").set(auth(lab.ownerToken)).expect(200)).body;
  const setPlan = (lab: Lab, body: Record<string, unknown>) =>
    http().put(`/api/v1/platform/laboratories/${lab.id}/subscription`).set(auth(platformToken)).send(body);
  const clearCertificates = (lab: Lab) =>
    prisma.certificate.updateMany({ where: { laboratoryId: lab.id }, data: { issuedAt: new Date("2020-01-15T00:00:00Z") } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const platformEmail = `plan-platform-${runId}@example.com`;
    await prisma.platformUser.create({
      data: { email: platformEmail, fullName: "Plan Platform", passwordHash: await argon2.hash(testPassword) },
    });
    const res = await http().post("/api/v1/platform/auth/login").send({ email: platformEmail, password: testPassword });
    platformToken = res.body.accessToken;
    expect(platformToken).toBeTruthy();

    labA = await createLab("a");
    labB = await createLab("b");
  }, 60_000);

  afterAll(async () => {
    const laboratoryId = { in: [labA?.id, labB?.id].filter(Boolean) };
    await prisma.auditLog.deleteMany({ where: { laboratoryId } });
    await prisma.laboratory.deleteMany({ where: { id: laboratoryId } });
    await prisma.platformUser.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  describe("the allowance", () => {
    it("puts a laboratory nobody has placed on a plan on Starter, never on no limit", async () => {
      const starter = await prisma.plan.findUniqueOrThrow({ where: { tier: PlanTier.STARTER } });
      const body = await allowance(labB);
      expect(body).toMatchObject({ plan: { tier: "STARTER" }, state: "OK", limit: starter.maxCertificatesPerMonth, used: 0 });
      expect(body.limit).toBeGreaterThan(0);
      expect(body.renewsAt).toBe(monthWindow(new Date(), TIMEZONE).end.toISOString());
    });

    it("counts issuing once, and never a draft, a preview, a reprint or a QR check", async () => {
      await setPlan(labA, { tier: "PROFESSIONAL", agreedCertificatesPerMonth: 5 }).expect(200);
      const id = await draft(labA);
      expect((await allowance(labA)).used).toBe(0);
      await http().get(`/api/v1/certificates/${id}/preview`).set(auth(labA.ownerToken)).expect(200);
      expect((await allowance(labA)).used).toBe(0);

      const issued = await issue(labA, id).expect(201);
      expect(await allowance(labA)).toMatchObject({ used: 1, remaining: 4, limit: 5 });

      for (let i = 0; i < 2; i++) {
        await http()
          .post(`/api/v1/certificates/${id}/print-events`)
          .set(auth(labA.ownerToken))
          .send({ layouts: ["sapphire", "advanced"], includedTerms: true });
      }
      await http().get(`/api/v1/public/verify/${issued.body.certificateNumber}`).expect(200);
      expect((await allowance(labA)).used).toBe(1);
    });

    it("warns from four fifths, then refuses with a plain reason and leaves the draft untouched", async () => {
      await clearCertificates(labA);
      await setPlan(labA, { tier: "STARTER", agreedCertificatesPerMonth: 5 }).expect(200);
      const states: string[] = [];
      const numbers: string[] = [];
      for (let i = 0; i < 5; i++) {
        numbers.push((await issue(labA, await draft(labA)).expect(201)).body.certificateNumber);
        states.push((await allowance(labA)).state);
      }
      expect(states).toEqual(["OK", "OK", "OK", "NEARLY_USED", "USED_UP"]);

      const waiting = await draft(labA);
      const sequenceBefore = (await prisma.laboratory.findUniqueOrThrow({ where: { id: labA.id } })).certificateSequence;
      const refused = await issue(labA, waiting);
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe("CERTIFICATE_LIMIT_REACHED");
      expect(refused.body.message).toContain("All 5 certificates");
      expect(refused.body.message).toContain("The draft is kept");

      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: waiting }, include: { qrIdentifier: true } });
      expect(row).toMatchObject({ status: CertificateStatus.DRAFT, certificateNumber: null, issuedAt: null, qrIdentifier: null });
      const sequenceAfter = (await prisma.laboratory.findUniqueOrThrow({ where: { id: labA.id } })).certificateSequence;
      expect(sequenceAfter).toBe(sequenceBefore);

      // Everything already issued keeps working at the limit.
      await http().get(`/api/v1/public/verify/${numbers[0]}`).expect(200);
      const first = await prisma.certificate.findUniqueOrThrow({ where: { certificateNumber: numbers[0] } });
      await http().get(`/api/v1/certificates/${first.id}/preview`).set(auth(labA.ownerToken)).expect(200);

      // A larger plan lets the same draft through.
      await setPlan(labA, { tier: "PROFESSIONAL" }).expect(200);
      await issue(labA, waiting).expect(201);
    });

    it("lets exactly the remaining number through when several people issue at once", async () => {
      await clearCertificates(labA);
      await setPlan(labA, { tier: "STARTER", agreedCertificatesPerMonth: 2 }).expect(200);
      const ids: string[] = [];
      for (let i = 0; i < 6; i++) ids.push(await draft(labA));
      const statuses = (await Promise.all(ids.map((id) => issue(labA, id)))).map((r) => r.status).sort();
      expect(statuses).toEqual([201, 201, 403, 403, 403, 403]);
      expect(await prisma.certificate.count({ where: { id: { in: ids }, status: CertificateStatus.ISSUED } })).toBe(2);
      expect(await allowance(labA)).toMatchObject({ used: 2, remaining: 0, state: "USED_UP" });
    });

    it("starts again with the laboratory's own month, and a revoked certificate still counts", async () => {
      await clearCertificates(labA);
      const { start } = monthWindow(new Date(), TIMEZONE);
      const [last, first] = await prisma.certificate.findMany({
        where: { laboratoryId: labA.id, status: CertificateStatus.ISSUED },
        take: 2,
      });
      await prisma.certificate.update({ where: { id: last.id }, data: { issuedAt: new Date(start.getTime() - 1) } });
      expect((await allowance(labA)).used).toBe(0);
      await prisma.certificate.update({ where: { id: first.id }, data: { issuedAt: start, status: CertificateStatus.REVOKED } });
      expect((await allowance(labA)).used).toBe(1);
    });

    it("keeps laboratories apart: one at its limit does not affect another", async () => {
      await clearCertificates(labA);
      await setPlan(labA, { tier: "STARTER", agreedCertificatesPerMonth: 1 }).expect(200);
      await issue(labA, await draft(labA)).expect(201);
      await issue(labA, await draft(labA)).expect(403);
      expect((await allowance(labB)).used).toBe(0);
      await issue(labB, await draft(labB)).expect(201);
      expect((await allowance(labB)).used).toBe(1);
    });

    it("has no limit on Enterprise", async () => {
      await setPlan(labA, { tier: "ENTERPRISE" }).expect(200);
      expect(await allowance(labA)).toMatchObject({ state: "NO_LIMIT", limit: null, remaining: null });
      await issue(labA, await draft(labA)).expect(201);
    });

    it("stops new issuing when the subscription has ended, but not checking or reprinting", async () => {
      const issued = await issue(labA, await draft(labA)).expect(201);
      await setPlan(labA, { tier: "ENTERPRISE", status: SubscriptionStatus.CANCELLED }).expect(200);
      const refused = await issue(labA, await draft(labA)).expect(403);
      expect(refused.body.code).toBe("SUBSCRIPTION_STOPPED");
      await http().get(`/api/v1/public/verify/${issued.body.certificateNumber}`).expect(200);
      await http().get(`/api/v1/certificates/${issued.body.id}/preview`).set(auth(labA.ownerToken)).expect(200);

      // A late payment on its own does not stop a laboratory working.
      await setPlan(labA, { tier: "ENTERPRISE", status: SubscriptionStatus.PAST_DUE }).expect(200);
      await issue(labA, await draft(labA)).expect(201);
    });
  });

  describe("number prefixes", () => {
    const created: string[] = [];
    const createByPlatform = (body: Record<string, unknown>) =>
      http().post("/api/v1/platform/laboratories").set(auth(platformToken)).send({ country: "LK", ...body });
    afterAll(() => prisma.laboratory.deleteMany({ where: { id: { in: created } } }));

    it("gives two laboratories with the same initials different prefixes, on the Starter plan", async () => {
      const a = await createByPlatform({ name: `Zircon Quartz Topaz ${runId}` }).expect(201);
      const b = await createByPlatform({ name: `Zoisite Quartzite Tourmaline ${runId}` }).expect(201);
      created.push(a.body.id, b.body.id);
      expect(a.body.certificateNumberPrefix).toMatch(/^[A-Z][A-Z0-9]{1,5}$/);
      expect(b.body.certificateNumberPrefix).toMatch(/^[A-Z][A-Z0-9]{1,5}$/);
      expect(a.body.certificateNumberPrefix).not.toBe(b.body.certificateNumberPrefix);
      expect(a.body.subscription.plan.tier).toBe("STARTER");
    });

    it("refuses a chosen prefix that is taken or badly formed", async () => {
      const taken = (await prisma.laboratory.findUniqueOrThrow({ where: { id: created[0] } })).certificateNumberPrefix;
      const res = await createByPlatform({ name: `Taken ${runId}`, certificateNumberPrefix: taken }).expect(409);
      expect(res.body.message).toContain("already used");
      await createByPlatform({ name: `Bad ${runId}`, certificateNumberPrefix: "gr-l" }).expect(400);
    });

    it("gives a laboratory without one a single prefix, even when its first certificates are issued together", async () => {
      const lab = await createLab("c");
      created.push(lab.id);
      const ids = [await draft(lab), await draft(lab), await draft(lab)];
      const issued = await Promise.all(ids.map((id) => issue(lab, id).expect(201)));
      const numbers = issued.map((r) => r.body.certificateNumber as string);
      const { certificateNumberPrefix } = await prisma.laboratory.findUniqueOrThrow({ where: { id: lab.id } });
      expect(new Set(numbers).size).toBe(3);
      for (const number of numbers) expect(number.startsWith(`${certificateNumberPrefix}-`)).toBe(true);
    });
  });

  describe("who may see and change it", () => {
    const allowanceUrl = "/api/v1/laboratory/certificate-allowance";

    it("needs a signed-in person with certificate:read", async () => {
      await http().get(allowanceUrl).expect(401);
      await http().get(allowanceUrl).set(auth(labA.outsiderToken)).expect(403);
      await http().get(allowanceUrl).set(auth(platformToken)).expect(401);
    });

    it("never lets a laboratory change its own plan, or read the platform routes", async () => {
      const token = auth(labA.ownerToken);
      await http().get("/api/v1/platform/plans").set(token).expect(401);
      await http().patch("/api/v1/platform/plans/STARTER").set(token).send({ maxCertificatesPerMonth: 9999 }).expect(401);
      await http().get(`/api/v1/platform/laboratories/${labA.id}/subscription`).set(token).expect(401);
      await http().put(`/api/v1/platform/laboratories/${labA.id}/subscription`).set(token).send({ tier: "ENTERPRISE" }).expect(401);
      await http().put(`/api/v1/platform/laboratories/${labA.id}/subscription`).send({ tier: "ENTERPRISE" }).expect(401);
    });

    it("refuses values that make no sense", async () => {
      await setPlan(labA, { tier: "GOLD" }).expect(400);
      await setPlan(labA, { tier: "STARTER", agreedCertificatesPerMonth: 0 }).expect(400);
      await setPlan(labA, { tier: "STARTER", agreedCertificatesPerMonth: 2.5 }).expect(400);
      const patch = (body: object) => http().patch("/api/v1/platform/plans/BUSINESS").set(auth(platformToken)).send(body);
      await patch({ maxCertificatesPerMonth: -1 }).expect(400);
      await patch({ priceMonthly: -5 }).expect(400);
      await patch({ name: null }).expect(400);
      await patch({ tier: "STARTER" }).expect(400);
      await http().patch("/api/v1/platform/plans/GOLD").set(auth(platformToken)).send({}).expect(400);
      await http().put("/api/v1/platform/laboratories/nope/subscription").set(auth(platformToken)).send({ tier: "STARTER" }).expect(404);
      await http().get("/api/v1/platform/laboratories/nope/subscription").set(auth(platformToken)).expect(404);
    });

    it("records who changed a laboratory's plan, and does not carry an agreed number over", async () => {
      await setPlan(labA, { tier: "BUSINESS", agreedCertificatesPerMonth: 777 }).expect(200);
      const changed = await setPlan(labA, { tier: "PROFESSIONAL" }).expect(200);
      const professional = await prisma.plan.findUniqueOrThrow({ where: { tier: PlanTier.PROFESSIONAL } });
      expect(changed.body.limit).toBe(professional.maxCertificatesPerMonth);
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { laboratoryId: labA.id, action: "subscription.set" },
        orderBy: { createdAt: "desc" },
      });
      expect(log.beforeData).toMatchObject({ tier: "BUSINESS", agreedCertificatesPerMonth: 777 });
      expect(log.afterData).toMatchObject({ tier: "PROFESSIONAL", platformUserId: expect.any(String) });
    });

    it("applies an edited plan at once, and shows the public only the plan itself", async () => {
      const before = await prisma.plan.findUniqueOrThrow({ where: { tier: PlanTier.BUSINESS } });
      try {
        await http()
          .patch("/api/v1/platform/plans/BUSINESS")
          .set(auth(platformToken))
          .send({ maxCertificatesPerMonth: 640, priceMonthly: null })
          .expect(200);
        const res = await http().get("/api/v1/public/plans").expect(200);
        expect(res.body.map((p: { tier: string }) => p.tier)).toEqual(["STARTER", "PROFESSIONAL", "BUSINESS", "ENTERPRISE"]);
        expect(res.body[2]).toEqual({
          tier: "BUSINESS",
          name: before.name,
          priceMonthly: null,
          currency: before.currency,
          maxCertificatesPerMonth: 640,
          maxUsers: before.maxUsers,
          maxBranches: before.maxBranches,
        });
        await setPlan(labA, { tier: "BUSINESS" }).expect(200);
        expect((await allowance(labA)).limit).toBe(640);
      } finally {
        await prisma.plan.update({
          where: { tier: PlanTier.BUSINESS },
          data: { maxCertificatesPerMonth: before.maxCertificatesPerMonth, priceMonthly: before.priceMonthly },
        });
      }
    });
  });
});
