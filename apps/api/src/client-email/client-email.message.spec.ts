import { buildMessage, MessageInput, oneLine, senderHeader } from "./client-email.message";

const base: MessageInput = {
  kind: "READY",
  laboratory: { name: "Gem Research Laboratory", timezone: "Asia/Colombo" },
  clientName: "Example Gems",
  certificates: [
    { certificateNumber: "GRL-2026-000001", item: "Blue Sapphire, 2.35 ct", issuedAt: new Date("2026-12-23T20:00:00Z") },
  ],
  verificationBaseUrl: "https://lab.example.com/verify",
};

describe("client e-mail message", () => {
  it("names the certificate, the item, the local issue date and the check link", () => {
    const { subject, html, text } = buildMessage(base);
    expect(subject).toBe("Certificate GRL-2026-000001 is ready - Gem Research Laboratory");
    for (const part of [html, text]) {
      expect(part).toContain("Blue Sapphire, 2.35 ct");
      expect(part).toContain("24 December 2026"); // already the 24th in Colombo
      expect(part).toContain("https://lab.example.com/verify/GRL-2026-000001");
    }
  });

  it("covers several certificates in one message", () => {
    const { subject, text } = buildMessage({
      ...base,
      certificates: [...base.certificates, { certificateNumber: "GRL-2026-000002", item: "Ruby", issuedAt: null }],
    });
    expect(subject).toBe("2 certificates are ready - Gem Research Laboratory");
    expect(text).toContain("GRL-2026-000001");
    expect(text).toContain("GRL-2026-000002");
  });

  it("says it has left the laboratory when dispatched", () => {
    expect(buildMessage({ ...base, kind: "DISPATCHED" }).subject).toBe(
      "Certificate GRL-2026-000001 has left the laboratory - Gem Research Laboratory",
    );
  });

  it("escapes everything people typed", () => {
    const { html } = buildMessage({
      ...base,
      laboratory: { name: `Lab <img src=x onerror=alert(1)> & "Co"`, timezone: "UTC" },
      clientName: "<script>alert(1)</script>",
      certificates: [{ certificateNumber: `A"B<C`, item: "<b>x</b>", issuedAt: null }],
    });
    expect(html).not.toMatch(/<img|<script|<b>/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("https://lab.example.com/verify/A%22B%3CC");
  });

  it("cannot be used to add headers or a second sender", () => {
    const nasty = 'Lab\r\nBcc: a@example.com\n", <evil@example.com>';
    expect(buildMessage({ ...base, laboratory: { name: nasty, timezone: "UTC" } }).subject).not.toMatch(/[\r\n]/);
    const header = senderHeader(nasty, "lab@example.com");
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.match(/</g)).toHaveLength(1);
    expect(header.match(/"/g)).toHaveLength(2);
    expect(header.endsWith('" <lab@example.com>')).toBe(true);
    expect(senderHeader("<>", "lab@example.com")).toBe("lab@example.com");
  });

  it("falls back to UTC for an unknown timezone", () => {
    expect(buildMessage({ ...base, laboratory: { name: "L", timezone: "Nowhere/Land" } }).text).toContain("23 December 2026");
  });

  it("shortens very long values", () => {
    expect(oneLine("x".repeat(500), 10)).toHaveLength(10);
  });
});
