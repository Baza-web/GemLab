import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { FakeResend } from "./support/fake-resend";
import { FakeStripe } from "./support/fake-stripe";

/** The platform owner's page: who is waiting, approving and putting on hold.
 * Real Postgres, stand-ins for the e-mail service and Stripe. */
describe("Approving laboratories (e2e)", () => {
  const KEY = "fake-key-for-tests";
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const PASSWORD = `Pw-${runId}-${runId}`;
  const environment = { ...process.env };
  const fake = new FakeResend(KEY);
  const stripe = new FakeStripe("sk_test_fake");
  let app: INestApplication;
  let prisma: PrismaService;
  let platform: { Authorization: string };
  let count = 0;
  const http = () => request(app.getHttpServer());

  async function signUp() {
    const n = ++count;
    const name = `Approve <i>${runId}</i> ${n}`;
    const email = `approve-${runId}-${n}@example.com`;
    const res = await http()
      .post("/api/v1/public/signup")
      .set("X-Forwarded-For", `10.3.0.${n}`)
      .send({ laboratoryName: name, country: "Sri Lanka", fullName: "Test Owner", email, password: PASSWORD })
      .expect(201);
    const slug = res.body.laboratoryCode as string;
    const { id } = await prisma.laboratory.findUniqueOrThrow({ where: { slug } });
    return { id, slug, name, email, token: res.body.accessToken as string };
  }
  const list = async () => (await http().get("/api/v1/platform/approvals").set(platform).expect(200)).body as Array<Record<string, unknown>>;
  const row = async (id: string) => (await list()).find((item) => item.id === id);
  const decide = (id: string, what: string) => http().post(`/api/v1/platform/approvals/${id}/${what}`).set(platform);
  const mailsTo = async (address: string, want: number) => {
    const found = () => fake.delivered.filter(({ to }) => to[0] === address);
    for (let i = 0; i < 50 && found().length < want; i++) await new Promise((r) => setTimeout(r, 20));
    return found();
  };

  beforeAll(async () => {
    Object.assign(process.env, {
      RESEND_API_KEY: KEY,
      RESEND_BASE_URL: await fake.start(),
      CLIENT_EMAIL_FROM: "hello@gemlab.example",
      GEMLABOS_BASE_URL: "https://staff.example",
      SIGNUP_NOTICE_EMAIL: `boss-${runId}@example.com`,
      BILLING_ENABLED: "true",
      STRIPE_SECRET_KEY: "sk_test_fake",
      STRIPE_API_BASE: await stripe.start(),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set("trust proxy", true);
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0);
    prisma = app.get(PrismaService);
    const email = `approve-platform-${runId}@example.com`;
    await prisma.platformUser.create({ data: { email, fullName: "P", passwordHash: await argon2.hash(PASSWORD) } });
    const { body } = await http().post("/api/v1/platform/auth/login").send({ email, password: PASSWORD }).expect(201);
    platform = { Authorization: `Bearer ${body.accessToken}` };
  }, 60_000);

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { name: { contains: runId } } });
    await prisma.platformUser.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
    await fake.stop();
    await stripe.stop();
    process.env = environment;
  });

  it("tells the platform owner about a sign-up, and approves it once", async () => {
    const lab = await signUp();
    const [notice] = await mailsTo(process.env.SIGNUP_NOTICE_EMAIL!, 1);
    expect(notice.text).toContain(lab.email);
    expect(notice.text).toContain("https://staff.example/admin");
    expect(notice.html).not.toContain("<i>"); // the name is typed by a stranger

    expect(await row(lab.id)).toMatchObject({
      state: "WAITING",
      neverApproved: true,
      name: lab.name,
      owner: { fullName: "Test Owner", email: lab.email },
      plan: null,
      cardIsCharged: false,
      certificatesIssued: 0,
    });
    const answers = await Promise.all([decide(lab.id, "approve"), decide(lab.id, "approve")]);
    expect(answers.map((res) => res.body.emailed).sort()).toEqual([false, true]);
    expect(await row(lab.id)).toMatchObject({ state: "OPEN" });
    const mails = await mailsTo(lab.email, 1);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain(`https://staff.example/login?lab=${lab.slug}`);
    expect(mails[0].text).not.toContain(lab.name);
    const billing = await http().get("/api/v1/laboratory/billing").set({ Authorization: `Bearer ${lab.token}` }).expect(200);
    expect(billing.body.awaitingApproval).toBe(false);
  });

  it("puts one on hold and opens it again, without a second welcome", async () => {
    const lab = await signUp();
    const me = () => http().get("/api/v1/laboratory/me").set({ Authorization: `Bearer ${lab.token}` });
    await decide(lab.id, "approve").expect(200);
    await decide(lab.id, "hold").expect(200);
    expect(await row(lab.id)).toMatchObject({ state: "ON_HOLD" });
    await me().expect(401);
    expect((await decide(lab.id, "approve").expect(200)).body).toEqual({ emailed: false });
    await me().expect(200);
    const actions = await prisma.auditLog.findMany({ where: { laboratoryId: lab.id }, orderBy: { createdAt: "asc" } });
    expect(actions.map(({ action }) => action)).toEqual([
      "laboratory.signup",
      "laboratory.approve",
      "laboratory.hold",
      "laboratory.approve",
    ]);
  });

  it("treats one that was turned down as never approved, however late it is approved", async () => {
    const lab = await signUp();
    await decide(lab.id, "hold").expect(200);
    expect(await row(lab.id)).toMatchObject({ state: "ON_HOLD", neverApproved: true });
    expect((await decide(lab.id, "approve").expect(200)).body).toEqual({ emailed: true });
    expect(await row(lab.id)).toMatchObject({ state: "OPEN", neverApproved: false });
    await decide(lab.id, "hold").expect(200);
    expect(await row(lab.id)).toMatchObject({ state: "ON_HOLD", neverApproved: false });
    expect((await decide(lab.id, "approve").expect(200)).body).toEqual({ emailed: false });
  });

  it("leaves no payment page open behind a hold", async () => {
    const lab = await signUp();
    await decide(lab.id, "approve").expect(200);
    const start = () =>
      http().post("/api/v1/laboratory/billing/plan").set({ Authorization: `Bearer ${lab.token}` }).send({ tier: "STARTER" });
    await start().expect(201);
    const page = stripe.latestSession();
    await decide(lab.id, "hold").expect(200);
    expect(page.status).toBe("expired");

    // Paid at the very moment of the hold: then there is no hold.
    await decide(lab.id, "approve").expect(200);
    await start().expect(201);
    const { id } = stripe.latestSession();
    stripe.beforeExpiring = () => stripe.pay(id);
    await decide(lab.id, "hold").expect(409);
    expect(await row(lab.id)).toMatchObject({ state: "OPEN", cardIsCharged: true });
  });

  it("does not call a plan set by hand card-paid, whatever was paid before", async () => {
    const lab = await signUp();
    await decide(lab.id, "approve").expect(200);
    await prisma.subscription.update({ where: { laboratoryId: lab.id }, data: { status: "CANCELLED", stripeSubscriptionId: `sub_${lab.slug}` } });
    const setByHand = () =>
      http().put(`/api/v1/platform/laboratories/${lab.id}/subscription`).set(platform).send({ tier: "ENTERPRISE" });
    await setByHand().expect(200);
    await setByHand().expect(200);
    expect(await row(lab.id)).toMatchObject({ cardIsCharged: false, plan: "Enterprise" });
    await decide(lab.id, "hold").expect(200);
  });

  it("says so when Stripe can't be asked, and holds nobody", async () => {
    const lab = await signUp();
    await decide(lab.id, "approve").expect(200);
    await prisma.subscription.update({ where: { laboratoryId: lab.id }, data: { stripeCustomerId: `cus_${lab.slug}` } });
    stripe.down = true;
    const res = await decide(lab.id, "hold");
    stripe.down = false;
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("couldn't ask Stripe");
    expect(await row(lab.id)).toMatchObject({ state: "OPEN" });
  });

  it("counts one activated the older way as approved", async () => {
    const lab = await signUp();
    await http().patch(`/api/v1/platform/laboratories/${lab.id}/activate`).set(platform).expect(200);
    await decide(lab.id, "hold").expect(200);
    expect(await row(lab.id)).toMatchObject({ state: "ON_HOLD", neverApproved: false });
  });

  it("takes characters out of a name that change how it reads", async () => {
    const res = await http()
      .post("/api/v1/public/signup")
      .set("X-Forwarded-For", "10.3.9.9")
      .send({ laboratoryName: `Good \u202Edlrow ${runId}\nX`, country: "LK", fullName: "A\u202EB", email: `bidi-${runId}@example.com`, password: PASSWORD })
      .expect(201);
    const lab = await prisma.laboratory.findUniqueOrThrow({ where: { slug: res.body.laboratoryCode } });
    expect(lab.name).toBe(`Good dlrow ${runId} X`);
  });

  it("does not lock out a laboratory whose card is being charged", async () => {
    const lab = await signUp();
    await decide(lab.id, "approve").expect(200);
    const set = (status: "TRIALING" | "CANCELLED") =>
      prisma.subscription.update({ where: { laboratoryId: lab.id }, data: { status, stripeSubscriptionId: `sub_${lab.slug}` } });
    await set("TRIALING");
    expect(await row(lab.id)).toMatchObject({ cardIsCharged: true });
    expect((await decide(lab.id, "hold").expect(409)).body.message).toContain("Stripe");
    await set("CANCELLED");
    await decide(lab.id, "hold").expect(200);
  });

  it("still lets people sign up when the notice can't be sent", async () => {
    fake.failNext(500, "internal_server_error");
    await signUp();
  });

  it("is for the platform owner only", async () => {
    const lab = await signUp();
    const staff = { Authorization: `Bearer ${lab.token}` };
    await http().get("/api/v1/platform/approvals").expect(401);
    await http().get("/api/v1/platform/approvals").set(staff).expect(401);
    await http().post(`/api/v1/platform/approvals/${lab.id}/approve`).set(staff).expect(401);
    await decide("nothing", "approve").expect(404);
    expect(await row(lab.id)).toMatchObject({ state: "WAITING" });
  });
});
