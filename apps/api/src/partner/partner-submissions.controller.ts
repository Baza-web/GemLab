import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { CurrentPartner } from "../auth/decorators/current-partner.decorator";
import { RequirePartnerScope } from "../auth/decorators/require-partner-scope.decorator";
import { PartnerAuthGuard } from "../auth/guards/partner-auth.guard";
import { PartnerScopeGuard } from "../auth/guards/partner-scope.guard";
import { PartnerAuthContext } from "../auth/types";
import { CreatePartnerSubmissionDto } from "../partner-submission/dto/create-partner-submission.dto";
import { ListPartnerSubmissionsQueryDto } from "../partner-submission/dto/list-partner-submissions-query.dto";
import { PartnerSubmissionService } from "../partner-submission/partner-submission.service";
import { PartnerExceptionFilter } from "./partner-exception.filter";
import { PartnerRateLimitGuard } from "./partner-rate-limit.guard";

/**
 * Certification requests, as the partner sees them (docs/partner-api.md
 * "Submission object"). The laboratory's side of the same records is
 * `/api/v1/partner-submissions` (apps/api/src/partner-submission).
 */
@UseGuards(PartnerAuthGuard, PartnerRateLimitGuard, PartnerScopeGuard)
@UseFilters(PartnerExceptionFilter)
@Controller("partner/submissions")
export class PartnerSubmissionsController {
  constructor(private readonly partnerSubmissionService: PartnerSubmissionService) {}

  /** 201 when a request was created, 200 when an open request for the same
   * externalReference already existed and is returned instead. */
  @Post()
  @RequirePartnerScope("partner:submissions:write")
  async create(
    @CurrentPartner() partner: PartnerAuthContext,
    @Body() dto: CreatePartnerSubmissionDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { submission, created } = await this.partnerSubmissionService.createFromPartner(partner, dto);
    response.status(created ? 201 : 200);
    return submission;
  }

  @Get()
  @RequirePartnerScope("partner:submissions:read")
  findAll(@CurrentPartner() partner: PartnerAuthContext, @Query() query: ListPartnerSubmissionsQueryDto) {
    return this.partnerSubmissionService.listForPartner(partner.laboratoryId, query);
  }

  @Get(":id")
  @RequirePartnerScope("partner:submissions:read")
  findOne(@CurrentPartner() partner: PartnerAuthContext, @Param("id") id: string) {
    return this.partnerSubmissionService.findOneForPartner(partner.laboratoryId, id);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @RequirePartnerScope("partner:submissions:write")
  cancel(@CurrentPartner() partner: PartnerAuthContext, @Param("id") id: string) {
    return this.partnerSubmissionService.cancelFromPartner(partner, id);
  }
}
