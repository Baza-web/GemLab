import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import { createServer, Server } from "http";
import { AddressInfo } from "net";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/** Who may use the system (docs/platform-access.md), against a stand-in for the ERP's list of clients. */
describe("Platform access (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let erp: Server;
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const slug = `access-lab-${run}`;
  const email = "owner@example.com";
  const password = "AccessLab-Password1!";
  let laboratoryId: string;
  let allowed = true;
  const asked: { key?: string; body: { account: string; name: string } }[] = [];

  async function start() {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  }
  /** A fresh API has no answers kept, as after five minutes. */
  const restart = async () => {
    await app.close();
    await start();
  };
  const login = (pw = password) => request(app.getHttpServer()).post("/api/v1/auth/login").send({ laboratorySlug: slug, email, password: pw });
  const mySamples = (token: string) => request(app.getHttpServer()).get("/api/v1/samples").set("Authorization", `Bearer ${token}`);

  beforeAll(async () => {
    erp = createServer((req, res) => {
      let data = "";
      req.on("data", (chunk) => (data += chunk));
      req.on("end", () => {
        asked.push({ key: req.headers.authorization, body: JSON.parse(data) });
        res.setHeader("Content-Type", "application/json").end(JSON.stringify({ allowed }));
      });
    });
    await new Promise<void>((done) => erp.listen(0, "127.0.0.1", done));
    process.env.PLATFORM_ACCESS_URL = `http://127.0.0.1:${(erp.address() as AddressInfo).port}`;
    process.env.PLATFORM_ACCESS_KEY = "e2e-key";
    await start();
    const lab = await prisma.laboratory.create({ data: { name: "Access Lab", slug, country: "LK", status: "ACTIVE" } });
    laboratoryId = lab.id;
    await prisma.user.create({ data: { laboratoryId, email, fullName: "Access Owner", passwordHash: await argon2.hash(password) } });
  });

  afterAll(async () => {
    delete process.env.PLATFORM_ACCESS_URL;
    delete process.env.PLATFORM_ACCESS_KEY;
    await prisma.laboratory.deleteMany({ where: { id: laboratoryId } });
    await app.close();
    await new Promise((done) => erp.close(done));
  });

  it("asks the ERP with the laboratory's code, and lets it in", async () => {
    expect((await login()).status).toBe(201);
    expect(asked[0]).toEqual({ key: "Bearer e2e-key", body: { account: slug, name: "Access Lab" } });
  });

  it("switched off in the ERP: no sign-in, and someone already signed in is stopped; a stranger learns nothing", async () => {
    const { accessToken } = (await login()).body;
    expect((await mySamples(accessToken)).status).not.toBe(401);
    allowed = false;
    await restart();
    const refused = await login();
    expect(refused.status).toBe(403);
    expect(refused.body.message).toContain("can't use the system at the moment");
    expect((await mySamples(accessToken)).status).toBe(401);
    expect((await login("wrong-password-1")).status).toBe(401);
    expect((await login("wrong-password-1")).body.message).toBe("Invalid credentials");
    // The public check never depends on it.
    expect((await request(app.getHttpServer()).get("/api/v1/public/verify/NO-SUCH-NUMBER")).status).toBe(200);
    allowed = true;
    await restart();
    expect((await login()).status).toBe(201);
  });

  it("suspended here counts too, at once, whatever the ERP says", async () => {
    const { accessToken } = (await login()).body;
    await prisma.laboratory.update({ where: { id: laboratoryId }, data: { status: "SUSPENDED" } });
    expect((await login()).status).toBe(403);
    expect((await mySamples(accessToken)).status).toBe(401);
    await prisma.laboratory.update({ where: { id: laboratoryId }, data: { status: "ACTIVE" } });
    expect((await mySamples(accessToken)).status).not.toBe(401);
  });
});
