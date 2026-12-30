import { CertificateType } from "@prisma/client";

/** Every detail a certificate style can print, with the examples used while
 * a style is being designed: an ordinary value and an unusually long one. */
export interface StyleField {
  key: string;
  label: string;
  group: "Certificate" | "Entered by the laboratory" | "Stone or item as registered" | "Laboratory";
  kind: "text" | "number" | "date";
  /** Suggested text after the value when the field is first placed. */
  unit?: string;
  sample: string | number;
  long: string | number;
}

const LONG_COMMENT =
  "Indications of heating with minor residue in healed fissures. The stone was examined loose under magnification, " +
  "polariscope, refractometer and spectrometer. Colour described under standard daylight. See the notes on the back.";

function data(
  key: string,
  label: string,
  sample: string | number,
  long: string | number,
  unit?: string,
): StyleField {
  return {
    key: `data.${key}`,
    label,
    group: "Entered by the laboratory",
    kind: typeof sample === "number" ? "number" : "text",
    ...(unit ? { unit } : {}),
    sample,
    long,
  };
}

const species = data("species", "Species", "Natural Corundum", "Natural Corundum with Rutile Inclusions");
const treatment = data(
  "treatmentDisclosure",
  "Treatment",
  "No indications of heating",
  "Indications of heating, minor residue in healed fissures",
);
const comments = data("comments", "Comments", "Fine colour and good transparency.", LONG_COMMENT);

/** Mirrors dto/*-data.dto.ts, one entry per field (a test keeps them equal). */
const DATA_FIELDS: Record<CertificateType, StyleField[]> = {
  GEMSTONE_IDENTIFICATION: [
    data("referenceNumber", "Reference", "REF-2041", "REFERENCE-2026-DECEMBER-00020418"),
    data("itemDescription", "Item", "One loose gemstone", "One loose gemstone, faceted, from a parcel of twelve"),
    species,
    data("variety", "Variety", "Blue Sapphire", "Pinkish-Orange Sapphire (Padparadscha)"),
    data("color", "Colour", "Vivid Blue", "Medium Strong slightly Greenish Blue (Teal)"),
    data("shape", "Shape", "Oval", "Rectangular Cushion with cut corners"),
    data("cut", "Cut", "Mixed Cut", "Brilliant Crown / Modified Step Pavilion"),
    data("transparency", "Transparency", "Transparent", "Semi-transparent to Translucent"),
    data("weightCarats", "Weight (carats)", 5.12, 1208.255, " ct"),
    data("dimensionsMm", "Dimensions (mm)", "10.21 x 8.14 x 6.02", "110.215 x 108.140 x 106.025 mm (approximately)"),
    data("origin", "Origin", "Sri Lanka", "Democratic Republic of the Congo (opinion)"),
    treatment,
    comments,
    data("grlRating", "Rating (%)", 92, 100, "%"),
    data("ratingLabel", "Rating in words", "Exceptional", "Exceptionally Fine Collector Quality"),
    data("appraisedValue", "Appraised value", 12500, 12500000.75),
    data("appraisedValueCurrency", "Appraised value, currency", "USD", "USD"),
    data("authorizedBy", "Authorised by", "A. Example, FGA", "Dr. Alexandra Example-Longname, FGA, DGA, GG, Senior Gemmologist"),
  ],
  DIAMOND_GRADING: [
    data("shape", "Shape", "Round Brilliant", "Cut-Cornered Rectangular Modified Brilliant"),
    data("caratWeight", "Carat weight", 1.01, 108.255, " ct"),
    data("colorGrade", "Colour grade", "F", "Fancy Intense Yellowish Orange"),
    data("clarityGrade", "Clarity grade", "VS1", "Internally Flawless (IF)"),
    data("cutGrade", "Cut grade", "Excellent", "Excellent / Excellent / Very Good"),
    data("measurementsMm", "Measurements (mm)", "6.41 - 6.44 x 3.98", "16.415 - 16.448 x 13.982 mm (average of eight)"),
    data("fluorescence", "Fluorescence", "None", "Medium to Strong Blue"),
    comments,
  ],
  COLORED_STONE_ORIGIN: [
    species,
    data("originOpinion", "Origin opinion", "Sri Lanka (Ceylon)", "Democratic Republic of the Congo, Great Lakes region"),
    data("confidenceLevel", "Confidence level", "High", "Moderate, based on inclusions and chemistry"),
    treatment,
    comments,
  ],
  JEWELLERY_APPRAISAL: [
    data("metalType", "Metal", "18K White Gold", "18K Yellow Gold and Platinum 950, rhodium plated"),
    data("grossWeightGrams", "Gross weight (grams)", 6.42, 1286.425, " g"),
    data("gemstoneSummary", "Gemstones", "1 sapphire, 12 diamonds", LONG_COMMENT),
    data("estimatedValue", "Estimated value", 4800, 12500000.75),
    data("currency", "Currency", "USD", "USD"),
    comments,
  ],
  PEARL_IDENTIFICATION: [
    data("pearlType", "Pearl type", "South Sea Cultured Pearl", "Saltwater Natural Pearl, Pinctada maxima, one strand"),
    data("shape", "Shape", "Round", "Circled Semi-Baroque to Near-Round"),
    data("sizeMm", "Size (mm)", "11.2", "11.25 to 14.75, graduated, 43 pieces"),
    data("nacreQuality", "Nacre", "Excellent", "Very Good, no visible bead nucleus"),
    treatment,
    comments,
  ],
};

