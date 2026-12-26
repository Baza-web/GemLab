import { Controller, Get, Header, NotFoundException, Req, UseGuards } from "@nestjs/common";
import { CertificateStatus } from "@prisma/client";
import { CertificateService } from "../certificate/certificate.service";
import { CertificateStylePrintService } from "../certificate-style/certificate-style-print.service";
import { DocumentService } from "../document/document.service";
import { LaboratorySignatureService } from "../laboratory/laboratory-signature.service";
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
    private readonly laboratorySignatureService: LaboratorySignatureService,
    private readonly documentService: DocumentService,
    private readonly certificateStyles: CertificateStylePrintService,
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

    // The whole preview payload is passed on, not a hand-picked subset:
    // whatever the staff Preview receives for an issued certificate —
    // including short-lived signed URLs for private photos — reaches the render page too, so the PDF cannot
    // differ from what staff print. The render token authorises this one
    // response; the private images themselves are opened by the signed
    // URLs inside it, exactly as in the staff Preview.
    const laboratory = await this.laboratoryService.findPublicProfile(laboratoryId);
    // Same rule as the Preview decides (ISSUED only), but inline rather than
    // as a signed URL: see LaboratorySignatureService.getAsDataUrl.
    const signatureUrl = preview.signatureUrl
      ? await this.laboratorySignatureService.getAsDataUrl(laboratoryId)
      : null;
    // The Preview's photo links are for the public address. The renderer's
    // browser may only load from the private one, so it gets its own links.
    const subject = preview.subject && {
      ...preview.subject,
      photos: await Promise.all(
        preview.subject.photos.map(async (photo) => ({
          ...photo,
          url: await this.documentService.getInternalSignedUrl(laboratoryId, photo.id),
        })),
      ),
    };
    const styles = await Promise.all(
      preview.styles.map(async (style) => ({
        ...style,
        pictures: await this.certificateStyles.pictureUrls(laboratoryId, Object.keys(style.pictures), true),
      })),
    );
    return { ...preview, subject, laboratory, signatureUrl, styles };
  }
}
