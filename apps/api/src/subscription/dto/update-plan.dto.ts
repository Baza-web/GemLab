import { IsInt, IsNumber, IsString, Max, Min, MinLength, ValidateIf } from "class-validator";

/** Every field is optional; `null` means "no limit" (or, for the price, "no
 * published price"). Leaving a field out keeps its current value, which is
 * why these use ValidateIf rather than IsOptional (IsOptional would also let
 * `name: null` through). */
export class UpdatePlanDto {
  @ValidateIf((dto: UpdatePlanDto) => dto.name !== undefined)
  @IsString()
  @MinLength(2)
  name?: string;

  @ValidateIf((dto: UpdatePlanDto) => dto.priceMonthly !== undefined && dto.priceMonthly !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999)
  priceMonthly?: number | null;

  @ValidateIf((dto: UpdatePlanDto) => dto.maxCertificatesPerMonth !== undefined && dto.maxCertificatesPerMonth !== null)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  maxCertificatesPerMonth?: number | null;

  @ValidateIf((dto: UpdatePlanDto) => dto.maxUsers !== undefined && dto.maxUsers !== null)
  @IsInt()
  @Min(1)
  @Max(100_000)
  maxUsers?: number | null;

  @ValidateIf((dto: UpdatePlanDto) => dto.maxBranches !== undefined && dto.maxBranches !== null)
  @IsInt()
  @Min(1)
  @Max(100_000)
  maxBranches?: number | null;
}
