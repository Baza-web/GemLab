import {
  CertificateHandlingEventType,
  CertificateStatus,
  ClientEmailAudience,
  ClientEmailKind,
  Customer,
  CustomerType,
  Prisma,
} from "@prisma/client";
import { getOpenProblem } from "../certificate-handling/handling-state";

/** What the rules, the message and the staff screens need to know about a
 * certificate. No `data` JSON, no notes: nothing internal can end up in a
 * message by accident. */
export const CLIENT_EMAIL_CERTIFICATE_SELECT = {
  id: true,
  laboratoryId: true,
  certificateNumber: true,
  status: true,
  issuedAt: true,
  handlingEvents: { orderBy: { createdAt: "desc" as const }, select: { type: true, createdAt: true } },
  gemstone: {
    select: { species: true, variety: true, weightCarats: true, sample: { select: { sampleNumber: true, customer: true } } },
  },
  jewelleryItem: { select: { description: true, sample: { select: { sampleNumber: true, customer: true } } } },
} satisfies Prisma.CertificateSelect;

export type ClientEmailCertificateRow = Prisma.CertificateGetPayload<{
  select: typeof CLIENT_EMAIL_CERTIFICATE_SELECT;
}>;

export function clientOf(certificate: ClientEmailCertificateRow): Customer | null {
  const customer = certificate.gemstone?.sample.customer ?? certificate.jewelleryItem?.sample.customer ?? null;
  // Belt and braces: never e-mail a client record of another laboratory.
  return customer && customer.laboratoryId === certificate.laboratoryId ? customer : null;
}

/** Everyone except private individuals. */
export function isTradeClient(type: CustomerType): boolean {
  return type !== CustomerType.INDIVIDUAL;
}

export function isDispatched(certificate: ClientEmailCertificateRow): boolean {
  return certificate.handlingEvents.some((e) => e.type === CertificateHandlingEventType.DISPATCHED);
}

/** Why this client cannot be e-mailed at all, or null. */
export function clientBlock(customer: Customer | null): string | null {
  if (!customer) return "No client is recorded for this item.";
  if (!customer.isActive) return "This client is marked as inactive.";
  if (!customer.email) return "This client has no e-mail address.";
  if (!customer.certificateEmails) return "This client asked not to receive e-mails.";
  return null;
}

/** Why this certificate must not be announced right now, or null. */
export function certificateBlock(certificate: ClientEmailCertificateRow): string | null {
  if (certificate.status !== CertificateStatus.ISSUED || !certificate.certificateNumber) {
    return "This certificate is not valid any more.";
  }
  if (getOpenProblem(certificate.handlingEvents)) {
    return "A problem is open on this certificate. Check it again first.";
  }
  return null;
}

export function audienceIncludes(audience: ClientEmailAudience, type: CustomerType): boolean {
  return audience === ClientEmailAudience.ALL || isTradeClient(type);
}

export function autoKey(certificateId: string, kind: ClientEmailKind): string {
  return `${certificateId}:${kind}`;
}
