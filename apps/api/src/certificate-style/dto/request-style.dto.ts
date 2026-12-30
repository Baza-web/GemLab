import { CertificateType } from "@prisma/client";
import { Transform } from "class-transformer";
import { Equals, IsEnum, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from "class-validator";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

/** The text fields sent with the uploaded samples (multipart). */
export class RequestStyleDto {
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: "Give the design a name, for example Gemstone Report" })
  @MaxLength(60, { message: "The name can have at most 60 letters" })
  name!: string;

  @IsEnum(CertificateType, { message: "Choose which kind of certificate this is" })
  certificateType!: CertificateType;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000, { message: "The notes can have at most 2000 letters" })
  notes?: string;

  /** Required and recorded: nobody may have another laboratory's design copied. */
  @Equals("true", { message: "Tick the box to confirm this is your own laboratory's design" })
  ownershipConfirmed!: string;
}

/** The exact design the laboratory was looking at when it decided. */
export class DecideStyleDto {
  @IsInt()
  @Min(0)
  revision!: number;
}

export class RequestStyleChangeDto extends DecideStyleDto {
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: "Write what should change" })
  @MaxLength(2000, { message: "Write at most 2000 letters" })
  note!: string;
}
