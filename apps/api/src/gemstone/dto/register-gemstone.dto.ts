import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

export class RegisterGemstoneDto {
  @IsString()
  sampleId!: string;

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
  @IsNumber()
  @Min(0)
  weightCarats?: number;

  @IsOptional()
  @IsString()
  dimensionsMm?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;

  @IsOptional()
  @IsBoolean()
  isMatchedSet?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}
