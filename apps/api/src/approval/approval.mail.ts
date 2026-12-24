import { Injectable, Logger } from "@nestjs/common";
import { isEmail } from "class-validator";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { escapeHtml, Message, oneLine } from "../client-email/client-email.message";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { HourlyLimit } from "../common/hourly-limit";

/** The two e-mails around an approval: to the platform owner when somebody
 * signs up, and to the laboratory when it may start. */
@Injectable()
export class ApprovalMail {
  private readonly logger = new Logger(ApprovalMail.name);
  /** Over all sign-ups, so a flood of them never floods the owner's inbox.
   * Every one is on the page. */
  private readonly notices = new HourlyLimit(20, "Too many notices");

  constructor(
    private readonly emailConfig: ClientEmailConfig,
    private readonly sender: ClientEmailSender,
  ) {}

  private get appBase(): string {
    return (process.env.GEMLABOS_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
  }

  async approved(laboratory: { id: string; slug: string; to: string }): Promise<boolean> {
    // The sign-in name only: the laboratory's own name was typed by whoever
    // signed up, and must not speak through our e-mail.
    const url = `${this.appBase}/login?lab=${encodeURIComponent(laboratory.slug)}`;
    const lines = [
      "Your laboratory has been checked and is ready.",
      `Your sign-in name: ${laboratory.slug}`,
      "Sign in to get started.",
    ];
    return this.send(laboratory.to, `approved-${laboratory.id}`, {
      subject: "Your laboratory is ready in GemLab OS",
      text: [...lines, url].join("\n\n"),
      html: this.html(lines, url, "Sign in"),
    });
  }

  /** Tells the platform owner that someone is waiting. Never throws: signing
   * up must not depend on it. */
  async announce(laboratory: { id: string; name: string; country: string; owner: string; email: string }): Promise<void> {
    const to = process.env.SIGNUP_NOTICE_EMAIL?.trim();
    if (!to) return;
    const lines = [
      "A new laboratory has signed up and is waiting for you.",
      `Laboratory: ${oneLine(laboratory.name)}`,
      `Country: ${oneLine(laboratory.country)}`,
      `Owner: ${oneLine(laboratory.owner)}, ${laboratory.email}`,
      "Check that they are who they say before you approve.",
    ];
    const url = `${this.appBase}/admin`;
    try {
      this.notices.take("all");
      await this.send(to, `signup-${laboratory.id}`, {
        subject: "New laboratory waiting for approval",
        text: [...lines, url].join("\n\n"),
        html: this.html(lines, url, "Open the list"),
      });
    } catch {
      this.logger.warn("The notice of a new laboratory was not sent");
    }
  }

  private html(lines: string[], url: string, button: string): string {
    return `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1530;max-width:520px">
${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")}
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#f2896b;color:#1f1530;font-weight:bold;text-decoration:none">${button}</a></p>
</div>`;
  }

  private async send(to: string, idempotencyKey: string, message: Message): Promise<boolean> {
    const { apiKey, fromAddress } = this.emailConfig;
    if (!apiKey || !isEmail(fromAddress) || !isEmail(to) || !this.appBase) return false;
    const result = await this.sender.send({ laboratoryName: "GemLab OS", to, replyTo: fromAddress, idempotencyKey, message });
    return result.ok;
  }
}
