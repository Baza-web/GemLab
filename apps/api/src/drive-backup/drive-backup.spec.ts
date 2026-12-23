import { randomBytes } from "crypto";
import { CertificateStatus } from "@prisma/client";
import { backoffDelayMs, MAX_BACKUP_ATTEMPTS } from "./backup-backoff";
import { BACKUP_RECORD_SCHEMA_VERSION, buildBackupRecord, nextStatusHistory } from "./backup-record";
import { issueYear, safeDriveName } from "./certificate-backup.processor";
import { classifyGoogleResponse, extractGoogleReason, networkError } from "./google-errors";
import { inspectPdf, isPdf } from "./pdf-inspect";
import { RenderTokenService } from "./render-token.service";
import { deriveSigningKey, SignedTokenError, signToken, verifyToken } from "./signed-token";
import { decryptSecret, encryptSecret, TokenCryptoError } from "./token-crypto";

describe("token-crypto (refresh token at rest)", () => {
  const key = randomBytes(32);
  const secret = "1//refresh-token-value-for-tests";

  it("round-trips and never stores the plaintext", () => {
    const stored = encryptSecret(secret, key);
    expect(stored.startsWith("v1:")).toBe(true);
    expect(stored).not.toContain(secret);
    expect(Buffer.from(stored.split(":")[3], "base64").toString("utf8")).not.toContain(secret);
    expect(decryptSecret(stored, key)).toBe(secret);
  });

  it("uses a fresh random IV for every value", () => {
    const a = encryptSecret(secret, key);
    const b = encryptSecret(secret, key);
    expect(a).not.toBe(b);
    expect(a.split(":")[1]).not.toBe(b.split(":")[1]);
    expect(Buffer.from(a.split(":")[1], "base64")).toHaveLength(12);
    expect(Buffer.from(a.split(":")[2], "base64")).toHaveLength(16);
  });

  it("rejects a modified ciphertext, a modified tag and the wrong key (authenticated)", () => {
    const [version, iv, tag, data] = encryptSecret(secret, key).split(":");
    const flip = (b64: string) => {
      const bytes = Buffer.from(b64, "base64");
      bytes[0] ^= 0x01;
      return bytes.toString("base64");
    };
    expect(() => decryptSecret([version, iv, tag, flip(data)].join(":"), key)).toThrow(TokenCryptoError);
    expect(() => decryptSecret([version, iv, flip(tag), data].join(":"), key)).toThrow(TokenCryptoError);
    expect(() => decryptSecret([version, iv, tag, data].join(":"), randomBytes(32))).toThrow(TokenCryptoError);
  });

  it("refuses a key that is not 32 bytes and a value in an unknown format", () => {
    expect(() => encryptSecret(secret, randomBytes(16))).toThrow(TokenCryptoError);
    expect(() => decryptSecret("not-a-stored-value", key)).toThrow(TokenCryptoError);
    expect(() => decryptSecret("v2:a:b:c", key)).toThrow(TokenCryptoError);
  });

  it("never puts the secret in an error message", () => {
    const stored = encryptSecret(secret, key);
    try {
      decryptSecret(stored, randomBytes(32));
      throw new Error("expected a failure");
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
      expect((error as Error).message).not.toContain(stored);
    }
  });
});

