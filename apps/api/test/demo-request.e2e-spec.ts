import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/** The public "Book a demo" form: what is stored, what is refused, and that
 * only the platform admin can read people's contact details. */
describe("Demo requests (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let platformToken: string;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const platformEmail = `demo-platform-${runId}@example.com`;
  const testPassword = `Pw-${runId}-${runId}`;
  const form = {
    laboratoryName: `  Demo Lab ${runId}  `,
    contactName: "Test Person",
    email: `demo-${runId}@example.com`,
    phone: "",
    country: "Sri Lanka",
    monthlyVolume: "26_TO_150",
  };
  const http = () => request(app.getHttpServer());
  const send = (body: object) => http().post("/api/v1/public/demo-requests").send(body);
  const stored = () => prisma.demoRequest.findMany({ where: { email: form.email } });

  beforeEach(async () => {
    // A new app each time: the hourly limit is kept in memory.
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.platformUser.upsert({
      where: { email: platformEmail },
      update: {},
      create: { email: platformEmail, fullName: "Demo Platform", passwordHash: await argon2.hash(testPassword) },
    });
    const res = await http().post("/api/v1/platform/auth/login").send({ email: platformEmail, password: testPassword });
    platformToken = res.body.accessToken;
  }, 60_000);

  afterEach(async () => {
    await prisma.demoRequest.deleteMany({ where: { email: form.email } });
    await prisma.platformUser.deleteMany({ where: { email: platformEmail } });
    await app.close();
  });

  it("stores a request, trimmed, and gives nothing back about it", async () => {
    const res = await send(form).expect(201);
    expect(res.body).toEqual({ received: true });
    expect(await stored()).toMatchObject([{ laboratoryName: `Demo Lab ${runId}`, phone: null, handledAt: null }]);
  });

  it("says what is wrong with an incomplete form", async () => {
    const res = await send({ ...form, email: "not-an-email", contactName: " " }).expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining(["Enter an email address we can reply to", "Enter your name"]),
    );
    await send({ ...form, monthlyVolume: "LOTS" }).expect(400);
    await send({ ...form, handledAt: "2026-01-01" }).expect(400);
    expect(await stored()).toHaveLength(0);
  });

  it("stores nothing when the hidden field is filled in", async () => {
    await send({ ...form, website: "https://spam.example" }).expect(201);
    expect(await stored()).toHaveLength(0);
  });

  it("refuses the sixth request in an hour from one address", async () => {
    for (let i = 0; i < 5; i++) await send(form).expect(201);
    await send(form).expect(429);
    expect(await stored()).toHaveLength(5);
  });

  it("lets only the platform admin read requests and mark one handled", async () => {
    await send(form).expect(201);
    const [{ id }] = await stored();
    const url = "/api/v1/platform/demo-requests";
    await http().get(url).expect(401);
    await http().patch(`${url}/${id}/handled`).expect(401);
    await http().get("/api/v1/public/demo-requests").expect(404);
    const auth = { Authorization: `Bearer ${platformToken}` };
    const list = await http().get(url).set(auth).expect(200);
    expect(list.body.map((r: { id: string }) => r.id)).toContain(id);
    const handled = await http().patch(`${url}/${id}/handled`).set(auth).expect(200);
    expect(handled.body.handledAt).toBeTruthy();
    await http().patch(`${url}/nope/handled`).set(auth).expect(404);
  });
});
