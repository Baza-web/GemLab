import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { JwtPlatformAuthGuard } from "../auth/guards/jwt-platform-auth.guard";
import { DemoRequestService } from "./demo-request.service";
import { CreateDemoRequestDto } from "./dto/create-demo-request.dto";

/** No guards — intentionally public: the website's "Book a demo" form. */
@Controller("public/demo-requests")
export class PublicDemoRequestController {
  constructor(private readonly demoRequests: DemoRequestService) {}

  @Post()
  create(@Body() dto: CreateDemoRequestDto, @Req() req: Request) {
    return this.demoRequests.create(dto, req.ip ?? "unknown");
  }
}

/** Super Admin only: these are people's contact details. */
@UseGuards(JwtPlatformAuthGuard)
@Controller("platform/demo-requests")
export class PlatformDemoRequestController {
  constructor(private readonly demoRequests: DemoRequestService) {}

  @Get()
  findAll() {
    return this.demoRequests.findAll();
  }

  @Patch(":id/handled")
  markHandled(@Param("id") id: string) {
    return this.demoRequests.markHandled(id);
  }
}
