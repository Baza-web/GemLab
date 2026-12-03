import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";
import { JewelleryItemType } from "@prisma/client";

export class RegisterJewelleryItemDto {
  @IsString()
  sampleId!: string;

  @IsOptional()
  @IsEnum(JewelleryItemType)
  itemType?: JewelleryItemType;

  @IsOptional()
  @IsString()
  metalType?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  grossWeightGrams?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  gemstoneCount?: number;

  @IsString()
  @MinLength(1)
  description!: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
