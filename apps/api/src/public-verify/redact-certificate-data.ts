import { CertificateType } from "@prisma/client";

/** Fields that must never appear on the public verification endpoint —
 * financial/pricing data specifically (docs/qr-verification.md "Public
 * endpoint contract": "Never returns: ... pricing/financial data ..."). */
const FINANCIAL_FIELDS_BY_TYPE: Partial<Record<CertificateType, string[]>> = {
  [CertificateType.JEWELLERY_APPRAISAL]: ["estimatedValue", "currency"],
  [CertificateType.GEMSTONE_IDENTIFICATION]: ["appraisedValue", "appraisedValueCurrency"],
};

export function redactCertificateData(
  type: CertificateType,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const redacted = { ...data };
  for (const field of FINANCIAL_FIELDS_BY_TYPE[type] ?? []) {
    delete redacted[field];
  }
  return redacted;
}
