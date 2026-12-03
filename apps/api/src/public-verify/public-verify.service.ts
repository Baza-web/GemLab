import { Injectable } from "@nestjs/common";
import { createHash } from "crypto";
import { CertificateStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { DOCUMENT_PUBLIC_SELECT } from "../document/document-public-select";
import { isValidQrTokenFormat } from "../certificate/qr-token";
import { redactCertificateData } from "./redact-certificate-data";

export type VerificationResultStatus =
  | "VALID"
  | "AMENDED"
  | "SUPERSEDED"
  | "REVOKED"
  | "CANCELLED"
  | "NOT_FOUND";

type LookupType = "CERTIFICATE_NUMBER" | "QR_CODE";

const RESULT_STATUS_BY_CERTIFICATE_STATUS: Record<CertificateStatus, VerificationResultStatus> = {
  DRAFT: "NOT_FOUND", // never publicly visible — no certificateNumber/QR exists until issuance
  PENDING_APPROVAL: "NOT_FOUND",
  ISSUED: "VALID",
  AMENDED: "AMENDED",
  SUPERSEDED: "SUPERSEDED",
  REVOKED: "REVOKED",
  CANCELLED: "CANCELLED",
};

const CERTIFICATE_INCLUDE_FOR_VERIFICATION = {
  laboratory: true,
  gemstone: { include: { photos: { select: DOCUMENT_PUBLIC_SELECT } } },
  jewelleryItem: { include: { photos: { select: DOCUMENT_PUBLIC_SELECT } } },
} satisfies Prisma.CertificateInclude;

type CertificateWithRelations = Prisma.CertificateGetPayload<{
  include: typeof CERTIFICATE_INCLUDE_FOR_VERIFICATION;
}>;

export interface PublicVerificationResult {
  status: VerificationResultStatus;
  certificateNumber?: string;
  type?: string;
  issuedAt?: Date;
  laboratory?: { name: string; logoUrl: string | null; primaryColor: string | null; country: string };
  subject?: Record<string, unknown>;
  data?: Record<string, unknown>;
  photos?: Array<{ id: string; originalFilename: string }>;
}

/**
 * Implements docs/qr-verification.md exactly: every lookup (found or not)
 * writes a VerificationEvent, the authoritative Certificate+QrIdentifier
 * rows are re-read from the database on every call (never cached), and the
 * public response never includes customer identity, pricing/financial
 * data, internal notes, raw instrument data, or employee personal details.
 */
@Injectable()
export class PublicVerifyService {
  constructor(private readonly prisma: PrismaService) {}

  async verifyByCertificateNumber(
    certificateNumber: string,
    ip: string,
    userAgent?: string,
  ): Promise<PublicVerificationResult> {
    const certificate = await this.prisma.certificate.findUnique({
      where: { certificateNumber },
      include: CERTIFICATE_INCLUDE_FOR_VERIFICATION,
    });
    return this.recordAndBuild("CERTIFICATE_NUMBER", certificateNumber, certificate, ip, userAgent);
  }

  async verifyByQrCode(qrCode: string, ip: string, userAgent?: string): Promise<PublicVerificationResult> {
    if (!isValidQrTokenFormat(qrCode)) {
      await this.logEvent("QR_CODE", qrCode, "NOT_FOUND", null, ip, userAgent);
      return { status: "NOT_FOUND" };
    }

    const qrIdentifier = await this.prisma.qrIdentifier.findUnique({
      where: { qrCode },
      include: { certificate: { include: CERTIFICATE_INCLUDE_FOR_VERIFICATION } },
    });
    return this.recordAndBuild("QR_CODE", qrCode, qrIdentifier?.certificate ?? null, ip, userAgent);
  }

  private async recordAndBuild(
    lookupType: LookupType,
    queryValue: string,
    certificate: CertificateWithRelations | null,
    ip: string,
    userAgent?: string,
  ): Promise<PublicVerificationResult> {
    const resultStatus = certificate ? RESULT_STATUS_BY_CERTIFICATE_STATUS[certificate.status] : "NOT_FOUND";
    await this.logEvent(lookupType, queryValue, resultStatus, certificate?.id ?? null, ip, userAgent);

    if (!certificate || resultStatus === "NOT_FOUND") {
      return { status: "NOT_FOUND" };
    }

    return {
      status: resultStatus,
      certificateNumber: certificate.certificateNumber ?? undefined,
      type: certificate.type,
      issuedAt: certificate.issuedAt ?? undefined,
      laboratory: {
        name: certificate.laboratory.name,
        logoUrl: certificate.laboratory.logoUrl,
        primaryColor: certificate.laboratory.primaryColor,
        country: certificate.laboratory.country,
      },
      subject: this.buildSubjectSummary(certificate),
      data: redactCertificateData(certificate.type, certificate.data as Record<string, unknown>),
      photos: this.buildPhotos(certificate),
    };
  }

  private buildSubjectSummary(certificate: CertificateWithRelations): Record<string, unknown> {
    if (certificate.gemstone) {
      const gemstone = certificate.gemstone;
      return {
        kind: "gemstone",
        species: gemstone.species,
        variety: gemstone.variety,
        color: gemstone.color,
        shape: gemstone.shape,
        weightCarats: gemstone.weightCarats,
        quantity: gemstone.quantity,
        isMatchedSet: gemstone.isMatchedSet,
      };
    }
    if (certificate.jewelleryItem) {
      const jewelleryItem = certificate.jewelleryItem;
      return {
        kind: "jewellery",
        itemType: jewelleryItem.itemType,
        metalType: jewelleryItem.metalType,
        grossWeightGrams: jewelleryItem.grossWeightGrams,
        gemstoneCount: jewelleryItem.gemstoneCount,
      };
    }
    return {};
  }

  private buildPhotos(certificate: CertificateWithRelations) {
    const photos = certificate.gemstone?.photos ?? certificate.jewelleryItem?.photos ?? [];
    return photos.map((photo) => ({ id: photo.id, originalFilename: photo.originalFilename }));
  }

  private async logEvent(
    lookupType: LookupType,
    queryValue: string,
    resultStatus: VerificationResultStatus,
    certificateId: string | null,
    ip: string,
    userAgent?: string,
  ) {
    await this.prisma.verificationEvent.create({
      data: {
        lookupType,
        queryValue,
        resultStatus,
        certificateId,
        ipHash: createHash("sha256").update(ip).digest("hex"),
        userAgent,
      },
    });
  }
}
