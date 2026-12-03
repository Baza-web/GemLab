import { IsOptional, IsString } from "class-validator";

export class CreateTestingMethodVersionDto {
  @IsOptional()
  @IsString()
  description?: string;
}
