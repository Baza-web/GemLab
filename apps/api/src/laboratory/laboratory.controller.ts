import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { LaboratoryStatus } from "@prisma/client";
import { JwtPlatformAuthGuard } from "../auth/guards/jwt-platform-auth.guard";
import { CreateLaboratoryDto } from "./dto/create-laboratory.dto";
import { LaboratoryService } from "./laboratory.service";

/** Super Admin only — never exposed to tenant users. */
@UseGuards(JwtPlatformAuthGuard)
@Controller("platform/laboratories")
export class LaboratoryController {
  constructor(private readonly laboratoryService: LaboratoryService) {}

  @Post()
  create(@Body() dto: CreateLaboratoryDto) {
    return this.laboratoryService.create(dto);
  }

  @Get()
  findAll() {
    return this.laboratoryService.findAll();
  }

  @Patch(":id/activate")
  activate(@Param("id") id: string) {
    return this.laboratoryService.setStatus(id, LaboratoryStatus.ACTIVE);
  }

  @Patch(":id/suspend")
  suspend(@Param("id") id: string) {
    return this.laboratoryService.setStatus(id, LaboratoryStatus.SUSPENDED);
  }
}
