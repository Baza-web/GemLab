import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "crypto";
import { CertificateBackupStatus, Prisma } from "@prisma/client";
import * as QRCode from "qrcode";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { backoffDelayMs, MAX_BACKUP_ATTEMPTS } from "./backup-backoff";
import { BackupFileEntry, buildBackupRecord, nextStatusHistory, StatusHistoryEntry } from "./backup-record";
import { CertificatePdfRenderer, RenderError } from "./certificate-pdf-renderer.service";
import { DriveBackupConfig } from "./drive-backup.config";
import { DriveConnectionService, DriveNotConnectedError } from "./drive-connection.service";
import { DriveUploadInput, GoogleDriveClient } from "./google-drive.client";
import { GoogleApiError } from "./google-errors";

/** A claimed outbox row, as returned by the worker's claim query. */
export interface ClaimedBackup {
  id: string;
  laboratoryId: string;
  certificateId: string;
  lockedAt: Date;
}

/** What is remembered about one file in Drive, so the next run updates it
 * in place (`files.update`) instead of creating a duplicate. */
export interface StoredDriveFile {
  key: string;
  name: string;
  driveFileId: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
}

/** A failure of one backup step with a message that is safe to store and
 * show. `permanent` means retrying cannot help. */
export class BackupStepError extends Error {
  constructor(
    message: string,
    public readonly permanent = false,
  ) {
    super(message);
    this.name = "BackupStepError";
  }
}

const MAX_ERROR_LENGTH = 300;

function sha256Hex(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** A Drive-safe file or folder name: no path separators or control
 * characters, trimmed, bounded. */
export function safeDriveName(raw: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, "_").trim().slice(0, 180);
  return cleaned || fallback;
}

/** The year a certificate was issued, in the laboratory's own timezone
 * (a certificate issued at 01:00 on 1 January in Colombo belongs to the
 * new year even though it is still 31 December in UTC). */
export function issueYear(issuedAt: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: timezone || "UTC", year: "numeric" }).format(issuedAt);
  } catch {
    return String(issuedAt.getUTCFullYear());
  }
}

function readStoredFiles(value: Prisma.JsonValue): Map<string, StoredDriveFile> {
  const map = new Map<string, StoredDriveFile>();
  if (!Array.isArray(value)) {
    return map;
  }
  for (const entry of value) {
    const file = entry as Partial<StoredDriveFile> | null;
    if (file && typeof file.key === "string" && typeof file.driveFileId === "string" && file.driveFileId) {
      map.set(file.key, {
        key: file.key,
        name: String(file.name ?? ""),
        driveFileId: file.driveFileId,
        sha256: String(file.sha256 ?? ""),
        sizeBytes: Number(file.sizeBytes ?? 0),
        mimeType: String(file.mimeType ?? "application/octet-stream"),
      });
    }
  }
  return map;
}

/**
 * Backs ONE certificate up to its laboratory's Google Drive:
 *
 *   GemLab Certificates — <Lab name>/<YYYY of issue>/<certificateNumber>/
 *     <certificateNumber>.json               raw record (schemaVersion)
 *     <certificateNumber> - <Layout>.pdf     one per printed layout
 *     <certificateNumber> - QR.png
 *     photos/<original filename>             original uploads
 *
 * Everything is keyed by ids stored on the row/connection, so a re-run
 * updates in place; a folder Google reports gone or trashed is recreated.
 *
 * Tenant isolation: the laboratory id comes from the claimed row and is
 * used for (a) the certificate lookup, (b) the photo ownership check and
 * (c) the Google token. The only way to obtain a token is
 * `DriveConnectionService.getAccessToken(laboratoryId)`, so laboratory A's
 * files can only ever be written with laboratory A's own grant.
 */
@Injectable()
export class CertificateBackupProcessor {
  private readonly logger = new Logger(CertificateBackupProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: DriveBackupConfig,
    private readonly connections: DriveConnectionService,
    private readonly google: GoogleDriveClient,
    private readonly renderer: CertificatePdfRenderer,
  ) {}

  /** Never throws: every outcome is written to the row. */
  async process(claim: ClaimedBackup): Promise<void> {
    try {
      await this.run(claim);
    } catch (error) {
      try {
        await this.recordFailure(claim, error);
      } catch (recordError) {
        this.logger.error(
          `Could not record the outcome of backup ${claim.id}: ${recordError instanceof Error ? recordError.name : "unknown error"}`,
        );
      }
    }
  }

