import { IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

/** Certificate type: GEMSTONE_IDENTIFICATION. */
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
  @IsNumber()
  @Min(0)
  weightCarats?: number;

  @IsOptional()
  @IsString()
  treatmentDisclosure?: string;

  @IsOptional()
  @IsString()
  comments?: string;
}
