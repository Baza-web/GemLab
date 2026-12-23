import { IsOptional, IsString, Matches, MinLength } from "class-validator";
import { NUMBER_PREFIX_PATTERN } from "../number-prefix";

export class CreateLaboratoryDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  country!: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @Matches(NUMBER_PREFIX_PATTERN, {
    message: "certificateNumberPrefix must be 2 to 6 capital letters or digits, starting with a letter",
  })
  certificateNumberPrefix?: string;
}
