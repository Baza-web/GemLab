import { fromPartnerSubmissionId, readCertificateSnapshot, readDeclared, toPartnerSubmissionId } from "./partner-submission.mapper";

describe("partner submission mapper helpers", () => {
  it("external ids are the database id with a sub_ prefix, and only that form is accepted back", () => {
    expect(toPartnerSubmissionId("ckv2f0abc0000xyz")).toBe("sub_ckv2f0abc0000xyz");
    expect(fromPartnerSubmissionId("sub_ckv2f0abc0000xyz")).toBe("ckv2f0abc0000xyz");

    for (const bad of ["ckv2f0abc0000xyz", "sub_", "SUB_ckv2f0abc", "sub_ABC", "sub_a b", "sub_a'--", "sub_../x", ""]) {
      expect(fromPartnerSubmissionId(bad)).toBeNull();
    }
  });

  it("declared always has exactly the five known keys, each a string or null", () => {
    expect(readDeclared({ variety: " Padparadscha ", weightCarats: "1.09", color: "", shape: 5, cut: "Brilliant" })).toEqual({
      species: null,
      variety: "Padparadscha",
      weightCarats: "1.09",
      color: null,
      shape: null,
    });
    for (const odd of [null, undefined, "text", 5, ["species"]]) {
      expect(readDeclared(odd)).toEqual({ species: null, variety: null, weightCarats: null, color: null, shape: null });
    }
  });

  it("reads a stored certificate snapshot defensively", () => {
    expect(readCertificateSnapshot([["GRL-2026-000005", "ISSUED"], ["GRL-2026-000009", "REVOKED"]])).toEqual([
      ["GRL-2026-000005", "ISSUED"],
      ["GRL-2026-000009", "REVOKED"],
    ]);
    expect(readCertificateSnapshot([["GRL-2026-000005"], "junk", [1, 2], null])).toEqual([]);
    expect(readCertificateSnapshot("[]")).toEqual([]);
    expect(readCertificateSnapshot(null)).toEqual([]);
  });
});
