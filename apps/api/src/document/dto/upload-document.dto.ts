import { DocumentCategory } from "@prisma/client";
import { IsEnum, IsOptional, IsString } from "class-validator";

export class UploadDocumentDto {
  @IsEnum(DocumentCategory)
  category!: DocumentCategory;

  /** Id of the Document this upload replaces, if any (versioning chain). */
  @IsOptional()
  @IsString()
  previousVersionId?: string;
}
