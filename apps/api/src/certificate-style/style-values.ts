import { CertificateType } from "@prisma/client";
import { DateFormat, FieldElement } from "./design";
import { findStyleField, styleFieldsFor } from "./style-fields";

export type StyleValue = string | number | null;

/**
 * Everything a style can show for one certificate. For an issued certificate
 * this is stored (CertificateStyleUse.snapshot) at the moment of issue, so a
 * reprint shows what was issued even if the laboratory is renamed, a photo is
 * added or the signature is replaced later.
 */
export interface StyleSource {
  timezone: string;
  values: Record<string, StyleValue>;
  photoDocumentIds: string[];
  signatureDocumentId: string | null;
}

/** An example certificate for the builder and the laboratory's preview. */
export function sampleSource(
  type: CertificateType,
  variant: "normal" | "long",
  laboratory: { name: string; legalName: string | null; timezone: string },
): StyleSource {
  const values: Record<string, StyleValue> = {};
  for (const field of styleFieldsFor(type)) values[field.key] = variant === "long" ? field.long : field.sample;
  // The laboratory's own name is what will be printed, however long it is.
  values["lab.name"] = laboratory.name;
  values["lab.legalName"] = laboratory.legalName ?? laboratory.name;
  return { timezone: laboratory.timezone, values, photoDocumentIds: [], signatureDocumentId: null };
}

function dateParts(iso: string, timeZone: string): { d: number; m: number; y: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const read = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "numeric", year: "numeric" }).formatToParts(date);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = read(timeZone);
  } catch {
    parts = read("UTC");
  }
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { d: Number(get("day")), m: Number(get("month")), y: get("year") };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatDate(iso: string, format: DateFormat, timeZone: string): string {
  const parts = dateParts(iso, timeZone);
  if (!parts) return "";
  const { d, m, y } = parts;
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const month = MONTHS[m - 1] ?? "";
  switch (format) {
    case "D MMMM YYYY":
      return `${d} ${month} ${y}`;
    case "D MMM YYYY":
      return `${d} ${month.slice(0, 3)} ${y}`;
    case "MMMM D, YYYY":
      return `${month} ${d}, ${y}`;
    case "DD/MM/YYYY":
      return `${dd}/${mm}/${y}`;
    case "DD.MM.YYYY":
      return `${dd}.${mm}.${y}`;
    case "DD-MM-YYYY":
      return `${dd}-${mm}-${y}`;
    case "MM/DD/YYYY":
      return `${mm}/${dd}/${y}`;
    case "YYYY-MM-DD":
      return `${y}-${mm}-${dd}`;
  }
}

const MONEY_FIELDS = new Set(["data.appraisedValue", "data.estimatedValue"]);

/** `decimals` only ever adds zeros (5.5 becomes 5.50). A weight is never
 * rounded: the certificate must say what the laboratory entered. */
function formatNumber(value: number, decimals: number | null, grouped: boolean): string {
  return new Intl.NumberFormat("en-US", {
    useGrouping: grouped,
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: 10,
  }).format(value);
}

/** The exact words a field element prints. */
export function fieldText(element: FieldElement, type: CertificateType, source: StyleSource): string {
  const spec = findStyleField(type, element.field);
  const value = source.values[element.field];
  if (!spec || value === undefined || value === null || value === "") return element.emptyText;
  let text: string;
  if (spec.kind === "date") {
    text = formatDate(String(value), element.dateFormat, source.timezone) || String(value);
  } else if (typeof value === "number") {
    text = formatNumber(value, element.decimals, MONEY_FIELDS.has(element.field));
  } else {
    text = value.normalize("NFC").replace(/\s+$/g, "");
  }
  return `${element.prefix}${text}${element.suffix}`;
}
