import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { STATUS_CODES } from "http";
import type { Response } from "express";

export interface PartnerErrorBody {
  statusCode: number;
  error: string;
  message: string;
}

/** `{ statusCode, error, message }` with `message` always one string —
 * the Partner API's only error shape (docs/partner-api.md). Exported so
 * the body-size middleware, which runs before Nest's router, answers in
 * exactly the same shape. */
export function partnerErrorBody(statusCode: number, message: unknown): PartnerErrorBody {
  const error = STATUS_CODES[statusCode] ?? "Error";
  let text: string;
  if (Array.isArray(message)) {
    text = message.map(String).join("; ");
  } else if (typeof message === "string" && message.length > 0) {
    text = message;
  } else {
    text = error;
  }
  return { statusCode, error, message: text };
}

/**
 * Bound to the partner-authenticated controllers only. Nest's default
 * error body is already `{ statusCode, message, error }`, but a validation
 * failure makes `message` an array of strings; the partner contract
 * promises a single string, so it is joined here. Anything that is not an
 * HttpException becomes a bare 500 with no internal detail.
 */
@Catch()
export class PartnerExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PartnerExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const payload = exception.getResponse();
      const message = typeof payload === "string" ? payload : (payload as { message?: unknown }).message;
      response.status(statusCode).json(partnerErrorBody(statusCode, message ?? exception.message));
      return;
    }

    this.logger.error(
      "Unhandled error on a partner route",
      exception instanceof Error ? exception.stack : String(exception),
    );
    response
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json(partnerErrorBody(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error"));
  }
}
