import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { FakeResend } from "./support/fake-resend";

/** "Forgot password": who gets a link, what it can do, and what it must not
 * give away. Real Postgres, a stand-in for the e-mail service. */
describe("Password reset (e2e)", () => {
  const KEY = "fake-key-for-tests";
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const OLD = `Old-${runId}-${runId}`;
  const NEW = `New-${runId}-${runId}`;
  const environment = { ...process.env };
  const fake = new FakeResend(KEY);
  let app: INestApplication;
  let prisma: PrismaService;
  let count = 0;
  const http = () => request(app.getHttpServer());
  const from = () => `10.2.${++count >> 8}.${count & 255}`;
  const ask = (email: string, ip = from()) =>
    http().post("/api/v1/auth/forgot-password").set("X-Forwarded-For", ip).send({ email });
  const set = (token: string, password = NEW) =>
    http().post("/api/v1/auth/reset-password").set("X-Forwarded-For", from()).send({ token, password });
  const login = (slug: string, email: string, password: string) =>
    http().post("/api/v1/auth/login").send({ laboratorySlug: slug, email, password });

  async function user(email: string, over: { active?: boolean; suspended?: boolean } = {}) {
    const slug = `reset-${runId}-${++count}`;
    const laboratory = await prisma.laboratory.create({
      data: { name: `<b>Win</b> evil.example ${slug}`, slug, country: "LK", status: over.suspended ? "SUSPENDED" : "ACTIVE" },
    });
    const { id } = await prisma.user.create({
      data: { laboratoryId: laboratory.id, email, fullName: "T", isActive: over.active ?? true, passwordHash: await argon2.hash(OLD) },
    });
    return { id, slug, email };
  }
  /** Sending happens after the answer. */
  async function mail(before: number) {
    for (let i = 0; i < 100 && fake.delivered.length === before; i++) await new Promise((r) => setTimeout(r, 20));
    return fake.delivered.at(-1)!;
  }
  const quiet = () => new Promise((r) => setTimeout(r, 300));
  const tokens = (text: string) => [...text.matchAll(/https:\/\/staff\.example\/reset-password#([\w-]{43})~/g)].map((m) => m[1]);
  async function link(email: string) {
    const before = fake.delivered.length;
    await ask(email).expect(200);
    return tokens((await mail(before)).text)[0];
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      RESEND_API_KEY: KEY,
      RESEND_BASE_URL: await fake.start(),
      CLIENT_EMAIL_FROM: "hello@gemlab.example",
      GEMLABOS_BASE_URL: "https://staff.example/",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set("trust proxy", true);
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0);
    prisma = app.get(PrismaService);
  }, 60_000);

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { slug: { startsWith: `reset-${runId}` } } });
    await app.close();
    await fake.stop();
    process.env = environment;
  });

  it("sends a link that sets a new password once, and ends older sign-ins", async () => {
    const person = await user(`Mixed.Case-${runId}@Example.com`);
    const before = (await login(person.slug, person.email, OLD).expect(201)).body.accessToken;
    const me = (token: string) => http().get("/api/v1/laboratory/me").set({ Authorization: `Bearer ${token}` });
    await me(before).expect(200);
    await new Promise((r) => setTimeout(r, 1100)); // tokens count whole seconds

    const token = await link(person.email.toLowerCase());
    expect((await set(token).expect(200)).body).toEqual({ laboratoryCode: person.slug });
    await me(before).expect(401);
    await login(person.slug, person.email, OLD).expect(401);
    const after = (await login(person.slug, person.email, NEW).expect(201)).body.accessToken;
    await me(after).expect(200);
    await set(token, `${NEW}2`).expect(400);
    await login(person.slug, person.email, NEW).expect(201);
  });

  it("keeps only a hash, and lets one of two simultaneous uses through", async () => {
    const person = await user(`hash-${runId}@example.com`);
    const token = await link(person.email);
    expect(JSON.stringify(await prisma.passwordReset.findMany({ where: { userId: person.id } }))).not.toContain(token);
    const answers = await Promise.all([set(token, `${NEW}a`), set(token, `${NEW}b`)]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 400]);
  });

  it("answers the same for an unknown address and sends nothing", async () => {
    const before = fake.delivered.length;
    const known = await user(`known-${runId}@example.com`);
    const a = await ask(`nobody-${runId}@example.com`).expect(200);
    await user(`left-${runId}@example.com`, { active: false });
    await user(`held-${runId}@example.com`, { suspended: true });
    await ask(`left-${runId}@example.com`).expect(200);
    await ask(`held-${runId}@example.com`).expect(200);
    await quiet();
    expect(fake.delivered.length).toBe(before);
    expect((await ask(known.email)).body).toEqual(a.body);
  });

  it("puts every laboratory of the address into one e-mail, by sign-in name only", async () => {
    const email = `two-${runId}@example.com`;
    const [a, b] = [await user(email), await user(email)];
    const before = fake.delivered.length;
    await ask(email).expect(200);
    const message = await mail(before);
    expect(message.to).toEqual([email]);
    expect(message.text).toContain(a.slug);
    expect(message.text).toContain(b.slug);
    // The laboratory's name is typed by whoever signed up.
    expect(message.text + message.html).not.toContain("evil.example");
    const [first, second] = tokens(message.text);
    expect((await set(first).expect(200)).body.laboratoryCode).toBe(a.slug);
    await login(b.slug, email, OLD).expect(201); // the other laboratory is untouched
    expect((await set(second).expect(200)).body.laboratoryCode).toBe(b.slug);
  });

  it("never takes one address for another that only looks like it", async () => {
    const dotted = await user(`john.doe.${runId}@example.com`); // the older account
    const lined = await user(`john_doe.${runId}@example.com`);
    let before = fake.delivered.length;
    await ask(lined.email).expect(200);
    const message = await mail(before);
    expect(message.to).toEqual([lined.email]);
    expect(message.text).not.toContain(dotted.slug);
    expect(tokens(message.text)).toHaveLength(1);

    before = fake.delivered.length;
    await ask(`%${runId}@example.com`).expect(200);
    await ask(`____.doe.${runId}@example.com`).expect(200);
    await quiet();
    expect(fake.delivered.length).toBe(before);
    expect(await prisma.passwordReset.count({ where: { userId: dotted.id } })).toBe(0);
  });

  it("sends at most three however many ask at once, and does not count failed ones", async () => {
    const person = await user(`rush-${runId}@example.com`);
    fake.failNext(500, "internal_server_error", 3);
    for (let i = 0; i < 3; i++) {
      await ask(person.email).expect(200);
      await quiet();
    }
    const before = fake.delivered.length;
    await Promise.all(Array.from({ length: 12 }, () => ask(person.email)));
    await new Promise((r) => setTimeout(r, 1000));
    expect(fake.delivered.length - before).toBe(3);
  });

  it("keeps the link working when only the e-mail service's answer was lost", async () => {
    const person = await user(`lost-${runId}@example.com`);
    fake.loseNextAnswer = true;
    const token = await link(person.email);
    await quiet();
    await set(token).expect(200);
  });

  it("lets two different links at the same moment end in one new password", async () => {
    const person = await user(`pair-${runId}@example.com`);
    const [a, b] = [await link(person.email), await link(person.email)];
    const answers = await Promise.all([set(a, `${NEW}a`), set(b, `${NEW}b`)]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 400]);
  });

  it("refuses an old, wrong or weak request", async () => {
    const person = await user(`old-${runId}@example.com`);
    const token = await link(person.email);
    await set(token, "short").expect(400);
    await set("nonsense").expect(400);
    await set("A".repeat(43)).expect(400);
    await prisma.passwordReset.updateMany({ where: { userId: person.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await set(token).expect(400);
    await login(person.slug, person.email, OLD).expect(201);
  });

  it("sends an address at most three links an hour, and stops one place asking for many", async () => {
    const person = await user(`many-${runId}@example.com`);
    const before = fake.delivered.length;
    for (let i = 0; i < 5; i++) {
      await ask(person.email).expect(200);
      await quiet();
    }
    expect(fake.delivered.length - before).toBe(3);
    for (let i = 0; i < 10; i++) await ask(`x${i}-${runId}@example.com`, "10.9.8.7").expect(200);
    await ask(`y-${runId}@example.com`, "10.9.8.7").expect(429);
  });

  it("says so when this server can't send e-mails", async () => {
    delete process.env.RESEND_API_KEY;
    const res = await ask(`off-${runId}@example.com`).expect(503);
    expect(res.body.message).toContain("can't send emails");
    process.env.RESEND_API_KEY = KEY;
  });
});
