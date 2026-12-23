import { Transform } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, MaxLength } from "class-validator";

export const PARTNER_CERTIFICATE_STATUS_MAX_BATCH = 100;

/** Body of `POST /api/v1/partner/certificates/status` (docs/partner-api.md). */
export class CertificateStatusBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PARTNER_CERTIFICATE_STATUS_MAX_BATCH)
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((entry) => (typeof entry === "string" ? entry.trim() : entry)) : value,
  )
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  certificateNumbers!: string[];
}
