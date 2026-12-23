import { Type } from "class-transformer";
import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { JewelleryItemType } from "@prisma/client";

/** Staff-confirmed gemstone registration fields. Pre-filled in the UI from
 * the partner's `declared` claims, but what is saved is what the staff
 * member confirmed here — same fields as RegisterGemstoneDto. */
export class AcceptGemstoneDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  species!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  variety?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  shape?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  weightCarats?: number;
}

/** Staff-confirmed jewellery registration fields — same fields as
 * RegisterJewelleryItemDto. */
export class AcceptJewelleryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;

  @IsOptional()
  @IsEnum(JewelleryItemType)
  itemType?: JewelleryItemType;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  metalType?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  grossWeightGrams?: number;
}

/**
 * Body of `POST /api/v1/partner-submissions/:id/accept`.
 *
 * Either register a NEW sample (the default; `sampleDescription` is the
 * staff-confirmed text, falling back to the request's own description) —
 * optionally with the item itself and a "Received" custody event — or link
 * a sample that already went through intake (`existingSampleId`, which
 * cannot be combined with any of the registration fields).
 */
export class AcceptPartnerSubmissionDto {
  @IsOptional()
  @IsString()
  existingSampleId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  sampleDescription?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  /** Also record a RECEIVED chain-of-custody event on the new sample —
   * the item is physically at the laboratory. Needs `custody:create`. */
  @IsOptional()
  @IsBoolean()
  recordReceived?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => AcceptGemstoneDto)
  gemstone?: AcceptGemstoneDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => AcceptJewelleryDto)
  jewellery?: AcceptJewelleryDto;
}
