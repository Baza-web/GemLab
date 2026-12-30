import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { PARTNER_API_MOUNT_PATH, partnerJsonBodyParser } from "./partner/partner-body-limit";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // The Stripe webhook is signed over the exact bytes received.
    rawBody: true,
  });

  // Behind a reverse proxy (production — see DEPLOY.md) the socket peer is
  // the proxy container, not the visitor. TRUST_PROXY names the hops whose
  // X-Forwarded-For may be believed (Express "trust proxy" syntax), so that
  // `req.ip` — recorded on every public verification — is the real client
  // address. Unset (local dev, tests): Express's default, trust nothing.
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy) {
    app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // reject unknown fields (docs/security-plan.md)
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({ origin: process.env.CORS_ORIGIN?.split(",") ?? true, credentials: true });
  // Partner API bodies are capped at 64 KB (docs/partner-api.md "Limits").
  app.use(PARTNER_API_MOUNT_PATH, partnerJsonBodyParser());
  // Everything else: a full certificate design (four pages of placed text)
  // is bigger than Express's default of 100 KB. After the partner parser, so
  // that one keeps its own cap.
  app.useBodyParser("json", { limit: "512kb" });

  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`GEM LABS API listening on port ${port}`);
}

bootstrap();
