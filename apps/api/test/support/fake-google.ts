import { randomBytes } from "crypto";
import { createServer, IncomingMessage, Server, ServerResponse } from "http";
import { AddressInfo } from "net";

/**
 * A small, in-repo stand-in for the parts of Google the Drive backup
 * talks to, so the feature can be exercised end to end without Google
 * credentials or network access (this sandbox has neither):
 *
 *   - OAuth 2.0: consent screen, authorization-code exchange, refresh,
 *     revoke (`/o/oauth2/v2/auth`, `/token`, `/revoke`);
 *   - Drive v3: folder create, `files.get`, multipart and resumable
 *     upload, `files.update` (`/drive/v3/files`, `/upload/drive/v3/files`);
 *   - error injection and a full request log for assertions.
 *
 * It models the one Drive behaviour the design leans on: with the
 * `drive.file` scope an app only sees what it created FOR THAT ACCOUNT —
 * an item belonging to another account answers 404, exactly as it would
 * to a foreign id. Tests use that to prove laboratory A's worker never
 * presents laboratory B's token.
 *
 * Test-only. It is not, and must never be, part of the running API.
 */
export interface FakeAccount {
  sub: string;
  email: string;
}

export interface FakeDriveItem {
  id: string;
  accountSub: string;
  name: string;
  mimeType: string;
  parents: string[];
  content: Buffer | null;
  trashed: boolean;
  deleted: boolean;
  /** 1 on create, +1 on every `files.update`. */
  version: number;
  createdWithToken: string;
}

export interface FakeRequestLogEntry {
  method: string;
  path: string;
  query: Record<string, string>;
  /** Account the presented access token belongs to, if any. */
  accountSub: string | null;
  accessToken: string | null;
  status: number;
}

export interface InjectedFailure {
  /** Matched against "<METHOD> <path>". */
  match: RegExp;
  status: number;
  body?: unknown;
  /** How many matching requests to fail (default 1). */
  times?: number;
  /** Only fail requests made with this account's token. */
  accountSub?: string;
}

interface TokenRequestRecord {
  grantType: string;
  clientId: string;
  clientSecretOk: boolean;
  status: number;
}


function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

/** Parses a `multipart/related` Drive upload body into its JSON metadata
 * part and its raw media part. */
export function parseMultipartRelated(
  body: Buffer,
  contentType: string,
): { metadata: Record<string, unknown>; mediaType: string; media: Buffer } {
  const boundaryMatch = /boundary=("?)([^";]+)\1/.exec(contentType);
  if (!boundaryMatch) {
    throw new Error("multipart body without a boundary");
  }
  const delimiter = Buffer.from(`--${boundaryMatch[2]}`);
  const parts: Buffer[] = [];
  let cursor = body.indexOf(delimiter);
  while (cursor !== -1) {
    const start = cursor + delimiter.length;
    const next = body.indexOf(delimiter, start);
    if (next === -1) break;
    // Strip the CRLF after the delimiter and the CRLF before the next one.
    parts.push(body.subarray(start + 2, next - 2));
    cursor = next;
  }
  if (parts.length !== 2) {
    throw new Error(`expected 2 multipart parts, got ${parts.length}`);
  }
  const split = (part: Buffer) => {
    const headerEnd = part.indexOf("\r\n\r\n");
    const headers = part.subarray(0, headerEnd).toString("utf8");
    return { headers, content: part.subarray(headerEnd + 4) };
  };
  const first = split(parts[0]);
  const second = split(parts[1]);
  const mediaType = /content-type:\s*([^\r\n]+)/i.exec(second.headers)?.[1]?.trim() ?? "application/octet-stream";
  return {
    metadata: JSON.parse(first.content.toString("utf8")) as Record<string, unknown>,
    mediaType,
    media: Buffer.from(second.content),
  };
}

export class FakeGoogle {
  readonly clientId = "fake-client-id.apps.googleusercontent.com";
  readonly clientSecret = "fake-client-secret-for-tests";

  /** Account the next consent/issued code is for. */
  nextAccount: FakeAccount = { sub: "fake-sub-1", email: "owner@example-lab.test" };
  /** When set, the token response omits the refresh token (what Google
   * does if the consent screen was skipped). */
  omitRefreshToken = false;
  /** When set, the token response reports this scope string instead of
   * the requested one (the user unticked a scope). */
  grantedScopeOverride: string | null = null;

