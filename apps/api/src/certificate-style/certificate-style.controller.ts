import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CertificateStylePrintService } from "./certificate-style-print.service";
import { CertificateStyleService } from "./certificate-style.service";
import { CheckStyleDto } from "./dto/check-style.dto";
import { DecideStyleDto, RequestStyleChangeDto, RequestStyleDto } from "./dto/request-style.dto";
import { STYLE_UPLOAD } from "./style-file";

/** Refused while still arriving, before the service looks at the contents. */
export const styleFilesInterceptor = () =>
  FilesInterceptor("files", STYLE_UPLOAD.maxFiles, {
    storage: memoryStorage(),
    limits: { fileSize: STYLE_UPLOAD.maxFileBytes, files: STYLE_UPLOAD.maxFiles, fields: 10, fieldSize: 16 * 1024 },
  });

/** A laboratory's own certificate designs. Asking for one, approving it and
 * stopping it are laboratory settings, so they need `laboratory:update`. */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("certificate-styles")
export class CertificateStyleController {
  constructor(
    private readonly styles: CertificateStyleService,
    private readonly print: CertificateStylePrintService,
  ) {}

  @Get()
  @RequirePermission("laboratory:update")
  list(@CurrentUser() user: TenantJwtPayload) {
    return this.styles.list(user.laboratoryId);
  }

  @Post()
  @RequirePermission("laboratory:update")
  @UseInterceptors(styleFilesInterceptor())
  request(
    @CurrentUser() user: TenantJwtPayload,
    @Body() dto: RequestStyleDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.styles.request(user.laboratoryId, user.sub, dto, files);
  }

  /** The designs in use, for the tick boxes beside "Issue". */
  @Get("approved")
  @RequirePermission("certificate:read")
  approved(@CurrentUser() user: TenantJwtPayload) {
    return this.print.listUsable(user.laboratoryId);
  }

  /** Whether a certificate form's text fits the designs in use. */
  @Post("check")
  @HttpCode(200)
  @RequirePermission("certificate:create")
  check(@CurrentUser() user: TenantJwtPayload, @Body() dto: CheckStyleDto) {
    return this.print.check(user.laboratoryId, dto);
  }

  @Post(":id/files")
  @RequirePermission("laboratory:update")
  @UseInterceptors(styleFilesInterceptor())
  addFiles(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.styles.addSamples(user.laboratoryId, user.sub, id, files);
  }

  @Get(":id/preview")
  @RequirePermission("laboratory:update")
  preview(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Query("sample") sample?: string) {
    return this.styles.previewForLaboratory(user.laboratoryId, id, sample === "long" ? "long" : "normal");
  }

  @Post(":id/approve")
  @HttpCode(200)
  @RequirePermission("laboratory:update")
  approve(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: DecideStyleDto) {
    return this.styles.approve(user.laboratoryId, user.sub, id, dto.revision);
  }

  @Post(":id/request-change")
  @HttpCode(200)
  @RequirePermission("laboratory:update")
  requestChange(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: RequestStyleChangeDto) {
    return this.styles.requestChange(user.laboratoryId, user.sub, id, dto.revision, dto.note);
  }

  @Post(":id/stop")
  @HttpCode(200)
  @RequirePermission("laboratory:update")
  stop(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.styles.stop(user.laboratoryId, user.sub, id);
  }
}
