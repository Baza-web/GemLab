import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { TenantJwtPayload } from "../types";

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantJwtPayload => {
  const request = ctx.switchToHttp().getRequest();
  return request.user as TenantJwtPayload;
});
