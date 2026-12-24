import { Injectable, Logger } from "@nestjs/common";
import { ClientEmailConfig } from "./client-email.config";
import { Message, senderHeader } from "./client-email.message";

const TIMEOUT_MS = 15_000;

export type SendResult =
  | { ok: true; id: string | null }
  | { ok: false; retry: boolean; reason: string };

/** Talks to Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Never throws. The reasons it returns are written for laboratory staff; the
 * provider's own answer is not stored or shown, and the client's address is
 * never logged. */
@Injectable()
export class ClientEmailSender {
  private readonly logger = new Logger(ClientEmailSender.name);

  constructor(private readonly config: ClientEmailConfig) {}

  async send(input: {
    laboratoryName: string;
    to: string;
    replyTo: string;
    message: Message;
    /** The same key within a day is delivered once, so a message that was
     * accepted just before a crash is not sent twice when it is retried. */
    idempotencyKey: string;
  }): Promise<SendResult> {
    let response: Response;
    let body: { id?: unknown; name?: unknown } = {};
    try {
      response = await fetch(`${this.config.resendBaseUrl}/emails`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "gemlab-api",
          "Idempotency-Key": input.idempotencyKey,
        },
        body: JSON.stringify({
          from: senderHeader(input.laboratoryName, this.config.fromAddress),
          to: [input.to],
          reply_to: input.replyTo,
          subject: input.message.subject,
          html: input.message.html,
          text: input.message.text,
        }),
      });
      body = ((await response.json().catch(() => ({}))) as typeof body) ?? {};
    } catch {
      this.logger.warn("The e-mail service could not be reached");
      return { ok: false, retry: true, reason: "The e-mail service could not be reached." };
    }

    if (response.ok) {
      return { ok: true, id: typeof body.id === "string" ? body.id : null };
    }

    const name = typeof body.name === "string" && /^[a-z_]{1,60}$/.test(body.name) ? body.name : "no name";
    this.logger.warn(`The e-mail service answered ${response.status} (${name})`);
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        retry: true,
        reason: "The e-mail service refused this server's settings. Whoever runs the server needs to check them.",
      };
    }
    if (response.status === 429) {
      return { ok: false, retry: true, reason: "The e-mail service's sending limit was reached." };
    }
    if (response.status === 409 || response.status >= 500) {
      return { ok: false, retry: true, reason: "The e-mail service had a temporary problem." };
    }
    return {
      ok: false,
      retry: false,
      reason: "The e-mail service refused this message. Check that the client's e-mail address is correct.",
    };
  }
}
