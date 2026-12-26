/**
 * THE ONE PLACE the Google Drive backup's PDF rendering is coupled to the
 * certificate preview components (docs/drive-backup.md, "PDF copies").
 *
 * For each certificate type: which printed layouts exist, what each PDF
 * file is called, what paper it prints on, and how to draw it — by
 * re-using the existing preview components unchanged, so the archived PDF
 * is the same thing a staff member prints from the Preview screen.
 *
 * The gemstone layouts' names, paper sizes and page counts come from the
 * Preview screen's own registry (preview/layouts.ts), so the archive can't
 * drift from what staff print. The API learns the list from
 * `/render/layouts` (which serialises this table) — it has no layout
 * knowledge of its own.
 */
import type { ReactNode } from "react";
import { CertificateDocument } from "../dashboard/certificates/preview/CertificateDocument";
import { TermsSheet } from "../dashboard/certificates/preview/GrlReportSheets";
import { isGrlLaboratory } from "../dashboard/certificates/preview/grlBranding";
import { StylePages } from "../dashboard/certificates/preview/StylePages";
import { GEMSTONE_LAYOUTS as GEMSTONE_SHEETS, type GemstoneLayoutKey } from "../dashboard/certificates/preview/layouts";
import type { Certificate, CertificatePreviewSubject, CertificateType, Laboratory, StyledCertificate } from "../../lib/types";

export interface PrintLayoutProps {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  laboratory: Laboratory | null;
  /** The laboratory's gemmologist signature image for an ISSUED
   * certificate — a short-lived signed URL from private storage, exactly
   * as the staff Preview receives it. Passed straight through to the
   * layout components; `undefined` when the API sent none. */
  signatureUrl?: string;
  /** The laboratory's own designs this certificate was issued in. */
  styles: StyledCertificate[];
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
  /** Set when only some certificates print this layout. The backup leaves
   * it out for the others instead of archiving an empty sheet. */
  printedFor?: (props: PrintLayoutProps) => boolean;
  render: (props: PrintLayoutProps) => ReactNode;
}

const A4 = { widthMm: 210, heightMm: 297 };

/** One gemstone sheet on its own. Terms & Limitation is drawn directly,
 * because the Preview only ever shows it alongside a paper report. */
function gemstoneSheet(key: GemstoneLayoutKey, props: PrintLayoutProps): ReactNode {
  if (key === "TERMS") {
    return <TermsSheet laboratory={props.laboratory} revoked={props.certificate.status === "REVOKED"} />;
  }
  return <CertificateDocument {...props} selectedLayouts={[key]} includeTerms={false} />;
}

const GEMSTONE_LAYOUTS: PrintLayout[] = GEMSTONE_SHEETS.map((sheet) => ({
  key: sheet.key,
  fileLabel: sheet.displayName,
  page: { widthMm: sheet.pageSizeMm[0], heightMm: sheet.pageSizeMm[1] },
  pageCount: sheet.pageCount,
  hasQr: sheet.key !== "TERMS",
  // GRL's own designs, name and legal text: no other laboratory prints them.
  printedFor: (props) => isGrlLaboratory(props.laboratory),
  render: (props) => gemstoneSheet(sheet.key, props),
}));

/** The plain certificate, for a certificate without a design of its own. */
const PLAIN_LAYOUT: PrintLayout = {
  key: "CERTIFICATE",
  fileLabel: "Certificate",
  page: A4,
  pageCount: 1,
  hasQr: true,
  printedFor: ({ certificate, laboratory, styles }) =>
    styles.length === 0 && !(certificate.type === "GEMSTONE_IDENTIFICATION" && isGrlLaboratory(laboratory)),
  render: (props) => <CertificateDocument {...props} selectedLayouts={[]} />,
};

export const PRINT_LAYOUTS: Record<CertificateType, PrintLayout[]> = {
  GEMSTONE_IDENTIFICATION: [...GEMSTONE_LAYOUTS, PLAIN_LAYOUT],
  DIAMOND_GRADING: [PLAIN_LAYOUT],
  COLORED_STONE_ORIGIN: [PLAIN_LAYOUT],
  JEWELLERY_APPRAISAL: [PLAIN_LAYOUT],
  PEARL_IDENTIFICATION: [PLAIN_LAYOUT],
};

export function findPrintLayout(type: CertificateType, key: string | undefined): PrintLayout | null {
  const layouts = PRINT_LAYOUTS[type] ?? [];
  if (!key) {
    return null;
  }
  return layouts.find((layout) => layout.key === key) ?? null;
}

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** The laboratory's own design a certificate was issued in, as a layout like
 * the others. The API lists these per certificate itself, because
 * `/render/layouts` only knows what every laboratory could print. */
export function findStyleLayout(props: PrintLayoutProps, key: string | undefined): PrintLayout | null {
  const style = props.styles.find((entry) => entry.key === key);
  if (!style) {
    return null;
  }
  const { layout, pictures } = style;
  const { certificate } = props;
  return {
    key: style.key,
    fileLabel: style.name,
    page: { widthMm: layout.widthMm, heightMm: layout.heightMm },
    pageCount: layout.pages.length,
    hasQr: layout.pages.some((page) => page.items.some((item) => item.type === "qr")),
    render: () => (
      <StylePages
        layout={layout}
        pictures={pictures}
        qrValue={certificate.qrIdentifier ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}` : null}
        mark={certificate.status === "ISSUED" ? null : certificate.status.toLowerCase()}
      />
    ),
  };
}