  readonly items = new Map<string, FakeDriveItem>();
  readonly requests: FakeRequestLogEntry[] = [];
  readonly tokenRequests: TokenRequestRecord[] = [];
  readonly authorizationRequests: Array<Record<string, string>> = [];
  readonly revokeRequests: Array<{ token: string; inBody: boolean; inQuery: boolean }> = [];

  private server: Server | null = null;
  private baseUrl = "";
  private redirectUri = "";
  private readonly codes = new Map<string, { account: FakeAccount; scope: string; redirectUri: string }>();
  private readonly refreshTokens = new Map<string, { account: FakeAccount; scope: string; revoked: boolean }>();
  private readonly accessTokens = new Map<string, { account: FakeAccount; expired: boolean }>();
  private readonly resumableSessions = new Map<
    string,
    { accessToken: string; method: string; fileId: string | null; metadata: Record<string, unknown>; mediaType: string }
  >();
  private failures: InjectedFailure[] = [];
  private sequence = 0;

  get url(): string {
    return this.baseUrl;
  }

  /** `redirectUri` is the one "registered" redirect URI; any other is
   * refused, as Google would. */
  async start(options: { port?: number; redirectUri: string }): Promise<void> {
    this.redirectUri = options.redirectUri;
    this.server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) {
          response.writeHead(500, { "Content-Type": "application/json" });
        }
        response.end(JSON.stringify({ error: { code: 500, message: "fake google crashed" } }));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(options.port ?? 0, "127.0.0.1", resolve));
    const address = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  // --- controls used by tests ------------------------------------------------

  /** Mints an authorization code as if `account` had just pressed "Allow". */
  issueCode(account: FakeAccount = this.nextAccount, scope = "https://www.googleapis.com/auth/drive.file openid email"): string {
    const code = `fake-code-${randomBytes(12).toString("hex")}`;
    this.codes.set(code, { account, scope, redirectUri: this.redirectUri });
    return code;
  }

  failNext(failure: InjectedFailure): void {
    this.failures.push({ times: 1, ...failure });
  }

  clearFailures(): void {
    this.failures = [];
  }

  /** The owner removed the app's access in their Google account. */
  revokeAccess(accountSub: string): void {
    for (const grant of this.refreshTokens.values()) {
      if (grant.account.sub === accountSub) grant.revoked = true;
    }
    for (const token of this.accessTokens.values()) {
      if (token.account.sub === accountSub) token.expired = true;
    }
  }

  /** Makes every access token issued so far answer 401 (forces a refresh). */
  expireAccessTokens(): void {
    for (const token of this.accessTokens.values()) token.expired = true;
  }

  accountOfAccessToken(accessToken: string | null): FakeAccount | null {
    return accessToken ? this.accessTokens.get(accessToken)?.account ?? null : null;
  }

  isRefreshTokenKnown(token: string): boolean {
    return this.refreshTokens.has(token);
  }

  liveItems(accountSub: string): FakeDriveItem[] {
    return Array.from(this.items.values()).filter(
      (item) => item.accountSub === accountSub && !item.deleted && !this.isTrashed(item),
    );
  }

  /** Path -> item for everything alive in one account, e.g.
   * "GemLab Certificates — Lab/2026/GRL-2026-000001/GRL-2026-000001.json". */
  tree(accountSub: string): Map<string, FakeDriveItem> {
    const result = new Map<string, FakeDriveItem>();
    for (const item of this.liveItems(accountSub)) {
      result.set(this.pathOf(item), item);
    }
    return result;
  }

  paths(accountSub: string): string[] {
    return Array.from(this.tree(accountSub).keys()).sort();
  }

  find(accountSub: string, path: string): FakeDriveItem | undefined {
    return this.tree(accountSub).get(path);
  }

  trash(itemId: string): void {
    const item = this.items.get(itemId);
    if (item) item.trashed = true;
  }

  deleteForever(itemId: string): void {
    const item = this.items.get(itemId);
    if (item) item.deleted = true;
  }

  private pathOf(item: FakeDriveItem): string {
    const names = [item.name];
    let parent = item.parents[0] ? this.items.get(item.parents[0]) : undefined;
    while (parent) {
      names.unshift(parent.name);
      parent = parent.parents[0] ? this.items.get(parent.parents[0]) : undefined;
    }
    return names.join("/");
  }

  private isTrashed(item: FakeDriveItem): boolean {
    if (item.trashed) return true;
    const parent = item.parents[0] ? this.items.get(item.parents[0]) : undefined;
    return parent ? parent.deleted || this.isTrashed(parent) : false;
  }

  // --- HTTP ---------------------------------------------------------------------

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.baseUrl);
    const method = (request.method ?? "GET").toUpperCase();
    const path = url.pathname;
    const query = Object.fromEntries(url.searchParams.entries());
    const body = await readBody(request);

    const bearer = /^Bearer (.+)$/.exec(String(request.headers.authorization ?? ""))?.[1] ?? null;
    const tokenRecord = bearer ? this.accessTokens.get(bearer) : undefined;
    const logEntry: FakeRequestLogEntry = {
      method,
      path,
      query,
      accountSub: tokenRecord?.account.sub ?? null,
      accessToken: bearer,
      status: 0,
    };
    this.requests.push(logEntry);

    const send = (status: number, payload?: unknown, headers: Record<string, string> = {}) => {
      logEntry.status = status;
      const isString = typeof payload === "string";
      response.writeHead(status, {
        "Content-Type": isString ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
        ...headers,
      });
      response.end(payload === undefined ? "" : isString ? payload : JSON.stringify(payload));
    };
    const driveError = (status: number, reason: string, message: string) =>
      send(status, { error: { code: status, message, errors: [{ domain: "global", reason, message }] } });

    // Control surface for a standalone run (local UI walkthrough).
    if (path.startsWith("/__fake/")) {
      return this.handleControl(method, path, query, body, send);
    }

    const failure = this.failures.find(
      (candidate) =>
        candidate.match.test(`${method} ${path}`) &&
        (!candidate.accountSub || candidate.accountSub === tokenRecord?.account.sub),
    );
    if (failure) {
      failure.times = (failure.times ?? 1) - 1;
      if (failure.times <= 0) {
        this.failures = this.failures.filter((candidate) => candidate !== failure);
      }
      return send(failure.status, failure.body ?? { error: { code: failure.status, message: "injected failure" } });
    }

    // ---- OAuth ----
    if (method === "GET" && path === "/o/oauth2/v2/auth") {
      this.authorizationRequests.push(query);
      if (query.client_id !== this.clientId) return send(400, "<h1>Error 401: invalid_client</h1>");
      if (query.redirect_uri !== this.redirectUri) return send(400, "<h1>Error 400: redirect_uri_mismatch</h1>");
      if (query.response_type !== "code") return send(400, "<h1>Error 400: unsupported_response_type</h1>");
      const allow = new URL(`${this.baseUrl}/o/oauth2/v2/auth/decision`);
      allow.searchParams.set("state", query.state ?? "");
      allow.searchParams.set("scope", query.scope ?? "");
      const deny = new URL(allow.toString());
      allow.searchParams.set("decision", "allow");
      deny.searchParams.set("decision", "deny");
      return send(
        200,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in – Fake Google</title></head>
<body style="font-family:sans-serif;max-width:32rem;margin:4rem auto">
<h1>Fake Google consent screen</h1>
<p>Signed in as <strong id="account">${this.nextAccount.email}</strong>.</p>
<p>GemLab wants to: see, edit, create and delete only the specific Google Drive files it uses with this app.</p>
<p><a id="allow" href="${allow.toString()}">Allow</a> &nbsp; <a id="deny" href="${deny.toString()}">Cancel</a></p>
</body></html>`,
      );
    }
    if (method === "GET" && path === "/o/oauth2/v2/auth/decision") {
      const target = new URL(this.redirectUri);
      target.searchParams.set("state", query.state ?? "");
      if (query.decision === "allow") {
        target.searchParams.set("code", this.issueCode(this.nextAccount, this.grantedScopeOverride ?? query.scope));
        target.searchParams.set("scope", query.scope ?? "");
      } else {
        target.searchParams.set("error", "access_denied");
      }
      return send(302, "", { Location: target.toString() });
    }
    if (method === "POST" && path === "/token") {
      const form = new URLSearchParams(body.toString("utf8"));
      const record: TokenRequestRecord = {
        grantType: form.get("grant_type") ?? "",
        clientId: form.get("client_id") ?? "",
        clientSecretOk: form.get("client_secret") === this.clientSecret,
        status: 200,
      };
      this.tokenRequests.push(record);
      const fail = (status: number, error: string) => {
        record.status = status;
        return send(status, { error, error_description: `fake: ${error}` });
      };
      if (record.clientId !== this.clientId || !record.clientSecretOk) return fail(401, "invalid_client");

      if (record.grantType === "authorization_code") {
        const code = form.get("code") ?? "";
        const grant = this.codes.get(code);
        this.codes.delete(code); // single use
        if (!grant || form.get("redirect_uri") !== grant.redirectUri) return fail(400, "invalid_grant");
        const refreshToken = `fake-refresh-${randomBytes(16).toString("hex")}`;
        this.refreshTokens.set(refreshToken, { account: grant.account, scope: grant.scope, revoked: false });
        return send(200, {
          access_token: this.mintAccessToken(grant.account),
          expires_in: 3599,
          token_type: "Bearer",
          scope: this.grantedScopeOverride ?? grant.scope,
          id_token: this.idToken(grant.account),
          ...(this.omitRefreshToken ? {} : { refresh_token: refreshToken }),
        });
      }
      if (record.grantType === "refresh_token") {
        const grant = this.refreshTokens.get(form.get("refresh_token") ?? "");
        if (!grant || grant.revoked) return fail(400, "invalid_grant");
        return send(200, {
          access_token: this.mintAccessToken(grant.account),
          expires_in: 3599,
          token_type: "Bearer",
          scope: grant.scope,
        });
      }
      return fail(400, "unsupported_grant_type");
    }
    if (method === "POST" && path === "/revoke") {
      const form = new URLSearchParams(body.toString("utf8"));
      const token = form.get("token") ?? query.token ?? "";
      this.revokeRequests.push({ token, inBody: form.has("token"), inQuery: "token" in query });
      const grant = this.refreshTokens.get(token);
      if (!grant) return send(400, { error: "invalid_token" });
      this.revokeAccess(grant.account.sub);
      return send(200, {});
    }

    // ---- Drive (needs a live access token) ----
    const isDrive = path.startsWith("/drive/v3/") || path.startsWith("/upload/drive/v3/");
    if (!isDrive) {
      return send(404, { error: { code: 404, message: "not found" } });
    }
    if (!tokenRecord || tokenRecord.expired) {
      return driveError(401, "authError", "Invalid Credentials");
    }
    const account = tokenRecord.account;
    const visible = (id: string): FakeDriveItem | null => {
      const item = this.items.get(id);
      return item && !item.deleted && item.accountSub === account.sub ? item : null;
    };
    const describe = (item: FakeDriveItem) => ({ id: item.id, name: item.name, mimeType: item.mimeType, trashed: this.isTrashed(item) });

    const fileIdMatch = /^\/(?:upload\/)?drive\/v3\/files\/([^/]+)$/.exec(path);
    const fileId = fileIdMatch ? decodeURIComponent(fileIdMatch[1]) : null;
    const isUpload = path.startsWith("/upload/");

    if (!isUpload && method === "GET" && fileId) {
      const item = visible(fileId);
      return item ? send(200, describe(item)) : driveError(404, "notFound", `File not found: ${fileId}.`);
    }

    if (!isUpload && method === "POST" && path === "/drive/v3/files") {
      const metadata = JSON.parse(body.toString("utf8") || "{}") as Record<string, unknown>;
      const created = this.createItem(account, bearer!, metadata, null, visible);
      return created ? send(200, describe(created)) : driveError(404, "notFound", "File not found: parent.");
    }

    if (isUpload && query.uploadType === "multipart" && (method === "POST" || method === "PATCH")) {
      const parsed = parseMultipartRelated(body, String(request.headers["content-type"] ?? ""));
      return this.applyUpload(method, fileId, account, bearer!, parsed.metadata, parsed.mediaType, parsed.media, visible, send, driveError, describe);
    }

    if (isUpload && query.uploadType === "resumable" && !query.upload_id && (method === "POST" || method === "PATCH")) {
      if (method === "PATCH" && !visible(fileId ?? "")) {
        return driveError(404, "notFound", `File not found: ${fileId}.`);
      }
      const uploadId = `fake-upload-${++this.sequence}-${randomBytes(6).toString("hex")}`;
      this.resumableSessions.set(uploadId, {
        accessToken: bearer!,
        method,
        fileId,
        metadata: JSON.parse(body.toString("utf8") || "{}") as Record<string, unknown>,
        mediaType: String(request.headers["x-upload-content-type"] ?? "application/octet-stream"),
      });
      return send(200, "", {
        Location: `${this.baseUrl}/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}`,
      });
    }

    if (isUpload && query.uploadType === "resumable" && query.upload_id && method === "PUT") {
      const session = this.resumableSessions.get(query.upload_id);
      this.resumableSessions.delete(query.upload_id);
      if (!session || session.accessToken !== bearer) {
        return driveError(404, "notFound", "Upload session not found.");
      }
      return this.applyUpload(session.method, session.fileId, account, bearer!, session.metadata, session.mediaType, body, visible, send, driveError, describe);
    }

    return driveError(404, "notFound", "Unknown Drive endpoint.");
  }

  private applyUpload(
    method: string,
    fileId: string | null,
    account: FakeAccount,
    accessToken: string,
    metadata: Record<string, unknown>,
    mediaType: string,
    media: Buffer,
    visible: (id: string) => FakeDriveItem | null,
    send: (status: number, payload?: unknown) => void,
    driveError: (status: number, reason: string, message: string) => void,
    describe: (item: FakeDriveItem) => unknown,
  ): void {
    if (method === "PATCH") {
      const item = fileId ? visible(fileId) : null;
      if (!item) return driveError(404, "notFound", `File not found: ${fileId}.`);
      if (typeof metadata.name === "string") item.name = metadata.name;
      item.mimeType = mediaType;
      item.content = Buffer.from(media);
      item.version += 1;
      return send(200, describe(item));
    }
    const created = this.createItem(account, accessToken, { ...metadata, mimeType: mediaType }, media, visible);
    return created ? send(200, describe(created)) : driveError(404, "notFound", "File not found: parent.");
  }

  private createItem(
    account: FakeAccount,
    accessToken: string,
    metadata: Record<string, unknown>,
    content: Buffer | null,
    visible: (id: string) => FakeDriveItem | null,
  ): FakeDriveItem | null {
    const parents = Array.isArray(metadata.parents) ? (metadata.parents as unknown[]).map(String) : [];
    // A parent that belongs to another account is as invisible as one that
    // does not exist.
    if (parents.some((parent) => !visible(parent))) {
      return null;
    }
    const item: FakeDriveItem = {
      id: `fake-item-${++this.sequence}-${randomBytes(6).toString("hex")}`,
      accountSub: account.sub,
      name: String(metadata.name ?? "Untitled"),
      mimeType: String(metadata.mimeType ?? "application/octet-stream"),
      parents,
      content: content ? Buffer.from(content) : null,
      trashed: false,
      deleted: false,
      version: 1,
      createdWithToken: accessToken,
    };
    this.items.set(item.id, item);
    return item;
  }

  private mintAccessToken(account: FakeAccount): string {
    const token = `fake-access-${account.sub}-${randomBytes(12).toString("hex")}`;
    this.accessTokens.set(token, { account, expired: false });
    return token;
  }

  private idToken(account: FakeAccount): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${encode({ alg: "none" })}.${encode({ iss: "fake-google", sub: account.sub, email: account.email, email_verified: true })}.`;
  }

  // --- control endpoints (standalone run only) -------------------------------

  private handleControl(
    method: string,
    path: string,
    query: Record<string, string>,
    body: Buffer,
    send: (status: number, payload?: unknown, headers?: Record<string, string>) => void,
  ): void {
    if (method === "GET" && path === "/__fake/tree") {
      const accounts = new Set(Array.from(this.items.values()).map((item) => item.accountSub));
      const result: Record<string, Array<{ path: string; id: string; size: number | null; version: number; mimeType: string }>> = {};
      for (const sub of accounts) {
        result[sub] = Array.from(this.tree(sub).entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([itemPath, item]) => ({
            path: itemPath,
            id: item.id,
            size: item.content ? item.content.length : null,
            version: item.version,
            mimeType: item.mimeType,
          }));
      }
      return send(200, result);
    }
    if (method === "GET" && path === "/__fake/file") {
      const item = this.items.get(query.id ?? "");
      if (!item || !item.content) return send(404, { error: "no such file" });
      return send(200, { base64: item.content.toString("base64"), name: item.name, mimeType: item.mimeType });
    }
    if (method === "POST" && path === "/__fake/account") {
      const next = JSON.parse(body.toString("utf8") || "{}") as Partial<FakeAccount>;
      if (next.sub && next.email) this.nextAccount = { sub: next.sub, email: next.email };
      return send(200, this.nextAccount);
    }
    if (method === "POST" && path === "/__fake/fail") {
      const spec = JSON.parse(body.toString("utf8") || "{}") as { match: string; status: number; body?: unknown; times?: number };
      this.failNext({ match: new RegExp(spec.match), status: spec.status, body: spec.body, times: spec.times });
      return send(200, { ok: true });
    }
    if (method === "POST" && path === "/__fake/clear-failures") {
      this.clearFailures();
      return send(200, { ok: true });
    }
    if (method === "POST" && path === "/__fake/revoke") {
      this.revokeAccess(query.sub ?? this.nextAccount.sub);
      return send(200, { ok: true });
    }
    return send(404, { error: "unknown control endpoint" });
  }
}
