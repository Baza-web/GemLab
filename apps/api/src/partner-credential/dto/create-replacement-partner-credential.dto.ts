import { ArrayMinSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { PARTNER_SCOPES } from "../partner-scopes";

/**
 * Body of `POST /partner-credentials/:id/replacement`. Both fields are
 * optional: left out, the new key takes the name and scopes of the key it
 * replaces. The partner (group) is never chosen by the client — it is
 * always the replaced key's.
 */
export class CreateReplacementPartnerCredentialDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(PARTNER_SCOPES, { each: true })
  scopes?: string[];
}
