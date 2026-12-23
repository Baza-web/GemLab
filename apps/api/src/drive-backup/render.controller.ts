import { Controller, Get, Header, NotFoundException, Req, UseGuards } from "@nestjs/common";
import { CertificateStatus } from "@prisma/client";
import { CertificateService } from "../certificate/certificate.service";
import { LaboratoryService } from "../laboratory/laboratory.service";
import { RenderContext, RenderTokenGuard } from "./render-token.guard";

/**
 * Data for GemlabOS's render-only route (`/render/certificates/[id]`),
 * which the backup worker's headless browser prints to PDF.
 *
 * Accepts ONLY a render token (RenderTokenGuard) — no staff session is
 * needed and none is accepted. Returns exactly what the staff "Preview"
 * screen gets for the same certificate (`CertificateService.getPreview`,
 * reused so the printed PDF and the on-screen preview cannot drift) plus
 * the laboratory's public branding profile. Only ISSUED-or-later
 * certificates are served: a render token is only ever minted for a
 * certificate that has a number and a real QR, and a DRAFT must never be
 * printable as if it were issued.
 */
@UseGuards(RenderTokenGuard)
@Controller("render")
export class RenderController {
  constructor(
    private readonly certificateService: CertificateService,
    private readonly laboratoryService: LaboratoryService,
  ) {}

  @Get("certificates/:id")
  @Header("Cache-Control", "no-store")
  async certificate(@Req() request: { renderContext: RenderContext }) {
    const { certificateId, laboratoryId } = request.renderContext;

    // Tenant-scoped like every other read: a token naming a laboratory the
    // certificate does not belong to finds nothing.
    const preview = await this.certificateService.getPreview(laboratoryId, certificateId);
    const { certificate } = preview;
    if (
      certificate.status === CertificateStatus.DRAFT ||
      certificate.status === CertificateStatus.PENDING_APPROVAL ||
      !certificate.certificateNumber ||
      !certificate.qrIdentifier
    ) {
      throw new NotFoundException("Certificate not found");
    }

    const laboratory = await this.laboratoryService.findPublicProfile(laboratoryId);
    return { ...preview, laboratory };
  }
}
