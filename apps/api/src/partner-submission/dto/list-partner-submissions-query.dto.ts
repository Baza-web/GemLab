import { Type } from "class-transformer";
import { IsISO8601, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import { PARTNER_SUBMISSION_LIST_MAX_LIMIT } from "../partner-submission.constants";

/** Query of `GET /api/v1/partner/submissions` (docs/partner-api.md). */
export class ListPartnerSubmissionsQueryDto {
  /** Inclusive: rows whose `updatedAt` is at or after this instant. A
   * client can pass the newest `updatedAt` it has already seen and never
   * miss a row that shares that same millisecond. */
  @IsOptional()
  @IsISO8601({ strict: true })
  updatedSince?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PARTNER_SUBMISSION_LIST_MAX_LIMIT)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;
}
