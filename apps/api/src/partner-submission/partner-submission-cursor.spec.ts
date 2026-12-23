import { BadRequestException } from "@nestjs/common";
import { decodeSubmissionCursor, encodeSubmissionCursor } from "./partner-submission-cursor";

describe("submission list cursor", () => {
  it("round-trips updatedAt (to the millisecond) and id", () => {
    const cursor = { updatedAt: new Date("2026-12-23T06:10:00.123Z"), id: "ckv2f0abc0000xyz" };
    const decoded = decodeSubmissionCursor(encodeSubmissionCursor(cursor));
    expect(decoded.updatedAt.toISOString()).toBe("2026-12-23T06:10:00.123Z");
    expect(decoded.id).toBe("ckv2f0abc0000xyz");
  });

  it("is URL-safe without escaping", () => {
    const encoded = encodeSubmissionCursor({ updatedAt: new Date(), id: "ckv2f0abc0000xyz" });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    "",
    "not-a-cursor",
    Buffer.from("no separator").toString("base64url"),
    Buffer.from("|ckv2f0abc").toString("base64url"),
    Buffer.from("2026-12-23T06:10:00.123Z|").toString("base64url"),
    Buffer.from("yesterday|ckv2f0abc").toString("base64url"),
    Buffer.from(`2026-12-23T06:10:00.123Z|${"x".repeat(65)}`).toString("base64url"),
  ])("rejects a malformed cursor (%s) with a 400", (raw) => {
    expect(() => decodeSubmissionCursor(raw)).toThrow(BadRequestException);
  });
});
