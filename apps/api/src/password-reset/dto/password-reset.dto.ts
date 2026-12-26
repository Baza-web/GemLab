import { Transform } from "class-transformer";
import { IsEmail, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class ForgotPasswordDto {
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsEmail({}, { message: "Enter your email address" })
  @MaxLength(200)
  email!: string;
}

export class ResetPasswordDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: "This link is not complete. Open it again from the email." })
  token!: string;

  @IsString()
  @MinLength(12, { message: "Use at least 12 characters for the password" })
  @MaxLength(200)
  password!: string;
}
