import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { PartnerAuthContext } from "../types";

/** Mirrors `@CurrentUser()` for the Partner API auth context attached by
 * `PartnerAuthGuard` (docs/architecture.md §6). */
export const CurrentPartner = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): PartnerAuthContext => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as PartnerAuthContext;
  },
);
