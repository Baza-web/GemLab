import {
  Controller,
  Delete,
  Get,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { LaboratorySignatureService } from "./laboratory-signature.service";
import { LaboratoryService } from "./laboratory.service";

const MAX_SIGNATURE_UPLOAD_BYTES = 500 * 1024; // 500 KB — matches LaboratorySignatureService's limit;
// set here too so an oversized upload is rejected by multer before it's
// even buffered into memory.

/** Tenant-facing — any authenticated tenant user (no specific permission
 * required, see LaboratoryService.findPublicProfile). Kept as a separate
 * controller from LaboratoryController, which is platform/Super-Admin-only
 * and must never accept a tenant token. */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("laboratory")
export class LaboratoryProfileController {
  constructor(
    private readonly laboratoryService: LaboratoryService,
    private readonly signatureService: LaboratorySignatureService,
  ) {}

  @Get("me")
  findMe(@CurrentUser() user: TenantJwtPayload) {
    return this.laboratoryService.findPublicProfile(user.laboratoryId);
  }

  @Get("signature")
  @RequirePermission("laboratory:update")
  async getSignature(@CurrentUser() user: TenantJwtPayload) {
    // Wrapped in an object rather than returned bare — Nest's Express
    // adapter sends a bare `null`/`undefined` handler return as an empty
    // response body, not the JSON literal `null`, which a plain client
    // (or a GET request with no signature yet) can't distinguish from a
    // network/parsing failure.
    return { signature: await this.signatureService.get(user.laboratoryId) };
  }

  @Post("signature")
  @RequirePermission("laboratory:update")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: MAX_SIGNATURE_UPLOAD_BYTES },
    }),
  )
  uploadSignature(@CurrentUser() user: TenantJwtPayload, @UploadedFile() file: Express.Multer.File) {
    return this.signatureService.upload(user.laboratoryId, user.sub, file);
  }

  @Delete("signature")
  @RequirePermission("laboratory:update")
  removeSignature(@CurrentUser() user: TenantJwtPayload) {
    return this.signatureService.remove(user.laboratoryId);
  }
}
