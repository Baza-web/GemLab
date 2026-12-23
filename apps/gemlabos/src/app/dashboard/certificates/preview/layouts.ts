import type { ComponentType } from "react";
import { AdvancedReportSheet, SapphireReportSheet, TermsSheet } from "./GrlReportSheets";
import { PvcCard } from "./PvcCard";

/**
 * Single source of truth for GEMSTONE_IDENTIFICATION's 4 printable layouts
 * (3 the Owner picks between/combines, plus the Terms & Limitation page
 * that tags along after whichever paper report(s) are ticked). Used by:
 *  - the preview page's checkboxes and sheet headings ("1 Sapphire
 *    Report — A4"),
 *  - CertificateDocument.tsx when deciding what to render,
 *  - and, outside this app, a render-only route that renders one of
 *    these components standalone to PDF — which is exactly why each
 *    component is listed here by reference rather than re-implemented:
 *    every layout is a self-contained component (certificate data in,
 *    no dependency on page-level checkbox/print-job/URL state) with its
 *    own @page rule either named here (paper reports, see the matching
 *    `.grl-report-*` rules in globals.css — loaded app-wide via
 *    app/layout.tsx, not only by the preview page) or injected by the
 *    component itself at mount time (PVC Card, whose page size depends
 *    on its own bleed prop).
 */

export type GemstoneLayoutKey = "SAPPHIRE" | "ADVANCED" | "TERMS" | "PVC_CARD";

export interface GemstoneLayoutMeta {
  key: GemstoneLayoutKey;
  /** Display name for the Owner-facing checkbox/heading UI. */
  displayName: string;
  /** The component that renders this layout. Each layout's prop shape
   * differs (see GrlReportSheets.tsx / PvcCard.tsx), so this is typed
   * loosely here — callers that need to actually render import the
   * specific component for its full prop types; this registry entry is
   * for the shared metadata (label, page size, page count). */
  // Deliberately loose — each layout's own component has its own (very
  // different) prop shape; see GrlReportSheets.tsx / PvcCard.tsx.
  component: ComponentType<any>;
  /** The named CSS `@page` rule this layout prints under, defined in
   * globals.css. `null` for PVC Card, which injects its own `@page` rule
   * when mounted instead (its page size depends on the bleed checkbox). */
  cssPageName: string | null;
  /** [width, height] in mm, as printed. */
  pageSizeMm: [number, number];
  /** Number of physical pages this layout prints as. */
  pageCount: number;
}

export const GEMSTONE_LAYOUTS: GemstoneLayoutMeta[] = [
  {
    key: "SAPPHIRE",
    displayName: "Sapphire Report",
    component: SapphireReportSheet,
    cssPageName: "grl-report-a4",
    pageSizeMm: [210, 297],
    pageCount: 1,
  },
  {
    key: "ADVANCED",
    displayName: "Advanced Report",
    component: AdvancedReportSheet,
    cssPageName: "grl-report-dl",
    pageSizeMm: [99, 210],
    pageCount: 1,
  },
  {
    key: "TERMS",
    displayName: "Terms & Limitation",
    component: TermsSheet,
    cssPageName: "grl-report-terms",
    pageSizeMm: [297, 210],
    pageCount: 1,
  },
  {
    key: "PVC_CARD",
    displayName: "PVC Card",
    component: PvcCard,
    cssPageName: null,
    pageSizeMm: [85.6, 53.98],
    pageCount: 2,
  },
];

export function getGemstoneLayout(key: GemstoneLayoutKey): GemstoneLayoutMeta {
  const found = GEMSTONE_LAYOUTS.find((l) => l.key === key);
  if (!found) throw new Error(`Unknown gemstone layout key: ${key}`);
  return found;
}

/** The 2 paper reports, in the Owner's "1, 2" numbering order — used to
 * drive the multi-select checkboxes and the stacked preview. */
export const GRL_PAPER_LAYOUTS = GEMSTONE_LAYOUTS.filter(
  (l): l is GemstoneLayoutMeta & { key: "SAPPHIRE" | "ADVANCED" } => l.key === "SAPPHIRE" || l.key === "ADVANCED",
);
