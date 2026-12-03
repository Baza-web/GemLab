import { IsOptional, IsString, MinLength } from "class-validator";

/** Certificate type: PEARL_IDENTIFICATION. */
export class PearlIdentificationDataDto {
  @IsString()
  @MinLength(1)
  pearlType!: string;

  @IsString()
  @MinLength(1)
  shape!: string;

  @IsOptional()
  @IsString()
  sizeMm?: string;

  @IsOptional()
  @IsString()
  nacreQuality?: string;

  @IsOptional()
  @IsString()
  treatmentDisclosure?: string;

  @IsOptional()
  @IsString()
  comments?: string;
}
