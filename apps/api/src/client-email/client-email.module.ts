import { Module } from "@nestjs/common";
import { ClientEmailController } from "./client-email.controller";
import { ClientEmailProcessor } from "./client-email.processor";
import { ClientEmailQueueModule } from "./client-email-queue.module";
import { ClientEmailSender } from "./client-email.sender";
import { ClientEmailService } from "./client-email.service";
import { ClientEmailWorker } from "./client-email.worker";

/** E-mails from a laboratory to its own clients (docs/client-emails.md).
 * The certificate modules depend only on ClientEmailQueueModule. */
@Module({
  imports: [ClientEmailQueueModule],
  controllers: [ClientEmailController],
  providers: [ClientEmailSender, ClientEmailProcessor, ClientEmailWorker, ClientEmailService],
})
export class ClientEmailModule {}
