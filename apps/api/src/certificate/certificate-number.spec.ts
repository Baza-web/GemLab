import { BadRequestException } from "@nestjs/common";
import { MANUAL_CERTIFICATE_NUMBER_RULE, normalizeManualCertificateNumber } from "./certificate-number";

describe("normalizeManualCertificateNumber", () => {
  it.each([undefined, null, "", "   ", "\t\n"])("treats %p as 'generate automatically'", (raw) => {
    expect(normalizeManualCertificateNumber(raw)).toBeNull();
  });

  it("trims and upper-cases a usable number", () => {
    expect(normalizeManualCertificateNumber("  grl-2026-000123 ")).toBe("GRL-2026-000123");
    expect(normalizeManualCertificateNumber("abc")).toBe("ABC");
    expect(normalizeManualCertificateNumber("9".repeat(32))).toBe("9".repeat(32));
  });

  it.each([
    "AB",
    "A".repeat(33),
    "-ABC",
    "GRL 2026",
    "GRL/2026/1",
    "GRL\\2026",
    "GRL.2026",
    "GRL_2026",
    "GRL%2F1",
    "GRL?x=1",
    "GRL#1",
    "ＧＲＬ-1",
    "GRL-१२३",
  ])("rejects %p with the human-readable rule", (raw) => {
    expect(() => normalizeManualCertificateNumber(raw)).toThrow(BadRequestException);
    expect(() => normalizeManualCertificateNumber(raw)).toThrow(MANUAL_CERTIFICATE_NUMBER_RULE);
  });
});
