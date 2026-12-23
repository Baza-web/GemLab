import { ConfigService } from "@nestjs/config";
import { PartnerRateLimiter } from "./partner-rate-limiter.service";

function makeLimiter(configured?: string) {
  const config = { get: () => configured } as unknown as ConfigService;
  return new PartnerRateLimiter(config);
}

describe("PartnerRateLimiter", () => {
  const T0 = 1_800_000_000_000;

  it("defaults to 60 per minute, and ignores a missing or nonsensical setting", () => {
    expect(makeLimiter().limit).toBe(60);
    expect(makeLimiter("").limit).toBe(60);
    expect(makeLimiter("0").limit).toBe(60);
    expect(makeLimiter("-5").limit).toBe(60);
    expect(makeLimiter("lots").limit).toBe(60);
    expect(makeLimiter("120").limit).toBe(120);
  });

  it("lets 60 requests through inside a minute and refuses the 61st", () => {
    const limiter = makeLimiter();
    for (let i = 0; i < 60; i++) {
      expect(limiter.consume("key", T0 + i * 100)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    }
    const refused = limiter.consume("key", T0 + 6_000);
    expect(refused.allowed).toBe(false);
    // The oldest counted request (T0) leaves the window at T0 + 60s -> 54s away.
    expect(refused.retryAfterSeconds).toBe(54);
  });

  it("is a sliding window: capacity returns as the oldest requests age out, one at a time", () => {
    const limiter = makeLimiter("3");
    limiter.consume("key", T0);
    limiter.consume("key", T0 + 10_000);
    limiter.consume("key", T0 + 20_000);
    expect(limiter.consume("key", T0 + 59_999).allowed).toBe(false);
    expect(limiter.consume("key", T0 + 60_000).allowed).toBe(true); // T0 aged out
    expect(limiter.consume("key", T0 + 60_001).allowed).toBe(false); // next slot frees at T0+70s
    expect(limiter.consume("key", T0 + 60_001).retryAfterSeconds).toBe(10);
    expect(limiter.consume("key", T0 + 70_000).allowed).toBe(true);
  });

  it("a refused request does not count — waiting Retry-After seconds always gets back in", () => {
    const limiter = makeLimiter("2");
    limiter.consume("key", T0);
    limiter.consume("key", T0 + 1_000);
    // Hammering while limited must not push the window forward.
    for (let i = 0; i < 100; i++) {
      expect(limiter.consume("key", T0 + 2_000 + i).allowed).toBe(false);
    }
    const refused = limiter.consume("key", T0 + 30_000);
    expect(refused.retryAfterSeconds).toBe(30);
    expect(limiter.consume("key", T0 + 30_000 + refused.retryAfterSeconds * 1000).allowed).toBe(true);
  });

  it("Retry-After is never less than one second", () => {
    const limiter = makeLimiter("1");
    limiter.consume("key", T0);
    expect(limiter.consume("key", T0 + 59_999).retryAfterSeconds).toBe(1);
  });

  it("counts each credential separately, and reset forgets one or all", () => {
    const limiter = makeLimiter("1");
    expect(limiter.consume("a", T0).allowed).toBe(true);
    expect(limiter.consume("a", T0 + 1).allowed).toBe(false);
    expect(limiter.consume("b", T0 + 1).allowed).toBe(true);

    limiter.reset("a");
    expect(limiter.consume("a", T0 + 2).allowed).toBe(true);
    expect(limiter.consume("b", T0 + 2).allowed).toBe(false);

    limiter.reset();
    expect(limiter.consume("b", T0 + 3).allowed).toBe(true);
  });
});
