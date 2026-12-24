import { Transform } from "class-transformer";
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { oneLine } from "../../client-email/client-email.message";

/** One line, without characters that change how the text around them reads. */
const trimmed = () => Transform(({ value }) => (typeof value === "string" ? oneLine(value, 1000) : value));

export class SignupDto {
  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your laboratory's name" })
  @MaxLength(120)
  laboratoryName!: string;

  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your country" })
  @MaxLength(80)
  country!: string;

  /** The browser's own, e.g. "Asia/Colombo": decides when a month starts. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  @trimmed()
  @IsString()
  @MinLength(2, { message: "Enter your name" })
  @MaxLength(120)
  fullName!: string;

  @Transform(({ value }) => (typeof value === "string" ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: "Enter your email address" })
  @MaxLength(200)
  email!: string;

  @IsString()
  @MinLength(12, { message: "Use at least 12 characters for the password" })
  @MaxLength(200)
  password!: string;

  /** Hidden on the page, so only a robot fills it in. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
