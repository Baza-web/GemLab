import { CertificateRevocationReasonCategory } from "@prisma/client";
import { IsEnum, IsString, MaxLength, MinLength } from "class-validator";

/** Body of POST /certificates/:id/revoke — no laboratoryId/userId fields
 * at all, same convention as every other write DTO here: both always come
 * from the session in the controller, never the request body. */
export class RevokeCertificateDto {
  @IsEnum(CertificateRevocationReasonCategory)
  reasonCategory!: CertificateRevocationReasonCategory;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
