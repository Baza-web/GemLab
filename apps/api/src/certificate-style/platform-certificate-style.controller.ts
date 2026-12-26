import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, UploadedFiles, UseGuards, UseInterceptors } from "@nestjs/common";
import { JwtPlatformAuthGuard } from "../auth/guards/jwt-platform-auth.guard";
import { PlatformJwtPayload } from "../auth/types";
import { CertificateStyleAiService } from "./certificate-style-ai.service";
import { CertificateStyleFilesService } from "./certificate-style-files.service";
import { styleFilesInterceptor } from "./certificate-style.controller";
import { CertificateStyleService } from "./certificate-style.service";
import { AddStyleFileDto, PreviewDesignDto, SaveDesignDto, SuggestDesignDto } from "./dto/platform-style.dto";
import { DecideStyleDto } from "./dto/request-style.dto";

type PlatformRequest = { user: PlatformJwtPayload };

/** Super Admin only: prepares the designs laboratories asked for. There is
 * deliberately no "approve" here; that is the laboratory's own decision. */
@UseGuards(JwtPlatformAuthGuard)
@Controller("platform/certificate-styles")
export class PlatformCertificateStyleController {
  constructor(
    private readonly styles: CertificateStyleService,
    private readonly files: CertificateStyleFilesService,
    private readonly ai: CertificateStyleAiService,
  ) {}

  @Get()
  list() {
    return this.styles.platformList();
  }

  @Get(":id")
  async detail(@Param("id") id: string) {
    return { ...(await this.styles.platformDetail(id)), aiAvailable: this.ai.available };
  }

  @Post(":id/files")
  @UseInterceptors(styleFilesInterceptor())
  upload(
    @Req() req: PlatformRequest,
    @Param("id") id: string,
    @Body() dto: AddStyleFileDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.styles.platformUpload(id, req.user.sub, dto.kind, files);
  }

  @Put(":id/design")
  save(@Req() req: PlatformRequest, @Param("id") id: string, @Body() dto: SaveDesignDto) {
    return this.styles.saveDesign(id, req.user.sub, dto.design, dto.revision);
  }

  @Post(":id/preview")
  @HttpCode(200)
  preview(@Param("id") id: string, @Body() dto: PreviewDesignDto) {
    return this.styles.platformPreview(id, dto.design, dto.sample);
  }

  @Post(":id/suggest")
  @HttpCode(200)
  async suggest(@Param("id") id: string, @Body() dto: SuggestDesignDto) {
    const style = await this.styles.findOrThrow(id);
    const picture = await this.files.readPicture(style, dto.fileId);
    return this.ai.suggest(
      picture,
      style.certificateType,
      { widthMm: dto.widthMm, heightMm: dto.heightMm },
      dto.includeFixedText,
    );
  }

  @Post(":id/send")
  @HttpCode(200)
  async send(@Req() req: PlatformRequest, @Param("id") id: string, @Body() dto: DecideStyleDto) {
    return { ...(await this.styles.send(id, req.user.sub, dto.revision)), aiAvailable: this.ai.available };
  }

  @Post(":id/recall")
  @HttpCode(200)
  async recall(@Req() req: PlatformRequest, @Param("id") id: string) {
    return { ...(await this.styles.recall(id, req.user.sub)), aiAvailable: this.ai.available };
  }

  @Post(":id/versions")
  async newVersion(@Req() req: PlatformRequest, @Param("id") id: string) {
    return { ...(await this.styles.platformNewVersion(id, req.user.sub)), aiAvailable: this.ai.available };
  }

  @Post(":id/stop")
  @HttpCode(200)
  async stop(@Req() req: PlatformRequest, @Param("id") id: string) {
    return { ...(await this.styles.platformStop(id, req.user.sub)), aiAvailable: this.ai.available };
  }
}