const COMMON_FIELDS: StyleField[] = [
  {
    key: "certificate.number",
    label: "Certificate number",
    group: "Certificate",
    kind: "text",
    sample: "LAB-2026-000123",
    // The longest number a laboratory may type itself (certificate-number.ts).
    long: "LABORATORY-2026-CERT-00001234567",
  },
  {
    key: "certificate.issueDate",
    label: "Issue date",
    group: "Certificate",
    kind: "date",
    sample: "2026-03-05T06:00:00.000Z",
    long: "2026-09-23T06:00:00.000Z",
  },
  {
    key: "certificate.verifyAddress",
    label: "Web address to check it",
    group: "Certificate",
    kind: "text",
    sample: "https://lab.example.com/verify/LAB-2026-000123",
    long: "https://lab.example.com/verify/LABORATORY-2026-CERT-00001234567",
  },
  {
    key: "certificate.issuedBy",
    label: "Issued by (staff member)",
    group: "Certificate",
    kind: "text",
    sample: "A. Example",
    long: "Alexandra Example-Longname",
  },
  {
    key: "subject.number",
    label: "Stone or item number",
    group: "Stone or item as registered",
    kind: "text",
    sample: "LAB-G-2026-000123",
    long: "LABORATORY-G-2026-000123",
  },
  registered("species", "Species", "Corundum", "Corundum with Rutile Inclusions"),
  registered("variety", "Variety", "Blue Sapphire", "Pinkish-Orange Sapphire (Padparadscha)"),
  registered("color", "Colour", "Blue", "Medium Strong slightly Greenish Blue"),
  registered("shape", "Shape", "Oval", "Rectangular Cushion with cut corners"),
  registered("weightCarats", "Weight (carats)", 5.12, 1208.255, " ct"),
  registered("dimensionsMm", "Dimensions (mm)", "10.21 x 8.14 x 6.02", "110.215 x 108.140 x 106.025"),
  registered("description", "Jewellery description", "Ring with one sapphire", "Handmade ring with one oval sapphire and twelve diamonds"),
  registered("metalType", "Jewellery metal", "18K White Gold", "18K Yellow Gold and Platinum 950"),
  registered("grossWeightGrams", "Jewellery gross weight (grams)", 6.42, 1286.425, " g"),
  {
    key: "lab.name",
    label: "Laboratory name",
    group: "Laboratory",
    kind: "text",
    sample: "Example Gem Laboratory",
    long: "Example International Gemmological and Jewellery Testing Laboratory",
  },
  {
    key: "lab.legalName",
    label: "Laboratory legal name",
    group: "Laboratory",
    kind: "text",
    sample: "Example Gem Laboratory Ltd",
    long: "Example International Gemmological and Jewellery Testing Laboratory (Private) Limited",
  },
];

function registered(
  key: string,
  label: string,
  sample: string | number,
  long: string | number,
  unit?: string,
): StyleField {
  return {
    key: `subject.${key}`,
    label,
    group: "Stone or item as registered",
    kind: typeof sample === "number" ? "number" : "text",
    ...(unit ? { unit } : {}),
    sample,
    long,
  };
}

export function styleFieldsFor(type: CertificateType): StyleField[] {
  return [...COMMON_FIELDS.slice(0, 4), ...DATA_FIELDS[type], ...COMMON_FIELDS.slice(4)];
}

export function findStyleField(type: CertificateType, key: string): StyleField | undefined {
  return styleFieldsFor(type).find((field) => field.key === key);
}
