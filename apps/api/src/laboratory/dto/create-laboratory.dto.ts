import { IsOptional, IsString, MinLength } from "class-validator";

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
  @IsString()
  certificateNumberPrefix?: string;
}
