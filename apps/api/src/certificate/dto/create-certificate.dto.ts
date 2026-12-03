import { IsEnum, IsObject, IsOptional, IsString } from "class-validator";
import { CertificateType } from "@prisma/client";

export class CreateCertificateDto {
  @IsEnum(CertificateType)
  type!: CertificateType;

  @IsOptional()
  @IsString()
  gemstoneId?: string;

  @IsOptional()
  @IsString()
  jewelleryItemId?: string;

  // Validated at the service layer against the type-specific DTO named in
  // CERTIFICATE_DATA_DTO_BY_TYPE — kept loose here since its shape depends
  // on the sibling `type` field (class-validator has no portable way to
  // express that at the decorator level).
  @IsObject()
  data!: Record<string, unknown>;
}
