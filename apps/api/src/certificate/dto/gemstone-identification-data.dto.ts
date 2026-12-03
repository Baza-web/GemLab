import { IsNumber, IsOptional, IsString, Max, Min, MinLength } from "class-validator";

/** Certificate type: GEMSTONE_IDENTIFICATION. Field set matches GRL's real
 * "Sapphire Report" / "Advanced Report" layouts (reference images provided
 * by the Owner) — the Advanced Report's GRL Rating and appraised-value
 * fields are folded in here rather than as a separate 6th type (Owner
 * decision), since both reports are for the same kind of subject: a loose
 * gemstone. */
export class GemstoneIdentificationDataDto {
  @IsString()
  @MinLength(1)
  species!: string;

  @IsOptional()
  @IsString()
  variety?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsString()
  shape?: string;

  @IsOptional()
  @IsString()
  cut?: string;

  @IsOptional()
  @IsString()
  transparency?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  weightCarats?: number;

  @IsOptional()
  @IsString()
  dimensionsMm?: string;

  @IsOptional()
  @IsString()
  itemDescription?: string;

  @IsOptional()
  @IsString()
  origin?: string;

  @IsOptional()
  @IsString()
  treatmentDisclosure?: string;

  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @IsOptional()
  @IsString()
  comments?: string;

  // --- "Advanced Report" fields (Owner decision: folded into this type) ---

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  grlRating?: number;

  @IsOptional()
  @IsString()
  ratingLabel?: string;

  /** Pricing/financial data — stripped from the public verify response by
   * redactCertificateData(), same as JEWELLERY_APPRAISAL's estimatedValue. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  appraisedValue?: number;

  @IsOptional()
  @IsString()
  appraisedValueCurrency?: string;

  /** A named, credentialed signatory the laboratory chooses to publish
   * (e.g. "M. Zarook Haniffa, 25 year experienced Sapphire Expert") — an
   * authorization/credibility statement, not personal employee data, so
   * it is allowed on the public endpoint (docs/qr-verification.md's
   * "Public endpoint contract": issue date, "approval/authorization
   * statement (not personal employee data)"). */
  @IsOptional()
  @IsString()
  authorizedBy?: string;
}
