import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { CertificateBackupStatus, DriveConnection, DriveConnectionStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { BackupQueueService } from "./backup-queue.service";
import { DriveBackupConfig } from "./drive-backup.config";
import {
  DRIVE_BACKUP_MANAGE_PERMISSION,
  DriveCallbackReason,
  OAUTH_STATE_TTL_SECONDS,
} from "./drive-backup.constants";
import { GoogleDriveClient } from "./google-drive.client";
import { GoogleApiError } from "./google-errors";
import { deriveSigningKey, signToken, SignedTokenClaims, verifyToken } from "./signed-token";
import { decryptSecret, encryptSecret, TokenCryptoError } from "./token-crypto";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const OAUTH_STATE_PURPOSE = "drive-oauth-state";

interface OAuthStateClaims extends SignedTokenClaims {
  /** Random nonce; only its SHA-256 is stored server-side. */
  n: string;
  /** Laboratory the flow was started for. */
  l: string;
  /** User who started it. */
  u: string;
}

/** What any endpoint may say about a connection. There is deliberately no
 * field here that could carry the refresh token, in any form. */
export interface DriveConnectionView {
  status: DriveConnectionStatus;
  googleAccountEmail: string;
  connectedAt: Date;
  statusChangedAt: Date;
  folderUrl: string | null;
  lastError: string | null;
}

/** Raised when a laboratory has no usable Google connection. Not a Google
 * error — nothing was sent to Google. */
export class DriveNotConnectedError extends Error {
  constructor() {
    super("Google Drive is not connected for this laboratory");
    this.name = "DriveNotConnectedError";
  }
}

export const NOT_CONFIGURED_MESSAGE = "Google Drive backup is not configured on this server.";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Reads `email`/`sub` out of the id_token Google returned to us directly
 * over TLS in the token response. Not signature-verified and not used for
 * any authorization decision — only to show which Google account is
 * connected and to notice a reconnect to a different account. */
function readIdToken(idToken: string | undefined): { email?: string; sub?: string } {
  if (!idToken) {
    return {};
  }
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      email?: unknown;
      sub?: unknown;
    };
    return {
      email: typeof payload.email === "string" ? payload.email.slice(0, 320) : undefined,
      sub: typeof payload.sub === "string" ? payload.sub.slice(0, 255) : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Owns the per-laboratory Google connection: the OAuth authorization-code
 * flow (offline access), the encrypted refresh token, short-lived access
 * tokens for the worker, and disconnect.
 *
 * Tenant scoping follows the rest of the codebase (docs/tenant-isolation.md):
 * every method takes the `laboratoryId` resolved from the caller's JWT, or
 * — for the OAuth callback, which a browser reaches with no JWT at all —
 * from the signed, single-use state that was minted for that laboratory
 * and user. Nothing here ever takes a laboratory id from a request body
 * or query string.
 */
@Injectable()
export class DriveConnectionService {
  private readonly logger = new Logger(DriveConnectionService.name);

  /** In-memory, per-process, per-laboratory access tokens. Keyed by
   * laboratory id and tied to the exact connection they were minted for;
   * never persisted. */
  private readonly accessTokens = new Map<string, { token: string; expiresAtMs: number; connectionKey: string }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: DriveBackupConfig,
    private readonly google: GoogleDriveClient,
    private readonly queue: BackupQueueService,
  ) {}

  // --- status ---------------------------------------------------------------

  async getConnectionView(laboratoryId: string): Promise<DriveConnectionView | null> {
    const connection = await this.prisma.driveConnection.findUnique({ where: { laboratoryId } });
    if (!connection || connection.status === DriveConnectionStatus.DISCONNECTED) {
      return null;
    }
    return this.toView(connection);
  }

  private toView(connection: DriveConnection): DriveConnectionView {
    return {
      status: connection.status,
      googleAccountEmail: connection.googleAccountEmail,
      connectedAt: connection.connectedAt,
      statusChangedAt: connection.statusChangedAt,
      folderUrl: connection.rootFolderId
        ? `https://drive.google.com/drive/folders/${encodeURIComponent(connection.rootFolderId)}`
        : null,
      lastError: connection.lastError,
    };
  }

  // --- connect: start ---------------------------------------------------------

  /**
   * Step 1, called by GemlabOS with the staff bearer token (the caller is
   * already authenticated and holds `driveBackup:manage`). Returns the
   * Google consent URL the browser should navigate to.
   *
   * GemlabOS authenticates with a bearer token kept in the browser, not a
   * cookie, so when Google later redirects the browser to the callback
   * there is no session on that request. The `state` therefore carries
   * the binding itself: it is signed (HMAC, key derived from
   * DRIVE_TOKEN_ENCRYPTION_KEY), expires in 10 minutes, names the
   * laboratory and the user, and its nonce is recorded here so the
   * callback can consume it exactly once.
   */
  async startConnect(laboratoryId: string, userId: string): Promise<{ authorizationUrl: string }> {
    this.assertConfigured();

    const nonce = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_SECONDS * 1000);

    await this.prisma.driveOAuthState.create({
      data: { nonceHash: sha256Hex(nonce), laboratoryId, userId, expiresAt },
    });

    const claims: OAuthStateClaims = {
      n: nonce,
      l: laboratoryId,
      u: userId,
      exp: Math.floor(expiresAt.getTime() / 1000),
    };
    const state = signToken(claims, this.stateKey(), OAUTH_STATE_PURPOSE);
    return { authorizationUrl: this.google.buildAuthorizationUrl(state) };
  }

  // --- connect: callback ------------------------------------------------------

  /**
   * Step 2, reached by the browser coming back from Google — no bearer
   * token, so everything is derived from the state. Returns the URL to
   * redirect to, which is always GEMLABOS_BASE_URL + a fixed path + one of
   * a fixed set of outcome codes; nothing from the request is ever echoed
   * into it.
   */
  async handleCallback(query: { code?: unknown; state?: unknown; error?: unknown }): Promise<string> {
    if (!this.config.isConfigured()) {
      return this.resultUrl("not_configured");
    }

    const binding = await this.consumeState(query.state);
    if (!binding) {
      return this.resultUrl("invalid_state");
    }
    const { laboratoryId, userId } = binding;

    if (typeof query.error === "string" && query.error) {
      // The user pressed "Cancel" on Google's consent screen (or Google
      // refused). The state is already consumed, so this link is dead too.
      return this.resultUrl("denied");
    }
    if (typeof query.code !== "string" || !query.code || query.code.length > 2048) {
      return this.resultUrl("invalid_state");
    }

    // The flow can take minutes. Re-check, against the database, that the
    // user who started it is still an active member of that laboratory and
    // still allowed to manage the connection.
    if (!(await this.userMayManage(laboratoryId, userId))) {
      return this.resultUrl("not_allowed");
    }

    let tokens;
    try {
      tokens = await this.google.exchangeAuthorizationCode(query.code);
    } catch (error) {
      this.logger.warn(`Drive connect: code exchange failed for laboratory ${laboratoryId}: ${this.describe(error)}`);
      return this.resultUrl("exchange_failed");
    }

    if (!tokens.refreshToken) {
      return this.resultUrl("no_refresh_token");
    }
    // Google lets the user untick individual scopes on the consent screen.
    // Without drive.file nothing can be written, so refuse (and hand the
    // grant back) rather than store a connection that can never work.
    if (tokens.scope !== undefined && !tokens.scope.split(/\s+/).includes(DRIVE_FILE_SCOPE)) {
      await this.google.revokeToken(tokens.refreshToken).catch(() => undefined);
      return this.resultUrl("scope_missing");
    }

    const identity = readIdToken(tokens.idToken);
    await this.storeConnection(laboratoryId, userId, {
      refreshToken: tokens.refreshToken,
      email: identity.email ?? "Google account",
      subject: identity.sub ?? null,
      scope: tokens.scope ?? "",
    });

    this.queue.kick();
    return this.resultUrl("connected");
  }

  /** Verifies the signature and expiry, then atomically marks the matching
   * server-side row consumed. Anything else — unsigned, expired, replayed,
   * or naming a laboratory/user other than the one it was minted for —
   * yields null. */
  private async consumeState(rawState: unknown): Promise<{ laboratoryId: string; userId: string } | null> {
    let claims: OAuthStateClaims;
    try {
      claims = verifyToken<OAuthStateClaims>(rawState, this.stateKey(), OAUTH_STATE_PURPOSE);
    } catch {
      return null;
    }
    if (typeof claims.n !== "string" || typeof claims.l !== "string" || typeof claims.u !== "string") {
      return null;
    }
    const consumed = await this.prisma.driveOAuthState.updateMany({
      where: {
        nonceHash: sha256Hex(claims.n),
        laboratoryId: claims.l,
        userId: claims.u,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });
    return consumed.count === 1 ? { laboratoryId: claims.l, userId: claims.u } : null;
  }

  private async userMayManage(laboratoryId: string, userId: string): Promise<boolean> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, laboratoryId, isActive: true },
      select: {
        userRoles: {
          select: { role: { select: { rolePermissions: { select: { permission: { select: { key: true } } } } } } },
        },
      },
    });
    if (!user) {
      return false;
    }
    return user.userRoles.some((userRole) =>
      userRole.role.rolePermissions.some(
        (rolePermission) => rolePermission.permission.key === DRIVE_BACKUP_MANAGE_PERMISSION,
      ),
    );
  }

  private async storeConnection(
    laboratoryId: string,
    userId: string,
    grant: { refreshToken: string; email: string; subject: string | null; scope: string },
  ): Promise<void> {
    const key = this.requireKey();
    const encryptedRefreshToken = encryptSecret(grant.refreshToken, key);
    const now = new Date();

    const previous = await this.prisma.driveConnection.findUnique({ where: { laboratoryId } });
    // Same Google account as before -> the folders and files this app
    // created there are still its own, keep pointing at them. A different
    // account (or one we cannot identify) -> the stored ids mean nothing
    // in the new Drive, so forget them and back everything up again there.
    const sameAccount = Boolean(previous && previous.googleAccountSubject && previous.googleAccountSubject === grant.subject);

    let previousTokenToRevoke: string | null = null;
    if (previous?.encryptedRefreshToken && !sameAccount) {
      try {
        previousTokenToRevoke = decryptSecret(previous.encryptedRefreshToken, key);
      } catch {
        previousTokenToRevoke = null;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const data = {
        status: DriveConnectionStatus.ACTIVE,
        googleAccountEmail: grant.email,
        googleAccountSubject: grant.subject,
        encryptedRefreshToken,
        grantedScopes: grant.scope,
        lastError: null,
        statusChangedAt: now,
        connectedByUserId: userId,
        connectedAt: now,
        ...(sameAccount ? {} : { rootFolderId: null, yearFolderIds: {} as Prisma.InputJsonValue }),
      };
      await tx.driveConnection.upsert({
        where: { laboratoryId },
        create: { laboratoryId, ...data },
        update: data,
      });

      if (sameAccount) {
        // Release whatever was parked waiting for this reconnect.
        await tx.certificateBackup.updateMany({
          where: { laboratoryId, status: CertificateBackupStatus.NEEDS_RECONNECT },
          data: { status: CertificateBackupStatus.PENDING, nextAttemptAt: now, lastError: null },
        });
      } else {
        await tx.certificateBackup.updateMany({
          where: { laboratoryId },
          data: {
            status: CertificateBackupStatus.PENDING,
            attempts: 0,
            nextAttemptAt: now,
            lockedAt: null,
            lastError: null,
            warning: null,
            driveFolderId: null,
            drivePhotosFolderId: null,
            files: [],
            certificateStatus: null,
            lastBackedUpAt: null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          laboratoryId,
          actorUserId: userId,
          action: "driveBackup.connect",
          entityType: "DriveConnection",
          entityId: laboratoryId,
          beforeData: previous
            ? { status: previous.status, googleAccountEmail: previous.googleAccountEmail }
            : Prisma.JsonNull,
          afterData: { status: DriveConnectionStatus.ACTIVE, googleAccountEmail: grant.email },
        },
      });
    });

    this.accessTokens.delete(laboratoryId);

    if (previousTokenToRevoke) {
      await this.google.revokeToken(previousTokenToRevoke).catch(() => undefined);
    }
  }

  // --- disconnect -------------------------------------------------------------

  /**
   * Best-effort revoke at Google, then delete the stored token. Files
   * already in the laboratory's Drive are left exactly where they are, and
   * so are the backup rows (they keep saying what was backed up and when).
   * Idempotent: disconnecting when nothing is connected is a no-op.
   */
  async disconnect(laboratoryId: string, userId: string): Promise<{ disconnected: boolean; revokedAtGoogle: boolean }> {
    const connection = await this.prisma.driveConnection.findUnique({ where: { laboratoryId } });
    if (!connection || connection.status === DriveConnectionStatus.DISCONNECTED) {
      return { disconnected: false, revokedAtGoogle: false };
    }

    let revokedAtGoogle = false;
    const key = this.config.tokenEncryptionKey;
    if (connection.encryptedRefreshToken && key) {
      try {
        await this.google.revokeToken(decryptSecret(connection.encryptedRefreshToken, key));
        revokedAtGoogle = true;
      } catch (error) {
        // Best-effort by design — the token is deleted below regardless.
        this.logger.warn(`Drive disconnect: revoke at Google did not succeed for laboratory ${laboratoryId}: ${this.describe(error)}`);
      }
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.driveConnection.update({
        where: { laboratoryId },
        data: {
          status: DriveConnectionStatus.DISCONNECTED,
          encryptedRefreshToken: null,
          lastError: null,
          statusChangedAt: now,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          laboratoryId,
          actorUserId: userId,
          action: "driveBackup.disconnect",
          entityType: "DriveConnection",
          entityId: laboratoryId,
          beforeData: { status: connection.status, googleAccountEmail: connection.googleAccountEmail },
          afterData: { status: DriveConnectionStatus.DISCONNECTED, revokedAtGoogle },
        },
      }),
    ]);
    this.accessTokens.delete(laboratoryId);
    return { disconnected: true, revokedAtGoogle };
  }

  // --- worker support -----------------------------------------------------------

  /** The laboratory's ACTIVE connection, or throws DriveNotConnectedError. */
  async getActiveConnection(laboratoryId: string): Promise<DriveConnection> {
    const connection = await this.prisma.driveConnection.findUnique({ where: { laboratoryId } });
    if (!connection || connection.status !== DriveConnectionStatus.ACTIVE || !connection.encryptedRefreshToken) {
      throw new DriveNotConnectedError();
    }
    return connection;
  }

  /**
   * A short-lived Google access token for THIS laboratory, minted from
   * THIS laboratory's own refresh token. The cache is keyed by laboratory
   * id and by the connection it was minted for, so one laboratory's token
   * is never handed out for another, and a reconnect/disconnect drops it.
   */
  async getAccessToken(laboratoryId: string, options: { forceRefresh?: boolean } = {}): Promise<string> {
    const connection = await this.getActiveConnection(laboratoryId);
    const connectionKey = `${connection.id}:${connection.connectedAt.getTime()}`;

    const cached = this.accessTokens.get(laboratoryId);
    if (
      !options.forceRefresh &&
      cached &&
      cached.connectionKey === connectionKey &&
      cached.expiresAtMs - 60_000 > Date.now()
    ) {
      return cached.token;
    }
    this.accessTokens.delete(laboratoryId);

    let refreshToken: string;
    try {
      refreshToken = decryptSecret(connection.encryptedRefreshToken as string, this.requireKey());
    } catch (error) {
      if (error instanceof TokenCryptoError) {
        // Typically: DRIVE_TOKEN_ENCRYPTION_KEY was changed. The stored
        // grant is unusable; only a reconnect can fix it.
        throw new GoogleApiError(
          "INVALID_GRANT",
          "The stored Google connection can no longer be read (the server's encryption key changed). Reconnect Google Drive.",
        );
      }
      throw error;
    }

    const result = await this.google.refreshAccessToken(refreshToken);
    this.accessTokens.set(laboratoryId, {
      token: result.accessToken,
      expiresAtMs: Date.now() + result.expiresInSeconds * 1000,
      connectionKey,
    });
    return result.accessToken;
  }

  /**
   * Google said `invalid_grant`: the owner revoked access (or it expired).
   * Marks the connection as needing reconnection and parks every one of
   * this laboratory's unfinished backups — without touching their attempt
   * counters, since nothing the worker can do will make them succeed.
   */
  async markNeedsReconnect(laboratoryId: string, message: string): Promise<void> {
    const now = new Date();
    this.accessTokens.delete(laboratoryId);
    await this.prisma.$transaction([
      this.prisma.driveConnection.updateMany({
        where: { laboratoryId, status: DriveConnectionStatus.ACTIVE },
        data: { status: DriveConnectionStatus.NEEDS_RECONNECT, lastError: message, statusChangedAt: now },
      }),
      this.prisma.certificateBackup.updateMany({
        where: {
          laboratoryId,
          OR: [
            { status: { in: [CertificateBackupStatus.PENDING, CertificateBackupStatus.IN_PROGRESS] } },
            { status: CertificateBackupStatus.FAILED, nextAttemptAt: { not: null } },
          ],
        },
        data: {
          status: CertificateBackupStatus.NEEDS_RECONNECT,
          lastError: message,
          nextAttemptAt: null,
          lockedAt: null,
        },
      }),
    ]);
  }

  /** Persists a folder id the worker just created (or forgot). Scoped by
   * laboratory id like every other write here. */
  async saveFolderIds(
    laboratoryId: string,
    update: { rootFolderId?: string | null; yearFolderIds?: Record<string, string> },
  ): Promise<void> {
    await this.prisma.driveConnection.updateMany({
      where: { laboratoryId },
      data: {
        ...(update.rootFolderId !== undefined ? { rootFolderId: update.rootFolderId } : {}),
        ...(update.yearFolderIds !== undefined ? { yearFolderIds: update.yearFolderIds } : {}),
      },
    });
  }

  /** Housekeeping, called by the worker: drop long-dead OAuth states. */
  async sweepExpiredStates(): Promise<void> {
    await this.prisma.driveOAuthState.deleteMany({
      where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    });
  }

  // --- helpers ------------------------------------------------------------------

  assertConfigured(): void {
    if (!this.config.isConfigured()) {
      throw new ServiceUnavailableException(NOT_CONFIGURED_MESSAGE);
    }
  }

  private requireKey(): Buffer {
    const key = this.config.tokenEncryptionKey;
    if (!key) {
      throw new ServiceUnavailableException(NOT_CONFIGURED_MESSAGE);
    }
    return key;
  }

  private stateKey(): Buffer {
    return deriveSigningKey(this.requireKey(), OAUTH_STATE_PURPOSE);
  }

  private resultUrl(outcome: "connected" | DriveCallbackReason): string {
    const base = `${this.config.gemlabosBaseUrl}/dashboard/backups`;
    return outcome === "connected" ? `${base}?drive=connected` : `${base}?drive=error&reason=${outcome}`;
  }

  /** Log-safe description of a failure: the sanitised Google message, or
   * just the error class name. Never the raw error (a fetch error can
   * carry request details). */
  private describe(error: unknown): string {
    if (error instanceof GoogleApiError) {
      return `${error.kind}: ${error.userMessage}`;
    }
    return error instanceof Error ? error.name : "unknown error";
  }
}
