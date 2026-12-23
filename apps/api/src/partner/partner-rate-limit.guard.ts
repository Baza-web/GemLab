import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from "@nestjs/common";
import type { Response } from "express";
import { PartnerAuthContext } from "../auth/types";
import { PartnerRateLimiter } from "./partner-rate-limiter.service";

/**
 * 60 requests/minute per partner key (docs/partner-api.md "Limits"). Runs
 * after PartnerAuthGuard (it is keyed on the authenticated credential, not
 * on an IP) and before the scope check, so a key hammering a route it is
 * not allowed to call is throttled like any other traffic.
 */
@Injectable()
export class PartnerRateLimitGuard implements CanActivate {
  constructor(private readonly rateLimiter: PartnerRateLimiter) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const partner = http.getRequest().user as PartnerAuthContext | undefined;
    if (!partner?.credentialId) {
      // PartnerAuthGuard always runs first; nothing to key a limit on otherwise.
      return true;
    }

    const decision = this.rateLimiter.consume(partner.credentialId);
    if (decision.allowed) {
      return true;
    }

    http.getResponse<Response>().setHeader("Retry-After", String(decision.retryAfterSeconds));
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: "Too Many Requests",
        message: `Rate limit exceeded (${this.rateLimiter.limit} requests per minute per key). Retry in ${decision.retryAfterSeconds} seconds.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