  // --- the backup itself --------------------------------------------------------

  private async run(claim: ClaimedBackup): Promise<void> {
    const { laboratoryId } = claim;
    const startedAt = new Date();

    const row = await this.prisma.certificateBackup.findUniqueOrThrow({ where: { id: claim.id } });
    const certificate = await this.prisma.certificate.findFirst({
      where: { id: claim.certificateId, laboratoryId },
      include: {
        laboratory: true,
        qrIdentifier: true,
        issuedByUser: { select: { id: true, fullName: true } },
        createdByUser: { select: { id: true, fullName: true } },
        gemstone: { include: { photos: true } },
        jewelleryItem: { include: { photos: true } },
      },
    });
    if (!certificate || !certificate.certificateNumber || !certificate.issuedAt) {
      throw new BackupStepError("This certificate has not been issued, so there is nothing to back up.", true);
    }
    const certificateNumber = certificate.certificateNumber;
    const numberForNames = safeDriveName(certificateNumber, certificate.id);

    // --- folders ---------------------------------------------------------------
    const yearFolderId = await this.ensureYearFolder(
      laboratoryId,
      certificate.laboratory.name,
      issueYear(certificate.issuedAt, certificate.laboratory.timezone),
    );

    const state = {
      folderId: row.driveFolderId,
      photosFolderId: row.drivePhotosFolderId,
      files: readStoredFiles(row.files),
    };
    const persist = () =>
      this.prisma.certificateBackup.update({
        where: { id: claim.id },
        data: {
          driveFolderId: state.folderId,
          drivePhotosFolderId: state.photosFolderId,
          files: Array.from(state.files.values()) as unknown as Prisma.InputJsonValue,
        },
      });

    if (!state.folderId || !(await this.folderIsUsable(laboratoryId, state.folderId))) {
      // New, or Google says the old one is gone/trashed: start a fresh
      // folder — the old file ids lived inside the old one.
      state.folderId = await this.drive(laboratoryId, (token) =>
        this.google.createFolder(token, numberForNames, yearFolderId),
      );
      state.photosFolderId = null;
      state.files = new Map();
      await persist();
    }
    const folderId = state.folderId;

    const put = async (key: string, parentId: string, file: DriveUploadInput): Promise<StoredDriveFile> => {
      const stored = await this.putFile(laboratoryId, state.files.get(key), key, parentId, file);
      state.files.set(key, stored);
      await persist();
      return stored;
    };

    const notes: string[] = [];

    // --- photos (original bytes from object storage) -------------------------------
    const photoDocuments = (certificate.gemstone?.photos ?? certificate.jewelleryItem?.photos ?? [])
      .filter((photo) => photo.laboratoryId === laboratoryId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));

    const photoEntries: Array<BackupFileEntry & { documentId: string; originalFilename: string; uploadedAt: Date }> = [];
    if (photoDocuments.length > 0) {
      if (!state.photosFolderId || !(await this.folderIsUsable(laboratoryId, state.photosFolderId))) {
        state.photosFolderId = await this.drive(laboratoryId, (token) =>
          this.google.createFolder(token, "photos", folderId),
        );
        for (const key of Array.from(state.files.keys())) {
          if (key.startsWith("photo:")) state.files.delete(key);
        }
        await persist();
      }
      const photosFolderId = state.photosFolderId;
      const usedNames = new Set<string>();
      for (const photo of photoDocuments) {
        const name = uniqueName(safeDriveName(photo.originalFilename, `photo-${photo.id}`), usedNames);
        let content: Buffer;
        try {
          content = await this.storage.getObject(photo.storageKey);
        } catch {
          throw new BackupStepError(`Could not read the photo "${name}" from storage.`);
        }
        const stored = await put(`photo:${photo.id}`, photosFolderId, {
          name,
          mimeType: photo.contentType || "application/octet-stream",
          content,
        });
        photoEntries.push({
          path: `photos/${stored.name}`,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          documentId: photo.id,
          originalFilename: photo.originalFilename,
          uploadedAt: photo.createdAt,
        });
      }
    }

    // --- QR image ------------------------------------------------------------------
    let qrEntry: BackupFileEntry | null = null;
    if (certificate.qrIdentifier) {
      const qrUrl = `${this.config.publicVerificationBaseUrl}/qr/${encodeURIComponent(certificate.qrIdentifier.qrCode)}`;
      const png = await QRCode.toBuffer(qrUrl, { type: "png", width: 600, margin: 2, errorCorrectionLevel: "M" });
      const stored = await put("qr", folderId, { name: `${numberForNames} - QR.png`, mimeType: "image/png", content: png });
      qrEntry = { path: stored.name, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, sha256: stored.sha256 };
    }