describe("signed-token (OAuth state, render token)", () => {
  const key = deriveSigningKey("a-server-side-secret-value", "purpose-a");
  const future = () => Math.floor(Date.now() / 1000) + 60;

  it("verifies its own tokens and returns the claims", () => {
    const token = signToken({ exp: future(), c: "cert-1", l: "lab-1" }, key, "purpose-a");
    expect(verifyToken<{ exp: number; c: string; l: string }>(token, key, "purpose-a")).toMatchObject({
      c: "cert-1",
      l: "lab-1",
    });
  });

  it("rejects an expired token", () => {
    const token = signToken({ exp: Math.floor(Date.now() / 1000) - 1 }, key, "purpose-a");
    expect(() => verifyToken(token, key, "purpose-a")).toThrow(SignedTokenError);
    try {
      verifyToken(token, key, "purpose-a");
    } catch (error) {
      expect((error as SignedTokenError).reason).toBe("expired");
    }
  });

  it("rejects a token whose payload was changed", () => {
    const token = signToken({ exp: future(), c: "cert-1" }, key, "purpose-a");
    const [, mac] = token.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ exp: future(), c: "cert-2" })).toString("base64url");
    expect(() => verifyToken(`${forgedPayload}.${mac}`, key, "purpose-a")).toThrow(SignedTokenError);
  });

  it("is bound to its purpose: the same key cannot verify it for another purpose", () => {
    const token = signToken({ exp: future() }, key, "purpose-a");
    expect(() => verifyToken(token, key, "purpose-b")).toThrow(SignedTokenError);
  });

  it("derives a different key per purpose from the same secret", () => {
    const other = deriveSigningKey("a-server-side-secret-value", "purpose-b");
    expect(other.equals(key)).toBe(false);
    const token = signToken({ exp: future() }, key, "purpose-a");
    expect(() => verifyToken(token, other, "purpose-a")).toThrow(SignedTokenError);
  });

  it("rejects anything that is not a token", () => {
    for (const value of [undefined, null, "", "abc", "a.b.c", 42, {}, "!!!.???"]) {
      expect(() => verifyToken(value, key, "purpose-a")).toThrow(SignedTokenError);
    }
  });
});

describe("RenderTokenService", () => {
  const service = new RenderTokenService();

  it("binds a token to one certificate and laboratory", () => {
    expect(service.verify(service.mint("cert-1", "lab-1"))).toEqual({ certificateId: "cert-1", laboratoryId: "lab-1" });
  });

  it("never issues a token that lives longer than 60 seconds", () => {
    const token = service.mint("cert-1", "lab-1", 3600);
    const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) as { exp: number };
    expect(payload.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(60);
  });

  it("stops accepting a token once it has expired", () => {
    const token = service.mint("cert-1", "lab-1");
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 61_000;
      expect(() => service.verify(token)).toThrow();
    } finally {
      Date.now = realNow;
    }
  });
});

describe("google-errors", () => {
  it("reads Google's short reason code from both error shapes", () => {
    expect(extractGoogleReason({ error: "invalid_grant", error_description: "Token has been revoked." })).toBe(
      "invalid_grant",
    );
    expect(extractGoogleReason({ error: { code: 403, errors: [{ reason: "storageQuotaExceeded" }] } })).toBe(
      "storageQuotaExceeded",
    );
    expect(extractGoogleReason("nope")).toBeUndefined();
  });

  it("classifies the failures the worker treats differently", () => {
    expect(classifyGoogleResponse(400, { error: "invalid_grant" }, "refresh").kind).toBe("INVALID_GRANT");
    expect(
      classifyGoogleResponse(403, { error: { errors: [{ reason: "storageQuotaExceeded" }] } }, "upload").kind,
    ).toBe("QUOTA");
    expect(classifyGoogleResponse(403, { error: { errors: [{ reason: "userRateLimitExceeded" }] } }, "upload").kind).toBe(
      "RATE_LIMIT",
    );
    expect(classifyGoogleResponse(429, {}, "upload").kind).toBe("RATE_LIMIT");
    expect(classifyGoogleResponse(403, { error: { errors: [{ reason: "insufficientPermissions" }] } }, "upload").kind).toBe(
      "FORBIDDEN",
    );
    expect(classifyGoogleResponse(404, {}, "get").kind).toBe("NOT_FOUND");
    expect(classifyGoogleResponse(503, {}, "upload").kind).toBe("SERVER");
    expect(classifyGoogleResponse(401, {}, "upload").kind).toBe("UNAUTHORIZED");
    expect(networkError("upload", true).kind).toBe("NETWORK");
  });

  it("gives quota, permission and outage distinct readable messages", () => {
    const quota = classifyGoogleResponse(403, { error: { errors: [{ reason: "storageQuotaExceeded" }] } }, "upload");
    const forbidden = classifyGoogleResponse(403, { error: { errors: [{ reason: "insufficientPermissions" }] } }, "upload");
    const outage = classifyGoogleResponse(502, {}, "upload");
    expect(quota.userMessage).toMatch(/storage is full/i);
    expect(forbidden.userMessage).toMatch(/refused/i);
    expect(outage.userMessage).toMatch(/temporarily unavailable/i);
    expect(new Set([quota.userMessage, forbidden.userMessage, outage.userMessage]).size).toBe(3);
  });

  it("never copies the response body into the message", () => {
    const body = {
      error: {
        message: "Request had Authorization: Bearer ya29.secret-access-token and refresh 1//secret-refresh",
        errors: [{ reason: "backendError", message: "ya29.secret-access-token" }],
      },
    };
    for (const status of [400, 401, 403, 404, 500]) {
      const error = classifyGoogleResponse(status, body, "upload");
      expect(error.userMessage).not.toContain("ya29");
      expect(error.userMessage).not.toContain("1//secret-refresh");
      expect(error.message).not.toContain("ya29");
    }
  });

  it("ignores a reason code that does not look like a code", () => {
    expect(extractGoogleReason({ error: "something with spaces and a token ya29.x" })).toBeUndefined();
  });
});

