import { PlanTier } from "@prisma/client";
import { IsBoolean, IsIn } from "class-validator";

/** Enterprise is agreed with a person, never bought online. */
export class ChoosePlanDto {
  @IsIn([PlanTier.STARTER, PlanTier.PROFESSIONAL, PlanTier.BUSINESS], { message: "Choose a plan" })
  tier!: PlanTier;
}

export class ChangePlanDto extends ChoosePlanDto {
  /** Whether the person was told that nothing is charged now. */
  @IsBoolean()
  freeNow!: boolean;
}
