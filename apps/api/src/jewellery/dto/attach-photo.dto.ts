import { IsString } from "class-validator";

export class AttachPhotoDto {
  @IsString()
  documentId!: string;
}
