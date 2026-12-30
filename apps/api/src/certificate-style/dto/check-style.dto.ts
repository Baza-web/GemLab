import { CertificateType } from "@prisma/client";
import { IsEnum, IsObject, IsOptional, IsString } from "class-validator";

/** A certificate form that has not been saved yet. */
export class CheckStyleDto {
  @IsEnum(CertificateType)
  type!: CertificateType;

  @IsOptional()
  @IsString()
  gemstoneId?: string;

  @IsOptional()
  @IsString()
  jewelleryItemId?: string;

  @IsObject()
  data!: Record<string, unknown>;
}
