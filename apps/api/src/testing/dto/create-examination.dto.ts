import { IsOptional, IsString, MinLength } from "class-validator";

export class CreateExaminationDto {
  // Exactly one of these must be set — enforced in ExaminationService, not
  // the schema (same pattern as Certificate.gemstoneId/jewelleryItemId).
  @IsOptional()
  @IsString()
  gemstoneId?: string;

  @IsOptional()
  @IsString()
  jewelleryItemId?: string;

  @IsString()
  @MinLength(1)
  testingMethodVersionId!: string;

  @IsOptional()
  @IsString()
  findingsSummary?: string;
}
