import { Controller, Get, Param, Req } from "@nestjs/common";
import type { Request } from "express";
import { PublicVerifyService } from "./public-verify.service";

/**
 * No guards — intentionally unauthenticated per docs/qr-verification.md.
 * Never cache a response: every call re-reads the authoritative database
 * row, and callers (the public verification pages) must re-query on every
 * render rather than redisplaying a cached VALID result.
 */
@Controller("public/verify")
export class PublicVerifyController {
  constructor(private readonly publicVerifyService: PublicVerifyService) {}

  @Get("qr/:qrCode")
  verifyByQrCode(@Param("qrCode") qrCode: string, @Req() req: Request) {
    return this.publicVerifyService.verifyByQrCode(qrCode, req.ip ?? "unknown", req.headers["user-agent"]);
  }

  @Get(":certificateNumber/photos/:documentId")
  getPhotoUrl(
    @Param("certificateNumber") certificateNumber: string,
    @Param("documentId") documentId: string,
  ) {
    return this.publicVerifyService.getPublicPhotoUrl(certificateNumber, documentId);
  }

  @Get(":certificateNumber")
  verifyByCertificateNumber(@Param("certificateNumber") certificateNumber: string, @Req() req: Request) {
    return this.publicVerifyService.verifyByCertificateNumber(
      certificateNumber,
      req.ip ?? "unknown",
      req.headers["user-agent"],
    );
  }
}
