import { Module } from "@nestjs/common";
import { ClientEmailConfig } from "./client-email.config";
import { ClientEmailQueueService } from "./client-email-queue.service";

/** The part of the client e-mails other modules may depend on: "this
 * certificate reached a step the client may want to hear about". */
@Module({
  providers: [ClientEmailConfig, ClientEmailQueueService],
  exports: [ClientEmailConfig, ClientEmailQueueService],
})
export class ClientEmailQueueModule {}
