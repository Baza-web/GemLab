import { Transform, Type } from "class-transformer";
import { IsEnum, IsObject, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from "class-validator";
import { CertificateType, PartnerSubmissionItemKind } from "@prisma/client";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

/** `declared` — the partner's own claims. Every key optional, each a
 * string or null (docs/partner-api.md). An unknown key is a 400 like any
 * other unknown field (global ValidationPipe, forbidNonWhitelisted). */
export class DeclaredDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  species?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  variety?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  weightCarats?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  color?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  shape?: string | null;
}

/** Body of `POST /api/v1/partner/submissions` (docs/partner-api.md). */
export class CreatePartnerSubmissionDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  externalReference!: string;

  @IsEnum(PartnerSubmissionItemKind)
  itemKind!: PartnerSubmissionItemKind;

  @IsEnum(CertificateType)
  requestedCertificateType!: CertificateType;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeclaredDto)
  declared?: DeclaredDto | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
