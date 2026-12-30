import * as dotenv from "dotenv";
dotenv.config();

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import { ChildProcess, spawn } from "child_process";
import { createHash, randomBytes } from "crypto";
import { existsSync, readdirSync } from "fs";
import * as path from "path";
import * as QRCode from "qrcode";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { MAX_BACKUP_ATTEMPTS } from "../src/drive-backup/backup-backoff";
import { CertificateBackupWorker } from "../src/drive-backup/certificate-backup.worker";
import { DRIVE_OAUTH_CALLBACK_PATH } from "../src/drive-backup/drive-backup.config";
import { inspectPdf } from "../src/drive-backup/pdf-inspect";
import { CertificatePdfRenderer } from "../src/drive-backup/certificate-pdf-renderer.service";
import { RenderTokenService } from "../src/drive-backup/render-token.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { StorageService } from "../src/storage/storage.service";
import { FakeAccount, FakeGoogle } from "./support/fake-google";

/**
 * Google Drive backup e2e suite (docs/drive-backup.md) — real Postgres,
 * real object storage, the real worker and processor; only Google itself
 * is replaced, by the in-repo fake (test/support/fake-google.ts), reached
 * through the same environment overrides a developer would use.
 *
 * Assertions are made on what ARRIVED at the fake Drive (folder tree,
 * file names, bytes) and on what the database row says afterwards — not
 * on which functions were called.
 *
 * The last block prints real PDFs through headless Chromium and a real
 * GemlabOS render route; it starts its own GemlabOS dev server and is
 * skipped (with a notice) when no Chromium is installed.
 */

// (Not 4190: that is on the fetch standard's blocked-port list, so the
// GemlabOS server could never call the API there.)
const API_PORT = Number(process.env.E2E_API_PORT ?? 4170);
const GEMLABOS_PORT = Number(process.env.E2E_GEMLABOS_PORT ?? 3170);
const GEMLABOS_BASE_URL = "https://gemlabos.example.test";
const REDIRECT_URI = `http://127.0.0.1:${API_PORT}${DRIVE_OAUTH_CALLBACK_PATH}`;

const GOOGLE_ENV = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_DRIVE_REDIRECT_URI",
  "DRIVE_TOKEN_ENCRYPTION_KEY",
  "GEMLABOS_BASE_URL",
  "GOOGLE_ACCOUNTS_BASE_URL",
  "GOOGLE_OAUTH2_BASE_URL",
  "GOOGLE_APIS_BASE_URL",
  "CHROMIUM_PATH",
  "CHROMIUM_NO_SANDBOX",
  "RENDER_BASE_URL",
  "RENDER_ALLOWED_ORIGINS",
] as const;

function findChromium(): string | null {
  const candidates = [process.env.E2E_CHROMIUM_PATH, process.env.CHROMIUM_PATH];
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/opt/pw-browsers";
  if (existsSync(browsersRoot)) {
    for (const entry of readdirSync(browsersRoot).sort().reverse()) {
      if (/^chromium-\d+$/.test(entry)) {
        candidates.push(path.join(browsersRoot, entry, "chrome-linux64", "chrome"));
        candidates.push(path.join(browsersRoot, entry, "chrome-linux", "chrome"));
      }
    }
  }
  candidates.push("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome");
  return candidates.find((candidate): candidate is string => Boolean(candidate) && existsSync(candidate as string)) ?? null;
}

const CHROMIUM = findChromium();
const sha256 = (content: Buffer) => createHash("sha256").update(content).digest("hex");

// Several tests run a full worker pass over a handful of certificates.
jest.setTimeout(60_000);

