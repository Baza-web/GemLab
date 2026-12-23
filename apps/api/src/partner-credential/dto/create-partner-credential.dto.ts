import { ArrayMinSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { PARTNER_SCOPES } from "../partner-scopes";

/**
 * `scopes` is optional: omitted means every scope in `PARTNER_SCOPES`
 * (DEFAULT_PARTNER_SCOPES). When supplied it must be a non-empty list of
 * known scopes — an unknown scope is a 400, never silently dropped, so a
 * typo can't produce a key that quietly lacks what the issuer meant to
 * grant.
 */
export class CreatePartnerCredentialDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(PARTNER_SCOPES, { each: true })
  scopes?: string[];
}
