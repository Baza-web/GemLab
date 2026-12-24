import { Controller, Get, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { JwtPlatformAuthGuard } from "../auth/guards/jwt-platform-auth.guard";
import { PlatformJwtPayload } from "../auth/types";
import { ApprovalService } from "./approval.service";

/** Super Admin only: names and e-mail addresses of every laboratory. */
@UseGuards(JwtPlatformAuthGuard)
@Controller("platform/approvals")
export class ApprovalController {
  constructor(private readonly approvals: ApprovalService) {}

  @Get()
  list() {
    return this.approvals.list();
  }

  @Post(":id/approve")
  @HttpCode(200)
  approve(@Param("id") id: string, @Req() req: { user: PlatformJwtPayload }) {
    return this.approvals.decide(id, "APPROVE", req.user.sub);
  }

  @Post(":id/hold")
  @HttpCode(200)
  hold(@Param("id") id: string, @Req() req: { user: PlatformJwtPayload }) {
    return this.approvals.decide(id, "HOLD", req.user.sub);
  }
}
