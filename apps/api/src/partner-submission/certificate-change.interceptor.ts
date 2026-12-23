import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Observable, concatMap } from "rxjs";
import { TenantJwtPayload } from "../auth/types";
import { CertificateController } from "../certificate/certificate.controller";
import { PartnerSubmissionService } from "./partner-submission.service";

/**
 * The prompt half of "a certificate was issued -> the partner's request
 * becomes CERTIFIED": after any state-changing staff call on
 * CertificateController (issue today; revoke / amend whenever those are
 * added there) has SUCCEEDED, reconcile this laboratory's partner requests
 * against its certificates.
 *
 * Registered once as a global interceptor by PartnerSubmissionModule and
 * keyed on the controller class, so the certificate module itself is not
 * touched and does not know partner requests exist. It only listens:
 *
 *  - it runs after the handler's own transaction has committed and never
 *    alters the response;
 *  - a failure here is logged and swallowed — issuing a certificate must
 *    never fail because of a partner-side bookkeeping problem;
 *  - it is not the only trigger: every submission read reconciles too
 *    (PartnerSubmissionService.syncCertificateState), so a certificate
 *    changed by a path this does not see is still picked up.
 */
@Injectable()
export class CertificateChangeInterceptor implements NestInterceptor {
  constructor(private readonly partnerSubmissionService: PartnerSubmissionService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http" || context.getClass() !== CertificateController) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as TenantJwtPayload | undefined;
    if (request.method === "GET" || !user?.laboratoryId) {
      return next.handle();
    }

    return next.handle().pipe(
      concatMap(async (body: unknown) => {
        await this.partnerSubmissionService.syncCertificateStateQuietly(user.laboratoryId, user.sub);
        return body;
      }),
    );
  }
}
