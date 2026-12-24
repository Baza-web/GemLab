import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ClientEmail, CustomerType, Prisma } from "@prisma/client";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { ClientEmailQueueService } from "../src/client-email/client-email-queue.service";
import { ClientEmailWorker, LOCK_TIMEOUT_MS } from "../src/client-email/client-email.worker";
import { PrismaService } from "../src/prisma/prisma.service";
import { FakeResend } from "./support/fake-resend";

/**
 * E-mails to clients (docs/client-emails.md) — real Postgres, and a local
 * stand-in for the e-mail service: nothing is ever sent. Drives the real
 * issue / print / check / dispatch routes and the real worker.
 */
const API_KEY = "fake-key-for-tests";
const FROM = "certificates@mail.example.com";
const ENV = {
  RESEND_API_KEY: API_KEY,
  CLIENT_EMAIL_FROM: FROM,
  PUBLIC_VERIFICATION_BASE_URL: "https://lab.example.com/verify",
  CLIENT_EMAIL_DELAY_MINUTES: "10",
};

describe("Client e-mails (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let worker: ClientEmailWorker;
  let queue: ClientEmailQueueService;
  const fake = new FakeResend(API_KEY);
  const savedEnv: Record<string, string | undefined> = {};
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  let counter = 0;

  interface Lab {
    id: string;
    slug: string;
    owner: string; // everything
    reception: string; // handles certificates, sees clients, no settings
    gemologist: string; // sees certificates, not clients
    support: string; // sees clients and certificates, may not send
  }
  let labA: Lab;
  let labB: Lab;

  const api = (token: string) => {
    const auth = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    const server = app.getHttpServer();
    return {
      get: (path: string) => auth(request(server).get(`/api/v1${path}`)),
      post: (path: string, body: object = {}) => auth(request(server).post(`/api/v1${path}`)).send(body),
      put: (path: string, body: object) => auth(request(server).put(`/api/v1${path}`)).send(body),
      patch: (path: string, body: object) => auth(request(server).patch(`/api/v1${path}`)).send(body),
    };
  };

  async function createUser(laboratoryId: string, slug: string, name: string, permissionKeys: string[]) {
    const role = await prisma.role.create({ data: { laboratoryId, key: `CE_${name}`, name } });
    for (const key of permissionKeys) {
      const permission = await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: key.split(":")[0], action: key.split(":")[1] },
      });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    const email = `${name}@${slug}.example.com`;
    const password = `Pass-${runId}-1!`;
    const user = await prisma.user.create({
      data: { laboratoryId, email, fullName: name, passwordHash: await argon2.hash(password) },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ laboratorySlug: slug, email, password });
    return login.body.accessToken as string;
  }

  async function createLab(letter: string): Promise<Lab> {
    const slug = `e2e-mail-${letter}-${runId}`;
    const { id } = await prisma.laboratory.create({
      data: {
        name: `Lab ${letter} ${runId}`,
        slug,
        country: "LK",
        // More than the starter allowance: this suite issues a lot.
        subscription: {
          create: {
            agreedCertificatesPerMonth: 1000,
            plan: {
              connectOrCreate: {
                where: { tier: "STARTER" },
                // The seed's own numbers, for a database that was never seeded.
                create: { tier: "STARTER", name: "Starter", maxUsers: 5, maxBranches: 1, maxCertificatesPerMonth: 25 },
              },
            },
          },
        },
      },
    });
    return {
      id,
      slug,
      owner: await createUser(id, slug, "owner", [
        "laboratory:update",
        "customer:read",
        "customer:create",
        "customer:update",
        "certificate:read",
        "certificate:create",
        "certificate:issue",
        "certificate:handle",
        "certificate:revoke",
        "gemstone:create",
        "sample:create",
        "sample:read",
      ]),
      reception: await createUser(id, slug, "reception", ["customer:read", "certificate:read", "certificate:handle"]),
      gemologist: await createUser(id, slug, "gemologist", ["certificate:read", "certificate:handle"]),
      support: await createUser(id, slug, "support", ["customer:read", "certificate:read"]),
    };
  }

  function createClient(lab: Lab, data: Partial<Prisma.CustomerUncheckedCreateInput> = {}) {
    const n = ++counter;
    return prisma.customer.create({
      data: {
        laboratoryId: lab.id,
        type: CustomerType.DEALER,
        companyName: `Client ${n}`,
        country: "TH",
        email: `client${n}@${lab.slug}.example.com`,
        ...data,
      },
    });
  }

  async function issue(lab: Lab, customerId: string | null) {
    const n = ++counter;
    const sample = await prisma.sample.create({
      data: { laboratoryId: lab.id, customerId, sampleNumber: `CE-S-${runId}-${n}`, description: "secret intake note" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: lab.id,
        sampleId: sample.id,
        gemstoneNumber: `CE-G-${runId}-${n}`,
        species: "Sapphire",
        variety: "Blue Sapphire",
        weightCarats: "2.35",
        notes: "secret stone note",
      },
    });
    const draft = await api(lab.owner)
      .post("/certificates", { type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstone.id, data: { species: "Sapphire", color: "Blue" } })
      .expect(201);
    const issued = await api(lab.owner).post(`/certificates/${draft.body.id}/issue`).expect(201);
    return { id: issued.body.id as string, number: issued.body.certificateNumber as string };
  }

  async function print(lab: Lab, id: string) {
    await api(lab.owner).post(`/certificates/${id}/print-events`, { layouts: ["PVC_CARD"], includedTerms: true });
  }

  async function check(lab: Lab, id: string) {
    await print(lab, id);
    await api(lab.reception).post(`/issued-certificates/${id}/check`).expect(201);
  }

  const settings = (lab: Lab, over: object = {}) =>
    api(lab.owner)
      .put("/client-emails/settings", {
        enabled: true,
        audience: "TRADE",
        readyTrigger: "CHECKED",
        sendOnDispatch: false,
        replyToEmail: "office@lab.example.com",
        ...over,
      })
      .expect(200);

  const messages = (certificateId: string) =>
    prisma.clientEmail.findMany({
      where: { certificates: { some: { certificateId } } },
      orderBy: { createdAt: "asc" },
    });

  /** Queueing is deliberately not awaited by the routes; wait for the row. */
  async function queued(certificateId: string, count = 1): Promise<ClientEmail[]> {
    for (let i = 0; i < 100; i++) {
      const rows = await messages(certificateId);
      if (rows.length >= count) return rows;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("nothing was queued");
  }

  /** For "nothing is queued": asks again, awaited, so it is not a race. */
  async function expectNotQueued(lab: Lab, certificateId: string, event: "ISSUED" | "CHECKED" | "DISPATCHED") {
    await queue.enqueue(lab.id, certificateId, event);
    expect(await messages(certificateId)).toHaveLength(0);
  }

  async function makeDue() {
    await prisma.clientEmail.updateMany({
      where: { laboratoryId: { in: [labA.id, labB.id] }, status: "PENDING" },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
  }

  async function sendDue() {
    await makeDue();
    await worker.runOnce();
  }

  const to = (address: string | null) => fake.delivered.filter((m) => m.to.includes(address as string));

  beforeAll(async () => {
    const values: Record<string, string> = { ...ENV, RESEND_BASE_URL: await fake.start() };
    for (const [key, value] of Object.entries(values)) {
      savedEnv[key] = process.env[key];
      process.env[key] = value;
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    // Kept open: otherwise the test helper opens and closes it around every request,
    // and requests made side by side cut each other off.
    await app.listen(0);
    prisma = app.get(PrismaService);
    worker = app.get(ClientEmailWorker);
    queue = app.get(ClientEmailQueueService);
    labA = await createLab("a");
    labB = await createLab("b");
  }, 60_000);

  beforeEach(() => fake.reset());

  afterAll(async () => {
    const where = { laboratoryId: { in: [labA.id, labB.id] } };
    await prisma.certificate.deleteMany({ where });
    await prisma.sample.deleteMany({ where });
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA.id, labB.id] } } });
    await app.close();
    await fake.stop();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe("settings", () => {
    it("is off for a new laboratory, and then nothing is queued", async () => {
      const res = await api(labA.owner).get("/client-emails/settings").expect(200);
      expect(res.body).toMatchObject({
        configured: true,
        fromAddress: FROM,
        settings: { enabled: false, audience: "TRADE", readyTrigger: "CHECKED", sendOnDispatch: false, replyToEmail: null },
      });
      const cert = await issue(labA, (await createClient(labA)).id);
      await check(labA, cert.id);
      await expectNotQueued(labA, cert.id, "CHECKED");
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(400);
    });

    it("needs a reply address before it can be switched on", async () => {
      const body = { enabled: true, audience: "TRADE", readyTrigger: "CHECKED", sendOnDispatch: false };
      await api(labA.owner).put("/client-emails/settings", body).expect(400);
      await api(labA.owner).put("/client-emails/settings", { ...body, replyToEmail: "nope" }).expect(400);
      await api(labA.owner).put("/client-emails/settings", { ...body, replyToEmail: " " }).expect(400);
    });

    it("cannot be switched on, tested or sent while the server has no e-mail set up", async () => {
      delete process.env.RESEND_API_KEY;
      try {
        const res = await api(labA.owner).get("/client-emails/settings").expect(200);
        expect(res.body).toMatchObject({ configured: false, fromAddress: null });
        const put = await api(labA.owner)
          .put("/client-emails/settings", {
            enabled: true,
            audience: "TRADE",
            readyTrigger: "CHECKED",
            sendOnDispatch: false,
            replyToEmail: "office@lab.example.com",
          })
          .expect(400);
        expect(put.body.message).toMatch(/not set up on this server/);
        await api(labA.owner).post("/client-emails/test").expect(400);
        await api(labA.owner).get("/client-emails/preview").expect(200);
        expect(await worker.runOnce()).toBe(0);
      } finally {
        process.env.RESEND_API_KEY = API_KEY;
      }
    });

    it("saves per laboratory and records who changed it", async () => {
      await settings(labA);
      expect((await api(labB.owner).get("/client-emails/settings")).body.settings.enabled).toBe(false);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { laboratoryId: labA.id, action: "clientEmail.settings" },
      });
      expect(audit.actorUserId).toBeTruthy();
    });
  });

  describe("sending", () => {
    beforeAll(async () => {
      await settings(labA);
    });

    it("tells the client once the certificate is checked, not at issue", async () => {
      const client = await createClient(labA, { fullName: "Example Person", companyName: "Example Gems" });
      const cert = await issue(labA, client.id);
      await expectNotQueued(labA, cert.id, "ISSUED");
      await check(labA, cert.id);
      const [row] = await queued(cert.id);
      expect(row).toMatchObject({ status: "PENDING", kind: "READY", manual: false });
      expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 8 * 60_000);

      await sendDue();
      const [mail] = to(client.email);
      expect(mail).toMatchObject({ to: [client.email], reply_to: "office@lab.example.com" });
      expect(mail.from).toBe(`"Lab a ${runId}" <${FROM}>`);
      expect(mail.subject).toContain(cert.number);
      expect(mail.text).toContain(`https://lab.example.com/verify/${cert.number}`);
      expect(mail.text).toContain("Blue Sapphire, 2.35 ct");
      expect(mail.text + mail.html).not.toContain("secret");
      const [sent] = await messages(cert.id);
      expect(sent).toMatchObject({ status: "SENT", toEmail: client.email, lastError: null, nextAttemptAt: null });
      expect(sent.providerMessageId).toBeTruthy();
    });

    it("puts several certificates of one client in one e-mail, and another client's in another", async () => {
      const [one, two] = [await createClient(labA), await createClient(labA)];
      const certs = [await issue(labA, one.id), await issue(labA, one.id), await issue(labA, one.id)];
      const other = await issue(labA, two.id);
      await Promise.all([...certs, other].map((c) => check(labA, c.id)));
      await Promise.all([...certs, other].map((c) => queued(c.id)));
      await sendDue();
      expect(to(one.email)).toHaveLength(1);
      for (const c of certs) expect(to(one.email)[0].text).toContain(c.number);
      expect(to(one.email)[0].text).not.toContain(other.number);
      expect(to(two.email)).toHaveLength(1);
      expect(to(two.email)[0].text).toContain(other.number);
    });

    it("announces a certificate automatically only once", async () => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      await Promise.all([1, 2, 3].map(() => queue.enqueue(labA.id, cert.id, "CHECKED")));
      await sendDue();
      await check(labA, cert.id);
      await queue.enqueue(labA.id, cert.id, "CHECKED");
      await sendDue();
      expect(to(client.email)).toHaveLength(1);
      expect(await messages(cert.id)).toHaveLength(1);
    });

    it("leaves out private individuals unless everyone is chosen", async () => {
      const client = await createClient(labA, { type: CustomerType.INDIVIDUAL });
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await expectNotQueued(labA, cert.id, "CHECKED");
      await settings(labA, { audience: "ALL" });
      await queue.enqueue(labA.id, cert.id, "CHECKED");
      expect(await messages(cert.id)).toHaveLength(1);
      await settings(labA);
      await sendDue();
      expect(to(client.email)).toHaveLength(0);
      expect((await messages(cert.id))[0].status).toBe("SKIPPED");
    });

    it.each([
      ["asked not to be e-mailed", { certificateEmails: false }],
      ["is inactive", { isActive: false }],
      ["has no address", { email: null }],
    ])("never writes to a client who %s", async (_label, change) => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      await prisma.customer.update({ where: { id: client.id }, data: change });
      await sendDue();
      expect(fake.delivered).toHaveLength(0);
      const [row] = await messages(cert.id);
      expect(row.status).toBe("SKIPPED");
      expect(row.lastError).toBeTruthy();
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(400);
      const later = await issue(labA, client.id);
      await check(labA, later.id);
      await expectNotQueued(labA, later.id, "CHECKED");
    });

    it("drops a certificate revoked while the e-mail was waiting", async () => {
      const client = await createClient(labA);
      const [good, bad] = [await issue(labA, client.id), await issue(labA, client.id)];
      await check(labA, good.id);
      await queued(good.id);
      await check(labA, bad.id);
      await queued(bad.id);
      await api(labA.owner)
        .post(`/certificates/${bad.id}/revoke`, { reasonCategory: "OTHER", reason: "Wrong stone described" })
        .expect(201);
      await sendDue();
      expect(to(client.email)).toHaveLength(1);
      expect(to(client.email)[0].text).toContain(good.number);
      expect(to(client.email)[0].text).not.toContain(bad.number);
      expect(await messages(bad.id)).toHaveLength(0);
    });

    it("holds back a certificate with an open problem, and sends once it is checked again", async () => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      await api(labA.reception).post(`/issued-certificates/${cert.id}/problem`, { note: "Weight looks wrong" }).expect(201);
      await sendDue();
      expect(fake.delivered).toHaveLength(0);
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(400);
      await api(labA.reception).post(`/issued-certificates/${cert.id}/check`).expect(201);
      await queued(cert.id, 2);
      await sendDue();
      expect(to(client.email)).toHaveLength(1);
      expect(to(client.email)[0].text).not.toContain("Weight looks wrong");
    });

    it("can announce at issue, and on dispatch", async () => {
      await settings(labA, { readyTrigger: "ISSUED", sendOnDispatch: true });
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await queued(cert.id);
      await sendDue();
      expect(to(client.email)[0].subject).toContain("is ready");
      await check(labA, cert.id);
      await api(labA.reception).post(`/issued-certificates/${cert.id}/dispatch`, { note: "Internal courier 42" }).expect(201);
      await queued(cert.id, 2);
      await sendDue();
      expect(to(client.email)).toHaveLength(2);
      expect(to(client.email)[1].subject).toContain("has left the laboratory");
      expect(to(client.email)[1].text).not.toContain("Internal courier");
    });

    it("sends one e-mail, not two, when it is dispatched before 'ready' went out", async () => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await queued(cert.id);
      await check(labA, cert.id);
      await api(labA.reception).post(`/issued-certificates/${cert.id}/dispatch`).expect(201);
      await queued(cert.id, 2);
      await sendDue();
      expect(to(client.email)).toHaveLength(1);
      expect(to(client.email)[0].subject).toContain("has left the laboratory");
      await settings(labA);
    });

    it("stops what is waiting when the laboratory switches it off", async () => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      await settings(labA, { enabled: false });
      await sendDue();
      await settings(labA);
      expect(fake.delivered).toHaveLength(0);
      expect((await messages(cert.id))[0].status).toBe("SKIPPED");
    });
  });

  describe("when the e-mail service has trouble", () => {
    async function waiting() {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      return { client, cert };
    }

    it.each([
      [500, "application_error"],
      [429, "rate_limit_exceeded"],
      [403, "validation_error"],
    ])("tries again later after a %i", async (status, name) => {
      const { client, cert } = await waiting();
      fake.failNext(status, name);
      await sendDue();
      const [row] = await messages(cert.id);
      expect(row).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
      await sendDue();
      expect(to(client.email)).toHaveLength(1);
      expect((await messages(cert.id))[0]).toMatchObject({ status: "SENT", lastError: null });
    });

    it("stops at once when the message itself is refused; staff can send again", async () => {
      const { client, cert } = await waiting();
      fake.failNext(422, "validation_error");
      await sendDue();
      expect((await messages(cert.id))[0]).toMatchObject({ status: "FAILED", nextAttemptAt: null });
      await sendDue();
      expect(to(client.email)).toHaveLength(0);
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(200);
      await worker.runOnce();
      expect(to(client.email)).toHaveLength(1);
    });

    it("gives up after eight attempts", async () => {
      const { cert } = await waiting();
      fake.failNext(500, "application_error", 20);
      for (let i = 0; i < 10; i++) await sendDue();
      expect((await messages(cert.id))[0]).toMatchObject({ status: "FAILED", attempts: 8 });
      expect(fake.requests).toBe(8);
    });

    it("does not send twice when the answer was lost", async () => {
      const { client, cert } = await waiting();
      fake.loseNextAnswer = true;
      await sendDue();
      expect((await messages(cert.id))[0].status).toBe("PENDING");
      await sendDue();
      expect((await messages(cert.id))[0].status).toBe("SENT");
      expect(to(client.email)).toHaveLength(1);
    });

    it("takes back a message a stopped server left half-sent", async () => {
      const { client, cert } = await waiting();
      const [row] = await messages(cert.id);
      await prisma.clientEmail.update({
        where: { id: row.id },
        data: { status: "SENDING", lockedAt: new Date(Date.now() - LOCK_TIMEOUT_MS - 1000) },
      });
      await worker.runOnce();
      expect(to(client.email)).toHaveLength(1);
    });

    it("drops an automatic message that is more than a week old", async () => {
      const { client, cert } = await waiting();
      const [row] = await messages(cert.id);
      await prisma.clientEmail.update({
        where: { id: row.id },
        data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
      });
      await sendDue();
      expect(to(client.email)).toHaveLength(0);
      expect((await messages(cert.id))[0].status).toBe("SKIPPED");
    });
  });

  describe("sending by hand", () => {
    it("works for a private client too, but not twice in a row", async () => {
      const client = await createClient(labA, { type: CustomerType.INDIVIDUAL });
      const cert = await issue(labA, client.id);
      const res = await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(200);
      expect(res.body.certificates[0]).toMatchObject({ certificateId: cert.id, blocked: null });
      expect(res.body.certificates[0].emails).toHaveLength(1);
      await worker.runOnce();
      expect(to(client.email)).toHaveLength(1);
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(409);
    });

    it("sends the waiting e-mail now instead of adding another", async () => {
      const client = await createClient(labA);
      const cert = await issue(labA, client.id);
      await check(labA, cert.id);
      await queued(cert.id);
      await Promise.all([1, 2].map(() => api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`)));
      await worker.runOnce();
      expect(await messages(cert.id)).toHaveLength(1);
      expect(to(client.email)).toHaveLength(1);
    });

    it("refuses a certificate without a client", async () => {
      const cert = await issue(labA, null);
      const res = await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(400);
      expect(res.body.message).toBe("No client is recorded for this item.");
    });

    it("lets staff add a client that was left out at intake, and then send", async () => {
      const cert = await issue(labA, null);
      const client = await createClient(labA);
      const stranger = await createClient(labB);
      const { gemstone } = await prisma.certificate.findUniqueOrThrow({
        where: { id: cert.id },
        select: { gemstone: { select: { sampleId: true } } },
      });
      const path = `/samples/${gemstone!.sampleId}/customer`;
      await api(labA.reception).put(path, { customerId: client.id }).expect(403);
      await api(labB.owner).put(path, { customerId: stranger.id }).expect(404);
      await api(labA.owner).put(path, { customerId: stranger.id }).expect(404);
      await api(labA.owner).put(path, {}).expect(400);
      await api(labA.owner).put(path, { customerId: client.id }).expect(200);
      await api(labA.reception).post(`/client-emails/certificates/${cert.id}/send`).expect(200);
      await worker.runOnce();
      expect(to(client.email)).toHaveLength(1);

      // Issued: who submitted it is now part of the record.
      const other = await createClient(labA);
      await api(labA.owner).put(path, { customerId: other.id }).expect(409);
      const list = await api(labA.owner).get("/samples").expect(200);
      const row = list.body.find((r: { id: string }) => r.id === gemstone!.sampleId);
      expect(row).toMatchObject({ customerId: client.id, customerLocked: true });
      const audit = await prisma.auditLog.findMany({ where: { laboratoryId: labA.id, action: "sample.customer" } });
      expect(audit).toHaveLength(1);
    });

    it("lets staff correct the client as long as no certificate is issued", async () => {
      const [wrong, right] = [await createClient(labA), await createClient(labA)];
      const sample = await prisma.sample.create({
        data: { laboratoryId: labA.id, customerId: wrong.id, sampleNumber: `CE-S-${runId}-fix`, description: "x" },
      });
      const res = await api(labA.owner).put(`/samples/${sample.id}/customer`, { customerId: right.id }).expect(200);
      expect(res.body.customerId).toBe(right.id);
    });

    it("sends a test only to the person asking, and not without end", async () => {
      const res = await api(labA.owner).post("/client-emails/test", { to: "stranger@example.com" }).expect(200);
      expect(res.body).toEqual({ sentTo: `owner@${labA.slug}.example.com` });
      expect(fake.delivered).toHaveLength(1);
      expect(fake.delivered[0].to).toEqual([`owner@${labA.slug}.example.com`]);
      expect(fake.delivered[0].subject).toMatch(/^Test: /);
      for (let i = 0; i < 4; i++) await api(labA.owner).post("/client-emails/test").expect(200);
      await api(labA.owner).post("/client-emails/test").expect(429);
    });
  });

  describe("who may do what", () => {
    let certId: string;
    beforeAll(async () => {
      certId = (await issue(labA, (await createClient(labA)).id)).id;
    });

    it("keeps the settings to people who manage the laboratory", async () => {
      for (const token of [labA.reception, labA.gemologist, labA.support]) {
        await api(token).get("/client-emails/settings").expect(403);
        await api(token).put("/client-emails/settings", {}).expect(403);
        await api(token).get("/client-emails/preview").expect(403);
        await api(token).post("/client-emails/test").expect(403);
      }
    });

    it("shows client addresses only to people who may see clients", async () => {
      await api(labA.gemologist).get(`/client-emails/certificates?ids=${certId}`).expect(403);
      await api(labA.support).get(`/client-emails/certificates?ids=${certId}`).expect(200);
      const list = await api(labA.gemologist).get("/issued-certificates").expect(200);
      expect(JSON.stringify(list.body)).not.toContain("@");
    });

    it("lets only people who handle certificates (and see clients) send", async () => {
      await api(labA.support).post(`/client-emails/certificates/${certId}/send`).expect(403);
      await api(labA.gemologist).post(`/client-emails/certificates/${certId}/send`).expect(403);
    });

    it("refuses anyone who is not signed in", async () => {
      const server = app.getHttpServer();
      await request(server).get("/api/v1/client-emails/settings").expect(401);
      await request(server).get(`/api/v1/client-emails/certificates?ids=${certId}`).expect(401);
      await request(server).post(`/api/v1/client-emails/certificates/${certId}/send`).expect(401);
      await request(server).post("/api/v1/client-emails/test").expect(401);
    });

    it("never crosses laboratories", async () => {
      await settings(labB);
      const res = await api(labB.owner).get(`/client-emails/certificates?ids=${certId}`).expect(200);
      expect(res.body.certificates).toEqual([]);
      await api(labB.owner).post(`/client-emails/certificates/${certId}/send`).expect(404);
      await queue.enqueue(labB.id, certId, "CHECKED");
      expect(await messages(certId)).toHaveLength(0);
      const list = await api(labB.owner).get("/client-emails/settings").expect(200);
      expect(list.body.lastDays).toMatchObject({ sent: 0, waiting: 0, failed: 0, notSent: 0 });
      await settings(labB, { enabled: false });
    });

    it("caps how many certificates one request may ask about", async () => {
      const ids = Array.from({ length: 101 }, (_, i) => `x${i}`).join(",");
      await api(labA.support).get(`/client-emails/certificates?ids=${ids}`).expect(400);
    });

    it("lets staff record that a client asked to stop, and keeps a client named", async () => {
      const client = await createClient(labA, { companyName: "Only name", fullName: null });
      const res = await api(labA.owner).patch(`/customers/${client.id}`, { certificateEmails: false }).expect(200);
      expect(res.body.certificateEmails).toBe(false);
      await api(labA.owner).patch(`/customers/${client.id}`, { companyName: null }).expect(400);
    });
  });
});
