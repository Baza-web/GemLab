import { IsOptional, IsString, MinLength } from "class-validator";

export class RegisterSampleDto {
  @IsOptional()
  @IsString()
  customerId?: string;

  @IsString()
  @MinLength(1)
  description!: string;
}
