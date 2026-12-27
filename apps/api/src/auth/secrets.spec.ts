import { getRequiredAuthSecret } from "./secrets";

describe("getRequiredAuthSecret", () => {
  const originalValue = process.env.TEST_AUTH_SECRET;

  afterEach(() => {
    if (originalValue === undefined) {
      delete process.env.TEST_AUTH_SECRET;
    } else {
      process.env.TEST_AUTH_SECRET = originalValue;
    }
  });

  it("rejects a missing secret", () => {
    delete process.env.TEST_AUTH_SECRET;
    expect(() => getRequiredAuthSecret("TEST_AUTH_SECRET")).toThrow(
      "TEST_AUTH_SECRET must be configured with at least 32 characters",
    );
  });

  it("rejects a secret shorter than 32 characters", () => {
    process.env.TEST_AUTH_SECRET = "short-secret";
    expect(() => getRequiredAuthSecret("TEST_AUTH_SECRET")).toThrow(
      "TEST_AUTH_SECRET must be configured with at least 32 characters",
    );
  });

  it("accepts a configured secret with at least 32 characters", () => {
    const secret = "a".repeat(32);
    process.env.TEST_AUTH_SECRET = secret;
    expect(getRequiredAuthSecret("TEST_AUTH_SECRET")).toBe(secret);
  });
});
