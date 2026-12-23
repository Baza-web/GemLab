import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PartnerCredentialService } from "../../partner-credential/partner-credential.service";
import { PARTNER_SCOPE_KEY } from "../decorators/require-partner-scope.decorator";
import { PartnerAuthContext } from "../types";
import { PartnerScopeGuard } from "./partner-scope.guard";

function makeContext(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => ({}) as any,
    getClass: () => ({}) as any,
  } as unknown as ExecutionContext;
}

function makePartner(scopes: string[]): PartnerAuthContext {
  return { laboratoryId: "lab-1", credentialId: "cred-1", credentialName: "ERP", partnerGroupId: "cred-1", scopes, authType: "partner" };
}

function makeGuard(required: string | undefined) {
  const reflector = { getAllAndOverride: jest.fn(() => required) } as unknown as Reflector;
  // The real scope comparison — it needs no database.
  const service = new PartnerCredentialService(undefined as never);
  return { guard: new PartnerScopeGuard(reflector, service), reflector };
}

describe("PartnerScopeGuard", () => {
  it("allows a partner that holds the required scope", () => {
    const { guard } = makeGuard("partner:certificates:read");
    expect(guard.canActivate(makeContext(makePartner(["partner:ping", "partner:certificates:read"])))).toBe(true);
  });

  it("rejects a partner that lacks the required scope, naming it", () => {
    const { guard } = makeGuard("partner:submissions:write");
    expect(() => guard.canActivate(makeContext(makePartner(["partner:submissions:read"])))).toThrow(
      new ForbiddenException("Missing required scope: partner:submissions:write"),
    );
  });

  it("grants nothing by implication: write does not include read, and nothing includes ping", () => {
    expect(() =>
      makeGuard("partner:submissions:read").guard.canActivate(makeContext(makePartner(["partner:submissions:write"]))),
    ).toThrow(ForbiddenException);
    expect(() =>
      makeGuard("partner:ping").guard.canActivate(
        makeContext(makePartner(["partner:certificates:read", "partner:submissions:write", "partner:submissions:read"])),
      ),
    ).toThrow(ForbiddenException);
  });

  it("fails closed: a handler that declares no scope is refused, even for a key holding every scope", () => {
    const { guard } = makeGuard(undefined);
    expect(() =>
      guard.canActivate(
        makeContext(
          makePartner([
            "partner:ping",
            "partner:certificates:read",
            "partner:submissions:write",
            "partner:submissions:read",
          ]),
        ),
      ),
    ).toThrow(ForbiddenException);
  });

  it("rejects when there is no partner context, or the principal is a tenant user", () => {
    const { guard } = makeGuard("partner:ping");
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(ForbiddenException);
    const tenantUser = { sub: "u", laboratoryId: "lab-1", scope: "tenant", roles: [], permissions: ["partner:ping"] };
    expect(() => guard.canActivate(makeContext(tenantUser))).toThrow(ForbiddenException);
  });

  it("uses the exact PARTNER_SCOPE_KEY metadata key (regression guard for the decorator contract)", () => {
    const { guard, reflector } = makeGuard("partner:ping");
    guard.canActivate(makeContext(makePartner(["partner:ping"])));
    expect((reflector.getAllAndOverride as jest.Mock).mock.calls[0][0]).toBe(PARTNER_SCOPE_KEY);
    expect(PARTNER_SCOPE_KEY).toBe("gemlab:required-partner-scope");
  });
});
