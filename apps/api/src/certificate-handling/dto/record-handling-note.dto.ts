import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/** Body of POST /issued-certificates/:id/check and /dispatch — note is an
 * optional free-text remark (e.g. a courier tracking number on dispatch).
 * No laboratoryId/userId fields, same convention as RecordPrintEventDto:
 * both always come from the session in the controller, never the body. */
export class RecordHandlingNoteDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note?: string;
}

/** Body of POST /issued-certificates/:id/problem — unlike check/dispatch,
 * a problem report is meaningless without saying what the problem is. */
export class ReportHandlingProblemDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note!: string;
}