describe("Google Drive backup (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageService;
  let worker: CertificateBackupWorker;
  let fake: FakeGoogle;
  const savedEnv: Record<string, string | undefined> = {};
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  interface Tenant {
    laboratoryId: string;
    name: string;
    slug: string;
    ownerToken: string;
    ownerUserId: string;
    ownerRoleId: string;
    staffToken: string;
    outsiderToken: string;
    gemstoneId: string;
    photo: Buffer;
    account: FakeAccount;
  }
  let labA: Tenant;
  let labB: Tenant;

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const year = String(new Date().getUTCFullYear());

  async function grantRole(laboratoryId: string, roleKey: string, permissionKeys: string[]) {
    for (const key of permissionKeys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, module: key.split(":")[0], action: key.split(":")[1] },
      });
    }
    const role = await prisma.role.create({ data: { laboratoryId, key: roleKey, name: roleKey } });
    for (const key of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    return role.id;
  }

  async function createUser(laboratoryId: string, email: string, password: string, roleId: string) {
    const user = await prisma.user.create({
      data: { laboratoryId, email, fullName: email, passwordHash: await argon2.hash(password) },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId } });
    return user.id;
  }

  async function login(slug: string, email: string, password: string) {
    const res = await request(server()).post("/api/v1/auth/login").send({ laboratorySlug: slug, email, password });
    return res.body.accessToken as string;
  }

  async function createTenant(label: string, account: FakeAccount): Promise<Tenant> {
    const slug = `e2e-drive-${label}-${runId}`;
    const name = `Drive Lab ${label.toUpperCase()} ${runId}`;
    const password = "DriveLabPassword1!";
    // Certificate numbers are unique across laboratories, so each test
    // laboratory gets its own prefix (the default is the first three
    // letters of the slug, which both would share).
    const certificateNumberPrefix = `D${label}${runId.replace(/[^a-z0-9]/gi, "").slice(-6)}`.toUpperCase();
    const laboratory = await prisma.laboratory.create({
      data: { name, slug, country: "LK", timezone: "UTC", certificateNumberPrefix },
    });

    const certificatePermissions = ["certificate:read", "certificate:create", "certificate:issue"];
    // The top laboratory role: everything staff can do, plus managing the Drive connection.
    const ownerRoleId = await grantRole(laboratory.id, "TEST_OWNER", [...certificatePermissions, "driveBackup:manage", "laboratory:update"]);
    // May view and issue certificates — but not manage the connection.
    const staffRoleId = await grantRole(laboratory.id, "TEST_STAFF", certificatePermissions);
    // May not even view certificates.
    const outsiderRoleId = await grantRole(laboratory.id, "TEST_OUTSIDER", ["laboratory:read"]);

    const ownerUserId = await createUser(laboratory.id, "owner@example.com", password, ownerRoleId);
    await createUser(laboratory.id, "staff@example.com", password, staffRoleId);
    await createUser(laboratory.id, "outsider@example.com", password, outsiderRoleId);

    const sample = await prisma.sample.create({
      data: { laboratoryId: laboratory.id, sampleNumber: `DRV-S-${runId}-${label}`, description: "fixture sample" },
    });
    const gemstone = await prisma.gemstone.create({
      data: {
        laboratoryId: laboratory.id,
        sampleId: sample.id,
        gemstoneNumber: `DRV-G-${runId}-${label}`,
        species: "Corundum",
        variety: "Blue Sapphire",
        color: "Blue",
      },
    });

    // A real photo in real object storage, attached to the gemstone. (A
    // generated PNG, so the render route can actually display it.)
    const photo = await QRCode.toBuffer(`photo-${label}-${runId}`, { type: "png", width: 240 });
    const storageKey = `e2e/${laboratory.id}/photo-${label}-${runId}.png`;
    await storage.putObject(storageKey, photo, "image/png");
    await prisma.document.create({
      data: {
        laboratoryId: laboratory.id,
        category: "PHOTO",
        storageKey,
        originalFilename: `stone ${label}.png`,
        contentType: "image/png",
        sizeBytes: photo.length,
        attachedToGemstoneId: gemstone.id,
      },
    });

    return {
      laboratoryId: laboratory.id,
      name,
      slug,
      ownerToken: await login(slug, "owner@example.com", password),
      ownerUserId,
      ownerRoleId,
      staffToken: await login(slug, "staff@example.com", password),
      outsiderToken: await login(slug, "outsider@example.com", password),
      gemstoneId: gemstone.id,
      photo,
      account,
    };
  }

  /** Creates a draft and issues it. `manualNumber` uses the optional
   * manual certificate number. */
  async function issueCertificate(tenant: Tenant, manualNumber?: string) {
    const draft = await request(server())
      .post("/api/v1/certificates")
      .set(auth(tenant.ownerToken))
      .send({
        type: "GEMSTONE_IDENTIFICATION",
        gemstoneId: tenant.gemstoneId,
        data: { species: "Corundum", variety: "Blue Sapphire", weightCarats: 2.31, color: "Vivid blue", origin: "Sri Lanka" },
      });
    expect(draft.status).toBe(201);
    const issued = await request(server())
      .post(`/api/v1/certificates/${draft.body.id}/issue`)
      .set(auth(tenant.ownerToken))
      .send(manualNumber ? { certificateNumber: manualNumber } : {});
    expect([200, 201]).toContain(issued.status);
    return { id: issued.body.id as string, certificateNumber: issued.body.certificateNumber as string };
  }

  /** Issuing queues the backup after its transaction commits, without the
   * request waiting for it — so wait for the row rather than assume it. */
  async function waitForBackupRow(certificateId: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const row = await prisma.certificateBackup.findUnique({ where: { certificateId } });
      if (row) return row;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`No backup row appeared for certificate ${certificateId}`);
  }

  const backupRow = (certificateId: string) =>
    prisma.certificateBackup.findUniqueOrThrow({ where: { certificateId } });

  /** Walks the OAuth flow the way a browser would: ask the API for the
   * consent URL, "press Allow" at the fake, follow the redirect back. */
  async function startConnect(tenant: Tenant, token = tenant.ownerToken) {
    const res = await request(server()).post("/api/v1/drive-backup/connect").set(auth(token));
    expect(res.status).toBe(200);
    return new URL(res.body.authorizationUrl as string);
  }

  async function connect(tenant: Tenant, account = tenant.account): Promise<string> {
    const authorizationUrl = await startConnect(tenant);
    const code = fake.issueCode(account, authorizationUrl.searchParams.get("scope") ?? undefined);
    const callback = await request(server())
      .get("/api/v1/drive-backup/oauth/callback")
      .query({ code, state: authorizationUrl.searchParams.get("state") });
    expect(callback.status).toBe(302);
    return callback.headers.location as string;
  }

  const folderPath = (tenant: Tenant, certificateNumber: string) =>
    `GemLab Certificates — ${tenant.name}/${year}/${certificateNumber}`;

  function readJson(tenant: Tenant, certificateNumber: string): Record<string, any> {
    const item = fake.find(tenant.account.sub, `${folderPath(tenant, certificateNumber)}/${certificateNumber}.json`);
    if (!item?.content) throw new Error(`No JSON in Drive for ${certificateNumber}`);
    return JSON.parse(item.content.toString("utf8")) as Record<string, any>;
  }

  beforeAll(async () => {
    for (const key of GOOGLE_ENV) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    fake = new FakeGoogle();
    await fake.start({ redirectUri: REDIRECT_URI });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    // Listening on a real port from the start (not just `init()`): the
    // GemlabOS render route in the last block fetches its data from this
    // API over HTTP.
    await app.listen(API_PORT, "127.0.0.1");
    prisma = app.get(PrismaService);
    storage = app.get(StorageService);
    worker = app.get(CertificateBackupWorker);

    labA = await createTenant("a", { sub: `sub-a-${runId}`, email: `lab-a-${runId}@example.test` });
    labB = await createTenant("b", { sub: `sub-b-${runId}`, email: `lab-b-${runId}@example.test` });
  }, 60_000);

  afterAll(async () => {
    await prisma.laboratory.deleteMany({ where: { id: { in: [labA?.laboratoryId, labB?.laboratoryId].filter(Boolean) } } });
    await app.close();
    await fake.stop();
    for (const key of GOOGLE_ENV) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  function configure() {
    process.env.GOOGLE_CLIENT_ID = fake.clientId;
    process.env.GOOGLE_CLIENT_SECRET = fake.clientSecret;
    process.env.GOOGLE_DRIVE_REDIRECT_URI = REDIRECT_URI;
    process.env.DRIVE_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.GEMLABOS_BASE_URL = GEMLABOS_BASE_URL;
    process.env.GOOGLE_ACCOUNTS_BASE_URL = fake.url;
    process.env.GOOGLE_OAUTH2_BASE_URL = fake.url;
    process.env.GOOGLE_APIS_BASE_URL = fake.url;
  }

  // ---------------------------------------------------------------------------
  /** Issued while the feature was switched off, so nothing queued it. */
  let issuedBeforeDrive: { id: string; certificateNumber: string };
  /** Issued by laboratory B while only laboratory A had a Drive connected. */
  let issuedByLabB: { id: string; certificateNumber: string };

  describe("when Google is not configured on the server", () => {
    it("reports 'not configured' instead of failing", async () => {
      const res = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.configured).toBe(false);
      expect(res.body.notConfiguredMessage).toMatch(/not configured on this server/i);
      expect(res.body.connection).toBeNull();
    });

    it("refuses to connect, back up or retry with 503", async () => {
      const connectRes = await request(server()).post("/api/v1/drive-backup/connect").set(auth(labA.ownerToken));
      expect(connectRes.status).toBe(503);
      expect(connectRes.body.message).toMatch(/not configured on this server/i);
      const backupAll = await request(server()).post("/api/v1/drive-backup/backup-all").set(auth(labA.ownerToken));
      expect(backupAll.status).toBe(503);
    });

    it("answers the OAuth callback with 503 and no redirect when there is nowhere safe to send the browser", async () => {
      const res = await request(server())
        .get("/api/v1/drive-backup/oauth/callback")
        .query({ code: "x", state: "y", redirect_uri: "https://evil.example/" });
      expect(res.status).toBe(503);
      expect(res.headers.location).toBeUndefined();
    });

    it("issues certificates exactly as before and queues nothing", async () => {
      issuedBeforeDrive = await issueCertificate(labA);
      expect(issuedBeforeDrive.certificateNumber).toBeTruthy();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await prisma.certificateBackup.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(0);
      expect(await worker.runOnce()).toBe(0);
      expect(fake.requests).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe("when configured", () => {
    beforeAll(() => configure());

    describe("authorization", () => {
      const endpoints: Array<{ method: "get" | "post" | "delete"; path: string; manage: boolean }> = [
        { method: "get", path: "/api/v1/drive-backup/status", manage: false },
        { method: "get", path: "/api/v1/drive-backup/certificates", manage: false },
        { method: "post", path: "/api/v1/drive-backup/connect", manage: true },
        { method: "delete", path: "/api/v1/drive-backup/connection", manage: true },
        { method: "post", path: "/api/v1/drive-backup/backup-all", manage: true },
        { method: "post", path: "/api/v1/drive-backup/certificates/some-id/retry", manage: true },
      ];

      it.each(endpoints)("rejects an unauthenticated $method $path with 401", async ({ method, path: route }) => {
        const res = await request(server())[method](route);
        expect(res.status).toBe(401);
      });

      it.each(endpoints)("rejects $method $path with 403 for a role that cannot view certificates", async ({ method, path: route }) => {
        const res = await request(server())[method](route).set(auth(labA.outsiderToken));
        expect(res.status).toBe(403);
      });

      it("lets staff who can view certificates see backup status, read-only", async () => {
        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.staffToken));
        expect(status.status).toBe(200);
        expect(status.body.configured).toBe(true);
        expect(status.body.canManage).toBe(false);
        const list = await request(server()).get("/api/v1/drive-backup/certificates").set(auth(labA.staffToken));
        expect(list.status).toBe(200);
      });

      it.each(endpoints.filter((endpoint) => endpoint.manage))(
        "rejects $method $path with 403 for staff below the top laboratory role",
        async ({ method, path: route }) => {
          const res = await request(server())[method](route).set(auth(labA.staffToken));
          expect(res.status).toBe(403);
        },
      );

      it("does not accept a staff token on the unguarded-looking callback as a way in", async () => {
        const res = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .set(auth(labA.ownerToken))
          .query({ code: fake.issueCode(labA.account) });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
        expect(await prisma.driveConnection.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(0);
      });
    });

    describe("connecting (OAuth)", () => {
      it("asks Google for drive.file + openid + email only, offline, with consent", async () => {
        const url = await startConnect(labA);
        expect(url.origin).toBe(fake.url);
        expect(url.pathname).toBe("/o/oauth2/v2/auth");
        expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive.file openid email");
        expect(url.searchParams.get("access_type")).toBe("offline");
        expect(url.searchParams.get("prompt")).toBe("consent");
        expect(url.searchParams.get("response_type")).toBe("code");
        expect(url.searchParams.get("client_id")).toBe(fake.clientId);
        expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
        expect(url.searchParams.get("state")).toBeTruthy();
        // The client secret never travels through the browser.
        expect(url.toString()).not.toContain(fake.clientSecret);
      });

      it("rejects a made-up state", async () => {
        const res = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .query({ code: fake.issueCode(labA.account), state: "bm90LWEtcmVhbC1zdGF0ZQ.c2lnbmF0dXJl" });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
      });

      it("rejects a state whose contents were changed to point at another laboratory", async () => {
        const url = await startConnect(labA);
        const [payload, signature] = (url.searchParams.get("state") as string).split(".");
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
        const forged = Buffer.from(JSON.stringify({ ...claims, l: labB.laboratoryId })).toString("base64url");
        const res = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .query({ code: fake.issueCode(labA.account), state: `${forged}.${signature}` });
        expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
        expect(await prisma.driveConnection.count({ where: { laboratoryId: labB.laboratoryId } })).toBe(0);
      });

      it("rejects a state that has expired", async () => {
        const url = await startConnect(labA);
        await prisma.driveOAuthState.updateMany({
          where: { laboratoryId: labA.laboratoryId, consumedAt: null },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        const res = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .query({ code: fake.issueCode(labA.account), state: url.searchParams.get("state") });
        expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
      });

      it("keeps a state alive for at most 10 minutes", async () => {
        const url = await startConnect(labA);
        const payload = (url.searchParams.get("state") as string).split(".")[0];
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp: number };
        expect(claims.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
        const row = await prisma.driveOAuthState.findFirstOrThrow({
          where: { laboratoryId: labA.laboratoryId },
          orderBy: { createdAt: "desc" },
        });
        expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(600_000);
        expect(row.userId).toBe(labA.ownerUserId);
      });

      it("reports a refusal on Google's screen and burns the state", async () => {
        const url = await startConnect(labA);
        const state = url.searchParams.get("state");
        const denied = await request(server()).get("/api/v1/drive-backup/oauth/callback").query({ error: "access_denied", state });
        expect(denied.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=denied`);
        const replay = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .query({ code: fake.issueCode(labA.account), state });
        expect(replay.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
      });

      it("refuses when Google grants no ongoing access (no refresh token)", async () => {
        fake.omitRefreshToken = true;
        try {
          expect(await connect(labA)).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=no_refresh_token`);
        } finally {
          fake.omitRefreshToken = false;
        }
        expect(await prisma.driveConnection.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(0);
      });

      it("refuses, and hands the grant back, when the Drive permission was not given", async () => {
        fake.grantedScopeOverride = "openid email";
        const revokesBefore = fake.revokeRequests.length;
        try {
          expect(await connect(labA)).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=scope_missing`);
        } finally {
          fake.grantedScopeOverride = null;
        }
        expect(fake.revokeRequests.length).toBe(revokesBefore + 1);
        expect(await prisma.driveConnection.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(0);
      });

      it("refuses when the person who started it has lost the right to manage the connection meanwhile", async () => {
        const url = await startConnect(labA);
        await prisma.userRole.deleteMany({ where: { userId: labA.ownerUserId } });
        try {
          const res = await request(server())
            .get("/api/v1/drive-backup/oauth/callback")
            .query({ code: fake.issueCode(labA.account), state: url.searchParams.get("state") });
          expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=not_allowed`);
        } finally {
          await prisma.userRole.create({ data: { userId: labA.ownerUserId, roleId: labA.ownerRoleId } });
        }
        expect(await prisma.driveConnection.count({ where: { laboratoryId: labA.laboratoryId } })).toBe(0);
      });

      it("connects, and only ever redirects to the configured GemlabOS address", async () => {
        const url = await startConnect(labA);
        const res = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .set("Host", "evil.example")
          .set("Referer", "https://evil.example/")
          .query({
            code: fake.issueCode(labA.account),
            state: url.searchParams.get("state"),
            redirect: "https://evil.example/",
            redirect_uri: "https://evil.example/",
            next: "//evil.example",
            returnTo: "https://evil.example/",
          });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=connected`);

        // Single use: the same state cannot connect a second time.
        const replay = await request(server())
          .get("/api/v1/drive-backup/oauth/callback")
          .query({ code: fake.issueCode({ sub: "attacker", email: "attacker@example.test" }), state: url.searchParams.get("state") });
        expect(replay.headers.location).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=error&reason=invalid_state`);
        const connection = await prisma.driveConnection.findUniqueOrThrow({ where: { laboratoryId: labA.laboratoryId } });
        expect(connection.googleAccountEmail).toBe(labA.account.email);
      });

      it("stores the refresh token encrypted, and never returns or logs it through the API", async () => {
        const connection = await prisma.driveConnection.findUniqueOrThrow({ where: { laboratoryId: labA.laboratoryId } });
        const stored = connection.encryptedRefreshToken as string;
        expect(stored.startsWith("v1:")).toBe(true);
        expect(stored).not.toContain("fake-refresh-");
        // Whatever is stored is not a token Google would accept as-is.
        expect(fake.isRefreshTokenKnown(stored)).toBe(false);

        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(status.body.connection).toEqual({
          status: "ACTIVE",
          googleAccountEmail: labA.account.email,
          connectedAt: expect.any(String),
          statusChangedAt: expect.any(String),
          folderUrl: null,
          lastError: null,
        });
        expect(status.body.canManage).toBe(true);
        const text = JSON.stringify(status.body);
        expect(text).not.toContain("fake-refresh-");
        expect(text).not.toContain(stored);
        expect(text).not.toMatch(/refresh|encrypted|rootFolderId/i);

        const audit = await prisma.auditLog.findFirstOrThrow({
          where: { laboratoryId: labA.laboratoryId, action: "driveBackup.connect" },
        });
        expect(JSON.stringify(audit)).not.toContain("fake-refresh-");
        expect(JSON.stringify(audit)).not.toContain(stored);
      });
    });

    describe("backing up (renderer not configured on this server)", () => {
      let auto: { id: string; certificateNumber: string };
      let manual: { id: string; certificateNumber: string };
      const manualNumber = `MAN-${runId}`.toUpperCase();

      it("backs up a certificate issued before Drive was connected, without anyone pressing a button", async () => {
        const before = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(before.body.summary).toMatchObject({ issued: 1, notBackedUp: 1 });

        // Not an exact count: a development database may hold another
        // laboratory (the seeded one) with work of its own.
        expect(await worker.runOnce()).toBeGreaterThanOrEqual(1);

        const row = await backupRow(issuedBeforeDrive.id);
        expect(row.status).toBe("DONE");
        expect(row.laboratoryId).toBe(labA.laboratoryId);
        const base = folderPath(labA, issuedBeforeDrive.certificateNumber);
        expect(fake.find(labA.account.sub, `${base}/${issuedBeforeDrive.certificateNumber}.json`)).toBeDefined();

        // Picked up once, not on every pass.
        expect(await worker.runOnce()).toBe(0);
      });

      it("never queues certificates of a laboratory that has no Drive connected", async () => {
        issuedByLabB = await issueCertificate(labB);
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await worker.runOnce()).toBe(0);
        expect(await prisma.certificateBackup.findUnique({ where: { certificateId: issuedByLabB.id } })).toBeNull();
      });

      it("queues a backup after issuing, without the issue request touching Google", async () => {
        const requestsBefore = fake.requests.length;
        auto = await issueCertificate(labA);
        const row = await waitForBackupRow(auto.id);
        expect(row.status).toBe("PENDING");
        expect(row.laboratoryId).toBe(labA.laboratoryId);
        expect(fake.requests.length).toBe(requestsBefore);
      });

      it("writes the certificate's folder: raw JSON, QR image and the original photo", async () => {
        expect(await worker.runOnce()).toBe(1);

        const base = folderPath(labA, auto.certificateNumber);
        const earlier = folderPath(labA, issuedBeforeDrive.certificateNumber);
        expect(fake.paths(labA.account.sub).filter((entry) => !entry.startsWith(earlier))).toEqual([
          `GemLab Certificates — ${labA.name}`,
          `GemLab Certificates — ${labA.name}/${year}`,
          base,
          `${base}/${auto.certificateNumber} - QR.png`,
          `${base}/${auto.certificateNumber}.json`,
          `${base}/photos`,
          `${base}/photos/stone a.png`,
        ]);

        // The photo is the original upload, byte for byte.
        const photo = fake.find(labA.account.sub, `${base}/photos/stone a.png`);
        expect(photo?.content?.equals(labA.photo)).toBe(true);
        expect(photo?.mimeType).toBe("image/png");

        // The QR image is a PNG.
        const qr = fake.find(labA.account.sub, `${base}/${auto.certificateNumber} - QR.png`);
        expect(qr?.content?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
      });

      it("writes a complete, versioned raw record with checksums and nothing secret", async () => {
        const record = readJson(labA, auto.certificateNumber);
        const certificate = await prisma.certificate.findUniqueOrThrow({
          where: { id: auto.id },
          include: { qrIdentifier: true },
        });

        expect(record.schemaVersion).toBe(1);
        expect(record.laboratory).toMatchObject({ id: labA.laboratoryId, name: labA.name, slug: labA.slug });
        expect(record.certificate).toMatchObject({
          id: auto.id,
          certificateNumber: auto.certificateNumber,
          type: "GEMSTONE_IDENTIFICATION",
          status: "ISSUED",
          issuedAt: certificate.issuedAt?.toISOString(),
        });
        expect(record.certificate.statusHistory.map((entry: { status: string }) => entry.status)).toEqual(["DRAFT", "ISSUED"]);
        expect(record.verification.qrToken).toBe(certificate.qrIdentifier?.qrCode);
        expect(record.verification.qrUrl).toContain(`/qr/${certificate.qrIdentifier?.qrCode}`);
        expect(record.verification.url).toContain(auto.certificateNumber);
        expect(record.data).toMatchObject({ species: "Corundum", variety: "Blue Sapphire", weightCarats: 2.31 });
        expect(record.subject).toMatchObject({ kind: "GEMSTONE", species: "Corundum" });

        expect(record.files.photos).toHaveLength(1);
        expect(record.files.photos[0]).toMatchObject({
          path: "photos/stone a.png",
          originalFilename: "stone a.png",
          sizeBytes: labA.photo.length,
          sha256: sha256(labA.photo),
        });
        const qr = fake.find(labA.account.sub, `${folderPath(labA, auto.certificateNumber)}/${auto.certificateNumber} - QR.png`);
        expect(record.files.qrImage.sha256).toBe(sha256(qr?.content as Buffer));
        expect(record.files.pdfs).toEqual([]);

        const text = JSON.stringify(record);
        for (const forbidden of ["storageKey", "e2e/", "passwordHash", "ipHash", "userAgent", "refresh", "X-Amz-", "Signature"]) {
          expect(text).not.toContain(forbidden);
        }
        // Nothing of the other laboratory.
        expect(text).not.toContain(labB.laboratoryId);
        expect(text).not.toContain(labB.name);
      });

      it("says plainly that the PDF copy is missing rather than skipping it silently", async () => {
        const row = await backupRow(auto.id);
        expect(row.status).toBe("DONE");
        expect(row.warning).toBe("PDF copy unavailable: renderer not configured");
        expect(row.lastBackedUpAt).not.toBeNull();
        expect(row.attempts).toBe(0);
        expect(readJson(labA, auto.certificateNumber).notes).toContain("PDF copy unavailable: renderer not configured");

        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.staffToken));
        expect(status.body.pdfUnavailableReason).toBe("renderer not configured");
        expect(status.body.summary).toMatchObject({ backedUp: 2, backedUpWithNote: 2, waiting: 0, failed: 0 });
        expect(status.body.connection.folderUrl).toMatch(/^https:\/\/drive\.google\.com\/drive\/folders\//);

        const list = await request(server()).get("/api/v1/drive-backup/certificates").set(auth(labA.staffToken));
        const entry = list.body.certificates.find((certificate: { id: string }) => certificate.id === auto.id);
        expect(entry.backup).toMatchObject({ status: "DONE", warning: "PDF copy unavailable: renderer not configured", fileCount: 3 });
        // Drive ids and checksums are internal bookkeeping, not API output.
        expect(JSON.stringify(list.body)).not.toMatch(/driveFileId|sha256|drivePhotosFolderId/);
      });

      it("names the folder and files after a manually entered certificate number", async () => {
        manual = await issueCertificate(labA, manualNumber);
        expect(manual.certificateNumber).toBe(manualNumber);
        await waitForBackupRow(manual.id);
        await worker.runOnce();
        const base = folderPath(labA, manualNumber);
        expect(fake.find(labA.account.sub, `${base}/${manualNumber}.json`)).toBeDefined();
        expect(fake.find(labA.account.sub, `${base}/${manualNumber} - QR.png`)).toBeDefined();
        expect(readJson(labA, manualNumber).certificate.certificateNumber).toBe(manualNumber);
      });

      it("updates in place on a re-run: same files, no duplicates, unchanged files untouched", async () => {
        const base = folderPath(labA, auto.certificateNumber);
        const before = new Map(fake.tree(labA.account.sub));
        const pathsBefore = fake.paths(labA.account.sub);
        const jsonBefore = before.get(`${base}/${auto.certificateNumber}.json`);
        const photoBefore = before.get(`${base}/photos/stone a.png`);
        const jsonVersionBefore = jsonBefore?.version ?? 0;

        const retry = await request(server())
          .post(`/api/v1/drive-backup/certificates/${auto.id}/retry`)
          .set(auth(labA.ownerToken));
        expect(retry.status).toBe(200);
        expect(retry.body.status).toBe("PENDING");
        await worker.runOnce();

        expect(fake.paths(labA.account.sub)).toEqual(pathsBefore);
        const after = fake.tree(labA.account.sub);
        const jsonAfter = after.get(`${base}/${auto.certificateNumber}.json`);
        const photoAfter = after.get(`${base}/photos/stone a.png`);
        // files.update on the same file id, not a new file.
        expect(jsonAfter?.id).toBe(jsonBefore?.id);
        expect(jsonAfter?.version).toBe(jsonVersionBefore + 1);
        // The photo has not changed, so it was not uploaded again.
        expect(photoAfter?.id).toBe(photoBefore?.id);
        expect(photoAfter?.version).toBe(1);
        expect((await backupRow(auto.id)).status).toBe("DONE");
      });

      it("rewrites the record when the certificate's status changes later", async () => {
        const base = folderPath(labA, auto.certificateNumber);
        const jsonBefore = fake.find(labA.account.sub, `${base}/${auto.certificateNumber}.json`);
        const idBefore = jsonBefore?.id;
        const versionBefore = jsonBefore?.version ?? 0;

        // No revoke endpoint exists yet; whatever changes the status later
        // (any code path) is picked up from the data itself.
        await prisma.certificate.update({ where: { id: auto.id }, data: { status: "REVOKED" } });
        expect(await worker.runOnce()).toBe(1);

        const jsonAfter = fake.find(labA.account.sub, `${base}/${auto.certificateNumber}.json`);
        expect(jsonAfter?.id).toBe(idBefore);
        expect(jsonAfter?.version).toBe(versionBefore + 1);
        const record = readJson(labA, auto.certificateNumber);
        expect(record.certificate.status).toBe("REVOKED");
        expect(record.certificate.statusHistory.map((entry: { status: string }) => entry.status)).toEqual([
          "DRAFT",
          "ISSUED",
          "REVOKED",
        ]);
        const row = await backupRow(auto.id);
        expect(row.status).toBe("DONE");
        expect(row.certificateStatus).toBe("REVOKED");

        // Nothing left to do on the next pass.
        expect(await worker.runOnce()).toBe(0);
      });

      it("recreates a certificate folder that was moved to the bin in Drive", async () => {
        const base = folderPath(labA, manualNumber);
        const oldFolder = fake.find(labA.account.sub, base);
        fake.trash(oldFolder?.id as string);
        expect(fake.find(labA.account.sub, base)).toBeUndefined();

        await request(server()).post(`/api/v1/drive-backup/certificates/${manual.id}/retry`).set(auth(labA.ownerToken)).expect(200);
        await worker.runOnce();

        const newFolder = fake.find(labA.account.sub, base);
        expect(newFolder).toBeDefined();
        expect(newFolder?.id).not.toBe(oldFolder?.id);
        expect(fake.find(labA.account.sub, `${base}/${manualNumber}.json`)).toBeDefined();
        expect(fake.find(labA.account.sub, `${base}/photos/stone a.png`)?.content?.equals(labA.photo)).toBe(true);
        expect((await backupRow(manual.id)).status).toBe("DONE");
      });

      it("queues a missing certificate straight away with 'Back up all missing'", async () => {
        // As if the server had stopped between issuing and queueing.
        const missed = await issueCertificate(labA);
        await waitForBackupRow(missed.id);
        await prisma.certificateBackup.delete({ where: { certificateId: missed.id } });
        const before = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(before.body.summary.notBackedUp).toBe(1);

        const res = await request(server()).post("/api/v1/drive-backup/backup-all").set(auth(labA.ownerToken));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ queued: 1 });
        expect(await worker.runOnce()).toBe(1);

        const after = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(after.body.summary).toMatchObject({ issued: 4, backedUp: 4, notBackedUp: 0, waiting: 0, failed: 0 });

        // Nothing is missing any more, so nothing is queued again.
        const again = await request(server()).post("/api/v1/drive-backup/backup-all").set(auth(labA.ownerToken));
        expect(again.body).toEqual({ queued: 0 });
      });
    });

    describe("failures", () => {
      it("backs off after a Google outage (5xx) and succeeds when it is due again", async () => {
        const issued = await issueCertificate(labA);
        await waitForBackupRow(issued.id);
        fake.failNext({ match: /^POST \/upload\/drive\/v3\/files/, status: 503, times: 50 });

        const startedAt = Date.now();
        await worker.runOnce();
        let row = await backupRow(issued.id);
        expect(row.status).toBe("FAILED");
        expect(row.attempts).toBe(1);
        expect(row.lastError).toMatch(/temporarily unavailable \(HTTP 503\)/);
        // First retry about a minute out.
        const delay = (row.nextAttemptAt as Date).getTime() - startedAt;
        expect(delay).toBeGreaterThan(50_000);
        expect(delay).toBeLessThan(90_000);

        // Not due yet: the worker leaves it alone.
        expect(await worker.runOnce()).toBe(0);

        // Due again, still failing: the delay grows.
        await prisma.certificateBackup.update({ where: { id: row.id }, data: { nextAttemptAt: new Date() } });
        await worker.runOnce();
        row = await backupRow(issued.id);
        expect(row.attempts).toBe(2);
        expect((row.nextAttemptAt as Date).getTime() - Date.now()).toBeGreaterThan(150_000);

        // Google is back.
        fake.clearFailures();
        await prisma.certificateBackup.update({ where: { id: row.id }, data: { nextAttemptAt: new Date() } });
        expect(await worker.runOnce()).toBe(1);
        row = await backupRow(issued.id);
        expect(row.status).toBe("DONE");
        expect(row.attempts).toBe(0);
        expect(row.lastError).toBeNull();
        // The interrupted attempt did not leave duplicates behind.
        const names = fake.paths(labA.account.sub).filter((entry) => entry.includes(`/${issued.certificateNumber}/`));
        expect(new Set(names).size).toBe(names.length);
        expect(names.filter((entry) => entry.endsWith(".json"))).toHaveLength(1);
      });

      it("gives a full Drive (403 quota) its own readable reason", async () => {
        const issued = await issueCertificate(labA);
        await waitForBackupRow(issued.id);
        fake.failNext({
          match: /^POST \/upload\/drive\/v3\/files/,
          status: 403,
          body: { error: { code: 403, message: "quota", errors: [{ domain: "global", reason: "storageQuotaExceeded" }] } },
          times: 50,
        });
        await worker.runOnce();
        const row = await backupRow(issued.id);
        expect(row.status).toBe("FAILED");
        expect(row.lastError).toMatch(/storage is full/i);
        expect(row.lastError).not.toMatch(/temporarily unavailable/);

        const list = await request(server()).get("/api/v1/drive-backup/certificates").set(auth(labA.staffToken));
        const entry = list.body.certificates.find((certificate: { id: string }) => certificate.id === issued.id);
        expect(entry.backup.lastError).toMatch(/storage is full/i);

        fake.clearFailures();
        await request(server()).post(`/api/v1/drive-backup/certificates/${issued.id}/retry`).set(auth(labA.ownerToken)).expect(200);
        await worker.runOnce();
        expect((await backupRow(issued.id)).status).toBe("DONE");
      });

      it("stops retrying by itself after a bounded number of attempts", async () => {
        const issued = await issueCertificate(labA);
        const row = await waitForBackupRow(issued.id);
        await prisma.certificateBackup.update({ where: { id: row.id }, data: { attempts: MAX_BACKUP_ATTEMPTS - 1 } });
        fake.failNext({ match: /^POST \/upload\/drive\/v3\/files/, status: 500, times: 50 });
        await worker.runOnce();
        const after = await backupRow(issued.id);
        expect(after.status).toBe("FAILED");
        expect(after.attempts).toBe(MAX_BACKUP_ATTEMPTS);
        expect(after.nextAttemptAt).toBeNull();
        expect(after.lastError).toMatch(/press Retry/);

        fake.clearFailures();
        // A person pressing Retry starts it again from zero.
        await request(server()).post(`/api/v1/drive-backup/certificates/${issued.id}/retry`).set(auth(labA.ownerToken)).expect(200);
        await worker.runOnce();
        expect((await backupRow(issued.id)).status).toBe("DONE");
      });

      it("takes back a backup left 'in progress' by a server that stopped", async () => {
        const issued = await issueCertificate(labA);
        const row = await waitForBackupRow(issued.id);
        await prisma.certificateBackup.update({
          where: { id: row.id },
          data: { status: "IN_PROGRESS", lockedAt: new Date(Date.now() - 20 * 60 * 1000), nextAttemptAt: null },
        });
        expect(await worker.runOnce()).toBe(1);
        expect((await backupRow(issued.id)).status).toBe("DONE");
      });

      it("does not let a Drive problem fail or hold up issuing", async () => {
        fake.failNext({ match: /.*/, status: 500, times: 1000 });
        try {
          const startedAt = Date.now();
          const issued = await issueCertificate(labA);
          expect(issued.certificateNumber).toBeTruthy();
          expect(Date.now() - startedAt).toBeLessThan(5000);
          await waitForBackupRow(issued.id);
        } finally {
          fake.clearFailures();
        }
        await prisma.certificateBackup.updateMany({
          where: { laboratoryId: labA.laboratoryId, status: { in: ["PENDING", "FAILED"] } },
          data: { nextAttemptAt: new Date() },
        });
        await worker.runOnce();
        expect(await prisma.certificateBackup.count({ where: { laboratoryId: labA.laboratoryId, status: { not: "DONE" } } })).toBe(0);
      });
    });

    describe("tenant isolation", () => {
      let certB: { id: string; certificateNumber: string };
      let certA: { id: string; certificateNumber: string };

      it("connects a second laboratory to its own Google account", async () => {
        expect(await connect(labB)).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=connected`);
        certB = await issueCertificate(labB);
        certA = await issueCertificate(labA);
        await waitForBackupRow(certB.id);
        await waitForBackupRow(certA.id);
        // The two just issued, plus laboratory B's earlier certificate.
        expect(await worker.runOnce()).toBe(3);
        const earlierB = await backupRow(issuedByLabB.id);
        expect(earlierB).toMatchObject({ status: "DONE", laboratoryId: labB.laboratoryId });
        expect((await backupRow(certB.id)).status).toBe("DONE");
        expect((await backupRow(certA.id)).status).toBe("DONE");
      });

      it("keeps each laboratory's files in its own Drive", async () => {
        const pathsA = fake.paths(labA.account.sub);
        const pathsB = fake.paths(labB.account.sub);
        expect(pathsB).toContain(`${folderPath(labB, certB.certificateNumber)}/${certB.certificateNumber}.json`);
        expect(pathsB.every((entry) => entry.startsWith(`GemLab Certificates — ${labB.name}`))).toBe(true);
        expect(pathsA.every((entry) => entry.startsWith(`GemLab Certificates — ${labA.name}`))).toBe(true);
        expect(pathsA.some((entry) => entry.includes(certB.certificateNumber))).toBe(false);
        expect(pathsB.some((entry) => entry.includes(certA.certificateNumber))).toBe(false);
        expect(fake.find(labB.account.sub, `${folderPath(labB, certB.certificateNumber)}/photos/stone b.png`)?.content?.equals(labB.photo)).toBe(true);
      });

      it("never presents one laboratory's Google token for another laboratory's files", async () => {
        // Every file and folder was created with a token of the account it lives in...
        for (const item of fake.items.values()) {
          expect(fake.accountOfAccessToken(item.createdWithToken)?.sub).toBe(item.accountSub);
        }
        // ...and every Drive request that names an item was made with that item's own account.
        let checked = 0;
        for (const entry of fake.requests) {
          const match = /^\/(?:upload\/)?drive\/v3\/files\/([^/]+)$/.exec(entry.path);
          const item = match ? fake.items.get(decodeURIComponent(match[1])) : undefined;
          if (item) {
            expect(entry.accountSub).toBe(item.accountSub);
            checked++;
          }
        }
        expect(checked).toBeGreaterThan(0);
        // Both accounts were really used.
        const used = new Set(fake.requests.map((entry) => entry.accountSub).filter(Boolean));
        expect(used).toEqual(new Set([labA.account.sub, labB.account.sub]));
        // No Drive request went out without a token that belongs to an account.
        expect(fake.requests.filter((entry) => /\/drive\/v3\//.test(entry.path) && !entry.accountSub)).toHaveLength(0);
      });

      it("cannot see, retry or use another laboratory's connection or backups", async () => {
        const listA = await request(server()).get("/api/v1/drive-backup/certificates").set(auth(labA.ownerToken));
        expect(listA.body.certificates.some((certificate: { id: string }) => certificate.id === certB.id)).toBe(false);
        expect(JSON.stringify(listA.body)).not.toContain(certB.certificateNumber);

        const statusA = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(statusA.body.connection.googleAccountEmail).toBe(labA.account.email);
        expect(JSON.stringify(statusA.body)).not.toContain(labB.account.email);

        const retry = await request(server())
          .post(`/api/v1/drive-backup/certificates/${certB.id}/retry`)
          .set(auth(labA.ownerToken));
        expect(retry.status).toBe(404);
        expect((await backupRow(certB.id)).status).toBe("DONE");
      });

      it("disconnecting one laboratory leaves the other connected", async () => {
        const res = await request(server()).delete("/api/v1/drive-backup/connection").set(auth(labB.ownerToken));
        expect(res.status).toBe(200);
        const statusA = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(statusA.body.connection.status).toBe("ACTIVE");
        const statusB = await request(server()).get("/api/v1/drive-backup/status").set(auth(labB.ownerToken));
        expect(statusB.body.connection).toBeNull();
      });
    });

    describe("reconnection and disconnect", () => {
      it("parks the laboratory's backups, without burning attempts, when Google says invalid_grant", async () => {
        const issued = await issueCertificate(labA);
        await waitForBackupRow(issued.id);

        // The owner removed GemLab's access in their Google account.
        fake.revokeAccess(labA.account.sub);
        await worker.runOnce();

        const row = await backupRow(issued.id);
        expect(row.status).toBe("NEEDS_RECONNECT");
        expect(row.attempts).toBe(0);
        expect(row.nextAttemptAt).toBeNull();

        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.staffToken));
        expect(status.body.connection.status).toBe("NEEDS_RECONNECT");
        expect(status.body.connection.lastError).toMatch(/reconnect/i);
        expect(status.body.summary.needsReconnect).toBe(1);

        // Parked rows are not attempted again, however often the worker runs.
        const requestsBefore = fake.requests.length;
        expect(await worker.runOnce()).toBe(0);
        expect(fake.requests.length).toBe(requestsBefore);

        // A certificate issued meanwhile is parked too, not lost and not failed.
        const later = await issueCertificate(labA);
        const laterRow = await waitForBackupRow(later.id);
        expect(laterRow.status).toBe("NEEDS_RECONNECT");

        const retry = await request(server())
          .post(`/api/v1/drive-backup/certificates/${issued.id}/retry`)
          .set(auth(labA.ownerToken));
        expect(retry.status).toBe(409);
        expect(retry.body.message).toMatch(/reconnect/i);
      });

      it("resumes by itself after reconnecting the same Google account, into the same folders", async () => {
        const rootBefore = fake.find(labA.account.sub, `GemLab Certificates — ${labA.name}`);
        expect(await connect(labA)).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=connected`);
        expect(await prisma.certificateBackup.count({ where: { laboratoryId: labA.laboratoryId, status: "NEEDS_RECONNECT" } })).toBe(0);
        expect(await worker.runOnce()).toBe(2);
        expect(await prisma.certificateBackup.count({ where: { laboratoryId: labA.laboratoryId, status: { not: "DONE" } } })).toBe(0);
        // Same root folder as before — no second "GemLab Certificates" folder.
        const roots = fake.paths(labA.account.sub).filter((entry) => !entry.includes("/"));
        expect(roots).toEqual([`GemLab Certificates — ${labA.name}`]);
        expect(fake.find(labA.account.sub, roots[0])?.id).toBe(rootBefore?.id);
      });

      it("disconnect revokes at Google, deletes the stored token and leaves the files in Drive", async () => {
        const before = await prisma.driveConnection.findUniqueOrThrow({ where: { laboratoryId: labA.laboratoryId } });
        expect(before.encryptedRefreshToken).not.toBeNull();
        const filesBefore = fake.paths(labA.account.sub);
        const revokesBefore = fake.revokeRequests.length;

        const res = await request(server()).delete("/api/v1/drive-backup/connection").set(auth(labA.ownerToken));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ disconnected: true, revokedAtGoogle: true });

        // Revoked at Google, with the token in the request body — never in a URL.
        expect(fake.revokeRequests.length).toBe(revokesBefore + 1);
        const revoke = fake.revokeRequests[fake.revokeRequests.length - 1];
        expect(revoke.inBody).toBe(true);
        expect(revoke.inQuery).toBe(false);
        expect(fake.isRefreshTokenKnown(revoke.token)).toBe(true);

        const after = await prisma.driveConnection.findUniqueOrThrow({ where: { laboratoryId: labA.laboratoryId } });
        expect(after.status).toBe("DISCONNECTED");
        expect(after.encryptedRefreshToken).toBeNull();

        // Files stay.
        expect(fake.paths(labA.account.sub)).toEqual(filesBefore);

        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(status.body.connection).toBeNull();
        const audit = await prisma.auditLog.findFirst({
          where: { laboratoryId: labA.laboratoryId, action: "driveBackup.disconnect" },
        });
        expect(audit).not.toBeNull();
      });

      it("after disconnecting, issuing still works and nothing is sent to Google", async () => {
        const requestsBefore = fake.requests.length;
        const issued = await issueCertificate(labA);
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await prisma.certificateBackup.findUnique({ where: { certificateId: issued.id } })).toBeNull();
        expect(await worker.runOnce()).toBe(0);
        expect(fake.requests.length).toBe(requestsBefore);

        const backupAll = await request(server()).post("/api/v1/drive-backup/backup-all").set(auth(labA.ownerToken));
        expect(backupAll.status).toBe(409);
        expect(backupAll.body.message).toMatch(/connect google drive/i);
      });

      it("starts a clean set of folders when a different Google account is connected", async () => {
        const otherAccount: FakeAccount = { sub: `sub-a2-${runId}`, email: `lab-a-new-${runId}@example.test` };
        expect(await connect(labA, otherAccount)).toBe(`${GEMLABOS_BASE_URL}/dashboard/backups?drive=connected`);
        // Includes the certificate issued while Drive was disconnected.
        await worker.runOnce();
        expect(await prisma.certificateBackup.count({ where: { laboratoryId: labA.laboratoryId, status: { not: "DONE" } } })).toBe(0);
        const issuedCount = await prisma.certificate.count({
          where: { laboratoryId: labA.laboratoryId, certificateNumber: { not: null } },
        });
        const jsonFiles = fake.paths(otherAccount.sub).filter((entry) => entry.endsWith(".json"));
        expect(jsonFiles).toHaveLength(issuedCount);
        // Used below by the render-token and PDF blocks.
        labA.account = otherAccount;
      });
    });

    // -------------------------------------------------------------------------
    describe("render token (the only key to the render-data endpoint)", () => {
      let issuedA: { id: string; certificateNumber: string };
      let issuedA2: { id: string; certificateNumber: string };
      let renderTokens: RenderTokenService;
      const renderPath = (id: string) => `/api/v1/render/certificates/${id}`;

      beforeAll(async () => {
        renderTokens = app.get(RenderTokenService);
        issuedA = await issueCertificate(labA);
        issuedA2 = await issueCertificate(labA);
      });

      it("rejects a request with no token", async () => {
        expect((await request(server()).get(renderPath(issuedA.id))).status).toBe(401);
      });

      it("rejects a forged or malformed token", async () => {
        for (const token of ["nonsense", "a.b", `${Buffer.from(JSON.stringify({ c: issuedA.id, l: labA.laboratoryId, exp: 9999999999 })).toString("base64url")}.AAAA`]) {
          const res = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", token);
          expect(res.status).toBe(401);
        }
      });

      it("rejects an expired token", async () => {
        const realNow = Date.now;
        let token: string;
        try {
          Date.now = () => realNow() - 61_000;
          token = renderTokens.mint(issuedA.id, labA.laboratoryId);
        } finally {
          Date.now = realNow;
        }
        const res = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", token);
        expect(res.status).toBe(401);
      });

      it("serves exactly the certificate the token names", async () => {
        const token = renderTokens.mint(issuedA.id, labA.laboratoryId);
        const res = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", token);
        expect(res.status).toBe(200);
        expect(res.body.certificate.id).toBe(issuedA.id);
        expect(res.body.certificate.certificateNumber).toBe(issuedA.certificateNumber);
        expect(res.body.certificate.qrIdentifier.qrCode).toBeTruthy();
        expect(res.body.laboratory).toMatchObject({ id: labA.laboratoryId, slug: labA.slug });
        expect(res.body.subject.photos).toHaveLength(1);
        expect(res.headers["cache-control"]).toBe("no-store");
        const text = JSON.stringify(res.body);
        expect(text).not.toMatch(/passwordHash|storageKey|encryptedRefreshToken/);
      });

      it("gives the PDF browser photo links on the private storage address, never the public one", async () => {
        // Production signs the Preview's links for STORAGE_PUBLIC_ENDPOINT,
        // which the PDF browser is not allowed to open.
        const publicLinks = jest
          .spyOn(storage, "getSignedDownloadUrl")
          .mockImplementation(async (key: string) => `https://public.example.test/${key}`);
        try {
          const token = renderTokens.mint(issuedA.id, labA.laboratoryId);
          const res = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", token);
          expect(res.status).toBe(200);
          const url = res.body.subject.photos[0].url as string;
          expect(new URL(url).origin).toBe(new URL(process.env.STORAGE_ENDPOINT as string).origin);
          const photo = await fetch(url);
          expect(Buffer.from(await photo.arrayBuffer()).equals(labA.photo)).toBe(true);
        } finally {
          publicLinks.mockRestore();
        }
      });

      it("cannot render certificate B with a token for certificate A", async () => {
        const token = renderTokens.mint(issuedA.id, labA.laboratoryId);
        const res = await request(server()).get(renderPath(issuedA2.id)).set("x-render-token", token);
        expect(res.status).toBe(404);
      });

      it("cannot reach a certificate through a token naming the wrong laboratory", async () => {
        // Even a correctly signed token finds nothing when its laboratory
        // does not own the certificate.
        const token = renderTokens.mint(issuedA.id, labB.laboratoryId);
        const res = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", token);
        expect(res.status).toBe(404);
      });

      it("does not render a draft", async () => {
        const draft = await request(server())
          .post("/api/v1/certificates")
          .set(auth(labA.ownerToken))
          .send({ type: "GEMSTONE_IDENTIFICATION", gemstoneId: labA.gemstoneId, data: { species: "Corundum" } });
        const token = renderTokens.mint(draft.body.id, labA.laboratoryId);
        const res = await request(server()).get(renderPath(draft.body.id)).set("x-render-token", token);
        expect(res.status).toBe(404);
      });

      it("is useless on staff endpoints, and a staff token is useless on the render endpoint", async () => {
        const token = renderTokens.mint(issuedA.id, labA.laboratoryId);
        for (const route of [
          `/api/v1/certificates/${issuedA.id}`,
          `/api/v1/certificates/${issuedA.id}/preview`,
          "/api/v1/certificates",
          "/api/v1/drive-backup/status",
        ]) {
          const asBearer = await request(server()).get(route).set(auth(token));
          expect(asBearer.status).toBe(401);
          const asHeader = await request(server()).get(route).set("x-render-token", token);
          expect(asHeader.status).toBe(401);
        }
        const staffOnRender = await request(server()).get(renderPath(issuedA.id)).set(auth(labA.ownerToken));
        expect(staffOnRender.status).toBe(401);
        const staffAsRenderToken = await request(server()).get(renderPath(issuedA.id)).set("x-render-token", labA.ownerToken);
        expect(staffAsRenderToken.status).toBe(401);
      });
    });

    // -------------------------------------------------------------------------
    const describePdf = CHROMIUM ? describe : describe.skip;
    if (!CHROMIUM) {
      // eslint-disable-next-line no-console
      console.warn("Drive backup e2e: no Chromium found — the PDF block is skipped. Set E2E_CHROMIUM_PATH to run it.");
    }

    describePdf("print-identical PDFs (headless Chromium + the GemlabOS render route)", () => {
      let gemlabos: ChildProcess | null = null;
      let gemlabosUrl: string;
      let issued: { id: string; certificateNumber: string };
      let gemlabosLog = "";

      async function waitForGemlabos(url: string, timeoutMs: number) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          try {
            const res = await fetch(`${url}/render/layouts`);
            if (res.ok) return;
          } catch {
            // not up yet
          }
          if (Date.now() > deadline) {
            throw new Error(`GemlabOS did not start at ${url}. Output:\n${gemlabosLog.slice(-2000)}`);
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }

      beforeAll(async () => {
        if (process.env.E2E_GEMLABOS_URL) {
          // An already running GemlabOS, started with
          // GEMLABOS_INTERNAL_API_BASE_URL=http://127.0.0.1:<E2E_API_PORT>/api/v1
          gemlabosUrl = process.env.E2E_GEMLABOS_URL.replace(/\/+$/, "");
        } else {
          gemlabosUrl = `http://127.0.0.1:${GEMLABOS_PORT}`;
          const cwd = path.resolve(__dirname, "../../gemlabos");
          gemlabos = spawn(process.execPath, [require.resolve("next/dist/bin/next", { paths: [cwd] }), "dev", "-p", String(GEMLABOS_PORT), "-H", "127.0.0.1"], {
            cwd,
            env: {
              ...process.env,
              NODE_ENV: "development",
              GEMLABOS_INTERNAL_API_BASE_URL: `http://127.0.0.1:${API_PORT}/api/v1`,
              NEXT_TELEMETRY_DISABLED: "1",
            },
            stdio: ["ignore", "pipe", "pipe"],
            detached: true,
          });
          gemlabos.stdout?.on("data", (chunk: Buffer) => (gemlabosLog += chunk.toString("utf8")));
          gemlabos.stderr?.on("data", (chunk: Buffer) => (gemlabosLog += chunk.toString("utf8")));
        }
        await waitForGemlabos(gemlabosUrl, 150_000);

        process.env.CHROMIUM_PATH = CHROMIUM as string;
        if (typeof process.getuid === "function" && process.getuid() === 0) {
          process.env.CHROMIUM_NO_SANDBOX = "true";
        }
        process.env.RENDER_BASE_URL = gemlabosUrl;
      }, 200_000);

      afterAll(async () => {
        delete process.env.RENDER_BASE_URL;
        delete process.env.CHROMIUM_PATH;
        delete process.env.CHROMIUM_NO_SANDBOX;
        if (gemlabos?.pid) {
          try {
            process.kill(-gemlabos.pid, "SIGTERM");
          } catch {
            // already gone
          }
        }
      });

      it("the render page is not reachable without a render token", async () => {
        const anyId = (await issueCertificate(labA)).id;
        const noToken = await fetch(`${gemlabosUrl}/render/certificates/${anyId}?layout=CERTIFICATE`);
        expect(noToken.status).toBe(404);
        // A staff session is not a way in either.
        const staff = await fetch(`${gemlabosUrl}/render/certificates/${anyId}?layout=CERTIFICATE`, {
          headers: { Authorization: `Bearer ${labA.ownerToken}`, "x-render-token": labA.ownerToken },
        });
        expect(staff.status).toBe(404);
        const body = await noToken.text();
        expect(body).not.toContain("Blue Sapphire");
      }, 120_000);

      it("the render page refuses an expired token and a token for another certificate", async () => {
        const renderTokens = app.get(RenderTokenService);
        const first = await issueCertificate(labA);
        const second = await issueCertificate(labA);

        const realNow = Date.now;
        let expired: string;
        try {
          Date.now = () => realNow() - 61_000;
          expired = renderTokens.mint(first.id, labA.laboratoryId);
        } finally {
          Date.now = realNow;
        }
        const expiredRes = await fetch(`${gemlabosUrl}/render/certificates/${first.id}?layout=CERTIFICATE`, {
          headers: { "x-render-token": expired },
        });
        expect(expiredRes.status).toBe(404);

        const tokenForFirst = renderTokens.mint(first.id, labA.laboratoryId);
        const crossRes = await fetch(`${gemlabosUrl}/render/certificates/${second.id}?layout=CERTIFICATE`, {
          headers: { "x-render-token": tokenForFirst },
        });
        expect(crossRes.status).toBe(404);

        const good = await fetch(`${gemlabosUrl}/render/certificates/${first.id}?layout=CERTIFICATE`, {
          headers: { "x-render-token": tokenForFirst },
        });
        expect(good.status).toBe(200);
        const html = await good.text();
        expect(html).toContain(first.certificateNumber);
        // An issued certificate is not a preview.
        expect(html).not.toMatch(/Preview — not issued|PREVIEW — NOT ISSUED/);
        // The token is not written into the page.
        expect(html).not.toContain(tokenForFirst);

        const unknownLayout = await fetch(`${gemlabosUrl}/render/certificates/${first.id}?layout=NOPE`, {
          headers: { "x-render-token": tokenForFirst },
        });
        expect(unknownLayout.status).toBe(404);
      }, 120_000);

      it("puts the laboratory's own signature on its certificate, inline, and never another laboratory's name or sheets", async () => {
        const renderTokens = app.get(RenderTokenService);
        // Synthetic 1x1 PNG, never a real signature.
        const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        );
        const inline = `data:image/png;base64,${png.toString("base64")}`;
        const renderHtml = async (tenant: Tenant, certificateId: string, layout: string) => {
          const res = await fetch(`${gemlabosUrl}/render/certificates/${certificateId}?layout=${layout}`, {
            headers: { "x-render-token": renderTokens.mint(certificateId, tenant.laboratoryId) },
          });
          expect(res.status).toBe(200);
          return res.text();
        };

        const upload = await request(server())
          .post("/api/v1/laboratory/signature")
          .set(auth(labA.ownerToken))
          .attach("file", png, { filename: "signature.png", contentType: "image/png" });
        expect(upload.status).toBe(201);

        const signed = await issueCertificate(labA);
        expect(await renderHtml(labA, signed.id, "CERTIFICATE")).toContain(inline);
        // The printed sheets of Gem Research Lab are its own: asked for by
        // name, another laboratory's certificate still does not come out on them.
        for (const layout of ["SAPPHIRE", "ADVANCED", "PVC_CARD", "TERMS"]) {
          const html = await renderHtml(labA, signed.id, layout);
          expect(html).not.toContain("data-render-layout");
          expect(html).not.toMatch(/Gem Research|G\.R\.L/i);
          expect(html).not.toContain(signed.certificateNumber);
        }

        // Another laboratory without a signature gets none, not Lab A's.
        const other = await issueCertificate(labB);
        expect(await renderHtml(labB, other.id, "CERTIFICATE")).not.toContain(inline);
      }, 180_000);

      it("uploads one PDF per printed layout, each a real PDF of the right paper size", async () => {
        issued = await issueCertificate(labA);
        await prisma.certificateBackup.updateMany({
          where: { laboratoryId: labA.laboratoryId, certificateId: { not: issued.id } },
          data: { status: "DONE", nextAttemptAt: null },
        });
        await waitForBackupRow(issued.id);
        await worker.runOnce();

        const row = await backupRow(issued.id);
        expect(row.lastError).toBeNull();
        expect(row.status).toBe("DONE");

        const base = folderPath(labA, issued.certificateNumber);
        const number = issued.certificateNumber;
        const pdfPaths = fake.paths(labA.account.sub).filter((entry) => entry.startsWith(`${base}/`) && entry.endsWith(".pdf"));
        // Only the plain certificate: this laboratory has no design of its
        // own yet, and the four other sheets are GRL's (the next test).
        expect(pdfPaths).toEqual([`${base}/${number} - Certificate.pdf`]);

        const item = fake.find(labA.account.sub, pdfPaths[0]);
        const content = item?.content as Buffer;
        expect(item?.mimeType).toBe("application/pdf");
        expect(content.subarray(0, 5).toString("latin1")).toBe("%PDF-");
        // Not a blank sheet: a rendered layout with fonts and images is tens of kilobytes.
        expect(content.length).toBeGreaterThan(20_000);
        const info = inspectPdf(content);
        expect(info.pages).toBe(1);
        expect(info.pageSizesMm[0].widthMm).toBeCloseTo(210, 0);
        expect(info.pageSizesMm[0].heightMm).toBeCloseTo(297, 0);
        expect(row.warning).toBeNull();

        // The raw record lists the PDFs with checksums of what was uploaded.
        const record = readJson(labA, number);
        expect(record.files.pdfs.map((entry: { layout: string }) => entry.layout)).toEqual(["CERTIFICATE"]);
        for (const entry of record.files.pdfs as Array<{ path: string; sha256: string }>) {
          expect(entry.sha256).toBe(sha256(fake.find(labA.account.sub, `${base}/${entry.path}`)?.content as Buffer));
        }

        const status = await request(server()).get("/api/v1/drive-backup/status").set(auth(labA.ownerToken));
        expect(status.body.pdfUnavailableReason).toBeNull();
      }, 240_000);

      it("archives a certificate in its laboratory's own design, true to size, instead of the plain one", async () => {
        const text = { font: "arimo", sizePt: 10, minSizePt: 6, bold: false, italic: false, color: "#17324d", align: "left", valign: "middle", lineHeight: 1.2, fit: "SHRINK", uppercase: false };
        const number = { id: "n", type: "field", field: "certificate.number", x: 20, y: 20, w: 80, h: 6, ...text, prefix: "", suffix: "", emptyText: "", dateFormat: "D MMMM YYYY", decimals: null };
        const style = await prisma.certificateStyle.create({
          data: {
            laboratoryId: labB.laboratoryId,
            name: "Harbour / Report",
            certificateType: "GEMSTONE_IDENTIFICATION",
            ownershipStatement: "fixture",
            ownershipConfirmedAt: new Date(),
            versions: {
              create: {
                laboratoryId: labB.laboratoryId,
                version: 1,
                status: "APPROVED",
                design: {
                  widthMm: 200,
                  heightMm: 120,
                  pages: [
                    { backgroundFileId: null, elements: [number, { id: "q", type: "qr", x: 170, y: 90, w: 20, h: 20 }] },
                    { backgroundFileId: null, elements: [{ ...number, id: "n2" }] },
                  ],
                },
              },
            },
          },
        });
        try {
          const own = await issueCertificate(labB);
          const renderer = app.get(CertificatePdfRenderer);
          const certificate = await prisma.certificate.findUniqueOrThrow({ where: { id: own.id } });
          const made = [];
          for (const layout of await renderer.layoutsFor(certificate)) {
            const rendered = await renderer.render(certificate, layout);
            if (rendered) made.push({ label: layout.fileLabel, ...rendered });
          }
          expect(made.map((entry) => entry.label)).toEqual(["Harbour / Report"]);
          expect(made[0].warning).toBeNull();
          expect(made[0].info.pages).toBe(2);
          for (const size of made[0].info.pageSizesMm) {
            expect(Math.abs(size.widthMm - 200)).toBeLessThan(0.5);
            expect(Math.abs(size.heightMm - 120)).toBeLessThan(0.5);
          }
        } finally {
          await prisma.certificateStyleUse.deleteMany({ where: { laboratoryId: labB.laboratoryId } });
          await prisma.certificateStyle.delete({ where: { id: style.id } });
        }
      }, 180_000);

      it("prints GRL's own four sheets, each on its own paper, for GRL", async () => {
        const slug = "gem-research-lab-ceylon";
        const seeded = await prisma.laboratory.findUnique({ where: { slug } });
        const grl =
          seeded ??
          (await prisma.laboratory.create({ data: { name: "Gem Research Laboratory", slug, country: "LK", timezone: "UTC" } }));
        const certificate = await prisma.certificate.create({
          data: {
            laboratoryId: grl.id,
            type: "GEMSTONE_IDENTIFICATION",
            status: "ISSUED",
            certificateNumber: `E2E-TERMS-${runId}`,
            issuedAt: new Date(),
            data: { species: "Corundum" },
            qrIdentifier: { create: { qrCode: `e2e-terms-${runId}` } },
          },
        });
        try {
          const renderer = app.get(CertificatePdfRenderer);
          const printed: Record<string, Array<[number, number]>> = {};
          for (const layout of await renderer.layoutsFor(certificate)) {
            const rendered = await renderer.render({ id: certificate.id, laboratoryId: grl.id }, layout);
            if (!rendered) continue;
            // An overflowing Sapphire Report is reported, not hidden (see above).
            if (layout.key !== "SAPPHIRE") expect(rendered.warning).toBeNull();
            expect(rendered.pdf.length).toBeGreaterThan(20_000);
            printed[layout.key] = rendered.info.pageSizesMm.map((size) => [Math.round(size.widthMm), Math.round(size.heightMm)]);
          }
          expect(printed.SAPPHIRE[0]).toEqual([210, 297]);
          expect({ ...printed, SAPPHIRE: null }).toEqual({
            SAPPHIRE: null,
            ADVANCED: [[99, 210]],
            PVC_CARD: [
              [86, 54],
              [86, 54],
            ],
            TERMS: [[297, 210]],
          });
        } finally {
          await prisma.certificate.delete({ where: { id: certificate.id } });
          if (!seeded) await prisma.laboratory.delete({ where: { id: grl.id } });
        }
      }, 180_000);

      it("updates the PDFs in place on a re-run instead of adding copies", async () => {
        const base = folderPath(labA, issued.certificateNumber);
        const before = new Map(Array.from(fake.tree(labA.account.sub)).filter(([entry]) => entry.startsWith(`${base}/`)));
        await request(server()).post(`/api/v1/drive-backup/certificates/${issued.id}/retry`).set(auth(labA.ownerToken)).expect(200);
        await worker.runOnce();
        const after = new Map(Array.from(fake.tree(labA.account.sub)).filter(([entry]) => entry.startsWith(`${base}/`)));
        expect(Array.from(after.keys()).sort()).toEqual(Array.from(before.keys()).sort());
        for (const [entry, item] of after) {
          expect(item.id).toBe(before.get(entry)?.id);
        }
      }, 240_000);

      it("still backs up the record, photo and QR when the PDF cannot be made, and says why", async () => {
        const later = await issueCertificate(labA);
        await waitForBackupRow(later.id);
        process.env.RENDER_BASE_URL = "http://127.0.0.1:9"; // nothing listens here
        try {
          await worker.runOnce();
        } finally {
          process.env.RENDER_BASE_URL = gemlabosUrl;
        }
        const row = await backupRow(later.id);
        expect(row.status).toBe("FAILED");
        expect(row.lastError).toMatch(/Could not create the PDF copy/);
        expect(row.nextAttemptAt).not.toBeNull();

        const base = folderPath(labA, later.certificateNumber);
        expect(fake.find(labA.account.sub, `${base}/${later.certificateNumber}.json`)).toBeDefined();
        expect(fake.find(labA.account.sub, `${base}/photos/stone a.png`)).toBeDefined();
        expect(readJson(labA, later.certificateNumber).notes.join(" ")).toMatch(/Could not create the PDF copy/);

        // Retried once the renderer is back: completes, no duplicates.
        await prisma.certificateBackup.update({ where: { id: row.id }, data: { nextAttemptAt: new Date() } });
        await worker.runOnce();
        expect((await backupRow(later.id)).status).toBe("DONE");
        const jsonFiles = fake.paths(labA.account.sub).filter((entry) => entry.startsWith(`${base}/`) && entry.endsWith(".json"));
        expect(jsonFiles).toHaveLength(1);
      }, 240_000);
    });
  });
});
