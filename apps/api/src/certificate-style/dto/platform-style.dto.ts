import { CertificateStyleFileKind } from "@prisma/client";
import { IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsString, Max, Min } from "class-validator";

export const PLATFORM_FILE_KINDS = [
  CertificateStyleFileKind.ARTWORK,
  CertificateStyleFileKind.LOGO,
  CertificateStyleFileKind.IMAGE,
] as const;

export class AddStyleFileDto {
  @IsIn(PLATFORM_FILE_KINDS)
  kind!: (typeof PLATFORM_FILE_KINDS)[number];
}

/** `design` is checked field by field in design.ts, not here. */
export class SaveDesignDto {
  @IsObject()
  design!: Record<string, unknown>;

  /** The revision being changed; refused if someone saved in between. */
  @IsInt()
  @Min(0)
  revision!: number;
}

export class PreviewDesignDto {
  @IsObject()
  design!: Record<string, unknown>;

  @IsIn(["normal", "long"])
  sample!: "normal" | "long";
}

export class SuggestDesignDto {
  @IsString()
  fileId!: string;

  @IsNumber()
  @Min(30)
  @Max(450)
  widthMm!: number;

  @IsNumber()
  @Min(30)
  @Max(450)
  heightMm!: number;

  /** False when the clean artwork already carries the printed words. */
  @IsBoolean()
  includeFixedText!: boolean;
}
