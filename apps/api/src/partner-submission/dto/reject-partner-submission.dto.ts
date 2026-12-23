import { Transform } from "class-transformer";
import { IsString, MaxLength, MinLength } from "class-validator";

/** Body of `POST /api/v1/partner-submissions/:id/reject`. The reason is
 * shown to the partner as `rejectionReason`, so it is required and must
 * not be blank. */
export class RejectPartnerSubmissionDto {
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}
