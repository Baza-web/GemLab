import { IsEnum, IsOptional, IsString } from "class-validator";
import { ChainOfCustodyEventType } from "@prisma/client";

export class RecordCustodyEventDto {
  @IsEnum(ChainOfCustodyEventType)
  eventType!: ChainOfCustodyEventType;

  @IsOptional()
  @IsString()
  note?: string;
}
