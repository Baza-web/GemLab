import { CertificateStatus } from "@prisma/client";

/** Bump when the shape of `<certificateNumber>.json` changes in a way a
 * reader has to know about. Additive fields do not need a bump. */
export const BACKUP_RECORD_SCHEMA_VERSION = 1;

export interface StatusHistoryEntry {
  status: CertificateStatus;
  at: string;
  /** Where this entry comes from — the certificate's own timestamps, or a
   * status the backup worker observed on a later run. */
  source: "certificate.createdAt" | "certificate.issuedAt" | "observed-by-backup";
}

export interface BackupFileEntry {
  /** Path relative to the certificate's folder in Drive. */
  path: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupRecordInput {
  generatedAt: Date;
  laboratory: { id: string; name: string; slug: string; country: string; timezone: string };
  certificate: {
    id: string;
    certificateNumber: string;
    type: string;
    status: CertificateStatus;
    data: unknown;
    createdAt: Date;
    updatedAt: Date;
    issuedAt: Date | null;
    issuedBy: { id: string; fullName: string } | null;
    createdBy: { id: string; fullName: string } | null;
  };
  qrCode: string | null;
  verificationBaseUrl: string;
  subject: Record<string, unknown> | null;
  statusHistory: StatusHistoryEntry[];
  photos: Array<BackupFileEntry & { documentId: string; originalFilename: string; uploadedAt: Date }>;
  pdfs: Array<BackupFileEntry & { layout: string; label: string; pages: number }>;
  qrImage: BackupFileEntry | null;
  notes: string[];
}

/**
 * The raw, machine-readable record written as `<certificateNumber>.json`.
 * It is the laboratory's own data going to the laboratory's own Drive, so
 * it is complete (including the financial fields the PUBLIC verification
 * endpoint redacts) — but it is built field by field from an explicit
 * list, never by dumping database rows, so that it cannot grow to include
 * things that do not belong in a file on someone's Drive:
 *
 *  - no credentials of any kind (no password hashes, API keys, OAuth
 *    tokens, storage keys or signed URLs);
 *  - no verification-event data (IP hashes, user agents, scan logs);
 *  - nothing from any other laboratory.
 */
export function buildBackupRecord(input: BackupRecordInput): Record<string, unknown> {
  const { certificate } = input;
  const verificationUrl = `${input.verificationBaseUrl}/${encodeURIComponent(certificate.certificateNumber)}`;
  const qrVerificationUrl = input.qrCode
    ? `${input.verificationBaseUrl}/qr/${encodeURIComponent(input.qrCode)}`
    : null;

  return {
    schemaVersion: BACKUP_RECORD_SCHEMA_VERSION,
    kind: "gemlab.certificate-backup",
    generatedAt: input.generatedAt.toISOString(),
    laboratory: {
      id: input.laboratory.id,
      name: input.laboratory.name,
      slug: input.laboratory.slug,
      country: input.laboratory.country,
      timezone: input.laboratory.timezone,
    },
    certificate: {
      id: certificate.id,
      certificateNumber: certificate.certificateNumber,
      type: certificate.type,
      status: certificate.status,
      statusHistory: input.statusHistory,
      createdAt: certificate.createdAt.toISOString(),
      issuedAt: certificate.issuedAt ? certificate.issuedAt.toISOString() : null,
      updatedAt: certificate.updatedAt.toISOString(),
      createdBy: certificate.createdBy,
      issuedBy: certificate.issuedBy,
    },
    verification: {
      url: verificationUrl,
      qrToken: input.qrCode,
      qrUrl: qrVerificationUrl,
      note: "The live record at the verification URL is authoritative. This file is a backup copy; a copy proves nothing by itself.",
    },
    subject: input.subject,
    /** The full type-specific identification data exactly as entered and
     * validated (apps/api/src/certificate/dto/*-data.dto.ts). */
    data: certificate.data,
    files: {
      photos: input.photos.map((photo) => ({
        path: photo.path,
        originalFilename: photo.originalFilename,
        documentId: photo.documentId,
        mimeType: photo.mimeType,
        sizeBytes: photo.sizeBytes,
        sha256: photo.sha256,
        uploadedAt: photo.uploadedAt.toISOString(),
      })),
      pdfs: input.pdfs.map((pdf) => ({
        path: pdf.path,
        layout: pdf.layout,
        label: pdf.label,
        pages: pdf.pages,
        mimeType: pdf.mimeType,
        sizeBytes: pdf.sizeBytes,
        sha256: pdf.sha256,
      })),
      qrImage: input.qrImage,
    },
    notes: input.notes,
  };
}

/** Appends the current status to the observed history when it differs
 * from the last entry. The certificate table has no status-history of its
 * own, so beyond creation and issue (which have their own timestamps) the
 * history is what the backup has seen over time. */
export function nextStatusHistory(
  observed: StatusHistoryEntry[],
  certificate: { status: CertificateStatus; createdAt: Date; issuedAt: Date | null },
  now: Date,
): { observed: StatusHistoryEntry[]; full: StatusHistoryEntry[] } {
  const base: StatusHistoryEntry[] = [
    { status: CertificateStatus.DRAFT, at: certificate.createdAt.toISOString(), source: "certificate.createdAt" },
  ];
  if (certificate.issuedAt) {
    base.push({ status: CertificateStatus.ISSUED, at: certificate.issuedAt.toISOString(), source: "certificate.issuedAt" });
  }
  const cleaned = observed.filter(
    (entry) => entry && typeof entry.status === "string" && typeof entry.at === "string",
  );
  const last = cleaned.length > 0 ? cleaned[cleaned.length - 1].status : base[base.length - 1].status;
  const nextObserved =
    certificate.status !== last
      ? [...cleaned, { status: certificate.status, at: now.toISOString(), source: "observed-by-backup" as const }]
      : cleaned;
  return { observed: nextObserved, full: [...base, ...nextObserved] };
}
