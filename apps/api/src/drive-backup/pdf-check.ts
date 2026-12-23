import { NestFactory } from "@nestjs/core";
import { CertificateStatus } from "@prisma/client";

/**
 * `gemlab-pdf-check [certificate number]` — makes the PDF copies of one
 * issued certificate exactly as the Google Drive backup would, and reports
 * the result. Nothing is stored or uploaded, and Google does not have to be
 * connected: it answers "will the PDFs work on this server?" beforehand.
 * Without a number it uses the most recently issued certificate.
 */
async function main(): Promise<number> {
  // This short-lived process must not pick up real backup work.
  process.env.DRIVE_BACKUP_WORKER_ENABLED = "false";
  const { AppModule } = await import("../app.module");
  const { PrismaService } = await import("../prisma/prisma.service");
  const { CertificatePdfRenderer } = await import("./certificate-pdf-renderer.service");

  const number = process.argv[2]?.trim().toUpperCase();
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  try {
    const certificate = await app.get(PrismaService).certificate.findFirst({
      where: {
        status: CertificateStatus.ISSUED,
        certificateNumber: number ? number : { not: null },
      },
      orderBy: { issuedAt: "desc" },
      select: { id: true, laboratoryId: true, type: true, certificateNumber: true },
    });
    if (!certificate) {
      console.error(number ? `No issued certificate has the number ${number}.` : "No certificate has been issued yet.");
      return 1;
    }

    const renderer = app.get(CertificatePdfRenderer);
    const layouts = await renderer.layoutsFor(certificate.type);
    console.log(`Certificate ${certificate.certificateNumber}`);
    let made = 0;
    let problems = 0;
    for (const layout of layouts) {
      try {
        const result = await renderer.render(certificate, layout);
        if (!result) {
          console.log(`  --    ${layout.fileLabel}: not printed by this laboratory`);
          continue;
        }
        made += 1;
        if (result.warning) problems += 1;
        const size = result.info.pageSizesMm[0];
        console.log(
          `  ${result.warning ? "CHECK" : "OK   "} ${layout.fileLabel}: ${result.info.pages} page(s), ` +
            `${size?.widthMm} x ${size?.heightMm} mm, ${Math.round(result.pdf.length / 1024)} KB` +
            (result.warning ? ` - ${result.warning}` : ""),
        );
      } catch (error) {
        problems += 1;
        console.log(`  FAIL  ${layout.fileLabel}: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
    if (made === 0 && problems === 0) {
      console.log("  No PDF layout exists for this kind of certificate.");
      return 1;
    }
    return problems === 0 ? 0 : 1;
  } finally {
    await app.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