describe("backoff", () => {
  it("starts at about a minute, grows, and is capped at 12 hours", () => {
    expect(backoffDelayMs(1)).toBe(60_000);
    expect(backoffDelayMs(2)).toBe(180_000);
    expect(backoffDelayMs(3)).toBeGreaterThan(backoffDelayMs(2));
    for (let attempt = 1; attempt <= MAX_BACKUP_ATTEMPTS + 5; attempt++) {
      expect(backoffDelayMs(attempt)).toBeLessThanOrEqual(12 * 60 * 60 * 1000);
    }
    expect(backoffDelayMs(MAX_BACKUP_ATTEMPTS)).toBe(12 * 60 * 60 * 1000);
  });

  it("has a finite number of attempts", () => {
    expect(MAX_BACKUP_ATTEMPTS).toBeGreaterThanOrEqual(5);
    expect(MAX_BACKUP_ATTEMPTS).toBeLessThanOrEqual(20);
  });
});

describe("Drive names and folders", () => {
  it("removes path separators and control characters from names", () => {
    expect(safeDriveName("a/b\\c\u0000d.jpg", "x")).toBe("a_b_cd.jpg");
    expect(safeDriveName("   ", "fallback")).toBe("fallback");
  });

  it("files a certificate under the year of issue in the laboratory's timezone", () => {
    const newYearInColombo = new Date("2026-12-31T19:00:00.000Z"); // 00:30 on 1 Jan 2027 in Colombo
    expect(issueYear(newYearInColombo, "Asia/Colombo")).toBe("2027");
    expect(issueYear(newYearInColombo, "UTC")).toBe("2026");
    expect(issueYear(newYearInColombo, "Not/AZone")).toBe("2026");
  });
});

describe("pdf-inspect", () => {
  it("recognises a PDF and counts its pages and their size", () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj\n" +
        "2 0 obj << /Type /Page /MediaBox [0 0 242.87999 153.119995] >> endobj\n" +
        "3 0 obj << /Type /Page /MediaBox [0 0 242.87999 153.119995] >> endobj\n%%EOF",
      "latin1",
    );
    expect(isPdf(pdf)).toBe(true);
    const info = inspectPdf(pdf);
    expect(info.pages).toBe(2);
    expect(info.pageSizesMm[0].widthMm).toBeCloseTo(85.7, 1);
    expect(info.pageSizesMm[0].heightMm).toBeCloseTo(54.0, 1);
  });

  it("does not mistake other content for a PDF", () => {
    expect(isPdf(Buffer.from("<html>not a pdf</html>"))).toBe(false);
    expect(inspectPdf(Buffer.from("<html>")).pages).toBe(0);
  });
});

