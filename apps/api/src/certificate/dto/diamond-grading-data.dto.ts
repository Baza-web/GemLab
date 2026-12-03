import { IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

/** Certificate type: DIAMOND_GRADING. */
export class DiamondGradingDataDto {
  @IsString()
  @MinLength(1)
  shape!: string;

  @IsNumber()
  @Min(0)
  caratWeight!: number;

  @IsString()
  @MinLength(1)
  colorGrade!: string;

  @IsString()
  @MinLength(1)
  clarityGrade!: string;

  @IsOptional()
  @IsString()
  cutGrade?: string;

  @IsOptional()
  @IsString()
  measurementsMm?: string;

  @IsOptional()
  @IsString()
  fluorescence?: string;

  @IsOptional()
  @IsString()
  comments?: string;
}
