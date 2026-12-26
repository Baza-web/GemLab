import * as dotenv from "dotenv";
dotenv.config();

import { ValidationPipe } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import sharp from "sharp";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/**
 * A laboratory's own certificate style (docs/certificate-engine.md) from the
 * uploaded sample to the reprint, against real Postgres and object storage.
 *
 * Every picture here is generated. No real laboratory's certificate, logo or
 * signature is used, and none may be added to this repository.
 */
jest.setTimeout(60_000);

describe("Certificate styles (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const password = "StyleLabPassword1!";
  const platformEmail = `style-platform-${runId}@example.com`;

  interface Lab {
    id: string;
    owner: string;
    staff: string;
    gemstoneId: string;
  }
  let labA: Lab;
  let labB: Lab;
  let platform: string;
  let sample: Buffer;
  /** The style most tests share, and its artwork. */
  let styleId: string;
  let artworkId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const LAB = "/api/v1/certificate-styles";
  const PLATFORM = "/api/v1/platform/certificate-styles";

  async function createLab(label: string): Promise<Lab> {
    const slug = `e2e-style-${label}-${runId}`;
    const laboratory = await prisma.laboratory.create({
      data: {
        name: `Style Lab ${label.toUpperCase()} ${runId}`,
        slug,
        country: "LK",
        timezone: "Asia/Colombo",
        certificateNumberPrefix: `S${label}${runId.replace(/[^a-z0-9]/gi, "").slice(-6)}`.toUpperCase(),
      },
    });
    const certificates = ["certificate:read", "certificate:create", "certificate:issue"];
    const login = async (name: string, keys: string[]) => {
      const role = await prisma.role.create({ data: { laboratoryId: laboratory.id, key: `STYLE_${name}`, name } });
      for (const key of keys) {
        const [module, action] = key.split(":");
        const permission = await prisma.permission.upsert({ where: { key }, update: {}, create: { key, module, action } });
        await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
      }
      const user = await prisma.user.create({
        data: {
          laboratoryId: laboratory.id,
          email: `${name}@example.com`,
          fullName: `${name} ${label}`,
          passwordHash: await argon2.hash(password),
          userRoles: { create: { roleId: role.id } },
        },
      });
      const res = await http().post("/api/v1/auth/login").send({ laboratorySlug: slug, email: user.email, password });
      return res.body.accessToken as string;
    };
    const stone = await prisma.sample.create({
      data: {
        laboratoryId: laboratory.id,
        sampleNumber: `STY-S-${runId}-${label}`,
        description: "fixture sample",
        gemstones: {
          create: { laboratoryId: laboratory.id, gemstoneNumber: `STY-G-${runId}-${label}`, species: "Corundum", color: "Blue" },
        },
      },
      include: { gemstones: true },
    });
    return {
      id: laboratory.id,
      owner: await login("owner", [...certificates, "laboratory:update"]),
      staff: await login("staff", certificates),
      gemstoneId: stone.gemstones[0].id,
    };
  }

  const ask = (token: string, name: string, more: Record<string, string> = {}) => {
    const req = http().post(LAB).set(auth(token));
    const fields = { name, certificateType: "GEMSTONE_IDENTIFICATION", ownershipConfirmed: "true", ...more };
    for (const [key, value] of Object.entries(fields)) req.field(key, value);
    return req;
  };

  const box = (id: string, y: number, more: object) => ({ id, x: 10, y, w: 60, h: 6, ...more });
  const look = { font: "arimo", sizePt: 10, color: "#112233" };
  const design = (more: object[] = []) => ({
    widthMm: 210,
    heightMm: 148,
    pages: [
      {
        backgroundFileId: artworkId,
        elements: [
          box("number", 10, { type: "field", field: "certificate.number", ...look }),
          box("date", 20, { type: "field", field: "certificate.issueDate", ...look }),
          box("variety", 30, { type: "field", field: "data.variety", ...look, minSizePt: 8 }),
          box("weight", 40, { type: "field", field: "data.weightCarats", ...look, decimals: 2, suffix: " ct" }),
          box("sign", 100, { type: "signature", h: 15 }),
          { id: "qr", type: "qr", x: 180, y: 110, w: 20, h: 20 },
          ...more,
        ],
      },
    ],
  });

  const detail = async (id = styleId) => (await http().get(`${PLATFORM}/${id}`).set(auth(platform)).expect(200)).body;
  async function saveAndSend(value: object, id = styleId) {
    const before = await detail(id);
    const saved = await http()
      .put(`${PLATFORM}/${id}/design`)
      .set(auth(platform))
      .send({ design: value, revision: before.versions[0].revision });
    expect(saved.status).toBe(200);
    const sent = await http().post(`${PLATFORM}/${id}/send`).set(auth(platform)).send({ revision: saved.body.revision });
    expect(sent.status).toBe(200);
    return sent.body.versions[0] as { id: string; revision: number; version: number };
  }
  async function draft(lab: Lab, data: object = {}) {
    const res = await http()
      .post("/api/v1/certificates")
      .set(auth(lab.staff))
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: lab.gemstoneId,
        data: { species: "Corundum", variety: "Blue Sapphire", weightCarats: 2.5, ...data },
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }
  const issue = (lab: Lab, id: string, body: object = {}) =>
    http().post(`/api/v1/certificates/${id}/issue`).set(auth(lab.staff)).send(body);
  const preview = async (lab: Lab, id: string) =>
    (await http().get(`/api/v1/certificates/${id}/preview`).set(auth(lab.staff)).expect(200)).body;
  const textOf = (styled: { layout: { pages: Array<{ items: Array<{ id: string; lines?: string[] }> }> } }, id: string) =>
    styled.layout.pages[0].items.find((item) => item.id === id)?.lines?.join(" ");

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix("api/v1");
    app.useBodyParser("json", { limit: "512kb" });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    sample = await sharp({ create: { width: 600, height: 423, channels: 3, background: "#eef2f7" } }).png().toBuffer();

    labA = await createLab("a");
    labB = await createLab("b");
    await prisma.platformUser.create({
      data: { email: platformEmail, fullName: "Platform", passwordHash: await argon2.hash(password) },
    });
    const login = await http().post("/api/v1/platform/auth/login").send({ email: platformEmail, password });
    platform = login.body.accessToken;
  });

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA?.id, labB?.id].filter(Boolean) } } });
    await prisma.platformUser.deleteMany({ where: { email: platformEmail } });
    await app.close();
  });

  describe("asking for a style", () => {
    it("needs the ownership tick, a name and a real picture or PDF", async () => {
      const unticked = await ask(labA.owner, "No tick", { ownershipConfirmed: "false" }).attach("files", sample, "a.png");
      expect(unticked.status).toBe(400);
      expect(String(unticked.body.message)).toMatch(/Tick the box/);
      expect((await ask(labA.owner, "").attach("files", sample, "a.png")).status).toBe(400);
      expect((await ask(labA.owner, "No file")).status).toBe(400);

      const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
      const disguised = await ask(labA.owner, "Disguised").attach("files", svg, { filename: "a.png", contentType: "image/png" });
      expect(disguised.status).toBe(400);
      const huge = await ask(labA.owner, "Huge").attach("files", Buffer.alloc(16 * 1024 * 1024), "a.png");
      expect(huge.status).toBe(413);
      expect(await prisma.certificateStyle.count({ where: { laboratoryId: labA.id } })).toBe(0);
    });

    it("keeps the samples and the statement, and tells the platform owner", async () => {
      const res = await ask(labA.owner, "Gemstone Report", { notes: "A5, sideways" }).attach("files", sample, "ours.png");
      expect(res.status).toBe(201);
      const [style] = res.body.styles;
      styleId = style.id;
      expect(style.versions[0].status).toBe("REQUESTED");
      expect(style.files).toHaveLength(1);

      const row = await prisma.certificateStyle.findUniqueOrThrow({ where: { id: styleId } });
      expect(row.ownershipStatement).toMatch(/our own laboratory's design/);
      expect(row.ownershipConfirmedByUserId).toBeTruthy();
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: styleId, action: "certificate_style.request" } });
      expect(audit.actorUserId).toBe(row.ownershipConfirmedByUserId);

      const list = await http().get(PLATFORM).set(auth(platform)).expect(200);
      expect(list.body.map((entry: { id: string }) => entry.id)).toContain(styleId);
      expect((await ask(labA.owner, "Gemstone Report").attach("files", sample, "a.png")).status).toBe(409);
    });

    it("says plainly that the AI helper is not set up, and the rest works without it", async () => {
      const key = process.env.ANTHROPIC_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      try {
        const style = await detail();
        expect(style.aiAvailable).toBe(false);
        const res = await http()
          .post(`${PLATFORM}/${styleId}/suggest`)
          .set(auth(platform))
          .send({ fileId: style.files[0].id, widthMm: 210, heightMm: 148, includeFixedText: false });
        expect(res.status).toBe(503);
        expect(res.body.message).toMatch(/by hand/);
      } finally {
        if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
      }
    });
  });

  describe("who may do what", () => {
    const labRoutes = (): Array<["get" | "post", string, object?]> => [
      ["get", LAB],
      ["post", LAB],
      ["post", `${LAB}/${styleId}/files`],
      ["get", `${LAB}/${styleId}/preview`],
      ["post", `${LAB}/${styleId}/approve`, { revision: 0 }],
      ["post", `${LAB}/${styleId}/request-change`, { revision: 0, note: "Please change it" }],
      ["post", `${LAB}/${styleId}/stop`],
    ];
    const platformRoutes = (): Array<["get" | "post" | "put", string, object?]> => [
      ["get", PLATFORM],
      ["get", `${PLATFORM}/${styleId}`],
      ["post", `${PLATFORM}/${styleId}/files`],
      ["put", `${PLATFORM}/${styleId}/design`, { design: design(), revision: 0 }],
      ["post", `${PLATFORM}/${styleId}/preview`, { design: design(), sample: "normal" }],
      ["post", `${PLATFORM}/${styleId}/suggest`, { fileId: "x", widthMm: 210, heightMm: 148, includeFixedText: true }],
      ["post", `${PLATFORM}/${styleId}/send`, { revision: 0 }],
      ["post", `${PLATFORM}/${styleId}/recall`],
      ["post", `${PLATFORM}/${styleId}/versions`],
      ["post", `${PLATFORM}/${styleId}/stop`],
    ];

    it("nothing answers without signing in", async () => {
      const all = [
        ...labRoutes(),
        ...platformRoutes(),
        ["get", `${LAB}/approved`] as const,
        ["post", `${LAB}/check`, { type: "GEMSTONE_IDENTIFICATION", data: {} }] as const,
      ];
      for (const [method, path, body] of all) {
        expect([path, (await http()[method](path).send(body)).status]).toEqual([path, 401]);
      }
    });

    it("staff without the settings permission get 403 on every settings route", async () => {
      for (const [method, path, body] of labRoutes()) {
        expect([path, (await http()[method](path).set(auth(labA.staff)).send(body)).status]).toEqual([path, 403]);
      }
    });

    it("the tick boxes and the length check need the certificate permissions", async () => {
      const role = await prisma.role.create({ data: { laboratoryId: labA.id, key: "STYLE_NONE", name: "none" } });
      await prisma.user.create({
        data: {
          laboratoryId: labA.id,
          email: "none@example.com",
          fullName: "none",
          passwordHash: await argon2.hash(password),
          userRoles: { create: { roleId: role.id } },
        },
      });
      const login = await http()
        .post("/api/v1/auth/login")
        .send({ laboratorySlug: `e2e-style-a-${runId}`, email: "none@example.com", password });
      const none = auth(login.body.accessToken);
      expect((await http().get(`${LAB}/approved`).set(none)).status).toBe(403);
      expect((await http().post(`${LAB}/check`).set(none).send({ type: "GEMSTONE_IDENTIFICATION", data: {} })).status).toBe(403);
      expect((await http().get(`${LAB}/approved`).set(auth(labA.staff))).status).toBe(200);
    });

    it("another laboratory cannot see or touch the style, not even learn that it exists", async () => {
      expect((await http().get(LAB).set(auth(labB.owner))).body.styles).toEqual([]);
      for (const [method, path, body] of labRoutes().slice(2)) {
        expect([path, (await http()[method](path).set(auth(labB.owner)).send(body)).status]).toEqual([path, 404]);
      }
      expect((await prisma.certificateStyleVersion.findFirstOrThrow({ where: { styleId } })).status).toBe("REQUESTED");
    });

    it("a laboratory's sign-in never opens the platform owner's side, nor the reverse", async () => {
      for (const [method, path, body] of platformRoutes()) {
        expect([path, (await http()[method](path).set(auth(labA.owner)).send(body)).status]).toEqual([path, 401]);
      }
      for (const [method, path, body] of labRoutes()) {
        expect([path, (await http()[method](path).set(auth(platform)).send(body)).status]).toEqual([path, 401]);
      }
    });
  });

  describe("preparing and approving", () => {
    it("the laboratory sees nothing and can approve nothing while it is being prepared", async () => {
      expect((await http().get(`${LAB}/${styleId}/preview`).set(auth(labA.owner))).status).toBe(404);
      expect((await http().post(`${LAB}/${styleId}/approve`).set(auth(labA.owner)).send({ revision: 0 })).status).toBe(409);
    });

    it("takes clean artwork and refuses a design that is not allowed", async () => {
      const upload = await http()
        .post(`${PLATFORM}/${styleId}/files`)
        .set(auth(platform))
        .field("kind", "ARTWORK")
        .attach("files", sample, "clean.png");
      expect(upload.status).toBe(201);
      [artworkId] = upload.body.added;

      const save = (value: object) =>
        http().put(`${PLATFORM}/${styleId}/design`).set(auth(platform)).send({ design: value, revision: 0 });
      expect((await save(design([box("x", 60, { type: "html", html: "<b>" })]))).status).toBe(400);
      expect((await save(design([box("x", 60, { type: "text", text: "Hi", ...look, color: "red;position:fixed" })]))).status).toBe(400);

      // A picture of another laboratory's style cannot be drawn in this one.
      const other = await ask(labB.owner, "B report").attach("files", sample, "b.png");
      const theirs = other.body.styles[0].files[0].id;
      const stolen = await save(design([box("x", 60, { type: "image", fileId: theirs })]));
      expect(stolen.status).toBe(400);
      expect(stolen.body.message).toMatch(/does not belong/);
    });

    it("is saved once per opened window, sent, and only then shown to the laboratory", async () => {
      const save = () => http().put(`${PLATFORM}/${styleId}/design`).set(auth(platform)).send({ design: design(), revision: 0 });
      const first = await save();
      expect([first.status, first.body.status, first.body.revision]).toEqual([200, "DRAFT", 1]);
      expect((await save()).body.code).toBe("STYLE_CHANGED_ELSEWHERE");

      const incomplete = design();
      incomplete.pages[0].elements = incomplete.pages[0].elements.filter((element) => (element as { id: string }).id !== "qr");
      const noQr = await http().put(`${PLATFORM}/${styleId}/design`).set(auth(platform)).send({ design: incomplete, revision: 1 });
      const refused = await http().post(`${PLATFORM}/${styleId}/send`).set(auth(platform)).send({ revision: noQr.body.revision });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toMatch(/QR code/);

      await saveAndSend(design());
      const shown = await http().get(`${LAB}/${styleId}/preview?sample=long`).set(auth(labA.owner)).expect(200);
      expect(shown.body.layout).toMatchObject({ widthMm: 210, heightMm: 148 });
      expect(Object.keys(shown.body.pictures)).toEqual([`file:${artworkId}`]);
      const late = await http().put(`${PLATFORM}/${styleId}/design`).set(auth(platform)).send({ design: design(), revision: 3 });
      expect(late.status).toBe(409);
    });

    it("goes back with the laboratory's words, and only the version it saw can be approved", async () => {
      const { revision } = (await detail()).versions[0];
      const empty = await http().post(`${LAB}/${styleId}/request-change`).set(auth(labA.owner)).send({ revision, note: " " });
      expect(empty.status).toBe(400);
      await http()
        .post(`${LAB}/${styleId}/request-change`)
        .set(auth(labA.owner))
        .send({ revision, note: "The date a little lower" })
        .expect(200);
      expect((await detail()).versions[0]).toMatchObject({ status: "DRAFT", changeNote: "The date a little lower" });

      const sent = await saveAndSend(design());
      expect((await http().post(`${LAB}/${styleId}/approve`).set(auth(labA.owner)).send({ revision })).status).toBe(409);
      expect((await http().get(`${LAB}/approved`).set(auth(labA.staff))).body).toEqual([]);
      const done = await http().post(`${LAB}/${styleId}/approve`).set(auth(labA.owner)).send({ revision: sent.revision });
      expect(done.body.styles[0].versions[0]).toMatchObject({ status: "APPROVED", decidedBy: "owner a" });
      expect((await http().get(`${LAB}/approved`).set(auth(labA.staff))).body).toEqual([
        expect.objectContaining({ styleId, name: "Gemstone Report", widthMm: 210, heightMm: 148, pageCount: 1 }),
      ]);
      const actions = await prisma.auditLog.findMany({ where: { entityId: styleId }, select: { action: true } });
      expect(actions.map((entry) => entry.action)).toEqual(
        expect.arrayContaining([
          "certificate_style.save_design",
          "certificate_style.send",
          "certificate_style.request_change",
          "certificate_style.approve",
        ]),
      );
    });
  });

  describe("on certificates", () => {
    let issuedId: string;
    let issuedNumber: string;

    it("draws a draft without a number, and warns before text is too long to print", async () => {
      const id = await draft(labA);
      const shown = await preview(labA, id);
      expect(shown.styles).toHaveLength(1);
      expect(textOf(shown.styles[0], "number")).toBe("DRAFT");
      expect(textOf(shown.styles[0], "weight")).toBe("2.50 ct");
      expect((await preview(labB, await draft(labB))).styles).toEqual([]);

      const long = "Pinkish-Orange Sapphire of the kind the trade calls Padparadscha, with silk";
      const check = await http()
        .post(`${LAB}/check`)
        .set(auth(labA.staff))
        .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: labA.gemstoneId, data: { variety: long } });
      expect(check.body.problems).toEqual([expect.objectContaining({ code: "TOO_LONG", field: "data.variety" })]);

      const tooLong = await draft(labA, { variety: long });
      const refused = await issue(labA, tooLong);
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe("CERTIFICATE_TEXT_DOES_NOT_FIT");
      const still = await prisma.certificate.findUniqueOrThrow({ where: { id: tooLong } });
      expect([still.status, still.certificateNumber]).toEqual(["DRAFT", null]);
      // Without the design the same certificate can be issued.
      expect((await issue(labA, tooLong, { styleIds: [] })).status).toBeLessThan(300);
      expect((await preview(labA, tooLong)).styles).toEqual([]);
    });

    it("issues in the chosen style, and refuses one that is not this laboratory's", async () => {
      expect((await issue(labB, await draft(labB), { styleIds: [styleId] })).status).toBe(400);
      issuedId = await draft(labA);
      const issued = await issue(labA, issuedId, { styleIds: [styleId] });
      expect(issued.status).toBeLessThan(300);
      issuedNumber = issued.body.certificateNumber;
      const shown = await preview(labA, issuedId);
      expect(textOf(shown.styles[0], "number")).toBe(issuedNumber);
      expect(shown.certificate.qrIdentifier.qrCode).toBeTruthy();
    });

    it("counts prints only of designs the certificate was issued in", async () => {
      const [{ key }] = (await preview(labA, issuedId)).styles;
      const print = (id: string, lab: Lab, layouts: string[]) =>
        http().post(`/api/v1/certificates/${id}/print-events`).set(auth(lab.staff)).send({ layouts, includedTerms: false });
      const own = await print(issuedId, labA, [key]);
      expect([own.status, own.body.message]).toEqual([201, undefined]);
      expect((await print(issuedId, labA, ["STYLE_SOMEBODYELSES"])).status).toBe(400);
    });

    it("keeps an issued certificate as it was, whatever changes afterwards", async () => {
      const before = (await preview(labA, issuedId)).styles;

      // The laboratory asks for a change; the present design stays in use.
      const { revision } = (await detail()).versions[0];
      await http()
        .post(`${LAB}/${styleId}/request-change`)
        .set(auth(labA.owner))
        .send({ revision, note: "Move the number" })
        .expect(200);
      expect((await http().get(`${LAB}/approved`).set(auth(labA.staff))).body).toHaveLength(1);
      const changed = design();
      changed.pages[0].elements[0] = { ...changed.pages[0].elements[0], y: 90 };
      const sent = await saveAndSend(changed);
      expect(sent.version).toBe(2);
      await http().post(`${LAB}/${styleId}/approve`).set(auth(labA.owner)).send({ revision: sent.revision }).expect(200);
      // ... and the laboratory and the stone get other names.
      await prisma.laboratory.update({ where: { id: labA.id }, data: { name: `Renamed ${runId}` } });
      await prisma.gemstone.update({ where: { id: labA.gemstoneId }, data: { color: "Violet" } });

      const after = (await preview(labA, issuedId)).styles;
      expect(after.map((style: { layout: object; version: number }) => [style.version, style.layout])).toEqual(
        before.map((style: { layout: object; version: number }) => [style.version, style.layout]),
      );
      const fresh = (await preview(labA, await draft(labA))).styles[0];
      expect(fresh.version).toBe(2);
      expect(fresh.layout.pages[0].items.find((item: { id: string }) => item.id === "number").y).toBe(90);
    });

    it("once stopped it is offered no more, and issued certificates keep it", async () => {
      const stopped = await http().post(`${LAB}/${styleId}/stop`).set(auth(labA.owner)).expect(200);
      expect(stopped.body.inUse).toBe(0);
      expect((await http().get(`${LAB}/approved`).set(auth(labA.staff))).body).toEqual([]);
      expect((await preview(labA, await draft(labA))).styles).toEqual([]);
      expect((await issue(labA, await draft(labA), { styleIds: [styleId] })).status).toBe(400);
      expect(textOf((await preview(labA, issuedId)).styles[0], "number")).toBe(issuedNumber);
    });

    it("the platform owner can start the next version, one at a time", async () => {
      const start = () => http().post(`${PLATFORM}/${styleId}/versions`).set(auth(platform)).send({});
      const started = await start();
      expect(started.status).toBeLessThan(300);
      expect(started.body.versions[0]).toMatchObject({ version: 3, status: "DRAFT", changeNote: null });
      expect((await start()).status).toBe(409);
    });
  });
});
