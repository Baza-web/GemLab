import { Injectable } from "@nestjs/common";
import { randomBytes } from "crypto";
import { DRIVE_OAUTH_SCOPES, DriveBackupConfig } from "./drive-backup.config";
import { classifyGoogleResponse, GoogleApiError, networkError } from "./google-errors";

export const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

/** Files at or below this size go up in one multipart request; larger
 * ones use a resumable session (Google's own guidance is 5 MB). */
const MULTIPART_MAX_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 180_000;

export interface OAuthTokenResult {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken?: string;
  idToken?: string;
  scope?: string;
}

export interface DriveFileMeta {
  id: string;
  trashed: boolean;
}

export interface DriveUploadInput {
  name: string;
  mimeType: string;
  content: Buffer;
}

/**
 * Thin, dependency-free client for the handful of Google endpoints the
 * backup needs: the OAuth 2.0 authorization-code flow (offline access)
 * and Drive v3 folder/file create + `files.update`. Plain `fetch`, hard
 * timeouts on every call, and every failure becomes a `GoogleApiError`
 * whose message never contains a token or a response body.
 *
 * The caller always passes the token to use. This class holds no
 * per-laboratory state at all, so it cannot mix laboratories up.
 */
@Injectable()
export class GoogleDriveClient {
  constructor(private readonly config: DriveBackupConfig) {}

  // --- OAuth ---------------------------------------------------------------

  buildAuthorizationUrl(state: string): string {
    const url = new URL(`${this.config.google.accountsBaseUrl}/o/oauth2/v2/auth`);
    url.searchParams.set("client_id", this.config.clientId);
    url.searchParams.set("redirect_uri", this.config.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", DRIVE_OAUTH_SCOPES.join(" "));
    // offline + consent: Google only returns a refresh token when the user
    // is actually shown the consent screen.
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "false");
    url.searchParams.set("state", state);
    return url.toString();
  }

  exchangeAuthorizationCode(code: string): Promise<OAuthTokenResult> {
    return this.tokenRequest(
      {
        grant_type: "authorization_code",
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: this.config.redirectUri,
      },
      "exchange authorization code",
    );
  }

  refreshAccessToken(refreshToken: string): Promise<OAuthTokenResult> {
    return this.tokenRequest(
      {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      },
      "refresh access token",
    );
  }

