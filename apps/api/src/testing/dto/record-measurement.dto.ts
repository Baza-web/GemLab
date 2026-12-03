import { IsOptional, IsString, MinLength } from "class-validator";

export class RecordMeasurementDto {
  @IsString()
  @MinLength(1)
  parameterName!: string; // e.g. "Refractive Index", "Specific Gravity"

  @IsString()
  @MinLength(1)
  rawValue!: string; // recorded exactly as read off the instrument

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsString()
  derivedValue?: string;

  @IsOptional()
  @IsString()
  calculationMethod?: string;

  // Set only when this measurement corrects an earlier one — the earlier
  // row is never edited, this just points back at it (insert-only, see
  // docs/database-design.md).
  @IsOptional()
  @IsString()
  supersedesId?: string;
}
