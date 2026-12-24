import { ClientEmailAudience, ClientEmailReadyTrigger } from "@prisma/client";
import { Transform } from "class-transformer";
import { IsBoolean, IsEmail, IsEnum, IsOptional, MaxLength } from "class-validator";

export class UpdateClientEmailSettingsDto {
  @IsBoolean()
  enabled!: boolean;

  @IsEnum(ClientEmailAudience)
  audience!: ClientEmailAudience;

  @IsEnum(ClientEmailReadyTrigger)
  readyTrigger!: ClientEmailReadyTrigger;

  @IsBoolean()
  sendOnDispatch!: boolean;

  /** Empty means "none". */
  @Transform(({ value }) => (typeof value === "string" ? value.trim() || null : value))
  @IsOptional()
  @IsEmail({}, { message: "The reply address must be a valid e-mail address" })
  @MaxLength(254)
  replyToEmail?: string | null;
}
