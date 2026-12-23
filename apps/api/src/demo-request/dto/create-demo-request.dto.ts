import { Transform } from "class-transformer";
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export const MONTHLY_VOLUMES = ["UP_TO_25", "26_TO_150", "151_TO_500", "OVER_500", "NOT_SURE"] as const;

const trimmed = () => Transform(({ value }) => (typeof value === "string" ? value.trim() : value));
const trimmedOrAbsent = () =>
  Transform(({ value }) => (typeof value === "string" ? value.trim() || undefined : value));

export class CreateDemoRequestDto {
  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your laboratory's name" })
  @MaxLength(120)
  laboratoryName!: string;

  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your name" })
  @MaxLength(120)
  contactName!: string;

  @trimmed()
  @IsEmail({}, { message: "Enter an email address we can reply to" })
  @MaxLength(200)
  email!: string;

  @trimmedOrAbsent()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your country" })
  @MaxLength(80)
  country!: string;

  @IsIn(MONTHLY_VOLUMES, { message: "Choose how many certificates you issue" })
  monthlyVolume!: (typeof MONTHLY_VOLUMES)[number];

  @trimmedOrAbsent()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;

  /** Hidden on the page, so only a robot fills it in. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