  /** Best-effort by design: the caller ignores a failure (the stored
   * token is deleted either way). Sent in the POST body, never in the URL. */
  async revokeToken(token: string): Promise<void> {
    const response = await this.send(
      `${this.config.google.oauth2BaseUrl}/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
      },
      "revoke access",
      REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
      throw classifyGoogleResponse(response.status, await this.readJson(response), "revoke access");
    }
  }

  private async tokenRequest(form: Record<string, string>, what: string): Promise<OAuthTokenResult> {
    const response = await this.send(
      `${this.config.google.oauth2BaseUrl}/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(form).toString(),
      },
      what,
      REQUEST_TIMEOUT_MS,
    );
    const body = (await this.readJson(response)) as Record<string, unknown> | undefined;
    if (!response.ok) {
      throw classifyGoogleResponse(response.status, body, what);
    }
    if (!body || typeof body.access_token !== "string" || !body.access_token) {
      throw new GoogleApiError("UNEXPECTED", `Google returned an unexpected response (${what}).`, response.status);
    }
    return {
      accessToken: body.access_token,
      expiresInSeconds: typeof body.expires_in === "number" ? body.expires_in : 3600,
      refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : undefined,
      idToken: typeof body.id_token === "string" ? body.id_token : undefined,
      scope: typeof body.scope === "string" ? body.scope : undefined,
    };
  }

  // --- Drive ---------------------------------------------------------------

  /** Returns null when Google says the item does not exist (404) — with
   * the `drive.file` scope that is also the answer for anything this
   * grant did not create. */
  async getFileMeta(accessToken: string, fileId: string): Promise<DriveFileMeta | null> {
    const response = await this.send(
      `${this.config.google.apisBaseUrl}/drive/v3/files/${encodeURIComponent(fileId)}?fields=id%2Ctrashed`,
      { method: "GET", headers: this.authHeaders(accessToken) },
      "look up item",
      REQUEST_TIMEOUT_MS,
    );
    if (response.status === 404) {
      return null;
    }
    const body = (await this.readJson(response)) as Record<string, unknown> | undefined;
    if (!response.ok) {
      throw classifyGoogleResponse(response.status, body, "look up item");
    }
    return { id: String(body?.id ?? fileId), trashed: body?.trashed === true };
  }

  async createFolder(accessToken: string, name: string, parentId?: string): Promise<string> {
    const response = await this.send(
      `${this.config.google.apisBaseUrl}/drive/v3/files?fields=id`,
      {
        method: "POST",
        headers: { ...this.authHeaders(accessToken), "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify({
          name,
          mimeType: DRIVE_FOLDER_MIME_TYPE,
          ...(parentId ? { parents: [parentId] } : {}),
        }),
      },
      "create folder",
      REQUEST_TIMEOUT_MS,
    );
    return this.expectId(response, "create folder");
  }

  /** `files.create` with content, inside `parentId`. Returns the new id. */
  async createFile(accessToken: string, parentId: string, file: DriveUploadInput): Promise<string> {
    const metadata = { name: file.name, parents: [parentId], mimeType: file.mimeType };
    const result = await this.upload(accessToken, "POST", "/upload/drive/v3/files", metadata, file, "upload file");
    return result.id;
  }

  /** `files.update`: replaces the content (and name) of an existing file
   * in place — same id, no duplicate. Throws NOT_FOUND when the file is
   * gone; reports `trashed` so the caller can decide to start a new one. */
  async updateFile(accessToken: string, fileId: string, file: DriveUploadInput): Promise<DriveFileMeta> {
    const metadata = { name: file.name, mimeType: file.mimeType };
    return this.upload(
      accessToken,
      "PATCH",
      `/upload/drive/v3/files/${encodeURIComponent(fileId)}`,
      metadata,
      file,
      "update file",
    );
  }

  private async upload(
    accessToken: string,
    method: "POST" | "PATCH",
    path: string,
    metadata: Record<string, unknown>,
    file: DriveUploadInput,
    what: string,
  ): Promise<DriveFileMeta> {
    const base = `${this.config.google.apisBaseUrl}${path}`;

    if (file.content.length <= MULTIPART_MAX_BYTES) {
      const boundary = `gemlab-${randomBytes(12).toString("hex")}`;
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
            `--${boundary}\r\nContent-Type: ${file.mimeType}\r\n\r\n`,
          "utf8",
        ),
        file.content,
        Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
      ]);
      const response = await this.send(
        `${base}?uploadType=multipart&fields=id%2Ctrashed`,
        {
          method,
          headers: {
            ...this.authHeaders(accessToken),
            "Content-Type": `multipart/related; boundary=${boundary}`,
            "Content-Length": String(body.length),
          },
          body,
        },
        what,
        UPLOAD_TIMEOUT_MS,
      );
      return this.expectMeta(response, what);
    }

    // Resumable: open a session with the metadata, then send the bytes to
    // the session URL Google returns.
    const start = await this.send(
      `${base}?uploadType=resumable&fields=id%2Ctrashed`,
      {
        method,
        headers: {
          ...this.authHeaders(accessToken),
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": file.mimeType,
          "X-Upload-Content-Length": String(file.content.length),
        },
        body: JSON.stringify(metadata),
      },
      what,
      REQUEST_TIMEOUT_MS,
    );
    if (!start.ok) {
      throw classifyGoogleResponse(start.status, await this.readJson(start), what);
    }
    const sessionUrl = start.headers.get("location");
    // The session URL is only ever followed when it points back at the
    // configured Google API origin.
    if (!sessionUrl || new URL(sessionUrl).origin !== new URL(this.config.google.apisBaseUrl).origin) {
      throw new GoogleApiError("UNEXPECTED", `Google returned an unexpected upload session (${what}).`, start.status);
    }
    const response = await this.send(
      sessionUrl,
      {
        method: "PUT",
        headers: {
          ...this.authHeaders(accessToken),
          "Content-Type": file.mimeType,
          "Content-Length": String(file.content.length),
        },
        body: file.content,
      },
      what,
      UPLOAD_TIMEOUT_MS,
    );
    return this.expectMeta(response, what);
  }

  // --- plumbing ------------------------------------------------------------

  private authHeaders(accessToken: string): Record<string, string> {
    return { Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  }

  private async expectId(response: Response, what: string): Promise<string> {
    return (await this.expectMeta(response, what)).id;
  }

  private async expectMeta(response: Response, what: string): Promise<DriveFileMeta> {
    const body = (await this.readJson(response)) as Record<string, unknown> | undefined;
    if (!response.ok) {
      throw classifyGoogleResponse(response.status, body, what);
    }
    if (!body || typeof body.id !== "string" || !body.id) {
      throw new GoogleApiError("UNEXPECTED", `Google Drive returned an unexpected response (${what}).`, response.status);
    }
    return { id: body.id, trashed: body.trashed === true };
  }

  private async readJson(response: Response): Promise<unknown> {
    try {
      const text = await response.text();
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  }

  /** `fetch` with a hard timeout. Any transport-level failure becomes a
   * NETWORK error whose message carries neither the URL nor the cause
   * (a fetch error's cause can include the full request URL). */
  private async send(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string | Buffer },
    what: string,
    timeoutMs: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : new Uint8Array(init.body),
        signal: controller.signal,
        redirect: "error",
      });
    } catch {
      throw networkError(what, controller.signal.aborted);
    } finally {
      clearTimeout(timer);
    }
  }
}
