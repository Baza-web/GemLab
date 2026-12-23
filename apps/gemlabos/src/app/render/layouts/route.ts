import { NextResponse } from "next/server";
import { PRINT_LAYOUTS } from "../printLayouts";

/**
 * The printed layouts that exist per certificate type, as plain data
 * (key, file label, paper size, sheet count) — read by the API's backup
 * worker so it knows which PDFs to produce. Contains no certificate data
 * and nothing secret; it is the same list the Preview screen's layout
 * tabs show.
 */
export const dynamic = "force-static";

export function GET() {
  const layouts = Object.fromEntries(
    Object.entries(PRINT_LAYOUTS).map(([type, list]) => [
      type,
      list.map(({ key, fileLabel, page, pageCount }) => ({ key, fileLabel, page, pageCount })),
    ]),
  );
  return NextResponse.json({ layouts });
}
