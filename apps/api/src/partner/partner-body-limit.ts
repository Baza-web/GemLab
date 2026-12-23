import type { NextFunction, Request, RequestHandler, Response } from "express";
import { partnerErrorBody } from "./partner-exception.filter";

/**
 * Express itself is not a direct dependency of this package: it is installed
 * as a dependency of @nestjs/platform-express, and with pnpm's strict
 * node_modules a plain `import ... from "express"` only resolves under the
 * test runner, not in the built server. So it is resolved from where it is
 * actually installed — the same copy Nest's HTTP adapter uses.
 */
function loadExpressJsonParser(): typeof import("express").json {
  const platformExpressEntry = require.resolve("@nestjs/platform-express");
  const expressEntry = require.resolve("express", { paths: [platformExpressEntry] });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- resolved path, see above
  return (require(expressEntry) as typeof import("express")).json;
}

/** docs/partner-api.md "Limits": request bodies ≤ 64 KB. */
export const PARTNER_BODY_LIMIT_BYTES = 64 * 1024;

/** Mount path, relative to the server root (global prefix included). */
export const PARTNER_API_MOUNT_PATH = "/api/v1/partner";

/**
 * JSON body parser for `/api/v1/partner/*` with the contract's 64 KB cap
 * (the API-wide default is 100 KB). Mounted with `app.use(...)` BEFORE the
 * application starts, so it runs ahead of Nest's own body parser, which
 * then sees an already-parsed body and leaves it alone.
 *
 * Because this runs before Nest's router, a rejection here never reaches
 * an exception filter — so the two things that can go wrong (too large,
 * not valid JSON) are answered here, in the partner error shape, rather
 * than falling through to Express's HTML error page.
 */
export function partnerJsonBodyParser(): RequestHandler {
  const parse = loadExpressJsonParser()({ limit: PARTNER_BODY_LIMIT_BYTES });

  return (req: Request, res: Response, next: NextFunction) => {
    parse(req, res, (error?: unknown) => {
      if (!error) {
        next();
        return;
      }
      const type = (error as { type?: string }).type;
      if (type === "entity.too.large") {
        res.status(413).json(partnerErrorBody(413, "Request body is larger than the 64 KB limit"));
        return;
      }
      res.status(400).json(partnerErrorBody(400, "Request body is not valid JSON"));
    });
  };
}
