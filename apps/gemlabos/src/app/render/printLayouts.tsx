/**
 * THE ONE PLACE the Google Drive backup's PDF rendering is coupled to the
 * certificate preview components (docs/drive-backup.md, "PDF copies").
 *
 * For each certificate type: which printed layouts exist, what each PDF
 * file is called, what paper it prints on, and how to draw it — by
 * re-using the existing preview components unchanged, so the archived PDF
 * is the same thing a staff member prints from the Preview screen.
 *
 * Change a layout's paper size, add a layout, or swap a component: edit
 * the table below and nothing else. The API learns the list from
 * `/render/layouts` (which serialises this table) — it has no layout
 * knowledge of its own.
 */
import type { ReactNode } from "react";
import { CertificateDocument } from "../dashboard/certificates/preview/CertificateDocument";
import type { Certificate, CertificatePreviewSubject, CertificateType, Laboratory } from "../../lib/types";

export interface PrintLayoutProps {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  laboratory: Laboratory | null;
  /** The laboratory's gemmologist signature image for an ISSUED
   * certificate — a short-lived signed URL from private storage, exactly
   * as the staff Preview receives it. Passed straight through to the
   * layout components; `undefined` when the API sent none. */
  signatureUrl?: string;
}

export interface PrintLayout {
  /** Stable id used in `?layout=` and in the backup's file bookkeeping. */
  key: string;
  /** Drive file name: "<certificate number> - <fileLabel>.pdf". */
  fileLabel: string;
  /** Paper the layout prints on, and how many sheets. The renderer checks
   * the PDF it produced against these and flags a mismatch. */
  page: { widthMm: number; heightMm: number };
  pageCount: number;
  /** Whether the layout carries the verification QR (the render waits for
   * it before printing). */
  hasQr: boolean;
  /** Extra print CSS for this layout only (e.g. an `@page` size, or
   * showing one sheet of a two-sheet component). */
  printCss?: string;
  render: (props: PrintLayoutProps) => ReactNode;
}

const A4 = { widthMm: 210, heightMm: 297 };
const CR80_CARD = { widthMm: 85.6, heightMm: 53.98 };

// `CertificateDocument` draws a paper report and its "Terms & Limitation"
// reverse as two sheets of one tree. Each is its own PDF here, so each
// layout hides the other sheet.
const FRONT_SHEET_ONLY = `.cert-doc-terms-page { display: none !important; }`;
const TERMS_SHEET_ONLY = `
  .cert-doc:not(.cert-doc-terms-page) { display: none !important; }
  .cert-doc-terms-page { break-before: auto !important; page-break-before: auto !important; }
`;

const GEMSTONE_LAYOUTS: PrintLayout[] = [
  {
    key: "SAPPHIRE",
    fileLabel: "Sapphire Report",
    page: A4,
    pageCount: 1,
    hasQr: true,
    printCss: FRONT_SHEET_ONLY,
    render: (props) => <CertificateDocument {...props} gemstoneLayout="SAPPHIRE" />,
  },
  {
    key: "ADVANCED",
    fileLabel: "Advanced Report",
    page: A4,
    pageCount: 1,
    hasQr: true,
    printCss: FRONT_SHEET_ONLY,
    render: (props) => <CertificateDocument {...props} gemstoneLayout="ADVANCED" />,
  },
  {
    key: "TERMS",
    fileLabel: "Terms & Limitation",
    page: A4,
    pageCount: 1,
    hasQr: false,
    printCss: TERMS_SHEET_ONLY,
    render: (props) => <CertificateDocument {...props} gemstoneLayout="SAPPHIRE" />,
  },
  {
    key: "PVC_CARD",
    fileLabel: "PVC Card",
    page: CR80_CARD,
    pageCount: 2, // front, back
    hasQr: true,
    render: (props) => <CertificateDocument {...props} gemstoneLayout="PVC_CARD" />,
  },
];

/** Every other certificate type has one fixed printed layout. */
const SINGLE_LAYOUT: PrintLayout[] = [
  {
    key: "CERTIFICATE",
    fileLabel: "Certificate",
    page: A4,
    pageCount: 1,
    hasQr: true,
    render: (props) => <CertificateDocument {...props} gemstoneLayout="SAPPHIRE" />,
  },
];

export const PRINT_LAYOUTS: Record<CertificateType, PrintLayout[]> = {
  GEMSTONE_IDENTIFICATION: GEMSTONE_LAYOUTS,
  DIAMOND_GRADING: SINGLE_LAYOUT,
  COLORED_STONE_ORIGIN: SINGLE_LAYOUT,
  JEWELLERY_APPRAISAL: SINGLE_LAYOUT,
  PEARL_IDENTIFICATION: SINGLE_LAYOUT,
};

export function findPrintLayout(type: CertificateType, key: string | undefined): PrintLayout | null {
  const layouts = PRINT_LAYOUTS[type] ?? [];
  if (!key) {
    return null;
  }
  return layouts.find((layout) => layout.key === key) ?? null;
}
