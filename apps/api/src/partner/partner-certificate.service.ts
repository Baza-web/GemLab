import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PartnerAuthContext } from "../auth/types";
import { PrismaService } from "../prisma/prisma.service";
import { PARTNER_CERTIFICATE_SELECT, PartnerCertificate, toPartnerCertificate } from "./partner-certificate.mapper";
import { PARTNER_VISIBLE_CERTIFICATE_STATUSES } from "./partner-certificate-visibility";

const DEFAULT_PUBLIC_VERIFICATION_BASE_URL = "http://localhost:3000/verify";

/** Certificate numbers are letters, digits and hyphens (auto: PREFIX-YEAR-
 * SEQUENCE; a manually chosen one follows the same alphabet). Anything
 * else cannot be a certificate number, so it is "not found" without a
 * query — which also keeps `%` / `_` out of the case-insensitive match. */
const CERTIFICATE_NUMBER_SHAPE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/**
 * Read-only certificate lookup for the Partner API. Tenant scoping is the
 * same rule as every other module (docs/tenant-isolation.md):
 * `laboratoryId` comes from the authenticated credential, never from the
 * request, and is part of every query — another laboratory's certificate
 * simply does not match, so it is answered exactly like a number that was
 * never issued.
 *
 * A partner lookup is NOT a public verification: it writes no
 * VerificationEvent, so the scan analytics staff see in "QR Management"
 * keep meaning "someone opened the public page".
 */
/** Who is asking: the laboratory decides which certificates exist for the
 * caller; the partner group decides whether `submissionId` is shown. */
export type PartnerCertificateCaller = Pick<PartnerAuthContext, "laboratoryId" | "partnerGroupId">;

@Injectable()
export class PartnerCertificateService {
  private readonly verificationBaseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.verificationBaseUrl =
      config.get<string>("PUBLIC_VERIFICATION_BASE_URL") || DEFAULT_PUBLIC_VERIFICATION_BASE_URL;
  }

  async findByNumberOrThrow(partner: PartnerCertificateCaller, rawNumber: string): Promise<PartnerCertificate> {
    const [certificate] = await this.findMany(partner, [rawNumber.trim()]);
    if (!certificate) {
      // One message for "never issued", "not issued yet", "cancelled" and
      // "another laboratory's" — the caller must not be able to tell.
      throw new NotFoundException("Certificate not found");
    }
    return certificate;
  }

  /** Batch status for the partner's scheduled refresh. `notFound` echoes
   * the requested values (trimmed) that matched nothing visible to this
   * laboratory, in request order. */
  async findStatuses(
    partner: PartnerCertificateCaller,
    rawNumbers: string[],
  ): Promise<{ certificates: PartnerCertificate[]; notFound: string[] }> {
    const requested: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawNumbers) {
      const trimmed = raw.trim();
      const key = trimmed.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        requested.push(trimmed);
      }
    }

    const certificates = await this.findMany(partner, requested);
    const found = new Set(certificates.map((certificate) => certificate.certificateNumber.toUpperCase()));
    const notFound = requested.filter((number) => !found.has(number.toUpperCase()));

    return { certificates, notFound };
  }

  private async findMany(partner: PartnerCertificateCaller, numbers: string[]): Promise<PartnerCertificate[]> {
    const candidates = numbers.filter((number) => CERTIFICATE_NUMBER_SHAPE.test(number));
    if (candidates.length === 0) {
      return [];
    }

    const rows = await this.prisma.certificate.findMany({
      where: {
        laboratoryId: partner.laboratoryId,
        status: { in: [...PARTNER_VISIBLE_CERTIFICATE_STATUSES] },
        OR: candidates.map((number) => ({ certificateNumber: { equals: number, mode: "insensitive" as const } })),
      },
      select: PARTNER_CERTIFICATE_SELECT,
    });

    // Answer in the order the numbers were asked for.
    const position = new Map(candidates.map((number, index) => [number.toUpperCase(), index]));
    return rows
      .map((row) => toPartnerCertificate(row, this.verificationBaseUrl, partner.partnerGroupId))
      .sort(
        (a, b) =>
          (position.get(a.certificateNumber.toUpperCase()) ?? 0) -
          (position.get(b.certificateNumber.toUpperCase()) ?? 0),
      );
  }
}
