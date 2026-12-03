import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { DocumentCategory } from "@prisma/client";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { DocumentService } from "./document.service";
import { UploadDocumentDto } from "./dto/upload-document.dto";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("documents")
export class DocumentController {
  constructor(private readonly documentService: DocumentService) {}

  @Post()
  @RequirePermission("document:create")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  upload(
    @CurrentUser() user: TenantJwtPayload,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadDocumentDto,
  ) {
    return this.documentService.upload(
      user.laboratoryId,
      user.sub,
      dto.category,
      file,
      dto.previousVersionId,
    );
  }

  @Get()
  @RequirePermission("document:read")
  list(@CurrentUser() user: TenantJwtPayload, @Query("category") category?: DocumentCategory) {
    return this.documentService.list(user.laboratoryId, category);
  }

  @Get(":id")
  @RequirePermission("document:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.documentService.getWithSignedUrl(user.laboratoryId, id);
  }
}
