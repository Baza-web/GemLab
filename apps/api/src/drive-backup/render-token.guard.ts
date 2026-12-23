import { CanActivate, ExecutionContext, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { RenderTokenService } from "./render-token.service";

export const RENDER_TOKEN_HEADER = "x-render-token";

export interface RenderContext {
  certificateId: string;
  laboratoryId: string;
}

/**
 * The ONLY credential the render-data endpoint accepts. A staff bearer
 * token, a partner API key or a platform token do nothing here: this guard
 * does not look at the Authorization header at all.
 *
 *  - no / malformed / forged / expired token -> 401;
 *  - a valid token for certificate A used on certificate B -> 404 (the
 *    token is real, but it does not open that resource — and which
 *    certificate ids exist is not revealed).
 *
 * The laboratory id used downstream comes from the signed token, never
 * from the request.
 */
@Injectable()
export class RenderTokenGuard implements CanActivate {
  constructor(private readonly renderTokens: RenderTokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const header = request.headers?.[RENDER_TOKEN_HEADER];
    const token = Array.isArray(header) ? header[0] : header;

    let verified: RenderContext;
    try {
      verified = this.renderTokens.verify(token);
    } catch {
      throw new UnauthorizedException("A valid render token is required");
    }

    if (request.params?.id !== verified.certificateId) {
      throw new NotFoundException("Certificate not found");
    }

    request.renderContext = verified;
    return true;
  }
}
