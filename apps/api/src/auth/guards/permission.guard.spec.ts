import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PermissionGuard } from "./permission.guard";
import { PERMISSION_KEY } from "../decorators/require-permission.decorator";
import { TenantJwtPayload } from "../types";

function makeContext(user: TenantJwtPayload | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => ({}) as any,
    getClass: () => ({}) as any,
  } as unknown as ExecutionContext;
}

function makeUser(permissions: string[]): TenantJwtPayload {
  return {
    sub: "user-1",
    laboratoryId: "lab-1",
    scope: "tenant",
    roles: ["LABORATORY_OWNER"],
    permissions,
  };
}

describe("PermissionGuard", () => {
  it("allows the request through when the handler requires no permission", () => {
    const reflector = { getAllAndOverride: () => undefined } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);

    expect(guard.canActivate(makeContext(undefined))).toBe(true);
  });

  it("allows the request when the user holds the required permission", () => {
    const reflector = { getAllAndOverride: () => "laboratory:read" } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);

    expect(guard.canActivate(makeContext(makeUser(["laboratory:read"])))).toBe(true);
  });

  it("rejects the request when the user lacks the required permission", () => {
    const reflector = { getAllAndOverride: () => "laboratory:update" } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);

    expect(() => guard.canActivate(makeContext(makeUser(["laboratory:read"])))).toThrow(
      ForbiddenException,
    );
  });

  it("rejects the request when there is no authenticated user at all", () => {
    const reflector = { getAllAndOverride: () => "laboratory:read" } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);

    expect(() => guard.canActivate(makeContext(undefined))).toThrow(ForbiddenException);
  });

  it("uses the exact PERMISSION_KEY metadata key (regression guard for the decorator contract)", () => {
    expect(PERMISSION_KEY).toBe("gemlab:required-permission");
  });
});