describe("backup record (<certificateNumber>.json)", () => {
  const createdAt = new Date("2026-03-01T08:00:00.000Z");
  const issuedAt = new Date("2026-03-02T09:30:00.000Z");
  const input = {
    generatedAt: new Date("2026-03-02T09:31:00.000Z"),
    laboratory: { id: "lab-1", name: "Test Lab", slug: "test-lab", country: "LK", timezone: "Asia/Colombo" },
    certificate: {
      id: "cert-1",
      certificateNumber: "TL-2026-000001",
      type: "GEMSTONE_IDENTIFICATION",
      status: CertificateStatus.ISSUED,
      data: { species: "Corundum", weightCarats: 2.31 },
      createdAt,
      updatedAt: issuedAt,
      issuedAt,
      issuedBy: { id: "user-1", fullName: "A. Gemologist" },
      createdBy: { id: "user-1", fullName: "A. Gemologist" },
    },
    qrCode: "QRTOKEN123",
    verificationBaseUrl: "https://verify.example.test/verify",
    subject: { kind: "GEMSTONE", number: "G-1" },
    statusHistory: nextStatusHistory([], { status: CertificateStatus.ISSUED, createdAt, issuedAt }, issuedAt).full,
    photos: [
      {
        path: "photos/stone.png",
        mimeType: "image/png",
        sizeBytes: 10,
        sha256: "ab".repeat(32),
        documentId: "doc-1",
        originalFilename: "stone.png",
        uploadedAt: createdAt,
      },
    ],
    pdfs: [],
    qrImage: null,
    notes: ["PDF copy unavailable: renderer not configured"],
  };

  it("carries a schema version, the certificate, its status history, the QR token and verification URL", () => {
    const record = buildBackupRecord(input) as Record<string, any>;
    expect(record.schemaVersion).toBe(BACKUP_RECORD_SCHEMA_VERSION);
    expect(record.certificate.certificateNumber).toBe("TL-2026-000001");
    expect(record.certificate.status).toBe("ISSUED");
    expect(record.certificate.issuedAt).toBe(issuedAt.toISOString());
    expect(record.certificate.statusHistory.map((entry: { status: string }) => entry.status)).toEqual(["DRAFT", "ISSUED"]);
    expect(record.verification.qrToken).toBe("QRTOKEN123");
    expect(record.verification.qrUrl).toBe("https://verify.example.test/verify/qr/QRTOKEN123");
    expect(record.data).toEqual({ species: "Corundum", weightCarats: 2.31 });
    expect(record.files.photos[0]).toMatchObject({ path: "photos/stone.png", sha256: "ab".repeat(32) });
    expect(record.notes).toContain("PDF copy unavailable: renderer not configured");
  });

  it("is built from an explicit list: unexpected input fields never reach the file", () => {
    const polluted = {
      ...input,
      laboratory: { ...input.laboratory, encryptedRefreshToken: "v1:secret", certificateSequence: 99 },
      certificate: { ...input.certificate, passwordHash: "hash", storageKey: "labs/x/key" },
    } as unknown as typeof input;
    const text = JSON.stringify(buildBackupRecord(polluted));
    for (const forbidden of ["encryptedRefreshToken", "v1:secret", "passwordHash", "storageKey", "certificateSequence"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("records a later status the backup observed, once", () => {
    const afterRevoke = nextStatusHistory(
      [],
      { status: CertificateStatus.REVOKED, createdAt, issuedAt },
      new Date("2026-04-01T00:00:00.000Z"),
    );
    expect(afterRevoke.full.map((entry) => entry.status)).toEqual(["DRAFT", "ISSUED", "REVOKED"]);
    expect(afterRevoke.observed[0].source).toBe("observed-by-backup");

    const again = nextStatusHistory(
      afterRevoke.observed,
      { status: CertificateStatus.REVOKED, createdAt, issuedAt },
      new Date("2026-05-01T00:00:00.000Z"),
    );
    expect(again.full.map((entry) => entry.status)).toEqual(["DRAFT", "ISSUED", "REVOKED"]);
  });
});
