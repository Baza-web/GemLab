import { IsString, MinLength } from "class-validator";

/**
 * Scopes are NOT client-suppliable in Phase 0 — every issued credential is
 * fixed to `PHASE_0_PARTNER_SCOPES` (currently just `["partner:ping"]`).
 * A later phase can add a `scopes` field here once there is more than one
 * scope worth choosing between (docs/architecture.md §6).
 */
export class CreatePartnerCredentialDto {
  @IsString()
  @MinLength(2)
  name!: string;
}
