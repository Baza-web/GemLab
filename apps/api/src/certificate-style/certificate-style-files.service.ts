import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { CertificateStyleFile, CertificateStyleFileKind, DocumentCategory } from "@prisma/client";
import { DocumentService, UploadedFileLike } from "../document/document.service";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { cleanPicture, detectUploadType, pdfPages, STYLE_UPLOAD, StylePicture } from "./style-file";

/** An upload that has been read and is safe to store. */
export interface PreparedUpload {
  originalname: string;
  /** Kept as proof of what the laboratory sent; never shown or drawn. */
  pdf: Buffer | null;
  pictures: StylePicture[];
}

/** A style file as the apps see it. */
export interface StyleFileView {
  id: string;
  kind: CertificateStyleFileKind;
  uploadedByPlatform: boolean;
  filename: string;
  /** For a page of a PDF: its number, from 1. */
  pageNumber: number | null;
  /** For a page of a PDF: what the PDF was uploaded as. */
  sourceKind: CertificateStyleFileKind | null;
  widthPx: number | null;
  heightPx: number | null;
  widthMm: number | null;
  heightMm: number | null;
  createdAt: Date;
  url: string;
}

/** Stores and reads the samples, artwork and logos of certificate styles. */
@Injectable()
export class CertificateStyleFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentService,
    private readonly storage: StorageService,
  ) {}

  /** Reads and cleans every upload before anything is saved, so one bad
   * file never leaves half a request behind. */
  async prepare(files: UploadedFileLike[] | undefined): Promise<PreparedUpload[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException("Choose at least one picture or PDF of the certificate");
    }
    if (files.length > STYLE_UPLOAD.maxFiles) {
      throw new BadRequestException(`Send at most ${STYLE_UPLOAD.maxFiles} files at a time`);
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > STYLE_UPLOAD.maxTotalBytes) {
      throw new BadRequestException("These files are too large together. Send them a few at a time.");
    }
    const prepared: PreparedUpload[] = [];
    for (const file of files) {
      const type = file.size > 0 ? detectUploadType(file.buffer) : null;
      if (!type) {
        throw new BadRequestException(`"${shortName(file.originalname)}" is not a JPG, PNG or PDF file`);
      }
      prepared.push(
        type === "pdf"
          ? { originalname: file.originalname, pdf: file.buffer, pictures: await pdfPages(file.buffer) }
          : { originalname: file.originalname, pdf: null, pictures: [await cleanPicture(file.buffer, type)] },
      );
    }
    return prepared;
  }

  async store(
    style: { id: string; laboratoryId: string },
    uploads: PreparedUpload[],
    kind: CertificateStyleFileKind,
    uploadedByUserId: string | null,
  ): Promise<CertificateStyleFile[]> {
    const { laboratoryId } = style;
    const uploadedByPlatform = uploadedByUserId === null;
    const save = async (name: string, contentType: string, buffer: Buffer) =>
      this.documents.upload(laboratoryId, uploadedByUserId, DocumentCategory.CERTIFICATE_STYLE, {
        buffer,
        originalname: name,
        mimetype: contentType,
        size: buffer.length,
      });

    const rows: CertificateStyleFile[] = [];
    for (const upload of uploads) {
      const name = shortName(upload.originalname);
      let sourceFileId: string | null = null;
      if (upload.pdf) {
        const document = await save(name, "application/pdf", upload.pdf);
        const source = await this.prisma.certificateStyleFile.create({
          data: { laboratoryId, styleId: style.id, documentId: document.id, kind, uploadedByPlatform },
        });
        sourceFileId = source.id;
        rows.push(source);
      }
      for (const [index, picture] of upload.pictures.entries()) {
        const document = await save(
          sourceFileId ? `${name} - page ${index + 1}` : name,
          picture.contentType,
          picture.buffer,
        );
        rows.push(
          await this.prisma.certificateStyleFile.create({
            data: {
              laboratoryId,
              styleId: style.id,
              documentId: document.id,
              kind: sourceFileId ? CertificateStyleFileKind.PAGE : kind,
              uploadedByPlatform,
              sourceFileId,
              pageNumber: sourceFileId ? index + 1 : null,
              widthPx: picture.widthPx,
              heightPx: picture.heightPx,
              widthMm: picture.widthMm,
              heightMm: picture.heightMm,
            },
          }),
        );
      }
    }
    return rows;
  }

  /** Every picture of a style with a short-lived link. The PDFs themselves
   * are left out: their pages are here as pictures. */
  async list(style: { id: string; laboratoryId: string }): Promise<StyleFileView[]> {
    const files = await this.prisma.certificateStyleFile.findMany({
      where: { styleId: style.id, laboratoryId: style.laboratoryId, widthPx: { not: null } },
      include: { document: { select: { originalFilename: true } }, sourceFile: { select: { kind: true } } },
      orderBy: [{ createdAt: "asc" }, { pageNumber: "asc" }],
    });
    return Promise.all(
      files.map(async (file) => ({
        id: file.id,
        kind: file.kind,
        uploadedByPlatform: file.uploadedByPlatform,
        filename: file.document.originalFilename,
        pageNumber: file.pageNumber,
        sourceKind: file.sourceFile?.kind ?? null,
        widthPx: file.widthPx,
        heightPx: file.heightPx,
        widthMm: file.widthMm,
        heightMm: file.heightMm,
        createdAt: file.createdAt,
        url: (await this.documents.getWithSignedUrl(style.laboratoryId, file.documentId)).url,
      })),
    );
  }

  /** The bytes of one picture of this style, for the AI helper. */
  async readPicture(style: { id: string; laboratoryId: string }, fileId: string): Promise<Buffer> {
    const file = await this.prisma.certificateStyleFile.findFirst({
      where: { id: fileId, styleId: style.id, laboratoryId: style.laboratoryId, widthPx: { not: null } },
      select: { document: { select: { storageKey: true } } },
    });
    if (!file) throw new NotFoundException("Picture not found");
    return this.storage.getObject(file.document.storageKey);
  }
}

function shortName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, "").slice(-100) || "file";
}
