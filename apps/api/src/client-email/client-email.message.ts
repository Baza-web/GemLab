import { ClientEmailKind } from "@prisma/client";

export interface MessageCertificate {
  certificateNumber: string;
  item: string;
  issuedAt: Date | null;
}

export interface MessageInput {
  kind: ClientEmailKind;
  laboratory: { name: string; timezone: string };
  clientName: string;
  certificates: MessageCertificate[];
  verificationBaseUrl: string;
}

export interface Message {
  subject: string;
  html: string;
  text: string;
}

/** One line, no control characters: names and descriptions are typed by
 * people, and a line break in a subject or sender name could otherwise start
 * a new e-mail header. */
export function oneLine(value: string, max = 120): string {
  const clean = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `"Gem Research Laboratory" <certificates@…>` — quoted, so a comma or an
 * angle bracket in a laboratory's name cannot add a second address. */
export function senderHeader(laboratoryName: string, address: string): string {
  const name = oneLine(laboratoryName, 70).replace(/["\\<>]/g, "");
  return name ? `"${name}" <${address}>` : address;
}

function formatDate(date: Date | null, timeZone: string): string {
  if (!date) return "";
  const options = { day: "numeric", month: "long", year: "numeric" } as const;
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(date);
  }
}

export function buildMessage(input: MessageInput): Message {
  const lab = oneLine(input.laboratory.name);
  const client = oneLine(input.clientName, 80);
  const many = input.certificates.length > 1;
  const count = input.certificates.length;
  const rows = input.certificates.map((certificate) => ({
    number: certificate.certificateNumber,
    item: oneLine(certificate.item),
    issued: formatDate(certificate.issuedAt, input.laboratory.timezone),
    url: `${input.verificationBaseUrl}/${encodeURIComponent(certificate.certificateNumber)}`,
  }));

  const dispatched = input.kind === ClientEmailKind.DISPATCHED;
  const heading = dispatched
    ? many
      ? `${count} certificates have left the laboratory`
      : "Your certificate has left the laboratory"
    : many
      ? `${count} certificates are ready`
      : "Your certificate is ready";
  const intro = dispatched
    ? `${lab} has sent out the certificate${many ? "s" : ""} below.`
    : `${lab} has completed the certificate${many ? "s" : ""} below.`;
  const check = `You can check ${many ? "each one" : "it"} online at any time, and share the same link with your buyer.`;
  const contact = `Questions about collection, delivery or the result? Just reply to this e-mail and it reaches ${lab}.`;
  const why = `You receive this because ${lab} has you on file as the client for ${many ? "these items" : "this item"}. If you do not want these e-mails, reply and ask them to stop.`;

  const subject = oneLine(
    many
      ? `${heading} - ${lab}`
      : dispatched
        ? `Certificate ${rows[0].number} has left the laboratory - ${lab}`
        : `Certificate ${rows[0].number} is ready - ${lab}`,
    200,
  );

  const text = [
    `Dear ${client},`,
    "",
    intro,
    "",
    ...rows.flatMap((row) => [
      `${row.number}${row.item ? ` - ${row.item}` : ""}`,
      ...(row.issued ? [`Issued ${row.issued}`] : []),
      row.url,
      "",
    ]),
    check,
    "",
    contact,
    "",
    lab,
    "",
    "--",
    why,
  ].join("\n");

  const font = "font-family:Helvetica,Arial,sans-serif;";
  const rowHtml = rows
    .map(
      (row) => `
          <tr>
            <td style="${font}padding:16px 0;border-top:1px solid #e3e6ec;">
              <div style="font-size:16px;line-height:24px;font-weight:bold;color:#14213d;">${escapeHtml(row.number)}</div>
              ${row.item ? `<div style="font-size:15px;line-height:22px;color:#33415c;">${escapeHtml(row.item)}</div>` : ""}
              ${row.issued ? `<div style="font-size:14px;line-height:21px;color:#566079;">Issued ${escapeHtml(row.issued)}</div>` : ""}
              <div style="padding-top:8px;"><a href="${escapeHtml(row.url)}" style="font-size:15px;line-height:22px;color:#1f3f94;font-weight:bold;">Check certificate ${escapeHtml(row.number)}</a></div>
            </td>
          </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f2f4f8;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f8;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e3e6ec;border-radius:8px;">
        <tr><td style="padding:28px 28px 8px;">
          <div style="${font}font-size:14px;line-height:20px;color:#566079;">${escapeHtml(lab)}</div>
          <h1 style="${font}margin:6px 0 16px;font-size:22px;line-height:30px;color:#14213d;">${escapeHtml(heading)}</h1>
          <p style="${font}margin:0 0 8px;font-size:15px;line-height:23px;color:#33415c;">Dear ${escapeHtml(client)},</p>
          <p style="${font}margin:0 0 18px;font-size:15px;line-height:23px;color:#33415c;">${escapeHtml(intro)}</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowHtml}
          </table>
          <p style="${font}margin:14px 0 0;padding-top:16px;border-top:1px solid #e3e6ec;font-size:15px;line-height:23px;color:#33415c;">${escapeHtml(check)}</p>
          <p style="${font}margin:12px 0 20px;font-size:15px;line-height:23px;color:#33415c;">${escapeHtml(contact)}</p>
        </td></tr>
      </table>
      <p style="${font}max-width:504px;margin:16px auto 0;font-size:13px;line-height:19px;color:#566079;">${escapeHtml(why)}</p>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}
