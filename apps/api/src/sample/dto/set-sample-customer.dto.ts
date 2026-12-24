import { IsString, MinLength } from "class-validator";

export class SetSampleCustomerDto {
  @IsString()
  @MinLength(1)
  customerId!: string;
}
