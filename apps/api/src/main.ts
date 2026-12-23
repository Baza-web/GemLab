import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { AppModule } from "./app.module";
import { PARTNER_API_MOUNT_PATH, partnerJsonBodyParser } from "./partner/partner-body-limit";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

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

  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`GEM LABS API listening on port ${port}`);
}

bootstrap();
