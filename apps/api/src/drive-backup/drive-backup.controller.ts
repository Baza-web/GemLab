import { Controller, Delete, Get, HttpCode, Param, Post, Query, Res, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CertificateBackupService } from "./certificate-backup.service";
import { DriveBackupConfig } from "./drive-backup.config";
import { DRIVE_BACKUP_MANAGE_PERMISSION, DRIVE_BACKUP_READ_PERMISSION } from "./drive-backup.constants";
import { DriveConnectionService, NOT_CONFIGURED_MESSAGE } from "./drive-connection.service";

interface RedirectableResponse {
  redirect(status: number, url: string): void;
  status(code: number): { type(contentType: string): { send(body: string): void } };
}

/**
 * Staff endpoints for the GemlabOS "Backups" page.
 *
 *  - Seeing status / the list:      `certificate:read`
 *    (anyone who may view certificates may see whether they are backed up)
 *  - Connect, disconnect, "Back up all missing", per-row "Retry":
 *                                    `driveBackup:manage` (Laboratory Owner)
 *
 * `laboratoryId` is always `user.laboratoryId` from the JWT. No handler
 * takes a laboratory id, a redirect target or a Google URL from the
 * request.
 */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("drive-backup")
export class DriveBackupController {
  constructor(
    private readonly connections: DriveConnectionService,
    private readonly backups: CertificateBackupService,
  ) {}

  @Get("status")
  @RequirePermission(DRIVE_BACKUP_READ_PERMISSION)
  status(@CurrentUser() user: TenantJwtPayload) {
    return this.backups.getStatus(user.laboratoryId, user.permissions ?? []);
  }

  @Get("certificates")
  @RequirePermission(DRIVE_BACKUP_READ_PERMISSION)
  certificates(@CurrentUser() user: TenantJwtPayload) {
    return this.backups.listCertificates(user.laboratoryId);
  }

  /** Step 1 of connecting: returns the Google consent URL to navigate to. */
  @Post("connect")
  @HttpCode(200)
  @RequirePermission(DRIVE_BACKUP_MANAGE_PERMISSION)
  connect(@CurrentUser() user: TenantJwtPayload) {
    return this.connections.startConnect(user.laboratoryId, user.sub);
  }

  @Delete("connection")
  @RequirePermission(DRIVE_BACKUP_MANAGE_PERMISSION)
  disconnect(@CurrentUser() user: TenantJwtPayload) {
    return this.connections.disconnect(user.laboratoryId, user.sub);
  }

  @Post("backup-all")
  @HttpCode(200)
  @RequirePermission(DRIVE_BACKUP_MANAGE_PERMISSION)
  backupAll(@CurrentUser() user: TenantJwtPayload) {
    return this.backups.backupAllMissing(user.laboratoryId);
  }

  @Post("certificates/:certificateId/retry")
  @HttpCode(200)
  @RequirePermission(DRIVE_BACKUP_MANAGE_PERMISSION)
  retry(@CurrentUser() user: TenantJwtPayload, @Param("certificateId") certificateId: string) {
    return this.backups.retry(user.laboratoryId, certificateId);
  }
}

/**
 * Step 2 of connecting: where Google sends the browser back. A top-level
 * browser navigation carries no staff bearer token, so this controller
 * has NO auth guard on purpose — the request is authenticated entirely by
 * the signed, single-use, laboratory-and-user-bound `state` it carries
 * (DriveConnectionService.handleCallback). It always answers with a
 * redirect to GEMLABOS_BASE_URL (environment) plus a fixed outcome code.
 */
@Controller("drive-backup/oauth")
export class DriveOAuthCallbackController {
  constructor(
    private readonly connections: DriveConnectionService,
    private readonly config: DriveBackupConfig,
  ) {}

  @Get("callback")
  async callback(
    @Query("code") code: unknown,
    @Query("state") state: unknown,
    @Query("error") error: unknown,
    @Res() response: RedirectableResponse,
  ): Promise<void> {
    if (!this.config.gemlabosBaseUrl) {
      // Nowhere safe to send the browser: say so rather than redirect to
      // anything derived from the request.
      response.status(503).type("text/plain").send(NOT_CONFIGURED_MESSAGE);
      return;
    }
    const target = await this.connections.handleCallback({ code, state, error });
    response.redirect(302, target);
  }
}