    // --- PDFs (print-identical, one per printed layout) --------------------------------
    const pdfEntries: Array<BackupFileEntry & { layout: string; label: string; pages: number }> = [];
    const warnings: string[] = [];
    let pdfFailure: BackupStepError | null = null;
    const rendererUnavailable = this.renderer.unavailableReason();
    if (rendererUnavailable) {
      // Visible, never silent: the row ends DONE but says the PDFs are missing.
      warnings.push(`PDF copy unavailable: ${rendererUnavailable}`);
    } else {
      try {
        const layouts = await this.renderer.layoutsFor({ id: certificate.id, laboratoryId, type: certificate.type });
        if (layouts.length === 0) {
          warnings.push("PDF copy unavailable: no printed layout is defined for this certificate type");
        }
        for (const layout of layouts) {
          const rendered = await this.renderer.render({ id: certificate.id, laboratoryId }, layout);
          if (!rendered) {
            continue; // not a sheet this laboratory prints
          }
          if (rendered.warning) {
            warnings.push(rendered.warning);
          }
          const stored = await put(`pdf:${layout.key}`, folderId, {
            name: `${numberForNames} - ${safeDriveName(layout.fileLabel, layout.key)}.pdf`,
            mimeType: "application/pdf",
            content: rendered.pdf,
          });
          pdfEntries.push({
            path: stored.name,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            sha256: stored.sha256,
            layout: layout.key,
            label: layout.fileLabel,
            pages: rendered.info.pages,
          });
        }
      } catch (error) {
        if (!(error instanceof RenderError)) {
          throw error;
        }
        // Do not hold the raw record back because a PDF could not be made:
        // write the JSON below, then fail the row so the PDFs are retried.
        pdfFailure = new BackupStepError(`Could not create the PDF copy: ${error.message}.`);
      }
    }
    notes.push(...warnings);
    if (pdfFailure) {
      notes.push(`${pdfFailure.message} It will be retried.`);
    }

    // --- raw JSON record (last: it lists everything above with checksums) -----------
    const history = nextStatusHistory(
      (Array.isArray(row.statusHistory) ? row.statusHistory : []) as unknown as StatusHistoryEntry[],
      certificate,
      startedAt,
    );
    const record = buildBackupRecord({
      generatedAt: startedAt,
      laboratory: certificate.laboratory,
      certificate: {
        id: certificate.id,
        certificateNumber,
        type: certificate.type,
        status: certificate.status,
        data: certificate.data,
        createdAt: certificate.createdAt,
        updatedAt: certificate.updatedAt,
        issuedAt: certificate.issuedAt,
        issuedBy: certificate.issuedByUser,
        createdBy: certificate.createdByUser,
      },
      qrCode: certificate.qrIdentifier?.qrCode ?? null,
      verificationBaseUrl: this.config.publicVerificationBaseUrl,
      subject: this.subjectSummary(certificate),
      statusHistory: history.full,
      photos: photoEntries,
      pdfs: pdfEntries,
      qrImage: qrEntry,
      notes,
    });
    await put("json", folderId, {
      name: `${numberForNames}.json`,
      mimeType: "application/json",
      content: Buffer.from(`${JSON.stringify(record, null, 2)}\n`, "utf8"),
    });

    if (pdfFailure) {
      // Keep the observed status history even though the row fails.
      await this.prisma.certificateBackup.update({
        where: { id: claim.id },
        data: { statusHistory: history.observed as unknown as Prisma.InputJsonValue },
      });
      throw pdfFailure;
    }

