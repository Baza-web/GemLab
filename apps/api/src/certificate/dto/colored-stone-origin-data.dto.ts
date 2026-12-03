import { IsOptional, IsString, MinLength } from "class-validator";

/** Certificate type: COLORED_STONE_ORIGIN. */
export class ColoredStoneOriginDataDto {
  @IsString()
  @MinLength(1)
  species!: string;

  @IsString()
  @MinLength(1)
  originOpinion!: string;

  @IsOptional()
  @IsString()
  confidenceLevel?: string;

  @IsOptional()
  @IsString()
  treatmentDisclosure?: string;

  @IsOptional()
  @IsString()
  comments?: string;
}
