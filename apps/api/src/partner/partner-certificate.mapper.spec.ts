import { CertificateStatus, CertificateType } from "@prisma/client";
import {
  PartnerCertificateRow,
  toPartnerCertificate,
} from "./partner-certificate.mapper";

const BASE = "https://gemlab.example.com/verify";
const GROUP = "group-a";
const ISSUED_AT = new Date("2026-12-23T06:10:00.000Z");
const UPDATED_AT = new Date("2026-12-24T09:30:00.000Z");

function makeRow(
  overrides: Partial<PartnerCertificateRow> = {},
): PartnerCertificateRow {
  return {
    certificateNumber: "GRL-2026-000005",
    type: CertificateType.GEMSTONE_IDENTIFICATION,
    status: CertificateStatus.ISSUED,
    issuedAt: ISSUED_AT,
    updatedAt: UPDATED_AT,
    data: { species: "Natural corundum" },
    laboratory: { name: "Gem Research Lab Ceylon" },
    gemstone: { sample: { partnerSubmission: null } },
    jewelleryItem: null,
    ...overrides,
  };
}

const STANDARD_SUBJECT_KEYS = [
  "kind",
  "species",
  "variety",
  "color",
  "shape",
  "cut",
  "weightCarats",
  "dimensionsMm",
  "transparency",
  "origin",
  "treatment",
  "description",
];