    // Only finish a row that is still ours: if it was re-queued, parked or
    // reset (reconnect to another account) meanwhile, leave it alone.
    await this.prisma.certificateBackup.updateMany({
      where: { id: claim.id, status: CertificateBackupStatus.IN_PROGRESS, lockedAt: claim.lockedAt },
      data: {
        status: CertificateBackupStatus.DONE,
        attempts: 0,
        lastError: null,
        warning: warnings.length > 0 ? warnings.join("; ").slice(0, MAX_ERROR_LENGTH) : null,
        nextAttemptAt: null,
        lockedAt: null,
        certificateStatus: certificate.status,
        statusHistory: history.observed as unknown as Prisma.InputJsonValue,
        lastBackedUpAt: new Date(),
      },
    });
  }

  private subjectSummary(certificate: {
    gemstone: {
      id: string;
      gemstoneNumber: string;
      species: string;
      variety: string | null;
      color: string | null;
      shape: string | null;
      weightCarats: Prisma.Decimal | null;
      dimensionsMm: string | null;
      quantity: number;
      isMatchedSet: boolean;
    } | null;
    jewelleryItem: {
      id: string;
      jewelleryNumber: string;
      itemType: string;
      metalType: string | null;
      grossWeightGrams: Prisma.Decimal | null;
      gemstoneCount: number | null;
      description: string;
    } | null;
  }): Record<string, unknown> | null {
    if (certificate.gemstone) {
      const g = certificate.gemstone;
      return {
        kind: "GEMSTONE",
        id: g.id,
        number: g.gemstoneNumber,
        species: g.species,
        variety: g.variety,
        color: g.color,
        shape: g.shape,
        weightCarats: g.weightCarats ? g.weightCarats.toString() : null,
        dimensionsMm: g.dimensionsMm,
        quantity: g.quantity,
        isMatchedSet: g.isMatchedSet,
      };
    }
    if (certificate.jewelleryItem) {
      const j = certificate.jewelleryItem;
      return {
        kind: "JEWELLERY",
        id: j.id,
        number: j.jewelleryNumber,
        itemType: j.itemType,
        metalType: j.metalType,
        grossWeightGrams: j.grossWeightGrams ? j.grossWeightGrams.toString() : null,
        gemstoneCount: j.gemstoneCount,
        description: j.description,
      };
    }
    return null;
  }

  // --- Drive helpers --------------------------------------------------------------

  /** Runs one Drive call with this laboratory's own access token; on a 401
   * the token is refreshed once and the call repeated. */
  private async drive<T>(laboratoryId: string, call: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await this.connections.getAccessToken(laboratoryId);
    try {
      return await call(token);
    } catch (error) {
      if (error instanceof GoogleApiError && error.kind === "UNAUTHORIZED") {
        const fresh = await this.connections.getAccessToken(laboratoryId, { forceRefresh: true });
        return call(fresh);
      }
      throw error;
    }
  }

  private async folderIsUsable(laboratoryId: string, folderId: string): Promise<boolean> {
    const meta = await this.drive(laboratoryId, (token) => this.google.getFileMeta(token, folderId));
    return Boolean(meta && !meta.trashed);
  }

  /**
   * `GemLab Certificates — <Lab name>/<year>`, created on first use and
   * recreated if Google reports either gone or trashed. Serialised per
   * laboratory with a transaction-scoped advisory lock so two workers can
   * never both create "the" root folder.
   */
  private async ensureYearFolder(laboratoryId: string, laboratoryName: string, year: string): Promise<string> {
    return this.prisma.$transaction(
      async (tx) => {
        // $executeRaw, not $queryRaw: the function returns `void`, which the
        // query engine cannot decode as a result column.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`drive-folders:${laboratoryId}`}))`;
        const connection = await tx.driveConnection.findUnique({ where: { laboratoryId } });
        if (!connection) {
          throw new DriveNotConnectedError();
        }

        let rootFolderId = connection.rootFolderId;
        let yearFolderIds: Record<string, string> =
          connection.yearFolderIds && typeof connection.yearFolderIds === "object" && !Array.isArray(connection.yearFolderIds)
            ? { ...(connection.yearFolderIds as Record<string, string>) }
            : {};

        if (!rootFolderId || !(await this.folderIsUsable(laboratoryId, rootFolderId))) {
          const name = `GemLab Certificates — ${safeDriveName(laboratoryName, "Laboratory").slice(0, 120)}`;
          rootFolderId = await this.drive(laboratoryId, (token) => this.google.createFolder(token, name));
          yearFolderIds = {};
          await tx.driveConnection.update({ where: { laboratoryId }, data: { rootFolderId, yearFolderIds } });
        }

        let yearFolderId: string | undefined = yearFolderIds[year];
        if (!yearFolderId || !(await this.folderIsUsable(laboratoryId, yearFolderId))) {
          const parent = rootFolderId;
          yearFolderId = await this.drive(laboratoryId, (token) => this.google.createFolder(token, year, parent));
          yearFolderIds[year] = yearFolderId;
          await tx.driveConnection.update({ where: { laboratoryId }, data: { yearFolderIds } });
        }
        return yearFolderId;
      },
      { maxWait: 60_000, timeout: 120_000 },
    );
  }

  /**
   * Create-or-update one file. With a stored id:
   *  - identical bytes and the file still exists un-trashed -> nothing to do;
   *  - otherwise `files.update` in place (same id, no duplicate);
   *  - Google says it is gone, or it sits in the bin -> create a new one.
   */
  private async putFile(
    laboratoryId: string,
    existing: StoredDriveFile | undefined,
    key: string,
    parentId: string,
    file: DriveUploadInput,
  ): Promise<StoredDriveFile> {
    const sha256 = sha256Hex(file.content);
    const describe = (driveFileId: string): StoredDriveFile => ({
      key,
      name: file.name,
      driveFileId,
      sha256,
      sizeBytes: file.content.length,
      mimeType: file.mimeType,
    });

    if (existing) {
      if (existing.sha256 === sha256 && existing.name === file.name) {
        const meta = await this.drive(laboratoryId, (token) => this.google.getFileMeta(token, existing.driveFileId));
        if (meta && !meta.trashed) {
          return describe(existing.driveFileId);
        }
      } else {
        try {
          const meta = await this.drive(laboratoryId, (token) =>
            this.google.updateFile(token, existing.driveFileId, file),
          );
          if (!meta.trashed) {
            return describe(existing.driveFileId);
          }
        } catch (error) {
          if (!(error instanceof GoogleApiError && error.kind === "NOT_FOUND")) {
            throw error;
          }
        }
      }
    }

    const driveFileId = await this.drive(laboratoryId, (token) => this.google.createFile(token, parentId, file));
    return describe(driveFileId);
  }

  // --- failure bookkeeping ----------------------------------------------------------

  private async recordFailure(claim: ClaimedBackup, error: unknown): Promise<void> {
    const stillOurs = { id: claim.id, status: CertificateBackupStatus.IN_PROGRESS, lockedAt: claim.lockedAt };

    if (error instanceof DriveNotConnectedError) {
      // Disconnected between claim and run. Not a failure of this
      // certificate: put it back untouched; it is not claimable again
      // until the laboratory has an active connection.
      await this.prisma.certificateBackup.updateMany({
        where: stillOurs,
        data: { status: CertificateBackupStatus.PENDING, lockedAt: null, nextAttemptAt: new Date() },
      });
      return;
    }

    if (error instanceof GoogleApiError && error.kind === "INVALID_GRANT") {
      // Parks this row and every other unfinished one of this laboratory,
      // without burning attempts.
      await this.connections.markNeedsReconnect(claim.laboratoryId, error.userMessage);
      return;
    }

    const permanent = error instanceof BackupStepError && error.permanent;
    const message = this.safeMessage(error);
    const row = await this.prisma.certificateBackup.findUnique({ where: { id: claim.id }, select: { attempts: true } });
    const attempts = (row?.attempts ?? 0) + 1;
    const exhausted = permanent || attempts >= MAX_BACKUP_ATTEMPTS;

    await this.prisma.certificateBackup.updateMany({
      where: stillOurs,
      data: {
        status: CertificateBackupStatus.FAILED,
        attempts,
        lockedAt: null,
        lastError: (exhausted && !permanent
          ? `${message} Stopped after ${attempts} attempts — press Retry to try again.`
          : message
        ).slice(0, MAX_ERROR_LENGTH),
        nextAttemptAt: exhausted ? null : new Date(Date.now() + backoffDelayMs(attempts)),
      },
    });
  }

  /** Only messages this module wrote itself are ever stored or shown. An
   * unexpected error contributes its class name and nothing else — its
   * message could quote a URL, a header or a response body. */
  private safeMessage(error: unknown): string {
    if (error instanceof GoogleApiError) {
      return error.userMessage;
    }
    if (error instanceof BackupStepError) {
      return error.message;
    }
    if (error instanceof RenderError) {
      return `Could not create the PDF copy: ${error.message}.`;
    }
    const name = error instanceof Error ? error.name : "unknown error";
    // A Prisma error code (e.g. "P2010") identifies the failure without
    // carrying any data; the message itself is never logged or stored.
    const code = (error as { code?: unknown } | null)?.code;
    const safeCode = typeof code === "string" && /^P\d{4}$/.test(code) ? ` ${code}` : "";
    this.logger.warn(`Unexpected error in backup worker: ${name}${safeCode}`);
    return `The backup stopped unexpectedly (${name}). It will be retried automatically.`;
  }
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name.toLowerCase())) {
    used.add(name.toLowerCase());
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${extension}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
}
