import { PlanTier, SubscriptionStatus } from "@prisma/client";
import { IsEnum, IsInt, IsOptional, Max, Min, ValidateIf } from "class-validator";

export class SetSubscriptionDto {
  @IsEnum(PlanTier)
  tier!: PlanTier;

  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;

  /** The number agreed with this laboratory. Omitted or null: the plan's own
   * number applies, so changing plan never carries an old agreement over. */
  @ValidateIf((dto: SetSubscriptionDto) => dto.agreedCertificatesPerMonth !== undefined && dto.agreedCertificatesPerMonth !== null)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  agreedCertificatesPerMonth?: number | null;
}
