import { IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

/** Certificate type: JEWELLERY_APPRAISAL. */
export class JewelleryAppraisalDataDto {
  @IsString()
  @MinLength(1)
  metalType!: string;

  @IsNumber()
  @Min(0)
  grossWeightGrams!: number;

  @IsOptional()
  @IsString()
  gemstoneSummary?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedValue?: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsString()
  comments?: string;
}
