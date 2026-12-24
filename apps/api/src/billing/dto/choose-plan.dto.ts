import { PlanTier } from "@prisma/client";
import { IsIn } from "class-validator";

/** Enterprise is agreed with a person, never bought online. */
export class ChoosePlanDto {
  @IsIn([PlanTier.STARTER, PlanTier.PROFESSIONAL, PlanTier.BUSINESS], { message: "Choose a plan" })
  tier!: PlanTier;
}
