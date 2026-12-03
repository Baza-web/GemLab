import { IsOptional, IsString, MinLength } from "class-validator";

export class CreateTestingMethodDto {
  @IsString()
  @MinLength(1)
  code!: string; // short stable code, e.g. "RI" — never changes across versions

  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string; // becomes version 1's description
}
