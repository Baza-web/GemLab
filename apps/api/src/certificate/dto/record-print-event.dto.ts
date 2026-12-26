import { IsArray, IsBoolean, IsString, ArrayMaxSize, MaxLength } from "class-validator";

/** Body of POST /certificates/:id/print-events — intentionally has no
 * laboratoryId/userId fields at all, so there's nothing in the request a
 * caller could use to spoof who printed or for which lab; both come from
 * the session in the controller. */
export class RecordPrintEventDto {
  @IsArray()
  @ArrayMaxSize(24)
  @MaxLength(40, { each: true })
  @IsString({ each: true })
  layouts!: string[];

  @IsBoolean()
  includedTerms!: boolean;
}