describe("toPartnerCertificate", () => {
  it("builds the contract object for the example certificate", () => {
    const certificate = toPartnerCertificate(
      makeRow({
        data: {
          species: "Natural corundum",
          variety: "Padparadscha",
          color: "Orangish pink",
          shape: "Cushion",
          cut: "Modified brilliant cut",
          weightCarats: 1.09,
          dimensionsMm: "8.31 x 5.24 x 5.33",
          transparency: "Transparent",
          origin: "Not requested",
          treatmentDisclosure: "Indication of heating",
          itemDescription: "A loose faceted gemstone",
        },
      }),
      BASE,
      GROUP,
    );

    expect(certificate).toEqual({
      certificateNumber: "GRL-2026-000005",
      type: "GEMSTONE_IDENTIFICATION",
      status: "ISSUED",
      issuedAt: "2026-12-23T06:10:00.000Z",
      statusChangedAt: "2026-12-23T06:10:00.000Z",
      supersededByCertificateNumber: null,
      verificationUrl: "https://gemlab.example.com/verify/GRL-2026-000005",
      laboratoryName: "Gem Research Lab Ceylon",
      subject: {
        kind: "GEMSTONE",
        species: "Natural corundum",
        variety: "Padparadscha",
        color: "Orangish pink",
        shape: "Cushion",
        cut: "Modified brilliant cut",
        weightCarats: "1.09",
        dimensionsMm: "8.31 x 5.24 x 5.33",
        transparency: "Transparent",
        origin: "Not requested",
        treatment: "Indication of heating",
        description: "A loose faceted gemstone",
      },
      submissionId: null,
    });
  });

  it("is an allow-list: unknown and sensitive keys in data never come through, for any type", () => {
    const poison = {
      appraisedValue: 9_876_543,
      appraisedValueCurrency: "LKR",
      estimatedValue: 9_876_543,
      currency: "LKR",
      comments: "internal comment",
      authorizedBy: "Named Staff Member",
      referenceNumber: "customer reference",
      grlRating: 92,
      ratingLabel: "Exceptional",
      customerName: "Private Person",
      internalNotes: "do not share",
      somethingAddedNextYear: "future field",
    };

    for (const type of Object.values(CertificateType)) {
      const certificate = toPartnerCertificate(
        makeRow({
          type,
          data: { ...poison, species: "Natural corundum", shape: "Oval" },
          jewelleryItem:
            type === CertificateType.JEWELLERY_APPRAISAL
              ? { itemType: "RING", sample: { partnerSubmission: null } }
              : null,
        }),
        BASE,
        GROUP,
      );
      const text = JSON.stringify(certificate);
      for (const secret of [
        "9876543",
        "LKR",
        "internal comment",
        "Named Staff Member",
        "customer reference",
        "Exceptional",
        "Private Person",
        "do not share",
        "future field",
      ]) {
        expect([type, secret, text.includes(secret)]).toEqual([
          type,
          secret,
          false,
        ]);
      }
      for (const key of Object.keys(poison)) {
        expect(Object.keys(certificate.subject)).not.toContain(key);
      }
      // Every standard key is present, each a string or null.
      for (const key of STANDARD_SUBJECT_KEYS) {
        expect(Object.keys(certificate.subject)).toContain(key);
      }
      for (const [key, value] of Object.entries(certificate.subject)) {
        if (key !== "kind") {
          expect(value === null || typeof value === "string").toBe(true);
        }
      }
    }
  });

  it("maps kind by certificate type: only a jewellery appraisal is JEWELLERY", () => {
    const kindByType = Object.fromEntries(
      Object.values(CertificateType).map((type) => [
        type,
        toPartnerCertificate(makeRow({ type, data: {} }), BASE, GROUP).subject
          .kind,
      ]),
    );
    expect(kindByType).toEqual({
      GEMSTONE_IDENTIFICATION: "GEMSTONE",
      DIAMOND_GRADING: "GEMSTONE",
      COLORED_STONE_ORIGIN: "GEMSTONE",
      PEARL_IDENTIFICATION: "GEMSTONE",
      JEWELLERY_APPRAISAL: "JEWELLERY",
    });
  });

  it("sends numbers as their printed string and blanks / non-printable values as null", () => {
    const subject = toPartnerCertificate(
      makeRow({
        data: {
          species: "  Natural spinel  ",
          weightCarats: 2,
          variety: "",
          color: "   ",
          shape: { nested: true },
          cut: ["a"],
          origin: null,
          transparency: Number.NaN,
        },
      }),
      BASE,
      GROUP,
    ).subject;
    expect(subject.species).toBe("Natural spinel");
    expect(subject.weightCarats).toBe("2");
    expect(subject.variety).toBeNull();
    expect(subject.color).toBeNull();
    expect(subject.shape).toBeNull();
    expect(subject.cut).toBeNull();
    expect(subject.origin).toBeNull();
    expect(subject.transparency).toBeNull();
  });

  it("statusChangedAt is the issue time while ISSUED and the row's last change afterwards", () => {
    expect(toPartnerCertificate(makeRow(), BASE, GROUP).statusChangedAt).toBe(
      ISSUED_AT.toISOString(),
    );
    const revoked = toPartnerCertificate(
      makeRow({ status: CertificateStatus.REVOKED }),
      BASE,
      GROUP,
    );
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.issuedAt).toBe(ISSUED_AT.toISOString());
    expect(revoked.statusChangedAt).toBe(UPDATED_AT.toISOString());
  });

  it("links back to the submission through either subject, with the sub_ prefix", () => {
    const viaGemstone = toPartnerCertificate(
      makeRow({
        gemstone: {
          sample: { partnerSubmission: { id: "ckgem", partnerGroupId: GROUP } },
        },
      }),
      BASE,
      GROUP,
    );
    expect(viaGemstone.submissionId).toBe("sub_ckgem");

    const viaJewellery = toPartnerCertificate(
      makeRow({
        type: CertificateType.JEWELLERY_APPRAISAL,
        gemstone: null,
        jewelleryItem: {
          itemType: "RING",
          sample: { partnerSubmission: { id: "ckjew", partnerGroupId: GROUP } },
        },
        data: { metalType: "18K gold", grossWeightGrams: 5.2 },
      }),
      BASE,
      GROUP,
    );
    expect(viaJewellery.submissionId).toBe("sub_ckjew");
    expect(viaJewellery.subject.grossWeightGrams).toBe("5.2");
  });

  it("hides submissionId from every partner but the one whose request it answers", () => {
    const row = makeRow({
      gemstone: {
        sample: {
          partnerSubmission: { id: "ckgem", partnerGroupId: "group-a" },
        },
      },
    });
    expect(toPartnerCertificate(row, BASE, "group-a").submissionId).toBe(
      "sub_ckgem",
    );

    const other = toPartnerCertificate(row, BASE, "group-b");
    expect(other.submissionId).toBeNull();
    expect(JSON.stringify(other)).not.toContain("ckgem");
    expect(JSON.stringify(other)).not.toContain("group-a");
    // Everything else about the certificate is the same for both.
    expect({ ...other, submissionId: "sub_ckgem" }).toEqual(
      toPartnerCertificate(row, BASE, "group-a"),
    );
  });

  it("builds the verification URL from the configured base, tolerating a trailing slash", () => {
    expect(
      toPartnerCertificate(
        makeRow(),
        "https://gemlab.example.com/verify/",
        GROUP,
      ).verificationUrl,
    ).toBe("https://gemlab.example.com/verify/GRL-2026-000005");
  });

  it("refuses to describe a certificate that has no number", () => {
    expect(() =>
      toPartnerCertificate(makeRow({ certificateNumber: null }), BASE, GROUP),
    ).toThrow();
  });
});
