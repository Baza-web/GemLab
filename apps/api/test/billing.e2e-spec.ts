import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import { createHmac } from "crypto";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { FakeStripe } from "./support/fake-stripe";

/** Online sign-up, the free trial, the starter pack and card payment
 * (docs/billing.md): real Postgres, a stand-in for Stripe. */
describe("Billing (e2e)", () => {
  const KEY = "sk_test_fake";
  const WEBHOOK = "whsec_fake";
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const PASSWORD = `Pw-${runId}-${runId}`;
  const environment = { ...process.env };
  const stripe = new FakeStripe(KEY);
  let app: INestApplication;
  let prisma: PrismaService;
  let count = 0;

  interface Lab {
    id: string;
    slug: string;
    email: string;
    token: string;
  }
  const http = () => request(app.getHttpServer());
  const as = (lab: Lab) => ({ Authorization: `Bearer ${lab.token}` });
  const form = (over: object = {}) => ({
    laboratoryName: `Bill ${runId} ${++count}`,
    country: "Sri Lanka",
    timezone: "Asia/Colombo",
    fullName: "Test Owner",
    email: `bill-${runId}-${count}@example.com`,
    password: PASSWORD,
    ...over,
  });
  // Each from its own address, or the hourly limit would stop the tests.
  const signUp = (body: object, ip = `10.1.${count >> 8}.${count & 255}`) =>
    http().post("/api/v1/public/signup").set("X-Forwarded-For", ip).send(body);

  /** `approved: false` leaves it as sign-up made it. */
  async function newLab(approved = true): Promise<Lab> {
    const body = form();
    const res = await signUp(body).expect(201);
    const { id } = await prisma.laboratory.update({
      where: { slug: res.body.laboratoryCode },
      data: { status: approved ? "ACTIVE" : "PENDING" },
    });
    return { id, slug: res.body.laboratoryCode, email: body.email, token: res.body.accessToken };
  }
  const billing = async (lab: Lab) => (await http().get("/api/v1/laboratory/billing").set(as(lab)).expect(200)).body;
  const post = (lab: Lab, path: string, body?: object) =>
    http().post(`/api/v1/laboratory/billing/${path}`).set(as(lab)).send(body);
  const refresh = async (lab: Lab) => (await post(lab, "refresh").expect(200)).body;
  async function subscribe(lab: Lab, tier = "PROFESSIONAL") {
    await post(lab, "plan", { tier }).expect(201);
    stripe.pay(stripe.latestSession().id);
    return refresh(lab);
  }
  async function issueOne(lab: Lab) {
    const n = ++count;
    const sample = await prisma.sample.create({
      data: { laboratoryId: lab.id, sampleNumber: `B-S-${runId}-${n}`, description: "fixture" },
    });
    const gemstone = await prisma.gemstone.create({
      data: { laboratoryId: lab.id, sampleId: sample.id, gemstoneNumber: `B-G-${runId}-${n}`, species: "Corundum" },
    });
    const draft = await http()
      .post("/api/v1/certificates")
      .set(as(lab))
      .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: gemstone.id, data: { species: "Corundum", variety: "Sapphire" } })
      .expect(201);
    return http().post(`/api/v1/certificates/${draft.body.id}/issue`).set(as(lab));
  }
  const customerOf = async (lab: Lab) =>
    (await prisma.subscription.findUniqueOrThrow({ where: { laboratoryId: lab.id } })).stripeCustomerId;
  function notice(customer: unknown, secret = WEBHOOK) {
    const body = JSON.stringify({ type: "customer.subscription.updated", data: { object: { customer } } });
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${time}.${body}`).digest("hex");
    return http()
      .post("/api/v1/public/stripe-webhook")
      .set("Content-Type", "application/json")
      .set("Stripe-Signature", `t=${time},v1=${signature}`)
      .send(body);
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      BILLING_ENABLED: "true",
      STRIPE_SECRET_KEY: KEY,
      STRIPE_WEBHOOK_SECRET: WEBHOOK,
      STRIPE_API_BASE: await stripe.start(),
      GEMLABOS_BASE_URL: "https://staff.example",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set("trust proxy", true);
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    // Listening all the time: otherwise supertest opens and closes the server
    // for each request, and one that ends cuts off others still running.
    await app.listen(0);
    prisma = app.get(PrismaService);
    for (const key of ["certificate:read", "certificate:create", "certificate:issue"]) {
      const [module, action] = key.split(":");
      await prisma.permission.upsert({ where: { key }, update: {}, create: { key, module, action } });
    }
    for (const [tier, price] of [["STARTER", 39], ["PROFESSIONAL", 99], ["BUSINESS", 199]] as const) {
      await prisma.plan.update({ where: { tier }, data: { priceMonthly: price } });
    }
  }, 60_000);

  afterEach(() => {
    stripe.refuseCard = false;
    stripe.down = false;
    stripe.refuseExpiring = false;
    stripe.holdSubscriptions = null;
    process.env.STRIPE_SECRET_KEY = KEY;
    process.env.BILLING_ENABLED = "true";
    delete process.env.BILLING_LIVE_PAYMENTS;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { name: { contains: runId } } });
    await prisma.platformUser.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
    await stripe.stop();
    process.env = environment;
  });

  describe("the switch", () => {
    it("offers nothing and creates nothing while it is off", async () => {
      process.env.BILLING_ENABLED = "false";
      expect((await http().get("/api/v1/public/signup").expect(200)).body).toEqual({ open: false });
      const body = form();
      await signUp(body).expect(404);
      await notice("cus_x").expect(404);
      expect(await prisma.laboratory.count({ where: { name: body.laboratoryName } })).toBe(0);
    });

    it("refuses a live key until real payments are allowed as well", async () => {
      process.env.STRIPE_SECRET_KEY = "sk_live_fake";
      expect((await http().get("/api/v1/public/signup")).body.open).toBe(false);
      process.env.BILLING_LIVE_PAYMENTS = "true";
      expect((await http().get("/api/v1/public/signup")).body.open).toBe(true);
    });
  });

  describe("signing up", () => {
    it("creates a laboratory whose owner is signed in but can't issue yet", async () => {
      const lab = await newLab();
      expect(await billing(lab)).toMatchObject({
        status: "INCOMPLETE",
        trialDays: 14,
        laboratoryCode: lab.slug,
        starterPack: { certificates: 5, amountCents: 100, bought: false },
        plans: [{ tier: "STARTER" }, { tier: "PROFESSIONAL" }, { tier: "BUSINESS" }],
      });
      const refused = await issueOne(lab);
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe("SUBSCRIPTION_NOT_STARTED");
      await http().post("/api/v1/auth/login").send({ laboratorySlug: lab.slug, email: lab.email, password: PASSWORD }).expect(201);
    });

    it("lets a new laboratory neither pay nor issue until the platform admin activates it", async () => {
      const lab = await newLab(false);
      expect((await billing(lab)).awaitingApproval).toBe(true);
      await post(lab, "plan", { tier: "STARTER" }).expect(409);
      await post(lab, "starter-pack").expect(409);
      await prisma.subscription.update({ where: { laboratoryId: lab.id }, data: { packCertificatesLeft: 5 } });
      expect((await issueOne(lab)).body.code).toBe("LABORATORY_NOT_APPROVED");
      await prisma.laboratory.update({ where: { id: lab.id }, data: { status: "ACTIVE" } });
      expect((await issueOne(lab)).status).toBe(201);
    });

    it("makes one laboratory when the button is pressed three times", async () => {
      const body = form();
      const answers = await Promise.all([signUp(body), signUp(body), signUp(body)]);
      expect(answers.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    });

    it("gives two laboratories of one name their own sign-in names", async () => {
      const name = `Twin ${runId}`;
      const [a, b] = [await signUp(form({ laboratoryName: name })), await signUp(form({ laboratoryName: name }))];
      expect(b.body.laboratoryCode).toBe(`${a.body.laboratoryCode}-2`);
    });

    it("says what is wrong, and refuses robots and an email already in use", async () => {
      const res = await signUp(form({ password: "short", email: "nope" })).expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining(["Enter your email address", "Use at least 12 characters for the password"]),
      );
      await signUp(form({ website: "https://spam.example" })).expect(400);
      const lab = await newLab();
      await signUp(form({ email: lab.email.toUpperCase() })).expect(409);
    });

    it("counts a whole IPv6 network as one address", async () => {
      for (let i = 0; i < 5; i++) await signUp(form(), `2001:db8:1:2::${i + 1}`).expect(201);
      await signUp(form(), "2001:db8:1:2:ffff::9").expect(429);
      await signUp(form(), "2001:db8:1:3::1").expect(201);
    });

    it("stops the sixth sign-up in an hour from one address", async () => {
      for (let i = 0; i < 5; i++) await signUp(form(), "10.9.9.9").expect(201);
      await signUp(form(), "10.9.9.9").expect(429);
    });
  });

  describe("the free trial and the plan", () => {
    it("asks Stripe for our own price and 14 free days, then opens the plan", async () => {
      const lab = await newLab();
      const res = await post(lab, "plan", { tier: "PROFESSIONAL" }).expect(201);
      const { form: sent, id } = stripe.latestSession();
      expect(res.body.url).toBe(`https://checkout.stripe.test/${id}`);
      expect(sent.get("line_items[0][price_data][unit_amount]")).toBe("9900");
      expect(sent.get("line_items[0][price_data][currency]")).toBe("usd");
      expect(sent.get("subscription_data[trial_period_days]")).toBe("14");
      expect(sent.get("success_url")).toBe("https://staff.example/dashboard/billing?from=payment");
      expect((await refresh(lab)).status).toBe("INCOMPLETE"); // not paid: nothing opens

      stripe.pay(id);
      expect(await refresh(lab)).toMatchObject({ status: "TRIALING", plan: { tier: "PROFESSIONAL" }, trialDays: 0 });
      expect((await issueOne(lab)).status).toBe(201);
    });

    it("never starts a second subscription, and closes an older payment page", async () => {
      const lab = await newLab();
      await post(lab, "plan", { tier: "STARTER" }).expect(201);
      const first = stripe.latestSession().id;
      await Promise.all([post(lab, "plan", { tier: "STARTER" }), post(lab, "plan", { tier: "BUSINESS" })]);
      const open = [...stripe.sessions.values()].filter(({ customer, status }) => status === "open" && customer === stripe.latestSession().customer);
      expect(open).toHaveLength(1);
      expect(stripe.sessions.get(first)!.status).toBe("expired");
      stripe.pay(open[0].id);
      await post(lab, "plan", { tier: "STARTER" }).expect(409);
      expect((await billing(lab)).status).toBe("TRIALING");
    });

    it.each(["beforeListing", "beforeExpiring"] as const)("sees a plan paid in another tab at the last moment (%s)", async (moment) => {
      const lab = await newLab();
      await post(lab, "plan", { tier: "STARTER" }).expect(201);
      const { id } = stripe.latestSession();
      stripe[moment] = () => stripe.pay(id);
      await post(lab, "plan", { tier: "BUSINESS" }).expect(409);
      expect(await billing(lab)).toMatchObject({ status: "TRIALING", plan: { tier: "STARTER" } });
    });

    it("opens nothing new while an older page can't be closed", async () => {
      const lab = await newLab();
      await post(lab, "plan", { tier: "STARTER" }).expect(201);
      const { id } = stripe.latestSession();
      stripe.refuseExpiring = true;
      await post(lab, "plan", { tier: "BUSINESS" }).expect(409);
      expect(stripe.latestSession().id).toBe(id);
    });

    it("lets a laboratory start again after Stripe gave up on the card", async () => {
      const lab = await newLab();
      await subscribe(lab);
      const old = stripe.latestSubscription();
      old.status = "unpaid";
      expect((await refresh(lab)).status).toBe("CANCELLED");
      await post(lab, "plan", { tier: "STARTER" }).expect(201);
      expect(old.status).toBe("canceled");
    });

    it("shows the price the card is charged, not a newer one", async () => {
      const lab = await newLab();
      await subscribe(lab, "STARTER");
      await prisma.plan.update({ where: { tier: "STARTER" }, data: { priceMonthly: 29 } });
      const after = await refresh(lab);
      await prisma.plan.update({ where: { tier: "STARTER" }, data: { priceMonthly: 39 } });
      expect(after.cardPriceMonthly).toBe(39);
    });

    it("gives one trial only", async () => {
      const lab = await newLab();
      await subscribe(lab);
      stripe.latestSubscription().status = "canceled";
      expect(await refresh(lab)).toMatchObject({ status: "CANCELLED", trialDays: 0 });
      expect((await issueOne(lab)).body.code).toBe("SUBSCRIPTION_STOPPED");
      await post(lab, "plan", { tier: "STARTER" }).expect(201);
      expect(stripe.latestSession().form.get("subscription_data[trial_period_days]")).toBeNull();
    });

    it("moves freely in the trial, later only up, and not at all when the card is refused", async () => {
      const lab = await newLab();
      await subscribe(lab, "PROFESSIONAL");
      expect((await post(lab, "change-plan", { tier: "STARTER", freeNow: true }).expect(200)).body.plan.tier).toBe("STARTER");
      expect(stripe.calls.filter((call) => call.path.startsWith("/subscriptions/")).at(-1)!.form.get("proration_behavior")).toBe("none");

      stripe.latestSubscription().status = "active";
      stripe.refuseCard = true;
      await post(lab, "change-plan", { tier: "BUSINESS", freeNow: false }).expect(400);
      expect((await billing(lab)).plan.tier).toBe("STARTER");
      stripe.refuseCard = false;
      // The page was opened in the free days and promised nothing is charged.
      await post(lab, "change-plan", { tier: "BUSINESS", freeNow: true }).expect(409);
      expect((await post(lab, "change-plan", { tier: "BUSINESS", freeNow: false }).expect(200)).body.plan.tier).toBe("BUSINESS");
      expect(stripe.calls.filter((call) => call.path.startsWith("/subscriptions/")).at(-1)!.form.get("proration_behavior")).toBe("always_invoice");
      await post(lab, "change-plan", { tier: "STARTER", freeNow: false }).expect(400);
      await post(lab, "plan", { tier: "ENTERPRISE" }).expect(400);
    });

    it("says so when Stripe is down, and changes nothing", async () => {
      const lab = await newLab();
      stripe.down = true;
      const res = await post(lab, "plan", { tier: "STARTER" }).expect(503);
      expect(res.body.message).toContain("Please try again");
    });
  });

  describe("the starter pack", () => {
    it("gives five certificates once, however often the payment is reported", async () => {
      const lab = await newLab();
      await post(lab, "starter-pack").expect(201);
      expect(stripe.latestSession().form.get("line_items[0][price_data][unit_amount]")).toBe("100");
      stripe.pay(stripe.latestSession().id);
      const customer = await customerOf(lab);
      await Promise.all([refresh(lab), notice(customer), refresh(lab), notice(customer)]);
      expect((await billing(lab)).starterPack).toMatchObject({ bought: true, left: 5 });
      await post(lab, "starter-pack").expect(409);

      const issued = await Promise.all(Array.from({ length: 6 }, () => issueOne(lab)));
      expect(issued.map((res) => res.status).sort()).toEqual([201, 201, 201, 201, 201, 403]);
      expect((await billing(lab)).starterPack.left).toBe(0);
      // Bought separately, so they take nothing from a plan started later.
      expect((await subscribe(lab, "STARTER")).allowance).toMatchObject({ state: "OK", used: 0 });
    });

    it.each(["now", "beforeListing", "beforeExpiring"] as const)("finds a pack paid in another tab instead of selling a second (%s)", async (moment) => {
      const lab = await newLab();
      await post(lab, "starter-pack").expect(201);
      const { id } = stripe.latestSession();
      if (moment === "now") stripe.pay(id);
      else stripe[moment] = () => stripe.pay(id);
      await post(lab, "starter-pack").expect(409);
      expect((await billing(lab)).starterPack.left).toBe(5);
    });

    it("uses the plan first and the pack only when the month is used up", async () => {
      const lab = await newLab();
      await post(lab, "starter-pack").expect(201);
      stripe.pay(stripe.latestSession().id);
      await subscribe(lab, "STARTER");
      expect((await issueOne(lab)).status).toBe(201);
      expect((await billing(lab)).starterPack.left).toBe(5);
      await prisma.subscription.update({ where: { laboratoryId: lab.id }, data: { agreedCertificatesPerMonth: 1 } });
      expect((await issueOne(lab)).status).toBe(201);
      expect((await billing(lab)).starterPack.left).toBe(4);
    });
  });

  describe("Stripe's notices and who may do what", () => {
    it("believes only a signed notice", async () => {
      const lab = await newLab();
      await subscribe(lab);
      stripe.latestSubscription().status = "past_due";
      await notice(await customerOf(lab), "whsec_other").expect(400);
      expect((await billing(lab)).status).toBe("TRIALING");
      await notice(await customerOf(lab)).expect(200);
      expect((await billing(lab)).status).toBe("PAST_DUE");
      expect((await issueOne(lab)).status).toBe(201); // work goes on while Stripe retries the card
      await notice("cus_unknown").expect(200);
    });

    it("asks Stripe to try again when it could not be read", async () => {
      const lab = await newLab();
      await subscribe(lab);
      const customer = await customerOf(lab);
      stripe.down = true;
      await notice(customer).expect(503);
    });

    it("is for the owner of that laboratory alone", async () => {
      const lab = await newLab();
      await http().get("/api/v1/laboratory/billing").expect(401);
      const user = await prisma.user.create({
        data: { laboratoryId: lab.id, email: `staff-${runId}@example.com`, fullName: "Staff", passwordHash: await argon2.hash(PASSWORD) },
      });
      const res = await http().post("/api/v1/auth/login").send({ laboratorySlug: lab.slug, email: user.email, password: PASSWORD });
      const staff = { ...lab, token: res.body.accessToken };
      await http().get("/api/v1/laboratory/billing").set(as(staff)).expect(403);
      await post(staff, "plan", { tier: "STARTER" }).expect(403);
    });

    it("keeps a plan set by hand while Stripe was answering, and still gives a pack that was paid", async () => {
      const lab = await newLab();
      await subscribe(lab, "STARTER");
      stripe.latestSubscription().status = "canceled";
      await refresh(lab);
      await post(lab, "starter-pack").expect(201);
      stripe.pay(stripe.latestSession().id);

      let release = () => {};
      stripe.holdSubscriptions = new Promise((resolve) => (release = resolve));
      const before = stripe.calls.length;
      const answer = refresh(lab);
      while (!stripe.calls.slice(before).some((call) => call.path === "/subscriptions")) await new Promise((r) => setTimeout(r, 10));
      const { id: planId } = await prisma.plan.findUniqueOrThrow({ where: { tier: "ENTERPRISE" } });
      await prisma.subscription.update({
        where: { laboratoryId: lab.id },
        data: { planId, status: "ACTIVE", arrangedByHand: true, starterPackPaidAt: null, packCertificatesLeft: 0 },
      });
      release();
      await answer;
      expect(await billing(lab)).toMatchObject({ status: "ACTIVE", plan: { tier: "ENTERPRISE" } });
      expect((await refresh(lab)).starterPack.left).toBe(5);
    });

    it("leaves a plan set by the platform admin alone, and a card plan is not overwritten by hand", async () => {
      const arranged = await newLab();
      await prisma.subscription.update({ where: { laboratoryId: arranged.id }, data: { status: "ACTIVE" } });
      expect(await billing(arranged)).toMatchObject({ arranged: true, plans: [] });
      await post(arranged, "plan", { tier: "STARTER" }).expect(409);

      const paying = await newLab();
      await subscribe(paying);
      const paid = stripe.latestSubscription();
      const email = `bill-platform-${runId}@example.com`;
      await prisma.platformUser.create({ data: { email, fullName: "P", passwordHash: await argon2.hash(PASSWORD) } });
      const { body } = await http().post("/api/v1/platform/auth/login").send({ email, password: PASSWORD });
      const setByHand = () =>
        http()
          .put(`/api/v1/platform/laboratories/${paying.id}/subscription`)
          .set({ Authorization: `Bearer ${body.accessToken}` })
          .send({ tier: "ENTERPRISE" });
      await setByHand().expect(409);

      // Once the card plan has ended it may be, and then it stays that way.
      paid.status = "canceled";
      await refresh(paying);
      await setByHand().expect(200);
      await notice(await customerOf(paying)).expect(200);
      expect(await refresh(paying)).toMatchObject({ arranged: true, status: "ACTIVE", plan: { tier: "ENTERPRISE" } });
      await post(paying, "plan", { tier: "STARTER" }).expect(409);
      // A card plan finished on a page left open does not run beside it.
      paid.status = "trialing";
      await notice(await customerOf(paying)).expect(200);
      expect(paid.status).toBe("canceled");
      expect((await billing(paying)).plan.tier).toBe("ENTERPRISE");
    });
  });
});
